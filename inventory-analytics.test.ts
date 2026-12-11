import assert from 'node:assert/strict';
import test from 'node:test';
import { computeProfitAndLoss } from '../src/services/accountingEngine';
import {
  buildBestSellingItemsReport,
  buildInventoryByItemReport,
  buildInventoryByVendorReport,
  buildItemProfitabilityReport,
  searchVendorsForInventory,
} from '../src/services/inventoryAnalyticsEngine';
import type { Invoice, Party, Product, ProductCost } from '../src/types';

const VENDORS: Party[] = [
  {
    partyId: 'vnd_a',
    hubId: 'yahya_main_hub',
    name: 'Alpha Brass Works',
    urduName: 'الفا براس',
    type: 'vendor',
    phone: '03001112223',
    city: 'Gujranwala',
    openingBalance: 0,
    currentBalance: 0,
    creditLimit: 0,
    createdBy: 'u1',
  },
  {
    partyId: 'vnd_b',
    hubId: 'yahya_main_hub',
    name: 'Beta Steel Supply',
    urduName: 'بیٹا اسٹیل',
    type: 'vendor',
    phone: '03219998887',
    city: 'Lahore',
    openingBalance: 0,
    currentBalance: 0,
    creditLimit: 0,
    createdBy: 'u1',
  },
  {
    partyId: 'cust_1',
    hubId: 'yahya_main_hub',
    name: 'Karim Builders',
    urduName: 'کریم بلڈرز',
    type: 'customer',
    phone: '03335554443',
    city: 'Karachi',
    openingBalance: 0,
    currentBalance: 0,
    creditLimit: 0,
    createdBy: 'u1',
  },
];

function makeProduct(
  id: string,
  sku: string,
  name: string,
  stockQty: number,
  salePrice: number,
  primaryVendorId = 'vnd_a',
  alias = 'Brass [sz:8"|cl:Antique Brass]'
): Product {
  return {
    productId: id,
    hubId: 'yahya_main_hub',
    sku,
    name,
    urduAlias: alias,
    category: 'Door Locks & Handles',
    unit: 'pcs',
    salePrice,
    stockQty,
    reorderLevel: 10,
    primaryVendorId,
    createdBy: 'u1',
  };
}

function makeCost(productId: string, purchasePrice: number): ProductCost {
  return {
    productId,
    hubId: 'yahya_main_hub',
    purchasePrice,
    lastPurchaseDate: '2026-10-01',
    updatedBy: 'u1',
  };
}

function makeInvoice(
  overrides: Partial<Invoice> & { invoiceId: string; type: Invoice['type']; date: string }
): Invoice {
  const items = overrides.items || [];
  const subtotal =
    overrides.subtotal ?? items.reduce((s, it) => s + it.lineTotal, 0);
  const discount = overrides.discount ?? 0;
  const netTotal = overrides.netTotal ?? Math.max(0, subtotal - discount);
  return {
    hubId: 'yahya_main_hub',
    invoiceNo: overrides.invoiceNo || overrides.invoiceId.toUpperCase(),
    offlineTag: overrides.offlineTag || '',
    partyId: overrides.partyId || 'cust_1',
    partyName: overrides.partyName || 'Karim Builders',
    items,
    subtotal,
    discount,
    netTotal,
    amountPaid: overrides.amountPaid ?? netTotal,
    paymentMethod: overrides.paymentMethod || 'Cash',
    notes: overrides.notes || '',
    status: overrides.status || 'active',
    createdBy: 'u1',
    createdByName: 'Owner',
    ...overrides,
  };
}

test('Inventory by Item distinguishes stock as of toDate vs movements in date range and guards voided/future costs', () => {
  // Timeline for p1:
  // Opening (before Oct): 50 @ 400
  // Oct 05 PURCHASE +20 @ 400 -> 70 on hand
  // Oct 08 SALE -10 -> 60 on hand
  // Oct 09 RETURN +2 -> 62 on hand
  // Oct 15 (AFTER filter toDate=Oct 10) PURCHASE +100 @ 900 -> live 162, live avg cost skewed upward
  // Oct 16 VOIDED SALE -50 -> must have zero effect
  const products = [makeProduct('p1', 'YH-101', 'Brass Handle', 162, 1000)];
  const productCosts: Record<string, ProductCost> = {
    p1: makeCost('p1', 700),
  };
  const invoices: Invoice[] = [
    makeInvoice({
      invoiceId: 'pur_oct5',
      type: 'PURCHASE',
      date: '2026-10-05',
      partyId: 'vnd_a',
      partyName: 'Alpha Brass Works',
      items: [
        {
          productId: 'p1',
          sku: 'YH-101',
          name: 'Brass Handle',
          unit: 'pcs',
          qty: 20,
          unitPrice: 400,
          costAtSale: 0,
          lineTotal: 8000,
        },
      ],
    }),
    makeInvoice({
      invoiceId: 'sal_oct8',
      type: 'SALE',
      date: '2026-10-08',
      items: [
        {
          productId: 'p1',
          sku: 'YH-101',
          name: 'Brass Handle',
          unit: 'pcs',
          qty: 10,
          unitPrice: 1000,
          costAtSale: 400,
          lineTotal: 10000,
        },
      ],
    }),
    makeInvoice({
      invoiceId: 'ret_oct9',
      type: 'RETURN',
      date: '2026-10-09',
      items: [
        {
          productId: 'p1',
          sku: 'YH-101',
          name: 'Brass Handle',
          unit: 'pcs',
          qty: 2,
          unitPrice: 1000,
          costAtSale: 400,
          lineTotal: 2000,
        },
      ],
    }),
    makeInvoice({
      invoiceId: 'pur_oct15',
      type: 'PURCHASE',
      date: '2026-10-15',
      partyId: 'vnd_a',
      partyName: 'Alpha Brass Works',
      items: [
        {
          productId: 'p1',
          sku: 'YH-101',
          name: 'Brass Handle',
          unit: 'pcs',
          qty: 100,
          unitPrice: 900,
          costAtSale: 0,
          lineTotal: 90000,
        },
      ],
    }),
    makeInvoice({
      invoiceId: 'sal_void_oct16',
      type: 'SALE',
      date: '2026-10-16',
      status: 'voided',
      items: [
        {
          productId: 'p1',
          sku: 'YH-101',
          name: 'Brass Handle',
          unit: 'pcs',
          qty: 50,
          unitPrice: 1000,
          costAtSale: 400,
          lineTotal: 50000,
        },
      ],
    }),
  ];

  // Single-day check: Oct 05
  const singleDay = buildInventoryByItemReport({
    products,
    productCosts,
    parties: VENDORS,
    invoices,
    isOwner: true,
    fromDate: '2026-10-05',
    toDate: '2026-10-05',
  });
  assert.equal(singleDay.rows[0].stockAsOfToDate, 70);
  assert.equal(singleDay.rows[0].purchasedQtyInPeriod, 20);
  assert.equal(singleDay.rows[0].soldQtyInPeriod, 0);

  // Multi-day check: Oct 01 .. Oct 10
  const ownerRange = buildInventoryByItemReport({
    products,
    productCosts,
    parties: VENDORS,
    invoices,
    isOwner: true,
    fromDate: '2026-10-01',
    toDate: '2026-10-10',
    search: 'Antique Brass',
  });
  assert.equal(ownerRange.rows.length, 1);
  const row = ownerRange.rows[0];
  assert.equal(row.openingQtyBeforePeriod, 50);
  assert.equal(row.purchasedQtyInPeriod, 20);
  assert.equal(row.soldQtyInPeriod, 10);
  assert.equal(row.returnedQtyInPeriod, 2);
  assert.equal(row.stockAsOfToDate, 62);
  assert.equal(row.unitCost, 400); // Historical cost unaffected by Oct 15 purchase @ 900
  assert.equal(row.costValueAsOfToDate, 62 * 400);
  assert.equal(ownerRange.totalInventoryValue, 62 * 400);

  // Representative role sees retail valuation, never supplier cost
  const repRange = buildInventoryByItemReport({
    products,
    productCosts,
    parties: VENDORS,
    invoices,
    isOwner: false,
    fromDate: '2026-10-01',
    toDate: '2026-10-10',
  });
  assert.equal(repRange.rows[0].unitCost, null);
  assert.equal(repRange.rows[0].costValueAsOfToDate, null);
  assert.equal(repRange.totalCostValue, null);
  assert.equal(repRange.totalInventoryValue, 62 * 1000);
});

test('Inventory by Vendor uses FIFO purchase layers and never assigns all stock to the latest vendor', () => {
  // Search by name, mobile, and vendor code
  assert.equal(searchVendorsForInventory(VENDORS, '03219998887', true)[0]?.partyId, 'vnd_b');
  assert.equal(searchVendorsForInventory(VENDORS, 'vnd_a', true)[0]?.partyId, 'vnd_a');
  assert.equal(searchVendorsForInventory(VENDORS, 'Alpha', false).length, 0);

  // Multi-vendor FIFO scenario:
  // Oct 01: Buy 100 pcs from Vendor A @ Rs 500
  // Oct 03: Buy 50 pcs from Vendor B @ Rs 600
  // Oct 05: Sell 80 pcs -> FIFO consumes 80 from Vendor A (leaving 20 for A, 50 for B)
  // Live stock = 70 pcs
  const products = [makeProduct('p1', 'YH-202', 'Smart Lock', 70, 1200, 'vnd_b')];
  const productCosts: Record<string, ProductCost> = {
    p1: makeCost('p1', 533.33),
  };
  const invoices: Invoice[] = [
    makeInvoice({
      invoiceId: 'pur_a',
      type: 'PURCHASE',
      date: '2026-10-01',
      partyId: 'vnd_a',
      partyName: 'Alpha Brass Works',
      items: [
        {
          productId: 'p1',
          sku: 'YH-202',
          name: 'Smart Lock',
          unit: 'pcs',
          qty: 100,
          unitPrice: 500,
          costAtSale: 0,
          lineTotal: 50000,
        },
      ],
    }),
    makeInvoice({
      invoiceId: 'pur_b',
      type: 'PURCHASE',
      date: '2026-10-03',
      partyId: 'vnd_b',
      partyName: 'Beta Steel Supply',
      items: [
        {
          productId: 'p1',
          sku: 'YH-202',
          name: 'Smart Lock',
          unit: 'pcs',
          qty: 50,
          unitPrice: 600,
          costAtSale: 0,
          lineTotal: 30000,
        },
      ],
    }),
    makeInvoice({
      invoiceId: 'sal_1',
      type: 'SALE',
      date: '2026-10-05',
      items: [
        {
          productId: 'p1',
          sku: 'YH-202',
          name: 'Smart Lock',
          unit: 'pcs',
          qty: 80,
          unitPrice: 1200,
          costAtSale: 533.33,
          lineTotal: 96000,
        },
      ],
    }),
  ];

  const reportA = buildInventoryByVendorReport({
    vendor: VENDORS[0],
    products,
    productCosts,
    invoices,
    isOwner: true,
    fromDate: '2026-10-01',
    toDate: '2026-10-10',
  });
  assert.equal(reportA.totalRemainingQuantity, 20);
  assert.equal(reportA.rows[0].unitCost, 500);
  assert.equal(reportA.totalRemainingValue, 20 * 500);
  assert.equal(reportA.totalPurchasedInPeriodQuantity, 100);

  const reportB = buildInventoryByVendorReport({
    vendor: VENDORS[1],
    products,
    productCosts,
    invoices,
    isOwner: true,
    fromDate: '2026-10-01',
    toDate: '2026-10-10',
  });
  assert.equal(reportB.totalRemainingQuantity, 50);
  assert.equal(reportB.rows[0].unitCost, 600);
  assert.equal(reportB.totalRemainingValue, 50 * 600);
  assert.equal(reportB.totalPurchasedInPeriodQuantity, 50);

  // Sum of vendor remaining stock equals total live stock (20 + 50 === 70)
  assert.equal(reportA.totalRemainingQuantity + reportB.totalRemainingQuantity, 70);
});

test('Best Selling Items includes all items beyond 10, computes exact shares, handles returns/voids, and generates written summary', () => {
  const products: Product[] = Array.from({ length: 14 }, (_, idx) =>
    makeProduct(`p${idx + 1}`, `SKU-${idx + 1}`, `Item ${idx + 1}`, 50, 100 * (idx + 1))
  );

  // Build sales across 14 different items + 1 return + 1 voided sale
  const invoices: Invoice[] = [
    makeInvoice({
      invoiceId: 'sal_bulk',
      type: 'SALE',
      date: '2026-10-04',
      items: products.map((p, idx) => ({
        productId: p.productId,
        sku: p.sku,
        name: p.name,
        unit: p.unit,
        qty: 14 - idx, // p1 = 14 ... p14 = 1 (total 105)
        unitPrice: p.salePrice,
        costAtSale: p.salePrice * 0.6,
        lineTotal: (14 - idx) * p.salePrice,
      })),
    }),
    makeInvoice({
      invoiceId: 'ret_p1',
      type: 'RETURN',
      date: '2026-10-05',
      items: [
        {
          productId: 'p1',
          sku: 'SKU-1',
          name: 'Item 1',
          unit: 'pcs',
          qty: 4, // net p1 = 10 -> total qty = 101
          unitPrice: 100,
          costAtSale: 60,
          lineTotal: 400,
        },
      ],
    }),
    makeInvoice({
      invoiceId: 'sal_void',
      type: 'SALE',
      date: '2026-10-05',
      status: 'voided',
      items: [
        {
          productId: 'p14',
          sku: 'SKU-14',
          name: 'Item 14',
          unit: 'pcs',
          qty: 500,
          unitPrice: 1400,
          costAtSale: 840,
          lineTotal: 700000,
        },
      ],
    }),
  ];

  const report = buildBestSellingItemsReport({
    products,
    invoices,
    fromDate: '2026-10-01',
    toDate: '2026-10-10',
    sortBy: 'qty_desc',
  });

  // Never capped at top 10
  assert.equal(report.items.length, 14);
  assert.equal(report.totalQuantitySold, 101);
  // Top seller should be Item 2 (13 pcs) after Item 1 had 4 pcs returned (10 pcs)
  assert.equal(report.topSeller?.productId, 'p2');
  assert.equal(report.topSeller?.totalQtySold, 13);
  assert.equal(report.lowestSeller?.productId, 'p14');
  assert.equal(report.lowestSeller?.totalQtySold, 1);

  const expectedShare = Math.round(((13 / 101) * 100) * 100) / 100;
  assert.equal(report.topSeller?.qtySharePct, expectedShare);
  assert.match(report.writtenSummary, /Item 2/);
  assert.match(report.writtenSummary, /Item 14/);

  // Empty period test (no NaN / crash)
  const emptyReport = buildBestSellingItemsReport({
    products,
    invoices,
    fromDate: '2026-12-01',
    toDate: '2026-12-31',
  });
  assert.equal(emptyReport.items.length, 0);
  assert.equal(emptyReport.totalQuantitySold, 0);
  assert.match(emptyReport.writtenSummary, /No net active item sales/);
});

test('Item Profitability distinguishes markup vs gross margin, guards zero COGS/sales, preserves historical costAtSale, and reconciles with P&L', () => {
  const products = [
    makeProduct('p_high', 'SKU-H', 'Brass Bolt', 20, 1500),
    makeProduct('p_zero_cost', 'SKU-Z', 'Misc Bracket', 20, 500),
    makeProduct('p_loss', 'SKU-L', 'Clearance Hinge', 20, 200),
  ];

  // Current productCosts spiked AFTER the sale — historical costAtSale must be respected!
  const productCosts: Record<string, ProductCost> = {
    p_high: makeCost('p_high', 9999),
    p_zero_cost: makeCost('p_zero_cost', 0),
    p_loss: makeCost('p_loss', 400),
  };

  const invoices: Invoice[] = [
    makeInvoice({
      invoiceId: 'sal_profit',
      type: 'SALE',
      date: '2026-10-06',
      discount: 100, // Subtotal 3900 -> Net 3800
      items: [
        {
          productId: 'p_high',
          sku: 'SKU-H',
          name: 'Brass Bolt',
          unit: 'pcs',
          qty: 2,
          unitPrice: 1500,
          costAtSale: 1000, // COGS = 2000; gross line 3000
          lineTotal: 3000,
        },
        {
          productId: 'p_zero_cost',
          sku: 'SKU-Z',
          name: 'Misc Bracket',
          unit: 'pcs',
          qty: 1,
          unitPrice: 500,
          costAtSale: 0, // Zero COGS -> Profit % on Cost must be null ('Unavailable')
          lineTotal: 500,
        },
        {
          productId: 'p_loss',
          sku: 'SKU-L',
          name: 'Clearance Hinge',
          unit: 'pcs',
          qty: 2,
          unitPrice: 200,
          costAtSale: 300, // Sold below cost (COGS = 600 vs ~390 net) -> Negative Profit
          lineTotal: 400,
        },
      ],
    }),
    makeInvoice({
      invoiceId: 'sal_void_profit',
      type: 'SALE',
      date: '2026-10-07',
      status: 'voided',
      items: [
        {
          productId: 'p_high',
          sku: 'SKU-H',
          name: 'Brass Bolt',
          unit: 'pcs',
          qty: 99,
          unitPrice: 1500,
          costAtSale: 1000,
          lineTotal: 148500,
        },
      ],
    }),
  ];

  const report = buildItemProfitabilityReport({
    products,
    productCosts,
    invoices,
    fromDate: '2026-10-01',
    toDate: '2026-10-10',
  });

  // Exact reconciliation against accountingEngine.computeProfitAndLoss
  const pnl = computeProfitAndLoss(
    invoices,
    [],
    productCosts,
    '2026-10-01',
    '2026-10-10'
  );
  assert.equal(report.totalNetSalesValue, pnl.netRevenue);
  assert.equal(report.totalCostOfGoodsSold, pnl.cogs);
  assert.equal(report.totalGrossProfit, pnl.grossProfit);

  const highRow = report.items.find((r) => r.productId === 'p_high')!;
  assert.equal(highRow.costOfGoodsSold, 2000); // Used costAtSale=1000, NOT current 9999!
  assert.ok(highRow.profitPctOnCost !== null && highRow.grossProfitMarginPct !== null);
  assert.notEqual(highRow.profitPctOnCost, highRow.grossProfitMarginPct);

  const zeroCostRow = report.items.find((r) => r.productId === 'p_zero_cost')!;
  assert.equal(zeroCostRow.costOfGoodsSold, 0);
  assert.equal(zeroCostRow.profitPctOnCost, null); // Division by zero avoided -> Unavailable

  const lossRow = report.items.find((r) => r.productId === 'p_loss')!;
  assert.ok(lossRow.grossProfit < 0);
  assert.equal(report.negativeProfitItems.length, 1);
  assert.equal(report.negativeProfitItems[0].productId, 'p_loss');
  assert.match(report.writtenSummary, /negative gross profit/i);
});
