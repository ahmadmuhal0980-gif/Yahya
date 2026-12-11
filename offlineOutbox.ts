import type { AppSettings, UserRole } from '../types';

export type OutboxOperationKind =
  | 'INVOICE'
  | 'PAYMENT'
  | 'PARTY'
  | 'PRODUCT'
  | 'EXPENSE'
  | 'STOCK_ADJUSTMENT'
  | 'SETTINGS';

export interface OfflineStockAdjustmentPayload {
  adjustmentId: string;
  userId: string;
  role: UserRole;
  active: boolean;
  productId: string;
  sku: string;
  productName: string;
  date: string;
  expectedSystemQty: number;
  physicalQty: number;
  difference: number;
  reason: string;
  notes: string;
}

export interface OfflineSettingsPayload {
  userId: string;
  role: UserRole;
  settings: AppSettings;
}

export interface OutboxConflictInfo {
  latestSystemStock: number;
  expectedSystemStock: number;
  detectedAtMs: number;
}

export interface OutboxRecord {
  idempotencyKey: string;
  kind: OutboxOperationKind;
  label: string;
  targetDocId: string;
  status: 'pending' | 'synced' | 'conflict';
  createdAtMs: number;
  syncedAtMs?: number;
  payload?: OfflineStockAdjustmentPayload;
  settingsPayload?: OfflineSettingsPayload;
  conflictInfo?: OutboxConflictInfo;
}

const DB_NAME = 'yahya_hub_outbox_v1';
const STORE_NAME = 'operations';
const LAST_SYNC_STORAGE_KEY = 'yahya_hub_last_sync_ms';

export function getLastSyncTimestampMs(): number | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(LAST_SYNC_STORAGE_KEY);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export function setLastSyncTimestampMs(ms: number): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (Number.isFinite(ms) && ms > 0) {
      localStorage.setItem(LAST_SYNC_STORAGE_KEY, String(Math.round(ms)));
    }
  } catch {
    // Ignore storage quota/disabled errors safely
  }
}

// In-memory fallback for non-browser / test runtimes without global indexedDB
const memoryStore = new Map<string, OutboxRecord>();

function hasIndexedDB(): boolean {
  return typeof indexedDB !== 'undefined';
}

function notifyOutboxChanged(): void {
  if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
    window.dispatchEvent(new CustomEvent('yahya-outbox-updated'));
  }
}

function openOutboxDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'idempotencyKey' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open error'));
  });
}

async function putOutboxRecord(record: OutboxRecord): Promise<void> {
  if (!hasIndexedDB()) {
    memoryStore.set(record.idempotencyKey, record);
    notifyOutboxChanged();
    return;
  }
  const db = await openOutboxDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => {
      db.close();
      notifyOutboxChanged();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function getOutboxRecord(
  idempotencyKey: string
): Promise<OutboxRecord | undefined> {
  if (!hasIndexedDB()) {
    return memoryStore.get(idempotencyKey);
  }
  const db = await openOutboxDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(idempotencyKey);
    req.onsuccess = () => {
      db.close();
      resolve(req.result as OutboxRecord | undefined);
    };
    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

export async function listOutboxRecords(): Promise<OutboxRecord[]> {
  if (!hasIndexedDB()) {
    return Array.from(memoryStore.values()).sort(
      (a, b) => b.createdAtMs - a.createdAtMs
    );
  }
  const db = await openOutboxDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => {
      db.close();
      const rows = (req.result as OutboxRecord[]) || [];
      rows.sort((a, b) => b.createdAtMs - a.createdAtMs);
      resolve(rows);
    };
    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

/**
 * Atomically checks and reserves an idempotency key in IndexedDB before writing to Firestore.
 * Returns `false` if this exact operation was already queued or synced (duplicate prevention).
 */
export async function reserveOutboxOperation(record: OutboxRecord): Promise<boolean> {
  const existing = await getOutboxRecord(record.idempotencyKey);
  if (existing) {
    return false;
  }

  if (!hasIndexedDB()) {
    memoryStore.set(record.idempotencyKey, record);
    notifyOutboxChanged();
    return true;
  }

  const db = await openOutboxDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const checkReq = store.get(record.idempotencyKey);
    let inserted = false;
    checkReq.onsuccess = () => {
      if (checkReq.result) {
        return;
      }
      inserted = true;
      store.put(record);
    };
    tx.oncomplete = () => {
      db.close();
      if (inserted) notifyOutboxChanged();
      resolve(inserted);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function releaseOutboxReservation(idempotencyKey: string): Promise<void> {
  if (!hasIndexedDB()) {
    memoryStore.delete(idempotencyKey);
    notifyOutboxChanged();
    return;
  }
  const db = await openOutboxDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(idempotencyKey);
    tx.oncomplete = () => {
      db.close();
      notifyOutboxChanged();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function markOutboxSynced(idempotencyKey: string): Promise<void> {
  const existing = await getOutboxRecord(idempotencyKey);
  if (!existing || existing.status === 'synced') return;

  const updated: OutboxRecord = {
    ...existing,
    status: 'synced',
    syncedAtMs: Date.now(),
    conflictInfo: undefined,
  };

  await putOutboxRecord(updated);
}

export async function markOutboxConflict(
  idempotencyKey: string,
  conflictInfo: Omit<OutboxConflictInfo, 'detectedAtMs'>
): Promise<void> {
  const existing = await getOutboxRecord(idempotencyKey);
  if (!existing) return;

  const updated: OutboxRecord = {
    ...existing,
    status: 'conflict',
    conflictInfo: {
      ...conflictInfo,
      detectedAtMs: Date.now(),
    },
  };

  await putOutboxRecord(updated);
}

export async function markAllPendingOutboxSynced(options?: {
  excludeKinds?: OutboxOperationKind[];
}): Promise<number> {
  const excluded = new Set(options?.excludeKinds || []);
  const records = await listOutboxRecords();
  const pending = records.filter(
    (r) => r.status === 'pending' && !excluded.has(r.kind)
  );
  for (const rec of pending) {
    await markOutboxSynced(rec.idempotencyKey);
  }
  return pending.length;
}

export function clearMemoryOutboxForTests(): void {
  memoryStore.clear();
}
