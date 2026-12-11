import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBalanceSheetReport,
  buildCashBookReport,
  buildInventoryStockReport,
  buildManufacturingReport,
  buildPartyLedgerReport,
  buildPurchaseReport,
  encodeProductAttributesInAlias,
  extractProductAttributes,
} from '../src/services/reportEngine';
import {
  createBalanceSheetPdf,
  createCashBookPdf,
  createInventoryReportPdf,
  createInvoicePdf,
  createManufacturingReportPdf,
  createPartyLedgerPdf,
  createProfitLossPdf,
  createPurchaseReportPdf,
} from '../src/services/pdfService';
import { computeProfitAndLoss } from '../src/services/accountingEngine';
import {
  HUB_ID,
  type Expense,
  type Invoice,
  type LedgerEntry,
  type Party,
  type Product,
  type ProductCost,
} from '../src/types';

const sampleParties: Party[] = [
  {
    partyId: 'pty_cust_1',
    hubId: HUB_ID,
    name: 'Ali Hardware Store',
    urduName: 'علی ہارڈویئر',
    type: 'customer',
    phone: '0300-1112233',
    city: 'Lahore',
    openingBalance: 10000,
    currentBalance: 13000,
    creditLimit: 100000,
    createdBy: 'owner_1',
  },
  {
    partyId: 'pty_vend_1',
    hubId: HUB_ID,
    name: 'Chenab Brass Foundry',
    urduName: 'چناب براس',
    type: 'vendor',
    phone: '0333-4445566',
    city: 'Gujranwala',
    openingBalance: -20000,
    currentBalance: -35000,
    creditLimit: 300000,
    createdBy: 'owner_1',
  },
];

const sampleProducts: Product[] = [
  {
    productId: 'prd_1',
    hubId: HUB_ID,
    sku: 'YH-BH-08',
    name: '8" Solid Brass Door Handle',
    urduAlias: 'brass handle',
    category: 'Door Locks & Handles',
    unit: 'pcs',
    primaryVendorId: 'pty_vend_1',
    salePrice: 1000,
    stockQty: 50,
    reorderLevel: 15,
    createdBy: 'owner_1',
  },
  {
    productId: 'prd_2',
    hubId: HUB_ID,
    sku: 'YH-KA-18',
    name: 'SS Kitchen Dish Basket',
    urduAlias: encodeProductAttributesInAlias('kitchen basket', '18x24"', 'Stainless Steel'),
    category: 'Kitchen Accessories',
    unit: 'pcs',
    primaryVendorId: '',
    salePrice: 3500,
    stockQty: 4,
    reorderLevel: 6,
    createdBy: 'owner_1',
  },
];

const sampleCosts: Record<string, ProductCost> = {
  prd_1: {
    productId: 'prd_1',
    hubId: HUB_ID,
    purchasePrice: 600,
    lastPurchaseDate: '2026-11-10',
    updatedBy: 'owner_1',
  },
  prd_2: {
    productId: 'prd_2',
    hubId: HUB_ID,
    purchasePrice: 2400,
    lastPurchaseDate: '2026-11-10',
    updatedBy: 'owner_1',
  },
};

const sampleInvoices: Invoice[] = [
  {
    invoiceId: 'inv_sale_1',
    hubId: HUB_ID,
    invoiceNo: 'INV-2026-1001',
    offlineTag: '',
    type: 'SALE',
    partyId: 'pty_cust_1',
    partyName: 'Ali Hardware Store',
    date: '2026-11-15',
    items: [
      {
        productId: 'prd_1',
        sku: 'YH-BH-08',
        name: '8" Solid Brass Door Handle',
        qty: 10,
        unit: 'pcs',
        unitPrice: 1000,
        costAtSale: 600,
        lineTotal: 10000,
      },
    ],
    subtotal: 10000,
    discount: 0,
    netTotal: 10000,
    amountPaid: 7000,
    paymentMethod: 'Cash',
    notes: 'Counter sale',
    status: 'active',
    createdBy: 'owner_1',
    createdByName: 'Yahya Owner',
  },
  {
    invoiceId: 'inv_pur_1',
    hubId: HUB_ID,
    invoiceNo: 'PUR-2026-1002',
    offlineTag: '',
    type: 'PURCHASE',
    partyId: 'pty_vend_1',
    partyName: 'Chenab Brass Foundry',
    date: '2026-11-16',
    items: [
      {
        productId: 'prd_1',
        sku: 'YH-BH-08',
        name: '8" Solid Brass Door Handle',
        qty: 25,
        unit: 'pcs',
        unitPrice: 600,
        costAtSale: 600,
        lineTotal: 15000,
      },
    ],
    subtotal: 15000,
    discount: 0,
    netTotal: 15000,
    amountPaid: 0,
    paymentMethod: 'Credit',
    notes: 'Brass casting delivery',
    status: 'active',
    createdBy: 'owner_1',
    createdByName: 'Yahya Owner',
  },
];

const sampleLedger: LedgerEntry[] = [
  {
    entryId: 'ldg_open_c1',
    hubId: HUB_ID,
    partyId: 'pty_cust_1',
    partyName: 'Ali Hardware Store',
    invoiceId: '',
    invoiceNo: '',
    entryType: 'OPENING',
    date: '2026-10-01',
    debit: 10000,
    credit: 0,
    paymentMethod: 'Adjustment',
    notes: 'Opening balance',
    createdBy: 'owner_1',
  },
  {
    entryId: 'ldg_sale_1',
    hubId: HUB_ID,
    partyId: 'pty_cust_1',
    partyName: 'Ali Hardware Store',
    invoiceId: 'inv_sale_1',
    invoiceNo: 'INV-2026-1001',
    entryType: 'INVOICE_SALE',
    date: '2026-11-15',
    debit: 10000,
    credit: 0,
    paymentMethod: 'Cash',
    notes: 'Sales Invoice INV-2026-1001',
    createdBy: 'owner_1',
  },
  {
    entryId: 'ldg_pay_c1',
    hubId: HUB_ID,
    partyId: 'pty_cust_1',
    partyName: 'Ali Hardware Store',
    invoiceId: 'inv_sale_1',
    invoiceNo: 'INV-2026-1001',
    entryType: 'PAYMENT_RECEIVED',
    date: '2026-11-15',
    debit: 0,
    credit: 7000,
    paymentMethod: 'Cash',
    notes: 'Payment received on INV-2026-1001',
    createdBy: 'owner_1',
  },
  {
    entryId: 'ldg_open_v1',
    hubId: HUB_ID,
    partyId: 'pty_vend_1',
    partyName: 'Chenab Brass Foundry',
    invoiceId: '',
    invoiceNo: '',
    entryType: 'OPENING',
    date: '2026-10-01',
    debit: 0,
    credit: 20000,
    paymentMethod: 'Adjustment',
    notes: 'Opening vendor payable',
    createdBy: 'owner_1',
  },
  {
    entryId: 'ldg_pur_1',
    hubId: HUB_ID,
    partyId: 'pty_vend_1',
    partyName: 'Chenab Brass Foundry',
    invoiceId: 'inv_pur_1',
    invoiceNo: 'PUR-2026-1002',
    entryType: 'INVOICE_PURCHASE',
    date: '2026-11-16',
    debit: 0,
    credit: 15000,
    paymentMethod: 'Credit',
    notes: 'Purchase Bill PUR-2026-1002',
    createdBy: 'owner_1',
  },
];

const sampleExpenses: Expense[] = [
  {
    expenseId: 'exp_1',
    hubId: HUB_ID,
    category: 'Factory Labour',
    amount: 2000,
    date: '2026-11-18',
    paymentMethod: 'Cash',
    notes: 'Polishing wages',
    createdBy: 'owner_1',
  },
];

test('1. Size & color extraction and alias encoding respect Firestore 120-char bound', () => {
  const autoAttrs = extractProductAttributes(sampleProducts[0]);
  assert.equal(autoAttrs.size, '8"');
  assert.equal(autoAttrs.color, 'Solid Brass');

  const taggedAttrs = extractProductAttributes(sampleProducts[1]);
  assert.equal(taggedAttrs.size, '18x24"');
  assert.equal(taggedAttrs.color, 'Stainless Steel');
  assert.equal(taggedAttrs.cleanAlias, 'kitchen basket');

  const longAlias = encodeProductAttributesInAlias('a'.repeat(115), '10"', 'Matte Black');
  assert.ok(longAlias.length <= 120);
});

test('2. Inventory stock report computes Owner cost valuation and Representative retail valuation', () => {
  const ownerInv = buildInventoryStockReport({
    products: sampleProducts,
    productCosts: sampleCosts,
    parties: sampleParties,
    isOwner: true,
  });
  assert.equal(ownerInv.totalSkus, 2);
  assert.equal(ownerInv.totalUnits, 54);
  assert.equal(ownerInv.lowStockCount, 1);
  // 50 * 600 + 4 * 2400 = 30000 + 9600 = 39600
  assert.equal(ownerInv.totalCostValue, 39600);

  const repInv = buildInventoryStockReport({
    products: sampleProducts,
    productCosts: sampleCosts,
    parties: sampleParties,
    isOwner: false,
    lowStockOnly: true,
  });
  assert.equal(repInv.totalSkus, 1);
  assert.equal(repInv.totalCostValue, null);
  assert.equal(repInv.totalRetailValue, 14000); // 4 * 3500
});

test('3. Vendor and customer ledger statements compute opening, period activity, and outstanding balance', () => {
  const custReport = buildPartyLedgerReport({
    parties: sampleParties,
    ledgerEntries: sampleLedger,
    invoices: sampleInvoices,
    partyKind: 'customer',
    selectedPartyId: 'pty_cust_1',
    fromDate: '2026-11-01',
    toDate: '2026-11-30',
  });
  assert.equal(custReport.mode, 'SINGLE');
  assert.equal(custReport.openingBalanceBeforePeriod, 10000);
  assert.equal(custReport.totals.totalInvoiced, 10000);
  assert.equal(custReport.totals.totalPayments, 7000);
  assert.equal(custReport.totals.closingBalance, 13000);
  assert.equal(custReport.totals.outstandingBalance, 13000);

  const vendReport = buildPartyLedgerReport({
    parties: sampleParties,
    ledgerEntries: sampleLedger,
    invoices: sampleInvoices,
    partyKind: 'vendor',
    selectedPartyId: 'pty_vend_1',
    fromDate: '2026-11-01',
    toDate: '2026-11-30',
  });
  assert.equal(vendReport.openingBalanceBeforePeriod, -20000);
  assert.equal(vendReport.totals.totalInvoiced, 15000);
  assert.equal(vendReport.totals.closingBalance, -35000);
  assert.equal(vendReport.totals.outstandingBalance, 35000);
});

test('4. Purchase and manufacturing reports filter cleanly and track workshop output', () => {
  const purReport = buildPurchaseReport({
    invoices: sampleInvoices,
    fromDate: '2026-11-01',
    toDate: '2026-11-30',
    vendorId: 'pty_vend_1',
    productId: 'prd_1',
  });
  assert.equal(purReport.billCount, 1);
  assert.equal(purReport.totalUnits, 25);
  assert.equal(purReport.netTotal, 15000);
  assert.equal(purReport.balancePayable, 15000);

  const mfgReport = buildManufacturingReport({
    products: sampleProducts,
    productCosts: sampleCosts,
    invoices: sampleInvoices,
    expenses: sampleExpenses,
    parties: sampleParties,
    batches: [
      {
        batchId: 'bat_1',
        date: '2026-11-18',
        productId: 'prd_2',
        sku: 'YH-KA-18',
        productName: 'SS Kitchen Dish Basket',
        qtyProduced: 6,
        unit: 'pcs',
        operatorOrShift: 'Welding Unit',
        rawMaterialNotes: 'SS 304 wire',
        createdAtMs: 1,
      },
    ],
    isOwner: true,
    fromDate: '2026-11-01',
    toDate: '2026-11-30',
    inHouseOnly: true,
  });
  assert.equal(mfgReport.totals.skuCount, 1);
  assert.equal(mfgReport.totals.inHouseSkuCount, 1);
  assert.equal(mfgReport.totals.totalBatchProduced, 6);
  assert.equal(mfgReport.totals.totalWorkshopExpense, 2000);
});

test('5. Cash book avoids double-counting and balance sheet equation Assets = Liabilities + Equity holds', () => {
  const cashBook = buildCashBookReport({
    invoices: sampleInvoices,
    ledgerEntries: sampleLedger,
    expenses: sampleExpenses,
    fromDate: '2026-11-01',
    toDate: '2026-11-30',
  });
  // Receipt +7000, Factory Labour -2000 => Closing Cash 5000
  assert.equal(cashBook.totalInflow, 7000);
  assert.equal(cashBook.totalOutflow, 2000);
  assert.equal(cashBook.closingCash, 5000);
  assert.equal(cashBook.closingTotal, 5000);

  const bs = buildBalanceSheetReport({
    parties: sampleParties,
    products: sampleProducts,
    productCosts: sampleCosts,
    invoices: sampleInvoices,
    ledgerEntries: sampleLedger,
    expenses: sampleExpenses,
    asOfDate: '2026-11-30',
  });
  // Assets: Cash 5000 + AR 13000 + Stock 39600 = 57600
  assert.equal(bs.assets.totalAssets, 57600);
  assert.equal(bs.liabilities.accountsPayable, 35000);
  assert.equal(bs.equity.netProfitToDate, 2000); // 10000 - 6000 COGS - 2000 Exp = 2000
  assert.equal(bs.assets.totalAssets, bs.totalLiabilitiesAndEquity);
});

test('6. PDF generation produces valid PDF buffers for invoices (A4 & 80mm thermal) and all 7 report suites', () => {
  const partyMap = new Map(sampleParties.map((p) => [p.partyId, p]));
  const prodMap = new Map(sampleProducts.map((p) => [p.productId, p]));

  const invA4 = createInvoicePdf(sampleInvoices[0], 'a4', partyMap.get('pty_cust_1'), prodMap);
  const invThermal = createInvoicePdf(sampleInvoices[0], 'thermal', partyMap.get('pty_cust_1'), prodMap);
  const stockPdf = createInventoryReportPdf(
    buildInventoryStockReport({
      products: sampleProducts,
      productCosts: sampleCosts,
      parties: sampleParties,
      isOwner: true,
    }),
    true,
    'All Products'
  );
  const vendPdf = createPartyLedgerPdf(
    buildPartyLedgerReport({
      parties: sampleParties,
      ledgerEntries: sampleLedger,
      invoices: sampleInvoices,
      partyKind: 'vendor',
      fromDate: '2026-11-01',
      toDate: '2026-11-30',
    }),
    'All Vendors'
  );
  const purPdf = createPurchaseReportPdf(
    buildPurchaseReport({
      invoices: sampleInvoices,
      fromDate: '2026-11-01',
      toDate: '2026-11-30',
    }),
    'Nov 2026'
  );
  const mfgPdf = createManufacturingReportPdf(
    buildManufacturingReport({
      products: sampleProducts,
      productCosts: sampleCosts,
      invoices: sampleInvoices,
      expenses: sampleExpenses,
      parties: sampleParties,
      batches: [],
      isOwner: true,
      fromDate: '2026-11-01',
      toDate: '2026-11-30',
    }),
    true,
    'Nov 2026'
  );
  const pnlPdf = createProfitLossPdf(
    computeProfitAndLoss(sampleInvoices, sampleExpenses, sampleCosts, '2026-11-01', '2026-11-30'),
    '2026-11-01',
    '2026-11-30'
  );
  const cashPdf = createCashBookPdf(
    buildCashBookReport({
      invoices: sampleInvoices,
      ledgerEntries: sampleLedger,
      expenses: sampleExpenses,
      fromDate: '2026-11-01',
      toDate: '2026-11-30',
    }),
    'Nov 2026'
  );
  const bsPdf = createBalanceSheetPdf(
    buildBalanceSheetReport({
      parties: sampleParties,
      products: sampleProducts,
      productCosts: sampleCosts,
      invoices: sampleInvoices,
      ledgerEntries: sampleLedger,
      expenses: sampleExpenses,
      asOfDate: '2026-11-30',
    })
  );

  for (const doc of [invA4, invThermal, stockPdf, vendPdf, purPdf, mfgPdf, pnlPdf, cashPdf, bsPdf]) {
    const out = doc.output();
    assert.ok(out.startsWith('%PDF-'), 'Expected valid PDF header');
  }
});
