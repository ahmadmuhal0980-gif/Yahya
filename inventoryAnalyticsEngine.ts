import { isProductCostMissing } from './accountingEngine';
import { extractProductAttributes } from './reportEngine';
import { filterVendorsByQuery } from './vendorHistoryEngine';
import type {
  Invoice,
  Party,
  Product,
  ProductCost,
  StockAdjustment,
} from '../types';

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function normalizeBounds(fromDate?: string, toDate?: string): {
  effectiveFrom: string;
  effectiveTo: string;
  hasFrom: boolean;
  hasTo: boolean;
} {
  const f = (fromDate || '').trim();
  const t = (toDate || '').trim();
  return {
    effectiveFrom: f || '0000-01-01',
    effectiveTo: t || '9999-12-31',
    hasFrom: Boolean(f),
    hasTo: Boolean(t),
  };
}

function formatAmountPKR(amount: number): string {
  const rounded = Math.round(amount);
  const abs = Math.abs(rounded).toLocaleString('en-PK');
  return rounded < 0 ? `-Rs ${abs}` : `Rs ${abs}`;
}

function allocateInvoiceLineNetAmounts(inv: Invoice): number[] {
  const itemCount = inv.items.length;
  if (itemCount === 0) return [];
  const targetNet = Number(inv.netTotal) || 0;
  const rawSubtotal = inv.items.reduce((sum, it) => sum + (Number(it.lineTotal) || 0), 0);
  if (rawSubtotal <= 0) {
    const even = round2(targetNet / itemCount);
    return inv.items.map((_, idx) =>
      idx === itemCount - 1 ? round2(targetNet - even * (itemCount - 1)) : even
    );
  }
  let allocatedSum = 0;
  return inv.items.map((it, idx) => {
    if (idx === itemCount - 1) {
      return round2(targetNet - allocatedSum);
    }
    const share = round2((targetNet * (Number(it.lineTotal) || 0)) / rawSubtotal);
    allocatedSum = round2(allocatedSum + share);
    return share;
  });
}

function getChronologyRankForStock(type: Invoice['type']): number {
  switch (type) {
    case 'PURCHASE':
      return 1;
    case 'RETURN':
      return 2;
    case 'SALE':
      return 3;
  }
}

function compareInvoicesForStockReplay(a: Invoice, b: Invoice): number {
  const d = a.date.localeCompare(b.date);
  if (d !== 0) return d;
  const r = getChronologyRankForStock(a.type) - getChronologyRankForStock(b.type);
  if (r !== 0) return r;
  return a.invoiceId.localeCompare(b.invoiceId);
}

/**
 * Reconstructs historical weighted-average unit cost for a product as of `effectiveTo`
 * when purchases exist after `effectiveTo`; otherwise uses live `productCosts` so
 * manual cost edits and exact current weighted costs are preserved.
 */
function computeHistoricalUnitCostAsOfDate(
  product: Product,
  sortedActiveInvoicesUpToDate: Invoice[],
  allActiveInvoicesForProduct: Invoice[],
  effectiveTo: string,
  liveCost: number,
  stockAsOfToDate: number,
  liveCostRecord?: ProductCost,
  sortedAdjustmentsUpToDate: StockAdjustment[] = []
): number | null {
  const hasFuturePurchase = allActiveInvoicesForProduct.some(
    (inv) => inv.type === 'PURCHASE' && inv.date > effectiveTo
  );
  if (!hasFuturePurchase) {
    if (isProductCostMissing(liveCostRecord)) return null;
    return round2(liveCost);
  }

  // Replay purchases, sales & adjustments up to effectiveTo to avoid future purchase prices skewing historical valuation
  let trackedNetDelta = 0;
  let firstPurchaseUnitPrice = 0;
  for (const inv of sortedActiveInvoicesUpToDate) {
    for (const it of inv.items) {
      if (it.productId !== product.productId) continue;
      if (inv.type === 'PURCHASE') {
        trackedNetDelta += it.qty;
        if (firstPurchaseUnitPrice <= 0 && it.unitPrice > 0) {
          firstPurchaseUnitPrice = it.unitPrice;
        }
      } else if (inv.type === 'RETURN') {
        trackedNetDelta += it.qty;
      } else if (inv.type === 'SALE') {
        trackedNetDelta -= it.qty;
      }
    }
  }
  for (const adj of sortedAdjustmentsUpToDate) {
    trackedNetDelta += adj.difference;
  }

  if (firstPurchaseUnitPrice <= 0 && isProductCostMissing(liveCostRecord)) {
    return null;
  }

  let runningQty = Math.max(0, round2(stockAsOfToDate - trackedNetDelta));
  let runningAvgCost = firstPurchaseUnitPrice > 0 ? firstPurchaseUnitPrice : liveCost;

  type ReplayEvent =
    | { kind: 'INVOICE'; date: string; rank: number; id: string; inv: Invoice }
    | { kind: 'ADJ'; date: string; rank: number; id: string; adj: StockAdjustment };

  const events: ReplayEvent[] = [
    ...sortedActiveInvoicesUpToDate.map((inv) => ({
      kind: 'INVOICE' as const,
      date: inv.date,
      rank: getChronologyRankForStock(inv.type),
      id: inv.invoiceId,
      inv,
    })),
    ...sortedAdjustmentsUpToDate.map((adj) => ({
      kind: 'ADJ' as const,
      date: adj.date,
      rank: 4,
      id: adj.adjustmentId,
      adj,
    })),
  ].sort(
    (a, b) => a.date.localeCompare(b.date) || a.rank - b.rank || a.id.localeCompare(b.id)
  );

  for (const ev of events) {
    if (ev.kind === 'ADJ') {
      runningQty = round2(runningQty + ev.adj.difference);
      continue;
    }
    const inv = ev.inv;
    for (const it of inv.items) {
      if (it.productId !== product.productId) continue;
      if (inv.type === 'PURCHASE') {
        const prevQty = Math.max(0, runningQty);
        const totalQty = prevQty + it.qty;
        if (totalQty > 0) {
          runningAvgCost =
            prevQty > 0 && runningAvgCost > 0
              ? (prevQty * runningAvgCost + it.qty * it.unitPrice) / totalQty
              : it.unitPrice;
        }
        runningQty += it.qty;
      } else if (inv.type === 'RETURN') {
        const returnCost = it.costAtSale > 0 ? it.costAtSale : runningAvgCost;
        const prevQty = Math.max(0, runningQty);
        const totalQty = prevQty + it.qty;
        if (totalQty > 0 && returnCost > 0) {
          runningAvgCost =
            prevQty > 0 && runningAvgCost > 0
              ? (prevQty * runningAvgCost + it.qty * returnCost) / totalQty
              : returnCost;
        }
        runningQty += it.qty;
      } else if (inv.type === 'SALE') {
        runningQty -= it.qty;
      }
    }
  }

  const rounded = round2(Math.max(0, runningAvgCost));
  return rounded > 0 ? rounded : null;
}

// ============================================================
// 1. Inventory by Item (Stock as of ToDate + Period Movements)
// ============================================================

export interface InventoryByItemRow {
  productId: string;
  sku: string;
  name: string;
  urduAlias: string;
  category: string;
  size: string;
  color: string;
  unit: string;
  primaryVendorId: string;
  vendorName: string;
  openingQtyBeforePeriod: number;
  stockAsOfToDate: number;
  reorderLevel: number;
  isLowStock: boolean;
  purchasedQtyInPeriod: number;
  soldQtyInPeriod: number;
  returnedQtyInPeriod: number;
  adjustmentQtyInPeriod: number;
  netMovementInPeriod: number;
  unitCost: number | null;
  isCostMissing: boolean;
  salePrice: number;
  costValueAsOfToDate: number | null;
  retailValueAsOfToDate: number;
  stockValueAsOfToDate: number;
}

export interface InventoryByItemReport {
  fromDate: string;
  toDate: string;
  rows: InventoryByItemRow[];
  totalSkus: number;
  lowStockCount: number;
  missingCostCount: number;
  missingCostUnits: number;
  missingCostSkus: string[];
  totalQuantityAvailable: number;
  totalPurchasedInPeriod: number;
  totalSoldInPeriod: number;
  totalReturnedInPeriod: number;
  totalAdjustmentsInPeriod: number;
  totalCostValue: number | null;
  totalRetailValue: number;
  totalInventoryValue: number;
}

export function buildInventoryByItemReport(params: {
  products: Product[];
  productCosts: Record<string, ProductCost>;
  parties: Party[];
  invoices: Invoice[];
  stockAdjustments?: StockAdjustment[];
  isOwner: boolean;
  fromDate?: string;
  toDate?: string;
  search?: string;
  categoryFilter?: string;
  vendorId?: string;
  productId?: string;
  lowStockOnly?: boolean;
}): InventoryByItemReport {
  const {
    products,
    productCosts,
    parties,
    invoices,
    stockAdjustments = [],
    isOwner,
    fromDate = '',
    toDate = '',
    search = '',
    categoryFilter = 'ALL',
    vendorId = '',
    productId = '',
    lowStockOnly = false,
  } = params;

  const { effectiveFrom, effectiveTo } = normalizeBounds(fromDate, toDate);
  const partyNameMap = new Map(parties.map((p) => [p.partyId, p.name]));
  const q = search.trim().toLowerCase();

  // Pre-index active invoices by productId
  const productInvoicesMap = new Map<string, Invoice[]>();
  for (const inv of invoices) {
    if (inv.status === 'voided') continue;
    const seenProducts = new Set<string>();
    for (const it of inv.items) {
      if (seenProducts.has(it.productId)) continue;
      seenProducts.add(it.productId);
      const list = productInvoicesMap.get(it.productId) || [];
      list.push(inv);
      productInvoicesMap.set(it.productId, list);
    }
  }

  // Pre-index permanent stock adjustments by productId
  const productAdjustmentsMap = new Map<string, StockAdjustment[]>();
  for (const adj of stockAdjustments) {
    const list = productAdjustmentsMap.get(adj.productId) || [];
    list.push(adj);
    productAdjustmentsMap.set(adj.productId, list);
  }

  const rows: InventoryByItemRow[] = [];
  let lowStockCount = 0;
  let missingCostCount = 0;
  let missingCostUnits = 0;
  const missingCostSkus: string[] = [];
  let totalQuantityAvailable = 0;
  let totalPurchasedInPeriod = 0;
  let totalSoldInPeriod = 0;
  let totalReturnedInPeriod = 0;
  let totalAdjustmentsInPeriod = 0;
  let totalCostValue = 0;
  let totalRetailValue = 0;

  for (const p of products) {
    if (categoryFilter && categoryFilter !== 'ALL' && p.category !== categoryFilter) continue;
    if (vendorId && p.primaryVendorId !== vendorId) continue;
    if (productId && p.productId !== productId) continue;

    const attrs = extractProductAttributes(p);
    const vendorName = p.primaryVendorId
      ? partyNameMap.get(p.primaryVendorId) || 'Vendor'
      : 'In-House Mfg';

    if (q) {
      const matches =
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        attrs.cleanAlias.toLowerCase().includes(q) ||
        attrs.size.toLowerCase().includes(q) ||
        attrs.color.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        vendorName.toLowerCase().includes(q);
      if (!matches) continue;
    }

    const prodInvoices = (productInvoicesMap.get(p.productId) || []).slice().sort(
      compareInvoicesForStockReplay
    );
    const prodAdjustments = (productAdjustmentsMap.get(p.productId) || [])
      .slice()
      .sort(
        (a, b) =>
          a.date.localeCompare(b.date) || a.adjustmentId.localeCompare(b.adjustmentId)
      );

    let futureDeltaAfterToDate = 0;
    let purchasedQty = 0;
    let soldQty = 0;
    let returnedQty = 0;
    let adjustmentQty = 0;

    for (const inv of prodInvoices) {
      for (const it of inv.items) {
        if (it.productId !== p.productId) continue;
        const delta =
          inv.type === 'PURCHASE' ? it.qty : inv.type === 'RETURN' ? it.qty : -it.qty;

        if (inv.date > effectiveTo) {
          futureDeltaAfterToDate += delta;
        }
        if (inv.date >= effectiveFrom && inv.date <= effectiveTo) {
          if (inv.type === 'PURCHASE') purchasedQty += it.qty;
          else if (inv.type === 'SALE') soldQty += it.qty;
          else if (inv.type === 'RETURN') returnedQty += it.qty;
        }
      }
    }

    for (const adj of prodAdjustments) {
      const diff = Number(adj.difference) || 0;
      if (adj.date > effectiveTo) {
        futureDeltaAfterToDate += diff;
      }
      if (adj.date >= effectiveFrom && adj.date <= effectiveTo) {
        adjustmentQty += diff;
      }
    }

    const stockAsOfToDate = round2(p.stockQty - futureDeltaAfterToDate);
    const isLowStock = stockAsOfToDate <= p.reorderLevel;
    if (lowStockOnly && !isLowStock) continue;

    const roundedAdjQty = round2(adjustmentQty);
    const netMovementInPeriod = round2(purchasedQty - soldQty + returnedQty + roundedAdjQty);
    const openingQtyBeforePeriod = round2(stockAsOfToDate - netMovementInPeriod);

    const liveCostRecord = productCosts[p.productId];
    const liveCost = liveCostRecord?.purchasePrice ?? 0;
    const invoicesUpToToDate = prodInvoices.filter((inv) => inv.date <= effectiveTo);
    const adjustmentsUpToToDate = prodAdjustments.filter((adj) => adj.date <= effectiveTo);
    const unitCostRaw = isOwner
      ? computeHistoricalUnitCostAsOfDate(
          p,
          invoicesUpToToDate,
          prodInvoices,
          effectiveTo,
          liveCost,
          stockAsOfToDate,
          liveCostRecord,
          adjustmentsUpToToDate
        )
      : null;

    const isCostMissing = isOwner ? isProductCostMissing(undefined, unitCostRaw) : false;
    const safeQtyForVal = Math.max(0, stockAsOfToDate);
    const costValueAsOfToDate =
      isOwner && !isCostMissing && unitCostRaw !== null
        ? round2(safeQtyForVal * unitCostRaw)
        : null;
    const retailValueAsOfToDate = round2(safeQtyForVal * p.salePrice);
    const stockValueAsOfToDate = isOwner ? (costValueAsOfToDate ?? 0) : retailValueAsOfToDate;

    if (isLowStock) lowStockCount += 1;
    if (isOwner && isCostMissing && safeQtyForVal > 0) {
      missingCostCount += 1;
      missingCostUnits = round2(missingCostUnits + safeQtyForVal);
      missingCostSkus.push(p.sku);
    }
    totalQuantityAvailable = round2(totalQuantityAvailable + stockAsOfToDate);
    totalPurchasedInPeriod = round2(totalPurchasedInPeriod + purchasedQty);
    totalSoldInPeriod = round2(totalSoldInPeriod + soldQty);
    totalReturnedInPeriod = round2(totalReturnedInPeriod + returnedQty);
    totalAdjustmentsInPeriod = round2(totalAdjustmentsInPeriod + roundedAdjQty);
    if (isOwner && costValueAsOfToDate !== null) {
      totalCostValue = round2(totalCostValue + costValueAsOfToDate);
    }
    totalRetailValue = round2(totalRetailValue + retailValueAsOfToDate);

    rows.push({
      productId: p.productId,
      sku: p.sku,
      name: p.name,
      urduAlias: attrs.cleanAlias,
      category: p.category,
      size: attrs.size,
      color: attrs.color,
      unit: p.unit,
      primaryVendorId: p.primaryVendorId,
      vendorName,
      openingQtyBeforePeriod,
      stockAsOfToDate,
      reorderLevel: p.reorderLevel,
      isLowStock,
      purchasedQtyInPeriod: round2(purchasedQty),
      soldQtyInPeriod: round2(soldQty),
      returnedQtyInPeriod: round2(returnedQty),
      adjustmentQtyInPeriod: roundedAdjQty,
      netMovementInPeriod,
      unitCost: isOwner && !isCostMissing ? unitCostRaw : null,
      isCostMissing,
      salePrice: round2(p.salePrice),
      costValueAsOfToDate,
      retailValueAsOfToDate,
      stockValueAsOfToDate,
    });
  }

  return {
    fromDate,
    toDate,
    rows,
    totalSkus: rows.length,
    lowStockCount,
    missingCostCount,
    missingCostUnits,
    missingCostSkus,
    totalQuantityAvailable,
    totalPurchasedInPeriod,
    totalSoldInPeriod,
    totalReturnedInPeriod,
    totalAdjustmentsInPeriod,
    totalCostValue: isOwner ? totalCostValue : null,
    totalRetailValue,
    totalInventoryValue: isOwner ? totalCostValue : totalRetailValue,
  };
}

// ============================================================
// 2. Inventory by Vendor (FIFO Purchase-Layer Attribution)
// ============================================================

interface StockLayer {
  vendorId: string;
  qty: number;
  unitCost: number;
}

interface ConsumedLayerRecord {
  vendorId: string;
  qty: number;
  unitCost: number;
}

/**
 * Computes remaining stock layers by vendor as of `effectiveTo` using chronological
 * FIFO consumption on sales. Never falsely assigns all stock to the latest vendor
 * when an item was supplied by multiple vendors.
 */
function computeVendorStockLayersForProduct(
  product: Product,
  sortedProductInvoices: Invoice[],
  effectiveTo: string,
  fallbackUnitCost: number,
  sortedProductAdjustments: StockAdjustment[] = []
): StockLayer[] {
  const upToDate = sortedProductInvoices.filter((inv) => inv.date <= effectiveTo);
  const adjustmentsUpToDate = sortedProductAdjustments.filter(
    (adj) => adj.date <= effectiveTo
  );

  let futureDeltaAfterToDate = 0;
  let trackedDeltaUpToToDate = 0;
  let firstPurchasePrice = 0;

  for (const inv of sortedProductInvoices) {
    for (const it of inv.items) {
      if (it.productId !== product.productId) continue;
      const delta =
        inv.type === 'PURCHASE' ? it.qty : inv.type === 'RETURN' ? it.qty : -it.qty;
      if (inv.date > effectiveTo) {
        futureDeltaAfterToDate += delta;
      } else {
        trackedDeltaUpToToDate += delta;
        if (inv.type === 'PURCHASE' && firstPurchasePrice <= 0 && it.unitPrice > 0) {
          firstPurchasePrice = it.unitPrice;
        }
      }
    }
  }

  for (const adj of sortedProductAdjustments) {
    if (adj.date > effectiveTo) {
      futureDeltaAfterToDate += adj.difference;
    } else {
      trackedDeltaUpToToDate += adj.difference;
    }
  }

  const stockAsOfToDate = round2(product.stockQty - futureDeltaAfterToDate);
  const openingStock = round2(stockAsOfToDate - trackedDeltaUpToToDate);
  const baseUnitCost = firstPurchasePrice > 0 ? firstPurchasePrice : fallbackUnitCost;

  const layers: StockLayer[] = [];
  const consumedHistory: ConsumedLayerRecord[] = [];

  if (openingStock > 0) {
    layers.push({
      vendorId: product.primaryVendorId || '',
      qty: openingStock,
      unitCost: baseUnitCost,
    });
  }

  type VendorLayerEvent =
    | { kind: 'INVOICE'; date: string; rank: number; id: string; inv: Invoice }
    | { kind: 'ADJ'; date: string; rank: number; id: string; adj: StockAdjustment };

  const events: VendorLayerEvent[] = [
    ...upToDate.map((inv) => ({
      kind: 'INVOICE' as const,
      date: inv.date,
      rank: getChronologyRankForStock(inv.type),
      id: inv.invoiceId,
      inv,
    })),
    ...adjustmentsUpToDate.map((adj) => ({
      kind: 'ADJ' as const,
      date: adj.date,
      rank: 4,
      id: adj.adjustmentId,
      adj,
    })),
  ].sort(
    (a, b) => a.date.localeCompare(b.date) || a.rank - b.rank || a.id.localeCompare(b.id)
  );

  for (const ev of events) {
    if (ev.kind === 'ADJ') {
      const diff = round2(ev.adj.difference);
      if (diff > 0) {
        layers.push({
          vendorId: product.primaryVendorId || '',
          qty: diff,
          unitCost: baseUnitCost,
        });
      } else if (diff < 0) {
        let toConsume = Math.abs(diff);
        for (const layer of layers) {
          if (toConsume <= 0) break;
          if (layer.qty <= 0) continue;
          const take = Math.min(layer.qty, toConsume);
          layer.qty = round2(layer.qty - take);
          toConsume = round2(toConsume - take);
        }
      }
      continue;
    }

    const inv = ev.inv;
    for (const it of inv.items) {
      if (it.productId !== product.productId) continue;

      if (inv.type === 'PURCHASE') {
        if (it.qty > 0) {
          layers.push({
            vendorId: inv.partyId || product.primaryVendorId || '',
            qty: it.qty,
            unitCost: it.unitPrice > 0 ? it.unitPrice : baseUnitCost,
          });
        }
      } else if (inv.type === 'SALE') {
        let toConsume = it.qty;
        for (const layer of layers) {
          if (toConsume <= 0) break;
          if (layer.qty <= 0) continue;
          const take = Math.min(layer.qty, toConsume);
          layer.qty = round2(layer.qty - take);
          toConsume = round2(toConsume - take);
          consumedHistory.push({
            vendorId: layer.vendorId,
            qty: take,
            unitCost: layer.unitCost,
          });
        }
      } else if (inv.type === 'RETURN') {
        let toRestore = it.qty;
        while (toRestore > 0 && consumedHistory.length > 0) {
          const lastConsumed = consumedHistory[consumedHistory.length - 1];
          const giveBack = Math.min(lastConsumed.qty, toRestore);
          lastConsumed.qty = round2(lastConsumed.qty - giveBack);
          toRestore = round2(toRestore - giveBack);
          if (lastConsumed.qty <= 0) {
            consumedHistory.pop();
          }
          layers.push({
            vendorId: lastConsumed.vendorId,
            qty: giveBack,
            unitCost: lastConsumed.unitCost,
          });
        }
        if (toRestore > 0) {
          layers.push({
            vendorId: product.primaryVendorId || '',
            qty: toRestore,
            unitCost: it.costAtSale > 0 ? it.costAtSale : baseUnitCost,
          });
        }
      }
    }
  }

  return layers.filter((l) => l.qty > 0);
}

export interface InventoryByVendorRow {
  productId: string;
  sku: string;
  name: string;
  category: string;
  size: string;
  color: string;
  unit: string;
  remainingQty: number;
  purchasedInPeriodQty: number;
  purchasedInPeriodValue: number | null;
  unitCost: number | null;
  isCostMissing: boolean;
  salePrice: number;
  totalRemainingValue: number | null;
  totalRetailValue: number;
}

export interface InventoryByVendorReport {
  vendor: Party;
  fromDate: string;
  toDate: string;
  rows: InventoryByVendorRow[];
  totalSkus: number;
  missingCostCount: number;
  missingCostSkus: string[];
  totalRemainingQuantity: number;
  totalPurchasedInPeriodQuantity: number;
  totalPurchasedInPeriodValue: number | null;
  totalRemainingValue: number | null;
  totalRetailValue: number;
}

export function searchVendorsForInventory(
  parties: Party[],
  search: string,
  canManageVendors: boolean
): Party[] {
  return filterVendorsByQuery(parties, search, canManageVendors);
}

export function buildInventoryByVendorReport(params: {
  vendor: Party;
  products: Product[];
  productCosts: Record<string, ProductCost>;
  invoices: Invoice[];
  stockAdjustments?: StockAdjustment[];
  isOwner: boolean;
  fromDate?: string;
  toDate?: string;
  search?: string;
}): InventoryByVendorReport {
  const {
    vendor,
    products,
    productCosts,
    invoices,
    stockAdjustments = [],
    isOwner,
    fromDate = '',
    toDate = '',
    search = '',
  } = params;

  const { effectiveFrom, effectiveTo } = normalizeBounds(fromDate, toDate);
  const q = search.trim().toLowerCase();

  // Pre-group active invoices by productId
  const productInvoicesMap = new Map<string, Invoice[]>();
  for (const inv of invoices) {
    if (inv.status === 'voided') continue;
    const seen = new Set<string>();
    for (const it of inv.items) {
      if (seen.has(it.productId)) continue;
      seen.add(it.productId);
      const list = productInvoicesMap.get(it.productId) || [];
      list.push(inv);
      productInvoicesMap.set(it.productId, list);
    }
  }

  const productAdjustmentsMap = new Map<string, StockAdjustment[]>();
  for (const adj of stockAdjustments) {
    const list = productAdjustmentsMap.get(adj.productId) || [];
    list.push(adj);
    productAdjustmentsMap.set(adj.productId, list);
  }

  const rows: InventoryByVendorRow[] = [];
  let missingCostCount = 0;
  const missingCostSkus: string[] = [];
  let totalRemainingQuantity = 0;
  let totalPurchasedInPeriodQuantity = 0;
  let totalPurchasedInPeriodValue = 0;
  let totalRemainingValue = 0;
  let totalRetailValue = 0;

  for (const p of products) {
    const attrs = extractProductAttributes(p);
    if (q) {
      const matches =
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        attrs.cleanAlias.toLowerCase().includes(q) ||
        attrs.size.toLowerCase().includes(q) ||
        attrs.color.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q);
      if (!matches) continue;
    }

    const sortedProdInvoices = (productInvoicesMap.get(p.productId) || [])
      .slice()
      .sort(compareInvoicesForStockReplay);
    const sortedProdAdjustments = (productAdjustmentsMap.get(p.productId) || [])
      .slice()
      .sort(
        (a, b) =>
          a.date.localeCompare(b.date) || a.adjustmentId.localeCompare(b.adjustmentId)
      );

    const liveCostRecord = productCosts[p.productId];
    const liveCost = liveCostRecord?.purchasePrice ?? 0;
    const layers = computeVendorStockLayersForProduct(
      p,
      sortedProdInvoices,
      effectiveTo,
      liveCost,
      sortedProdAdjustments
    );

    let vendorRemainingQty = 0;
    let vendorRemainingCostVal = 0;
    for (const layer of layers) {
      if (layer.vendorId !== vendor.partyId) continue;
      vendorRemainingQty = round2(vendorRemainingQty + layer.qty);
      vendorRemainingCostVal = round2(vendorRemainingCostVal + layer.qty * layer.unitCost);
    }

    let purchasedInPeriodQty = 0;
    let purchasedInPeriodCostVal = 0;
    let lastVendorPurchasePrice = 0;

    for (const inv of sortedProdInvoices) {
      if (inv.type !== 'PURCHASE' || inv.partyId !== vendor.partyId) continue;
      for (const it of inv.items) {
        if (it.productId !== p.productId) continue;
        if (inv.date <= effectiveTo && it.unitPrice > 0) {
          lastVendorPurchasePrice = it.unitPrice;
        }
        if (inv.date >= effectiveFrom && inv.date <= effectiveTo) {
          purchasedInPeriodQty = round2(purchasedInPeriodQty + it.qty);
          purchasedInPeriodCostVal = round2(purchasedInPeriodCostVal + it.qty * it.unitPrice);
        }
      }
    }

    const hadEverVendorRelationship =
      vendorRemainingQty > 0 ||
      purchasedInPeriodQty > 0 ||
      p.primaryVendorId === vendor.partyId ||
      sortedProdInvoices.some(
        (inv) =>
          inv.type === 'PURCHASE' &&
          inv.partyId === vendor.partyId &&
          inv.date <= effectiveTo
      );

    if (!hadEverVendorRelationship) continue;

    const rawEffectiveUnitCost =
      vendorRemainingQty > 0
        ? round2(vendorRemainingCostVal / vendorRemainingQty)
        : lastVendorPurchasePrice > 0
        ? round2(lastVendorPurchasePrice)
        : round2(liveCost);

    const rowMissingCost = isOwner && rawEffectiveUnitCost <= 0;
    const effectiveUnitCost = isOwner && !rowMissingCost ? rawEffectiveUnitCost : null;
    const effectiveRemainingValue =
      isOwner && !rowMissingCost ? vendorRemainingCostVal : null;

    const retailVal = round2(Math.max(0, vendorRemainingQty) * p.salePrice);

    if (rowMissingCost && vendorRemainingQty > 0) {
      missingCostCount += 1;
      missingCostSkus.push(p.sku);
    }

    totalRemainingQuantity = round2(totalRemainingQuantity + vendorRemainingQty);
    totalPurchasedInPeriodQuantity = round2(totalPurchasedInPeriodQuantity + purchasedInPeriodQty);
    if (isOwner) {
      totalPurchasedInPeriodValue = round2(
        totalPurchasedInPeriodValue + purchasedInPeriodCostVal
      );
      if (effectiveRemainingValue !== null) {
        totalRemainingValue = round2(totalRemainingValue + effectiveRemainingValue);
      }
    }
    totalRetailValue = round2(totalRetailValue + retailVal);

    rows.push({
      productId: p.productId,
      sku: p.sku,
      name: p.name,
      category: p.category,
      size: attrs.size,
      color: attrs.color,
      unit: p.unit,
      remainingQty: vendorRemainingQty,
      purchasedInPeriodQty,
      purchasedInPeriodValue: isOwner ? purchasedInPeriodCostVal : null,
      unitCost: effectiveUnitCost,
      isCostMissing: rowMissingCost,
      salePrice: round2(p.salePrice),
      totalRemainingValue: effectiveRemainingValue,
      totalRetailValue: retailVal,
    });
  }

  return {
    vendor,
    fromDate,
    toDate,
    rows,
    totalSkus: rows.length,
    missingCostCount,
    missingCostSkus,
    totalRemainingQuantity,
    totalPurchasedInPeriodQuantity,
    totalPurchasedInPeriodValue: isOwner ? totalPurchasedInPeriodValue : null,
    totalRemainingValue: isOwner ? totalRemainingValue : null,
    totalRetailValue,
  };
}

// ============================================================
// 3. Best Selling Items Report + Dynamic Written Summary
// ============================================================

export type BestSellingSortBy = 'qty_desc' | 'sales_desc' | 'qty_asc' | 'sales_asc';

export interface BestSellingItemRow {
  rank: number;
  productId: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  grossQtySold: number;
  returnedQty: number;
  totalQtySold: number; // net after returns
  totalSalesValue: number; // net after discounts & returns
  qtySharePct: number;
  salesSharePct: number;
}

export interface BestSellingItemsReport {
  fromDate: string;
  toDate: string;
  sortBy: BestSellingSortBy;
  items: BestSellingItemRow[];
  totalItemsSoldCount: number;
  totalQuantitySold: number;
  totalSalesValue: number;
  topSeller: BestSellingItemRow | null;
  lowestSeller: BestSellingItemRow | null;
  writtenSummary: string;
}

function buildBestSellingWrittenSummary(
  allItemsByQtyDesc: BestSellingItemRow[],
  totalQty: number,
  totalSales: number,
  fromDate: string,
  toDate: string
): string {
  const periodPhrase =
    fromDate && toDate
      ? `between ${fromDate} and ${toDate}`
      : fromDate
      ? `from ${fromDate} onward`
      : toDate
      ? `up to ${toDate}`
      : 'across the selected period';

  if (allItemsByQtyDesc.length === 0 || totalQty <= 0) {
    return `No net active item sales were recorded ${periodPhrase}. Try widening your date range or clearing item filters.`;
  }

  const first = allItemsByQtyDesc[0];
  const sentences: string[] = [
    `During ${periodPhrase}, the best selling item was ${first.name} (${first.sku}) with ${first.totalQtySold} ${first.unit} sold, accounting for ${first.qtySharePct.toFixed(1)}% of total units sold and ${formatAmountPKR(first.totalSalesValue)} (${first.salesSharePct.toFixed(1)}% of total sales value of ${formatAmountPKR(totalSales)}).`,
  ];

  if (allItemsByQtyDesc.length >= 2) {
    const second = allItemsByQtyDesc[1];
    if (allItemsByQtyDesc.length >= 3) {
      const third = allItemsByQtyDesc[2];
      sentences.push(
        `Second place went to ${second.name} with ${second.totalQtySold} ${second.unit} (${second.qtySharePct.toFixed(1)}% of units, ${formatAmountPKR(second.totalSalesValue)}), followed by ${third.name} with ${third.totalQtySold} ${third.unit} (${third.qtySharePct.toFixed(1)}% of units, ${formatAmountPKR(third.totalSalesValue)}).`
      );
    } else {
      sentences.push(
        `Second place went to ${second.name} with ${second.totalQtySold} ${second.unit} sold, representing ${second.qtySharePct.toFixed(1)}% of total volume and ${formatAmountPKR(second.totalSalesValue)}.`
      );
    }
  }

  if (allItemsByQtyDesc.length > 1) {
    const lowest = allItemsByQtyDesc[allItemsByQtyDesc.length - 1];
    sentences.push(
      `The lowest selling active item in this period was ${lowest.name} (${lowest.sku}) with ${lowest.totalQtySold} ${lowest.unit} sold and ${formatAmountPKR(lowest.totalSalesValue)} in net sales.`
    );
  }

  return sentences.join(' ');
}

export function buildBestSellingItemsReport(params: {
  products: Product[];
  invoices: Invoice[];
  fromDate?: string;
  toDate?: string;
  search?: string;
  sortBy?: BestSellingSortBy;
}): BestSellingItemsReport {
  const {
    products,
    invoices,
    fromDate = '',
    toDate = '',
    search = '',
    sortBy = 'qty_desc',
  } = params;

  const { effectiveFrom, effectiveTo } = normalizeBounds(fromDate, toDate);
  const productsMap = new Map(products.map((p) => [p.productId, p]));
  const q = search.trim().toLowerCase();

  const aggMap = new Map<
    string,
    {
      productId: string;
      sku: string;
      name: string;
      category: string;
      unit: string;
      grossQtySold: number;
      returnedQty: number;
      totalQtySold: number;
      totalSalesValue: number;
    }
  >();

  for (const inv of invoices) {
    if (inv.status === 'voided') continue;
    if (inv.date < effectiveFrom || inv.date > effectiveTo) continue;
    if (inv.type !== 'SALE' && inv.type !== 'RETURN') continue;

    const netPerLine = allocateInvoiceLineNetAmounts(inv);
    inv.items.forEach((it, idx) => {
      const prod = productsMap.get(it.productId);
      const existing = aggMap.get(it.productId) || {
        productId: it.productId,
        sku: prod?.sku || it.sku,
        name: prod?.name || it.name,
        category: prod?.category || 'General',
        unit: prod?.unit || it.unit || 'pcs',
        grossQtySold: 0,
        returnedQty: 0,
        totalQtySold: 0,
        totalSalesValue: 0,
      };

      const lineNet = netPerLine[idx] ?? 0;
      if (inv.type === 'SALE') {
        existing.grossQtySold = round2(existing.grossQtySold + it.qty);
        existing.totalQtySold = round2(existing.totalQtySold + it.qty);
        existing.totalSalesValue = round2(existing.totalSalesValue + lineNet);
      } else {
        existing.returnedQty = round2(existing.returnedQty + it.qty);
        existing.totalQtySold = round2(existing.totalQtySold - it.qty);
        existing.totalSalesValue = round2(existing.totalSalesValue - lineNet);
      }
      aggMap.set(it.productId, existing);
    });
  }

  let rawRows = Array.from(aggMap.values()).filter(
    (r) => r.grossQtySold > 0 || r.totalQtySold !== 0 || r.totalSalesValue !== 0
  );

  if (q) {
    rawRows = rawRows.filter((r) => {
      const prod = productsMap.get(r.productId);
      const attrs = prod ? extractProductAttributes(prod) : null;
      return (
        r.name.toLowerCase().includes(q) ||
        r.sku.toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q) ||
        (attrs ? attrs.cleanAlias.toLowerCase().includes(q) : false)
      );
    });
  }

  const totalQuantitySold = round2(
    rawRows.reduce((s, r) => s + r.totalQtySold, 0)
  );
  const totalSalesValue = round2(
    rawRows.reduce((s, r) => s + r.totalSalesValue, 0)
  );

  const enrichedNoRank: BestSellingItemRow[] = rawRows.map((r) => ({
    rank: 0,
    ...r,
    qtySharePct:
      totalQuantitySold > 0 ? round2((r.totalQtySold / totalQuantitySold) * 100) : 0,
    salesSharePct:
      totalSalesValue > 0 ? round2((r.totalSalesValue / totalSalesValue) * 100) : 0,
  }));

  const byQtyDesc = enrichedNoRank
    .slice()
    .sort(
      (a, b) =>
        b.totalQtySold - a.totalQtySold ||
        b.totalSalesValue - a.totalSalesValue ||
        a.name.localeCompare(b.name)
    )
    .map((r, idx) => ({ ...r, rank: idx + 1 }));

  const sorted = enrichedNoRank.slice().sort((a, b) => {
    switch (sortBy) {
      case 'qty_desc':
        return (
          b.totalQtySold - a.totalQtySold ||
          b.totalSalesValue - a.totalSalesValue ||
          a.name.localeCompare(b.name)
        );
      case 'sales_desc':
        return (
          b.totalSalesValue - a.totalSalesValue ||
          b.totalQtySold - a.totalQtySold ||
          a.name.localeCompare(b.name)
        );
      case 'qty_asc':
        return (
          a.totalQtySold - b.totalQtySold ||
          a.totalSalesValue - b.totalSalesValue ||
          a.name.localeCompare(b.name)
        );
      case 'sales_asc':
        return (
          a.totalSalesValue - b.totalSalesValue ||
          a.totalQtySold - b.totalQtySold ||
          a.name.localeCompare(b.name)
        );
    }
  });

  const ranked = sorted.map((r, idx) => ({ ...r, rank: idx + 1 }));
  const topSeller = byQtyDesc[0] || null;
  const lowestSeller = byQtyDesc.length > 0 ? byQtyDesc[byQtyDesc.length - 1] : null;
  const writtenSummary = buildBestSellingWrittenSummary(
    byQtyDesc,
    totalQuantitySold,
    totalSalesValue,
    fromDate,
    toDate
  );

  return {
    fromDate,
    toDate,
    sortBy,
    items: ranked,
    totalItemsSoldCount: ranked.length,
    totalQuantitySold,
    totalSalesValue,
    topSeller,
    lowestSeller,
    writtenSummary,
  };
}

// ============================================================
// 4. Item Profitability Report + Dynamic Written Summary
// ============================================================

export type ProfitabilitySortBy =
  | 'profit_desc'
  | 'profit_asc'
  | 'markup_desc'
  | 'markup_asc'
  | 'margin_desc'
  | 'margin_asc';

export interface ItemProfitabilityRow {
  rank: number;
  productId: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  quantitySold: number;
  netSalesValue: number;
  costOfGoodsSold: number;
  grossProfit: number;
  profitPctOnCost: number | null; // (Gross Profit / COGS) * 100
  grossProfitMarginPct: number | null; // (Gross Profit / Net Sales) * 100
}

export interface ItemProfitabilityReport {
  fromDate: string;
  toDate: string;
  sortBy: ProfitabilitySortBy;
  items: ItemProfitabilityRow[];
  totalItemsCount: number;
  totalQuantitySold: number;
  totalNetSalesValue: number;
  totalCostOfGoodsSold: number;
  totalGrossProfit: number;
  overallProfitPctOnCost: number | null;
  overallGrossProfitMarginPct: number | null;
  highestProfitItem: ItemProfitabilityRow | null;
  lowestProfitItem: ItemProfitabilityRow | null;
  negativeProfitItems: ItemProfitabilityRow[];
  writtenSummary: string;
}

function compareNullableMetric(
  a: number | null,
  b: number | null,
  desc: boolean
): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1; // Always push Unavailable to bottom
  if (b === null) return -1;
  return desc ? b - a : a - b;
}

function buildProfitabilityWrittenSummary(
  byProfitDesc: ItemProfitabilityRow[],
  totalNetSales: number,
  totalCogs: number,
  totalGrossProfit: number,
  overallProfitPctOnCost: number | null,
  overallMarginPct: number | null,
  fromDate: string,
  toDate: string
): string {
  const periodPhrase =
    fromDate && toDate
      ? `between ${fromDate} and ${toDate}`
      : fromDate
      ? `from ${fromDate} onward`
      : toDate
      ? `up to ${toDate}`
      : 'across the selected period';

  if (byProfitDesc.length === 0) {
    return `No active sales were recorded ${periodPhrase} to calculate item profitability.`;
  }

  const top = byProfitDesc[0];
  const markupText =
    overallProfitPctOnCost !== null ? `${overallProfitPctOnCost.toFixed(1)}%` : 'Unavailable';
  const marginText =
    overallMarginPct !== null ? `${overallMarginPct.toFixed(1)}%` : 'Unavailable';

  const sentences: string[] = [
    `During ${periodPhrase}, total net sales across ${byProfitDesc.length} sold item${
      byProfitDesc.length === 1 ? '' : 's'
    } reached ${formatAmountPKR(totalNetSales)} against total cost of goods sold of ${formatAmountPKR(
      totalCogs
    )}, generating a gross profit of ${formatAmountPKR(
      totalGrossProfit
    )} (${markupText} profit on cost and ${marginText} gross profit margin).`,
    `The most profitable item by total gross profit was ${top.name} (${top.sku}), generating ${formatAmountPKR(
      top.grossProfit
    )} (${
      top.profitPctOnCost !== null ? `${top.profitPctOnCost.toFixed(1)}% profit on cost` : 'Unavailable'
    }, ${
      top.grossProfitMarginPct !== null
        ? `${top.grossProfitMarginPct.toFixed(1)}% gross margin`
        : 'Unavailable'
    }).`,
  ];

  const byMarkupDesc = byProfitDesc
    .filter((r) => r.profitPctOnCost !== null)
    .sort((a, b) => (b.profitPctOnCost ?? 0) - (a.profitPctOnCost ?? 0));
  if (byMarkupDesc.length > 0 && byMarkupDesc[0].productId !== top.productId) {
    const bestMarkup = byMarkupDesc[0];
    sentences.push(
      `The highest percentage return on cost came from ${bestMarkup.name} at ${(
        bestMarkup.profitPctOnCost ?? 0
      ).toFixed(1)}% markup (${(bestMarkup.grossProfitMarginPct ?? 0).toFixed(1)}% gross margin).`
    );
  }

  const negativeItems = byProfitDesc.filter((r) => r.grossProfit < 0);
  if (negativeItems.length > 0) {
    const worst = negativeItems[negativeItems.length - 1];
    sentences.push(
      `Attention needed: ${negativeItems.length} item${
        negativeItems.length === 1 ? '' : 's'
      } recorded a negative gross profit, led by ${worst.name} (${formatAmountPKR(worst.grossProfit)}).`
    );
  } else if (byProfitDesc.length > 1) {
    const lowest = byProfitDesc[byProfitDesc.length - 1];
    sentences.push(
      `The lowest gross profit contributor was ${lowest.name} (${lowest.sku}) at ${formatAmountPKR(
        lowest.grossProfit
      )}.`
    );
  }

  return sentences.join(' ');
}

export function buildItemProfitabilityReport(params: {
  products: Product[];
  productCosts: Record<string, ProductCost>;
  invoices: Invoice[];
  fromDate?: string;
  toDate?: string;
  search?: string;
  sortBy?: ProfitabilitySortBy;
}): ItemProfitabilityReport {
  const {
    products,
    productCosts,
    invoices,
    fromDate = '',
    toDate = '',
    search = '',
    sortBy = 'profit_desc',
  } = params;

  const { effectiveFrom, effectiveTo } = normalizeBounds(fromDate, toDate);
  const productsMap = new Map(products.map((p) => [p.productId, p]));
  const q = search.trim().toLowerCase();

  const aggMap = new Map<
    string,
    {
      productId: string;
      sku: string;
      name: string;
      category: string;
      unit: string;
      grossQtySold: number;
      quantitySold: number;
      netSalesValue: number;
      costOfGoodsSold: number;
    }
  >();

  for (const inv of invoices) {
    if (inv.status === 'voided') continue;
    if (inv.date < effectiveFrom || inv.date > effectiveTo) continue;
    if (inv.type !== 'SALE' && inv.type !== 'RETURN') continue;

    const netPerLine = allocateInvoiceLineNetAmounts(inv);
    inv.items.forEach((it, idx) => {
      const prod = productsMap.get(it.productId);
      const existing = aggMap.get(it.productId) || {
        productId: it.productId,
        sku: prod?.sku || it.sku,
        name: prod?.name || it.name,
        category: prod?.category || 'General',
        unit: prod?.unit || it.unit || 'pcs',
        grossQtySold: 0,
        quantitySold: 0,
        netSalesValue: 0,
        costOfGoodsSold: 0,
      };

      const lineNet = netPerLine[idx] ?? 0;
      const unitCostAtSale =
        typeof it.costAtSale === 'number' && Number.isFinite(it.costAtSale)
          ? Math.max(0, it.costAtSale)
          : productCosts[it.productId]?.purchasePrice ?? 0;
      const lineCogs = round2(unitCostAtSale * it.qty);

      if (inv.type === 'SALE') {
        existing.grossQtySold = round2(existing.grossQtySold + it.qty);
        existing.quantitySold = round2(existing.quantitySold + it.qty);
        existing.netSalesValue = round2(existing.netSalesValue + lineNet);
        existing.costOfGoodsSold = round2(existing.costOfGoodsSold + lineCogs);
      } else {
        existing.quantitySold = round2(existing.quantitySold - it.qty);
        existing.netSalesValue = round2(existing.netSalesValue - lineNet);
        existing.costOfGoodsSold = round2(existing.costOfGoodsSold - lineCogs);
      }
      aggMap.set(it.productId, existing);
    });
  }

  let rawRows = Array.from(aggMap.values()).filter(
    (r) =>
      r.grossQtySold > 0 ||
      r.quantitySold !== 0 ||
      r.netSalesValue !== 0 ||
      r.costOfGoodsSold !== 0
  );

  if (q) {
    rawRows = rawRows.filter((r) => {
      const prod = productsMap.get(r.productId);
      const attrs = prod ? extractProductAttributes(prod) : null;
      return (
        r.name.toLowerCase().includes(q) ||
        r.sku.toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q) ||
        (attrs ? attrs.cleanAlias.toLowerCase().includes(q) : false)
      );
    });
  }

  const enrichedNoRank: ItemProfitabilityRow[] = rawRows.map((r) => {
    const netSalesValue = round2(r.netSalesValue);
    const costOfGoodsSold = round2(Math.max(0, r.costOfGoodsSold));
    const grossProfit = round2(netSalesValue - costOfGoodsSold);
    const profitPctOnCost =
      costOfGoodsSold > 0 ? round2((grossProfit / costOfGoodsSold) * 100) : null;
    const grossProfitMarginPct =
      netSalesValue > 0 ? round2((grossProfit / netSalesValue) * 100) : null;

    return {
      rank: 0,
      productId: r.productId,
      sku: r.sku,
      name: r.name,
      category: r.category,
      unit: r.unit,
      quantitySold: r.quantitySold,
      netSalesValue,
      costOfGoodsSold,
      grossProfit,
      profitPctOnCost,
      grossProfitMarginPct,
    };
  });

  const totalQuantitySold = round2(
    enrichedNoRank.reduce((s, r) => s + r.quantitySold, 0)
  );
  const totalNetSalesValue = round2(
    enrichedNoRank.reduce((s, r) => s + r.netSalesValue, 0)
  );
  const totalCostOfGoodsSold = round2(
    enrichedNoRank.reduce((s, r) => s + r.costOfGoodsSold, 0)
  );
  const totalGrossProfit = round2(totalNetSalesValue - totalCostOfGoodsSold);
  const overallProfitPctOnCost =
    totalCostOfGoodsSold > 0
      ? round2((totalGrossProfit / totalCostOfGoodsSold) * 100)
      : null;
  const overallGrossProfitMarginPct =
    totalNetSalesValue > 0
      ? round2((totalGrossProfit / totalNetSalesValue) * 100)
      : null;

  const byProfitDesc = enrichedNoRank
    .slice()
    .sort(
      (a, b) =>
        b.grossProfit - a.grossProfit ||
        b.netSalesValue - a.netSalesValue ||
        a.name.localeCompare(b.name)
    )
    .map((r, idx) => ({ ...r, rank: idx + 1 }));

  const sorted = enrichedNoRank.slice().sort((a, b) => {
    switch (sortBy) {
      case 'profit_desc':
        return (
          b.grossProfit - a.grossProfit ||
          b.netSalesValue - a.netSalesValue ||
          a.name.localeCompare(b.name)
        );
      case 'profit_asc':
        return (
          a.grossProfit - b.grossProfit ||
          a.netSalesValue - b.netSalesValue ||
          a.name.localeCompare(b.name)
        );
      case 'markup_desc':
        return (
          compareNullableMetric(a.profitPctOnCost, b.profitPctOnCost, true) ||
          b.grossProfit - a.grossProfit ||
          a.name.localeCompare(b.name)
        );
      case 'markup_asc':
        return (
          compareNullableMetric(a.profitPctOnCost, b.profitPctOnCost, false) ||
          a.grossProfit - b.grossProfit ||
          a.name.localeCompare(b.name)
        );
      case 'margin_desc':
        return (
          compareNullableMetric(a.grossProfitMarginPct, b.grossProfitMarginPct, true) ||
          b.grossProfit - a.grossProfit ||
          a.name.localeCompare(b.name)
        );
      case 'margin_asc':
        return (
          compareNullableMetric(a.grossProfitMarginPct, b.grossProfitMarginPct, false) ||
          a.grossProfit - b.grossProfit ||
          a.name.localeCompare(b.name)
        );
    }
  });

  const ranked = sorted.map((r, idx) => ({ ...r, rank: idx + 1 }));
  const highestProfitItem = byProfitDesc[0] || null;
  const lowestProfitItem =
    byProfitDesc.length > 0 ? byProfitDesc[byProfitDesc.length - 1] : null;
  const negativeProfitItems = byProfitDesc.filter((r) => r.grossProfit < 0);

  const writtenSummary = buildProfitabilityWrittenSummary(
    byProfitDesc,
    totalNetSalesValue,
    totalCostOfGoodsSold,
    totalGrossProfit,
    overallProfitPctOnCost,
    overallGrossProfitMarginPct,
    fromDate,
    toDate
  );

  return {
    fromDate,
    toDate,
    sortBy,
    items: ranked,
    totalItemsCount: ranked.length,
    totalQuantitySold,
    totalNetSalesValue,
    totalCostOfGoodsSold,
    totalGrossProfit,
    overallProfitPctOnCost,
    overallGrossProfitMarginPct,
    highestProfitItem,
    lowestProfitItem,
    negativeProfitItems,
    writtenSummary,
  };
}
