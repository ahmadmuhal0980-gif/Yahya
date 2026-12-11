import { filterPartiesByQuery } from './customerMobileEngine';
import type {
  Invoice,
  LedgerEntry,
  LedgerEntryType,
  Party,
  PaymentMethod,
} from '../types';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Extracts a supplier's own bill/invoice reference number if recorded in purchase notes
 * (e.g. "Supplier Inv #SB-402", "Vendor Bill No: 9912", "SupInv: A-12").
 * Returns empty string if no supplier reference token is present.
 */
export function extractSupplierInvoiceNo(notes: string | undefined | null): string {
  if (!notes) return '';
  const match = notes.match(
    /(?:supplier|vendor|sup|party|ref)?\s*(?:inv(?:oice)?|bill|challan)\s*(?:(?:no\.?|number)\s*:?|#|:)\s*([a-z0-9][a-z0-9\-_/]{1,30})/i
  );
  return match ? match[1].trim() : '';
}

/**
 * Reuses customerMobileEngine.filterPartiesByQuery to search vendors strictly
 * by name, Urdu name, mobile number (any format), vendor code (partyId), or city.
 */
export function filterVendorsByQuery(
  parties: Party[],
  search: string,
  canManageVendors: boolean
): Party[] {
  if (!canManageVendors) return [];
  return filterPartiesByQuery(parties, {
    filterType: 'vendor',
    search,
    canManageVendors,
  });
}

function getEntryChronologyRank(entry: LedgerEntry): number {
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

function compareLedgerEntriesChronologically(a: LedgerEntry, b: LedgerEntry): number {
  const dateCmp = a.date.localeCompare(b.date);
  if (dateCmp !== 0) return dateCmp;
  const rankCmp = getEntryChronologyRank(a) - getEntryChronologyRank(b);
  if (rankCmp !== 0) return rankCmp;
  return a.entryId.localeCompare(b.entryId);
}

export function isVoidAdjustmentEntry(entry: LedgerEntry): boolean {
  return entry.entryId.startsWith('ldg_void_');
}

export function isVendorCashPaymentEntry(
  entry: LedgerEntry,
  invoiceMap: Map<string, Invoice>
): boolean {
  if (entry.entryType !== 'PAYMENT_MADE') return false;
  if (isVoidAdjustmentEntry(entry)) return false;
  if (entry.invoiceId) {
    const linked = invoiceMap.get(entry.invoiceId);
    if (linked && linked.type === 'RETURN') return false;
  }
  return true;
}

function getVendorLedgerTypeLabel(
  entry: LedgerEntry,
  linkedInvoice: Invoice | null
): string {
  if (isVoidAdjustmentEntry(entry)) return 'Bill Void Reversal';
  switch (entry.entryType) {
    case 'OPENING':
      return 'Opening Balance';
    case 'INVOICE_PURCHASE':
      return 'Purchase Bill';
    case 'PAYMENT_MADE':
      if (linkedInvoice?.type === 'RETURN') return 'Return Refund';
      return entry.invoiceId ? 'Bill Payment' : 'Vendor Payment';
    case 'INVOICE_SALE':
      return 'Sales Invoice';
    case 'PAYMENT_RECEIVED':
      return 'Payment Received';
    case 'INVOICE_RETURN':
      return 'Sales Return';
    default:
      return entry.entryType;
  }
}

export interface VendorLedgerRow {
  entry: LedgerEntry;
  entryId: string;
  date: string;
  entryType: LedgerEntryType;
  typeLabel: string;
  reference: string;
  description: string;
  purchaseAmount: number;
  paymentAmount: number;
  debit: number;
  credit: number;
  /** Signed Khata balance (+ = Receivable Dr, - = Payable Cr), matching Party.currentBalance */
  runningBalance: number;
  /** Positive = Payable owed to vendor; Negative = Advance credit with vendor */
  runningPayableBalance: number;
  linkedInvoice: Invoice | null;
  isPayment: boolean;
  isVoidAdjustment: boolean;
}

export interface VendorLedgerAccount {
  vendor: Party;
  rows: VendorLedgerRow[];
  openingBalanceBeforePeriod: number;
  openingPayableBeforePeriod: number;
  periodTotalPurchases: number;
  periodTotalPayments: number;
  periodClosingBalance: number;
  periodClosingPayable: number;
  allTimeTotalPurchases: number;
  allTimeTotalPayments: number;
  /** Full-history current payable balance (+ = owed to vendor, - = advance credit) */
  currentOutstandingBalance: number;
  /** Signed full-history balance (+ = Dr, - = Cr) matching Party.currentBalance */
  currentSignedBalance: number;
}

/**
 * Builds the complete chronological vendor ledger account from existing `ledgerEntries`
 * and `invoices` without modifying or duplicating accounting data.
 *
 * Running balance strictly preserves prior history before `fromDate` (including opening
 * balance) so date filtering never corrupts running balances or outstanding payables.
 */
export function buildVendorLedgerAccount(params: {
  vendor: Party;
  ledgerEntries: LedgerEntry[];
  invoices: Invoice[];
  fromDate: string;
  toDate: string;
}): VendorLedgerAccount {
  const { vendor, ledgerEntries, invoices, fromDate, toDate } = params;
  const invoiceMap = new Map(invoices.map((inv) => [inv.invoiceId, inv]));

  const allEntries = ledgerEntries
    .filter((e) => e.partyId === vendor.partyId)
    .slice()
    .sort(compareLedgerEntriesChronologically);

  // If a legacy/imported vendor has openingBalance without an explicit OPENING ledger doc,
  // carry it as baseline so running balance always agrees with vendor.currentBalance.
  const hasOpeningLedgerDoc = allEntries.some((e) => e.entryType === 'OPENING');
  const unledgeredOpening =
    !hasOpeningLedgerDoc && vendor.openingBalance !== 0
      ? round2(vendor.openingBalance)
      : 0;

  let signedRunningAllTime = unledgeredOpening;
  let openingBalanceBeforePeriod = unledgeredOpening;
  let periodClosingBalance = unledgeredOpening;

  let allTimeTotalPurchases = 0;
  let allTimeTotalPayments = 0;
  let periodTotalPurchases = 0;
  let periodTotalPayments = 0;

  const rows: VendorLedgerRow[] = [];

  for (const e of allEntries) {
    const linkedInvoice = e.invoiceId ? invoiceMap.get(e.invoiceId) || null : null;
    const isVoidAdj = isVoidAdjustmentEntry(e);
    const isRealVendorPayment = isVendorCashPaymentEntry(e, invoiceMap);
    const purchaseAmount = e.entryType === 'INVOICE_PURCHASE' ? round2(e.credit) : 0;
    const paymentAmount = isRealVendorPayment ? round2(e.debit) : 0;

    signedRunningAllTime = round2(signedRunningAllTime + e.debit - e.credit);
    allTimeTotalPurchases = round2(allTimeTotalPurchases + purchaseAmount);
    allTimeTotalPayments = round2(allTimeTotalPayments + paymentAmount);

    if (e.date < fromDate) {
      openingBalanceBeforePeriod = round2(openingBalanceBeforePeriod + e.debit - e.credit);
      periodClosingBalance = openingBalanceBeforePeriod;
    } else if (e.date <= toDate) {
      periodClosingBalance = round2(periodClosingBalance + e.debit - e.credit);
      periodTotalPurchases = round2(periodTotalPurchases + purchaseAmount);
      periodTotalPayments = round2(periodTotalPayments + paymentAmount);

      const fallbackDesc =
        e.entryType === 'OPENING'
          ? 'Opening Balance'
          : e.invoiceNo
          ? `Purchase ${e.invoiceNo}`
          : 'Vendor Transaction';

      rows.push({
        entry: e,
        entryId: e.entryId,
        date: e.date,
        entryType: e.entryType,
        typeLabel: getVendorLedgerTypeLabel(e, linkedInvoice),
        reference: e.invoiceNo || e.entryId,
        description: (e.notes || '').trim() || fallbackDesc,
        purchaseAmount,
        paymentAmount,
        debit: round2(e.debit),
        credit: round2(e.credit),
        runningBalance: signedRunningAllTime,
        runningPayableBalance: round2(-signedRunningAllTime),
        linkedInvoice,
        isPayment: isRealVendorPayment,
        isVoidAdjustment: isVoidAdj,
      });
    }
  }

  // Fallback if vendor has zero ledger entries (e.g. brand-new zero-entry party)
  const finalSignedBalance =
    allEntries.length === 0 && vendor.currentBalance !== 0
      ? round2(vendor.currentBalance)
      : signedRunningAllTime;

  return {
    vendor,
    rows,
    openingBalanceBeforePeriod,
    openingPayableBeforePeriod: round2(-openingBalanceBeforePeriod),
    periodTotalPurchases,
    periodTotalPayments,
    periodClosingBalance,
    periodClosingPayable: round2(-periodClosingBalance),
    allTimeTotalPurchases,
    allTimeTotalPayments,
    currentOutstandingBalance: round2(-finalSignedBalance),
    currentSignedBalance: finalSignedBalance,
  };
}

export interface VendorPaymentHistoryRow {
  entry: LedgerEntry;
  entryId: string;
  referenceNo: string;
  date: string;
  paymentMethod: PaymentMethod | 'Adjustment';
  amountPaid: number;
  relatedInvoice: Invoice | null;
  relatedInvoiceNo: string;
  relatedInvoiceLabel: string;
  isAdvancePayment: boolean;
  notes: string;
}

export interface VendorPaymentsHistory {
  vendor: Party;
  rows: VendorPaymentHistoryRow[];
  totalPaid: number;
  paymentCount: number;
  linkedPaymentCount: number;
  advancePaymentCount: number;
}

/**
 * Returns ONLY real vendor payout transactions (`PAYMENT_MADE`, excluding purchase bills
 * and void reversal adjustments) for the selected vendor, filtered by date & payment method.
 */
export function buildVendorPaymentsHistory(params: {
  vendor: Party;
  ledgerEntries: LedgerEntry[];
  invoices: Invoice[];
  fromDate: string;
  toDate: string;
  paymentMethod?: 'ALL' | PaymentMethod;
}): VendorPaymentsHistory {
  const {
    vendor,
    ledgerEntries,
    invoices,
    fromDate,
    toDate,
    paymentMethod = 'ALL',
  } = params;
  const invoiceMap = new Map(invoices.map((inv) => [inv.invoiceId, inv]));

  const paymentEntries = ledgerEntries
    .filter((e) => {
      if (e.partyId !== vendor.partyId) return false;
      if (!isVendorCashPaymentEntry(e, invoiceMap)) return false;
      if (e.date < fromDate || e.date > toDate) return false;
      if (paymentMethod !== 'ALL' && e.paymentMethod !== paymentMethod) return false;
      return e.debit > 0;
    })
    .slice()
    .sort((a, b) => {
      const dateCmp = b.date.localeCompare(a.date);
      return dateCmp !== 0 ? dateCmp : b.entryId.localeCompare(a.entryId);
    });

  let totalPaid = 0;
  let linkedPaymentCount = 0;
  let advancePaymentCount = 0;

  const rows: VendorPaymentHistoryRow[] = paymentEntries.map((e) => {
    const relatedInvoice = e.invoiceId ? invoiceMap.get(e.invoiceId) || null : null;
    const isAdvancePayment = !e.invoiceId && !e.invoiceNo;
    if (isAdvancePayment) advancePaymentCount += 1;
    else linkedPaymentCount += 1;

    const amountPaid = round2(e.debit);
    totalPaid = round2(totalPaid + amountPaid);

    return {
      entry: e,
      entryId: e.entryId,
      referenceNo: e.entryId,
      date: e.date,
      paymentMethod: e.paymentMethod,
      amountPaid,
      relatedInvoice,
      relatedInvoiceNo: e.invoiceNo || '',
      relatedInvoiceLabel: e.invoiceNo ? e.invoiceNo : 'Advance / Unlinked Payment',
      isAdvancePayment,
      notes: (e.notes || '').trim() || 'Vendor Payment',
    };
  });

  return {
    vendor,
    rows,
    totalPaid,
    paymentCount: rows.length,
    linkedPaymentCount,
    advancePaymentCount,
  };
}

export type VendorBillPaymentStatus = 'Paid' | 'Partial' | 'Unpaid' | 'Voided';

export interface VendorPurchaseBillRow {
  invoice: Invoice;
  invoiceId: string;
  date: string;
  supplierInvoiceNo: string;
  internalInvoiceNo: string;
  totalBillAmount: number;
  amountPaid: number;
  outstandingAmount: number;
  paymentStatus: VendorBillPaymentStatus;
}

export interface VendorPurchaseBillsSummary {
  vendor: Party;
  rows: VendorPurchaseBillRow[];
  billCount: number;
  activeBillCount: number;
  totalPurchases: number;
  totalPaid: number;
  totalOutstanding: number;
}

/**
 * Returns ONLY purchase invoices (`type === 'PURCHASE'`) for the selected vendor,
 * preserving each invoice's exact historical items, quantities, rates, and payment state.
 */
export function buildVendorPurchaseBills(params: {
  vendor: Party;
  invoices: Invoice[];
  fromDate: string;
  toDate: string;
}): VendorPurchaseBillsSummary {
  const { vendor, invoices, fromDate, toDate } = params;

  const purchaseInvoices = invoices
    .filter((inv) => {
      if (inv.type !== 'PURCHASE') return false;
      if (inv.partyId !== vendor.partyId) return false;
      return inv.date >= fromDate && inv.date <= toDate;
    })
    .slice()
    .sort((a, b) => {
      const dateCmp = b.date.localeCompare(a.date);
      if (dateCmp !== 0) return dateCmp;
      const noCmp = b.invoiceNo.localeCompare(a.invoiceNo);
      if (noCmp !== 0) return noCmp;
      return b.invoiceId.localeCompare(a.invoiceId);
    });

  let activeBillCount = 0;
  let totalPurchases = 0;
  let totalPaid = 0;
  let totalOutstanding = 0;

  const rows: VendorPurchaseBillRow[] = purchaseInvoices.map((inv) => {
    const isVoided = inv.status === 'voided';
    const netTotal = round2(inv.netTotal);
    const paid = round2(Math.min(netTotal, Math.max(0, inv.amountPaid)));
    const outstanding = isVoided ? 0 : round2(Math.max(0, netTotal - paid));

    let paymentStatus: VendorBillPaymentStatus = 'Unpaid';
    if (isVoided) {
      paymentStatus = 'Voided';
    } else if (outstanding <= 0.01) {
      paymentStatus = 'Paid';
    } else if (paid > 0) {
      paymentStatus = 'Partial';
    }

    if (!isVoided) {
      activeBillCount += 1;
      totalPurchases = round2(totalPurchases + netTotal);
      totalPaid = round2(totalPaid + paid);
      totalOutstanding = round2(totalOutstanding + outstanding);
    }

    return {
      invoice: inv,
      invoiceId: inv.invoiceId,
      date: inv.date,
      supplierInvoiceNo: extractSupplierInvoiceNo(inv.notes),
      internalInvoiceNo: inv.invoiceNo,
      totalBillAmount: netTotal,
      amountPaid: paid,
      outstandingAmount: outstanding,
      paymentStatus,
    };
  });

  return {
    vendor,
    rows,
    billCount: rows.length,
    activeBillCount,
    totalPurchases,
    totalPaid,
    totalOutstanding,
  };
}
