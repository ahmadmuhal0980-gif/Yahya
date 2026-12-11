import {
  compareLedgerEntriesChronologically,
  computePartyReceivablesAndPayables,
  computeProfitAndLoss,
  getPartyUnledgeredOpeningBalance,
  isProductCostMissing,
} from './accountingEngine';
import type { ProductionBatch } from './productionStore';
import type {
  Expense,
  Invoice,
  LedgerEntry,
  Party,
  Product,
  ProductCost,
} from '../types';

export const BRAND_NAME = 'Yahya Hardware & Kitchen Accessories';
export const BRAND_TAGLINE =
  'Door Locks · Brass Handles · Curtain Brackets · Kitchen Accessories';

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

const ATTR_TAG_REGEX = /\s*\[sz:([^|\]]*)\|cl:([^\]]*)\]\s*$/i;

const KNOWN_FINISHES: Array<[RegExp, string]> = [
  [/\bantique\s+brass\b/i, 'Antique Brass'],
  [/\bsolid\s+brass\b/i, 'Solid Brass'],
  [/\bmatte\s+black\b/i, 'Matte Black'],
  [/\bsatin\s+nickel\b/i, 'Satin Nickel'],
  [/\bbrushed\s+steel\b/i, 'Brushed Steel'],
  [/\bstainless(?:\s+steel)?\b/i, 'Stainless Steel'],
  [/\bss\b/i, 'Stainless Steel'],
  [/\bbrass\b/i, 'Brass'],
  [/\bchrome\b/i, 'Chrome'],
  [/\bcopper\b/i, 'Copper'],
  [/\bbronze\b/i, 'Bronze'],
  [/\bgolden\b/i, 'Golden'],
  [/\bgold\b/i, 'Gold'],
  [/\bsilver\b/i, 'Silver'],
  [/\bblack\b/i, 'Black'],
  [/\bwhite\b/i, 'White'],
  [/\bgrey\b|\bgray\b/i, 'Grey'],
];

const SIZE_REGEX =
  /(\d+(?:\.\d+)?(?:\s*[x×]\s*\d+(?:\.\d+)?)?\s*(?:"|''|inch|inches|in\b|mm\b|cm\b|ft\b|g\b))/i;

export function extractProductAttributes(product: Pick<Product, 'name' | 'urduAlias'>): {
  size: string;
  color: string;
  cleanAlias: string;
} {
  const rawAlias = product.urduAlias || '';
  const tagMatch = rawAlias.match(ATTR_TAG_REGEX);
  const cleanAlias = rawAlias.replace(ATTR_TAG_REGEX, '').trim();

  let size = tagMatch ? tagMatch[1].trim() : '';
  let color = tagMatch ? tagMatch[2].trim() : '';

  const haystack = `${product.name} ${cleanAlias}`;
  if (!size) {
    const m = haystack.match(SIZE_REGEX);
    if (m) size = m[1].replace(/\s+/g, '');
  }
  if (!color) {
    for (const [pattern, label] of KNOWN_FINISHES) {
      if (pattern.test(haystack)) {
        color = label;
        break;
      }
    }
  }

  return {
    size: size || 'Standard',
    color: color || '—',
    cleanAlias,
  };
}

export function encodeProductAttributesInAlias(
  cleanAlias: string,
  size: string,
  color: string
): string {
  const base = cleanAlias.replace(ATTR_TAG_REGEX, '').trim();
  const s = size.replace(/[|\]]/g, '').trim();
  const c = color.replace(/[|\]]/g, '').trim();
  if (!s && !c) return base.slice(0, 120);
  const suffix = ` [sz:${s}|cl:${c}]`;
  const maxBaseLen = Math.max(0, 120 - suffix.length);
  return `${base.slice(0, maxBaseLen).trim()}${suffix}`.trim().slice(0, 120);
}

// 1. Inventory Stock Report
export interface InventoryReportRow {
  productId: string;
  sku: string;
  name: string;
  category: string;
  size: string;
  color: string;
  unit: string;
  vendorId: string;
  vendorName: string;
  stockQty: number;
  reorderLevel: number;
  isLowStock: boolean;
  unitCost: number | null;
  isCostMissing?: boolean;
  salePrice: number;
  costValue: number | null;
  retailValue: number;
  stockValue: number;
}

export interface InventoryStockReport {
  rows: InventoryReportRow[];
  totalSkus: number;
  totalUnits: number;
  lowStockCount: number;
  missingCostCount?: number;
  missingCostSkus?: string[];
  totalCostValue: number | null;
  totalRetailValue: number;
  totalStockValue: number;
}

export function buildInventoryStockReport(params: {
  products: Product[];
  productCosts: Record<string, ProductCost>;
  parties: Party[];
  isOwner: boolean;
  search?: string;
  categoryFilter?: string;
  vendorId?: string;
  productId?: string;
  lowStockOnly?: boolean;
}): InventoryStockReport {
  const {
    products,
    productCosts,
    parties,
    isOwner,
    search = '',
    categoryFilter = 'ALL',
    vendorId = '',
    productId = '',
    lowStockOnly = false,
  } = params;

  const partyNameMap = new Map(parties.map((p) => [p.partyId, p.name]));
  const q = search.trim().toLowerCase();

  const rows: InventoryReportRow[] = [];
  let totalUnits = 0;
  let lowStockCount = 0;
  let missingCostCount = 0;
  const missingCostSkus: string[] = [];
  let totalCostValue = 0;
  let totalRetailValue = 0;

  for (const p of products) {
    if (categoryFilter && categoryFilter !== 'ALL' && p.category !== categoryFilter) continue;
    if (vendorId && p.primaryVendorId !== vendorId) continue;
    if (productId && p.productId !== productId) continue;

    const isLow = p.stockQty <= p.reorderLevel;
    if (lowStockOnly && !isLow) continue;

    const attrs = extractProductSizeAndColor(p);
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

    const qty = round2(p.stockQty);
    const safeQtyForVal = Math.max(0, qty);
    const costRecord = productCosts[p.productId];
    const costMissing = isOwner ? isProductCostMissing(costRecord) : false;
    const rawCost = costRecord?.purchasePrice ?? 0;
    const unitCost = isOwner && !costMissing ? round2(rawCost) : null;
    const costValue =
      isOwner && !costMissing && unitCost !== null ? round2(safeQtyForVal * unitCost) : null;
    const retailValue = round2(safeQtyForVal * p.salePrice);
    const stockValue = isOwner ? (costValue ?? 0) : retailValue;

    totalUnits = round2(totalUnits + qty);
    if (isLow) lowStockCount += 1;
    if (isOwner && costMissing && safeQtyForVal > 0) {
      missingCostCount += 1;
      missingCostSkus.push(p.sku);
    }
    if (isOwner && costValue !== null) totalCostValue = round2(totalCostValue + costValue);
    totalRetailValue = round2(totalRetailValue + retailValue);

    rows.push({
      productId: p.productId,
      sku: p.sku,
      name: p.name,
      category: p.category,
      size: attrs.size,
      color: attrs.color,
      unit: p.unit,
      vendorId: p.primaryVendorId,
      vendorName,
      stockQty: qty,
      reorderLevel: p.reorderLevel,
      isLowStock: isLow,
      unitCost,
      isCostMissing: costMissing,
      salePrice: round2(p.salePrice),
      costValue,
      retailValue,
      stockValue,
    });
  }

  return {
    rows,
    totalSkus: rows.length,
    totalUnits,
    lowStockCount,
    missingCostCount,
    missingCostSkus,
    totalCostValue: isOwner ? totalCostValue : null,
    totalRetailValue,
    totalStockValue: isOwner ? totalCostValue : totalRetailValue,
  };
}

function extractProductSizeAndColor(p: Pick<Product, 'name' | 'urduAlias'>) {
  return extractProductAttributes(p);
}

// 2. Vendor & Customer Ledger Statements
export interface PartySummaryRow {
  partyId: string;
  name: string;
  urduName: string;
  type: Party['type'];
  phone: string;
  city: string;
  openingBeforePeriod: number;
  periodInvoiced: number; // Purchases for vendor, Sales for customer
  periodReturns: number;
  periodPayments: number; // Paid to vendor / Received from customer
  closingBalance: number; // + receivable, - payable
  outstandingAbs: number;
  statusLabel: string;
}

export interface PartyStatementLine {
  entryId: string;
  date: string;
  invoiceNo: string;
  entryType: LedgerEntry['entryType'];
  paymentMethod: LedgerEntry['paymentMethod'];
  notes: string;
  debit: number;
  credit: number;
  runningBalance: number;
}

export interface PartyLedgerReport {
  mode: 'SINGLE' | 'SUMMARY';
  partyKind: 'vendor' | 'customer';
  selectedParty: Party | null;
  openingBalanceBeforePeriod: number;
  statementLines: PartyStatementLine[];
  summaryRows: PartySummaryRow[];
  totals: {
    openingBalance: number;
    totalDebit: number;
    totalCredit: number;
    totalInvoiced: number;
    totalReturns: number;
    totalPayments: number;
    closingBalance: number;
    outstandingBalance: number;
  };
}

export function buildPartyLedgerReport(params: {
  parties: Party[];
  ledgerEntries: LedgerEntry[];
  invoices: Invoice[];
  partyKind: 'vendor' | 'customer';
  selectedPartyId?: string;
  fromDate: string;
  toDate: string;
  productId?: string;
  search?: string;
}): PartyLedgerReport {
  const {
    parties,
    ledgerEntries,
    invoices,
    partyKind,
    selectedPartyId = '',
    fromDate,
    toDate,
    productId = '',
    search = '',
  } = params;

  const q = search.trim().toLowerCase();
  const invoiceMap = new Map(invoices.map((inv) => [inv.invoiceId, inv]));

  const matchesProduct = (entry: LedgerEntry): boolean => {
    if (!productId) return true;
    if (!entry.invoiceId) return false;
    const inv = invoiceMap.get(entry.invoiceId);
    if (!inv) return false;
    return inv.items.some((it) => it.productId === productId);
  };

  const eligibleParties = parties.filter((p) => {
    if (partyKind === 'vendor') return p.type === 'vendor' || p.type === 'both';
    return p.type === 'customer' || p.type === 'both';
  });

  const selectedParty =
    selectedPartyId && selectedPartyId !== 'ALL'
      ? eligibleParties.find((p) => p.partyId === selectedPartyId) || null
      : null;

  if (selectedParty) {
    const allPartyEntries = ledgerEntries
      .filter((e) => e.partyId === selectedParty.partyId)
      .slice()
      .sort(compareLedgerEntriesChronologically);

    const unledgeredOpening =
      allPartyEntries.length === 0
        ? round2(selectedParty.currentBalance)
        : getPartyUnledgeredOpeningBalance(selectedParty, allPartyEntries);

    let openingBeforePeriod = unledgeredOpening;
    const periodEntries: LedgerEntry[] = [];

    for (const e of allPartyEntries) {
      if (e.date < fromDate) {
        openingBeforePeriod = round2(openingBeforePeriod + e.debit - e.credit);
      } else if (e.date <= toDate) {
        periodEntries.push(e);
      }
    }

    const filteredPeriod = periodEntries.filter((e) => {
      if (!matchesProduct(e)) return false;
      if (!q) return true;
      return (
        e.notes.toLowerCase().includes(q) ||
        e.invoiceNo.toLowerCase().includes(q) ||
        e.entryType.toLowerCase().includes(q) ||
        e.paymentMethod.toLowerCase().includes(q)
      );
    });

    let running = openingBeforePeriod;
    let totalDebit = 0;
    let totalCredit = 0;
    let totalInvoiced = 0;
    let totalReturns = 0;
    let totalPayments = 0;

    const statementLines: PartyStatementLine[] = filteredPeriod.map((e) => {
      running = round2(running + e.debit - e.credit);
      totalDebit = round2(totalDebit + e.debit);
      totalCredit = round2(totalCredit + e.credit);

      const isVoidAdjustment = e.entryId.startsWith('ldg_void_');
      const linkedInv = e.invoiceId ? invoiceMap.get(e.invoiceId) : undefined;

      if (partyKind === 'vendor') {
        if (e.entryType === 'INVOICE_PURCHASE') totalInvoiced = round2(totalInvoiced + e.credit);
        if (
          e.entryType === 'PAYMENT_MADE' &&
          !isVoidAdjustment &&
          linkedInv?.type !== 'RETURN'
        ) {
          totalPayments = round2(totalPayments + e.debit);
        }
      } else {
        if (e.entryType === 'INVOICE_SALE') totalInvoiced = round2(totalInvoiced + e.debit);
        if (e.entryType === 'INVOICE_RETURN' && !isVoidAdjustment) {
          totalReturns = round2(totalReturns + e.credit);
        }
        if (e.entryType === 'PAYMENT_RECEIVED' && !isVoidAdjustment) {
          totalPayments = round2(totalPayments + e.credit);
        }
      }

      return {
        entryId: e.entryId,
        date: e.date,
        invoiceNo: e.invoiceNo,
        entryType: e.entryType,
        paymentMethod: e.paymentMethod,
        notes: e.notes,
        debit: e.debit,
        credit: e.credit,
        runningBalance: running,
      };
    });

    const outstandingBalance =
      partyKind === 'vendor'
        ? round2(Math.max(0, -running))
        : round2(Math.max(0, running));

    return {
      mode: 'SINGLE',
      partyKind,
      selectedParty,
      openingBalanceBeforePeriod: openingBeforePeriod,
      statementLines,
      summaryRows: [],
      totals: {
        openingBalance: openingBeforePeriod,
        totalDebit,
        totalCredit,
        totalInvoiced,
        totalReturns,
        totalPayments,
        closingBalance: running,
        outstandingBalance,
      },
    };
  }

  // Consolidated Summary across all Vendors or Customers
  const summaryRows: PartySummaryRow[] = [];
  let sumOpening = 0;
  let sumInvoiced = 0;
  let sumReturns = 0;
  let sumPayments = 0;
  let sumClosing = 0;
  let sumOutstanding = 0;

  for (const p of eligibleParties) {
    if (q) {
      const m =
        p.name.toLowerCase().includes(q) ||
        p.urduName.toLowerCase().includes(q) ||
        p.phone.toLowerCase().includes(q) ||
        p.city.toLowerCase().includes(q);
      if (!m) continue;
    }

    const partyEntries = ledgerEntries
      .filter((e) => e.partyId === p.partyId)
      .slice()
      .sort(compareLedgerEntriesChronologically);
    if (productId) {
      const hasProductActivity = partyEntries.some(
        (e) => e.date >= fromDate && e.date <= toDate && matchesProduct(e)
      );
      if (!hasProductActivity) continue;
    }

    const unledgeredOpening =
      partyEntries.length === 0
        ? round2(p.currentBalance)
        : getPartyUnledgeredOpeningBalance(p, partyEntries);

    let openingBeforePeriod = unledgeredOpening;
    let periodInvoiced = 0;
    let periodReturns = 0;
    let periodPayments = 0;
    let closingBalance = unledgeredOpening;

    for (const e of partyEntries) {
      const isVoidAdjustment = e.entryId.startsWith('ldg_void_');
      const linkedInv = e.invoiceId ? invoiceMap.get(e.invoiceId) : undefined;

      if (e.date <= toDate) {
        closingBalance = round2(closingBalance + e.debit - e.credit);
      }
      if (e.date < fromDate) {
        openingBeforePeriod = round2(openingBeforePeriod + e.debit - e.credit);
      } else if (e.date <= toDate && matchesProduct(e)) {
        if (partyKind === 'vendor') {
          if (e.entryType === 'INVOICE_PURCHASE') periodInvoiced = round2(periodInvoiced + e.credit);
          if (
            e.entryType === 'PAYMENT_MADE' &&
            !isVoidAdjustment &&
            linkedInv?.type !== 'RETURN'
          ) {
            periodPayments = round2(periodPayments + e.debit);
          }
        } else {
          if (e.entryType === 'INVOICE_SALE') periodInvoiced = round2(periodInvoiced + e.debit);
          if (e.entryType === 'INVOICE_RETURN' && !isVoidAdjustment) {
            periodReturns = round2(periodReturns + e.credit);
          }
          if (e.entryType === 'PAYMENT_RECEIVED' && !isVoidAdjustment) {
            periodPayments = round2(periodPayments + e.credit);
          }
        }
      }
    }

    const outstandingAbs = round2(Math.abs(closingBalance));
    const statusLabel =
      closingBalance > 0
        ? 'Receivable (Dr)'
        : closingBalance < 0
        ? 'Payable (Cr)'
        : 'Settled';

    sumOpening = round2(sumOpening + openingBeforePeriod);
    sumInvoiced = round2(sumInvoiced + periodInvoiced);
    sumReturns = round2(sumReturns + periodReturns);
    sumPayments = round2(sumPayments + periodPayments);
    sumClosing = round2(sumClosing + closingBalance);
    sumOutstanding = round2(
      sumOutstanding +
        (partyKind === 'vendor'
          ? Math.max(0, -closingBalance)
          : Math.max(0, closingBalance))
    );

    summaryRows.push({
      partyId: p.partyId,
      name: p.name,
      urduName: p.urduName,
      type: p.type,
      phone: p.phone,
      city: p.city,
      openingBeforePeriod,
      periodInvoiced,
      periodReturns,
      periodPayments,
      closingBalance,
      outstandingAbs,
      statusLabel,
    });
  }

  return {
    mode: 'SUMMARY',
    partyKind,
    selectedParty: null,
    openingBalanceBeforePeriod: sumOpening,
    statementLines: [],
    summaryRows,
    totals: {
      openingBalance: sumOpening,
      totalDebit: partyKind === 'vendor' ? sumPayments : sumInvoiced,
      totalCredit: partyKind === 'vendor' ? sumInvoiced : sumPayments,
      totalInvoiced: sumInvoiced,
      totalReturns: sumReturns,
      totalPayments: sumPayments,
      closingBalance: sumClosing,
      outstandingBalance: sumOutstanding,
    },
  };
}

// 3. Purchase Reports
export interface PurchaseReportRow {
  invoiceId: string;
  invoiceNo: string;
  date: string;
  vendorId: string;
  vendorName: string;
  itemSummary: string;
  totalQty: number;
  paymentMethod: Invoice['paymentMethod'];
  status: Invoice['status'];
  subtotal: number;
  discount: number;
  netTotal: number;
  amountPaid: number;
  balancePayable: number;
}

export interface PurchaseReport {
  rows: PurchaseReportRow[];
  billCount: number;
  totalUnits: number;
  subtotal: number;
  discount: number;
  netTotal: number;
  amountPaid: number;
  balancePayable: number;
}

export function buildPurchaseReport(params: {
  invoices: Invoice[];
  fromDate: string;
  toDate: string;
  vendorId?: string;
  productId?: string;
  search?: string;
  includeVoided?: boolean;
}): PurchaseReport {
  const {
    invoices,
    fromDate,
    toDate,
    vendorId = '',
    productId = '',
    search = '',
    includeVoided = false,
  } = params;

  const q = search.trim().toLowerCase();
  const rows: PurchaseReportRow[] = [];
  let totalUnits = 0;
  let subtotal = 0;
  let discount = 0;
  let netTotal = 0;
  let amountPaid = 0;
  let balancePayable = 0;

  for (const inv of invoices) {
    if (inv.type !== 'PURCHASE') continue;
    if (!includeVoided && inv.status === 'voided') continue;
    if (inv.date < fromDate || inv.date > toDate) continue;
    if (vendorId && inv.partyId !== vendorId) continue;

    const matchingItems = productId
      ? inv.items.filter((it) => it.productId === productId)
      : inv.items;

    if (productId && matchingItems.length === 0) continue;

    if (q) {
      const m =
        inv.invoiceNo.toLowerCase().includes(q) ||
        inv.partyName.toLowerCase().includes(q) ||
        inv.notes.toLowerCase().includes(q) ||
        inv.items.some(
          (it) => it.name.toLowerCase().includes(q) || it.sku.toLowerCase().includes(q)
        );
      if (!m) continue;
    }

    const rowQty = round2(matchingItems.reduce((s, it) => s + it.qty, 0));
    const itemSummary = matchingItems
      .map((it) => `${it.name} (${it.qty} ${it.unit})`)
      .join(', ');

    const rowNet = productId
      ? round2(matchingItems.reduce((s, it) => s + it.lineTotal, 0))
      : round2(inv.netTotal);
    const rowSubtotal = productId ? rowNet : round2(inv.subtotal);
    const rowDiscount = productId ? 0 : round2(inv.discount);
    const rowPaid = productId
      ? inv.netTotal > 0
        ? round2((rowNet / inv.netTotal) * inv.amountPaid)
        : 0
      : round2(inv.amountPaid);
    const rowBal = round2(Math.max(0, rowNet - rowPaid));

    if (inv.status === 'active') {
      totalUnits = round2(totalUnits + rowQty);
      subtotal = round2(subtotal + rowSubtotal);
      discount = round2(discount + rowDiscount);
      netTotal = round2(netTotal + rowNet);
      amountPaid = round2(amountPaid + rowPaid);
      balancePayable = round2(balancePayable + rowBal);
    }

    rows.push({
      invoiceId: inv.invoiceId,
      invoiceNo: inv.invoiceNo,
      date: inv.date,
      vendorId: inv.partyId,
      vendorName: inv.partyName,
      itemSummary,
      totalQty: rowQty,
      paymentMethod: inv.paymentMethod,
      status: inv.status,
      subtotal: rowSubtotal,
      discount: rowDiscount,
      netTotal: rowNet,
      amountPaid: rowPaid,
      balancePayable: rowBal,
    });
  }

  return {
    rows,
    billCount: rows.length,
    totalUnits,
    subtotal,
    discount,
    netTotal,
    amountPaid,
    balancePayable,
  };
}

// 4. Manufacturing & Production Report
export interface ManufacturingSkuRow {
  productId: string;
  sku: string;
  name: string;
  size: string;
  color: string;
  unit: string;
  sourceLabel: string;
  isInHouse: boolean;
  batchProducedQty: number;
  purchasedQty: number;
  soldQty: number;
  returnedQty: number;
  currentStock: number;
  reorderLevel: number;
  suggestedToProduce: number;
  unitCost: number | null;
  isCostMissing?: boolean;
  stockValue: number | null;
}

export interface ManufacturingReport {
  skuRows: ManufacturingSkuRow[];
  batches: ProductionBatch[];
  workshopExpenses: Expense[];
  totals: {
    skuCount: number;
    inHouseSkuCount: number;
    totalBatchProduced: number;
    totalPurchasedQty: number;
    totalSoldQty: number;
    totalCurrentStock: number;
    totalSuggestedToProduce: number;
    totalWorkshopExpense: number | null;
    totalStockValue: number | null;
    overheadPerSoldUnit: number | null;
  };
}

export function buildManufacturingReport(params: {
  products: Product[];
  productCosts: Record<string, ProductCost>;
  invoices: Invoice[];
  expenses: Expense[];
  parties: Party[];
  batches: ProductionBatch[];
  isOwner: boolean;
  fromDate: string;
  toDate: string;
  productId?: string;
  vendorId?: string;
  search?: string;
  inHouseOnly?: boolean;
}): ManufacturingReport {
  const {
    products,
    productCosts,
    invoices,
    expenses,
    parties,
    batches,
    isOwner,
    fromDate,
    toDate,
    productId = '',
    vendorId = '',
    search = '',
    inHouseOnly = false,
  } = params;

  const q = search.trim().toLowerCase();
  const partyMap = new Map(parties.map((p) => [p.partyId, p.name]));

  const purchasedByProd = new Map<string, number>();
  const soldByProd = new Map<string, number>();
  const returnedByProd = new Map<string, number>();
  const batchByProd = new Map<string, number>();

  for (const inv of invoices) {
    if (inv.status === 'voided') continue;
    if (inv.date < fromDate || inv.date > toDate) continue;
    for (const it of inv.items) {
      if (inv.type === 'PURCHASE') {
        purchasedByProd.set(it.productId, round2((purchasedByProd.get(it.productId) || 0) + it.qty));
      } else if (inv.type === 'SALE') {
        soldByProd.set(it.productId, round2((soldByProd.get(it.productId) || 0) + it.qty));
      } else if (inv.type === 'RETURN') {
        returnedByProd.set(it.productId, round2((returnedByProd.get(it.productId) || 0) + it.qty));
      }
    }
  }

  const filteredBatches = batches.filter((b) => {
    if (b.date < fromDate || b.date > toDate) return false;
    if (productId && b.productId !== productId) return false;
    if (q) {
      const m =
        b.productName.toLowerCase().includes(q) ||
        b.sku.toLowerCase().includes(q) ||
        b.operatorOrShift.toLowerCase().includes(q) ||
        b.rawMaterialNotes.toLowerCase().includes(q);
      if (!m) return false;
    }
    return true;
  });

  for (const b of filteredBatches) {
    batchByProd.set(b.productId, round2((batchByProd.get(b.productId) || 0) + b.qtyProduced));
  }

  const skuRows: ManufacturingSkuRow[] = [];
  let inHouseSkuCount = 0;
  let totalBatchProduced = 0;
  let totalPurchasedQty = 0;
  let totalSoldQty = 0;
  let totalCurrentStock = 0;
  let totalSuggestedToProduce = 0;
  let totalStockValue = 0;

  for (const p of products) {
    const isInHouse = !p.primaryVendorId;
    if (inHouseOnly && !isInHouse) continue;
    if (vendorId && p.primaryVendorId !== vendorId) continue;
    if (productId && p.productId !== productId) continue;

    const attrs = extractProductAttributes(p);
    const sourceLabel = p.primaryVendorId
      ? partyMap.get(p.primaryVendorId) || 'External Vendor'
      : 'In-House Mfg';

    if (q) {
      const m =
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        attrs.color.toLowerCase().includes(q) ||
        attrs.size.toLowerCase().includes(q) ||
        sourceLabel.toLowerCase().includes(q);
      if (!m) continue;
    }

    const batchProducedQty = batchByProd.get(p.productId) || 0;
    const purchasedQty = purchasedByProd.get(p.productId) || 0;
    const soldQty = soldByProd.get(p.productId) || 0;
    const returnedQty = returnedByProd.get(p.productId) || 0;
    const currentStock = round2(p.stockQty);
    const suggestedToProduce =
      currentStock <= p.reorderLevel
        ? round2(Math.max(0, p.reorderLevel * 2 - currentStock))
        : 0;

    const costRec = productCosts[p.productId];
    const costMissing = isOwner ? isProductCostMissing(costRec) : false;
    const unitCost = isOwner && !costMissing ? round2(costRec?.purchasePrice ?? 0) : null;
    const stockValue =
      isOwner && !costMissing && unitCost !== null
        ? round2(Math.max(0, currentStock) * unitCost)
        : null;

    if (isInHouse) inHouseSkuCount += 1;
    totalBatchProduced = round2(totalBatchProduced + batchProducedQty);
    totalPurchasedQty = round2(totalPurchasedQty + purchasedQty);
    totalSoldQty = round2(totalSoldQty + soldQty);
    totalCurrentStock = round2(totalCurrentStock + currentStock);
    totalSuggestedToProduce = round2(totalSuggestedToProduce + suggestedToProduce);
    if (isOwner && stockValue !== null) {
      totalStockValue = round2(totalStockValue + stockValue);
    }

    skuRows.push({
      productId: p.productId,
      sku: p.sku,
      name: p.name,
      size: attrs.size,
      color: attrs.color,
      unit: p.unit,
      sourceLabel,
      isInHouse,
      batchProducedQty,
      purchasedQty,
      soldQty,
      returnedQty,
      currentStock,
      reorderLevel: p.reorderLevel,
      suggestedToProduce,
      unitCost,
      isCostMissing: costMissing,
      stockValue,
    });
  }

  const workshopCategories = new Set([
    'Factory Labour',
    'Electricity',
    'Maintenance',
    'Freight/Bilty',
  ]);
  const workshopExpenses = isOwner
    ? expenses.filter(
        (e) =>
          e.date >= fromDate &&
          e.date <= toDate &&
          workshopCategories.has(e.category) &&
          (!q ||
            e.category.toLowerCase().includes(q) ||
            e.notes.toLowerCase().includes(q))
      )
    : [];

  const totalWorkshopExpense = isOwner
    ? round2(workshopExpenses.reduce((s, e) => s + e.amount, 0))
    : null;
  const overheadPerSoldUnit =
    isOwner && totalWorkshopExpense !== null && totalSoldQty > 0
      ? round2(totalWorkshopExpense / totalSoldQty)
      : isOwner
      ? 0
      : null;

  return {
    skuRows,
    batches: filteredBatches,
    workshopExpenses,
    totals: {
      skuCount: skuRows.length,
      inHouseSkuCount,
      totalBatchProduced,
      totalPurchasedQty,
      totalSoldQty,
      totalCurrentStock,
      totalSuggestedToProduce,
      totalWorkshopExpense,
      totalStockValue: isOwner ? totalStockValue : null,
      overheadPerSoldUnit,
    },
  };
}

// 5. Cash Book Report (Owner-Only)
export interface CashBookRow {
  id: string;
  date: string;
  refNo: string;
  particulars: string;
  partyName: string;
  paymentMethod: 'Cash' | 'Bank/JazzCash';
  category: 'Receipt' | 'Payout' | 'Expense';
  inflow: number;
  outflow: number;
  runningBalance: number;
}

export interface CashBookReport {
  rows: CashBookRow[];
  openingCash: number;
  openingBank: number;
  openingTotal: number;
  totalInflow: number;
  totalOutflow: number;
  closingCash: number;
  closingBank: number;
  closingTotal: number;
}

function collectCashEvents(params: {
  invoices: Invoice[];
  ledgerEntries: LedgerEntry[];
  expenses: Expense[];
}) {
  const voidedInvoiceIds = new Set(
    params.invoices.filter((i) => i.status === 'voided').map((i) => i.invoiceId)
  );
  const invoiceMap = new Map(params.invoices.map((i) => [i.invoiceId, i]));

  type RawEvent = Omit<CashBookRow, 'runningBalance'> & {
    partyId: string;
    productIds: string[];
  };

  const events: RawEvent[] = [];

  for (const e of params.ledgerEntries) {
    if (e.paymentMethod !== 'Cash' && e.paymentMethod !== 'Bank/JazzCash') continue;
    if (e.invoiceId && voidedInvoiceIds.has(e.invoiceId)) continue;

    const linkedInv = e.invoiceId ? invoiceMap.get(e.invoiceId) : undefined;
    const productIds = linkedInv ? linkedInv.items.map((it) => it.productId) : [];

    if (e.entryType === 'PAYMENT_RECEIVED' && e.credit > 0) {
      events.push({
        id: e.entryId,
        date: e.date,
        refNo: e.invoiceNo || 'RCPT',
        particulars: e.notes || `Receipt from ${e.partyName}`,
        partyName: e.partyName,
        partyId: e.partyId,
        productIds,
        paymentMethod: e.paymentMethod,
        category: 'Receipt',
        inflow: round2(e.credit),
        outflow: 0,
      });
    } else if (e.entryType === 'PAYMENT_MADE' && e.debit > 0) {
      events.push({
        id: e.entryId,
        date: e.date,
        refNo: e.invoiceNo || 'PAY',
        particulars: e.notes || `Payment to ${e.partyName}`,
        partyName: e.partyName,
        partyId: e.partyId,
        productIds,
        paymentMethod: e.paymentMethod,
        category: 'Payout',
        inflow: 0,
        outflow: round2(e.debit),
      });
    }
  }

  for (const exp of params.expenses) {
    events.push({
      id: exp.expenseId,
      date: exp.date,
      refNo: 'EXP',
      particulars: `${exp.category}${exp.notes ? ` · ${exp.notes}` : ''}`,
      partyName: 'Shop / Factory Overhead',
      partyId: '',
      productIds: [],
      paymentMethod: exp.paymentMethod,
      category: 'Expense',
      inflow: 0,
      outflow: round2(exp.amount),
    });
  }

  events.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  return events;
}

export function buildCashBookReport(params: {
  invoices: Invoice[];
  ledgerEntries: LedgerEntry[];
  expenses: Expense[];
  fromDate: string;
  toDate: string;
  partyId?: string;
  productId?: string;
  paymentMethodFilter?: 'ALL' | 'Cash' | 'Bank/JazzCash';
  search?: string;
}): CashBookReport {
  const {
    invoices,
    ledgerEntries,
    expenses,
    fromDate,
    toDate,
    partyId = '',
    productId = '',
    paymentMethodFilter = 'ALL',
    search = '',
  } = params;

  const q = search.trim().toLowerCase();
  const events = collectCashEvents({ invoices, ledgerEntries, expenses });

  let openingCash = 0;
  let openingBank = 0;

  const periodEvents: typeof events = [];

  for (const ev of events) {
    if (paymentMethodFilter !== 'ALL' && ev.paymentMethod !== paymentMethodFilter) continue;
    if (partyId && ev.partyId !== partyId) continue;
    if (productId && !ev.productIds.includes(productId)) continue;

    if (ev.date < fromDate) {
      const net = ev.inflow - ev.outflow;
      if (ev.paymentMethod === 'Cash') openingCash = round2(openingCash + net);
      else openingBank = round2(openingBank + net);
    } else if (ev.date <= toDate) {
      if (q) {
        const m =
          ev.particulars.toLowerCase().includes(q) ||
          ev.partyName.toLowerCase().includes(q) ||
          ev.refNo.toLowerCase().includes(q) ||
          ev.paymentMethod.toLowerCase().includes(q);
        if (!m) continue;
      }
      periodEvents.push(ev);
    }
  }

  const openingTotal = round2(openingCash + openingBank);
  let running = openingTotal;
  let totalInflow = 0;
  let totalOutflow = 0;
  let closingCash = openingCash;
  let closingBank = openingBank;

  const rows: CashBookRow[] = periodEvents.map((ev) => {
    const net = ev.inflow - ev.outflow;
    running = round2(running + net);
    totalInflow = round2(totalInflow + ev.inflow);
    totalOutflow = round2(totalOutflow + ev.outflow);
    if (ev.paymentMethod === 'Cash') closingCash = round2(closingCash + net);
    else closingBank = round2(closingBank + net);

    return {
      id: ev.id,
      date: ev.date,
      refNo: ev.refNo,
      particulars: ev.particulars,
      partyName: ev.partyName,
      paymentMethod: ev.paymentMethod,
      category: ev.category,
      inflow: ev.inflow,
      outflow: ev.outflow,
      runningBalance: running,
    };
  });

  return {
    rows,
    openingCash,
    openingBank,
    openingTotal,
    totalInflow,
    totalOutflow,
    closingCash,
    closingBank,
    closingTotal: round2(closingCash + closingBank),
  };
}

// 6. Balance Sheet Report (Owner-Only)
export interface BalanceSheetReport {
  asOfDate: string;
  assets: {
    cashInHand: number;
    bankJazzCash: number;
    accountsReceivable: number;
    vendorAdvances: number;
    inventoryValuation: number;
    totalAssets: number;
  };
  liabilities: {
    accountsPayable: number;
    customerCredits: number;
    cashOverdraft: number;
    totalLiabilities: number;
  };
  equity: {
    netProfitToDate: number;
    openingCapitalAndReserves: number;
    totalEquity: number;
  };
  totalLiabilitiesAndEquity: number;
  missingCostCount?: number;
  missingCostSkus?: string[];
}

export function buildBalanceSheetReport(params: {
  parties: Party[];
  products: Product[];
  productCosts: Record<string, ProductCost>;
  invoices: Invoice[];
  ledgerEntries: LedgerEntry[];
  expenses: Expense[];
  asOfDate: string;
}): BalanceSheetReport {
  const { parties, products, productCosts, invoices, ledgerEntries, expenses, asOfDate } =
    params;

  // Cash & Bank balances up to asOfDate
  const cashReport = buildCashBookReport({
    invoices,
    ledgerEntries,
    expenses,
    fromDate: '2000-01-01',
    toDate: asOfDate,
  });

  const rawCash = cashReport.closingCash;
  const rawBank = cashReport.closingBank;
  const cashInHand = round2(Math.max(0, rawCash));
  const bankJazzCash = round2(Math.max(0, rawBank));
  const cashOverdraft = round2(
    Math.max(0, -rawCash) + Math.max(0, -rawBank)
  );

  // Party Receivables & Payables computed strictly by party.type from reconciled ledger <= asOfDate
  const partyBalances = computePartyReceivablesAndPayables(parties, ledgerEntries, asOfDate);
  const accountsReceivable = partyBalances.customerReceivables;
  const vendorAdvances = partyBalances.vendorAdvances;
  const accountsPayable = partyBalances.vendorPayables;
  const customerCredits = partyBalances.customerCredits;

  let inventoryValuationRaw = 0;
  let missingCostCount = 0;
  const missingCostSkus: string[] = [];
  for (const p of products) {
    const safeQty = Math.max(0, p.stockQty);
    const costRec = productCosts[p.productId];
    if (isProductCostMissing(costRec)) {
      if (safeQty > 0) {
        missingCostCount += 1;
        missingCostSkus.push(p.sku);
      }
      continue;
    }
    inventoryValuationRaw += safeQty * (costRec?.purchasePrice ?? 0);
  }
  const inventoryValuation = round2(inventoryValuationRaw);

  const totalAssets = round2(
    cashInHand + bankJazzCash + accountsReceivable + vendorAdvances + inventoryValuation
  );
  const totalLiabilities = round2(accountsPayable + customerCredits + cashOverdraft);

  const pnlToDate = computeProfitAndLoss(
    invoices,
    expenses,
    productCosts,
    '2000-01-01',
    asOfDate
  );
  const netProfitToDate = round2(pnlToDate.netProfit);
  const totalEquity = round2(totalAssets - totalLiabilities);
  const openingCapitalAndReserves = round2(totalEquity - netProfitToDate);

  return {
    asOfDate,
    assets: {
      cashInHand,
      bankJazzCash,
      accountsReceivable,
      vendorAdvances,
      inventoryValuation,
      totalAssets,
    },
    liabilities: {
      accountsPayable,
      customerCredits,
      cashOverdraft,
      totalLiabilities,
    },
    equity: {
      netProfitToDate,
      openingCapitalAndReserves,
      totalEquity,
    },
    totalLiabilitiesAndEquity: round2(totalLiabilities + totalEquity),
    missingCostCount,
    missingCostSkus,
  };
}
