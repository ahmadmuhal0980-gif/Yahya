import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAtomicInvoicePlan,
  buildVoidInvoicePlan,
  computeCostAfterPurchaseVoid,
  computePartyReceivablesAndPayables,
  computeSignedOpeningBalance,
  computeWeightedAverageCost,
  getDefaultPaymentStateForInvoiceType,
  reconcilePartyLedgerBalance,
  resolveInvoiceAmountPaid,
} from '../src/services/accountingEngine';
import {
  buildBalanceSheetReport,
  buildPartyLedgerReport,
} from '../src/services/reportEngine';
import {
  HUB_ID,
  type Expense,
  type Invoice,
  type LedgerEntry,
  type Party,
  type Product,
  type ProductCost,
} from '../src/types';

function makeParty(overrides: Partial<Party> = {}): Party {
  return {
    partyId: 'pty_1',
    hubId: HUB_ID,
    name: 'Test Party',
    urduName: '',
    type: 'customer',
    phone: '0300-0000000',
    city: 'Lahore',
    openingBalance: 0,
    currentBalance: 0,
    creditLimit: 100000,
    createdBy: 'owner_1',
    ...overrides,
  };
}

function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    productId: 'prd_1',
    hubId: HUB_ID,
    sku: 'YH-01',
    name: 'Brass Handle',
    urduAlias: '',
    category: 'Door Locks & Handles',
    unit: 'pcs',
    primaryVendorId: 'pty_vendor',
    salePrice: 1000,
    stockQty: 40,
    reorderLevel: 10,
    createdBy: 'owner_1',
    ...overrides,
  };
}

test('Stage 1.1: Customer credits (-1) and vendor advances (+) are isolated by party.type', () => {
  const customerReceivable = makeParty({
    partyId: 'pty_c_pos',
    name: 'Receivable Customer',
    type: 'customer',
    currentBalance: 5000,
  });
  const customerOverpaid = makeParty({
    partyId: 'pty_c_neg',
    name: 'Walk-in / Return Credit Customer',
    type: 'customer',
    currentBalance: -1, // e.g. Rs 1 return credit or overpayment
  });
  const vendorPayable = makeParty({
    partyId: 'pty_v_neg',
    name: 'Creditor Vendor',
    type: 'vendor',
    currentBalance: -12000,
  });
  const vendorAdvance = makeParty({
    partyId: 'pty_v_pos',
    name: 'Advance Vendor',
    type: 'vendor',
    currentBalance: 2500,
  });
  const dualParty = makeParty({
    partyId: 'pty_both',
    name: 'Dual Partner',
    type: 'both',
    currentBalance: -400,
  });

  const summary = computePartyReceivablesAndPayables([
    customerReceivable,
    customerOverpaid,
    vendorPayable,
    vendorAdvance,
    dualParty,
  ]);

  assert.equal(summary.customerReceivables, 5000);
  assert.equal(summary.customerCredits, 1);
  assert.equal(summary.vendorPayables, 12400); // 12000 + 400 (NOT 12401!)
  assert.equal(summary.vendorAdvances, 2500);
});

test('Stage 1.2: Purchase Bill defaults to Credit/0 and blocks silent full-cash booking when Amount Paid is blank', () => {
  const purDefaults = getDefaultPaymentStateForInvoiceType('PURCHASE');
  assert.equal(purDefaults.paymentMethod, 'Credit');
  assert.equal(purDefaults.amountPaid, '0');

  const retDefaults = getDefaultPaymentStateForInvoiceType('RETURN');
  assert.equal(retDefaults.paymentMethod, 'Credit');
  assert.equal(retDefaults.amountPaid, '0');

  const saleDefaults = getDefaultPaymentStateForInvoiceType('SALE');
  assert.equal(saleDefaults.paymentMethod, 'Cash');
  assert.equal(saleDefaults.amountPaid, '');

  // Blank input on Cash Purchase must NOT default to full netTotal
  const blankCashPurchase = resolveInvoiceAmountPaid({
    invoiceType: 'PURCHASE',
    paymentMethod: 'Cash',
    amountPaidInput: '',
    netTotal: 15000,
  });
  assert.equal(blankCashPurchase.amountPaid, 0);
  assert.equal(blankCashPurchase.requiresExplicitAmount, true);

  // Explicit partial payment on Purchase books exact unpaid payable
  const partialCashPurchase = resolveInvoiceAmountPaid({
    invoiceType: 'PURCHASE',
    paymentMethod: 'Cash',
    amountPaidInput: '5000',
    netTotal: 15000,
  });
  assert.equal(partialCashPurchase.amountPaid, 5000);
  assert.equal(partialCashPurchase.requiresExplicitAmount, false);

  // Counter SALE with Cash & blank input preserves fast full-cash settlement
  const blankCashSale = resolveInvoiceAmountPaid({
    invoiceType: 'SALE',
    paymentMethod: 'Cash',
    amountPaidInput: '',
    netTotal: 8000,
  });
  assert.equal(blankCashSale.amountPaid, 8000);
  assert.equal(blankCashSale.requiresExplicitAmount, false);
});

test('Stage 1.3: Signed opening balances, unledgered opening preservation, and ledger reconciliation work across party types', () => {
  assert.equal(computeSignedOpeningBalance(5000, 'customer'), 5000);
  assert.equal(computeSignedOpeningBalance(5000, 'vendor'), -5000);
  assert.equal(computeSignedOpeningBalance(5000, 'vendor', 'receivable'), 5000);
  assert.equal(computeSignedOpeningBalance(5000, 'both', 'payable'), -5000);
  assert.equal(computeSignedOpeningBalance(5000, 'both', 'receivable'), 5000);

  // Legacy vendor with openingBalance -20000 but NO OPENING ledger entry + new credit purchase -15000
  const legacyVendor = makeParty({
    partyId: 'pty_v_legacy',
    name: 'Legacy Foundry',
    type: 'vendor',
    openingBalance: -20000,
    currentBalance: -35000,
  });
  const legacyCustomer = makeParty({
    partyId: 'pty_c_legacy',
    name: 'Legacy Customer',
    type: 'customer',
    openingBalance: 10000,
    currentBalance: 10000,
  });

  const ledger: LedgerEntry[] = [
    {
      entryId: 'ldg_pur_legacy',
      hubId: HUB_ID,
      partyId: 'pty_v_legacy',
      partyName: 'Legacy Foundry',
      invoiceId: 'inv_pur_legacy',
      invoiceNo: 'PUR-2026-1001',
      entryType: 'INVOICE_PURCHASE',
      date: '2026-11-10',
      debit: 0,
      credit: 15000,
      paymentMethod: 'Credit',
      notes: 'Bill',
      createdBy: 'owner_1',
    },
  ];

  // Reconciles cached -35000 against unledgered -20000 + (-15000)
  const rec = reconcilePartyLedgerBalance(legacyVendor, ledger);
  assert.equal(rec.isReconciled, true);
  assert.equal(rec.ledgerBalance, -35000);

  // Party ledger report preserves unledgered opening in both SINGLE and SUMMARY modes
  const singleReport = buildPartyLedgerReport({
    parties: [legacyVendor],
    ledgerEntries: ledger,
    invoices: [],
    partyKind: 'vendor',
    selectedPartyId: 'pty_v_legacy',
    fromDate: '2026-11-01',
    toDate: '2026-11-30',
  });
  assert.equal(singleReport.openingBalanceBeforePeriod, -20000);
  assert.equal(singleReport.totals.closingBalance, -35000);
  assert.equal(singleReport.totals.outstandingBalance, 35000);

  const summaryReport = buildPartyLedgerReport({
    parties: [legacyVendor],
    ledgerEntries: ledger,
    invoices: [],
    partyKind: 'vendor',
    fromDate: '2026-11-01',
    toDate: '2026-11-30',
  });
  assert.equal(summaryReport.totals.openingBalance, -20000);
  assert.equal(summaryReport.totals.closingBalance, -35000);
  assert.equal(summaryReport.totals.outstandingBalance, 35000);

  // Balance Sheet preserves unledgered openings AND separates customer credit / vendor advance
  const custOverpaid = makeParty({
    partyId: 'pty_c_credit',
    name: 'Credit Customer',
    type: 'customer',
    openingBalance: -1,
    currentBalance: -1,
  });
  const bs = buildBalanceSheetReport({
    parties: [legacyVendor, legacyCustomer, custOverpaid],
    products: [],
    productCosts: {},
    invoices: [],
    ledgerEntries: ledger,
    expenses: [] as Expense[],
    asOfDate: '2026-11-30',
  });
  assert.equal(bs.assets.accountsReceivable, 10000);
  assert.equal(bs.liabilities.accountsPayable, 35000);
  assert.equal(bs.liabilities.customerCredits, 1);
  assert.equal(bs.assets.totalAssets, bs.totalLiabilitiesAndEquity);
});

test('Stage 1.4: Voided purchase reversal (ldg_void_*) is excluded from vendor payment totals in reportEngine', () => {
  const vendor = makeParty({
    partyId: 'pty_v1',
    name: 'Al-Noor Brass',
    type: 'vendor',
    openingBalance: 0,
    currentBalance: 0,
  });

  const purPlan = buildAtomicInvoicePlan({
    idempotencyKey: 'pur_void_test_1',
    userId: 'owner_1',
    type: 'PURCHASE',
    party: vendor,
    date: '2026-11-20',
    items: [{ product: makeProduct(), qty: 10, unitPrice: 500, currentCost: 500 }],
    discount: 0,
    amountPaid: 0,
    paymentMethod: 'Credit',
    notes: 'Credit bill',
    isOffline: false,
    existingInvoiceCount: 0,
  });

  const voidedInvoice: Invoice = {
    invoiceId: purPlan.invoiceId,
    hubId: HUB_ID,
    invoiceNo: purPlan.invoiceNo,
    offlineTag: '',
    type: 'PURCHASE',
    partyId: vendor.partyId,
    partyName: vendor.name,
    date: '2026-11-20',
    items: purPlan.lineItems,
    subtotal: purPlan.subtotal,
    discount: 0,
    netTotal: purPlan.netTotal,
    amountPaid: 0,
    paymentMethod: 'Credit',
    notes: '',
    status: 'voided',
    createdBy: 'owner_1',
    createdByName: 'Owner',
  };

  const voidPlan = buildVoidInvoicePlan(voidedInvoice);
  const ledgerEntries: LedgerEntry[] = [
    ...purPlan.ledgerRows,
    {
      entryId: `ldg_void_${voidedInvoice.invoiceId}`,
      hubId: HUB_ID,
      partyId: vendor.partyId,
      partyName: vendor.name,
      invoiceId: voidedInvoice.invoiceId,
      invoiceNo: voidedInvoice.invoiceNo,
      entryType: voidPlan.entryType, // PAYMENT_MADE reversal
      date: '2026-11-21',
      debit: voidPlan.debit,
      credit: voidPlan.credit,
      paymentMethod: 'Adjustment',
      notes: `Voided invoice ${voidedInvoice.invoiceNo}`,
      createdBy: 'owner_1',
    },
  ];

  const single = buildPartyLedgerReport({
    parties: [vendor],
    ledgerEntries,
    invoices: [voidedInvoice],
    partyKind: 'vendor',
    selectedPartyId: vendor.partyId,
    fromDate: '2026-11-01',
    toDate: '2026-11-30',
  });
  assert.equal(single.totals.closingBalance, 0);
  assert.equal(single.totals.totalPayments, 0); // Must NOT count ldg_void_ as cash payment!

  const summary = buildPartyLedgerReport({
    parties: [vendor],
    ledgerEntries,
    invoices: [voidedInvoice],
    partyKind: 'vendor',
    fromDate: '2026-11-01',
    toDate: '2026-11-30',
  });
  assert.equal(summary.totals.totalPayments, 0);
});

test('Stage 1.5: Voiding a purchase bill accurately restores stock quantity and weighted-average product cost', () => {
  // Case A: Initial 40 @ 600 + PUR-1 60 @ 700 -> stock 100, cost 660; then intervening SALE of 20 -> stock 80, cost 660
  const pur1: Invoice = {
    invoiceId: 'inv_pur_1',
    hubId: HUB_ID,
    invoiceNo: 'PUR-2026-1001',
    offlineTag: '',
    type: 'PURCHASE',
    partyId: 'pty_v1',
    partyName: 'Vendor',
    date: '2026-11-10',
    items: [
      {
        productId: 'prd_1',
        sku: 'YH-01',
        name: 'Brass Handle',
        qty: 60,
        unit: 'pcs',
        unitPrice: 700,
        costAtSale: 700,
        lineTotal: 42000,
      },
    ],
    subtotal: 42000,
    discount: 0,
    netTotal: 42000,
    amountPaid: 0,
    paymentMethod: 'Credit',
    notes: '',
    status: 'active',
    createdBy: 'owner_1',
    createdByName: 'Owner',
  };
  const saleAfter: Invoice = {
    invoiceId: 'inv_sale_after',
    hubId: HUB_ID,
    invoiceNo: 'INV-2026-1002',
    offlineTag: '',
    type: 'SALE',
    partyId: 'pty_c1',
    partyName: 'Customer',
    date: '2026-11-12',
    items: [
      {
        productId: 'prd_1',
        sku: 'YH-01',
        name: 'Brass Handle',
        qty: 20,
        unit: 'pcs',
        unitPrice: 1000,
        costAtSale: 660,
        lineTotal: 20000,
      },
    ],
    subtotal: 20000,
    discount: 0,
    netTotal: 20000,
    amountPaid: 20000,
    paymentMethod: 'Cash',
    notes: '',
    status: 'active',
    createdBy: 'owner_1',
    createdByName: 'Owner',
  };

  const productAfterSale = makeProduct({ stockQty: 80 });
  const costsAfterSale: Record<string, ProductCost> = {
    prd_1: {
      productId: 'prd_1',
      hubId: HUB_ID,
      purchasePrice: computeWeightedAverageCost(40, 600, 60, 700), // 660
      lastPurchaseDate: '2026-11-10',
      updatedBy: 'owner_1',
    },
  };

  const voidPlanA = buildVoidInvoicePlan(pur1, {
    productsMap: new Map([[productAfterSale.productId, productAfterSale]]),
    productCosts: costsAfterSale,
    allInvoices: [pur1, saleAfter],
  });
  assert.equal(voidPlanA.stockDeltas[0].stockDelta, -60);
  assert.equal(voidPlanA.costUpdates.length, 1);
  assert.equal(voidPlanA.costUpdates[0].newPurchasePrice, 600);
  assert.equal(voidPlanA.costUpdates[0].lastPurchaseDate, '');

  // Case B: Zero initial stock, PUR-1 (40 @ 600) + PUR-2 (60 @ 700) -> stock 100, cost 660; void PUR-1 -> remaining PUR-2 cost = 700
  const purEarlier: Invoice = {
    ...pur1,
    invoiceId: 'inv_pur_early',
    invoiceNo: 'PUR-2026-1000',
    date: '2026-11-05',
    items: [{ ...pur1.items[0], qty: 40, unitPrice: 600, costAtSale: 600, lineTotal: 24000 }],
    subtotal: 24000,
    netTotal: 24000,
  };
  const purLater: Invoice = {
    ...pur1,
    invoiceId: 'inv_pur_late',
    invoiceNo: 'PUR-2026-1003',
    date: '2026-11-15',
  };
  const revertedEarly = computeCostAfterPurchaseVoid({
    productId: 'prd_1',
    currentStockQty: 100,
    currentAvgCost: 660,
    voidedInvoice: purEarlier,
    allInvoices: [purEarlier, purLater],
  });
  assert.equal(revertedEarly.newPurchasePrice, 700);
  assert.equal(revertedEarly.lastPurchaseDate, '2026-11-15');

  // Case C: Single purchase on 0-stock item, then void -> cost resets to 0
  const singleVoid = computeCostAfterPurchaseVoid({
    productId: 'prd_1',
    currentStockQty: 60,
    currentAvgCost: 700,
    voidedInvoice: pur1,
    allInvoices: [pur1],
  });
  assert.equal(singleVoid.newPurchasePrice, 0);
  assert.equal(singleVoid.lastPurchaseDate, '');
});
