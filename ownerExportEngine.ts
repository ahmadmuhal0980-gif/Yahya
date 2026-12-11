import { cleanStr, todayISO } from './accountingEngine';
import type { OutboxRecord } from './offlineOutbox';
import type { ProductionBatch } from './productionStore';
import { extractProductAttributes } from './reportEngine';
import {
  HUB_ID,
  isOwnerRole,
  type Expense,
  type Invoice,
  type InvoiceItem,
  type LedgerEntry,
  type Party,
  type Product,
  type ProductCost,
  type UserProfile,
  type UserRole,
} from '../types';

export const EXPORT_SCHEMA_VERSION = '2.0.0';

export type ExportCollectionKey =
  | 'parties'
  | 'products'
  | 'product_costs'
  | 'invoices'
  | 'ledger_entries'
  | 'expenses'
  | 'users'
  | 'production_batches'
  | 'offline_outbox';

export interface CollectionInventoryEntry {
  key: ExportCollectionKey;
  label: string;
  storage: 'Firestore Collection' | 'IndexedDB Local Store';
  path: string;
  subcollections: string[];
  ownerOnly: boolean;
  includesNested: string;
  description: string;
}

/**
 * Authoritative inventory derived directly from firestore.rules,
 * firebase-blueprint.json, accountingService.ts, productionStore.ts,
 * and offlineOutbox.ts.
 */
export const FIRESTORE_COLLECTION_INVENTORY: CollectionInventoryEntry[] = [
  {
    key: 'parties',
    label: 'Customers & Vendors (Parties)',
    storage: 'Firestore Collection',
    path: '/parties/{partyId}',
    subcollections: [],
    ownerOnly: false,
    includesNested: 'None (flat party record + opening/current balances)',
    description: 'Customer, vendor, and dual-type Khata accounts.',
  },
  {
    key: 'products',
    label: 'Inventory Products (SKUs)',
    storage: 'Firestore Collection',
    path: '/products/{productId}',
    subcollections: [],
    ownerOnly: false,
    includesNested: 'Parsed Size & Color attributes encoded in urduAlias',
    description: 'Catalog SKUs, selling prices, stock quantities, and reorder levels.',
  },
  {
    key: 'product_costs',
    label: 'Weighted-Average Product Costs',
    storage: 'Firestore Collection',
    path: '/product_costs/{productId}',
    subcollections: [],
    ownerOnly: true,
    includesNested: '1:1 linked by productId to /products/{productId}',
    description: 'Confidential average purchase cost and last purchase date.',
  },
  {
    key: 'invoices',
    label: 'Sales, Purchase & Return Invoices',
    storage: 'Firestore Collection',
    path: '/invoices/{invoiceId}',
    subcollections: [],
    ownerOnly: false,
    includesNested: 'Nested items[] array (SKU, qty, unitPrice, costAtSale, lineTotal)',
    description: 'Atomic POS sales, vendor purchase bills, and sales returns.',
  },
  {
    key: 'ledger_entries',
    label: 'Double-Entry Khata Ledger Entries',
    storage: 'Firestore Collection',
    path: '/ledger_entries/{entryId}',
    subcollections: [],
    ownerOnly: false,
    includesNested: 'Linked by partyId and invoiceId',
    description: 'Append-only debit/credit accounting journal entries.',
  },
  {
    key: 'expenses',
    label: 'Shop & Factory Operating Expenses',
    storage: 'Firestore Collection',
    path: '/expenses/{expenseId}',
    subcollections: [],
    ownerOnly: true,
    includesNested: 'None',
    description: 'Owner-only rent, electricity, bilty, factory labour, and overheads.',
  },
  {
    key: 'users',
    label: 'Staff Profiles & RBAC Roles',
    storage: 'Firestore Collection',
    path: '/users/{userId}',
    subcollections: [],
    ownerOnly: true,
    includesNested: 'None',
    description: 'Staff accounts, roles (owner/representative/pending), and active flags.',
  },
  {
    key: 'production_batches',
    label: 'Manufacturing Production Batches',
    storage: 'IndexedDB Local Store',
    path: 'indexedDB://yahya_hub_production_v1/batches',
    subcollections: [],
    ownerOnly: false,
    includesNested: 'Linked by productId & SKU to /products',
    description: 'Workshop batch logs, shift/operator, raw material notes, and produced qty.',
  },
  {
    key: 'offline_outbox',
    label: 'Offline Sync Outbox Log',
    storage: 'IndexedDB Local Store',
    path: 'indexedDB://yahya_hub_outbox_v1/operations',
    subcollections: [],
    ownerOnly: false,
    includesNested: 'Linked by targetDocId & idempotencyKey',
    description: 'Read-only idempotency queue metadata for offline operations.',
  },
];

export interface ExportedRecordMeta {
  _docId: string;
  _docPath: string;
  _createdAtIso: string | null;
  _updatedAtIso: string | null;
}

export type ExportedParty = Party &
  ExportedRecordMeta & {
    _related: {
      invoiceCount: number;
      ledgerEntryCount: number;
      totalSales: number;
      totalPurchases: number;
      totalPaymentsReceived: number;
      totalPaymentsMade: number;
    };
  };

export type ExportedProduct = Product &
  ExportedRecordMeta & {
    _related: {
      size: string;
      color: string;
      purchasePrice: number | null;
      lastPurchaseDate: string | null;
      primaryVendorName: string | null;
      costValuation: number;
      retailValuation: number;
    };
  };

export type ExportedProductCost = ProductCost & ExportedRecordMeta;

export type ExportedInvoice = Invoice &
  ExportedRecordMeta & {
    _related: {
      partyPhone: string | null;
      partyCity: string | null;
      partyType: string | null;
      linkedLedgerEntryIds: string[];
    };
  };

export type ExportedLedgerEntry = LedgerEntry & ExportedRecordMeta;

export type ExportedExpense = Expense & ExportedRecordMeta;

export type ExportedUserProfile = UserProfile & ExportedRecordMeta;

export interface ExportedProductionBatch extends ProductionBatch {
  _docId: string;
  _docPath: string;
  _createdAtIso: string;
  _related: {
    currentProductStock: number | null;
    category: string | null;
  };
}

export interface ExportedOutboxRecord extends OutboxRecord {
  _docId: string;
  _docPath: string;
  _createdAtIso: string;
  _syncedAtIso: string | null;
}

export interface ExportProgressState {
  phase: 'idle' | 'fetching' | 'assembling' | 'completed' | 'error';
  currentCollection: ExportCollectionKey | 'finalizing' | null;
  currentLabel: string;
  completedSteps: number;
  totalSteps: number;
  processedDocs: number;
  pagesFetched: number;
  percent: number;
}

export interface OwnerExportCounts {
  parties: number;
  products: number;
  product_costs: number;
  invoices: number;
  invoice_items: number;
  ledger_entries: number;
  expenses: number;
  users: number;
  production_batches: number;
  offline_outbox: number;
  totalDocuments: number;
}

export interface OwnerExportBundle {
  schemaVersion: string;
  business: 'Yahya Business Hub';
  brand: 'Yahya Hardware & Kitchen Accessories';
  hubId: string;
  exportedAt: string;
  exportedBy: {
    uid: string;
    email: string;
    role: UserRole;
  };
  sourceMode: 'paginated_firestore' | 'offline_cache_fallback';
  readOnly: true;
  pageSizeUsed: number;
  counts: OwnerExportCounts;
  collectionInventory: CollectionInventoryEntry[];
  warnings: string[];
  sha256Checksum: string;
  data: {
    parties: ExportedParty[];
    products: ExportedProduct[];
    product_costs: ExportedProductCost[];
    invoices: ExportedInvoice[];
    ledger_entries: ExportedLedgerEntry[];
    expenses: ExportedExpense[];
    users: ExportedUserProfile[];
    production_batches: ExportedProductionBatch[];
    offline_outbox: ExportedOutboxRecord[];
  };
}

export interface BundleVerificationResult {
  valid: boolean;
  schemaVersion: string | null;
  exportedAt: string | null;
  checksumMatch: boolean;
  expectedChecksum: string | null;
  computedChecksum: string;
  counts: OwnerExportCounts | null;
  missingCollections: string[];
  integrityWarnings: string[];
  errors: string[];
}

export function assertOwnerExportAccess(role: UserRole): void {
  if (!isOwnerRole(role)) {
    throw new Error(
      'Access denied: Full business data exports are restricted exclusively to the Owner role.'
    );
  }
}

export function serializeTimestampToIso(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) {
    return new Date(value).toISOString();
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  if (typeof value === 'object') {
    const obj = value as {
      toDate?: () => Date;
      seconds?: number;
      _seconds?: number;
      nanoseconds?: number;
      _nanoseconds?: number;
    };
    if (typeof obj.toDate === 'function') {
      try {
        const d = obj.toDate();
        return Number.isNaN(d.getTime()) ? null : d.toISOString();
      } catch {
        return null;
      }
    }
    const secs = typeof obj.seconds === 'number' ? obj.seconds : obj._seconds;
    if (typeof secs === 'number' && Number.isFinite(secs)) {
      const nanos =
        typeof obj.nanoseconds === 'number'
          ? obj.nanoseconds
          : typeof obj._nanoseconds === 'number'
            ? obj._nanoseconds
            : 0;
      return new Date(secs * 1000 + Math.floor(nanos / 1_000_000)).toISOString();
    }
  }
  return null;
}

export function serializeFirestoreValue(value: unknown): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  const iso = serializeTimestampToIso(value);
  if (iso !== null) return iso;
  if (Array.isArray(value)) {
    return value.map((item) => serializeFirestoreValue(item));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = serializeFirestoreValue(v);
    }
    return out;
  }
  return String(value);
}

export function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export interface PaginatedDocRow<T = Record<string, unknown>> {
  id: string;
  path: string;
  data: T;
}

export type CursorPageReader<TCursor, T = Record<string, unknown>> = (params: {
  pageSize: number;
  cursor: TCursor | null;
}) => Promise<{
  rows: PaginatedDocRow<T>[];
  nextCursor: TCursor | null;
  hasMore: boolean;
}>;

/**
 * Reads an entire collection in deterministic bounded pages without loading
 * unbounded query snapshots in a single call, deduplicating by document ID.
 */
export async function readAllPages<TCursor, T = Record<string, unknown>>(params: {
  pageSize: number;
  readPage: CursorPageReader<TCursor, T>;
  fallbackReadAll?: () => Promise<PaginatedDocRow<T>[]>;
  onPageLoaded?: (info: { pageNumber: number; pageDocs: number; totalDocs: number }) => void;
}): Promise<{ rows: PaginatedDocRow<T>[]; pagesFetched: number; usedFallback: boolean }> {
  const safePageSize = Math.max(1, Math.min(1000, Math.floor(params.pageSize) || 250));
  const seenIds = new Set<string>();
  const collected: PaginatedDocRow<T>[] = [];
  let cursor: TCursor | null = null;
  let pagesFetched = 0;

  try {
    // Safety guard against buggy cursors looping forever
    const maxPages = 5000;
    for (let page = 1; page <= maxPages; page++) {
      const res = await params.readPage({ pageSize: safePageSize, cursor });
      pagesFetched += 1;

      let addedThisPage = 0;
      for (const row of res.rows) {
        if (!seenIds.has(row.id)) {
          seenIds.add(row.id);
          collected.push(row);
          addedThisPage += 1;
        }
      }

      params.onPageLoaded?.({
        pageNumber: page,
        pageDocs: addedThisPage,
        totalDocs: collected.length,
      });

      if (!res.hasMore || res.rows.length < safePageSize || res.nextCursor === null) {
        break;
      }
      if (addedThisPage === 0) {
        break;
      }
      cursor = res.nextCursor;
      await yieldToMainThread();
    }
    return { rows: collected, pagesFetched, usedFallback: false };
  } catch (err) {
    const message = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
    const isIndexMissing =
      message.includes('failed-precondition') || message.includes('requires an index');
    if (isIndexMissing && params.fallbackReadAll) {
      const allRows = await params.fallbackReadAll();
      for (const row of allRows) {
        if (!seenIds.has(row.id)) {
          seenIds.add(row.id);
          collected.push(row);
        }
      }
      params.onPageLoaded?.({
        pageNumber: 1,
        pageDocs: collected.length,
        totalDocs: collected.length,
      });
      return { rows: collected, pagesFetched: 1, usedFallback: true };
    }
    throw err;
  }
}

export async function computeSha256Hex(text: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const bytes = new TextEncoder().encode(text);
    const digest = await subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback deterministic FNV-1a 64-bit hex if WebCrypto subtle is unavailable
  let h1 = 0x811c9dc5;
  let h2 = 0xcbf29ce4;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x01000193) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export async function assembleOwnerExportBundle(params: {
  role: UserRole;
  uid: string;
  email: string;
  sourceMode: 'paginated_firestore' | 'offline_cache_fallback';
  pageSizeUsed: number;
  warnings: string[];
  raw: {
    parties: PaginatedDocRow<Party>[];
    products: PaginatedDocRow<Product>[];
    product_costs: PaginatedDocRow<ProductCost>[];
    invoices: PaginatedDocRow<Invoice>[];
    ledger_entries: PaginatedDocRow<LedgerEntry>[];
    expenses: PaginatedDocRow<Expense>[];
    users: PaginatedDocRow<UserProfile>[];
    production_batches: ProductionBatch[];
    offline_outbox: OutboxRecord[];
  };
}): Promise<OwnerExportBundle> {
  assertOwnerExportAccess(params.role);

  const partiesRaw = params.raw.parties.map((r) => ({
    ...(serializeFirestoreValue(r.data) as Party),
    partyId: r.data.partyId || r.id,
    _docId: r.id,
    _docPath: r.path || `parties/${r.id}`,
    _createdAtIso: serializeTimestampToIso(r.data.createdAt),
    _updatedAtIso: serializeTimestampToIso(r.data.updatedAt),
  }));

  const partyById = new Map(partiesRaw.map((p) => [p.partyId, p]));

  const costsList: ExportedProductCost[] = params.raw.product_costs.map((r) => ({
    ...(serializeFirestoreValue(r.data) as ProductCost),
    productId: r.data.productId || r.id,
    _docId: r.id,
    _docPath: r.path || `product_costs/${r.id}`,
    _createdAtIso: serializeTimestampToIso(r.data.createdAt),
    _updatedAtIso: serializeTimestampToIso(r.data.updatedAt),
  }));
  const costByProductId = new Map(costsList.map((c) => [c.productId, c]));

  const ledgerList: ExportedLedgerEntry[] = params.raw.ledger_entries.map((r) => ({
    ...(serializeFirestoreValue(r.data) as LedgerEntry),
    entryId: r.data.entryId || r.id,
    _docId: r.id,
    _docPath: r.path || `ledger_entries/${r.id}`,
    _createdAtIso: serializeTimestampToIso(r.data.createdAt),
    _updatedAtIso: null,
  }));

  const ledgerIdsByInvoiceId = new Map<string, string[]>();
  const ledgerByPartyId = new Map<string, LedgerEntry[]>();
  for (const l of ledgerList) {
    if (l.invoiceId) {
      const arr = ledgerIdsByInvoiceId.get(l.invoiceId) || [];
      arr.push(l.entryId);
      ledgerIdsByInvoiceId.set(l.invoiceId, arr);
    }
    const pArr = ledgerByPartyId.get(l.partyId) || [];
    pArr.push(l);
    ledgerByPartyId.set(l.partyId, pArr);
  }

  const invoicesList: ExportedInvoice[] = params.raw.invoices.map((r) => {
    const cleanInv = serializeFirestoreValue(r.data) as Invoice;
    const invId = cleanInv.invoiceId || r.id;
    const party = partyById.get(cleanInv.partyId);
    return {
      ...cleanInv,
      invoiceId: invId,
      items: Array.isArray(cleanInv.items) ? cleanInv.items : [],
      _docId: r.id,
      _docPath: r.path || `invoices/${r.id}`,
      _createdAtIso: serializeTimestampToIso(r.data.createdAt),
      _updatedAtIso: serializeTimestampToIso(r.data.updatedAt),
      _related: {
        partyPhone: party?.phone || null,
        partyCity: party?.city || null,
        partyType: party?.type || null,
        linkedLedgerEntryIds: ledgerIdsByInvoiceId.get(invId) || [],
      },
    };
  });

  const invoiceCountByPartyId = new Map<string, number>();
  for (const inv of invoicesList) {
    invoiceCountByPartyId.set(
      inv.partyId,
      (invoiceCountByPartyId.get(inv.partyId) || 0) + 1
    );
  }

  const partiesList: ExportedParty[] = partiesRaw.map((p) => {
    const pEntries = ledgerByPartyId.get(p.partyId) || [];
    let totalSales = 0;
    let totalPurchases = 0;
    let totalPaymentsReceived = 0;
    let totalPaymentsMade = 0;
    for (const entry of pEntries) {
      if (entry.entryType === 'INVOICE_SALE') totalSales += Number(entry.debit) || 0;
      else if (entry.entryType === 'INVOICE_PURCHASE') totalPurchases += Number(entry.credit) || 0;
      else if (entry.entryType === 'PAYMENT_RECEIVED') {
        totalPaymentsReceived += Number(entry.credit) || 0;
      } else if (entry.entryType === 'PAYMENT_MADE') {
        totalPaymentsMade += Number(entry.debit) || 0;
      }
    }
    return {
      ...p,
      _related: {
        invoiceCount: invoiceCountByPartyId.get(p.partyId) || 0,
        ledgerEntryCount: pEntries.length,
        totalSales: Math.round(totalSales * 100) / 100,
        totalPurchases: Math.round(totalPurchases * 100) / 100,
        totalPaymentsReceived: Math.round(totalPaymentsReceived * 100) / 100,
        totalPaymentsMade: Math.round(totalPaymentsMade * 100) / 100,
      },
    };
  });

  const productsList: ExportedProduct[] = params.raw.products.map((r) => {
    const cleanProd = serializeFirestoreValue(r.data) as Product;
    const prodId = cleanProd.productId || r.id;
    const cost = costByProductId.get(prodId);
    const attrs = extractProductAttributes(cleanProd);
    const vendor = cleanProd.primaryVendorId
      ? partyById.get(cleanProd.primaryVendorId)
      : undefined;
    const unitCost = cost ? Number(cost.purchasePrice) || 0 : 0;
    const stock = Number(cleanProd.stockQty) || 0;
    const sale = Number(cleanProd.salePrice) || 0;
    return {
      ...cleanProd,
      productId: prodId,
      _docId: r.id,
      _docPath: r.path || `products/${r.id}`,
      _createdAtIso: serializeTimestampToIso(r.data.createdAt),
      _updatedAtIso: serializeTimestampToIso(r.data.updatedAt),
      _related: {
        size: attrs.size,
        color: attrs.color,
        purchasePrice: cost ? unitCost : null,
        lastPurchaseDate: cost?.lastPurchaseDate || null,
        primaryVendorName: vendor?.name || null,
        costValuation: Math.round(stock * unitCost * 100) / 100,
        retailValuation: Math.round(stock * sale * 100) / 100,
      },
    };
  });
  const productById = new Map(productsList.map((p) => [p.productId, p]));

  const expensesList: ExportedExpense[] = params.raw.expenses.map((r) => ({
    ...(serializeFirestoreValue(r.data) as Expense),
    expenseId: r.data.expenseId || r.id,
    _docId: r.id,
    _docPath: r.path || `expenses/${r.id}`,
    _createdAtIso: serializeTimestampToIso(r.data.createdAt),
    _updatedAtIso: null,
  }));

  const usersList: ExportedUserProfile[] = params.raw.users.map((r) => ({
    ...(serializeFirestoreValue(r.data) as UserProfile),
    uid: r.data.uid || r.id,
    _docId: r.id,
    _docPath: r.path || `users/${r.id}`,
    _createdAtIso: serializeTimestampToIso(r.data.createdAt),
    _updatedAtIso: serializeTimestampToIso(r.data.updatedAt),
  }));

  const batchesList: ExportedProductionBatch[] = params.raw.production_batches.map((b) => {
    const prod = productById.get(b.productId);
    return {
      ...b,
      _docId: b.batchId,
      _docPath: `indexedDB://yahya_hub_production_v1/batches/${b.batchId}`,
      _createdAtIso: new Date(b.createdAtMs || Date.now()).toISOString(),
      _related: {
        currentProductStock: prod ? prod.stockQty : null,
        category: prod ? prod.category : null,
      },
    };
  });

  const outboxList: ExportedOutboxRecord[] = params.raw.offline_outbox.map((o) => ({
    ...o,
    _docId: o.idempotencyKey,
    _docPath: `indexedDB://yahya_hub_outbox_v1/operations/${o.idempotencyKey}`,
    _createdAtIso: new Date(o.createdAtMs || Date.now()).toISOString(),
    _syncedAtIso: o.syncedAtMs ? new Date(o.syncedAtMs).toISOString() : null,
  }));

  const invoiceItemCount = invoicesList.reduce(
    (sum, inv) => sum + (Array.isArray(inv.items) ? inv.items.length : 0),
    0
  );

  const counts: OwnerExportCounts = {
    parties: partiesList.length,
    products: productsList.length,
    product_costs: costsList.length,
    invoices: invoicesList.length,
    invoice_items: invoiceItemCount,
    ledger_entries: ledgerList.length,
    expenses: expensesList.length,
    users: usersList.length,
    production_batches: batchesList.length,
    offline_outbox: outboxList.length,
    totalDocuments:
      partiesList.length +
      productsList.length +
      costsList.length +
      invoicesList.length +
      ledgerList.length +
      expensesList.length +
      usersList.length +
      batchesList.length +
      outboxList.length,
  };

  const data = {
    parties: partiesList,
    products: productsList,
    product_costs: costsList,
    invoices: invoicesList,
    ledger_entries: ledgerList,
    expenses: expensesList,
    users: usersList,
    production_batches: batchesList,
    offline_outbox: outboxList,
  };

  const dataCanonical = JSON.stringify(data);
  const sha256Checksum = await computeSha256Hex(dataCanonical);

  return {
    schemaVersion: EXPORT_SCHEMA_VERSION,
    business: 'Yahya Business Hub',
    brand: 'Yahya Hardware & Kitchen Accessories',
    hubId: HUB_ID,
    exportedAt: new Date().toISOString(),
    exportedBy: {
      uid: params.uid,
      email: cleanStr(params.email || 'owner@yahyahub.local', 120),
      role: params.role,
    },
    sourceMode: params.sourceMode,
    readOnly: true,
    pageSizeUsed: params.pageSizeUsed,
    counts,
    collectionInventory: FIRESTORE_COLLECTION_INVENTORY,
    warnings: params.warnings,
    sha256Checksum,
    data,
  };
}

/**
 * Verifies a previously exported JSON backup for restore readiness,
 * schema completeness, SHA-256 tamper integrity, and relational references.
 */
export async function verifyExportBundle(rawJson: string): Promise<BundleVerificationResult> {
  const errors: string[] = [];
  const integrityWarnings: string[] = [];
  const missingCollections: string[] = [];

  let parsed: Partial<OwnerExportBundle>;
  try {
    parsed = JSON.parse(rawJson) as Partial<OwnerExportBundle>;
  } catch (err) {
    return {
      valid: false,
      schemaVersion: null,
      exportedAt: null,
      checksumMatch: false,
      expectedChecksum: null,
      computedChecksum: '',
      counts: null,
      missingCollections: [],
      integrityWarnings: [],
      errors: [err instanceof Error ? err.message : 'Invalid JSON file.'],
    };
  }

  if (!parsed.data || typeof parsed.data !== 'object') {
    errors.push('Missing top-level "data" object.');
    return {
      valid: false,
      schemaVersion: parsed.schemaVersion ?? null,
      exportedAt: parsed.exportedAt ?? null,
      checksumMatch: false,
      expectedChecksum: parsed.sha256Checksum ?? null,
      computedChecksum: '',
      counts: parsed.counts ?? null,
      missingCollections: [],
      integrityWarnings: [],
      errors,
    };
  }

  const requiredArrays: Array<keyof OwnerExportBundle['data']> = [
    'parties',
    'products',
    'product_costs',
    'invoices',
    'ledger_entries',
    'expenses',
    'users',
    'production_batches',
  ];

  for (const key of requiredArrays) {
    if (!Array.isArray(parsed.data[key])) {
      missingCollections.push(key);
    }
  }
  if (missingCollections.length > 0) {
    errors.push(`Missing collection arrays: ${missingCollections.join(', ')}`);
  }

  const computedChecksum = await computeSha256Hex(JSON.stringify(parsed.data));
  const expectedChecksum = typeof parsed.sha256Checksum === 'string' ? parsed.sha256Checksum : null;
  const checksumMatch = Boolean(expectedChecksum && computedChecksum === expectedChecksum);
  if (expectedChecksum && !checksumMatch) {
    errors.push('SHA-256 checksum mismatch: export file was altered or corrupted after generation.');
  }

  if (errors.length === 0) {
    const partyIds = new Set((parsed.data.parties || []).map((p) => p.partyId || p._docId));
    const productIds = new Set((parsed.data.products || []).map((p) => p.productId || p._docId));

    for (const c of parsed.data.product_costs || []) {
      if (!productIds.has(c.productId)) {
        integrityWarnings.push(`Orphan product_cost for missing productId "${c.productId}".`);
      }
    }
    for (const inv of parsed.data.invoices || []) {
      if (!partyIds.has(inv.partyId)) {
        integrityWarnings.push(
          `Invoice ${inv.invoiceNo || inv.invoiceId} references missing partyId "${inv.partyId}".`
        );
      }
      if (!Array.isArray(inv.items) || inv.items.length === 0) {
        integrityWarnings.push(`Invoice ${inv.invoiceNo || inv.invoiceId} has no nested line items.`);
      }
    }
    for (const le of parsed.data.ledger_entries || []) {
      if (!partyIds.has(le.partyId)) {
        integrityWarnings.push(
          `Ledger entry ${le.entryId} references missing partyId "${le.partyId}".`
        );
      }
    }
  }

  const computedCounts: OwnerExportCounts | null =
    missingCollections.length === 0
      ? {
          parties: parsed.data.parties!.length,
          products: parsed.data.products!.length,
          product_costs: parsed.data.product_costs!.length,
          invoices: parsed.data.invoices!.length,
          invoice_items: parsed.data.invoices!.reduce(
            (s, i) => s + (Array.isArray(i.items) ? i.items.length : 0),
            0
          ),
          ledger_entries: parsed.data.ledger_entries!.length,
          expenses: parsed.data.expenses!.length,
          users: parsed.data.users!.length,
          production_batches: parsed.data.production_batches!.length,
          offline_outbox: Array.isArray(parsed.data.offline_outbox)
            ? parsed.data.offline_outbox.length
            : 0,
          totalDocuments:
            parsed.data.parties!.length +
            parsed.data.products!.length +
            parsed.data.product_costs!.length +
            parsed.data.invoices!.length +
            parsed.data.ledger_entries!.length +
            parsed.data.expenses!.length +
            parsed.data.users!.length +
            parsed.data.production_batches!.length +
            (Array.isArray(parsed.data.offline_outbox) ? parsed.data.offline_outbox.length : 0),
        }
      : null;

  return {
    valid: errors.length === 0,
    schemaVersion: parsed.schemaVersion ?? null,
    exportedAt: parsed.exportedAt ?? null,
    checksumMatch,
    expectedChecksum,
    computedChecksum,
    counts: computedCounts,
    missingCollections,
    integrityWarnings: integrityWarnings.slice(0, 25),
    errors,
  };
}

/**
 * Escapes RFC-4180 CSV cells and neutralizes spreadsheet formula injection (=, +, -, @)
 * except for negative numbers like -3500.
 */
export function csvEscape(value: unknown): string {
  if (value === null || value === undefined) return '';
  let str: string;
  if (typeof value === 'object') {
    str = JSON.stringify(value);
  } else {
    str = String(value);
  }
  if (/^[=+\t\r@]/.test(str) || (/^-/.test(str) && Number.isNaN(Number(str)))) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export async function buildCsvText(
  headers: string[],
  rows: Array<Array<unknown>>,
  chunkSize = 400
): Promise<string> {
  const lines: string[] = ['\uFEFF' + headers.map(csvEscape).join(',')];
  for (let i = 0; i < rows.length; i += chunkSize) {
    const slice = rows.slice(i, i + chunkSize);
    for (const row of slice) {
      lines.push(row.map(csvEscape).join(','));
    }
    if (i + chunkSize < rows.length) {
      await yieldToMainThread();
    }
  }
  return lines.join('\r\n');
}

export async function buildPartiesCsv(bundle: OwnerExportBundle): Promise<string> {
  const headers = [
    '_docId',
    '_docPath',
    'partyId',
    'hubId',
    'name',
    'urduName',
    'type',
    'phone',
    'city',
    'openingBalance',
    'currentBalance',
    'creditLimit',
    'invoiceCount',
    'ledgerEntryCount',
    'totalSales',
    'totalPurchases',
    'totalPaymentsReceived',
    'totalPaymentsMade',
    'createdBy',
    'createdAt',
    'updatedAt',
  ];
  const rows = bundle.data.parties.map((p) => [
    p._docId,
    p._docPath,
    p.partyId,
    p.hubId,
    p.name,
    p.urduName,
    p.type,
    p.phone,
    p.city,
    p.openingBalance,
    p.currentBalance,
    p.creditLimit,
    p._related.invoiceCount,
    p._related.ledgerEntryCount,
    p._related.totalSales,
    p._related.totalPurchases,
    p._related.totalPaymentsReceived,
    p._related.totalPaymentsMade,
    p.createdBy,
    p._createdAtIso,
    p._updatedAtIso,
  ]);
  return buildCsvText(headers, rows);
}

export async function buildProductsWithCostsCsv(bundle: OwnerExportBundle): Promise<string> {
  const headers = [
    '_docId',
    '_docPath',
    'productId',
    'hubId',
    'sku',
    'name',
    'urduAlias',
    'size',
    'color',
    'category',
    'unit',
    'primaryVendorId',
    'primaryVendorName',
    'stockQty',
    'reorderLevel',
    'salePrice',
    'purchasePrice',
    'lastPurchaseDate',
    'costValuation',
    'retailValuation',
    'createdBy',
    'createdAt',
    'updatedAt',
  ];
  const rows = bundle.data.products.map((p) => [
    p._docId,
    p._docPath,
    p.productId,
    p.hubId,
    p.sku,
    p.name,
    p.urduAlias,
    p._related.size,
    p._related.color,
    p.category,
    p.unit,
    p.primaryVendorId,
    p._related.primaryVendorName,
    p.stockQty,
    p.reorderLevel,
    p.salePrice,
    p._related.purchasePrice,
    p._related.lastPurchaseDate,
    p._related.costValuation,
    p._related.retailValuation,
    p.createdBy,
    p._createdAtIso,
    p._updatedAtIso,
  ]);
  return buildCsvText(headers, rows);
}

export async function buildInvoicesCsv(bundle: OwnerExportBundle): Promise<string> {
  const headers = [
    '_docId',
    '_docPath',
    'invoiceId',
    'hubId',
    'invoiceNo',
    'offlineTag',
    'type',
    'status',
    'date',
    'partyId',
    'partyName',
    'partyType',
    'partyPhone',
    'partyCity',
    'itemCount',
    'subtotal',
    'discount',
    'netTotal',
    'amountPaid',
    'balanceDue',
    'paymentMethod',
    'notes',
    'linkedLedgerEntryIdsJson',
    'itemsJson',
    'createdBy',
    'createdByName',
    'createdAt',
    'updatedAt',
  ];
  const rows = bundle.data.invoices.map((inv) => [
    inv._docId,
    inv._docPath,
    inv.invoiceId,
    inv.hubId,
    inv.invoiceNo,
    inv.offlineTag,
    inv.type,
    inv.status,
    inv.date,
    inv.partyId,
    inv.partyName,
    inv._related.partyType,
    inv._related.partyPhone,
    inv._related.partyCity,
    inv.items.length,
    inv.subtotal,
    inv.discount,
    inv.netTotal,
    inv.amountPaid,
    Math.max(0, Math.round((inv.netTotal - inv.amountPaid) * 100) / 100),
    inv.paymentMethod,
    inv.notes,
    JSON.stringify(inv._related.linkedLedgerEntryIds),
    JSON.stringify(inv.items),
    inv.createdBy,
    inv.createdByName,
    inv._createdAtIso,
    inv._updatedAtIso,
  ]);
  return buildCsvText(headers, rows);
}

export async function buildInvoiceItemsCsv(bundle: OwnerExportBundle): Promise<string> {
  const headers = [
    'invoiceId',
    'invoiceNo',
    'invoiceType',
    'invoiceStatus',
    'date',
    'partyId',
    'partyName',
    'lineIndex',
    'productId',
    'sku',
    'itemName',
    'qty',
    'unit',
    'unitPrice',
    'costAtSale',
    'lineTotal',
    'estimatedMargin',
  ];
  const rows: Array<Array<unknown>> = [];
  for (const inv of bundle.data.invoices) {
    (inv.items || []).forEach((item: InvoiceItem, idx: number) => {
      const margin =
        inv.type === 'SALE' && inv.status === 'active'
          ? Math.round((item.lineTotal - item.qty * item.costAtSale) * 100) / 100
          : 0;
      rows.push([
        inv.invoiceId,
        inv.invoiceNo,
        inv.type,
        inv.status,
        inv.date,
        inv.partyId,
        inv.partyName,
        idx + 1,
        item.productId,
        item.sku,
        item.name,
        item.qty,
        item.unit,
        item.unitPrice,
        item.costAtSale,
        item.lineTotal,
        margin,
      ]);
    });
  }
  return buildCsvText(headers, rows);
}

export async function buildLedgerEntriesCsv(bundle: OwnerExportBundle): Promise<string> {
  const headers = [
    '_docId',
    '_docPath',
    'entryId',
    'hubId',
    'date',
    'entryType',
    'partyId',
    'partyName',
    'invoiceId',
    'invoiceNo',
    'debit',
    'credit',
    'paymentMethod',
    'notes',
    'createdBy',
    'createdAt',
  ];
  const rows = bundle.data.ledger_entries.map((l) => [
    l._docId,
    l._docPath,
    l.entryId,
    l.hubId,
    l.date,
    l.entryType,
    l.partyId,
    l.partyName,
    l.invoiceId,
    l.invoiceNo,
    l.debit,
    l.credit,
    l.paymentMethod,
    l.notes,
    l.createdBy,
    l._createdAtIso,
  ]);
  return buildCsvText(headers, rows);
}

export async function buildExpensesCsv(bundle: OwnerExportBundle): Promise<string> {
  const headers = [
    '_docId',
    '_docPath',
    'expenseId',
    'hubId',
    'date',
    'category',
    'amount',
    'paymentMethod',
    'notes',
    'createdBy',
    'createdAt',
  ];
  const rows = bundle.data.expenses.map((e) => [
    e._docId,
    e._docPath,
    e.expenseId,
    e.hubId,
    e.date,
    e.category,
    e.amount,
    e.paymentMethod,
    e.notes,
    e.createdBy,
    e._createdAtIso,
  ]);
  return buildCsvText(headers, rows);
}

export async function buildProductionBatchesCsv(bundle: OwnerExportBundle): Promise<string> {
  const headers = [
    '_docId',
    '_docPath',
    'batchId',
    'date',
    'productId',
    'sku',
    'productName',
    'category',
    'qtyProduced',
    'unit',
    'currentProductStock',
    'operatorOrShift',
    'rawMaterialNotes',
    'createdAtMs',
    'createdAt',
  ];
  const rows = bundle.data.production_batches.map((b) => [
    b._docId,
    b._docPath,
    b.batchId,
    b.date,
    b.productId,
    b.sku,
    b.productName,
    b._related.category,
    b.qtyProduced,
    b.unit,
    b._related.currentProductStock,
    b.operatorOrShift,
    b.rawMaterialNotes,
    b.createdAtMs,
    b._createdAtIso,
  ]);
  return buildCsvText(headers, rows);
}

export async function buildUsersCsv(bundle: OwnerExportBundle): Promise<string> {
  const headers = [
    '_docId',
    '_docPath',
    'uid',
    'name',
    'email',
    'role',
    'active',
    'createdAt',
    'updatedAt',
  ];
  const rows = bundle.data.users.map((u) => [
    u._docId,
    u._docPath,
    u.uid,
    u.name,
    u.email,
    u.role,
    u.active,
    u._createdAtIso,
    u._updatedAtIso,
  ]);
  return buildCsvText(headers, rows);
}

export type CsvDatasetKey =
  | 'parties'
  | 'products'
  | 'invoices'
  | 'invoice_items'
  | 'ledger_entries'
  | 'expenses'
  | 'production_batches'
  | 'users';

export const CSV_DATASET_CATALOG: Array<{
  key: CsvDatasetKey;
  label: string;
  filenamePrefix: string;
  description: string;
}> = [
  {
    key: 'parties',
    label: 'Parties (Customers & Vendors)',
    filenamePrefix: 'yahya-parties',
    description: 'Balances, phone/city, linked invoice & ledger totals.',
  },
  {
    key: 'products',
    label: 'Inventory & Owner Costs',
    filenamePrefix: 'yahya-inventory-costs',
    description: 'SKUs, size, color, stock qty, retail price, and weighted avg cost.',
  },
  {
    key: 'invoices',
    label: 'Invoices (Header + Items JSON)',
    filenamePrefix: 'yahya-invoices',
    description: 'Sales, purchases, returns, totals, and serialized nested items.',
  },
  {
    key: 'invoice_items',
    label: 'Invoice Line Items (Normalized)',
    filenamePrefix: 'yahya-invoice-items',
    description: 'Relational row per line item with unit price, costAtSale, and margin.',
  },
  {
    key: 'ledger_entries',
    label: 'Khata Ledger Entries',
    filenamePrefix: 'yahya-ledger-entries',
    description: 'Complete double-entry debit/credit journal.',
  },
  {
    key: 'expenses',
    label: 'Operating Expenses (Owner)',
    filenamePrefix: 'yahya-expenses',
    description: 'Shop rent, electricity, freight/bilty, and factory labour.',
  },
  {
    key: 'production_batches',
    label: 'Manufacturing Batches',
    filenamePrefix: 'yahya-manufacturing-batches',
    description: 'Workshop output logs, shifts, and raw material notes.',
  },
  {
    key: 'users',
    label: 'Staff RBAC Profiles',
    filenamePrefix: 'yahya-staff-users',
    description: 'Staff emails, roles, and account active statuses.',
  },
];

export async function generateCsvForDataset(
  dataset: CsvDatasetKey,
  bundle: OwnerExportBundle
): Promise<{ filename: string; content: string; rowCount: number }> {
  const dateSuffix = todayISO();
  switch (dataset) {
    case 'parties':
      return {
        filename: `yahya-parties-${dateSuffix}.csv`,
        content: await buildPartiesCsv(bundle),
        rowCount: bundle.counts.parties,
      };
    case 'products':
      return {
        filename: `yahya-inventory-costs-${dateSuffix}.csv`,
        content: await buildProductsWithCostsCsv(bundle),
        rowCount: bundle.counts.products,
      };
    case 'invoices':
      return {
        filename: `yahya-invoices-${dateSuffix}.csv`,
        content: await buildInvoicesCsv(bundle),
        rowCount: bundle.counts.invoices,
      };
    case 'invoice_items':
      return {
        filename: `yahya-invoice-items-${dateSuffix}.csv`,
        content: await buildInvoiceItemsCsv(bundle),
        rowCount: bundle.counts.invoice_items,
      };
    case 'ledger_entries':
      return {
        filename: `yahya-ledger-entries-${dateSuffix}.csv`,
        content: await buildLedgerEntriesCsv(bundle),
        rowCount: bundle.counts.ledger_entries,
      };
    case 'expenses':
      return {
        filename: `yahya-expenses-${dateSuffix}.csv`,
        content: await buildExpensesCsv(bundle),
        rowCount: bundle.counts.expenses,
      };
    case 'production_batches':
      return {
        filename: `yahya-manufacturing-batches-${dateSuffix}.csv`,
        content: await buildProductionBatchesCsv(bundle),
        rowCount: bundle.counts.production_batches,
      };
    case 'users':
      return {
        filename: `yahya-staff-users-${dateSuffix}.csv`,
        content: await buildUsersCsv(bundle),
        rowCount: bundle.counts.users,
      };
  }
}

export async function serializeBundleToJsonBlobParts(
  bundle: OwnerExportBundle
): Promise<BlobPart[]> {
  // Build JSON parts cleanly so large datasets don't choke single-string allocations
  const { data, ...headerMeta } = bundle;
  const metaJson = JSON.stringify(headerMeta, null, 2);
  const metaWithoutClosingBrace = metaJson.slice(0, metaJson.lastIndexOf('}'));

  const parts: BlobPart[] = [
    `${metaWithoutClosingBrace.trimEnd()},\n  "data": {\n`,
  ];

  const entries = Object.entries(data) as Array<[keyof OwnerExportBundle['data'], unknown[]]>;
  for (let i = 0; i < entries.length; i++) {
    const [key, arr] = entries[i];
    parts.push(`    "${key}": [\n`);
    for (let j = 0; j < arr.length; j += 150) {
      const chunk = arr.slice(j, j + 150);
      const serializedItems = chunk
        .map((item) => `      ${JSON.stringify(item)}`)
        .join(',\n');
      const hasMoreItems = j + 150 < arr.length;
      parts.push(serializedItems + (hasMoreItems ? ',\n' : '\n'));
      if (hasMoreItems) {
        await yieldToMainThread();
      }
    }
    const hasMoreKeys = i < entries.length - 1;
    parts.push(`    ]${hasMoreKeys ? ',' : ''}\n`);
  }

  parts.push('  }\n}\n');
  return parts;
}
