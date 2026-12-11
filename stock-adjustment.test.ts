import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearMemoryOutboxForTests,
  listOutboxRecords,
  reserveOutboxOperation,
  type OutboxRecord,
} from '../src/services/offlineOutbox';
import {
  buildDeterministicAdjustmentId,
  buildStockAdjustmentRecord,
  canAdjustStock,
  computeStockAdjustmentDiff,
  executeStockAdjustmentTransaction,
  filterStockAdjustments,
  reconcileOfflineStockAdjustments,
  StockAdjustmentError,
  type StockAdjustmentTxAdapter,
} from '../src/services/stockAdjustmentEngine';
import {
  buildInventoryByItemReport,
  buildInventoryByVendorReport,
} from '../src/services/inventoryAnalyticsEngine';
import { HUB_ID, type Invoice, type Party, type Product, type ProductCost, type StockAdjustment } from '../src/types';

function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    productId: 'prd_lock_01',
    hubId: HUB_ID,
    sku: 'YH-DL-01',
    name: 'Heavy Duty Mortise Door Lock',
    urduAlias: 'door lock tala',
    category: 'Door Locks & Handles',
    unit: 'pcs',
    primaryVendorId: 'pty_vendor_1',
    salePrice: 1850,
    stockQty: 100,
    reorderLevel: 12,
    createdBy: 'owner_uid',
    ...overrides,
  };
}

function createInMemoryTxAdapter(initialProducts: Product[], initialAdjustments: StockAdjustment[] = []) {
  const products = new Map<string, Product>(
    initialProducts.map((p) => [p.productId, { ...p }])
  );
  const adjustments = new Map<string, StockAdjustment>(
    initialAdjustments.map((a) => [a.adjustmentId, { ...a }])
  );

  const adapter: StockAdjustmentTxAdapter = {
    async getProduct(productId) {
      const p = products.get(productId);
      return p ? { ...p } : null;
    },
    async getAdjustment(adjustmentId) {
      const a = adjustments.get(adjustmentId);
      return a ? { ...a } : null;
    },
    updateProductStock(productId, newStockQty) {
      const p = products.get(productId);
      if (p) {
        products.set(productId, { ...p, stockQty: newStockQty });
      }
    },
    createAdjustment(record) {
      adjustments.set(record.adjustmentId, { ...record });
    },
  };

  return { adapter, products, adjustments };
}

test('1. Positive stock adjustment increases stockQty and creates permanent history atomically', async () => {
  const prod = makeProduct({ stockQty: 100 });
  const { adapter, products, adjustments } = createInMemoryTxAdapter([prod]);

  const diff = computeStockAdjustmentDiff(100, 108);
  assert.equal(diff.isValid, true);
  assert.equal(diff.difference, 8);
  assert.equal(diff.statusLabel, 'Stock Increase');
  assert.equal(diff.requiresAdjustment, true);

  const adjId = buildDeterministicAdjustmentId('pos_count_1');
  const res = await executeStockAdjustmentTransaction(adapter, {
    adjustmentId: adjId,
    userId: 'rep_uid_1',
    role: 'representative',
    active: true,
    productId: prod.productId,
    sku: prod.sku,
    productName: prod.name,
    expectedSystemQty: 100,
    physicalQty: 108,
    date: '2026-04-10',
    reason: 'Physical Count',
    notes: 'Found extra box on top shelf',
  });

  assert.equal(res.status, 'applied');
  if (res.status === 'applied') {
    assert.equal(res.adjustment.systemQtyBefore, 100);
    assert.equal(res.adjustment.physicalQty, 108);
    assert.equal(res.adjustment.difference, 8);
    assert.equal(res.adjustment.stockQtyAfter, 108);
    assert.equal(res.adjustment.createdBy, 'rep_uid_1');
  }
  assert.equal(products.get(prod.productId)?.stockQty, 108);
  assert.equal(adjustments.size, 1);
  assert.equal(adjustments.get(adjId)?.difference, 8);
});

test('2. Negative stock adjustment decreases stockQty and records signed negative difference', async () => {
  const prod = makeProduct({ stockQty: 100 });
  const { adapter, products, adjustments } = createInMemoryTxAdapter([prod]);

  const diff = computeStockAdjustmentDiff(100, 93);
  assert.equal(diff.isValid, true);
  assert.equal(diff.difference, -7);
  assert.equal(diff.statusLabel, 'Stock Decrease');
  assert.equal(diff.requiresAdjustment, true);

  const adjId = buildDeterministicAdjustmentId('neg_count_1');
  const res = await executeStockAdjustmentTransaction(adapter, {
    adjustmentId: adjId,
    userId: 'owner_uid_1',
    role: 'owner',
    active: true,
    productId: prod.productId,
    sku: prod.sku,
    productName: prod.name,
    expectedSystemQty: 100,
    physicalQty: 93,
    date: '2026-04-11',
    reason: 'Damage / Breakage',
    notes: '7 damaged locks removed from shelf',
  });

  assert.equal(res.status, 'applied');
  if (res.status === 'applied') {
    assert.equal(res.adjustment.systemQtyBefore, 100);
    assert.equal(res.adjustment.physicalQty, 93);
    assert.equal(res.adjustment.difference, -7);
    assert.equal(res.adjustment.stockQtyAfter, 93);
  }
  assert.equal(products.get(prod.productId)?.stockQty, 93);
  assert.equal(adjustments.get(adjId)?.difference, -7);
});

test('3. Zero difference returns No adjustment required and blocks saving', async () => {
  const prod = makeProduct({ stockQty: 100 });
  const { adapter, products, adjustments } = createInMemoryTxAdapter([prod]);

  const diff = computeStockAdjustmentDiff(100, 100);
  assert.equal(diff.isValid, true);
  assert.equal(diff.difference, 0);
  assert.equal(diff.statusLabel, 'No adjustment required');
  assert.equal(diff.requiresAdjustment, false);

  await assert.rejects(
    () =>
      executeStockAdjustmentTransaction(adapter, {
        adjustmentId: 'adj_zero_1',
        userId: 'owner_uid_1',
        role: 'owner',
        active: true,
        productId: prod.productId,
        sku: prod.sku,
        productName: prod.name,
        expectedSystemQty: 100,
        physicalQty: 100,
        date: '2026-04-11',
        reason: 'Physical Count',
        notes: '',
      }),
    (err: unknown) => err instanceof StockAdjustmentError && err.code === 'NO_ADJUSTMENT_REQUIRED'
  );

  assert.equal(products.get(prod.productId)?.stockQty, 100);
  assert.equal(adjustments.size, 0);
});

test('4. Physical count cannot be negative', async () => {
  const prod = makeProduct({ stockQty: 10 });
  const { adapter, products, adjustments } = createInMemoryTxAdapter([prod]);

  const diff = computeStockAdjustmentDiff(10, -5);
  assert.equal(diff.isValid, false);
  assert.equal(diff.requiresAdjustment, false);
  assert.match(diff.validationError || '', /cannot be negative/i);

  await assert.rejects(
    () =>
      executeStockAdjustmentTransaction(adapter, {
        adjustmentId: 'adj_neg_phys',
        userId: 'owner_uid_1',
        role: 'owner',
        active: true,
        productId: prod.productId,
        sku: prod.sku,
        productName: prod.name,
        expectedSystemQty: 10,
        physicalQty: -5,
        date: '2026-04-11',
        reason: 'Theft / Loss',
        notes: '',
      }),
    (err: unknown) => err instanceof StockAdjustmentError && err.code === 'NEGATIVE_PHYSICAL_QTY'
  );

  assert.equal(products.get(prod.productId)?.stockQty, 10);
  assert.equal(adjustments.size, 0);
});

test('5. Historical inventory reports (by item & by vendor) account for stock adjustments accurately', () => {
  const vendor: Party = {
    partyId: 'pty_vendor_1',
    hubId: HUB_ID,
    name: 'Chenab Brass Foundry',
    urduName: '',
    type: 'vendor',
    phone: '0300-1112223',
    city: 'Gujranwala',
    openingBalance: 0,
    currentBalance: 0,
    creditLimit: 500000,
    createdBy: 'owner_1',
  };

  // Timeline for prd_lock_01 (live stockQty = 55):
  // - 2026-04-02 PURCHASE +50 @ Rs 100
  // - 2026-04-05 SALE -10
  // - 2026-04-07 ADJUSTMENT -5 (physical count = 35)
  // - 2026-04-15 PURCHASE +25 @ Rs 200 (after report toDate 2026-04-10)
  // - 2026-04-16 ADJUSTMENT -5 (after report toDate 2026-04-10)
  // As of 2026-04-10, stock must equal 55 - (25 - 5) = 35, and unitCost must equal Rs 100 (excluding 2026-04-15 purchase).
  const prod = makeProduct({ stockQty: 55, primaryVendorId: vendor.partyId });
  const productCosts: Record<string, ProductCost> = {
    [prod.productId]: {
      productId: prod.productId,
      hubId: HUB_ID,
      purchasePrice: 141.67,
      lastPurchaseDate: '2026-04-15',
      updatedBy: 'owner_1',
    },
  };

  const invoices: Invoice[] = [
    {
      invoiceId: 'inv_p1',
      hubId: HUB_ID,
      invoiceNo: 'PUR-1',
      offlineTag: '1',
      type: 'PURCHASE',
      partyId: vendor.partyId,
      partyName: vendor.name,
      date: '2026-04-02',
      items: [{ productId: prod.productId, sku: prod.sku, name: prod.name, unit: prod.unit, qty: 50, unitPrice: 100, costAtSale: 100, lineTotal: 5000 }],
      subtotal: 5000,
      discount: 0,
      netTotal: 5000,
      amountPaid: 0,
      paymentMethod: 'Credit',
      notes: '',
      status: 'active',
      createdBy: 'owner_1',
      createdByName: 'Owner',
    },
    {
      invoiceId: 'inv_s1',
      hubId: HUB_ID,
      invoiceNo: 'SAL-1',
      offlineTag: '2',
      type: 'SALE',
      partyId: 'pty_cust_1',
      partyName: 'Walk-in',
      date: '2026-04-05',
      items: [{ productId: prod.productId, sku: prod.sku, name: prod.name, unit: prod.unit, qty: 10, unitPrice: 250, costAtSale: 100, lineTotal: 2500 }],
      subtotal: 2500,
      discount: 0,
      netTotal: 2500,
      amountPaid: 2500,
      paymentMethod: 'Cash',
      notes: '',
      status: 'active',
      createdBy: 'owner_1',
      createdByName: 'Owner',
    },
    {
      invoiceId: 'inv_p2',
      hubId: HUB_ID,
      invoiceNo: 'PUR-2',
      offlineTag: '3',
      type: 'PURCHASE',
      partyId: vendor.partyId,
      partyName: vendor.name,
      date: '2026-04-15',
      items: [{ productId: prod.productId, sku: prod.sku, name: prod.name, unit: prod.unit, qty: 25, unitPrice: 200, costAtSale: 200, lineTotal: 5000 }],
      subtotal: 5000,
      discount: 0,
      netTotal: 5000,
      amountPaid: 0,
      paymentMethod: 'Credit',
      notes: '',
      status: 'active',
      createdBy: 'owner_1',
      createdByName: 'Owner',
    },
  ];

  const stockAdjustments: StockAdjustment[] = [
    {
      adjustmentId: 'adj_hist_1',
      hubId: HUB_ID,
      productId: prod.productId,
      sku: prod.sku,
      productName: prod.name,
      date: '2026-04-07',
      systemQtyBefore: 40,
      physicalQty: 35,
      difference: -5,
      stockQtyAfter: 35,
      reason: 'Damage / Breakage',
      notes: '',
      createdBy: 'owner_1',
    },
    {
      adjustmentId: 'adj_hist_2',
      hubId: HUB_ID,
      productId: prod.productId,
      sku: prod.sku,
      productName: prod.name,
      date: '2026-04-16',
      systemQtyBefore: 60,
      physicalQty: 55,
      difference: -5,
      stockQtyAfter: 55,
      reason: 'Theft / Loss',
      notes: '',
      createdBy: 'owner_1',
    },
  ];

  const itemReport = buildInventoryByItemReport({
    products: [prod],
    productCosts,
    parties: [vendor],
    invoices,
    stockAdjustments,
    isOwner: true,
    fromDate: '2026-04-01',
    toDate: '2026-04-10',
  });

  assert.equal(itemReport.rows.length, 1);
  const row = itemReport.rows[0];
  assert.equal(row.openingQtyBeforePeriod, 0);
  assert.equal(row.purchasedQtyInPeriod, 50);
  assert.equal(row.soldQtyInPeriod, 10);
  assert.equal(row.adjustmentQtyInPeriod, -5);
  assert.equal(row.stockAsOfToDate, 35);
  assert.equal(
    row.openingQtyBeforePeriod +
      row.purchasedQtyInPeriod -
      row.soldQtyInPeriod +
      row.returnedQtyInPeriod +
      row.adjustmentQtyInPeriod,
    row.stockAsOfToDate
  );
  assert.equal(row.unitCost, 100);
  assert.equal(row.costValueAsOfToDate, 3500);
  assert.equal(itemReport.totalAdjustmentsInPeriod, -5);

  const vendorReport = buildInventoryByVendorReport({
    vendor,
    products: [prod],
    productCosts,
    invoices,
    stockAdjustments,
    isOwner: true,
    fromDate: '2026-04-01',
    toDate: '2026-04-10',
  });
  assert.equal(vendorReport.totalRemainingQuantity, 35);
  assert.equal(vendorReport.totalRemainingValue, 3500);
});

test('6. Adjustment history preserves all records and filters accurately by item, date, and search', async () => {
  const prodA = makeProduct({ productId: 'prd_a', sku: 'YH-A1', name: 'Brass Handle', stockQty: 50 });
  const prodB = makeProduct({ productId: 'prd_b', sku: 'YH-B2', name: 'Cabinet Hinge', stockQty: 30 });
  const { adapter, adjustments } = createInMemoryTxAdapter([prodA, prodB]);

  await executeStockAdjustmentTransaction(adapter, {
    adjustmentId: 'adj_1',
    userId: 'owner_1',
    role: 'owner',
    active: true,
    productId: prodA.productId,
    sku: prodA.sku,
    productName: prodA.name,
    expectedSystemQty: 50,
    physicalQty: 54,
    date: '2026-04-03',
    reason: 'Physical Count',
    notes: 'Shelf A verified',
  });

  await executeStockAdjustmentTransaction(adapter, {
    adjustmentId: 'adj_2',
    userId: 'rep_1',
    role: 'representative',
    active: true,
    productId: prodA.productId,
    sku: prodA.sku,
    productName: prodA.name,
    expectedSystemQty: 54,
    physicalQty: 52,
    date: '2026-04-12',
    reason: 'Damage / Breakage',
    notes: '2 scratched pieces',
  });

  await executeStockAdjustmentTransaction(adapter, {
    adjustmentId: 'adj_3',
    userId: 'rep_1',
    role: 'representative',
    active: true,
    productId: prodB.productId,
    sku: prodB.sku,
    productName: prodB.name,
    expectedSystemQty: 30,
    physicalQty: 28,
    date: '2026-04-12',
    reason: 'Theft / Loss',
    notes: 'Missing box',
  });

  const allHistory = Array.from(adjustments.values());
  assert.equal(allHistory.length, 3);

  const byItemA = filterStockAdjustments({ adjustments: allHistory, productId: 'prd_a' });
  assert.equal(byItemA.length, 2);
  assert.equal(byItemA[0].adjustmentId, 'adj_2');
  assert.equal(byItemA[1].adjustmentId, 'adj_1');

  const byDateRange = filterStockAdjustments({
    adjustments: allHistory,
    fromDate: '2026-04-10',
    toDate: '2026-04-15',
  });
  assert.equal(byDateRange.length, 2);

  const bySearch = filterStockAdjustments({
    adjustments: allHistory,
    search: 'hinge',
  });
  assert.equal(bySearch.length, 1);
  assert.equal(bySearch[0].sku, 'YH-B2');
});

test('7. Duplicate submission with the same adjustmentId/idempotencyKey does not apply twice', async () => {
  clearMemoryOutboxForTests();
  const prod = makeProduct({ stockQty: 40 });
  const { adapter, products, adjustments } = createInMemoryTxAdapter([prod]);

  const idempotencyKey = 'dup_key_123';
  const adjId = buildDeterministicAdjustmentId(idempotencyKey);

  const firstReserve = await reserveOutboxOperation({
    idempotencyKey,
    kind: 'STOCK_ADJUSTMENT',
    label: 'Count 1',
    targetDocId: adjId,
    status: 'pending',
    createdAtMs: Date.now(),
  });
  const secondReserve = await reserveOutboxOperation({
    idempotencyKey,
    kind: 'STOCK_ADJUSTMENT',
    label: 'Count 1 duplicate',
    targetDocId: adjId,
    status: 'pending',
    createdAtMs: Date.now(),
  });

  assert.equal(firstReserve, true);
  assert.equal(secondReserve, false);

  const tx1 = await executeStockAdjustmentTransaction(adapter, {
    adjustmentId: adjId,
    userId: 'owner_1',
    role: 'owner',
    active: true,
    productId: prod.productId,
    sku: prod.sku,
    productName: prod.name,
    expectedSystemQty: 40,
    physicalQty: 45,
    date: '2026-04-12',
    reason: 'Physical Count',
    notes: '',
  });
  assert.equal(tx1.status, 'applied');

  // Even if the transaction layer itself is invoked again with the same adjustmentId, it skips cleanly
  const tx2 = await executeStockAdjustmentTransaction(adapter, {
    adjustmentId: adjId,
    userId: 'owner_1',
    role: 'owner',
    active: true,
    productId: prod.productId,
    sku: prod.sku,
    productName: prod.name,
    expectedSystemQty: 40,
    physicalQty: 45,
    date: '2026-04-12',
    reason: 'Physical Count',
    notes: '',
  });
  assert.equal(tx2.status, 'duplicate_skipped');
  assert.equal(products.get(prod.productId)?.stockQty, 45);
  assert.equal(adjustments.size, 1);
  clearMemoryOutboxForTests();
});

test('8. Concurrent stock change conflict aborts safely without overwriting stock or creating adjustment', async () => {
  const prod = makeProduct({ stockQty: 100 });
  const { adapter, products, adjustments } = createInMemoryTxAdapter([prod]);

  // Simulate another cashier selling 5 units while user is filling out physical count form
  products.set(prod.productId, { ...prod, stockQty: 95 });

  const res = await executeStockAdjustmentTransaction(adapter, {
    adjustmentId: 'adj_concurrent_1',
    userId: 'rep_1',
    role: 'representative',
    active: true,
    productId: prod.productId,
    sku: prod.sku,
    productName: prod.name,
    expectedSystemQty: 100,
    physicalQty: 93,
    date: '2026-04-12',
    reason: 'Physical Count',
    notes: 'Counted before sale synced',
  });

  assert.equal(res.status, 'conflict');
  if (res.status === 'conflict') {
    assert.equal(res.expectedSystemStock, 100);
    assert.equal(res.latestSystemStock, 95);
  }
  // Stock must remain 95 (not overwritten to 93) and no adjustment record should be created
  assert.equal(products.get(prod.productId)?.stockQty, 95);
  assert.equal(adjustments.size, 0);
});

test('9. Unauthorized or inactive user cannot perform stock adjustment', async () => {
  assert.equal(canAdjustStock('pending', true), false);
  assert.equal(canAdjustStock('representative', false), false);
  assert.equal(canAdjustStock('owner', false), false);
  assert.equal(canAdjustStock('representative', true), true);
  assert.equal(canAdjustStock('owner', true), true);

  const prod = makeProduct({ stockQty: 50 });
  const { adapter, products, adjustments } = createInMemoryTxAdapter([prod]);

  assert.throws(
    () =>
      buildStockAdjustmentRecord({
        idempotencyKey: 'unauth_1',
        userId: 'pending_uid',
        role: 'pending',
        active: true,
        product: prod,
        expectedSystemQty: 50,
        physicalQty: 48,
        date: '2026-04-12',
        reason: 'Physical Count',
        notes: '',
      }),
    (err: unknown) => err instanceof StockAdjustmentError && err.code === 'UNAUTHORIZED'
  );

  await assert.rejects(
    () =>
      executeStockAdjustmentTransaction(adapter, {
        adjustmentId: 'adj_unauth_2',
        userId: 'rep_inactive',
        role: 'representative',
        active: false,
        productId: prod.productId,
        sku: prod.sku,
        productName: prod.name,
        expectedSystemQty: 50,
        physicalQty: 48,
        date: '2026-04-12',
        reason: 'Physical Count',
        notes: '',
      }),
    (err: unknown) => err instanceof StockAdjustmentError && err.code === 'UNAUTHORIZED'
  );

  assert.equal(products.get(prod.productId)?.stockQty, 50);
  assert.equal(adjustments.size, 0);
});

test('10. Offline queue syncs pending adjustments once without duplication and flags concurrent conflicts', async () => {
  clearMemoryOutboxForTests();
  const prodSafe = makeProduct({ productId: 'prd_safe', sku: 'YH-S1', stockQty: 20 });
  const prodConflicted = makeProduct({ productId: 'prd_conf', sku: 'YH-C1', stockQty: 30 });
  const { adapter, products, adjustments } = createInMemoryTxAdapter([prodSafe, prodConflicted]);

  // While offline, device queues two physical counts
  const rec1: OutboxRecord = {
    idempotencyKey: 'off_adj_1',
    kind: 'STOCK_ADJUSTMENT',
    label: 'Count YH-S1 (+4)',
    targetDocId: buildDeterministicAdjustmentId('off_adj_1'),
    status: 'pending',
    createdAtMs: 1000,
    payload: {
      adjustmentId: buildDeterministicAdjustmentId('off_adj_1'),
      userId: 'rep_1',
      role: 'representative',
      active: true,
      productId: prodSafe.productId,
      sku: prodSafe.sku,
      productName: prodSafe.name,
      date: '2026-04-12',
      expectedSystemQty: 20,
      physicalQty: 24,
      difference: 4,
      reason: 'Physical Count',
      notes: 'Offline count',
    },
  };
  const rec2: OutboxRecord = {
    idempotencyKey: 'off_adj_2',
    kind: 'STOCK_ADJUSTMENT',
    label: 'Count YH-C1 (-2)',
    targetDocId: buildDeterministicAdjustmentId('off_adj_2'),
    status: 'pending',
    createdAtMs: 2000,
    payload: {
      adjustmentId: buildDeterministicAdjustmentId('off_adj_2'),
      userId: 'rep_1',
      role: 'representative',
      active: true,
      productId: prodConflicted.productId,
      sku: prodConflicted.sku,
      productName: prodConflicted.name,
      date: '2026-04-12',
      expectedSystemQty: 30,
      physicalQty: 28,
      difference: -2,
      reason: 'Damage / Breakage',
      notes: 'Offline damage count',
    },
  };

  await reserveOutboxOperation(rec1);
  await reserveOutboxOperation(rec2);

  // Before reconnect, another device sells 3 units of prd_conf -> live stock becomes 27
  products.set(prodConflicted.productId, { ...prodConflicted, stockQty: 27 });

  const runTx = (payload: NonNullable<OutboxRecord['payload']>) =>
    executeStockAdjustmentTransaction(adapter, {
      adjustmentId: payload.adjustmentId,
      userId: payload.userId,
      role: payload.role,
      active: payload.active,
      productId: payload.productId,
      sku: payload.sku,
      productName: payload.productName,
      expectedSystemQty: payload.expectedSystemQty,
      physicalQty: payload.physicalQty,
      date: payload.date,
      reason: payload.reason,
      notes: payload.notes,
    });

  // First sync pass
  const firstSync = await reconcileOfflineStockAdjustments(await listOutboxRecords(), runTx);
  assert.equal(firstSync.syncedCount, 1);
  assert.equal(firstSync.conflictCount, 1);
  assert.equal(products.get(prodSafe.productId)?.stockQty, 24);
  assert.equal(products.get(prodConflicted.productId)?.stockQty, 27);
  assert.equal(adjustments.size, 1);

  const outboxAfterFirst = await listOutboxRecords();
  const safeOutbox = outboxAfterFirst.find((r) => r.idempotencyKey === 'off_adj_1');
  const confOutbox = outboxAfterFirst.find((r) => r.idempotencyKey === 'off_adj_2');
  assert.equal(safeOutbox?.status, 'synced');
  assert.equal(confOutbox?.status, 'conflict');
  assert.equal(confOutbox?.conflictInfo?.latestSystemStock, 27);

  // Second sync pass (idempotency): nothing re-applied, no duplicate created
  const secondSync = await reconcileOfflineStockAdjustments(await listOutboxRecords(), runTx);
  assert.equal(secondSync.syncedCount, 0);
  assert.equal(secondSync.conflictCount, 0);
  assert.equal(products.get(prodSafe.productId)?.stockQty, 24);
  assert.equal(adjustments.size, 1);

  clearMemoryOutboxForTests();
});
