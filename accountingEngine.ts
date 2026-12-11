import type {
  Expense,
  ExpenseCategory,
  Invoice,
  InvoiceItem,
  InvoiceType,
  LedgerEntry,
  LedgerEntryType,
  Party,
  PartyType,
  PaymentMethod,
  Product,
  ProductCost,
  UserRole,
} from '../types';
import { HUB_ID, isOwnerRole, isRepresentativeRole } from '../types';

export function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function cleanStr(val: string, maxLen: number): string {
  return val.trim().slice(0, maxLen);
}

export function todayISO(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatPKR(amount: number): string {
  const abs = Math.abs(Math.round(amount));
  const formatted = abs.toLocaleString('en-PK');
  return amount < 0 ? `-Rs ${formatted}` : `Rs ${formatted}`;
}

export function sanitizeIdempotencyKey(rawKey?: string): string {
  const cleaned = (rawKey || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  if (cleaned.length >= 8) return cleaned;
  const rand = Math.random().toString(36).slice(2, 10);
  return `${Date.now()}_${rand}`;
}

export function buildDeterministicInvoiceIds(idempotencyKey: string): {
  invoiceId: string;
  primaryEntryId: string;
  secondaryEntryId: string;
} {
  const key = sanitizeIdempotencyKey(idempotencyKey);
  return {
    invoiceId: `inv_${key}`.slice(0, 128),
    primaryEntryId: `ldg_${key}_1`.slice(0, 128),
    secondaryEntryId: `ldg_${key}_2`.slice(0, 128),
  };
}

export function isProductCostMissing(
  cost?: Pick<ProductCost, 'purchasePrice' | 'lastPurchaseDate'> | null,
  resolvedUnitCost?: number | null
): boolean {
  if (resolvedUnitCost !== undefined) {
    return resolvedUnitCost === null || !Number.isFinite(resolvedUnitCost) || resolvedUnitCost <= 0;
  }
  if (!cost) return true;
  const price = Number(cost.purchasePrice);
  return !Number.isFinite(price) || price <= 0;
}

export interface ProductCostSavePlan {
  operation: 'create' | 'update' | 'skip';
  purchasePrice: number;
  lastPurchaseDate: string;
}

export function buildProductCostSavePlan(params: {
  isEdit: boolean;
  canEditCost: boolean;
  purchasePriceInput?: number;
  existingCost?: ProductCost;
  today: string;
}): ProductCostSavePlan {
  const { isEdit, canEditCost, purchasePriceInput, existingCost, today } = params;

  if (!isEdit) {
    if (!canEditCost) {
      // Representative-created SKU gets a valid baseline cost doc flagged as uninitialized (0 + empty date)
      // while strictly preventing representatives from entering/editing cost values.
      return {
        operation: 'create',
        purchasePrice: 0,
        lastPurchaseDate: '',
      };
    }
    const entered = Math.max(0, round2(Number(purchasePriceInput) || 0));
    return {
      operation: 'create',
      purchasePrice: entered,
      lastPurchaseDate: entered > 0 ? today : '',
    };
  }

  if (!canEditCost || typeof purchasePriceInput !== 'number' || !Number.isFinite(purchasePriceInput)) {
    return {
      operation: 'skip',
      purchasePrice: existingCost ? round2(existingCost.purchasePrice) : 0,
      lastPurchaseDate: existingCost?.lastPurchaseDate ?? '',
    };
  }

  const entered = Math.max(0, round2(purchasePriceInput));
  if (existingCost) {
    const existingPrice = round2(existingCost.purchasePrice);
    const priceChanged = Math.abs(entered - existingPrice) > 0.005;
    if (!priceChanged && (entered === 0 ? existingCost.lastPurchaseDate === '' : Boolean(existingCost.lastPurchaseDate))) {
      return {
        operation: 'skip',
        purchasePrice: existingPrice,
        lastPurchaseDate: existingCost.lastPurchaseDate,
      };
    }
    return {
      operation: 'update',
      purchasePrice: entered,
      lastPurchaseDate:
        entered > 0
          ? !priceChanged && existingCost.lastPurchaseDate
            ? existingCost.lastPurchaseDate
            : today
          : '',
    };
  }

  return {
    operation: 'create',
    purchasePrice: entered,
    lastPurchaseDate: entered > 0 ? today : '',
  };
}

export function computeWeightedAverageCost(
  currentStockQty: number,
  currentAvgCost: number,
  purchaseQty: number,
  purchaseUnitRate: number,
  options?: { currentCostMissing?: boolean }
): number {
  const baseQty = Math.max(0, Number(currentStockQty) || 0);
  const qty = Math.max(0, Number(purchaseQty) || 0);
  const oldCost = Math.max(0, Number(currentAvgCost) || 0);
  const rate = Math.max(0, Number(purchaseUnitRate) || 0);
  if (options?.currentCostMissing) {
    return round2(rate);
  }
  const totalQty = baseQty + qty;
  if (totalQty <= 0) return round2(rate);
  return round2((baseQty * oldCost + qty * rate) / totalQty);
}

export interface PlannedStockAdjustment {
  productId: string;
  stockDelta: number;
  newWeightedCost?: number;
}

export interface PlannedLedgerRow {
  entryId: string;
  hubId: string;
  partyId: string;
  partyName: string;
  invoiceId: string;
  invoiceNo: string;
  entryType: LedgerEntryType;
  date: string;
  debit: number;
  credit: number;
  paymentMethod: PaymentMethod | 'Adjustment';
  notes: string;
  createdBy: string;
}

export interface AtomicInvoicePlan {
  invoiceId: string;
  invoiceNo: string;
  offlineTag: string;
  lineItems: InvoiceItem[];
  subtotal: number;
  discount: number;
  netTotal: number;
  amountPaid: number;
  stockAdjustments: PlannedStockAdjustment[];
  ledgerRows: PlannedLedgerRow[];
  partyBalanceDelta: number;
}

export function buildAtomicInvoicePlan(params: {
  idempotencyKey: string;
  userId: string;
  type: InvoiceType;
  party: Party;
  partyNameOverride?: string;
  date: string;
  items: Array<{
    product: Product;
    qty: number;
    unitPrice: number;
    currentCost: number;
    currentCostMissing?: boolean;
  }>;
  discount: number;
  amountPaid: number;
  paymentMethod: PaymentMethod;
  notes: string;
  isOffline: boolean;
  existingInvoiceCount: number;
  prefixOverride?: string;
}): AtomicInvoicePlan {
  const {
    idempotencyKey,
    userId,
    type,
    party,
    partyNameOverride,
    date,
    items,
    discount,
    amountPaid,
    paymentMethod,
    notes,
    isOffline,
    existingInvoiceCount,
    prefixOverride,
  } = params;
  const resolvedPartyName = cleanStr(partyNameOverride || party.name, 100) || party.name;

  const { invoiceId, primaryEntryId, secondaryEntryId } =
    buildDeterministicInvoiceIds(idempotencyKey);

  const seq = String(existingInvoiceCount + 1001).padStart(4, '0');
  const defaultPrefix = type === 'SALE' ? 'INV' : type === 'PURCHASE' ? 'PUR' : 'RET';
  const cleanedOverride = (prefixOverride || '')
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 10);
  const prefix = cleanedOverride.length >= 2 ? cleanedOverride : defaultPrefix;
  const year = date.slice(0, 4) || String(new Date().getFullYear());
  const shortKey = sanitizeIdempotencyKey(idempotencyKey).slice(-4).toUpperCase();
  const offlineTag = isOffline ? `OFF-${shortKey}` : '';
  const invoiceNo = isOffline ? offlineTag : `${prefix}-${year}-${seq}`;

  const boundedItems = items.slice(0, 30);
  const lineItems: InvoiceItem[] = boundedItems.map((row) => {
    const qty = Math.max(0.01, Number(row.qty) || 0);
    const unitPrice = Math.max(0, Number(row.unitPrice) || 0);
    const lineTotal = Math.round(qty * unitPrice * 100) / 100;
    const costAtSale =
      type === 'PURCHASE' ? unitPrice : Math.max(0, Number(row.currentCost) || 0);
    return {
      productId: row.product.productId,
      sku: cleanStr(row.product.sku, 40),
      name: cleanStr(row.product.name, 120),
      qty,
      unit: cleanStr(row.product.unit, 24),
      unitPrice,
      costAtSale,
      lineTotal,
    };
  });

  const subtotal = Math.round(lineItems.reduce((s, it) => s + it.lineTotal, 0) * 100) / 100;
  const safeDiscount = Math.min(subtotal, Math.max(0, Number(discount) || 0));
  const netTotal = Math.round((subtotal - safeDiscount) * 100) / 100;
  const safePaid = Math.min(netTotal, Math.max(0, Number(amountPaid) || 0));

  // Aggregate duplicate product lines safely
  const productAgg = new Map<
    string,
    {
      product: Product;
      qty: number;
      lastPrice: number;
      currentCost: number;
      currentCostMissing?: boolean;
    }
  >();
  for (const row of boundedItems) {
    const prev = productAgg.get(row.product.productId);
    if (prev) {
      prev.qty += row.qty;
      prev.lastPrice = row.unitPrice;
    } else {
      productAgg.set(row.product.productId, {
        product: row.product,
        qty: row.qty,
        lastPrice: row.unitPrice,
        currentCost: row.currentCost,
        currentCostMissing: row.currentCostMissing,
      });
    }
  }

  const stockAdjustments: PlannedStockAdjustment[] = [];
  for (const [productId, agg] of productAgg.entries()) {
    const stockDelta =
      type === 'SALE'
        ? -Math.round(agg.qty * 100) / 100
        : Math.round(agg.qty * 100) / 100;

    const adj: PlannedStockAdjustment = { productId, stockDelta };
    if (type === 'PURCHASE') {
      const priorCostMissing = agg.currentCostMissing ?? agg.currentCost <= 0;
      adj.newWeightedCost = computeWeightedAverageCost(
        Number(agg.product.stockQty) || 0,
        agg.currentCost,
        agg.qty,
        agg.lastPrice,
        { currentCostMissing: priorCostMissing }
      );
    }
    stockAdjustments.push(adj);
  }

  const ledgerRows: PlannedLedgerRow[] = [];
  let partyBalanceDelta = 0;

  if (type === 'SALE') {
    ledgerRows.push({
      entryId: primaryEntryId,
      hubId: HUB_ID,
      partyId: party.partyId,
      partyName: resolvedPartyName,
      invoiceId,
      invoiceNo: cleanStr(invoiceNo, 40),
      entryType: 'INVOICE_SALE',
      date,
      debit: netTotal,
      credit: 0,
      paymentMethod,
      notes: cleanStr(notes || `Sales Invoice ${invoiceNo}`, 300),
      createdBy: userId,
    });

    if (safePaid > 0) {
      ledgerRows.push({
        entryId: secondaryEntryId,
        hubId: HUB_ID,
        partyId: party.partyId,
        partyName: resolvedPartyName,
        invoiceId,
        invoiceNo: cleanStr(invoiceNo, 40),
        entryType: 'PAYMENT_RECEIVED',
        date,
        debit: 0,
        credit: safePaid,
        paymentMethod,
        notes: `Payment received on ${invoiceNo}`,
        createdBy: userId,
      });
    }

    partyBalanceDelta = Math.round((netTotal - safePaid) * 100) / 100;
  } else if (type === 'PURCHASE') {
    ledgerRows.push({
      entryId: primaryEntryId,
      hubId: HUB_ID,
      partyId: party.partyId,
      partyName: resolvedPartyName,
      invoiceId,
      invoiceNo: cleanStr(invoiceNo, 40),
      entryType: 'INVOICE_PURCHASE',
      date,
      debit: 0,
      credit: netTotal,
      paymentMethod,
      notes: cleanStr(notes || `Purchase Bill ${invoiceNo}`, 300),
      createdBy: userId,
    });

    if (safePaid > 0) {
      ledgerRows.push({
        entryId: secondaryEntryId,
        hubId: HUB_ID,
        partyId: party.partyId,
        partyName: resolvedPartyName,
        invoiceId,
        invoiceNo: cleanStr(invoiceNo, 40),
        entryType: 'PAYMENT_MADE',
        date,
        debit: safePaid,
        credit: 0,
        paymentMethod,
        notes: `Payment made for ${invoiceNo}`,
        createdBy: userId,
      });
    }

    partyBalanceDelta = Math.round(-(netTotal - safePaid) * 100) / 100;
  } else {
    // RETURN: Customer returns goods -> Credit customer's Khata by netTotal.
    // If cash refund (safePaid > 0) is handed back, Debit customer's Khata by safePaid.
    ledgerRows.push({
      entryId: primaryEntryId,
      hubId: HUB_ID,
      partyId: party.partyId,
      partyName: resolvedPartyName,
      invoiceId,
      invoiceNo: cleanStr(invoiceNo, 40),
      entryType: 'INVOICE_RETURN',
      date,
      debit: 0,
      credit: netTotal,
      paymentMethod,
      notes: cleanStr(notes || `Sales Return ${invoiceNo}`, 300),
      createdBy: userId,
    });

    if (safePaid > 0) {
      ledgerRows.push({
        entryId: secondaryEntryId,
        hubId: HUB_ID,
        partyId: party.partyId,
        partyName: resolvedPartyName,
        invoiceId,
        invoiceNo: cleanStr(invoiceNo, 40),
        entryType: 'PAYMENT_MADE',
        date,
        debit: safePaid,
        credit: 0,
        paymentMethod,
        notes: `Cash refunded on return ${invoiceNo}`,
        createdBy: userId,
      });
    }

    partyBalanceDelta = Math.round(-(netTotal - safePaid) * 100) / 100;
  }

  return {
    invoiceId,
    invoiceNo,
    offlineTag,
    lineItems,
    subtotal,
    discount: safeDiscount,
    netTotal,
    amountPaid: safePaid,
    stockAdjustments,
    ledgerRows,
    partyBalanceDelta,
  };
}

export function getDefaultPaymentStateForInvoiceType(invoiceType: InvoiceType): {
  paymentMethod: PaymentMethod;
  amountPaid: string;
} {
  if (invoiceType === 'PURCHASE' || invoiceType === 'RETURN') {
    return { paymentMethod: 'Credit', amountPaid: '0' };
  }
  return { paymentMethod: 'Cash', amountPaid: '' };
}

export function resolveInvoiceAmountPaid(params: {
  invoiceType: InvoiceType;
  paymentMethod: PaymentMethod;
  amountPaidInput: string;
  netTotal: number;
}): {
  amountPaid: number;
  requiresExplicitAmount: boolean;
} {
  const { invoiceType, paymentMethod, amountPaidInput, netTotal } = params;
  const safeNet = Math.max(0, round2(netTotal));

  if (paymentMethod === 'Credit') {
    return { amountPaid: 0, requiresExplicitAmount: false };
  }

  const trimmed = (amountPaidInput ?? '').trim();
  if (trimmed === '') {
    if (invoiceType === 'PURCHASE') {
      // Never auto-book 100% cash paid on Purchase Bills when amountPaid is left blank.
      return { amountPaid: 0, requiresExplicitAmount: true };
    }
    if (invoiceType === 'RETURN') {
      return { amountPaid: 0, requiresExplicitAmount: false };
    }
    return { amountPaid: safeNet, requiresExplicitAmount: false };
  }

  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return {
      amountPaid: 0,
      requiresExplicitAmount: invoiceType === 'PURCHASE',
    };
  }
  return {
    amountPaid: Math.min(safeNet, Math.max(0, round2(parsed))),
    requiresExplicitAmount: false,
  };
}

export function computeSignedOpeningBalance(
  rawAmount: number,
  partyType: PartyType,
  direction?: 'receivable' | 'payable'
): number {
  const numeric = Number(rawAmount);
  if (!Number.isFinite(numeric) || numeric === 0) return 0;
  if (direction === 'receivable') return round2(Math.abs(numeric));
  if (direction === 'payable') return round2(-Math.abs(numeric));
  if (numeric < 0) return round2(numeric);
  if (partyType === 'vendor') return round2(-numeric);
  return round2(numeric);
}

export function getLedgerEntryChronologyRank(entry: Pick<LedgerEntry, 'entryId' | 'entryType'>): number {
  if (entry.entryId.startsWith('ldg_void_')) return 5;
  switch (entry.entryType) {
    case 'OPENING':
      return 0;
    case 'INVOICE_PURCHASE':
      return 1;
    case 'INVOICE_SALE':
      return 2;
    case 'INVOICE_RETURN':
      return 3;
    case 'PAYMENT_MADE':
    case 'PAYMENT_RECEIVED':
      return 4;
    default:
      return 4;
  }
}

export function compareLedgerEntriesChronologically(a: LedgerEntry, b: LedgerEntry): number {
  const dateCmp = a.date.localeCompare(b.date);
  if (dateCmp !== 0) return dateCmp;
  const rankCmp = getLedgerEntryChronologyRank(a) - getLedgerEntryChronologyRank(b);
  if (rankCmp !== 0) return rankCmp;
  return a.entryId.localeCompare(b.entryId);
}

export function getPartyUnledgeredOpeningBalance(
  party: Pick<Party, 'openingBalance'>,
  partyEntries: LedgerEntry[]
): number {
  const hasOpeningLedgerDoc = partyEntries.some((e) => e.entryType === 'OPENING');
  if (!hasOpeningLedgerDoc && party.openingBalance !== 0) {
    return round2(party.openingBalance);
  }
  return 0;
}

export function computeReconciledPartyBalance(
  party: Party,
  ledgerEntries: LedgerEntry[],
  asOfDate?: string
): {
  balance: number;
  unledgeredOpening: number;
  ledgerNet: number;
  hasLedgerEntries: boolean;
} {
  const allPartyEntries = ledgerEntries.filter((e) => e.partyId === party.partyId);
  if (allPartyEntries.length === 0) {
    const fallback = round2(party.currentBalance);
    return {
      balance: fallback,
      unledgeredOpening: round2(party.openingBalance),
      ledgerNet: 0,
      hasLedgerEntries: false,
    };
  }

  const unledgeredOpening = getPartyUnledgeredOpeningBalance(party, allPartyEntries);
  let ledgerNet = 0;
  for (const e of allPartyEntries) {
    if (asOfDate && e.date > asOfDate) continue;
    ledgerNet = round2(ledgerNet + e.debit - e.credit);
  }

  return {
    balance: round2(unledgeredOpening + ledgerNet),
    unledgeredOpening,
    ledgerNet,
    hasLedgerEntries: true,
  };
}

export function reconcilePartyLedgerBalance(
  party: Party,
  ledgerEntries: LedgerEntry[]
): {
  partyId: string;
  cachedBalance: number;
  ledgerBalance: number;
  discrepancy: number;
  isReconciled: boolean;
} {
  const cachedBalance = round2(party.currentBalance);
  const { balance: ledgerBalance } = computeReconciledPartyBalance(party, ledgerEntries);
  const discrepancy = round2(cachedBalance - ledgerBalance);
  return {
    partyId: party.partyId,
    cachedBalance,
    ledgerBalance,
    discrepancy,
    isReconciled: Math.abs(discrepancy) <= 0.01,
  };
}

export function computePartyReceivablesAndPayables(
  parties: Party[],
  ledgerEntries: LedgerEntry[] = [],
  asOfDate?: string
): {
  customerReceivables: number;
  vendorPayables: number;
  customerCredits: number;
  vendorAdvances: number;
  byPartyId: Record<string, number>;
} {
  let customerReceivables = 0;
  let vendorPayables = 0;
  let customerCredits = 0;
  let vendorAdvances = 0;
  const byPartyId: Record<string, number> = {};

  const useLedger = ledgerEntries.length > 0;
  const entriesByParty = new Map<string, LedgerEntry[]>();
  if (useLedger) {
    for (const e of ledgerEntries) {
      const list = entriesByParty.get(e.partyId);
      if (list) list.push(e);
      else entriesByParty.set(e.partyId, [e]);
    }
  }

  for (const p of parties) {
    let bal: number;
    if (useLedger) {
      const partyEntries = entriesByParty.get(p.partyId) || [];
      if (partyEntries.length === 0) {
        bal = round2(p.currentBalance);
      } else {
        const unledgeredOpening = getPartyUnledgeredOpeningBalance(p, partyEntries);
        let ledgerNet = 0;
        for (const e of partyEntries) {
          if (asOfDate && e.date > asOfDate) continue;
          ledgerNet = round2(ledgerNet + e.debit - e.credit);
        }
        bal = round2(unledgeredOpening + ledgerNet);
      }
    } else {
      bal = round2(p.currentBalance);
    }

    byPartyId[p.partyId] = bal;

    if (p.type === 'customer') {
      if (bal > 0) customerReceivables = round2(customerReceivables + bal);
      else if (bal < 0) customerCredits = round2(customerCredits + Math.abs(bal));
    } else if (p.type === 'vendor') {
      if (bal < 0) vendorPayables = round2(vendorPayables + Math.abs(bal));
      else if (bal > 0) vendorAdvances = round2(vendorAdvances + bal);
    } else {
      // 'both': net positive is receivable, net negative is payable
      if (bal > 0) customerReceivables = round2(customerReceivables + bal);
      else if (bal < 0) vendorPayables = round2(vendorPayables + Math.abs(bal));
    }
  }

  return {
    customerReceivables,
    vendorPayables,
    customerCredits,
    vendorAdvances,
    byPartyId,
  };
}

export interface PlannedPurchaseCostUpdate {
  productId: string;
  newPurchasePrice: number;
  lastPurchaseDate: string;
}

export function computeCostAfterPurchaseVoid(params: {
  productId: string;
  currentStockQty: number;
  currentAvgCost: number;
  voidedInvoice: Invoice;
  allInvoices?: Invoice[];
}): PlannedPurchaseCostUpdate {
  const { productId, currentStockQty, currentAvgCost, voidedInvoice, allInvoices = [] } = params;

  let voidedQty = 0;
  let voidedValue = 0;
  for (const it of voidedInvoice.items) {
    if (it.productId !== productId) continue;
    const qty = Math.max(0, Number(it.qty) || 0);
    const rate = Math.max(0, Number(it.unitPrice) || 0);
    voidedQty = round2(voidedQty + qty);
    voidedValue = round2(voidedValue + qty * rate);
  }

  const remainingActive = allInvoices
    .filter((inv) => inv.invoiceId !== voidedInvoice.invoiceId && inv.status !== 'voided')
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date) || a.invoiceId.localeCompare(b.invoiceId));

  let latestRemainingPurchaseDate = '';
  let hasLaterActivePurchase = false;
  let hasAnyRemainingPurchase = false;
  let netDeltaAfterVoided = 0;
  let netDeltaAllRemaining = 0;

  for (const inv of remainingActive) {
    let prodQtyInInv = 0;
    for (const it of inv.items) {
      if (it.productId === productId) {
        prodQtyInInv = round2(prodQtyInInv + (Number(it.qty) || 0));
      }
    }
    if (prodQtyInInv <= 0) continue;

    const delta = inv.type === 'SALE' ? -prodQtyInInv : prodQtyInInv;
    netDeltaAllRemaining = round2(netDeltaAllRemaining + delta);

    if (inv.type === 'PURCHASE') {
      hasAnyRemainingPurchase = true;
      if (inv.date > latestRemainingPurchaseDate) {
        latestRemainingPurchaseDate = inv.date;
      }
    }

    const isAfterVoided =
      inv.date > voidedInvoice.date ||
      (inv.date === voidedInvoice.date && inv.invoiceId > voidedInvoice.invoiceId);
    if (isAfterVoided) {
      netDeltaAfterVoided = round2(netDeltaAfterVoided + delta);
      if (inv.type === 'PURCHASE') {
        hasLaterActivePurchase = true;
      }
    }
  }

  const safeCurrentQty = Number(currentStockQty) || 0;
  const safeCurrentCost = Math.max(0, Number(currentAvgCost) || 0);
  const remainingStockQty = round2(safeCurrentQty - voidedQty);
  const initialStockBeforeAllInvoices = round2(safeCurrentQty - voidedQty - netDeltaAllRemaining);

  // If no later active purchases occurred after the voided purchase, reverse the exact
  // weighted-average step at the moment the voided purchase happened (even if sales occurred later).
  if (!hasLaterActivePurchase) {
    const stockBeforeVoided = round2(safeCurrentQty - voidedQty - netDeltaAfterVoided);
    if (stockBeforeVoided > 0) {
      const stockAfterVoided = round2(stockBeforeVoided + voidedQty);
      const numerator = stockAfterVoided * safeCurrentCost - voidedValue;
      const reverted = round2(Math.max(0, numerator / stockBeforeVoided));
      return {
        productId,
        newPurchasePrice: reverted,
        lastPurchaseDate: latestRemainingPurchaseDate,
      };
    }

    // Zero stock existed before the voided purchase; replay remaining active purchases if any
    if (hasAnyRemainingPurchase) {
      let simQty = Math.max(0, initialStockBeforeAllInvoices);
      let simCost = 0;
      for (const inv of remainingActive) {
        for (const it of inv.items) {
          if (it.productId !== productId) continue;
          if (inv.type === 'PURCHASE') {
            simCost = computeWeightedAverageCost(simQty, simCost, it.qty, it.unitPrice);
            simQty = round2(simQty + it.qty);
          } else if (inv.type === 'SALE') {
            simQty = round2(simQty - it.qty);
          } else if (inv.type === 'RETURN') {
            simQty = round2(simQty + it.qty);
          }
        }
      }
      return {
        productId,
        newPurchasePrice: round2(Math.max(0, simCost)),
        lastPurchaseDate: latestRemainingPurchaseDate,
      };
    }

    return {
      productId,
      newPurchasePrice: remainingStockQty <= 0 ? 0 : safeCurrentCost,
      lastPurchaseDate: '',
    };
  }

  // When later active purchases DO exist, recover exact pre-invoice initial cost by
  // unwinding all active invoices (including the soon-to-be-voided purchase) backwards,
  // then replay only remaining active invoices chronologically.
  let initialCostBeforeAllInvoices = 0;
  if (initialStockBeforeAllInvoices > 0) {
    const preVoidInvoicesDesc = allInvoices
      .filter((inv) => inv.invoiceId === voidedInvoice.invoiceId || inv.status !== 'voided')
      .slice()
      .sort((a, b) => b.date.localeCompare(a.date) || b.invoiceId.localeCompare(a.invoiceId));

    let revQty = safeCurrentQty;
    let revCost = safeCurrentCost;
    for (const inv of preVoidInvoicesDesc) {
      let invQty = 0;
      let invValue = 0;
      for (const it of inv.items) {
        if (it.productId !== productId) continue;
        const q = Math.max(0, Number(it.qty) || 0);
        const r = Math.max(0, Number(it.unitPrice) || 0);
        invQty = round2(invQty + q);
        invValue = round2(invValue + q * r);
      }
      if (invQty <= 0) continue;

      if (inv.type === 'SALE') {
        revQty = round2(revQty + invQty);
      } else if (inv.type === 'RETURN') {
        revQty = round2(revQty - invQty);
      } else if (inv.type === 'PURCHASE') {
        const prevQty = round2(revQty - invQty);
        if (prevQty > 0) {
          revCost = Math.max(0, (revQty * revCost - invValue) / prevQty);
        } else {
          revCost = 0;
        }
        revQty = prevQty;
      }
    }
    initialCostBeforeAllInvoices = round2(Math.max(0, revCost));
  }

  let simQty = Math.max(0, initialStockBeforeAllInvoices);
  let simCost = initialStockBeforeAllInvoices > 0 ? initialCostBeforeAllInvoices : 0;
  for (const inv of remainingActive) {
    for (const it of inv.items) {
      if (it.productId !== productId) continue;
      if (inv.type === 'PURCHASE') {
        simCost = computeWeightedAverageCost(simQty, simCost, it.qty, it.unitPrice, {
          currentCostMissing: simQty <= 0 || simCost <= 0,
        });
        simQty = round2(simQty + it.qty);
      } else if (inv.type === 'SALE') {
        simQty = round2(simQty - it.qty);
      } else if (inv.type === 'RETURN') {
        simQty = round2(simQty + it.qty);
      }
    }
  }

  return {
    productId,
    newPurchasePrice: round2(Math.max(0, simCost)),
    lastPurchaseDate: latestRemainingPurchaseDate,
  };
}

export function buildVoidInvoicePlan(
  invoice: Invoice,
  context?: {
    productsMap?: Map<string, Product>;
    productCosts?: Record<string, ProductCost>;
    allInvoices?: Invoice[];
  }
): {
  stockDeltas: Array<{ productId: string; stockDelta: number }>;
  costUpdates: PlannedPurchaseCostUpdate[];
  partyBalanceDelta: number;
  debit: number;
  credit: number;
  entryType: LedgerEntryType;
} {
  // Aggregate duplicate lines safely for stock reversal
  const qtyByProduct = new Map<string, number>();
  for (const item of invoice.items) {
    qtyByProduct.set(
      item.productId,
      round2((qtyByProduct.get(item.productId) || 0) + (Number(item.qty) || 0))
    );
  }

  const stockDeltas = Array.from(qtyByProduct.entries()).map(([productId, qty]) => ({
    productId,
    stockDelta: invoice.type === 'SALE' ? qty : -qty,
  }));

  const costUpdates: PlannedPurchaseCostUpdate[] = [];
  if (invoice.type === 'PURCHASE' && context?.productsMap) {
    for (const productId of qtyByProduct.keys()) {
      const prod = context.productsMap.get(productId);
      if (!prod) continue;
      const currentAvgCost = context.productCosts?.[productId]?.purchasePrice ?? 0;
      costUpdates.push(
        computeCostAfterPurchaseVoid({
          productId,
          currentStockQty: prod.stockQty,
          currentAvgCost,
          voidedInvoice: invoice,
          allInvoices: context.allInvoices,
        })
      );
    }
  }

  const netUnpaid = round2(invoice.netTotal - invoice.amountPaid);

  if (invoice.type === 'SALE') {
    return {
      stockDeltas,
      costUpdates,
      partyBalanceDelta: -netUnpaid,
      debit: 0,
      credit: Math.max(0, netUnpaid),
      entryType: 'INVOICE_RETURN',
    };
  }
  if (invoice.type === 'PURCHASE') {
    return {
      stockDeltas,
      costUpdates,
      partyBalanceDelta: netUnpaid,
      debit: Math.max(0, netUnpaid),
      credit: 0,
      entryType: 'PAYMENT_MADE',
    };
  }
  // Voiding a RETURN restores the unpaid customer credit back to debit
  return {
    stockDeltas,
    costUpdates,
    partyBalanceDelta: netUnpaid,
    debit: Math.max(0, netUnpaid),
    credit: 0,
    entryType: 'INVOICE_SALE',
  };
}

export function computeProfitAndLoss(
  invoices: Invoice[],
  expenses: Expense[],
  productCosts: Record<string, ProductCost>,
  fromDate: string,
  toDate: string
) {
  const categories: ExpenseCategory[] = [
    'Shop Rent',
    'Electricity',
    'Freight/Bilty',
    'Factory Labour',
    'Maintenance',
    'Other',
  ];

  let grossSales = 0;
  let salesReturns = 0;
  let discounts = 0;
  let cogs = 0;
  let purchases = 0;

  for (const inv of invoices) {
    if (inv.status === 'voided') continue;
    if (inv.date < fromDate || inv.date > toDate) continue;

    if (inv.type === 'SALE') {
      grossSales += inv.subtotal;
      discounts += inv.discount;
      for (const item of inv.items) {
        const unitCost =
          typeof item.costAtSale === 'number' && Number.isFinite(item.costAtSale)
            ? Math.max(0, item.costAtSale)
            : productCosts[item.productId]?.purchasePrice ?? 0;
        cogs += unitCost * item.qty;
      }
    } else if (inv.type === 'RETURN') {
      salesReturns += inv.netTotal;
      for (const item of inv.items) {
        const unitCost =
          typeof item.costAtSale === 'number' && Number.isFinite(item.costAtSale)
            ? Math.max(0, item.costAtSale)
            : productCosts[item.productId]?.purchasePrice ?? 0;
        cogs -= unitCost * item.qty;
      }
    } else if (inv.type === 'PURCHASE') {
      purchases += inv.netTotal;
    }
  }

  const netRevenue = Math.max(0, grossSales - discounts - salesReturns);
  const safeCogs = Math.max(0, cogs);
  const grossProfit = netRevenue - safeCogs;
  const grossMarginPct = netRevenue > 0 ? (grossProfit / netRevenue) * 100 : 0;

  const filteredExpenses = expenses.filter(
    (e) => e.date >= fromDate && e.date <= toDate
  );
  const totalExpenses = filteredExpenses.reduce((s, e) => s + e.amount, 0);
  const netProfit = grossProfit - totalExpenses;
  const netMarginPct = netRevenue > 0 ? (netProfit / netRevenue) * 100 : 0;

  const byCategory = categories.map((category) => ({
    category,
    amount: filteredExpenses
      .filter((e) => e.category === category)
      .reduce((s, e) => s + e.amount, 0),
  }));

  return {
    grossSales,
    discounts,
    salesReturns,
    netRevenue,
    cogs: safeCogs,
    purchases,
    grossProfit,
    grossMarginPct,
    totalExpenses,
    netProfit,
    netMarginPct,
    byCategory,
    filteredExpenses,
  };
}

export function canRoleAccess(
  role: UserRole,
  permission:
    | 'view_pnl'
    | 'view_expenses'
    | 'view_staff_backups'
    | 'void_invoice'
    | 'delete_records'
    | 'manage_products'
    | 'create_purchase'
    | 'create_sale'
    | 'manage_parties'
    | 'record_payments'
): boolean {
  if (isOwnerRole(role)) return true;
  if (!isRepresentativeRole(role)) return false;

  switch (permission) {
    case 'manage_products':
    case 'create_purchase':
    case 'create_sale':
    case 'manage_parties':
    case 'record_payments':
      return true;
    case 'view_pnl':
    case 'view_expenses':
    case 'view_staff_backups':
    case 'void_invoice':
    case 'delete_records':
      return false;
  }
}
