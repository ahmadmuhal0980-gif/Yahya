import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAtomicInvoicePlan,
  buildVoidInvoicePlan,
  canRoleAccess,
  computeProfitAndLoss,
  computeWeightedAverageCost,
} from '../src/services/accountingEngine';
import {
  clearMemoryOutboxForTests,
  getOutboxRecord,
  listOutboxRecords,
  markAllPendingOutboxSynced,
  releaseOutboxReservation,
  reserveOutboxOperation,
} from '../src/services/offlineOutbox';
import {
  HUB_ID,
  type Expense,
  type Invoice,
  type Party,
  type Product,
  type ProductCost,
} from '../src/types';

function makeCustomer(overrides: Partial<Party> = {}): Party {
  return {
    partyId: 'pty_ali_hardware',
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

function makeVendor(overrides: Partial<Party> = {}): Party {
  return {
    partyId: 'pty_chenab_foundry',
    hubId: HUB_ID,
    name: 'Chenab Brass Foundry',
    urduName: 'چناب براس',
    type: 'vendor',
    phone: '0333-7710042',
    city: 'Gujranwala',
    openingBalance: -20000,
    currentBalance: -20000,
    creditLimit: 300000,
    createdBy: 'owner_uid',
    ...overrides,
  };
}

function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    productId: 'prd_brass_handle_8',
    hubId: HUB_ID,
    sku: 'YH-BH-08',
    name: '8" Solid Brass Door Handle',
    urduAlias: 'brass handle',
    category: 'Door Locks & Handles',
    unit: 'pcs',
    primaryVendorId: 'pty_chenab_foundry',
    salePrice: 850,
    stockQty: 50,
    reorderLevel: 15,
    createdBy: 'owner_uid',
    ...overrides,
  };
}

test('1. Sales invoice deducts stock (with duplicate SKU aggregation) & updates double-entry Khata', () => {
  const customer = makeCustomer({ openingBalance: 10000, currentBalance: 10000 });
  const handle = makeProduct({ stockQty: 50, salePrice: 850 });

  const plan = buildAtomicInvoicePlan({
    idempotencyKey: 'sale_key_0001',
    userId: 'rep_uid',
    type: 'SALE',
    party: customer,
    date: '2026-11-26',
    items: [
      { product: handle, qty: 4, unitPrice: 850, currentCost: 600 },
      { product: handle, qty: 6, unitPrice: 850, currentCost: 600 }, // same SKU entered twice
    ],
    discount: 500,
    amountPaid: 3000,
    paymentMethod: 'Cash',
    notes: 'Counter bill',
    isOffline: false,
    existingInvoiceCount: 0,
  });

  assert.equal(plan.invoiceId, 'inv_sale_key_0001');
  assert.equal(plan.invoiceNo, 'INV-2026-1001');
  assert.equal(plan.subtotal, 8500);
  assert.equal(plan.discount, 500);
  assert.equal(plan.netTotal, 8000);
  assert.equal(plan.amountPaid, 3000);

  // Stock deduction aggregates 4 + 6 = 10 pcs
  assert.equal(plan.stockAdjustments.length, 1);
  assert.equal(plan.stockAdjustments[0].stockDelta, -10);
  assert.equal(handle.stockQty + plan.stockAdjustments[0].stockDelta, 40);

  // Double-entry ledger rows: INVOICE_SALE (debit 8000) + PAYMENT_RECEIVED (credit 3000)
  assert.equal(plan.ledgerRows.length, 2);
  assert.equal(plan.ledgerRows[0].entryType, 'INVOICE_SALE');
  assert.equal(plan.ledgerRows[0].debit, 8000);
  assert.equal(plan.ledgerRows[0].credit, 0);
  assert.equal(plan.ledgerRows[1].entryType, 'PAYMENT_RECEIVED');
  assert.equal(plan.ledgerRows[1].debit, 0);
  assert.equal(plan.ledgerRows[1].credit, 3000);

  // Party receivable increases by unpaid 5000 (10000 -> 15000)
  assert.equal(plan.partyBalanceDelta, 5000);
  const netLedgerChange = plan.ledgerRows.reduce((s, r) => s + r.debit - r.credit, 0);
  assert.equal(netLedgerChange, plan.partyBalanceDelta);
});

test('2. Purchase entry restores/adds stock, recalculates weighted-average COGS, and updates vendor payable', () => {
  const vendor = makeVendor({ openingBalance: -20000, currentBalance: -20000 });
  const handle = makeProduct({ stockQty: 40 }); // 40 pcs @ Rs 600 avg cost

  // Weighted average check: (40 * 600 + 60 * 700) / (40 + 60) = (24000 + 42000) / 100 = 660
  const weighted = computeWeightedAverageCost(40, 600, 60, 700);
  assert.equal(weighted, 660);

  const plan = buildAtomicInvoicePlan({
    idempotencyKey: 'pur_key_0001',
    userId: 'rep_uid',
    type: 'PURCHASE',
    party: vendor,
    date: '2026-11-26',
    items: [{ product: handle, qty: 60, unitPrice: 700, currentCost: 600 }],
    discount: 0,
    amountPaid: 12000,
    paymentMethod: 'Bank/JazzCash',
    notes: 'Gujranwala lot',
    isOffline: false,
    existingInvoiceCount: 1,
  });

  assert.equal(plan.invoiceNo, 'PUR-2026-1002');
  assert.equal(plan.netTotal, 42000);
  assert.equal(plan.stockAdjustments[0].stockDelta, 60);
  assert.equal(plan.stockAdjustments[0].newWeightedCost, 660);

  // Ledger: INVOICE_PURCHASE (credit 42000), PAYMENT_MADE (debit 12000) -> delta -30000
  assert.equal(plan.ledgerRows.length, 2);
  assert.equal(plan.ledgerRows[0].entryType, 'INVOICE_PURCHASE');
  assert.equal(plan.ledgerRows[0].credit, 42000);
  assert.equal(plan.ledgerRows[1].entryType, 'PAYMENT_MADE');
  assert.equal(plan.ledgerRows[1].debit, 12000);
  assert.equal(plan.partyBalanceDelta, -30000);

  const netLedgerChange = plan.ledgerRows.reduce((s, r) => s + r.debit - r.credit, 0);
  assert.equal(netLedgerChange, plan.partyBalanceDelta);
  assert.equal(vendor.currentBalance + plan.partyBalanceDelta, -50000);
});

test('3. Sales return restores stock and preserves double-entry ledger balance with and without cash refund', () => {
  const customer = makeCustomer({ openingBalance: 0, currentBalance: 5000 });
  const handle = makeProduct({ stockQty: 40 });

  // Case A: Credit note return (no cash refunded, amountPaid = 0)
  const creditReturn = buildAtomicInvoicePlan({
    idempotencyKey: 'ret_credit_01',
    userId: 'rep_uid',
    type: 'RETURN',
    party: customer,
    date: '2026-11-26',
    items: [{ product: handle, qty: 2, unitPrice: 850, currentCost: 600 }],
    discount: 0,
    amountPaid: 0,
    paymentMethod: 'Credit',
    notes: 'Customer returned 2 pcs against Khata',
    isOffline: false,
    existingInvoiceCount: 2,
  });

  assert.equal(creditReturn.stockAdjustments[0].stockDelta, 2);
  assert.equal(creditReturn.ledgerRows.length, 1);
  assert.equal(creditReturn.ledgerRows[0].credit, 1700);
  assert.equal(creditReturn.partyBalanceDelta, -1700);

  // Case B: Cash-refund return (amountPaid = 1000 refunded at counter, remaining 700 credited to Khata)
  const cashRefundReturn = buildAtomicInvoicePlan({
    idempotencyKey: 'ret_refund_02',
    userId: 'rep_uid',
    type: 'RETURN',
    party: customer,
    date: '2026-11-26',
    items: [{ product: handle, qty: 2, unitPrice: 850, currentCost: 600 }],
    discount: 0,
    amountPaid: 1000,
    paymentMethod: 'Cash',
    notes: 'Partial cash refund',
    isOffline: false,
    existingInvoiceCount: 3,
  });

  assert.equal(cashRefundReturn.ledgerRows.length, 2);
  assert.equal(cashRefundReturn.ledgerRows[0].entryType, 'INVOICE_RETURN');
  assert.equal(cashRefundReturn.ledgerRows[0].credit, 1700);
  assert.equal(cashRefundReturn.ledgerRows[1].entryType, 'PAYMENT_MADE');
  assert.equal(cashRefundReturn.ledgerRows[1].debit, 1000);
  assert.equal(cashRefundReturn.partyBalanceDelta, -700);

  const netLedgerChange = cashRefundReturn.ledgerRows.reduce(
    (s, r) => s + r.debit - r.credit,
    0
  );
  assert.equal(netLedgerChange, cashRefundReturn.partyBalanceDelta);
});

test('4. Multi-transaction ledger balancing & void invoice reversal keep running balance exact', () => {
  const customer = makeCustomer({ openingBalance: 5000, currentBalance: 5000 });
  const handle = makeProduct({ stockQty: 100, salePrice: 1000 });

  let stock = handle.stockQty;
  let balance = customer.openingBalance;
  const ledgerNetList: number[] = [customer.openingBalance];

  // Transaction 1: Sale of 10 pcs @ 1000 = 10,000; paid 4,000 -> unpaid 6,000
  const sale = buildAtomicInvoicePlan({
    idempotencyKey: 'tx_sale_balance_1',
    userId: 'owner_uid',
    type: 'SALE',
    party: customer,
    date: '2026-11-26',
    items: [{ product: handle, qty: 10, unitPrice: 1000, currentCost: 600 }],
    discount: 0,
    amountPaid: 4000,
    paymentMethod: 'Cash',
    notes: '',
    isOffline: false,
    existingInvoiceCount: 0,
  });

  stock += sale.stockAdjustments[0].stockDelta;
  balance += sale.partyBalanceDelta;
  for (const r of sale.ledgerRows) ledgerNetList.push(r.debit - r.credit);

  assert.equal(stock, 90);
  assert.equal(balance, 11000);

  // Transaction 2: Void the sale invoice -> restores stock 90 -> 100 and balance 11000 -> 5000
  const invoiceRecord: Invoice = {
    invoiceId: sale.invoiceId,
    hubId: HUB_ID,
    invoiceNo: sale.invoiceNo,
    offlineTag: '',
    type: 'SALE',
    partyId: customer.partyId,
    partyName: customer.name,
    date: '2026-11-26',
    items: sale.lineItems,
    subtotal: sale.subtotal,
    discount: sale.discount,
    netTotal: sale.netTotal,
    amountPaid: sale.amountPaid,
    paymentMethod: 'Cash',
    notes: '',
    status: 'active',
    createdBy: 'owner_uid',
    createdByName: 'Owner',
  };

  const voidPlan = buildVoidInvoicePlan(invoiceRecord);
  stock += voidPlan.stockDeltas[0].stockDelta;
  balance += voidPlan.partyBalanceDelta;
  ledgerNetList.push(voidPlan.debit - voidPlan.credit);

  const ledgerComputedBalance = ledgerNetList.reduce((a, b) => a + b, 0);
  assert.equal(stock, 100);
  assert.equal(balance, 5000);
  assert.equal(ledgerComputedBalance, balance);
});

test('5. Offline operation, duplicate prevention during sync, rollback on failure, and reconnect reconciliation', async () => {
  clearMemoryOutboxForTests();

  const customer = makeCustomer();
  const handle = makeProduct();

  // Build offline invoice plan
  const offlinePlan = buildAtomicInvoicePlan({
    idempotencyKey: 'offline_bill_xyz9',
    userId: 'rep_uid',
    type: 'SALE',
    party: customer,
    date: '2026-11-26',
    items: [{ product: handle, qty: 3, unitPrice: 850, currentCost: 600 }],
    discount: 0,
    amountPaid: 2550,
    paymentMethod: 'Cash',
    notes: 'Saved while internet was down',
    isOffline: true,
    existingInvoiceCount: 5,
  });

  assert.equal(offlinePlan.offlineTag, 'OFF-XYZ9');
  assert.equal(offlinePlan.invoiceNo, 'OFF-XYZ9');
  assert.equal(offlinePlan.invoiceId, 'inv_offline_bill_xyz9');

  // First reservation succeeds and records status = pending
  const firstReserve = await reserveOutboxOperation({
    idempotencyKey: 'offline_bill_xyz9',
    kind: 'INVOICE',
    label: `SALE ${offlinePlan.invoiceNo}`,
    targetDocId: offlinePlan.invoiceId,
    status: 'pending',
    createdAtMs: Date.now(),
  });
  assert.equal(firstReserve, true);

  // Duplicate submit or sync retry with same idempotencyKey MUST be blocked
  const duplicateReserve = await reserveOutboxOperation({
    idempotencyKey: 'offline_bill_xyz9',
    kind: 'INVOICE',
    label: `SALE ${offlinePlan.invoiceNo}`,
    targetDocId: offlinePlan.invoiceId,
    status: 'pending',
    createdAtMs: Date.now(),
  });
  assert.equal(duplicateReserve, false);

  // Verify only 1 pending operation exists in outbox
  const pendingList = await listOutboxRecords();
  assert.equal(pendingList.length, 1);
  assert.equal(pendingList[0].status, 'pending');

  // Simulate internet reconnection & Firestore waitForPendingWrites reconciliation
  const syncedCount = await markAllPendingOutboxSynced();
  assert.equal(syncedCount, 1);

  const syncedRecord = await getOutboxRecord('offline_bill_xyz9');
  assert.equal(syncedRecord?.status, 'synced');
  assert.ok(typeof syncedRecord?.syncedAtMs === 'number');

  // Even after sync, replaying the same idempotencyKey stays blocked (no duplicate invoices/ledgers)
  const replayAfterSync = await reserveOutboxOperation({
    idempotencyKey: 'offline_bill_xyz9',
    kind: 'INVOICE',
    label: `SALE ${offlinePlan.invoiceNo}`,
    targetDocId: offlinePlan.invoiceId,
    status: 'pending',
    createdAtMs: Date.now(),
  });
  assert.equal(replayAfterSync, false);

  // Verify failed write rollback releases reservation for clean retry
  const retryReserve = await reserveOutboxOperation({
    idempotencyKey: 'failed_bill_abc1',
    kind: 'PAYMENT',
    label: 'Receipt retry',
    targetDocId: 'ldg_pay_failed_bill_abc1',
    status: 'pending',
    createdAtMs: Date.now(),
  });
  assert.equal(retryReserve, true);
  await releaseOutboxReservation('failed_bill_abc1');
  const retryAgain = await reserveOutboxOperation({
    idempotencyKey: 'failed_bill_abc1',
    kind: 'PAYMENT',
    label: 'Receipt retry',
    targetDocId: 'ldg_pay_failed_bill_abc1',
    status: 'pending',
    createdAtMs: Date.now(),
  });
  assert.equal(retryAgain, true);
});

test('6. P&L calculation uses historical costAtSale and deducts returns & operating expenses', () => {
  const invoices: Invoice[] = [
    {
      invoiceId: 'inv_1',
      hubId: HUB_ID,
      invoiceNo: 'INV-2026-1001',
      offlineTag: '',
      type: 'SALE',
      partyId: 'pty_1',
      partyName: 'Ali Hardware',
      date: '2026-11-26',
      items: [
        {
          productId: 'prd_1',
          sku: 'YH-01',
          name: 'Handle',
          qty: 10,
          unit: 'pcs',
          unitPrice: 1000,
          costAtSale: 600,
          lineTotal: 10000,
        },
      ],
      subtotal: 10000,
      discount: 500,
      netTotal: 9500,
      amountPaid: 9500,
      paymentMethod: 'Cash',
      notes: '',
      status: 'active',
      createdBy: 'owner_uid',
      createdByName: 'Owner',
    },
    {
      invoiceId: 'inv_2',
      hubId: HUB_ID,
      invoiceNo: 'RET-2026-1002',
      offlineTag: '',
      type: 'RETURN',
      partyId: 'pty_1',
      partyName: 'Ali Hardware',
      date: '2026-11-26',
      items: [
        {
          productId: 'prd_1',
          sku: 'YH-01',
          name: 'Handle',
          qty: 2,
          unit: 'pcs',
          unitPrice: 1000,
          costAtSale: 600,
          lineTotal: 2000,
        },
      ],
      subtotal: 2000,
      discount: 0,
      netTotal: 2000,
      amountPaid: 0,
      paymentMethod: 'Credit',
      notes: '',
      status: 'active',
      createdBy: 'owner_uid',
      createdByName: 'Owner',
    },
  ];

  const expenses: Expense[] = [
    {
      expenseId: 'exp_1',
      hubId: HUB_ID,
      category: 'Shop Rent',
      amount: 1500,
      date: '2026-11-26',
      paymentMethod: 'Cash',
      notes: '',
      createdBy: 'owner_uid',
    },
  ];

  const costs: Record<string, ProductCost> = {
    prd_1: {
      productId: 'prd_1',
      hubId: HUB_ID,
      purchasePrice: 999, // current cost changed later, historical costAtSale (600) must take precedence
      lastPurchaseDate: '2026-11-26',
      updatedBy: 'owner_uid',
    },
  };

  const pnl = computeProfitAndLoss(invoices, expenses, costs, '2026-11-01', '2026-11-30');
  assert.equal(pnl.grossSales, 10000);
  assert.equal(pnl.discounts, 500);
  assert.equal(pnl.salesReturns, 2000);
  assert.equal(pnl.netRevenue, 7500);
  assert.equal(pnl.cogs, 4800); // (10 - 2) * 600
  assert.equal(pnl.grossProfit, 2700);
  assert.equal(pnl.totalExpenses, 1500);
  assert.equal(pnl.netProfit, 1200);
});

test('7. Two-role RBAC matrix: Owner has full access, Representative blocked from P&L & owner-only reports', () => {
  // Owner checks
  assert.equal(canRoleAccess('owner', 'view_pnl'), true);
  assert.equal(canRoleAccess('owner', 'view_expenses'), true);
  assert.equal(canRoleAccess('owner', 'view_staff_backups'), true);
  assert.equal(canRoleAccess('owner', 'void_invoice'), true);
  assert.equal(canRoleAccess('owner', 'delete_records'), true);

  // Representative operational checks (allowed)
  assert.equal(canRoleAccess('representative', 'manage_products'), true);
  assert.equal(canRoleAccess('representative', 'create_sale'), true);
  assert.equal(canRoleAccess('representative', 'create_purchase'), true);
  assert.equal(canRoleAccess('representative', 'manage_parties'), true);
  assert.equal(canRoleAccess('representative', 'record_payments'), true);

  // Representative owner-only checks (strictly denied)
  assert.equal(canRoleAccess('representative', 'view_pnl'), false);
  assert.equal(canRoleAccess('representative', 'view_expenses'), false);
  assert.equal(canRoleAccess('representative', 'view_staff_backups'), false);
  assert.equal(canRoleAccess('representative', 'void_invoice'), false);
  assert.equal(canRoleAccess('representative', 'delete_records'), false);

  // Pending user (strictly denied everything)
  assert.equal(canRoleAccess('pending', 'create_sale'), false);
  assert.equal(canRoleAccess('pending', 'manage_parties'), false);
  assert.equal(canRoleAccess('pending', 'view_pnl'), false);
});
