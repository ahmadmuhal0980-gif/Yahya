import { doc, increment, serverTimestamp, writeBatch } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  HUB_ID,
  isOwnerRole,
  type Expense,
  type Invoice,
  type LedgerEntry,
  type Party,
  type Product,
  type ProductCost,
  type UserProfile,
  type UserRole,
} from '../types';
import {
  collectOwnerBusinessExport,
  downloadOwnerJsonExport,
  type OfflineFallbackSnapshot,
} from './ownerExportService';
import { markOutboxSynced, reserveOutboxOperation } from './offlineOutbox';
import {
  buildQbSummaryReportText,
  type PartyBalanceUpdatePlan,
  type QuickBooksDryRunPlan,
} from './quickbooksImportEngine';

export interface PreImportBackupReceipt {
  backupId: string;
  filename: string;
  bytes: number;
  sha256: string;
  exportedAt: string;
  totalRecords: number;
  createdByUid: string;
}

export interface QuickBooksChunkOperation {
  opId: string;
  phase: 'vendors' | 'products' | 'product_costs_and_adjustments' | 'purchase_invoices' | 'ledger_entries';
  kind:
    | 'create_party'
    | 'update_party_balance'
    | 'create_product'
    | 'update_product_stock'
    | 'upsert_product_cost'
    | 'create_stock_adjustment'
    | 'create_purchase_invoice'
    | 'create_ledger_entry';
  collectionName:
    | 'parties'
    | 'products'
    | 'product_costs'
    | 'stock_adjustments'
    | 'invoices'
    | 'ledger_entries';
  docId: string;
  payload: unknown;
}

export interface QuickBooksCommitChunk {
  chunkIndex: number;
  chunkId: string;
  phase: QuickBooksChunkOperation['phase'];
  operations: QuickBooksChunkOperation[];
}

export interface QuickBooksCheckpointRecord {
  sessionId: string;
  planId: string;
  startedAtIso: string;
  updatedAtIso: string;
  status: 'in_progress' | 'interrupted' | 'completed' | 'failed';
  ownerUid: string;
  ownerEmail: string;
  backupReceipt: PreImportBackupReceipt;
  sourceFileHashes: string[];
  sourceFileNames: string[];
  totalChunks: number;
  completedChunkIds: string[];
  committedOpsCount: number;
  totalOpsCount: number;
  excludedCustomerCount: number;
  skippedDuplicateCount: number;
  failedRecordsCount: number;
  lastError?: string;
  summaryText: string;
  planSnapshot?: QuickBooksDryRunPlan;
}

export interface QuickBooksCommitProgress {
  sessionId: string;
  chunkIndex: number;
  totalChunks: number;
  phase: QuickBooksChunkOperation['phase'];
  committedOpsCount: number;
  totalOpsCount: number;
  percent: number;
}

export interface BatchCommitExecutor {
  commitChunk: (chunk: QuickBooksCommitChunk) => Promise<void>;
}

const QB_DB_NAME = 'yahya_hub_qb_imports_v1';
const QB_CHECKPOINT_STORE = 'import_checkpoints';
const MAX_OPS_PER_BATCH = 350;

// In-memory store fallback when running in Node/unit tests without IndexedDB
const memoryCheckpoints = new Map<string, QuickBooksCheckpointRecord>();

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openQbImportDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(QB_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const database = req.result;
      if (!database.objectStoreNames.contains(QB_CHECKPOINT_STORE)) {
        database.createObjectStore(QB_CHECKPOINT_STORE, { keyPath: 'sessionId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open error'));
  });
}

export async function saveQuickBooksCheckpoint(
  record: QuickBooksCheckpointRecord
): Promise<void> {
  if (!hasIndexedDb()) {
    memoryCheckpoints.set(record.sessionId, structuredClone(record));
    return;
  }
  const database = await openQbImportDb();
  return new Promise((resolve, reject) => {
    const tx = database.transaction(QB_CHECKPOINT_STORE, 'readwrite');
    tx.objectStore(QB_CHECKPOINT_STORE).put(record);
    tx.oncomplete = () => {
      database.close();
      resolve();
    };
    tx.onerror = () => {
      database.close();
      reject(tx.error);
    };
  });
}

export async function listQuickBooksCheckpoints(): Promise<QuickBooksCheckpointRecord[]> {
  if (!hasIndexedDb()) {
    return Array.from(memoryCheckpoints.values())
      .map((r) => structuredClone(r))
      .sort((a, b) => b.startedAtIso.localeCompare(a.startedAtIso));
  }
  const database = await openQbImportDb();
  return new Promise((resolve, reject) => {
    const tx = database.transaction(QB_CHECKPOINT_STORE, 'readonly');
    const req = tx.objectStore(QB_CHECKPOINT_STORE).getAll();
    req.onsuccess = () => {
      database.close();
      const rows = ((req.result as QuickBooksCheckpointRecord[]) || []).sort((a, b) =>
        b.startedAtIso.localeCompare(a.startedAtIso)
      );
      resolve(rows);
    };
    req.onerror = () => {
      database.close();
      reject(req.error);
    };
  });
}

export async function getPreviouslyImportedFileHashes(): Promise<string[]> {
  const all = await listQuickBooksCheckpoints();
  const hashes = new Set<string>();
  for (const rec of all) {
    if (rec.status === 'completed') {
      for (const h of rec.sourceFileHashes) hashes.add(h);
    }
  }
  return Array.from(hashes);
}

export function clearMemoryQuickBooksStoreForTests(): void {
  memoryCheckpoints.clear();
}

/**
 * Mandatory pre-import full application backup reusing OwnerExportService.
 */
export async function createAndDownloadPreImportBackup(params: {
  role: UserRole;
  uid: string;
  email: string;
  isOnline: boolean;
  offlineFallback: OfflineFallbackSnapshot;
}): Promise<PreImportBackupReceipt> {
  if (!isOwnerRole(params.role)) {
    throw new Error('Only an active Owner may create pre-import backups or run QuickBooks migration.');
  }
  const result = await collectOwnerBusinessExport({
    role: params.role,
    uid: params.uid,
    email: params.email,
    preferCachedSnapshotOnly: !params.isOnline,
    offlineFallback: params.offlineFallback,
  });

  const downloadRes = await downloadOwnerJsonExport(result.bundle);
  const totalRecords = Number(result.bundle.counts.totalDocuments || 0);

  return {
    backupId: `pre_qb_${Date.now()}`,
    filename: downloadRes.filename,
    bytes: downloadRes.bytes,
    sha256: result.bundle.sha256Checksum,
    exportedAt: result.bundle.exportedAt,
    totalRecords,
    createdByUid: params.uid,
  };
}

/**
 * Runtime Strict Customer Isolation Check before any batch or chunk execution.
 */
export function assertStrictCustomerIsolation(plan: QuickBooksDryRunPlan): void {
  for (const v of plan.newVendors) {
    if (v.type !== 'vendor') {
      throw new Error(
        `Customer Isolation Violation: Party "${v.name}" has type "${v.type}". Only vendors are permitted.`
      );
    }
  }
  for (const vu of plan.vendorUpdates) {
    if (vu.existingParty.type === 'customer') {
      throw new Error(
        `Customer Isolation Violation: Attempted to modify customer party "${vu.partyName}".`
      );
    }
  }
  for (const inv of plan.purchaseInvoices) {
    if (inv.type !== 'PURCHASE') {
      throw new Error(
        `Customer Isolation Violation: Invoice "${inv.invoiceNo}" has forbidden type "${inv.type}".`
      );
    }
  }
  for (const ldg of plan.ledgerEntries) {
    if (
      ldg.entryType !== 'OPENING' &&
      ldg.entryType !== 'INVOICE_PURCHASE' &&
      ldg.entryType !== 'PAYMENT_MADE'
    ) {
      throw new Error(
        `Customer Isolation Violation: Ledger entry "${ldg.entryId}" has forbidden entryType "${ldg.entryType}".`
      );
    }
  }
}

/**
 * Decomposes a verified QuickBooksDryRunPlan into dependency-ordered Firestore writeBatch chunks.
 * Splitting by phase guarantees Firestore `existsAfter` security rules pass across batch boundaries.
 */
export function buildQuickBooksCommitChunks(
  plan: QuickBooksDryRunPlan
): QuickBooksCommitChunk[] {
  assertStrictCustomerIsolation(plan);

  const byPhase: Record<QuickBooksChunkOperation['phase'], QuickBooksChunkOperation[]> = {
    vendors: [],
    products: [],
    product_costs_and_adjustments: [],
    purchase_invoices: [],
    ledger_entries: [],
  };

  for (const v of plan.newVendors) {
    byPhase.vendors.push({
      opId: `create_party_${v.partyId}`,
      phase: 'vendors',
      kind: 'create_party',
      collectionName: 'parties',
      docId: v.partyId,
      payload: v,
    });
  }

  for (const vu of plan.vendorUpdates) {
    byPhase.vendors.push({
      opId: `update_party_${vu.partyId}`,
      phase: 'vendors',
      kind: 'update_party_balance',
      collectionName: 'parties',
      docId: vu.partyId,
      payload: vu,
    });
  }

  for (const p of plan.newProducts) {
    byPhase.products.push({
      opId: `create_product_${p.productId}`,
      phase: 'products',
      kind: 'create_product',
      collectionName: 'products',
      docId: p.productId,
      payload: p,
    });
  }

  for (const pu of plan.productUpdates) {
    byPhase.products.push({
      opId: `update_product_${pu.productId}`,
      phase: 'products',
      kind: 'update_product_stock',
      collectionName: 'products',
      docId: pu.productId,
      payload: pu,
    });
  }

  for (const pc of plan.productCostUpserts) {
    byPhase.product_costs_and_adjustments.push({
      opId: `upsert_cost_${pc.productId}`,
      phase: 'product_costs_and_adjustments',
      kind: 'upsert_product_cost',
      collectionName: 'product_costs',
      docId: pc.productId,
      payload: pc,
    });
  }

  for (const adj of plan.stockAdjustments) {
    byPhase.product_costs_and_adjustments.push({
      opId: `create_adj_${adj.adjustmentId}`,
      phase: 'product_costs_and_adjustments',
      kind: 'create_stock_adjustment',
      collectionName: 'stock_adjustments',
      docId: adj.adjustmentId,
      payload: adj,
    });
  }

  for (const inv of plan.purchaseInvoices) {
    byPhase.purchase_invoices.push({
      opId: `create_inv_${inv.invoiceId}`,
      phase: 'purchase_invoices',
      kind: 'create_purchase_invoice',
      collectionName: 'invoices',
      docId: inv.invoiceId,
      payload: inv,
    });
  }

  for (const ldg of plan.ledgerEntries) {
    byPhase.ledger_entries.push({
      opId: `create_ldg_${ldg.entryId}`,
      phase: 'ledger_entries',
      kind: 'create_ledger_entry',
      collectionName: 'ledger_entries',
      docId: ldg.entryId,
      payload: ldg,
    });
  }

  const orderedPhases: QuickBooksChunkOperation['phase'][] = [
    'vendors',
    'products',
    'product_costs_and_adjustments',
    'purchase_invoices',
    'ledger_entries',
  ];

  const chunks: QuickBooksCommitChunk[] = [];
  let idx = 0;
  for (const phase of orderedPhases) {
    const ops = byPhase[phase];
    for (let i = 0; i < ops.length; i += MAX_OPS_PER_BATCH) {
      const slice = ops.slice(i, i + MAX_OPS_PER_BATCH);
      chunks.push({
        chunkIndex: idx,
        chunkId: `${plan.planId}__${phase}__${idx}`,
        phase,
        operations: slice,
      });
      idx++;
    }
  }
  return chunks;
}

export function createFirestoreBatchCommitExecutor(): BatchCommitExecutor {
  return {
    commitChunk: async (chunk: QuickBooksCommitChunk) => {
      const batch = writeBatch(db);
      for (const op of chunk.operations) {
        if (op.kind === 'create_party') {
          const p = op.payload as Party;
          batch.set(doc(db, 'parties', op.docId), {
            partyId: p.partyId,
            hubId: HUB_ID,
            name: p.name,
            urduName: p.urduName,
            type: 'vendor',
            phone: p.phone,
            city: p.city,
            openingBalance: p.openingBalance,
            currentBalance: p.currentBalance,
            creditLimit: p.creditLimit,
            createdBy: p.createdBy,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else if (op.kind === 'update_party_balance') {
          const vu = op.payload as PartyBalanceUpdatePlan;
          // Note: firestore.rules forbids changing openingBalance/createdBy on existing party updates.
          batch.update(doc(db, 'parties', op.docId), {
            currentBalance: increment(vu.balanceDelta),
            updatedAt: serverTimestamp(),
          });
        } else if (op.kind === 'create_product') {
          const pr = op.payload as Product;
          batch.set(doc(db, 'products', op.docId), {
            productId: pr.productId,
            hubId: HUB_ID,
            sku: pr.sku,
            name: pr.name,
            urduAlias: pr.urduAlias,
            category: pr.category,
            unit: pr.unit,
            primaryVendorId: pr.primaryVendorId,
            salePrice: pr.salePrice,
            stockQty: pr.stockQty,
            reorderLevel: pr.reorderLevel,
            createdBy: pr.createdBy,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else if (op.kind === 'update_product_stock') {
          const pr = op.payload as Product;
          batch.update(doc(db, 'products', op.docId), {
            stockQty: pr.stockQty,
            updatedAt: serverTimestamp(),
          });
        } else if (op.kind === 'upsert_product_cost') {
          const pc = op.payload as ProductCost;
          batch.set(doc(db, 'product_costs', op.docId), {
            productId: pc.productId,
            hubId: HUB_ID,
            purchasePrice: pc.purchasePrice,
            lastPurchaseDate: pc.lastPurchaseDate,
            updatedBy: pc.updatedBy,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else if (op.kind === 'create_stock_adjustment') {
          const adj = op.payload as QuickBooksDryRunPlan['stockAdjustments'][number];
          batch.set(doc(db, 'stock_adjustments', op.docId), {
            adjustmentId: adj.adjustmentId,
            hubId: HUB_ID,
            productId: adj.productId,
            sku: adj.sku,
            productName: adj.productName,
            date: adj.date,
            systemQtyBefore: adj.systemQtyBefore,
            physicalQty: adj.physicalQty,
            difference: adj.difference,
            stockQtyAfter: adj.stockQtyAfter,
            reason: adj.reason,
            notes: adj.notes,
            createdBy: adj.createdBy,
            createdAt: serverTimestamp(),
          });
        } else if (op.kind === 'create_purchase_invoice') {
          const inv = op.payload as Invoice;
          batch.set(doc(db, 'invoices', op.docId), {
            invoiceId: inv.invoiceId,
            hubId: HUB_ID,
            invoiceNo: inv.invoiceNo,
            offlineTag: inv.offlineTag,
            type: 'PURCHASE',
            partyId: inv.partyId,
            partyName: inv.partyName,
            date: inv.date,
            items: inv.items,
            subtotal: inv.subtotal,
            discount: inv.discount,
            netTotal: inv.netTotal,
            amountPaid: inv.amountPaid,
            paymentMethod: inv.paymentMethod,
            notes: inv.notes,
            status: 'active',
            createdBy: inv.createdBy,
            createdByName: inv.createdByName,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else if (op.kind === 'create_ledger_entry') {
          const ldg = op.payload as LedgerEntry;
          batch.set(doc(db, 'ledger_entries', op.docId), {
            entryId: ldg.entryId,
            hubId: HUB_ID,
            partyId: ldg.partyId,
            partyName: ldg.partyName,
            invoiceId: ldg.invoiceId,
            invoiceNo: ldg.invoiceNo,
            entryType: ldg.entryType,
            date: ldg.date,
            debit: ldg.debit,
            credit: ldg.credit,
            paymentMethod: ldg.paymentMethod,
            notes: ldg.notes,
            createdBy: ldg.createdBy,
            createdAt: serverTimestamp(),
          });
        }
      }
      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, chunk.phase);
      }
    },
  };
}

/**
 * Executes a QuickBooksDryRunPlan reliably in checkpointed, resumable chunks.
 * Supports resuming from an interrupted session without duplicating committed chunks.
 */
export async function executeQuickBooksImportPlan(params: {
  role: UserRole;
  ownerUid: string;
  ownerEmail: string;
  plan: QuickBooksDryRunPlan;
  backupReceipt: PreImportBackupReceipt;
  resumeFromCheckpoint?: QuickBooksCheckpointRecord;
  executor?: BatchCommitExecutor;
  onProgress?: (progress: QuickBooksCommitProgress) => void;
}): Promise<QuickBooksCheckpointRecord> {
  const {
    role,
    ownerUid,
    ownerEmail,
    plan,
    backupReceipt,
    resumeFromCheckpoint,
    executor = createFirestoreBatchCommitExecutor(),
    onProgress,
  } = params;

  if (!isOwnerRole(role)) {
    throw new Error('QuickBooks Migration commit is strictly restricted to active Owners.');
  }
  if (!backupReceipt || !backupReceipt.sha256 || !backupReceipt.filename) {
    throw new Error('Mandatory pre-import full backup must be completed before committing.');
  }
  if (!plan.canCommit) {
    throw new Error(
      plan.blockingErrors[0] || 'Dry-run plan has blocking errors or zero importable operations.'
    );
  }

  assertStrictCustomerIsolation(plan);
  const chunks = buildQuickBooksCommitChunks(plan);

  const sessionId =
    resumeFromCheckpoint?.sessionId || `qb_sess_${Date.now()}_${plan.planId.slice(-8)}`;
  const outboxKey = `qb_import_${sessionId}`;

  // Reserve idempotent audit marker in offlineOutbox
  await reserveOutboxOperation({
    idempotencyKey: outboxKey,
    kind: 'PARTY',
    label: `QuickBooks Migration (${plan.totals.totalOperations} ops)`,
    targetDocId: sessionId,
    status: 'pending',
    createdAtMs: Date.now(),
  });

  const completedSet = new Set(resumeFromCheckpoint?.completedChunkIds || []);
  let committedOpsCount = resumeFromCheckpoint?.committedOpsCount || 0;

  const checkpoint: QuickBooksCheckpointRecord = resumeFromCheckpoint
    ? {
        ...resumeFromCheckpoint,
        status: 'in_progress',
        updatedAtIso: new Date().toISOString(),
        lastError: undefined,
      }
    : {
        sessionId,
        planId: plan.planId,
        startedAtIso: new Date().toISOString(),
        updatedAtIso: new Date().toISOString(),
        status: 'in_progress',
        ownerUid,
        ownerEmail,
        backupReceipt,
        sourceFileHashes: plan.sourceFiles.map((f) => f.contentHash),
        sourceFileNames: plan.sourceFiles.map((f) => f.fileName),
        totalChunks: chunks.length,
        completedChunkIds: [],
        committedOpsCount: 0,
        totalOpsCount: plan.totals.totalOperations,
        excludedCustomerCount: plan.excludedCustomerCount,
        skippedDuplicateCount: plan.duplicates.length,
        failedRecordsCount: plan.failedRecords.length,
        summaryText: buildQbSummaryReportText(plan),
        planSnapshot: plan,
      };

  await saveQuickBooksCheckpoint(checkpoint);

  try {
    for (const chunk of chunks) {
      if (completedSet.has(chunk.chunkId)) {
        continue;
      }

      onProgress?.({
        sessionId,
        chunkIndex: chunk.chunkIndex + 1,
        totalChunks: chunks.length,
        phase: chunk.phase,
        committedOpsCount,
        totalOpsCount: plan.totals.totalOperations,
        percent: Math.round((committedOpsCount / Math.max(1, plan.totals.totalOperations)) * 100),
      });

      await executor.commitChunk(chunk);

      completedSet.add(chunk.chunkId);
      committedOpsCount += chunk.operations.length;
      checkpoint.completedChunkIds = Array.from(completedSet);
      checkpoint.committedOpsCount = committedOpsCount;
      checkpoint.updatedAtIso = new Date().toISOString();
      await saveQuickBooksCheckpoint(checkpoint);
    }

    checkpoint.status = 'completed';
    checkpoint.updatedAtIso = new Date().toISOString();
    await saveQuickBooksCheckpoint(checkpoint);
    await markOutboxSynced(outboxKey);

    onProgress?.({
      sessionId,
      chunkIndex: chunks.length,
      totalChunks: chunks.length,
      phase: 'ledger_entries',
      committedOpsCount,
      totalOpsCount: plan.totals.totalOperations,
      percent: 100,
    });

    return checkpoint;
  } catch (err) {
    checkpoint.status = 'interrupted';
    checkpoint.updatedAtIso = new Date().toISOString();
    checkpoint.lastError = err instanceof Error ? err.message : 'Batch execution interrupted.';
    await saveQuickBooksCheckpoint(checkpoint);
    throw err;
  }
}

export type OfflineBackupPayloadInput = {
  parties: Party[];
  products: Product[];
  productCosts: Record<string, ProductCost>;
  invoices: Invoice[];
  ledgerEntries: LedgerEntry[];
  expenses: Expense[];
  staffUsers: UserProfile[];
};
