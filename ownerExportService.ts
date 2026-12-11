import {
  collection,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  where,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { listOutboxRecords } from './offlineOutbox';
import { listProductionBatches } from './productionStore';
import {
  assertOwnerExportAccess,
  assembleOwnerExportBundle,
  FIRESTORE_COLLECTION_INVENTORY,
  generateCsvForDataset,
  readAllPages,
  serializeBundleToJsonBlobParts,
  type CsvDatasetKey,
  type ExportProgressState,
  type OwnerExportBundle,
  type PaginatedDocRow,
} from './ownerExportEngine';
import {
  HUB_ID,
  type Expense,
  type Invoice,
  type LedgerEntry,
  type Party,
  type Product,
  type ProductCost,
  type UserProfile,
  type UserRole,
} from '../types';

export interface OfflineFallbackSnapshot {
  parties: Party[];
  products: Product[];
  productCosts: Record<string, ProductCost>;
  invoices: Invoice[];
  ledgerEntries: LedgerEntry[];
  expenses: Expense[];
  staffUsers: UserProfile[];
}

export interface RunOwnerExportOptions {
  role: UserRole;
  uid: string;
  email: string;
  pageSize?: number;
  preferCachedSnapshotOnly?: boolean;
  offlineFallback?: OfflineFallbackSnapshot;
  onProgress?: (state: ExportProgressState) => void;
}

export interface RunOwnerExportResult {
  bundle: OwnerExportBundle;
  totalPagesFetched: number;
  durationMs: number;
}

function toDocRow<T>(snap: QueryDocumentSnapshot): PaginatedDocRow<T> {
  return {
    id: snap.id,
    path: snap.ref.path,
    data: snap.data() as T,
  };
}

async function fetchFirestoreCollectionPaginated<T>(params: {
  collectionName: string;
  constraints: QueryConstraint[];
  pageSize: number;
  onPage: (info: { pageNumber: number; pageDocs: number; totalDocs: number }) => void;
}): Promise<{ rows: PaginatedDocRow<T>[]; pagesFetched: number; usedFallback: boolean }> {
  const colRef = collection(db, params.collectionName);

  const result = await readAllPages<QueryDocumentSnapshot, T>({
    pageSize: params.pageSize,
    readPage: async ({ pageSize, cursor }) => {
      const q = cursor
        ? query(
            colRef,
            ...params.constraints,
            orderBy(documentId()),
            startAfter(cursor),
            limit(pageSize)
          )
        : query(colRef, ...params.constraints, orderBy(documentId()), limit(pageSize));

      const snap = await getDocs(q);
      const rows = snap.docs.map((d) => toDocRow<T>(d));
      const lastDoc = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
      return {
        rows,
        nextCursor: lastDoc,
        hasMore: snap.docs.length === pageSize,
      };
    },
    fallbackReadAll: async () => {
      const q =
        params.constraints.length > 0
          ? query(colRef, ...params.constraints)
          : query(colRef);
      const snap = await getDocs(q);
      return snap.docs.map((d) => toDocRow<T>(d));
    },
    onPageLoaded: params.onPage,
  });

  return {
    rows: result.rows,
    pagesFetched: result.pagesFetched,
    usedFallback: result.usedFallback,
  };
}

function snapshotToRows<T>(
  items: T[],
  collectionName: string,
  idGetter: (item: T) => string
): PaginatedDocRow<T>[] {
  return items.map((item) => {
    const id = idGetter(item);
    return {
      id,
      path: `${collectionName}/${id}`,
      data: item,
    };
  });
}

function isNetworkOrOfflineError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('offline') ||
    msg.includes('unavailable') ||
    msg.includes('network') ||
    msg.includes('failed to fetch')
  );
}

/**
 * Strictly read-only Owner Data Export across all Firestore collections
 * and local IndexedDB stores (`productionBatches`, `offlineOutbox`).
 * Never writes, modifies, or deletes any database record.
 */
export async function collectOwnerBusinessExport(
  options: RunOwnerExportOptions
): Promise<RunOwnerExportResult> {
  assertOwnerExportAccess(options.role);

  const startedAt = Date.now();
  const pageSize = Math.max(25, Math.min(1000, Math.floor(options.pageSize ?? 250)));
  const warnings: string[] = [];
  let sourceMode: 'paginated_firestore' | 'offline_cache_fallback' =
    options.preferCachedSnapshotOnly ? 'offline_cache_fallback' : 'paginated_firestore';
  let totalPagesFetched = 0;
  let processedDocs = 0;

  const totalSteps = FIRESTORE_COLLECTION_INVENTORY.length + 1;
  let completedSteps = 0;

  const emitProgress = (
    phase: ExportProgressState['phase'],
    currentCollection: ExportProgressState['currentCollection'],
    currentLabel: string
  ) => {
    const percent = Math.min(
      100,
      Math.round((completedSteps / totalSteps) * 100)
    );
    options.onProgress?.({
      phase,
      currentCollection,
      currentLabel,
      completedSteps,
      totalSteps,
      processedDocs,
      pagesFetched: totalPagesFetched,
      percent,
    });
  };

  async function readHubCollection<T>(
    collectionName:
      | 'parties'
      | 'products'
      | 'product_costs'
      | 'invoices'
      | 'ledger_entries'
      | 'expenses',
    label: string,
    fallbackItems: T[],
    idGetter: (item: T) => string
  ): Promise<PaginatedDocRow<T>[]> {
    emitProgress('fetching', collectionName, `Reading ${label}...`);

    if (options.preferCachedSnapshotOnly && options.offlineFallback) {
      const rows = snapshotToRows(fallbackItems, collectionName, idGetter);
      processedDocs += rows.length;
      totalPagesFetched += 1;
      completedSteps += 1;
      emitProgress('fetching', collectionName, `Loaded ${label} (${rows.length} cached)`);
      return rows;
    }

    let prevCount = 0;
    try {
      const res = await fetchFirestoreCollectionPaginated<T>({
        collectionName,
        constraints: [where('hubId', '==', HUB_ID)],
        pageSize,
        onPage: ({ pageNumber, pageDocs }) => {
          totalPagesFetched += 1;
          processedDocs += pageDocs;
          prevCount += pageDocs;
          emitProgress(
            'fetching',
            collectionName,
            `Fetching ${label} — page ${pageNumber} (${prevCount} records)`
          );
        },
      });
      if (res.usedFallback) {
        warnings.push(
          `${collectionName}: used unpaged filtered read fallback (composite document-ID index not present).`
        );
      }
      completedSteps += 1;
      return res.rows;
    } catch (err) {
      if (options.offlineFallback && isNetworkOrOfflineError(err)) {
        sourceMode = 'offline_cache_fallback';
        const rows = snapshotToRows(fallbackItems, collectionName, idGetter);
        processedDocs += rows.length - prevCount;
        completedSteps += 1;
        warnings.push(
          `${collectionName}: exported from synced offline memory snapshot because Firestore network/cache read was unavailable.`
        );
        return rows;
      }
      handleFirestoreError(err, OperationType.LIST, collectionName);
    }
  }

  const partiesRows = await readHubCollection<Party>(
    'parties',
    'Parties (Customers & Vendors)',
    options.offlineFallback?.parties || [],
    (p) => p.partyId
  );

  const productsRows = await readHubCollection<Product>(
    'products',
    'Inventory Products',
    options.offlineFallback?.products || [],
    (p) => p.productId
  );

  const productCostsRows = await readHubCollection<ProductCost>(
    'product_costs',
    'Owner Product Costs',
    Object.values(options.offlineFallback?.productCosts || {}),
    (c) => c.productId
  );

  const invoicesRows = await readHubCollection<Invoice>(
    'invoices',
    'Invoices & Line Items',
    options.offlineFallback?.invoices || [],
    (i) => i.invoiceId
  );

  const ledgerRows = await readHubCollection<LedgerEntry>(
    'ledger_entries',
    'Khata Ledger Entries',
    options.offlineFallback?.ledgerEntries || [],
    (l) => l.entryId
  );

  const expensesRows = await readHubCollection<Expense>(
    'expenses',
    'Operating Expenses',
    options.offlineFallback?.expenses || [],
    (e) => e.expenseId
  );

  // Staff Users: Bootstrapped owner can list all /users; promoted non-bootstrapped owners fall back to self doc
  emitProgress('fetching', 'users', 'Reading Staff Profiles & RBAC Roles...');
  let usersRows: PaginatedDocRow<UserProfile>[] = [];
  if (options.preferCachedSnapshotOnly && options.offlineFallback) {
    usersRows = snapshotToRows(options.offlineFallback.staffUsers, 'users', (u) => u.uid);
    processedDocs += usersRows.length;
    totalPagesFetched += 1;
    completedSteps += 1;
  } else {
    try {
      let prevUsers = 0;
      const res = await fetchFirestoreCollectionPaginated<UserProfile>({
        collectionName: 'users',
        constraints: [],
        pageSize,
        onPage: ({ pageNumber, pageDocs }) => {
          totalPagesFetched += 1;
          processedDocs += pageDocs;
          prevUsers += pageDocs;
          emitProgress(
            'fetching',
            'users',
            `Fetching Staff Profiles — page ${pageNumber} (${prevUsers} records)`
          );
        },
      });
      usersRows = res.rows;
      completedSteps += 1;
    } catch (err) {
      const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
      if (msg.includes('permission') || msg.includes('insufficient')) {
        try {
          const selfSnap = await getDoc(doc(db, 'users', options.uid));
          if (selfSnap.exists()) {
            usersRows = [
              {
                id: selfSnap.id,
                path: selfSnap.ref.path,
                data: selfSnap.data() as UserProfile,
              },
            ];
            processedDocs += 1;
          }
          warnings.push(
            'users: Firestore rules restrict full /users listing to the bootstrapped owner account; exported your own Owner profile.'
          );
        } catch {
          warnings.push('users: could not read /users profiles due to Firestore rules.');
        }
        completedSteps += 1;
      } else if (options.offlineFallback && isNetworkOrOfflineError(err)) {
        usersRows = snapshotToRows(options.offlineFallback.staffUsers, 'users', (u) => u.uid);
        processedDocs += usersRows.length;
        completedSteps += 1;
        warnings.push('users: exported from synced offline memory snapshot.');
      } else {
        handleFirestoreError(err, OperationType.LIST, 'users');
      }
    }
  }

  // Local IndexedDB: Manufacturing Production Batches
  emitProgress(
    'fetching',
    'production_batches',
    'Reading Manufacturing Production Batches (IndexedDB)...'
  );
  const productionBatches = await listProductionBatches();
  processedDocs += productionBatches.length;
  completedSteps += 1;

  // Local IndexedDB: Offline Sync Outbox
  emitProgress('fetching', 'offline_outbox', 'Reading Offline Sync Outbox (IndexedDB)...');
  const offlineOutbox = await listOutboxRecords();
  processedDocs += offlineOutbox.length;
  completedSteps += 1;

  emitProgress('assembling', 'finalizing', 'Building relational links and SHA-256 checksum...');
  const bundle = await assembleOwnerExportBundle({
    role: options.role,
    uid: options.uid,
    email: options.email,
    sourceMode,
    pageSizeUsed: pageSize,
    warnings,
    raw: {
      parties: partiesRows,
      products: productsRows,
      product_costs: productCostsRows,
      invoices: invoicesRows,
      ledger_entries: ledgerRows,
      expenses: expensesRows,
      users: usersRows,
      production_batches: productionBatches,
      offline_outbox: offlineOutbox,
    },
  });

  completedSteps = totalSteps;
  emitProgress('completed', 'finalizing', 'Export package ready.');

  return {
    bundle,
    totalPagesFetched,
    durationMs: Date.now() - startedAt,
  };
}

export function triggerBlobDownload(
  parts: BlobPart[],
  filename: string,
  mimeType: string
): { bytes: number } {
  const blob = new Blob(parts, { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { bytes: blob.size };
}

export async function downloadOwnerJsonExport(
  bundle: OwnerExportBundle
): Promise<{ filename: string; bytes: number }> {
  const parts = await serializeBundleToJsonBlobParts(bundle);
  const datePart = bundle.exportedAt.slice(0, 10);
  const filename = `yahya-hub-owner-export-${datePart}.json`;
  const { bytes } = triggerBlobDownload(parts, filename, 'application/json;charset=utf-8;');
  return { filename, bytes };
}

export async function downloadOwnerCsvExport(
  dataset: CsvDatasetKey,
  bundle: OwnerExportBundle
): Promise<{ filename: string; bytes: number; rowCount: number }> {
  const res = await generateCsvForDataset(dataset, bundle);
  const { bytes } = triggerBlobDownload(
    [res.content],
    res.filename,
    'text/csv;charset=utf-8;'
  );
  return { filename: res.filename, bytes, rowCount: res.rowCount };
}
