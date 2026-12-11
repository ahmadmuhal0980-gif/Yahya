import { cleanStr, round2, sanitizeIdempotencyKey } from './accountingEngine';
import {
  markOutboxConflict,
  markOutboxSynced,
  type OutboxRecord,
} from './offlineOutbox';
import {
  HUB_ID,
  isActiveStaffRole,
  type Product,
  type StockAdjustment,
  type StockAdjustmentReason,
  type UserRole,
} from '../types';

export const STOCK_ADJUSTMENT_REASONS: StockAdjustmentReason[] = [
  'Physical Count',
  'Damage / Breakage',
  'Theft / Loss',
  'Unrecorded Inflow',
  'Data Entry Correction',
  'Other',
];

export type StockAdjustmentDiffStatus =
  | 'Stock Increase'
  | 'Stock Decrease'
  | 'No adjustment required';

export interface StockAdjustmentDiffResult {
  isValid: boolean;
  validationError?: string;
  systemQtyBefore: number;
  physicalQty: number;
  difference: number;
  statusLabel: StockAdjustmentDiffStatus;
  requiresAdjustment: boolean;
}

export type StockAdjustmentErrorCode =
  | 'UNAUTHORIZED'
  | 'NEGATIVE_PHYSICAL_QTY'
  | 'NO_ADJUSTMENT_REQUIRED'
  | 'INVALID_INPUT'
  | 'PRODUCT_NOT_FOUND';

export class StockAdjustmentError extends Error {
  readonly code: StockAdjustmentErrorCode;

  constructor(code: StockAdjustmentErrorCode, message: string) {
    super(message);
    this.name = 'StockAdjustmentError';
    this.code = code;
  }
}

export function canAdjustStock(role: UserRole, active = true): boolean {
  return Boolean(active && isActiveStaffRole(role));
}

export function buildDeterministicAdjustmentId(idempotencyKey: string): string {
  const key = sanitizeIdempotencyKey(idempotencyKey);
  return `adj_${key}`.slice(0, 128);
}

export function computeStockAdjustmentDiff(
  systemQty: number,
  physicalQty: number
): StockAdjustmentDiffResult {
  const sys = round2(Number(systemQty) || 0);
  const physRaw = Number(physicalQty);

  if (!Number.isFinite(physRaw)) {
    return {
      isValid: false,
      validationError: 'Physical counted quantity must be a valid number.',
      systemQtyBefore: sys,
      physicalQty: 0,
      difference: 0,
      statusLabel: 'No adjustment required',
      requiresAdjustment: false,
    };
  }

  if (physRaw < 0) {
    return {
      isValid: false,
      validationError: 'Physical counted quantity cannot be negative.',
      systemQtyBefore: sys,
      physicalQty: round2(physRaw),
      difference: round2(physRaw - sys),
      statusLabel: 'Stock Decrease',
      requiresAdjustment: false,
    };
  }

  const phys = round2(physRaw);
  const difference = round2(phys - sys);

  if (Math.abs(difference) <= 0.0001) {
    return {
      isValid: true,
      systemQtyBefore: sys,
      physicalQty: phys,
      difference: 0,
      statusLabel: 'No adjustment required',
      requiresAdjustment: false,
    };
  }

  return {
    isValid: true,
    systemQtyBefore: sys,
    physicalQty: phys,
    difference,
    statusLabel: difference > 0 ? 'Stock Increase' : 'Stock Decrease',
    requiresAdjustment: true,
  };
}

export function buildStockAdjustmentRecord(params: {
  adjustmentId?: string;
  idempotencyKey?: string;
  userId: string;
  role: UserRole;
  active?: boolean;
  product: Pick<Product, 'productId' | 'sku' | 'name' | 'stockQty'>;
  expectedSystemQty: number;
  physicalQty: number;
  date: string;
  reason: string;
  notes: string;
}): StockAdjustment {
  const {
    userId,
    role,
    active = true,
    product,
    expectedSystemQty,
    physicalQty,
    date,
    reason,
    notes,
  } = params;

  if (!canAdjustStock(role, active) || !userId.trim()) {
    throw new StockAdjustmentError(
      'UNAUTHORIZED',
      'Only verified active Owner or Representative staff may adjust inventory stock.'
    );
  }

  const diff = computeStockAdjustmentDiff(expectedSystemQty, physicalQty);
  if (!diff.isValid) {
    throw new StockAdjustmentError(
      Number(physicalQty) < 0 ? 'NEGATIVE_PHYSICAL_QTY' : 'INVALID_INPUT',
      diff.validationError || 'Invalid physical quantity.'
    );
  }

  if (!diff.requiresAdjustment) {
    throw new StockAdjustmentError(
      'NO_ADJUSTMENT_REQUIRED',
      'Physical stock equals system stock. No adjustment is required.'
    );
  }

  const cleanDate = date.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    throw new StockAdjustmentError(
      'INVALID_INPUT',
      'Adjustment date must use YYYY-MM-DD format.'
    );
  }

  const cleanReason = cleanStr(reason, 80);
  if (!cleanReason) {
    throw new StockAdjustmentError(
      'INVALID_INPUT',
      'Reason for stock adjustment is required.'
    );
  }

  const cleanSku = cleanStr(product.sku, 40);
  const cleanName = cleanStr(product.name, 120);
  if (!product.productId || !cleanSku || !cleanName) {
    throw new StockAdjustmentError(
      'INVALID_INPUT',
      'Valid product ID, SKU, and product name are required.'
    );
  }

  const adjustmentId = params.adjustmentId
    ? cleanStr(params.adjustmentId, 128)
    : buildDeterministicAdjustmentId(sanitizeIdempotencyKey(params.idempotencyKey));

  return {
    adjustmentId,
    hubId: HUB_ID,
    productId: product.productId,
    sku: cleanSku,
    productName: cleanName,
    date: cleanDate,
    systemQtyBefore: diff.systemQtyBefore,
    physicalQty: diff.physicalQty,
    difference: diff.difference,
    stockQtyAfter: diff.physicalQty,
    reason: cleanReason,
    notes: cleanStr(notes || '', 300),
    createdBy: userId,
  };
}

export interface StockAdjustmentTxAdapter {
  getProduct: (productId: string) => Promise<Product | null>;
  getAdjustment: (adjustmentId: string) => Promise<StockAdjustment | null>;
  updateProductStock: (productId: string, newStockQty: number) => Promise<void> | void;
  createAdjustment: (record: StockAdjustment) => Promise<void> | void;
}

export type StockAdjustmentExecutionResult =
  | { status: 'applied'; adjustment: StockAdjustment }
  | { status: 'duplicate_skipped'; adjustment: StockAdjustment }
  | { status: 'conflict'; latestSystemStock: number; expectedSystemStock: number };

export async function executeStockAdjustmentTransaction(
  adapter: StockAdjustmentTxAdapter,
  params: {
    adjustmentId: string;
    userId: string;
    role: UserRole;
    active?: boolean;
    productId: string;
    sku: string;
    productName: string;
    expectedSystemQty: number;
    physicalQty: number;
    date: string;
    reason: string;
    notes: string;
  }
): Promise<StockAdjustmentExecutionResult> {
  if (!canAdjustStock(params.role, params.active ?? true) || !params.userId.trim()) {
    throw new StockAdjustmentError(
      'UNAUTHORIZED',
      'Only verified active Owner or Representative staff may adjust inventory stock.'
    );
  }

  const record = buildStockAdjustmentRecord({
    adjustmentId: params.adjustmentId,
    userId: params.userId,
    role: params.role,
    active: params.active ?? true,
    product: {
      productId: params.productId,
      sku: params.sku,
      name: params.productName,
      stockQty: params.expectedSystemQty,
    },
    expectedSystemQty: params.expectedSystemQty,
    physicalQty: params.physicalQty,
    date: params.date,
    reason: params.reason,
    notes: params.notes,
  });

  // 1. Idempotency guard: if this exact adjustmentId was already applied, do not apply twice
  const existingAdj = await adapter.getAdjustment(record.adjustmentId);
  if (existingAdj) {
    return {
      status: 'duplicate_skipped',
      adjustment: existingAdj,
    };
  }

  // 2. Read live product inside transaction and verify system stock matches count baseline
  const liveProduct = await adapter.getProduct(params.productId);
  if (!liveProduct) {
    throw new StockAdjustmentError(
      'PRODUCT_NOT_FOUND',
      `Product ${params.sku} (${params.productId}) no longer exists.`
    );
  }

  const liveStock = round2(liveProduct.stockQty);
  const expectedStock = round2(params.expectedSystemQty);
  if (Math.abs(liveStock - expectedStock) > 0.0001) {
    return {
      status: 'conflict',
      latestSystemStock: liveStock,
      expectedSystemStock: expectedStock,
    };
  }

  // 3. Apply atomic product stock update + permanent immutable adjustment history record
  await adapter.updateProductStock(params.productId, record.physicalQty);
  await adapter.createAdjustment(record);

  return {
    status: 'applied',
    adjustment: record,
  };
}

export async function reconcileOfflineStockAdjustments(
  records: OutboxRecord[],
  runTx: (payload: NonNullable<OutboxRecord['payload']>) => Promise<StockAdjustmentExecutionResult>
): Promise<{ syncedCount: number; conflictCount: number; skippedCount: number }> {
  const pendingAdjustments = records
    .filter((r) => r.kind === 'STOCK_ADJUSTMENT' && r.status === 'pending' && r.payload)
    .slice()
    .sort((a, b) => a.createdAtMs - b.createdAtMs);

  let syncedCount = 0;
  let conflictCount = 0;
  let skippedCount = 0;

  for (const rec of pendingAdjustments) {
    if (!rec.payload) continue;
    try {
      const res = await runTx(rec.payload);
      if (res.status === 'applied') {
        await markOutboxSynced(rec.idempotencyKey);
        syncedCount += 1;
      } else if (res.status === 'duplicate_skipped') {
        await markOutboxSynced(rec.idempotencyKey);
        skippedCount += 1;
      } else if (res.status === 'conflict') {
        await markOutboxConflict(rec.idempotencyKey, {
          latestSystemStock: res.latestSystemStock,
          expectedSystemStock: res.expectedSystemStock,
        });
        conflictCount += 1;
      }
    } catch {
      // Leave transient network errors pending for the next online retry
    }
  }

  return { syncedCount, conflictCount, skippedCount };
}

export function filterStockAdjustments(params: {
  adjustments: StockAdjustment[];
  fromDate?: string;
  toDate?: string;
  productId?: string;
  search?: string;
}): StockAdjustment[] {
  const { adjustments, fromDate = '', toDate = '', productId = '', search = '' } = params;
  const effectiveFrom = fromDate.trim() || '0000-01-01';
  const effectiveTo = toDate.trim() || '9999-12-31';
  const q = search.trim().toLowerCase();

  return adjustments
    .filter((adj) => {
      if (adj.date < effectiveFrom || adj.date > effectiveTo) return false;
      if (productId && adj.productId !== productId) return false;
      if (q) {
        const matches =
          adj.sku.toLowerCase().includes(q) ||
          adj.productName.toLowerCase().includes(q) ||
          adj.reason.toLowerCase().includes(q) ||
          adj.notes.toLowerCase().includes(q) ||
          adj.adjustmentId.toLowerCase().includes(q) ||
          adj.createdBy.toLowerCase().includes(q);
        if (!matches) return false;
      }
      return true;
    })
    .slice()
    .sort((a, b) => {
      const dateCmp = b.date.localeCompare(a.date);
      if (dateCmp !== 0) return dateCmp;
      return b.adjustmentId.localeCompare(a.adjustmentId);
    });
}
