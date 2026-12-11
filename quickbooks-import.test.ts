import assert from 'node:assert/strict';
import test from 'node:test';
import * as XLSX from 'xlsx';
import {
  HUB_ID,
  type Invoice,
  type LedgerEntry,
  type Party,
  type Product,
} from '../src/types';
import {
  buildQuickBooksDryRunPlan,
  detectQuickBooksFileFormat,
  normalizeQuickBooksDate,
  parseQuickBooksIif,
  parseQuickBooksNumber,
  parseQuickBooksSourceFile,
} from '../src/services/quickbooksImportEngine';
import {
  assertStrictCustomerIsolation,
  buildQuickBooksCommitChunks,
  clearMemoryQuickBooksStoreForTests,
  executeQuickBooksImportPlan,
  getPreviouslyImportedFileHashes,
  listQuickBooksCheckpoints,
  type BatchCommitExecutor,
  type PreImportBackupReceipt,
} from '../src/services/quickbooksImportService';
import { buildVendorLedgerAccount } from '../src/services/vendorHistoryEngine';
import { extractProductAttributes } from '../src/services/reportEngine';
import {
  clearMemoryOutboxForTests,
  listOutboxRecords,
} from '../src/services/offlineOutbox';

const SAMPLE_BACKUP: PreImportBackupReceipt = {
  backupId: 'pre_qb_test_1',
  filename: 'yahya-hub-owner-export-2026-06-01.json',
  bytes: 4096,
  sha256: 'abc123def4567890abc123def4567890abc123def4567890abc123def4567890',
  exportedAt: '2026-06-01T10:00:00.000Z',
  totalRecords: 12,
  createdByUid: 'owner_uid',
};

function makeExistingParty(overrides: Partial<Party> = {}): Party {
  return {
    partyId: 'pty_existing_vendor',
    hubId: HUB_ID,
    name: 'Al-Noor Steel Works',
    urduName: '',
    type: 'vendor',
    phone: '0300-1112233',
    city: 'Gujranwala',
    openingBalance: -10000,
    currentBalance: -10000,
    creditLimit: 500000,
    createdBy: 'owner_uid',
    ...overrides,
  };
}

function makeExistingProduct(overrides: Partial<Product> = {}): Product {
  return {
    productId: 'prd_existing_lock',
    hubId: HUB_ID,
    sku: 'YH-DL-01',
    name: 'Heavy Mortise Lock 8 inch Brass',
    urduAlias: '',
    category: 'Door Locks',
    unit: 'pcs',
    primaryVendorId: 'pty_existing_vendor',
    salePrice: 1500,
    stockQty: 25,
    reorderLevel: 5,
    createdBy: 'owner_uid',
    ...overrides,
  };
}

test('1. Format auto-detection handles IIF/Excel/CSV/TSV/PDF and guides proprietary QBB/QBM/QBW files honestly', () => {
  assert.equal(detectQuickBooksFileFormat('vendors.iif'), 'iif');
  assert.equal(detectQuickBooksFileFormat('company.qbb'), 'qbb');
  assert.equal(detectQuickBooksFileFormat('portable.qbm'), 'qbm');
  assert.equal(detectQuickBooksFileFormat('live.qbw'), 'qbw');
  assert.equal(detectQuickBooksFileFormat('valuation.xls'), 'xls');
  assert.equal(detectQuickBooksFileFormat('ledger.xlsx'), 'xlsx');
  assert.equal(detectQuickBooksFileFormat('ledger.tsv'), 'tsv');

  const qbwParsed = parseQuickBooksSourceFile({
    sourceId: 's_qbw',
    fileName: 'yahya_2011.qbw',
    fileSizeBytes: 128,
    bytes: new Uint8Array([0x00, 0x01, 0x02, 0x03]),
  });
  assert.equal(qbwParsed.isDirectImportSupported, false);
  assert.equal(qbwParsed.detectedKind, 'unsupported_qb_binary');
  assert.match(qbwParsed.compatibilityNotice || '', /File -> Utilities -> Export/i);
});

test('2. Date & number normalizers handle US/PK/ISO dates and QuickBooks parentheses/currency amounts', () => {
  assert.equal(normalizeQuickBooksDate('04/25/2011', 'MDY'), '2011-04-25');
  assert.equal(normalizeQuickBooksDate('25/04/2011', 'DMY'), '2011-04-25');
  assert.equal(normalizeQuickBooksDate('2011-04-25', 'YMD'), '2011-04-25');
  assert.equal(normalizeQuickBooksDate('15-Apr-2011', 'auto'), '2011-04-15');

  assert.equal(parseQuickBooksNumber('(1,250.50)'), -1250.5);
  assert.equal(parseQuickBooksNumber('Rs. 14,500.00'), 14500);
  assert.equal(parseQuickBooksNumber('350.00-'), -350);
});

test('3. IIF parser imports vendors, items, bills, payments, journal adjustments & strictly excludes customers', () => {
  const iifContent = [
    '!VEND\tNAME\tREFNUM\tPHONE1\tCITY\tOPENBAL\tBALANCE\tLIMIT',
    'VEND\tPak Brass Foundry\tV-101\t0321-5550101\tGujranwala\t5000\t12000\t300000',
    '!CUST\tNAME\tPHONE1\tBALANCE',
    'CUST\tBilal Retail Customer\t0300-9998887\t4500',
    '!INVITEM\tNAME\tINVITEMTYPE\tDESC\tCOST\tPRICE\tQNTY\tREORDERPOINT\tPREFVEND',
    'INVITEM\tHandles:HND-6BR\tINVENTORY\t6" Solid Brass Handle Antique Brass\t400\t650\t30\t10\tPak Brass Foundry',
    '!TRNS\tTRNSTYPE\tDATE\tACCNT\tNAME\tDOCNUM\tAMOUNT\tMEMO',
    '!SPL\tTRNSTYPE\tDATE\tACCNT\tNAME\tINVITEM\tQNTY\tPRICE\tAMOUNT\tMEMO',
    '!ENDTRNS',
    'TRNS\tBILL\t03/10/2011\tAccounts Payable\tPak Brass Foundry\tB-901\t-12000\tMarch brass lot',
    'SPL\tBILL\t03/10/2011\tInventory Asset\t\tHandles:HND-6BR\t30\t400\t12000\t6 inch antique brass handles',
    'ENDTRNS',
    'TRNS\tBILLPMT\t03/15/2011\tMeezan Bank Checking\tPak Brass Foundry\tCHK-77\t-5000\tPartial payment',
    'SPL\tBILLPMT\t03/15/2011\tAccounts Payable\tPak Brass Foundry\t\t\t\t5000\tPayment against B-901',
    'ENDTRNS',
    'TRNS\tINVOICE\t03/18/2011\tAccounts Receivable\tBilal Retail Customer\tS-555\t4500\tCustomer Sale Must Exclude',
    'SPL\tINVOICE\t03/18/2011\tSales Income\t\tHandles:HND-6BR\t-5\t900\t-4500\tCustomer item',
    'ENDTRNS',
    'TRNS\tGENERAL JOURNAL\t03/20/2011\tAccounts Payable\tPak Brass Foundry\tGJ-09\t1000\tDamaged goods debit memo',
    'SPL\tGENERAL JOURNAL\t03/20/2011\tInventory Asset\t\t\t\t\t-1000\tReturn credit',
    'ENDTRNS',
  ].join('\n');

  const parsed = parseQuickBooksIif(iifContent, 'MDY');
  assert.equal(parsed.vendors.length, 1);
  assert.equal(parsed.vendors[0].name, 'Pak Brass Foundry');
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.items[0].size, '6"');
  assert.equal(parsed.items[0].color, 'Antique Brass');
  assert.equal(parsed.excludedCustomerCount, 2); // 1 !CUST + 1 INVOICE
  assert.equal(parsed.vendorTransactions.length, 3); // BILL + BILLPMT + GJ
  assert.equal(parsed.vendorTransactions[0].kind, 'PURCHASE_BILL');
  assert.equal(parsed.vendorTransactions[1].kind, 'PAYMENT_MADE');
  assert.equal(parsed.vendorTransactions[1].paymentMethod, 'Bank/JazzCash');
  assert.equal(parsed.vendorTransactions[2].kind, 'JOURNAL_DEBIT');
});

test('4. Excel (.xlsx / .xls) workbook parsing strips headers/subtotals, preserves hierarchical vendor names, and excludes customers', () => {
  const wb = XLSX.utils.book_new();
  const rows = [
    ['Yahya Hardware — QuickBooks 2011 Vendor Balance Detail'],
    ['All Transactions'],
    ['Vendor', 'Date', 'Type', 'Num', 'Memo', 'Debit', 'Credit', 'Balance'],
    ['Al-Noor Steel Works'],
    ['', '01/05/2011', 'Bill', 'BL-10', 'Opening steel stock', '', '15000', '15000'],
    ['', '01/12/2011', 'Bill Pmt -Check', 'CHQ-11', 'Partial cash paid', '5000', '', '10000'],
    ['Total Al-Noor Steel Works', '', '', '', '', '5000', '15000', '10000'],
    ['Walkin Customer Row', '01/14/2011', 'Invoice', 'INV-99', 'Must ignore customer', '2000', '', '2000'],
  ];
  const ws = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, 'Vendor Balance Detail');
  const xlsxBuf = new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }));

  const staged = parseQuickBooksSourceFile({
    sourceId: 'src_xlsx',
    fileName: 'vendor_ledger.xlsx',
    fileSizeBytes: xlsxBuf.byteLength,
    bytes: xlsxBuf,
  });

  assert.equal(staged.detectedFormat, 'xlsx');
  assert.equal(staged.tables.length, 1);
  assert.equal(staged.tables[0].rows.length, 2);
  assert.equal(staged.tables[0].rows[0]['Vendor'], 'Al-Noor Steel Works');
  assert.equal(staged.excludedCustomerRecords, 1);
  assert.equal(staged.tables[0].reportedSummaryTotals.vendorClosingBalances['al noor steel works'], 10000);
});

test('5. Multi-file staged dry-run handles vendor matching, inventory attributes, ledger history, reconciliation & safe stock policy', () => {
  const iifText = [
    '!VEND\tNAME\tREFNUM\tPHONE1\tCITY\tOPENBAL\tBALANCE',
    'VEND\tAl-Noor Steel Works\tQB-V1\t0300-1112233\tGujranwala\t0\t10000',
    '!INVITEM\tNAME\tINVITEMTYPE\tDESC\tCOST\tPRICE\tQNTY\tPREFVEND',
    'INVITEM\tYH-DL-01\tINVENTORY\tHeavy Mortise Lock 8 inch Brass\t950\t1500\t99\tAl-Noor Steel Works',
    'INVITEM\tYH-CB-12BK\tINVENTORY\t12 inch Matte Black Curtain Bracket\t220\t350\t50\tAl-Noor Steel Works',
  ].join('\n');

  const csvLedger = [
    'Vendor,Date,Type,Num,Memo,Debit,Credit,Balance',
    'Al-Noor Steel Works,2026-02-01,Bill,QB-1001,Steel lock order,,15000,15000',
    'Al-Noor Steel Works,2026-02-05,Bill Pmt -Cash,PAY-55,Partial cash advance,5000,,10000',
    'Al-Noor Steel Works,2026-02-08,Vendor Credit,CR-02,Damaged return,2000,,8000',
  ].join('\n');

  const stagedIif = parseQuickBooksSourceFile({
    sourceId: 'f_iif',
    fileName: 'lists.iif',
    fileSizeBytes: iifText.length,
    bytes: new TextEncoder().encode(iifText),
  });
  const stagedCsv = parseQuickBooksSourceFile({
    sourceId: 'f_csv',
    fileName: 'vendor_tx.csv',
    fileSizeBytes: csvLedger.length,
    bytes: new TextEncoder().encode(csvLedger),
  });

  const existingVendor = makeExistingParty({ currentBalance: -10000, openingBalance: -10000 });
  const existingProduct = makeExistingProduct({ stockQty: 25 });

  const plan = buildQuickBooksDryRunPlan({
    userId: 'owner_uid',
    userName: 'Yahya Owner',
    stagedFiles: [stagedIif, stagedCsv],
    existingParties: [existingVendor, makeExistingParty({ partyId: 'pty_cust', type: 'customer', name: 'Customer X' })],
    existingProducts: [existingProduct],
    existingProductCosts: {},
    existingInvoices: [],
    existingLedgerEntries: [],
    existingStockAdjustments: [],
    existingProductQtyPolicy: 'do_not_overwrite_existing',
  });

  assert.equal(plan.canCommit, true);
  // Existing vendor linked, not duplicated; existing product stock NOT overwritten automatically!
  assert.equal(plan.newVendors.length, 0);
  assert.equal(plan.vendorUpdates.length, 1);
  assert.equal(plan.productUpdates.length, 0);
  assert.equal(plan.stockAdjustments.length, 0);
  // New SKU YH-CB-12BK created with encoded Size & Color
  assert.equal(plan.newProducts.length, 1);
  assert.equal(plan.newProducts[0].sku, 'YH-CB-12BK');
  const attrs = extractProductAttributes(plan.newProducts[0]);
  assert.equal(attrs.size, '12inch');
  assert.equal(attrs.color, 'Matte Black');
  // Chronological ledger entries created for vendor (15000 purchase, 5000 payment, 2000 credit)
  assert.equal(plan.ledgerEntries.length, 3);
  assert.equal(plan.totals.totalPurchaseVolume, 15000);
  assert.equal(plan.totals.totalVendorPayments, 7000); // 5000 + 2000 credit debit
  // Existing (-10000) - 15000 + 7000 = -18000
  assert.equal(plan.vendorUpdates[0].nextBalance, -18000);

  // Verify ledger compatibility with buildVendorLedgerAccount
  const ledgerSummary = buildVendorLedgerAccount({
    vendor: { ...existingVendor, currentBalance: plan.vendorUpdates[0].nextBalance },
    ledgerEntries: plan.ledgerEntries,
    invoices: plan.purchaseInvoices,
    fromDate: '2026-01-01',
    toDate: '2026-12-31',
  });
  assert.equal(ledgerSummary.allTimeTotalPurchases, 15000);
  assert.equal(ledgerSummary.allTimeTotalPayments, 7000);
});

test('6. Duplicate detection blocks re-importing existing transactions or identical duplicate staged rows', () => {
  const csv = [
    'Vendor,Date,Type,Num,Memo,Debit,Credit',
    'New Vendor Co,2026-03-01,Bill,BL-500,First bill,,9000',
    'New Vendor Co,2026-03-01,Bill,BL-500,First bill,,9000',
  ].join('\n');
  const staged = parseQuickBooksSourceFile({
    sourceId: 's_dup',
    fileName: 'dup.csv',
    fileSizeBytes: csv.length,
    bytes: new TextEncoder().encode(csv),
  });

  const existingLedger: LedgerEntry[] = [
    {
      entryId: 'ldg_old_1',
      hubId: HUB_ID,
      partyId: 'qb_vnd_new_vendor_co_' + '0'.repeat(16), // simulated existing party via manual mapping below
      partyName: 'New Vendor Co',
      invoiceId: '',
      invoiceNo: 'QB-BL-500',
      entryType: 'INVOICE_PURCHASE',
      date: '2026-03-01',
      debit: 0,
      credit: 9000,
      paymentMethod: 'Credit',
      notes: 'Already imported',
      createdBy: 'owner_uid',
    },
  ];
  const existingParty = makeExistingParty({
    partyId: existingLedger[0].partyId,
    name: 'New Vendor Co',
    phone: '',
  });

  const plan = buildQuickBooksDryRunPlan({
    userId: 'owner_uid',
    userName: 'Owner',
    stagedFiles: [staged],
    existingParties: [existingParty],
    existingProducts: [],
    existingProductCosts: {},
    existingInvoices: [],
    existingLedgerEntries: existingLedger,
    existingStockAdjustments: [],
  });

  assert.equal(plan.ledgerEntries.length, 0);
  assert.equal(plan.duplicates.length, 2);
});

test('7. Interrupted import checkpointing & resume executes remaining batches without duplicating committed chunks', async () => {
  clearMemoryQuickBooksStoreForTests();
  clearMemoryOutboxForTests();

  const csvRows = ['Vendor,Date,Type,Num,Memo,Debit,Credit'];
  for (let i = 1; i <= 400; i++) {
    csvRows.push(`Bulk Vendor ${i % 5},2026-01-${String((i % 28) + 1).padStart(2, '0')},Bill,BL-${i},Batch row ${i},,100`);
  }
  const csvText = csvRows.join('\n');
  const staged = parseQuickBooksSourceFile({
    sourceId: 's_bulk',
    fileName: 'bulk_400.csv',
    fileSizeBytes: csvText.length,
    bytes: new TextEncoder().encode(csvText),
  });

  const plan = buildQuickBooksDryRunPlan({
    userId: 'owner_uid',
    userName: 'Owner',
    stagedFiles: [staged],
    existingParties: [],
    existingProducts: [],
    existingProductCosts: {},
    existingInvoices: [],
    existingLedgerEntries: [],
    existingStockAdjustments: [],
  });

  const chunks = buildQuickBooksCommitChunks(plan);
  assert.ok(chunks.length >= 3); // vendors + 2 ledger_entries chunks (400 / 350 = 2 ledger chunks)

  const committedChunkIds: string[] = [];
  let failOnCall = 2;
  let calls = 0;

  const flakyExecutor: BatchCommitExecutor = {
    commitChunk: async (chunk) => {
      calls++;
      if (calls === failOnCall) {
        throw new Error('Simulated network drop on batch #2');
      }
      committedChunkIds.push(chunk.chunkId);
    },
  };

  await assert.rejects(
    () =>
      executeQuickBooksImportPlan({
        role: 'owner',
        ownerUid: 'owner_uid',
        ownerEmail: 'owner@example.com',
        plan,
        backupReceipt: SAMPLE_BACKUP,
        executor: flakyExecutor,
      }),
    /Simulated network drop/
  );

  const checkpointsAfterFail = await listQuickBooksCheckpoints();
  assert.equal(checkpointsAfterFail.length, 1);
  assert.equal(checkpointsAfterFail[0].status, 'interrupted');
  assert.equal(checkpointsAfterFail[0].completedChunkIds.length, 1);

  // Resume with healthy executor — chunk #1 MUST NOT run again!
  failOnCall = -1;
  const completed = await executeQuickBooksImportPlan({
    role: 'owner',
    ownerUid: 'owner_uid',
    ownerEmail: 'owner@example.com',
    plan,
    backupReceipt: SAMPLE_BACKUP,
    resumeFromCheckpoint: checkpointsAfterFail[0],
    executor: flakyExecutor,
  });

  assert.equal(completed.status, 'completed');
  assert.equal(completed.completedChunkIds.length, chunks.length);
  assert.equal(committedChunkIds.length, chunks.length);
  assert.equal(new Set(committedChunkIds).size, chunks.length);

  // Outbox audit record marked synced and file hash stored
  const outbox = await listOutboxRecords();
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0].status, 'synced');
  const importedHashes = await getPreviouslyImportedFileHashes();
  assert.ok(importedHashes.includes(staged.contentHash));

  clearMemoryQuickBooksStoreForTests();
  clearMemoryOutboxForTests();
});

test('8. Strict safety gates enforce Owner-only commit, customer isolation, OCR PDF review, and stock reconciliation', async () => {
  // Unverified PDF blocks commit
  const pdfStaged = parseQuickBooksSourceFile({
    sourceId: 's_pdf',
    fileName: 'report.pdf',
    fileSizeBytes: 500,
    bytes: new TextEncoder().encode('%PDF-1.4 mock'),
    forcedFormat: 'pdf',
    preExtractedPdfTables: [
      {
        sheetName: 'Vendor Balances',
        headers: ['Vendor', 'Balance'],
        rows: [{ Vendor: 'PDF Vendor', Balance: '4500' }],
        detectedKind: 'vendors',
        suggestedMapping: { Vendor: 'vendor_name', Balance: 'current_balance' },
        reportedSummaryTotals: { vendorClosingBalances: {} },
        excludedCustomerRows: 0,
        excludedSamples: [],
      },
    ],
  });

  const blockedPdfPlan = buildQuickBooksDryRunPlan({
    userId: 'owner_uid',
    userName: 'Owner',
    stagedFiles: [pdfStaged],
    existingParties: [],
    existingProducts: [],
    existingProductCosts: {},
    existingInvoices: [],
    existingLedgerEntries: [],
    existingStockAdjustments: [],
  });
  assert.equal(blockedPdfPlan.canCommit, false);
  assert.match(blockedPdfPlan.blockingErrors[0] || '', /UNVERIFIED/i);

  // Marking PDF reviewed unblocks dry-run
  pdfStaged.ocrVerifiedByOwner = true;
  const verifiedPdfPlan = buildQuickBooksDryRunPlan({
    userId: 'owner_uid',
    userName: 'Owner',
    stagedFiles: [pdfStaged],
    existingParties: [],
    existingProducts: [],
    existingProductCosts: {},
    existingInvoices: [],
    existingLedgerEntries: [],
    existingStockAdjustments: [],
  });
  assert.equal(verifiedPdfPlan.canCommit, true);
  assert.equal(verifiedPdfPlan.newVendors[0].currentBalance, -4500);

  // Non-owner commit is rejected
  await assert.rejects(
    () =>
      executeQuickBooksImportPlan({
        role: 'representative',
        ownerUid: 'rep_uid',
        ownerEmail: 'rep@example.com',
        plan: verifiedPdfPlan,
        backupReceipt: SAMPLE_BACKUP,
      }),
    /strictly restricted to active Owners/i
  );

  // Customer Isolation Guard catches any tampered invoice/party
  const tamperedPlan = structuredClone(verifiedPdfPlan);
  tamperedPlan.purchaseInvoices.push({
    invoiceId: 'bad_inv',
    hubId: HUB_ID,
    invoiceNo: 'INV-1',
    offlineTag: '',
    type: 'SALE',
    partyId: 'pty_1',
    partyName: 'Cust',
    date: '2026-01-01',
    items: [],
    subtotal: 0,
    discount: 0,
    netTotal: 0,
    amountPaid: 0,
    paymentMethod: 'Cash',
    notes: '',
    status: 'active',
    createdBy: 'owner_uid',
    createdByName: 'Owner',
  } satisfies Invoice);
  assert.throws(() => assertStrictCustomerIsolation(tamperedPlan), /Customer Isolation Violation/);
});

test('9. Approved inventory stock adjustment policy reconciles existing SKU quantities & valuation cleanly', () => {
  const csvInv = [
    'SKU,Item Name,Category,Size,Color,Unit,Qty On Hand,Cost,Sales Price,Asset Value',
    'YH-DL-01,Heavy Mortise Lock 8 inch Brass,Door Locks,8 inch,Brass,pcs,40,1000,1500,40000',
    'YH-NEW-1,New Curtain Rod 6ft Chrome,Curtain Brackets,6ft,Chrome,pcs,10,500,750,5000',
    'Total,,,,,,50,,,45000',
  ].join('\n');

  const staged = parseQuickBooksSourceFile({
    sourceId: 's_inv_adj',
    fileName: 'inventory_val.csv',
    fileSizeBytes: csvInv.length,
    bytes: new TextEncoder().encode(csvInv),
  });

  const existing = makeExistingProduct({ stockQty: 25 });
  const plan = buildQuickBooksDryRunPlan({
    userId: 'owner_uid',
    userName: 'Owner',
    stagedFiles: [staged],
    existingParties: [],
    existingProducts: [existing],
    existingProductCosts: {},
    existingInvoices: [],
    existingLedgerEntries: [],
    existingStockAdjustments: [],
    existingProductQtyPolicy: 'create_stock_adjustment_to_match_qb',
  });

  assert.equal(plan.stockAdjustments.length, 1);
  assert.equal(plan.stockAdjustments[0].systemQtyBefore, 25);
  assert.equal(plan.stockAdjustments[0].physicalQty, 40);
  assert.equal(plan.stockAdjustments[0].difference, 15);
  assert.equal(plan.newProducts.length, 1);
  assert.equal(plan.inventoryReconciliation.newStockQty, 10);
  assert.equal(plan.inventoryReconciliation.existingMatchedQtyDelta, 15);
  assert.equal(plan.inventoryReconciliation.importedTotalCostValue, 5000);
  assert.equal(plan.inventoryReconciliation.qbReportedTotalQty, 50);
  assert.equal(plan.inventoryReconciliation.qbReportedTotalValuation, 45000);
});

test('10. Legacy Excel .xls (BIFF8), .tsv, .txt and Windows QBSDK .json bridge formats parse and reconcile cleanly', () => {
  // 1. Legacy Excel 97-2003 (.xls BIFF8)
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ['Vendor', 'Phone', 'City', 'Opening Balance', 'Current Balance'],
    ['Lahore Brass Co', '0321-7778899', 'Lahore', '8000', '8000'],
  ]);
  XLSX.utils.book_append_sheet(wb, ws, 'Vendors');
  const xlsBytes = new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'biff8' }));
  const stagedXls = parseQuickBooksSourceFile({
    sourceId: 's_xls_biff8',
    fileName: 'vendors_legacy.xls',
    fileSizeBytes: xlsBytes.byteLength,
    bytes: xlsBytes,
  });
  assert.equal(stagedXls.detectedFormat, 'xls');
  assert.equal(stagedXls.tables[0].rows.length, 1);

  // 2. Tab-Separated (.tsv)
  const tsvText = [
    'Vendor\tDate\tType\tNum\tMemo\tDebit\tCredit',
    'Lahore Brass Co\t2026-04-01\tBill\tBL-88\tBrass sheet lot\t\t4000',
    'Lahore Brass Co\t2026-04-05\tBill Pmt -Cash\tCP-12\tAdvance cash\t2500\t',
  ].join('\n');
  const stagedTsv = parseQuickBooksSourceFile({
    sourceId: 's_tsv',
    fileName: 'vendor_ledger.tsv',
    fileSizeBytes: tsvText.length,
    bytes: new TextEncoder().encode(tsvText),
  });
  assert.equal(stagedTsv.detectedFormat, 'tsv');
  assert.equal(stagedTsv.tables[0].rows.length, 2);

  // 3. Pipe/Tab Plain Text (.txt)
  const txtText = [
    'SKU|Item Name|Category|Qty On Hand|Cost|Sales Price',
    'YH-KN-05|5 inch SS Kitchen Pull|Kitchen Accessories|20|180|290',
  ].join('\n');
  const stagedTxt = parseQuickBooksSourceFile({
    sourceId: 's_txt',
    fileName: 'items_export.txt',
    fileSizeBytes: txtText.length,
    bytes: new TextEncoder().encode(txtText),
  });
  assert.equal(stagedTxt.detectedFormat, 'txt');
  assert.equal(stagedTxt.tables[0].rows.length, 1);

  // 4. Windows QBSDK / QODBC Bridge JSON (.json)
  const bridgePayload = JSON.stringify({
    format: 'qbsdk_v1',
    excludedCustomerCount: 3,
    vendors: [
      {
        name: 'Sialkot Foundry Bridge',
        qbId: 'QB-SDK-9',
        phone: '0300-4445566',
        city: 'Sialkot',
        addressNote: 'QODBC Export',
        openingBalanceQb: 0,
        currentBalanceQb: 3000,
        creditLimit: 100000,
      },
    ],
    items: [],
    vendorTransactions: [
      {
        fingerprint: 'qbsdk_bill_9',
        qbTxType: 'BILL',
        kind: 'PURCHASE_BILL',
        vendorName: 'Sialkot Foundry Bridge',
        date: '2026-04-10',
        refNo: 'SDK-100',
        memo: 'Foundry batch',
        amount: 3000,
        paymentMethod: 'Credit',
        account: 'Accounts Payable',
        lines: [],
      },
    ],
  });
  const stagedJson = parseQuickBooksSourceFile({
    sourceId: 's_qbsdk',
    fileName: 'qbsdk_export.json',
    fileSizeBytes: bridgePayload.length,
    bytes: new TextEncoder().encode(bridgePayload),
  });
  assert.equal(stagedJson.detectedFormat, 'qbsdk_json');
  assert.equal(stagedJson.excludedCustomerRecords, 3);

  const plan = buildQuickBooksDryRunPlan({
    userId: 'owner_uid',
    userName: 'Owner',
    stagedFiles: [stagedXls, stagedTsv, stagedTxt, stagedJson],
    existingParties: [],
    existingProducts: [],
    existingProductCosts: {},
    existingInvoices: [],
    existingLedgerEntries: [],
    existingStockAdjustments: [],
  });

  assert.equal(plan.canCommit, true);
  assert.equal(plan.newVendors.length, 2);
  assert.equal(plan.newProducts.length, 1);
  assert.equal(plan.excludedCustomerCount, 3);
  const lahoreRec = plan.vendorReconciliations.find((v) => v.partyName === 'Lahore Brass Co');
  assert.ok(lahoreRec);
  // Opening -8000 (from XLS closing minus net delta -> implied opening) or net closing = -8000 (because XLS currentBalance=8000 -> -8000, and net tx = -4000 + 2500 = -1500)
  assert.equal(lahoreRec.importedClosingBalance, -8000);
  assert.equal(lahoreRec.isBalanced, true);
});

