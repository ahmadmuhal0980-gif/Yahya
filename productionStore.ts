export interface ProductionBatch {
  batchId: string;
  date: string;
  productId: string;
  sku: string;
  productName: string;
  qtyProduced: number;
  unit: string;
  operatorOrShift: string;
  rawMaterialNotes: string;
  createdAtMs: number;
}

const DB_NAME = 'yahya_hub_production_v1';
const STORE_NAME = 'batches';
const memoryBatches = new Map<string, ProductionBatch>();

function hasIndexedDB(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openProductionDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'batchId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open production IndexedDB'));
  });
}

export async function listProductionBatches(): Promise<ProductionBatch[]> {
  if (!hasIndexedDB()) {
    return Array.from(memoryBatches.values()).sort(
      (a, b) => b.date.localeCompare(a.date) || b.createdAtMs - a.createdAtMs
    );
  }
  const db = await openProductionDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => {
      db.close();
      const rows = (req.result as ProductionBatch[]) || [];
      rows.sort((a, b) => b.date.localeCompare(a.date) || b.createdAtMs - a.createdAtMs);
      resolve(rows);
    };
    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

export async function saveProductionBatch(batch: ProductionBatch): Promise<void> {
  if (!hasIndexedDB()) {
    memoryBatches.set(batch.batchId, batch);
    return;
  }
  const db = await openProductionDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(batch);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function deleteProductionBatch(batchId: string): Promise<void> {
  if (!hasIndexedDB()) {
    memoryBatches.delete(batchId);
    return;
  }
  const db = await openProductionDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(batchId);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}
