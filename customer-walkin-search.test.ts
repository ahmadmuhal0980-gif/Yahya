import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWalkInCashParty,
  filterPartiesByQuery,
  findPartyByMobile,
  formatMobileDisplay,
  normalizeMobileNumber,
  resolveInvoiceCustomerPlan,
  searchInvoicesByCustomerMobile,
  WALKIN_CASH_PARTY_ID,
  WALKIN_CASH_PARTY_NAME,
} from '../src/services/customerMobileEngine';
import { buildAtomicInvoicePlan } from '../src/services/accountingEngine';
import { createInvoicePdf } from '../src/services/pdfService';
import { HUB_ID, type Invoice, type Party, type Product } from '../src/types';

function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    productId: 'prd_brass_handle_8',
    hubId: HUB_ID,
    sku: 'YH-BH-08',
    name: '8" Solid Brass Door Handle',
    urduAlias: 'پیتل ہینڈل',
    category: 'Door Locks & Handles',
    unit: 'pcs',
    primaryVendorId: 'pty_chenab_foundry',
    salePrice: 850,
    stockQty: 50,
    reorderLevel: 10,
    createdBy: 'owner_uid',
    ...overrides,
  };
}

function makeCustomer(overrides: Partial<Party> = {}): Party {
  return {
    partyId: 'pty_existing_ali',
    hubId: HUB_ID,
    name: 'Ali Hardware Store',
    urduName: 'علی ہارڈویئر',
    type: 'customer',
    phone: '0300-4129801',
    city: 'Lahore',
    openingBalance: 10000,
    currentBalance: 10000,
    creditLimit: 150000,
    createdBy: 'owner_uid',
    ...overrides,
  };
}

test('1. Walk-in customer invoice works directly without pre-creating a customer', () => {
  const parties: Party[] = [makeCustomer()];
  const product = makeProduct({ salePrice: 850 });

  const plan = resolveInvoiceCustomerPlan({
    mode: 'walkin',
    invoiceType: 'SALE',
    customerName: 'Counter Buyer Bilal',
    customerMobile: '',
    parties,
    userId: 'rep_uid',
  });

  assert.equal(plan.validationError, undefined);
  assert.equal(plan.resolutionKind, 'walkin_cash');
  assert.equal(plan.party.partyId, WALKIN_CASH_PARTY_ID);
  assert.equal(plan.invoicePartyName, 'Counter Buyer Bilal');
  assert.equal(plan.shouldCreatePartyDoc, true);

  const invoicePlan = buildAtomicInvoicePlan({
    idempotencyKey: 'walkin_001',
    userId: 'rep_uid',
    type: 'SALE',
    party: plan.party,
    partyNameOverride: plan.invoicePartyName,
    date: '2026-11-27',
    items: [{ product, qty: 2, unitPrice: 850, currentCost: 600 }],
    discount: 0,
    amountPaid: 1700,
    paymentMethod: 'Cash',
    notes: 'Counter cash sale',
    isOffline: false,
    existingInvoiceCount: 0,
  });

  assert.equal(invoicePlan.netTotal, 1700);
  assert.equal(invoicePlan.amountPaid, 1700);
  assert.equal(invoicePlan.partyBalanceDelta, 0);
  assert.equal(invoicePlan.ledgerRows[0].partyName, 'Counter Buyer Bilal');
  assert.equal(invoicePlan.stockAdjustments[0].stockDelta, -2);
});

test('2. New customer name + mobile number entered on invoice auto-creates customer atomically', () => {
  const parties: Party[] = [makeCustomer()];
  const product = makeProduct({ salePrice: 1000 });

  const plan = resolveInvoiceCustomerPlan({
    mode: 'quick',
    invoiceType: 'SALE',
    customerName: 'Tariq Builders',
    customerMobile: '03001234567',
    parties,
    userId: 'rep_uid',
    generatePartyId: () => 'pty_tariq_001',
  });

  assert.equal(plan.validationError, undefined);
  assert.equal(plan.resolutionKind, 'new_customer_created');
  assert.equal(plan.shouldCreatePartyDoc, true);
  assert.equal(plan.party.partyId, 'pty_tariq_001');
  assert.equal(plan.party.name, 'Tariq Builders');
  assert.equal(plan.party.phone, '0300-1234567');
  assert.equal(plan.party.type, 'customer');

  const invoicePlan = buildAtomicInvoicePlan({
    idempotencyKey: 'new_cust_inv_1',
    userId: 'rep_uid',
    type: 'SALE',
    party: plan.party,
    partyNameOverride: plan.invoicePartyName,
    date: '2026-11-17',
    items: [{ product, qty: 3, unitPrice: 1000, currentCost: 700 }],
    discount: 0,
    amountPaid: 1500,
    paymentMethod: 'Cash',
    notes: 'First bill',
    isOffline: false,
    existingInvoiceCount: 1,
  });

  assert.equal(invoicePlan.netTotal, 3000);
  assert.equal(invoicePlan.amountPaid, 1500);
  assert.equal(invoicePlan.partyBalanceDelta, 1500);
  assert.equal(invoicePlan.ledgerRows.length, 2);
  assert.equal(invoicePlan.ledgerRows[0].debit, 3000);
  assert.equal(invoicePlan.ledgerRows[1].credit, 1500);
});

test('3. Entering the same mobile number again reuses existing customer without creating duplicate', () => {
  const savedTariq = makeCustomer({
    partyId: 'pty_tariq_001',
    name: 'Tariq Builders',
    phone: '0300-1234567',
    openingBalance: 0,
    currentBalance: 1500,
  });
  const parties: Party[] = [makeCustomer(), savedTariq];

  const secondPlan = resolveInvoiceCustomerPlan({
    mode: 'quick',
    invoiceType: 'SALE',
    customerName: 'Tariq Sahab', // even if slightly different name typed
    customerMobile: '+923001234567', // international format for same number
    parties,
    userId: 'rep_uid',
  });

  assert.equal(secondPlan.validationError, undefined);
  assert.equal(secondPlan.resolutionKind, 'existing_mobile_matched');
  assert.equal(secondPlan.shouldCreatePartyDoc, false);
  assert.equal(secondPlan.party.partyId, 'pty_tariq_001');
  assert.equal(secondPlan.invoicePartyName, 'Tariq Builders');
  assert.equal(secondPlan.matchedExistingParty?.partyId, 'pty_tariq_001');
});

test('4. Mobile number invoice search returns all customer invoices sorted newest-first with exact balances', () => {
  const tariq = makeCustomer({
    partyId: 'pty_tariq_001',
    name: 'Tariq Builders',
    phone: '0300-1234567',
    openingBalance: 0,
    currentBalance: 2500,
  });

  const invOlder: Invoice = {
    invoiceId: 'inv_1001',
    hubId: HUB_ID,
    invoiceNo: 'INV-2026-1001',
    offlineTag: '',
    type: 'SALE',
    partyId: 'pty_tariq_001',
    partyName: 'Tariq Builders',
    date: '2026-11-17',
    items: [
      {
        productId: 'prd_brass_handle_8',
        sku: 'YH-BH-08',
        name: '8" Solid Brass Door Handle',
        qty: 3,
        unit: 'pcs',
        unitPrice: 1000,
        costAtSale: 700,
        lineTotal: 3000,
      },
    ],
    subtotal: 3000,
    discount: 0,
    netTotal: 3000,
    amountPaid: 1500,
    paymentMethod: 'Cash',
    notes: 'Older bill',
    status: 'active',
    createdBy: 'rep_uid',
    createdByName: 'Rep One',
  };

  const invNewer: Invoice = {
    invoiceId: 'inv_1002',
    hubId: HUB_ID,
    invoiceNo: 'INV-2026-1002',
    offlineTag: '',
    type: 'SALE',
    partyId: 'pty_tariq_001',
    partyName: 'Tariq Builders',
    date: '2026-11-27',
    items: [
      {
        productId: 'prd_brass_handle_8',
        sku: 'YH-BH-08',
        name: '8" Solid Brass Door Handle',
        qty: 2,
        unit: 'pcs',
        unitPrice: 1200,
        costAtSale: 700,
        lineTotal: 2400,
      },
    ],
    subtotal: 2400,
    discount: 0,
    netTotal: 2400,
    amountPaid: 1400,
    paymentMethod: 'Bank/JazzCash',
    notes: 'Newer bill',
    status: 'active',
    createdBy: 'rep_uid',
    createdByName: 'Rep One',
  };

  const unrelatedInv: Invoice = {
    ...invNewer,
    invoiceId: 'inv_9999',
    invoiceNo: 'INV-2026-9999',
    partyId: 'pty_existing_ali',
    partyName: 'Ali Hardware Store',
  };

  const result = searchInvoicesByCustomerMobile({
    queryMobile: '923001234567',
    parties: [makeCustomer(), tariq],
    invoices: [invOlder, unrelatedInv, invNewer],
  });

  assert.equal(result.validMobile, true);
  assert.equal(result.normalizedMobile, '03001234567');
  assert.equal(result.formattedMobile, '0300-1234567');
  assert.equal(result.primaryParty?.partyId, 'pty_tariq_001');
  assert.equal(result.invoices.length, 2);

  // Newest first
  assert.equal(result.invoices[0].invoice.invoiceNo, 'INV-2026-1002');
  assert.equal(result.invoices[0].remainingBalance, 1000);
  assert.equal(result.invoices[1].invoice.invoiceNo, 'INV-2026-1001');
  assert.equal(result.invoices[1].remainingBalance, 1500);

  assert.equal(result.summary.totalInvoices, 2);
  assert.equal(result.summary.totalAmount, 5400);
  assert.equal(result.summary.totalPaid, 2900);
  assert.equal(result.summary.totalRemaining, 2500);
});

test('5. Old invoice retains exact historical rates, totals, and PDF output after product price increases', () => {
  const customer = makeCustomer({ partyId: 'pty_tariq_001', name: 'Tariq Builders', phone: '0300-1234567' });
  const oldInvoice: Invoice = {
    invoiceId: 'inv_10_days_ago',
    hubId: HUB_ID,
    invoiceNo: 'INV-2026-0850',
    offlineTag: '',
    type: 'SALE',
    partyId: 'pty_tariq_001',
    partyName: 'Tariq Builders',
    date: '2026-11-17',
    items: [
      {
        productId: 'prd_brass_handle_8',
        sku: 'YH-BH-08',
        name: '8" Solid Brass Door Handle',
        qty: 4,
        unit: 'pcs',
        unitPrice: 750, // historical price 10 days ago
        costAtSale: 550,
        lineTotal: 3000,
      },
    ],
    subtotal: 3000,
    discount: 100,
    netTotal: 2900,
    amountPaid: 2000,
    paymentMethod: 'Cash',
    notes: 'Historical invoice test',
    status: 'active',
    createdBy: 'owner_uid',
    createdByName: 'Yahya Owner',
  };

  // Current product sale price increased from Rs 750 to Rs 1250
  const updatedCatalogProduct = makeProduct({
    productId: 'prd_brass_handle_8',
    salePrice: 1250,
  });
  const productsMap = new Map<string, Product>([[updatedCatalogProduct.productId, updatedCatalogProduct]]);

  const searchResult = searchInvoicesByCustomerMobile({
    queryMobile: '03001234567',
    parties: [customer],
    invoices: [oldInvoice],
  });

  const found = searchResult.invoices[0].invoice;
  assert.equal(found.items[0].unitPrice, 750);
  assert.equal(found.items[0].lineTotal, 3000);
  assert.equal(found.netTotal, 2900);
  assert.equal(searchResult.invoices[0].remainingBalance, 900);

  // Verify A4 & 80mm PDF generation keeps historical Rs 750 / Rs 3,000 / Rs 2,900 verbatim
  const a4Doc = createInvoicePdf(found, 'a4', customer, productsMap);
  const thermalDoc = createInvoicePdf(found, 'thermal', customer, productsMap);
  const a4Content = a4Doc.output();
  const thermalContent = thermalDoc.output();

  assert.ok(a4Content.includes('750'), 'A4 PDF should include historical unit rate Rs 750');
  assert.ok(!a4Content.includes('1,250'), 'A4 PDF must NOT recalculate using new catalog rate Rs 1,250');
  assert.ok(thermalContent.includes('750'), '80mm PDF should include historical unit rate Rs 750');
  assert.ok(!thermalContent.includes('1,250'), '80mm PDF must NOT recalculate using new catalog rate Rs 1,250');
});

test('6. Mobile normalization across formats and strict rejection of missing/invalid numbers', () => {
  const validFormats = [
    '03001234567',
    '+923001234567',
    '923001234567',
    '0300-1234567',
    '0300 123 4567',
    '00923001234567',
    '+9203001234567',
    '3001234567',
    '۰۳۰۰-۱۲۳۴۵۶۷',
  ];

  for (const fmt of validFormats) {
    assert.equal(normalizeMobileNumber(fmt), '03001234567', `Expected ${fmt} to normalize to 03001234567`);
    assert.equal(formatMobileDisplay(fmt), '0300-1234567');
  }

  const invalidNumbers = ['', '   ', '000', '123', '0300', '0300-0000000', '00000000000', 'N/A', 'walkin'];
  const custEmptyPhone = makeCustomer({ partyId: 'pty_no_phone_1', name: 'Customer A', phone: '' });
  const custZeroPhone = makeCustomer({ partyId: 'pty_bad_phone_2', name: 'Customer B', phone: '000' });
  const custPlaceholder = makeCustomer({ partyId: 'pty_placeholder_3', name: 'Customer C', phone: '0300-0000000' });

  for (const bad of invalidNumbers) {
    assert.equal(normalizeMobileNumber(bad), null, `Expected invalid "${bad}" to normalize to null`);
    assert.equal(
      findPartyByMobile([custEmptyPhone, custZeroPhone, custPlaceholder], bad),
      null,
      `Invalid phone "${bad}" must never match or merge unrelated customers`
    );
  }
});

test('7. Cash customer without mobile saves cleanly without creating duplicate or broken customer records', () => {
  const existingWalkIn = buildWalkInCashParty('owner_uid');
  const parties: Party[] = [makeCustomer(), existingWalkIn];

  const cashPlan1 = resolveInvoiceCustomerPlan({
    mode: 'quick',
    invoiceType: 'SALE',
    customerName: 'Cash Buyer One',
    customerMobile: '',
    parties,
    userId: 'rep_uid',
  });

  const cashPlan2 = resolveInvoiceCustomerPlan({
    mode: 'walkin',
    invoiceType: 'SALE',
    customerName: '',
    customerMobile: '',
    parties,
    userId: 'rep_uid',
  });

  assert.equal(cashPlan1.validationError, undefined);
  assert.equal(cashPlan1.resolutionKind, 'walkin_cash');
  assert.equal(cashPlan1.party.partyId, WALKIN_CASH_PARTY_ID);
  assert.equal(cashPlan1.invoicePartyName, 'Cash Buyer One');
  assert.equal(cashPlan1.shouldCreatePartyDoc, false); // reuses single shared system walk-in party

  assert.equal(cashPlan2.validationError, undefined);
  assert.equal(cashPlan2.resolutionKind, 'walkin_cash');
  assert.equal(cashPlan2.party.partyId, WALKIN_CASH_PARTY_ID);
  assert.equal(cashPlan2.invoicePartyName, WALKIN_CASH_PARTY_NAME);
  assert.equal(cashPlan2.shouldCreatePartyDoc, false);

  // Searching with empty or placeholder mobile returns invalidMobile=false and never dumps walk-in bills
  const emptySearch = searchInvoicesByCustomerMobile({
    queryMobile: '',
    parties,
    invoices: [],
  });
  assert.equal(emptySearch.validMobile, false);
  assert.equal(emptySearch.invoices.length, 0);
});

test('8. Existing customer balances, old invoices, and accounting totals remain unchanged by search', () => {
  const ali = makeCustomer({
    partyId: 'pty_existing_ali',
    name: 'Ali Hardware Store',
    phone: '0300-4129801',
    openingBalance: 10000,
    currentBalance: 12500,
  });

  const oldInv: Invoice = {
    invoiceId: 'inv_ali_1',
    hubId: HUB_ID,
    invoiceNo: 'INV-2026-0500',
    offlineTag: '',
    type: 'SALE',
    partyId: 'pty_existing_ali',
    partyName: 'Ali Hardware Store',
    date: '2026-11-10',
    items: [
      {
        productId: 'prd_brass_handle_8',
        sku: 'YH-BH-08',
        name: '8" Solid Brass Door Handle',
        qty: 5,
        unit: 'pcs',
        unitPrice: 900,
        costAtSale: 600,
        lineTotal: 4500,
      },
    ],
    subtotal: 4500,
    discount: 0,
    netTotal: 4500,
    amountPaid: 2000,
    paymentMethod: 'Credit',
    notes: 'Old credit bill',
    status: 'active',
    createdBy: 'owner_uid',
    createdByName: 'Yahya Owner',
  };

  const partiesSnapshot = JSON.stringify([ali]);
  const invoicesSnapshot = JSON.stringify([oldInv]);

  const searchRes = searchInvoicesByCustomerMobile({
    queryMobile: '03004129801',
    parties: [ali],
    invoices: [oldInv],
  });

  assert.equal(searchRes.primaryParty?.currentBalance, 12500);
  assert.equal(searchRes.invoices[0].remainingBalance, 2500);

  // Strict immutability guarantee: search never mutates parties or invoices
  assert.equal(JSON.stringify([ali]), partiesSnapshot);
  assert.equal(JSON.stringify([oldInv]), invoicesSnapshot);

  // Subsequent credit sale plan updates balance delta accurately on top of existing customer
  const product = makeProduct({ salePrice: 950 });
  const nextPlan = buildAtomicInvoicePlan({
    idempotencyKey: 'ali_next_sale',
    userId: 'owner_uid',
    type: 'SALE',
    party: ali,
    date: '2026-11-27',
    items: [{ product, qty: 2, unitPrice: 950, currentCost: 600 }],
    discount: 100,
    amountPaid: 500,
    paymentMethod: 'Credit',
    notes: 'Follow-up bill',
    isOffline: false,
    existingInvoiceCount: 5,
  });

  // NetTotal = 1900 - 100 = 1800; Paid = 500 -> Delta = +1300 (new balance would be 12500 + 1300 = 13800)
  assert.equal(nextPlan.netTotal, 1800);
  assert.equal(nextPlan.partyBalanceDelta, 1300);
});

test('9. Vendor list search matches name, mobile formats, vendor code, and respects role permissions', () => {
  const cust = makeCustomer({
    partyId: 'pty_cust_1',
    name: 'Usman Hardware',
    type: 'customer',
    phone: '0321-1112233',
  });
  const vendor = makeCustomer({
    partyId: 'pty_chenab_foundry',
    name: 'Chenab Brass Foundry',
    urduName: 'چناب فاؤنڈری',
    type: 'vendor',
    phone: '0300-4129801',
    city: 'Gujranwala',
    currentBalance: -45000,
  });
  const bothParty = makeCustomer({
    partyId: 'pty_bilal_both',
    name: 'Bilal Traders',
    type: 'both',
    phone: '0333-7710042',
  });

  const all = [cust, vendor, bothParty];

  // Vendors filter returns vendor + both only
  const vendorsOnly = filterPartiesByQuery(all, {
    filterType: 'vendor',
    search: '',
    canManageVendors: true,
  });
  assert.deepEqual(
    vendorsOnly.map((p) => p.partyId),
    ['pty_chenab_foundry', 'pty_bilal_both']
  );

  // Search by vendor name
  assert.equal(
    filterPartiesByQuery(all, { filterType: 'vendor', search: 'Chenab', canManageVendors: true })[0]
      ?.partyId,
    'pty_chenab_foundry'
  );

  // Search by vendor code
  assert.equal(
    filterPartiesByQuery(all, {
      filterType: 'vendor',
      search: 'pty_chenab_foundry',
      canManageVendors: true,
    })[0]?.partyId,
    'pty_chenab_foundry'
  );

  // Search by mobile number (hyphenated, digits-only, and +92 formats)
  for (const mobQuery of ['0300-4129801', '03004129801', '+923004129801']) {
    assert.equal(
      filterPartiesByQuery(all, {
        filterType: 'vendor',
        search: mobQuery,
        canManageVendors: true,
      })[0]?.partyId,
      'pty_chenab_foundry'
    );
  }

  // Legacy cashier without vendor permission cannot view vendor accounts
  const restricted = filterPartiesByQuery(all, {
    filterType: 'ALL',
    search: '',
    canManageVendors: false,
  });
  assert.equal(restricted.some((p) => p.partyId === 'pty_chenab_foundry'), false);
});

