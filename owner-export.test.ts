import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertOwnerExportAccess,
  assembleOwnerExportBundle,
  CSV_DATASET_CATALOG,
  csvEscape,
  FIRESTORE_COLLECTION_INVENTORY,
  generateCsvForDataset,
  readAllPages,
  serializeBundleToJsonBlobParts,
  serializeTimestampToIso,
  verifyExportBundle,
  type PaginatedDocRow,
} from '../src/services/ownerExportEngine';
import {
  HUB_ID,
  type Expense,
  type Invoice,
  type LedgerEntry,
  type Party,
  type Product,
  type ProductCost,
  type UserProfile,
} from '../src/types';

test('1. Owner-only export RBAC strictly blocks Representative, legacy, and pending roles', () => {
  assert.doesNotThrow(() => assertOwnerExportAccess('owner'));
  for (const blocked of ['representative', 'manager', 'cashier', 'pending'] as const) {
    assert.throws(
      () => assertOwnerExportAccess(blocked),
      /Owner/i,
      `Expected role "${blocked}" to be blocked from Owner Export`
    );
  }
});

test('2. ownerExportService.ts is strictly read-only and never writes/deletes Firestore records', () => {
  const serviceSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/services/ownerExportService.ts'),
    'utf8'
  );
  for (const forbidden of ['setDoc', 'updateDoc', 'deleteDoc', 'writeBatch', 'addDoc']) {
    assert.equal(
      serviceSrc.includes(forbidden),
      false,
      `Forbidden Firestore write API "${forbidden}" found in ownerExportService.ts`
    );
  }
  assert.equal(FIRESTORE_COLLECTION_INVENTORY.length, 9);
});

test('3. Paginated reader handles large multi-page datasets and missing-index fallback cleanly', async () => {
  const records: PaginatedDocRow[] = Array.from({ length: 7 }, (_, idx) => ({
    id: `doc_${idx + 1}`,
    path: `invoices/doc_${idx + 1}`,
    data: { invoiceNo: `INV-${idx + 1}` },
  }));

  const pagesSeen: number[] = [];
  const res = await readAllPages<number>({
    pageSize: 2,
    readPage: async ({ pageSize, cursor }) => {
      const start = cursor === null ? 0 : cursor;
      const slice = records.slice(start, start + pageSize);
      const next = start + slice.length;
      return {
        rows: slice,
        nextCursor: next < records.length ? next : null,
        hasMore: next < records.length,
      };
    },
    onPageLoaded: ({ pageNumber }) => pagesSeen.push(pageNumber),
  });

  assert.equal(res.usedFallback, false);
  assert.equal(res.pagesFetched, 4);
  assert.deepEqual(pagesSeen, [1, 2, 3, 4]);
  assert.equal(res.rows.length, 7);

  // Index fallback test when Firestore returns failed-precondition
  const fallbackRes = await readAllPages<number>({
    pageSize: 2,
    readPage: async () => {
      throw new Error('failed-precondition: The query requires an index.');
    },
    fallbackReadAll: async () => records,
  });

  assert.equal(fallbackRes.usedFallback, true);
  assert.equal(fallbackRes.rows.length, 7);
});

test('4. Complete JSON export preserves doc IDs, Firestore timestamps, nested items, manufacturing, and checksum', async () => {
  const ts1 = { seconds: 1795700000, nanoseconds: 0 };
  const ts2 = { toDate: () => new Date('2026-11-26T10:00:00.000Z') };

  assert.equal(serializeTimestampToIso(ts2), '2026-11-26T10:00:00.000Z');
  assert.ok(serializeTimestampToIso(ts1)?.endsWith('Z'));

  const parties: PaginatedDocRow<Party>[] = [
    {
      id: 'pty_c1',
      path: 'parties/pty_c1',
      data: {
        partyId: 'pty_c1',
        hubId: HUB_ID,
        name: 'Bilal Traders',
        urduName: 'بلال ٹریڈرز',
        type: 'customer',
        phone: '0300-1234567',
        city: 'Lahore',
        openingBalance: 5000,
        currentBalance: 13500,
        creditLimit: 50000,
        createdBy: 'owner_1',
        createdAt: ts1,
        updatedAt: ts2,
      },
    },
    {
      id: 'pty_v1',
      path: 'parties/pty_v1',
      data: {
        partyId: 'pty_v1',
        hubId: HUB_ID,
        name: 'Chenab Foundry',
        urduName: '',
        type: 'vendor',
        phone: '0321-7654321',
        city: 'Gujranwala',
        openingBalance: 0,
        currentBalance: -12000,
        creditLimit: 200000,
        createdBy: 'owner_1',
        createdAt: ts1,
        updatedAt: ts2,
      },
    },
  ];

  const products: PaginatedDocRow<Product>[] = [
    {
      id: 'prd_1',
      path: 'products/prd_1',
      data: {
        productId: 'prd_1',
        hubId: HUB_ID,
        sku: 'YH-BH-08',
        name: '8" Solid Brass Handle',
        urduAlias: 'brass handle [sz:8"|cl:Solid Brass]',
        category: 'Door Locks & Handles',
        unit: 'pcs',
        primaryVendorId: 'pty_v1',
        salePrice: 1000,
        stockQty: 30,
        reorderLevel: 10,
        createdBy: 'owner_1',
        createdAt: ts1,
        updatedAt: ts2,
      },
    },
  ];

  const productCosts: PaginatedDocRow<ProductCost>[] = [
    {
      id: 'prd_1',
      path: 'product_costs/prd_1',
      data: {
        productId: 'prd_1',
        hubId: HUB_ID,
        purchasePrice: 620,
        lastPurchaseDate: '2026-11-20',
        updatedBy: 'owner_1',
        createdAt: ts1,
        updatedAt: ts2,
      },
    },
  ];

  const invoices: PaginatedDocRow<Invoice>[] = [
    {
      id: 'inv_1',
      path: 'invoices/inv_1',
      data: {
        invoiceId: 'inv_1',
        hubId: HUB_ID,
        invoiceNo: 'INV-2026-100',
        offlineTag: '',
        type: 'SALE',
        partyId: 'pty_c1',
        partyName: 'Bilal Traders',
        date: '2026-11-25',
        items: [
          {
            productId: 'prd_1',
            sku: 'YH-BH-08',
            name: '8" Solid Brass Handle',
            qty: 10,
            unit: 'pcs',
            unitPrice: 1000,
            costAtSale: 620,
            lineTotal: 10000,
          },
        ],
        subtotal: 10000,
        discount: 500,
        netTotal: 9500,
        amountPaid: 1000,
        paymentMethod: 'Cash',
        notes: 'Delivered by rickshaw, "urgent"',
        status: 'active',
        createdBy: 'owner_1',
        createdByName: 'Yahya Owner',
        createdAt: ts1,
        updatedAt: ts2,
      },
    },
  ];

  const ledgerEntries: PaginatedDocRow<LedgerEntry>[] = [
    {
      id: 'ldg_1',
      path: 'ledger_entries/ldg_1',
      data: {
        entryId: 'ldg_1',
        hubId: HUB_ID,
        partyId: 'pty_c1',
        partyName: 'Bilal Traders',
        invoiceId: 'inv_1',
        invoiceNo: 'INV-2026-100',
        entryType: 'INVOICE_SALE',
        date: '2026-11-25',
        debit: 9500,
        credit: 0,
        paymentMethod: 'Cash',
        notes: 'Sale invoice',
        createdBy: 'owner_1',
        createdAt: ts1,
      },
    },
  ];

  const expenses: PaginatedDocRow<Expense>[] = [
    {
      id: 'exp_1',
      path: 'expenses/exp_1',
      data: {
        expenseId: 'exp_1',
        hubId: HUB_ID,
        category: 'Factory Labour',
        amount: 4500,
        date: '2026-11-25',
        paymentMethod: 'Cash',
        notes: 'Buffing & polishing',
        createdBy: 'owner_1',
        createdAt: ts1,
      },
    },
  ];

  const users: PaginatedDocRow<UserProfile>[] = [
    {
      id: 'owner_1',
      path: 'users/owner_1',
      data: {
        uid: 'owner_1',
        name: 'Yahya Owner',
        email: 'yahyahardware2025@gmail.com',
        role: 'owner',
        active: true,
        createdAt: ts1,
        updatedAt: ts2,
      },
    },
  ];

  const bundle = await assembleOwnerExportBundle({
    role: 'owner',
    uid: 'owner_1',
    email: 'yahyahardware2025@gmail.com',
    sourceMode: 'paginated_firestore',
    pageSizeUsed: 250,
    warnings: [],
    raw: {
      parties,
      products,
      product_costs: productCosts,
      invoices,
      ledger_entries: ledgerEntries,
      expenses,
      users,
      production_batches: [
        {
          batchId: 'bat_101',
          date: '2026-11-26',
          productId: 'prd_1',
          sku: 'YH-BH-08',
          productName: '8" Solid Brass Handle',
          qtyProduced: 20,
          unit: 'pcs',
          operatorOrShift: 'Day Shift',
          rawMaterialNotes: 'Brass rod 12mm',
          createdAtMs: 1795700000000,
        },
      ],
      offline_outbox: [
        {
          idempotencyKey: 'key_12345678',
          kind: 'INVOICE',
          label: 'INV-2026-100',
          targetDocId: 'inv_1',
          status: 'synced',
          createdAtMs: 1795700000000,
          syncedAtMs: 1795700050000,
        },
      ],
    },
  });

  assert.equal(bundle.readOnly, true);
  assert.equal(bundle.counts.parties, 2);
  assert.equal(bundle.counts.products, 1);
  assert.equal(bundle.counts.product_costs, 1);
  assert.equal(bundle.counts.invoices, 1);
  assert.equal(bundle.counts.invoice_items, 1);
  assert.equal(bundle.counts.ledger_entries, 1);
  assert.equal(bundle.counts.expenses, 1);
  assert.equal(bundle.counts.production_batches, 1);
  assert.equal(bundle.counts.offline_outbox, 1);
  assert.equal(bundle.data.products[0]._related.purchasePrice, 620);
  assert.equal(bundle.data.products[0]._related.primaryVendorName, 'Chenab Foundry');
  assert.deepEqual(bundle.data.invoices[0]._related.linkedLedgerEntryIds, ['ldg_1']);

  // Serialize to JSON parts and verify restore readiness round-trip
  const parts = await serializeBundleToJsonBlobParts(bundle);
  const fullJson = parts.map((p) => String(p)).join('');
  const verified = await verifyExportBundle(fullJson);
  assert.equal(verified.valid, true);
  assert.equal(verified.checksumMatch, true);
  assert.equal(verified.integrityWarnings.length, 0);

  // Tamper check must fail checksum
  const tampered = fullJson.replace('Bilal Traders', 'Altered Party');
  const tamperedCheck = await verifyExportBundle(tampered);
  assert.equal(tamperedCheck.valid, false);
  assert.equal(tamperedCheck.checksumMatch, false);

  // CSV safety & generation for all 8 datasets
  assert.equal(csvEscape('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(csvEscape(-3500), '-3500');
  assert.equal(csvEscape('Hello, "World"'), '"Hello, ""World"""');

  for (const ds of CSV_DATASET_CATALOG) {
    const csvRes = await generateCsvForDataset(ds.key, bundle);
    assert.ok(csvRes.content.startsWith('\uFEFF'), `${ds.key} CSV must include UTF-8 BOM`);
    assert.ok(csvRes.rowCount >= 1, `${ds.key} CSV should contain exported rows`);
  }
});
