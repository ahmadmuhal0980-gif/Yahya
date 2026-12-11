import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAtomicInvoicePlan,
  buildVoidInvoicePlan,
} from '../src/services/accountingEngine';
import {
  buildVendorLedgerAccount,
  buildVendorPaymentsHistory,
  buildVendorPurchaseBills,
  extractSupplierInvoiceNo,
  filterVendorsByQuery,
} from '../src/services/vendorHistoryEngine';
import { HUB_ID, type Invoice, type LedgerEntry, type Party, type Product } from '../src/types';

function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    productId: 'prd_hinge_ss',
    hubId: HUB_ID,
    sku: 'YH-HG-04',
    name: '4" Stainless Door Hinge',
    urduAlias: 'سٹیل قبضہ',
    category: 'Hinges',
    unit: 'pcs',
    primaryVendorId: 'pty_chenab_foundry',
    salePrice: 450,
    stockQty: 100,
    reorderLevel: 20,
    createdBy: 'owner_uid',
    ...overrides,
  };
}

function makeVendor(overrides: Partial<Party> = {}): Party {
  return {
    partyId: 'pty_chenab_foundry',
    hubId: HUB_ID,
    name: 'Chenab Brass Foundry',
    urduName: 'چناب براس فاؤنڈری',
    type: 'vendor',
    phone: '0333-7710042',
    city: 'Gujranwala',
    openingBalance: -15000,
    currentBalance: -15000,
    creditLimit: 300000,
    createdBy: 'owner_uid',
    ...overrides,
  };
}

function makeBothParty(overrides: Partial<Party> = {}): Party {
  return {
    partyId: 'pty_sialkot_metals',
    hubId: HUB_ID,
    name: 'Sialkot Metals Co',
    urduName: 'سیالکوٹ میٹلز',
    type: 'both',
    phone: '0345-6109934',
    city: 'Sialkot',
    openingBalance: 0,
    currentBalance: 0,
    creditLimit: 200000,
    createdBy: 'owner_uid',
    ...overrides,
  };
}

function buildScenarioData() {
  const vendor = makeVendor();
  const bothParty = makeBothParty();
  const customerOnly: Party = {
    partyId: 'pty_ali_customer',
    hubId: HUB_ID,
    name: 'Ali Hardware Store',
    urduName: 'علی ہارڈویئر',
    type: 'customer',
    phone: '0300-4129801',
    city: 'Lahore',
    openingBalance: 5000,
    currentBalance: 5000,
    creditLimit: 100000,
    createdBy: 'owner_uid',
  };

  const product = makeProduct();

  // Opening balance ledger entry (-15,000 payable)
  const openingEntry: LedgerEntry = {
    entryId: `ldg_open_${vendor.partyId}`,
    hubId: HUB_ID,
    partyId: vendor.partyId,
    partyName: vendor.name,
    invoiceId: '',
    invoiceNo: '',
    entryType: 'OPENING',
    date: '2026-01-01',
    debit: 0,
    credit: 15000,
    paymentMethod: 'Adjustment',
    notes: 'Opening balance',
    createdBy: 'owner_uid',
  };

  // Purchase Bill 1: Jan 10, Rs 25,000 (Rs 10,000 Cash paid upfront -> Rs 15,000 unpaid)
  const pur1Plan = buildAtomicInvoicePlan({
    idempotencyKey: 'pur_2026_01_10_key1',
    userId: 'owner_uid',
    type: 'PURCHASE',
    party: vendor,
    date: '2026-01-10',
    items: [{ product, qty: 100, unitPrice: 250, currentCost: 240 }],
    discount: 0,
    amountPaid: 10000,
    paymentMethod: 'Cash',
    notes: 'Supplier Inv #CB-1042 · Brass batch',
    isOffline: false,
    existingInvoiceCount: 0,
  });

  const pur1Invoice: Invoice = {
    invoiceId: pur1Plan.invoiceId,
    hubId: HUB_ID,
    invoiceNo: pur1Plan.invoiceNo,
    offlineTag: pur1Plan.offlineTag,
    type: 'PURCHASE',
    partyId: vendor.partyId,
    partyName: vendor.name,
    date: '2026-01-10',
    items: pur1Plan.lineItems,
    subtotal: pur1Plan.subtotal,
    discount: pur1Plan.discount,
    netTotal: pur1Plan.netTotal,
    amountPaid: pur1Plan.amountPaid,
    paymentMethod: 'Cash',
    notes: 'Supplier Inv #CB-1042 · Brass batch',
    status: 'active',
    createdBy: 'owner_uid',
    createdByName: 'Owner',
  };

  // Standalone Vendor Payment: Jan 20, Rs 20,000 via Bank/JazzCash (unlinked / advance against account)
  const standalonePayment: LedgerEntry = {
    entryId: 'ldg_pay_20260120_bank1',
    hubId: HUB_ID,
    partyId: vendor.partyId,
    partyName: vendor.name,
    invoiceId: '',
    invoiceNo: '',
    entryType: 'PAYMENT_MADE',
    date: '2026-01-20',
    debit: 20000,
    credit: 0,
    paymentMethod: 'Bank/JazzCash',
    notes: 'JazzCash Ref JC-88412',
    createdBy: 'owner_uid',
  };

  // Purchase Bill 2: Feb 05, Rs 18,000 (Rs 0 paid -> fully Unpaid, recorded at historical rate Rs 300)
  const pur2Plan = buildAtomicInvoicePlan({
    idempotencyKey: 'pur_2026_02_05_key2',
    userId: 'rep_uid',
    type: 'PURCHASE',
    party: vendor,
    date: '2026-02-05',
    items: [{ product, qty: 60, unitPrice: 300, currentCost: 245 }],
    discount: 0,
    amountPaid: 0,
    paymentMethod: 'Credit',
    notes: 'Monthly hinge stock replenishment',
    isOffline: false,
    existingInvoiceCount: 1,
  });

  const pur2Invoice: Invoice = {
    invoiceId: pur2Plan.invoiceId,
    hubId: HUB_ID,
    invoiceNo: pur2Plan.invoiceNo,
    offlineTag: pur2Plan.offlineTag,
    type: 'PURCHASE',
    partyId: vendor.partyId,
    partyName: vendor.name,
    date: '2026-02-05',
    items: pur2Plan.lineItems,
    subtotal: pur2Plan.subtotal,
    discount: pur2Plan.discount,
    netTotal: pur2Plan.netTotal,
    amountPaid: pur2Plan.amountPaid,
    paymentMethod: 'Credit',
    notes: 'Monthly hinge stock replenishment',
    status: 'active',
    createdBy: 'rep_uid',
    createdByName: 'Rep Bilal',
  };

  // Purchase Bill 3 (later voided): Feb 12, Rs 12,000 unpaid -> voided on Feb 13
  const pur3Plan = buildAtomicInvoicePlan({
    idempotencyKey: 'pur_2026_02_12_key3',
    userId: 'owner_uid',
    type: 'PURCHASE',
    party: vendor,
    date: '2026-02-12',
    items: [{ product, qty: 40, unitPrice: 300, currentCost: 260 }],
    discount: 0,
    amountPaid: 0,
    paymentMethod: 'Credit',
    notes: 'Supplier Bill No: CB-1099',
    isOffline: false,
    existingInvoiceCount: 2,
  });

  const pur3InvoiceVoided: Invoice = {
    invoiceId: pur3Plan.invoiceId,
    hubId: HUB_ID,
    invoiceNo: pur3Plan.invoiceNo,
    offlineTag: pur3Plan.offlineTag,
    type: 'PURCHASE',
    partyId: vendor.partyId,
    partyName: vendor.name,
    date: '2026-02-12',
    items: pur3Plan.lineItems,
    subtotal: pur3Plan.subtotal,
    discount: pur3Plan.discount,
    netTotal: pur3Plan.netTotal,
    amountPaid: pur3Plan.amountPaid,
    paymentMethod: 'Credit',
    notes: 'Supplier Bill No: CB-1099',
    status: 'voided',
    createdBy: 'owner_uid',
    createdByName: 'Owner',
  };

  const voidPlan = buildVoidInvoicePlan({
    ...pur3InvoiceVoided,
    status: 'active',
  });
  const voidLedgerEntry: LedgerEntry = {
    entryId: `ldg_void_${pur3InvoiceVoided.invoiceId}`,
    hubId: HUB_ID,
    partyId: vendor.partyId,
    partyName: vendor.name,
    invoiceId: pur3InvoiceVoided.invoiceId,
    invoiceNo: pur3InvoiceVoided.invoiceNo,
    entryType: voidPlan.entryType,
    date: '2026-02-13',
    debit: voidPlan.debit,
    credit: voidPlan.credit,
    paymentMethod: 'Adjustment',
    notes: `Voided invoice ${pur3InvoiceVoided.invoiceNo}`,
    createdBy: 'owner_uid',
  };

  // True final balance for Chenab Brass Foundry:
  // Opening: -15,000
  // Pur 1: -25,000 + 10,000 = -30,000
  // Standalone Payment: +20,000 = -10,000
  // Pur 2: -18,000 = -28,000
  // Pur 3 (+void): -12,000 + 12,000 = -28,000
  const syncedVendor: Party = {
    ...vendor,
    currentBalance: -28000,
  };

  // Unrelated customer invoice and payment (must never leak into vendor reports)
  const unrelatedSaleInv: Invoice = {
    invoiceId: 'inv_sale_ali_1',
    hubId: HUB_ID,
    invoiceNo: 'INV-2026-1001',
    offlineTag: '',
    type: 'SALE',
    partyId: customerOnly.partyId,
    partyName: customerOnly.name,
    date: '2026-02-10',
    items: [],
    subtotal: 5000,
    discount: 0,
    netTotal: 5000,
    amountPaid: 5000,
    paymentMethod: 'Cash',
    notes: 'Counter sale',
    status: 'active',
    createdBy: 'owner_uid',
    createdByName: 'Owner',
  };

  const ledgerEntries: LedgerEntry[] = [
    openingEntry,
    ...pur1Plan.ledgerRows,
    standalonePayment,
    ...pur2Plan.ledgerRows,
    ...pur3Plan.ledgerRows,
    voidLedgerEntry,
  ];

  const invoices: Invoice[] = [
    pur1Invoice,
    pur2Invoice,
    pur3InvoiceVoided,
    unrelatedSaleInv,
  ];

  return {
    parties: [customerOnly, syncedVendor, bothParty],
    vendor: syncedVendor,
    bothParty,
    customerOnly,
    invoices,
    ledgerEntries,
  };
}

test('1. Vendor search matches by vendor name, Urdu name, mobile number (all formats), and vendor code', () => {
  const { parties } = buildScenarioData();

  // Name
  const byName = filterVendorsByQuery(parties, 'chenab', true);
  assert.equal(byName.length, 1);
  assert.equal(byName[0].partyId, 'pty_chenab_foundry');

  // Mobile formats: spaceless, dashed, +92
  assert.equal(filterVendorsByQuery(parties, '03337710042', true)[0]?.partyId, 'pty_chenab_foundry');
  assert.equal(filterVendorsByQuery(parties, '0333-7710042', true)[0]?.partyId, 'pty_chenab_foundry');
  assert.equal(filterVendorsByQuery(parties, '+923337710042', true)[0]?.partyId, 'pty_chenab_foundry');

  // Vendor code
  assert.equal(filterVendorsByQuery(parties, 'pty_sialkot_metals', true)[0]?.partyId, 'pty_sialkot_metals');

  // Customer-only party must not appear in vendor list
  assert.equal(filterVendorsByQuery(parties, 'Ali Hardware', true).length, 0);

  // RBAC: cashier cannot manage/search vendors
  assert.equal(filterVendorsByQuery(parties, '', false).length, 0);
});

test('2. Vendor Ledger shows chronological purchase & payment entries with accurate running balance reconciling to vendor.currentBalance', () => {
  const { vendor, ledgerEntries, invoices } = buildScenarioData();

  const account = buildVendorLedgerAccount({
    vendor,
    ledgerEntries,
    invoices,
    fromDate: '2026-01-01',
    toDate: '2026-12-31',
  });

  // Chronological order: Opening (Jan 01), Pur1 (Jan 10), Pay1 (Jan 10), Standalone Pay (Jan 20), Pur2 (Feb 05), Pur3 (Feb 12), Void3 (Feb 13)
  assert.equal(account.rows.length, 7);
  assert.deepEqual(
    account.rows.map((r) => r.date),
    ['2026-01-01', '2026-01-10', '2026-01-10', '2026-01-20', '2026-02-05', '2026-02-12', '2026-02-13']
  );

  // Purchase bill comes before same-day upfront payment
  assert.equal(account.rows[1].entryType, 'INVOICE_PURCHASE');
  assert.equal(account.rows[1].runningPayableBalance, 40000); // 15,000 + 25,000
  assert.equal(account.rows[2].entryType, 'PAYMENT_MADE');
  assert.equal(account.rows[2].runningPayableBalance, 30000); // 40,000 - 10,000

  // Standalone payment Jan 20
  assert.equal(account.rows[3].runningPayableBalance, 10000); // 30,000 - 20,000

  // Pur 2 Feb 05
  assert.equal(account.rows[4].runningPayableBalance, 28000);

  // Pur 3 Feb 12 + Void Feb 13 net back to 28,000
  assert.equal(account.rows[5].runningPayableBalance, 40000);
  assert.equal(account.rows[6].typeLabel, 'Bill Void Reversal');
  assert.equal(account.rows[6].runningPayableBalance, 28000);

  // Reconciles 100% with Party.currentBalance (-28,000)
  assert.equal(account.currentOutstandingBalance, 28000);
  assert.equal(account.currentSignedBalance, vendor.currentBalance);
});

test('3. Vendor Ledger date filtering preserves prior opening balance and never corrupts running balance', () => {
  const { vendor, ledgerEntries, invoices } = buildScenarioData();

  const febOnly = buildVendorLedgerAccount({
    vendor,
    ledgerEntries,
    invoices,
    fromDate: '2026-02-01',
    toDate: '2026-02-28',
  });

  // Prior balance before Feb 1 is Rs 10,000 payable
  assert.equal(febOnly.openingPayableBeforePeriod, 10000);
  assert.equal(febOnly.rows.length, 3); // Pur2, Pur3, Void3
  assert.equal(febOnly.rows[0].runningPayableBalance, 28000);
  assert.equal(febOnly.periodTotalPurchases, 30000); // 18,000 + 12,000
  assert.equal(febOnly.periodTotalPayments, 0); // Void reversal is NOT counted as cash payment
  assert.equal(febOnly.currentOutstandingBalance, 28000);
});

test('4. Vendor Payments shows ONLY real vendor payouts (excludes purchase bills, void reversals, and return refunds)', () => {
  const { vendor, bothParty, ledgerEntries, invoices } = buildScenarioData();

  const history = buildVendorPaymentsHistory({
    vendor,
    ledgerEntries,
    invoices,
    fromDate: '2026-01-01',
    toDate: '2026-12-31',
    paymentMethod: 'ALL',
  });

  // Only 2 real payments: Jan 20 Rs 20,000 Bank/JazzCash (advance/unlinked), Jan 10 Rs 10,000 Cash (linked to PUR-2026-1001)
  assert.equal(history.paymentCount, 2);
  assert.equal(history.totalPaid, 30000);
  assert.equal(history.linkedPaymentCount, 1);
  assert.equal(history.advancePaymentCount, 1);

  // Sorted newest first
  assert.equal(history.rows[0].date, '2026-01-20');
  assert.equal(history.rows[0].isAdvancePayment, true);
  assert.equal(history.rows[0].relatedInvoiceLabel, 'Advance / Unlinked Payment');
  assert.equal(history.rows[1].date, '2026-01-10');
  assert.equal(history.rows[1].isAdvancePayment, false);
  assert.equal(history.rows[1].relatedInvoiceNo, 'PUR-2026-1001');

  // Customer sales-return refund on a 'both' party must NOT appear in Vendor Payments
  const returnInvoice: Invoice = {
    invoiceId: 'inv_ret_1',
    hubId: HUB_ID,
    invoiceNo: 'RET-2026-2001',
    offlineTag: '',
    type: 'RETURN',
    partyId: bothParty.partyId,
    partyName: bothParty.name,
    date: '2026-02-15',
    items: [],
    subtotal: 2000,
    discount: 0,
    netTotal: 2000,
    amountPaid: 2000,
    paymentMethod: 'Cash',
    notes: 'Return refund',
    status: 'active',
    createdBy: 'owner_uid',
    createdByName: 'Owner',
  };
  const returnRefundLedger: LedgerEntry = {
    entryId: 'ldg_ret_refund_2',
    hubId: HUB_ID,
    partyId: bothParty.partyId,
    partyName: bothParty.name,
    invoiceId: returnInvoice.invoiceId,
    invoiceNo: returnInvoice.invoiceNo,
    entryType: 'PAYMENT_MADE',
    date: '2026-02-15',
    debit: 2000,
    credit: 0,
    paymentMethod: 'Cash',
    notes: `Cash refunded on return ${returnInvoice.invoiceNo}`,
    createdBy: 'owner_uid',
  };

  const bothHistory = buildVendorPaymentsHistory({
    vendor: bothParty,
    ledgerEntries: [returnRefundLedger],
    invoices: [returnInvoice],
    fromDate: '2026-01-01',
    toDate: '2026-12-31',
  });
  assert.equal(bothHistory.paymentCount, 0);
});

test('5. Vendor Payments filters accurately by date range and payment method', () => {
  const { vendor, ledgerEntries, invoices } = buildScenarioData();

  const bankOnly = buildVendorPaymentsHistory({
    vendor,
    ledgerEntries,
    invoices,
    fromDate: '2026-01-01',
    toDate: '2026-12-31',
    paymentMethod: 'Bank/JazzCash',
  });
  assert.equal(bankOnly.paymentCount, 1);
  assert.equal(bankOnly.totalPaid, 20000);
  assert.equal(bankOnly.rows[0].paymentMethod, 'Bank/JazzCash');

  const janEarlyCash = buildVendorPaymentsHistory({
    vendor,
    ledgerEntries,
    invoices,
    fromDate: '2026-01-01',
    toDate: '2026-01-15',
    paymentMethod: 'Cash',
  });
  assert.equal(janEarlyCash.paymentCount, 1);
  assert.equal(janEarlyCash.totalPaid, 10000);
});

test('6. Purchase Bills displays ONLY purchase invoices for selected vendor with accurate totals & supplier invoice extraction', () => {
  const { vendor, invoices } = buildScenarioData();

  assert.equal(extractSupplierInvoiceNo('Supplier Inv #CB-1042 · Brass batch'), 'CB-1042');
  assert.equal(extractSupplierInvoiceNo('Supplier Bill No: CB-1099'), 'CB-1099');
  assert.equal(extractSupplierInvoiceNo('Monthly hinge stock replenishment'), '');

  const bills = buildVendorPurchaseBills({
    vendor,
    invoices,
    fromDate: '2026-01-01',
    toDate: '2026-12-31',
  });

  // 3 purchase bills (2 active + 1 voided), unrelated SALE invoice excluded
  assert.equal(bills.billCount, 3);
  assert.equal(bills.activeBillCount, 2);

  // Totals count active bills only: 25,000 + 18,000 = 43,000; paid = 10,000; outstanding = 33,000
  assert.equal(bills.totalPurchases, 43000);
  assert.equal(bills.totalPaid, 10000);
  assert.equal(bills.totalOutstanding, 33000);

  // Status checks
  assert.equal(bills.rows[0].paymentStatus, 'Voided'); // Feb 12
  assert.equal(bills.rows[0].outstandingAmount, 0);
  assert.equal(bills.rows[1].paymentStatus, 'Unpaid'); // Feb 05
  assert.equal(bills.rows[1].supplierInvoiceNo, '');
  assert.equal(bills.rows[2].paymentStatus, 'Partial'); // Jan 10
  assert.equal(bills.rows[2].supplierInvoiceNo, 'CB-1042');
  assert.equal(bills.rows[2].outstandingAmount, 15000);
});

test('7. Clicking a Purchase Bill or Ledger Purchase row preserves original historical items and rates', () => {
  const { vendor, ledgerEntries, invoices } = buildScenarioData();

  const bills = buildVendorPurchaseBills({
    vendor,
    invoices,
    fromDate: '2026-01-01',
    toDate: '2026-12-31',
  });

  // Jan 10 bill had unitPrice 250; Feb 05 bill had unitPrice 300
  const janBill = bills.rows.find((r) => r.internalInvoiceNo === 'PUR-2026-1001');
  const febBill = bills.rows.find((r) => r.internalInvoiceNo === 'PUR-2026-1002');
  assert.ok(janBill);
  assert.ok(febBill);
  assert.equal(janBill.invoice.items[0].unitPrice, 250);
  assert.equal(febBill.invoice.items[0].unitPrice, 300);

  // Ledger row links directly to the exact same historical Invoice object
  const ledger = buildVendorLedgerAccount({
    vendor,
    ledgerEntries,
    invoices,
    fromDate: '2026-01-01',
    toDate: '2026-12-31',
  });
  const janLedgerRow = ledger.rows.find((r) => r.reference === 'PUR-2026-1001' && r.purchaseAmount > 0);
  assert.ok(janLedgerRow?.linkedInvoice);
  assert.equal(janLedgerRow.linkedInvoice.items[0].unitPrice, 250);
});

test('8. Opening balance fallback works when a legacy vendor has openingBalance without an explicit OPENING ledger entry', () => {
  const legacyVendor = makeVendor({
    partyId: 'pty_legacy_vendor',
    name: 'Legacy Foundry',
    openingBalance: -12000,
    currentBalance: -12000,
  });

  const ledger = buildVendorLedgerAccount({
    vendor: legacyVendor,
    ledgerEntries: [],
    invoices: [],
    fromDate: '2026-01-01',
    toDate: '2026-12-31',
  });

  assert.equal(ledger.openingPayableBeforePeriod, 12000);
  assert.equal(ledger.currentOutstandingBalance, 12000);
});
