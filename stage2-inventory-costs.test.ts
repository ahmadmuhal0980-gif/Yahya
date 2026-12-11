import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAtomicInvoicePlan,
  buildProductCostSavePlan,
  buildVoidInvoicePlan,
  canRoleAccess,
  computeCostAfterPurchaseVoid,
  computeProfitAndLoss,
  computeWeightedAverageCost,
  isProductCostMissing,
} from '../src/services/accountingEngine';
import {
  buildInventoryByItemReport,
  buildInventoryByVendorReport,
  buildItemProfitabilityReport,
} from '../src/services/inventoryAnalyticsEngine';
import {
  buildBalanceSheetReport,
  buildInventoryStockReport,
  buildManufacturingReport,
} from '../src/services/reportEngine';
import {
  createBalanceSheetPdf,
  createInventoryReportPdf,
} from '../src/services/pdfService';
import {
  HUB_ID,
  type Invoice,
  type Party,
  type Product,
  type ProductCost,
} from '../src/types';

function makeVendor(overrides: Partial<Party> = {}): Party {
  return {
    partyId: 'pty_vend_s2',
    hubId: HUB_ID,
    name: 'Ravi Metal Foundry',
    urduName: 'راوی میٹل',
    type: 'vendor',
    phone: '0300-1234000',
    city: 'Gujranwala',
    openingBalance: 0,
    currentBalance: 0,
    creditLimit: 500000,
    createdBy: 'owner_1',
    ...overrides,
  };
}

function makeCustomer(overrides: Partial<Party> = {}): Party {
  return {
    partyId: 'pty_cust_s2',
    hubId: HUB_ID,
    name: 'Lahore Locks Center',
    urduName: 'لاہور لاکس',
    type: 'customer',
    phone: '0321-7654321',
    city: 'Lahore',
    openingBalance: 0,
    currentBalance: 0,
    creditLimit: 200000,
    createdBy: 'owner_1',
    ...overrides,
  };
}

function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    productId: 'prd_s2_1',
    hubId: HUB_ID,
    sku: 'YH-S2-01',
    name: 'Brass Tower Bolt 6"',
    urduAlias: 'tower bolt [sz:6"|cl:Brass]',
    category: 'Door Locks & Handles',
    unit: 'pcs',
    primaryVendorId: 'pty_vend_s2',
    salePrice: 1200,
    stockQty: 0,
    reorderLevel: 10,
    createdBy: 'owner_1',
    ...overrides,
  };
}

function makeCost(
  productId: string,
  purchasePrice: number,
  lastPurchaseDate = '2026-11-10'
): ProductCost {
  return {
    productId,
    hubId: HUB_ID,
    purchasePrice,
    lastPurchaseDate,
    updatedBy: 'owner_1',
  };
}

test('Stage 2.1: Representative-created SKUs initialize valid baseline product_costs while preserving owner-only cost editing', () => {
  // Rep creates new SKU -> creates valid product_costs baseline flagged as uninitialized (0 + '')
  const repCreate = buildProductCostSavePlan({
    isEdit: false,
    canEditCost: false,
    purchasePriceInput: 999, // even if an arbitrary value is passed, rep cannot set real cost
    today: '2026-11-30',
  });
  assert.deepEqual(repCreate, {
    operation: 'create',
    purchasePrice: 0,
    lastPurchaseDate: '',
  });
  assert.equal(
    isProductCostMissing({
      purchasePrice: repCreate.purchasePrice,
      lastPurchaseDate: repCreate.lastPurchaseDate,
    }),
    true
  );

  // Rep edits existing SKU -> skips product_costs write completely (never overwrites owner cost!)
  const ownerExisting = makeCost('prd_s2_1', 750, '2026-11-15');
  const repEdit = buildProductCostSavePlan({
    isEdit: true,
    canEditCost: false,
    purchasePriceInput: 0,
    existingCost: ownerExisting,
    today: '2026-11-30',
  });
  assert.equal(repEdit.operation, 'skip');
  assert.equal(repEdit.purchasePrice, 750);
  assert.equal(repEdit.lastPurchaseDate, '2026-11-15');

  // Owner creates SKU with cost > 0 -> records cost and today date
  const ownerCreate = buildProductCostSavePlan({
    isEdit: false,
    canEditCost: true,
    purchasePriceInput: 750,
    today: '2026-11-30',
  });
  assert.deepEqual(ownerCreate, {
    operation: 'create',
    purchasePrice: 750,
    lastPurchaseDate: '2026-11-30',
  });
  assert.equal(isProductCostMissing(ownerCreate), false);

  // Owner edits SKU details without changing purchasePrice -> skips redundant cost write & preserves original lastPurchaseDate
  const ownerEditUnchanged = buildProductCostSavePlan({
    isEdit: true,
    canEditCost: true,
    purchasePriceInput: 750,
    existingCost: ownerExisting,
    today: '2026-11-30',
  });
  assert.equal(ownerEditUnchanged.operation, 'skip');
  assert.equal(ownerEditUnchanged.lastPurchaseDate, '2026-11-15');

  // Owner updates rep-created uninitialized cost (0 -> 820) -> updates price and sets date
  const repBaseline = makeCost('prd_rep', 0, '');
  const ownerAssignCost = buildProductCostSavePlan({
    isEdit: true,
    canEditCost: true,
    purchasePriceInput: 820,
    existingCost: repBaseline,
    today: '2026-11-30',
  });
  assert.deepEqual(ownerAssignCost, {
    operation: 'update',
    purchasePrice: 820,
    lastPurchaseDate: '2026-11-30',
  });

  // Role permissions remain enforced
  assert.equal(canRoleAccess('owner', 'view_pnl'), true);
  assert.equal(canRoleAccess('owner', 'void_invoice'), true);
  assert.equal(canRoleAccess('representative', 'manage_products'), true);
  assert.equal(canRoleAccess('representative', 'create_purchase'), true);
  assert.equal(canRoleAccess('representative', 'view_pnl'), false);
  assert.equal(canRoleAccess('representative', 'view_expenses'), false);
  assert.equal(canRoleAccess('representative', 'void_invoice'), false);
  assert.equal(canRoleAccess('representative', 'delete_records'), false);
});

test('Stage 2.2: Missing purchase cost is flagged cleanly across Inventory, Manufacturing, Balance Sheet & PDFs instead of treated as Rs 0 valuation', () => {
  const vendor = makeVendor();
  const knownProd = makeProduct({
    productId: 'prd_known',
    sku: 'YH-KNOWN',
    name: 'Known Cost Handle',
    stockQty: 10,
    salePrice: 1000,
  });
  const repUninitProd = makeProduct({
    productId: 'prd_rep_uninit',
    sku: 'YH-REP-01',
    name: 'Rep Created Brass Knob',
    stockQty: 15,
    salePrice: 600,
    createdBy: 'rep_1',
  });
  const missingDocProd = makeProduct({
    productId: 'prd_no_doc',
    sku: 'YH-LEGACY',
    name: 'Legacy Missing Cost Lock',
    stockQty: 5,
    salePrice: 900,
  });

  const productCosts: Record<string, ProductCost> = {
    prd_known: makeCost('prd_known', 500, '2026-11-10'),
    prd_rep_uninit: makeCost('prd_rep_uninit', 0, ''),
    // prd_no_doc intentionally has no product_costs doc
  };

  assert.equal(isProductCostMissing(productCosts.prd_known), false);
  assert.equal(isProductCostMissing(productCosts.prd_rep_uninit), true);
  assert.equal(isProductCostMissing(productCosts.prd_no_doc), true);

  const products = [knownProd, repUninitProd, missingDocProd];
  const parties = [vendor];

  // 1. buildInventoryByItemReport (Owner)
  const itemReportOwner = buildInventoryByItemReport({
    products,
    productCosts,
    parties,
    invoices: [],
    isOwner: true,
  });
  assert.equal(itemReportOwner.missingCostCount, 2);
  assert.equal(itemReportOwner.missingCostUnits, 20);
  assert.deepEqual(itemReportOwner.missingCostSkus, ['YH-REP-01', 'YH-LEGACY']);
  assert.equal(itemReportOwner.totalInventoryValue, 5000); // Only knownProd (10 * 500)

  const repRow = itemReportOwner.rows.find((r) => r.productId === 'prd_rep_uninit')!;
  assert.equal(repRow.isCostMissing, true);
  assert.equal(repRow.unitCost, null);
  assert.equal(repRow.costValueAsOfToDate, null);

  const knownRow = itemReportOwner.rows.find((r) => r.productId === 'prd_known')!;
  assert.equal(knownRow.isCostMissing, false);
  assert.equal(knownRow.unitCost, 500);
  assert.equal(knownRow.costValueAsOfToDate, 5000);

  // 2. buildInventoryByItemReport (Representative) — hides cost and exposes retail only
  const itemReportRep = buildInventoryByItemReport({
    products,
    productCosts,
    parties,
    invoices: [],
    isOwner: false,
  });
  assert.equal(itemReportRep.missingCostCount, 0);
  assert.equal(itemReportRep.totalCostValue, null);
  assert.equal(itemReportRep.totalInventoryValue, 10 * 1000 + 15 * 600 + 5 * 900);
  assert.equal(itemReportRep.rows.every((r) => r.unitCost === null && !r.isCostMissing), true);

  // 3. buildInventoryStockReport & PDF smoke test
  const stockReport = buildInventoryStockReport({
    products,
    productCosts,
    parties,
    isOwner: true,
  });
  assert.equal(stockReport.missingCostCount, 2);
  assert.deepEqual(stockReport.missingCostSkus, ['YH-REP-01', 'YH-LEGACY']);
  assert.equal(stockReport.totalStockValue, 5000);
  const pdf = createInventoryReportPdf(stockReport, true, 'Missing Cost Audit');
  assert.ok(pdf.getNumberOfPages() >= 1);

  // 4. buildInventoryByVendorReport
  const vendorReport = buildInventoryByVendorReport({
    vendor,
    products,
    productCosts,
    invoices: [],
    isOwner: true,
  });
  assert.equal(vendorReport.missingCostCount, 2);
  assert.equal(vendorReport.totalRemainingValue, 5000);
  assert.equal(
    vendorReport.rows.find((r) => r.productId === 'prd_rep_uninit')?.isCostMissing,
    true
  );

  // 5. buildManufacturingReport
  const mfgReport = buildManufacturingReport({
    products,
    productCosts,
    invoices: [],
    expenses: [],
    parties,
    batches: [],
    isOwner: true,
    fromDate: '2026-11-01',
    toDate: '2026-11-30',
  });
  assert.equal(mfgReport.skuRows.find((r) => r.productId === 'prd_no_doc')?.unitCost, null);
  assert.equal(mfgReport.skuRows.find((r) => r.productId === 'prd_no_doc')?.isCostMissing, true);
  assert.equal(mfgReport.totals.totalStockValue, 5000);

  // 6. buildBalanceSheetReport & PDF smoke test
  const bs = buildBalanceSheetReport({
    parties,
    products,
    productCosts,
    invoices: [],
    ledgerEntries: [],
    expenses: [],
    asOfDate: '2026-11-30',
  });
  assert.equal(bs.assets.inventoryValuation, 5000);
  assert.equal(bs.missingCostCount, 2);
  assert.deepEqual(bs.missingCostSkus, ['YH-REP-01', 'YH-LEGACY']);
  const bsPdf = createBalanceSheetPdf(bs);
  assert.ok(bsPdf.getNumberOfPages() >= 1);
});

test('Stage 2.3: Weighted-average cost avoids Rs 0 dilution when prior stock has missing cost and handles oversold / duplicate-line purchases', () => {
  // Normal weighted average: 40 @ 600 + 60 @ 700 = 660
  assert.equal(computeWeightedAverageCost(40, 600, 60, 700), 660);

  // Zero stock or negative oversold stock adopts new purchase rate
  assert.equal(computeWeightedAverageCost(0, 600, 25, 800), 800);
  assert.equal(computeWeightedAverageCost(-5, 600, 25, 800), 800);

  // Rep-created SKU with 10 pcs on hand and missing prior cost (0) buying 10 @ 500 -> MUST NOT dilute to 250!
  assert.equal(
    computeWeightedAverageCost(10, 0, 10, 500, { currentCostMissing: true }),
    500
  );

  // buildAtomicInvoicePlan automatically treats currentCost <= 0 or currentCostMissing as missing prior cost
  const vendor = makeVendor();
  const repStockedProd = makeProduct({ productId: 'prd_rep', stockQty: 10 });
  const plan = buildAtomicInvoicePlan({
    idempotencyKey: 'pur_first_after_rep',
    userId: 'rep_1',
    type: 'PURCHASE',
    party: vendor,
    date: '2026-11-20',
    items: [
      {
        product: repStockedProd,
        qty: 6,
        unitPrice: 500,
        currentCost: 0,
        currentCostMissing: true,
      },
      {
        product: repStockedProd,
        qty: 4,
        unitPrice: 500,
        currentCost: 0,
        currentCostMissing: true,
      },
    ],
    discount: 0,
    amountPaid: 0,
    paymentMethod: 'Credit',
    notes: 'First costed purchase',
    isOffline: false,
    existingInvoiceCount: 0,
  });

  assert.equal(plan.stockAdjustments.length, 1);
  assert.equal(plan.stockAdjustments[0].stockDelta, 10);
  assert.equal(plan.stockAdjustments[0].newWeightedCost, 500);
});

test('Stage 2.4: Purchase, Sale, Sales Return, and Purchase Void update stock & cost accurately (including initial stock + later purchases)', () => {
  const vendor = makeVendor();
  const customer = makeCustomer();

  // Initial state: 40 pcs on hand @ Rs 600 (opening inventory, never invoiced)
  let stockQty = 40;
  let avgCost = 600;
  let lastPurchaseDate = '';

  const prodSnapshot = (qty: number): Product => makeProduct({ stockQty: qty });

  // 1. PUR-1: Buy 60 @ 900 -> stock 100, cost = (40*600 + 60*900)/100 = 780
  const pur1Plan = buildAtomicInvoicePlan({
    idempotencyKey: 's2_pur_1',
    userId: 'owner_1',
    type: 'PURCHASE',
    party: vendor,
    date: '2026-11-05',
    items: [{ product: prodSnapshot(stockQty), qty: 60, unitPrice: 900, currentCost: avgCost }],
    discount: 0,
    amountPaid: 0,
    paymentMethod: 'Credit',
    notes: '',
    isOffline: false,
    existingInvoiceCount: 0,
  });
  stockQty += pur1Plan.stockAdjustments[0].stockDelta;
  avgCost = pur1Plan.stockAdjustments[0].newWeightedCost!;
  lastPurchaseDate = '2026-11-05';
  assert.equal(stockQty, 100);
  assert.equal(avgCost, 780);

  const pur1Inv: Invoice = {
    invoiceId: pur1Plan.invoiceId,
    hubId: HUB_ID,
    invoiceNo: pur1Plan.invoiceNo,
    offlineTag: '',
    type: 'PURCHASE',
    partyId: vendor.partyId,
    partyName: vendor.name,
    date: '2026-11-05',
    items: pur1Plan.lineItems,
    subtotal: pur1Plan.subtotal,
    discount: 0,
    netTotal: pur1Plan.netTotal,
    amountPaid: 0,
    paymentMethod: 'Credit',
    notes: '',
    status: 'active',
    createdBy: 'owner_1',
    createdByName: 'Owner',
  };

  // 2. SALE-1: Sell 20 @ 1200 -> stock 80, costAtSale frozen at 780, avgCost unchanged (780)
  const sale1Plan = buildAtomicInvoicePlan({
    idempotencyKey: 's2_sale_1',
    userId: 'rep_1',
    type: 'SALE',
    party: customer,
    date: '2026-11-10',
    items: [{ product: prodSnapshot(stockQty), qty: 20, unitPrice: 1200, currentCost: avgCost }],
    discount: 0,
    amountPaid: 24000,
    paymentMethod: 'Cash',
    notes: '',
    isOffline: false,
    existingInvoiceCount: 1,
  });
  stockQty += sale1Plan.stockAdjustments[0].stockDelta;
  assert.equal(stockQty, 80);
  assert.equal(sale1Plan.lineItems[0].costAtSale, 780);
  assert.equal(sale1Plan.stockAdjustments[0].newWeightedCost, undefined);

  const sale1Inv: Invoice = {
    invoiceId: sale1Plan.invoiceId,
    hubId: HUB_ID,
    invoiceNo: sale1Plan.invoiceNo,
    offlineTag: '',
    type: 'SALE',
    partyId: customer.partyId,
    partyName: customer.name,
    date: '2026-11-10',
    items: sale1Plan.lineItems,
    subtotal: sale1Plan.subtotal,
    discount: 0,
    netTotal: sale1Plan.netTotal,
    amountPaid: 24000,
    paymentMethod: 'Cash',
    notes: '',
    status: 'active',
    createdBy: 'rep_1',
    createdByName: 'Rep',
  };

  // 3. PUR-2: Buy 20 @ 700 -> stock 100, cost = (80*780 + 20*700)/100 = 764
  const pur2Plan = buildAtomicInvoicePlan({
    idempotencyKey: 's2_pur_2',
    userId: 'owner_1',
    type: 'PURCHASE',
    party: vendor,
    date: '2026-11-15',
    items: [{ product: prodSnapshot(stockQty), qty: 20, unitPrice: 700, currentCost: avgCost }],
    discount: 0,
    amountPaid: 0,
    paymentMethod: 'Credit',
    notes: '',
    isOffline: false,
    existingInvoiceCount: 2,
  });
  stockQty += pur2Plan.stockAdjustments[0].stockDelta;
  avgCost = pur2Plan.stockAdjustments[0].newWeightedCost!;
  lastPurchaseDate = '2026-11-15';
  assert.equal(stockQty, 100);
  assert.equal(avgCost, 764);

  const pur2Inv: Invoice = {
    invoiceId: pur2Plan.invoiceId,
    hubId: HUB_ID,
    invoiceNo: pur2Plan.invoiceNo,
    offlineTag: '',
    type: 'PURCHASE',
    partyId: vendor.partyId,
    partyName: vendor.name,
    date: '2026-11-15',
    items: pur2Plan.lineItems,
    subtotal: pur2Plan.subtotal,
    discount: 0,
    netTotal: pur2Plan.netTotal,
    amountPaid: 0,
    paymentMethod: 'Credit',
    notes: '',
    status: 'active',
    createdBy: 'owner_1',
    createdByName: 'Owner',
  };

  // 4. RET-1: Customer returns 5 pcs -> stock 105, product cost unchanged (764)
  const ret1Plan = buildAtomicInvoicePlan({
    idempotencyKey: 's2_ret_1',
    userId: 'rep_1',
    type: 'RETURN',
    party: customer,
    date: '2026-11-18',
    items: [{ product: prodSnapshot(stockQty), qty: 5, unitPrice: 1200, currentCost: 780 }],
    discount: 0,
    amountPaid: 0,
    paymentMethod: 'Credit',
    notes: '',
    isOffline: false,
    existingInvoiceCount: 3,
  });
  stockQty += ret1Plan.stockAdjustments[0].stockDelta;
  assert.equal(stockQty, 105);
  assert.equal(ret1Plan.stockAdjustments[0].newWeightedCost, undefined);

  const ret1Inv: Invoice = {
    invoiceId: ret1Plan.invoiceId,
    hubId: HUB_ID,
    invoiceNo: ret1Plan.invoiceNo,
    offlineTag: '',
    type: 'RETURN',
    partyId: customer.partyId,
    partyName: customer.name,
    date: '2026-11-18',
    items: ret1Plan.lineItems,
    subtotal: ret1Plan.subtotal,
    discount: 0,
    netTotal: ret1Plan.netTotal,
    amountPaid: 0,
    paymentMethod: 'Credit',
    notes: '',
    status: 'active',
    createdBy: 'rep_1',
    createdByName: 'Rep',
  };

  // 5. VOID PUR-1 (which had initial stock 40 @ 600 before it AND SALE-1, PUR-2, RET-1 after it!)
  // Remaining flow: Initial 40 @ 600 -> SALE-1 (-20) => 20 @ 600 -> PUR-2 (+20 @ 700) => 40 @ 650 -> RET-1 (+5) => 45 @ 650
  const allInvoices = [pur1Inv, sale1Inv, pur2Inv, ret1Inv];
  const voidPlan = buildVoidInvoicePlan(pur1Inv, {
    productsMap: new Map([['prd_s2_1', prodSnapshot(stockQty)]]),
    productCosts: {
      prd_s2_1: makeCost('prd_s2_1', avgCost, lastPurchaseDate),
    },
    allInvoices,
  });

  assert.equal(voidPlan.stockDeltas[0].stockDelta, -60);
  assert.equal(stockQty + voidPlan.stockDeltas[0].stockDelta, 45);
  assert.equal(voidPlan.costUpdates.length, 1);
  assert.equal(voidPlan.costUpdates[0].newPurchasePrice, 650);
  assert.equal(voidPlan.costUpdates[0].lastPurchaseDate, '2026-11-15');
});

test('Stage 2.5: Historical costAtSale (including costAtSale=0) and recorded profit stay immutable after subsequent purchases and voids', () => {
  const prod = makeProduct({
    productId: 'prd_hist',
    sku: 'YH-HIST',
    name: 'Antique Handle',
    stockQty: 30,
    salePrice: 1000,
  });
  const customer = makeCustomer();
  const vendor = makeVendor();

  // Historical Sale 1: sold 3 pcs @ 1000 when costAtSale was 600 (COGS = 1800)
  const saleWithCost: Invoice = {
    invoiceId: 'inv_sale_with_cost',
    hubId: HUB_ID,
    invoiceNo: 'INV-2026-2001',
    offlineTag: '',
    type: 'SALE',
    partyId: customer.partyId,
    partyName: customer.name,
    date: '2026-11-05',
    items: [
      {
        productId: 'prd_hist',
        sku: 'YH-HIST',
        name: 'Antique Handle',
        qty: 3,
        unit: 'pcs',
        unitPrice: 1000,
        costAtSale: 600,
        lineTotal: 3000,
      },
    ],
    subtotal: 3000,
    discount: 0,
    netTotal: 3000,
    amountPaid: 3000,
    paymentMethod: 'Cash',
    notes: '',
    status: 'active',
    createdBy: 'rep_1',
    createdByName: 'Rep',
  };

  // Historical Sale 2: sold 2 pcs @ 1000 before cost was entered (costAtSale = 0)
  const saleBeforeCostEntered: Invoice = {
    invoiceId: 'inv_sale_zero_cost',
    hubId: HUB_ID,
    invoiceNo: 'INV-2026-2002',
    offlineTag: '',
    type: 'SALE',
    partyId: customer.partyId,
    partyName: customer.name,
    date: '2026-11-06',
    items: [
      {
        productId: 'prd_hist',
        sku: 'YH-HIST',
        name: 'Antique Handle',
        qty: 2,
        unit: 'pcs',
        unitPrice: 1000,
        costAtSale: 0,
        lineTotal: 2000,
      },
    ],
    subtotal: 2000,
    discount: 0,
    netTotal: 2000,
    amountPaid: 2000,
    paymentMethod: 'Cash',
    notes: '',
    status: 'active',
    createdBy: 'rep_1',
    createdByName: 'Rep',
  };

  // Baseline P&L & Item Profitability with zero current cost
  const costsInitial: Record<string, ProductCost> = {
    prd_hist: makeCost('prd_hist', 0, ''),
  };
  const basePnl = computeProfitAndLoss(
    [saleWithCost, saleBeforeCostEntered],
    [],
    costsInitial,
    '2026-11-01',
    '2026-11-30'
  );
  const baseProfitReport = buildItemProfitabilityReport({
    products: [prod],
    productCosts: costsInitial,
    invoices: [saleWithCost, saleBeforeCostEntered],
    fromDate: '2026-11-01',
    toDate: '2026-11-30',
  });

  assert.equal(basePnl.netRevenue, 5000);
  assert.equal(basePnl.cogs, 1800);
  assert.equal(basePnl.grossProfit, 3200);
  assert.equal(baseProfitReport.totalCostOfGoodsSold, basePnl.cogs);
  assert.equal(baseProfitReport.totalGrossProfit, basePnl.grossProfit);

  // Subsequent purchase arrives on Nov 20 at Rs 1500/unit, changing live productCosts to 1500!
  const laterPurchase: Invoice = {
    invoiceId: 'inv_pur_later_spike',
    hubId: HUB_ID,
    invoiceNo: 'PUR-2026-2003',
    offlineTag: '',
    type: 'PURCHASE',
    partyId: vendor.partyId,
    partyName: vendor.name,
    date: '2026-11-20',
    items: [
      {
        productId: 'prd_hist',
        sku: 'YH-HIST',
        name: 'Antique Handle',
        qty: 10,
        unit: 'pcs',
        unitPrice: 1500,
        costAtSale: 1500,
        lineTotal: 15000,
      },
    ],
    subtotal: 15000,
    discount: 0,
    netTotal: 15000,
    amountPaid: 0,
    paymentMethod: 'Credit',
    notes: '',
    status: 'active',
    createdBy: 'owner_1',
    createdByName: 'Owner',
  };
  const costsAfterSpike: Record<string, ProductCost> = {
    prd_hist: makeCost('prd_hist', 1500, '2026-11-20'),
  };

  // Both P&L and Item Profitability MUST preserve historical costAtSale (1800 COGS, 3200 Profit)
  const pnlAfterPurchase = computeProfitAndLoss(
    [saleWithCost, saleBeforeCostEntered, laterPurchase],
    [],
    costsAfterSpike,
    '2026-11-01',
    '2026-11-30'
  );
  const profitAfterPurchase = buildItemProfitabilityReport({
    products: [prod],
    productCosts: costsAfterSpike,
    invoices: [saleWithCost, saleBeforeCostEntered, laterPurchase],
    fromDate: '2026-11-01',
    toDate: '2026-11-30',
  });

  assert.equal(pnlAfterPurchase.cogs, 1800);
  assert.equal(pnlAfterPurchase.grossProfit, 3200);
  assert.equal(profitAfterPurchase.totalCostOfGoodsSold, 1800);
  assert.equal(profitAfterPurchase.totalGrossProfit, 3200);

  // Now void that subsequent purchase -> historical profit STILL remains exact (1800 COGS, 3200 Profit)
  const voidedLaterPurchase: Invoice = { ...laterPurchase, status: 'voided' };
  const revertedCost = computeCostAfterPurchaseVoid({
    productId: 'prd_hist',
    currentStockQty: 10,
    currentAvgCost: 1500,
    voidedInvoice: laterPurchase,
    allInvoices: [saleWithCost, saleBeforeCostEntered, laterPurchase],
  });
  assert.equal(revertedCost.newPurchasePrice, 0);
  assert.equal(revertedCost.lastPurchaseDate, '');

  const costsAfterVoid: Record<string, ProductCost> = {
    prd_hist: makeCost('prd_hist', revertedCost.newPurchasePrice, revertedCost.lastPurchaseDate),
  };
  const pnlAfterVoid = computeProfitAndLoss(
    [saleWithCost, saleBeforeCostEntered, voidedLaterPurchase],
    [],
    costsAfterVoid,
    '2026-11-01',
    '2026-11-30'
  );
  const profitAfterVoid = buildItemProfitabilityReport({
    products: [prod],
    productCosts: costsAfterVoid,
    invoices: [saleWithCost, saleBeforeCostEntered, voidedLaterPurchase],
    fromDate: '2026-11-01',
    toDate: '2026-11-30',
  });

  assert.equal(pnlAfterVoid.cogs, 1800);
  assert.equal(pnlAfterVoid.grossProfit, 3200);
  assert.equal(profitAfterVoid.totalCostOfGoodsSold, 1800);
  assert.equal(profitAfterVoid.totalGrossProfit, 3200);
});
