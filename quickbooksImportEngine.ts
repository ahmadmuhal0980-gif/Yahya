import * as XLSX from 'xlsx';
import {
  HUB_ID,
  type Invoice,
  type InvoiceItem,
  type LedgerEntry,
  type LedgerEntryType,
  type Party,
  type PaymentMethod,
  type Product,
  type ProductCost,
  type StockAdjustment,
} from '../types';
import { compareLedgerEntriesChronologically } from './accountingEngine';
import { encodeProductAttributesInAlias, extractProductAttributes } from './reportEngine';

export type QuickBooksFileFormat =
  | 'auto'
  | 'iif'
  | 'xlsx'
  | 'xls'
  | 'csv'
  | 'tsv'
  | 'txt'
  | 'pdf'
  | 'qbw'
  | 'qbb'
  | 'qbm'
  | 'qbsdk_json';

export type QuickBooksDatasetKind =
  | 'vendors'
  | 'inventory'
  | 'vendor_transactions'
  | 'vendor_balances'
  | 'stock_adjustments'
  | 'mixed_iif'
  | 'excluded_customer_data'
  | 'unsupported_qb_binary'
  | 'pdf_unverified';

export type QuickBooksDateFormatPref = 'auto' | 'MDY' | 'DMY' | 'YMD';
export type VendorBalanceSignConvention = 'qb_positive_is_payable' | 'signed_as_is';
export type ExistingProductQtyPolicy =
  | 'do_not_overwrite_existing'
  | 'create_stock_adjustment_to_match_qb';

export type QbColumnField =
  | 'ignore'
  | 'vendor_name'
  | 'vendor_id'
  | 'vendor_code'
  | 'phone'
  | 'address'
  | 'city'
  | 'opening_balance'
  | 'current_balance'
  | 'notes'
  | 'sku'
  | 'item_name'
  | 'description'
  | 'category'
  | 'size'
  | 'color'
  | 'unit'
  | 'qty'
  | 'purchase_rate'
  | 'sale_price'
  | 'valuation'
  | 'reorder_level'
  | 'primary_vendor'
  | 'tx_date'
  | 'tx_type'
  | 'tx_ref'
  | 'debit'
  | 'credit'
  | 'amount'
  | 'payment_method'
  | 'account'
  | 'memo'
  | 'party_type'
  | 'old_qty'
  | 'new_qty'
  | 'adjustment_reason';

export interface ParsedSourceTable {
  sheetName: string;
  headers: string[];
  rows: Record<string, string>[];
  detectedKind: QuickBooksDatasetKind;
  suggestedMapping: Record<string, QbColumnField>;
  reportedSummaryTotals: {
    vendorClosingBalances: Record<string, number>;
    totalInventoryQty?: number;
    totalInventoryValuation?: number;
  };
  excludedCustomerRows: number;
  excludedSamples: string[];
}

export interface StagedQuickBooksFile {
  sourceId: string;
  fileName: string;
  fileSizeBytes: number;
  contentHash: string;
  selectedFormat: QuickBooksFileFormat;
  detectedFormat: QuickBooksFileFormat;
  detectedKind: QuickBooksDatasetKind;
  isDirectImportSupported: boolean;
  compatibilityNotice?: string;
  requiresOcrVerification: boolean;
  ocrVerifiedByOwner: boolean;
  detectedDateFormat: 'MDY' | 'DMY' | 'YMD';
  tables: ParsedSourceTable[];
  activeTableIndex: number;
  columnMapping: Record<string, QbColumnField>;
  // Raw structured IIF payload when parsed from .IIF or QBSDK JSON
  iifData?: ParsedIifResult;
  warnings: string[];
  errors: string[];
  excludedCustomerRecords: number;
  excludedSamples: string[];
}

export interface ParsedIifVendor {
  name: string;
  qbId: string;
  phone: string;
  city: string;
  addressNote: string;
  openingBalanceQb: number;
  currentBalanceQb: number;
  creditLimit: number;
}

export interface ParsedIifItem {
  sku: string;
  name: string;
  description: string;
  itemType: string;
  category: string;
  unit: string;
  cost: number;
  salePrice: number;
  qtyOnHand: number | null;
  reorderLevel: number;
  preferredVendor: string;
  size: string;
  color: string;
}

export interface ParsedIifTxLine {
  itemSku: string;
  itemName: string;
  description: string;
  qty: number;
  unitPrice: number;
  amount: number;
  account: string;
}

export interface ParsedIifVendorTx {
  fingerprint: string;
  qbTxType: string;
  kind: 'PURCHASE_BILL' | 'PAYMENT_MADE' | 'VENDOR_CREDIT' | 'JOURNAL_DEBIT' | 'JOURNAL_CREDIT';
  vendorName: string;
  date: string;
  refNo: string;
  memo: string;
  amount: number;
  paymentMethod: PaymentMethod | 'Adjustment';
  account: string;
  lines: ParsedIifTxLine[];
}

export interface ParsedIifResult {
  vendors: ParsedIifVendor[];
  items: ParsedIifItem[];
  vendorTransactions: ParsedIifVendorTx[];
  excludedCustomerCount: number;
  excludedSamples: string[];
  warnings: string[];
}

export interface VendorReconciliationRow {
  vendorKey: string;
  qbVendorName: string;
  qbOriginalId: string;
  targetPartyId: string;
  partyName: string;
  action: 'create' | 'link_existing';
  existingBalance: number;
  qbOpeningBalanceSigned: number;
  importedPurchases: number;
  importedPayments: number;
  importedClosingBalance: number;
  qbReportedClosingBalance: number | null;
  variance: number | null;
  transactionCount: number;
  isBalanced: boolean;
}

export interface InventoryReconciliationSummary {
  existingSkuCount: number;
  newSkuCount: number;
  matchedSkuCount: number;
  newStockQty: number;
  existingMatchedQtyDelta: number;
  qbReportedTotalQty: number | null;
  qtyVariance: number | null;
  importedTotalCostValue: number;
  qbReportedTotalValuation: number | null;
  valuationVariance: number | null;
  adjustmentsCount: number;
  purchaseHistoryLinesCount: number;
}

export interface QuickBooksSkippedDuplicate {
  scope: 'file' | 'vendor' | 'product' | 'invoice' | 'ledger' | 'stock_adjustment';
  key: string;
  label: string;
  reason: string;
}

export interface QuickBooksFailedRecord {
  sourceFile: string;
  rowNumber: number;
  rawSummary: string;
  reason: string;
}

export interface PartyBalanceUpdatePlan {
  partyId: string;
  partyName: string;
  existingParty: Party;
  nextBalance: number;
  balanceDelta: number;
  mergedNotesSummary?: string;
}

export interface QuickBooksDryRunPlan {
  planId: string;
  generatedAtIso: string;
  sourceFiles: Array<{
    sourceId: string;
    fileName: string;
    contentHash: string;
    detectedKind: QuickBooksDatasetKind;
    requiresOcrVerification: boolean;
    ocrVerifiedByOwner: boolean;
  }>;
  newVendors: Party[];
  vendorUpdates: PartyBalanceUpdatePlan[];
  newProducts: Product[];
  productUpdates: Product[];
  productCostUpserts: ProductCost[];
  purchaseInvoices: Invoice[];
  ledgerEntries: LedgerEntry[];
  stockAdjustments: StockAdjustment[];
  vendorReconciliations: VendorReconciliationRow[];
  inventoryReconciliation: InventoryReconciliationSummary;
  duplicates: QuickBooksSkippedDuplicate[];
  excludedCustomerCount: number;
  excludedCustomerSamples: string[];
  failedRecords: QuickBooksFailedRecord[];
  warnings: string[];
  blockingErrors: string[];
  vendorMatchCandidates: Array<{
    qbVendorName: string;
    qbOriginalId: string;
    suggestedPartyId: string | null;
    matchReason: string;
  }>;
  productMatchCandidates: Array<{
    qbSkuOrName: string;
    qbName: string;
    suggestedProductId: string | null;
    matchReason: string;
  }>;
  totals: {
    totalFiles: number;
    totalVendorsCreated: number;
    totalVendorsLinked: number;
    totalProductsCreated: number;
    totalProductsUpdated: number;
    totalPurchaseInvoices: number;
    totalLedgerEntries: number;
    totalStockAdjustments: number;
    totalOperations: number;
    estimatedBatches: number;
    totalPurchaseVolume: number;
    totalVendorPayments: number;
    totalOpeningPayables: number;
  };
  canCommit: boolean;
}

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

/**
 * Deterministic safe Firestore document ID generator (only `[a-zA-Z0-9_-]`, <= 128 chars).
 */
export function fnv1aHex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= c + (i & 0xff);
    h2 = Math.imul(h2, 0x01000193) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export function buildDeterministicDocId(prefix: string, seed: string): string {
  const slug = seed
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  const hash = fnv1aHex(seed);
  const raw = `${prefix}_${slug || 'rec'}_${hash}`;
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
}

export function sanitizeText(value: unknown, maxLen: number): string {
  const s = String(value ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s.slice(0, maxLen);
}

export function normalizeLookupKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseQuickBooksNumber(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? round2(raw) : null;
  }
  const s0 = String(raw ?? '').trim();
  if (!s0 || s0 === '-' || s0 === '—' || s0.toLowerCase() === 'n/a') return null;

  let negative = false;
  let s = s0;
  if (s.startsWith('(') && s.endsWith(')')) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  if (s.endsWith('-')) {
    negative = true;
    s = s.slice(0, -1).trim();
  }
  if (s.startsWith('-')) {
    negative = true;
    s = s.slice(1).trim();
  }
  // Strip currency codes/symbols (Rs., PKR, $, USD, GBP, EUR) and whitespace
  s = s.replace(/^(?:rs\.?|pkr|usd|eur|gbp|\$|£|€)\s*/i, '').trim();
  s = s.replace(/\s*(?:cr|dr)\.?$/i, (m) => {
    // Preserve marker handling elsewhere if needed; strip suffix cleanly
    void m;
    return '';
  });
  // Handle European/thousand separators safely
  const commaCount = (s.match(/,/g) || []).length;
  const dotCount = (s.match(/\./g) || []).length;
  if (commaCount > 0 && dotCount === 1) {
    s = s.replace(/,/g, '');
  } else if (commaCount === 1 && dotCount === 0 && /,\d{1,2}$/.test(s)) {
    s = s.replace(',', '.');
  } else {
    s = s.replace(/,/g, '');
  }

  const parsed = Number(s);
  if (!Number.isFinite(parsed)) return null;
  return round2(negative ? -Math.abs(parsed) : parsed);
}

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function expandTwoDigitYear(yy: number): number {
  if (yy >= 100) return yy;
  return yy >= 70 ? 1900 + yy : 2000 + yy;
}

function formatIsoDateParts(year: number, month: number, day: number): string | null {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    year < 1980 ||
    year > 2099 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return null;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function detectDateFormatFromSamples(samples: string[]): 'MDY' | 'DMY' | 'YMD' {
  let hasYmd = false;
  let mustBeDmy = false;
  let mustBeMdy = false;

  for (const raw of samples) {
    const s = String(raw || '').trim();
    if (!s) continue;
    if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(s)) {
      hasYmd = true;
      continue;
    }
    const m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/);
    if (m) {
      const p1 = Number(m[1]);
      const p2 = Number(m[2]);
      if (p1 > 12) mustBeDmy = true;
      if (p2 > 12) mustBeMdy = true;
    }
  }

  if (mustBeDmy && !mustBeMdy) return 'DMY';
  if (mustBeMdy && !mustBeDmy) return 'MDY';
  if (hasYmd && !mustBeDmy && !mustBeMdy) return 'YMD';
  // QuickBooks 2011 default format is MM/DD/YYYY (US)
  return 'MDY';
}

export function normalizeQuickBooksDate(
  raw: unknown,
  pref: QuickBooksDateFormatPref = 'MDY'
): string | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 20000 && raw < 80000) {
    // Excel serial date (1900 epoch)
    const utcMs = Date.UTC(1899, 11, 30) + Math.round(raw) * 86400_000;
    const d = new Date(utcMs);
    return formatIsoDateParts(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }

  const s = String(raw ?? '').trim();
  if (!s) return null;

  // ISO YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/);
  if (isoMatch) {
    return formatIsoDateParts(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
  }

  // Named month: 15-Apr-2011 or Apr 15, 2011
  const dMonY = s.match(/^(\d{1,2})[\s-/]+([A-Za-z]+)[\s,-/]+(\d{2,4})$/);
  if (dMonY) {
    const mon = MONTH_MAP[dMonY[2].toLowerCase()];
    if (mon) {
      return formatIsoDateParts(expandTwoDigitYear(Number(dMonY[3])), mon, Number(dMonY[1]));
    }
  }
  const monDY = s.match(/^([A-Za-z]+)[\s.-]+(\d{1,2})[\s,/-]+(\d{2,4})$/);
  if (monDY) {
    const mon = MONTH_MAP[monDY[1].toLowerCase()];
    if (mon) {
      return formatIsoDateParts(expandTwoDigitYear(Number(monDY[3])), mon, Number(monDY[2]));
    }
  }

  // Pure numeric Excel serial string
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    return normalizeQuickBooksDate(Number(s), pref);
  }

  const slashMatch = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})(?:\s.*)?$/);
  if (slashMatch) {
    const p1 = Number(slashMatch[1]);
    const p2 = Number(slashMatch[2]);
    const y = expandTwoDigitYear(Number(slashMatch[3]));

    if (pref === 'DMY') {
      return formatIsoDateParts(y, p2, p1) || formatIsoDateParts(y, p1, p2);
    }
    if (pref === 'MDY' || pref === 'auto' || pref === 'YMD') {
      if (p1 > 12 && p2 <= 12) {
        return formatIsoDateParts(y, p2, p1);
      }
      return formatIsoDateParts(y, p1, p2) || formatIsoDateParts(y, p2, p1);
    }
  }

  return null;
}

export function inferPaymentMethodFromAccountOrMemo(
  account: string,
  memoOrType = ''
): PaymentMethod {
  const hay = `${account} ${memoOrType}`.toLowerCase();
  if (
    /\b(bank|checking|cheque|chq|jazzcash|easypaisa|sadapay|nayapay|online|wire|transfer|meezan|hbl|ubl|mcb|allied|askari|faysal|visa|mastercard|card)\b/i.test(
      hay
    )
  ) {
    return 'Bank/JazzCash';
  }
  if (/\b(accounts payable|a\/p|payable|credit|on account|udhar)\b/i.test(hay)) {
    return 'Credit';
  }
  return 'Cash';
}

/**
 * Strict Customer Isolation Guard:
 * Identifies QuickBooks customer lists, customer invoices, customer sales receipts,
 * Accounts Receivable transactions, or customer ledger rows that MUST NEVER be imported.
 */
export function isCustomerOrArTransaction(params: {
  txType?: string;
  account?: string;
  partyType?: string;
  sectionTag?: string;
}): boolean {
  const txType = String(params.txType || '')
    .trim()
    .toUpperCase();
  const account = String(params.account || '')
    .trim()
    .toLowerCase();
  const partyType = String(params.partyType || '')
    .trim()
    .toLowerCase();
  const sectionTag = String(params.sectionTag || '')
    .trim()
    .toUpperCase();

  if (sectionTag === 'CUST' || sectionTag === '!CUST') return true;
  if (partyType === 'customer' || partyType === 'cust' || partyType === 'ar') return true;

  const customerTxTypes = new Set([
    'INVOICE',
    'CASH SALE',
    'SALES RECEIPT',
    'CREDIT MEMO',
    'PAYMENT',
    'CUSTOMER PAYMENT',
    'RECEIVE PAYMENT',
    'ESTIMATE',
    'SALES ORDER',
    'FINANCE CHARGE',
    'STATEMENT CHARGE',
    'SALE',
    'RETURN',
    'INVOICE_SALE',
    'INVOICE_RETURN',
    'PAYMENT_RECEIVED',
  ]);
  if (customerTxTypes.has(txType)) return true;

  if (
    /\b(accounts receivable|a\/r|undeposited funds|sales income|customer)\b/i.test(account) &&
    !/\b(accounts payable|a\/p|vendor|cost of goods|inventory)\b/i.test(account)
  ) {
    // Only flag AR accounts when not explicitly vendor/AP/COGS
    if (/\b(accounts receivable|a\/r)\b/i.test(account)) return true;
  }

  return false;
}

export function detectQuickBooksFileFormat(
  fileName: string,
  bytes?: Uint8Array,
  textSample?: string
): QuickBooksFileFormat {
  const ext = fileName.split('.').pop()?.toLowerCase() || '';
  if (ext === 'qbb') return 'qbb';
  if (ext === 'qbm') return 'qbm';
  if (ext === 'qbw') return 'qbw';
  if (ext === 'iif') return 'iif';
  if (ext === 'xlsx' || ext === 'xlsm') return 'xlsx';
  if (ext === 'xls') return 'xls';
  if (ext === 'csv') return 'csv';
  if (ext === 'tsv') return 'tsv';
  if (ext === 'txt') return 'txt';
  if (ext === 'pdf') return 'pdf';
  if (ext === 'json') return 'qbsdk_json';

  if (bytes && bytes.length >= 4) {
    // %PDF-
    if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) {
      return 'pdf';
    }
    // ZIP / XLSX magic PK\x03\x04
    if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
      return 'xlsx';
    }
    // OLE2 BIFF .xls
    if (
      bytes[0] === 0xd0 &&
      bytes[1] === 0xcf &&
      bytes[2] === 0x11 &&
      bytes[3] === 0xe0
    ) {
      return 'xls';
    }
  }

  const txt = (textSample || '').trim();
  if (txt.startsWith('{') && txt.includes('qbsdk')) return 'qbsdk_json';
  if (/^!(TRNS|VEND|CUST|INVITEM|ACCNT|HDR)\b/m.test(txt)) return 'iif';
  if (txt.includes('\t')) return 'tsv';
  if (txt.includes(',')) return 'csv';
  return 'txt';
}

export function buildQbCompatibilityGuide(format: 'qbb' | 'qbm' | 'qbw'): string {
  const labels: Record<'qbb' | 'qbm' | 'qbw', string> = {
    qbb: 'QuickBooks Company Backup (.QBB)',
    qbm: 'QuickBooks Portable Company File (.QBM)',
    qbw: 'QuickBooks Company Database (.QBW)',
  };
  return [
    `${labels[format]} files use QuickBooks Desktop's proprietary encrypted Sybase/Jet storage format and cannot be reliably or legally decrypted directly inside a web browser without QuickBooks Desktop + Intuit's licensed Windows SDK/QODBC driver.`,
    `To migrate accurately without data corruption:`,
    `1. Open your company file in QuickBooks Desktop 2011 on Windows.`,
    `2. Export Lists to IIF: File -> Utilities -> Export -> Lists to IIF Files (select Vendor List & Item List).`,
    `3. Export Reports to Excel/CSV: Reports -> Vendors & Payables -> Vendor Balance Detail (All Dates) and Reports -> Inventory -> Inventory Valuation Detail -> click Excel -> Create New Worksheet / Export to .XLSX or .CSV.`,
    `4. Upload those exported .IIF, .XLS/.XLSX, or .CSV files here, OR use the Windows QODBC / QBSDK Bridge tab to export verified JSON.`,
  ].join('\n');
}

function splitDelimitedLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (!inQuotes && current.length === 0) {
        inQuotes = true;
      } else if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (inQuotes) {
        inQuotes = false;
      } else {
        current += '"';
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  out.push(current);
  return out;
}

export function detectTextDelimiter(text: string): string {
  const lines = text
    .split(/\r\n|\n|\r/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 10);
  const candidates = ['\t', ',', ';', '|'];
  let bestDelim = ',';
  let bestScore = -1;
  for (const delim of candidates) {
    const counts = lines.map((l) => splitDelimitedLine(l, delim).length);
    const maxCols = Math.max(0, ...counts);
    if (maxCols <= 1) continue;
    const score = counts.reduce((acc, c) => acc + c, 0);
    if (score > bestScore) {
      bestScore = score;
      bestDelim = delim;
    }
  }
  return bestDelim;
}

export function parseDelimitedTextToMatrix(text: string, forcedDelimiter?: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  const delim = forcedDelimiter || detectTextDelimiter(clean);
  const rows: string[][] = [];

  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (ch === '"') {
      if (!inQuotes && cell.length === 0) {
        inQuotes = true;
      } else if (inQuotes && clean[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (inQuotes) {
        inQuotes = false;
      } else {
        cell += '"';
      }
    } else if (ch === delim && !inQuotes) {
      row.push(cell.trim());
      cell = '';
    } else if ((ch === '\n' || ch === '\r') && !inQuotes) {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) {
        rows.push(row);
      }
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) {
    rows.push(row);
  }
  return rows;
}

/**
 * Full Intuit Interchange Format (.IIF) Parser for QuickBooks 2011.
 * Handles !VEND, !CUST (strictly excluded), !INVITEM, and !TRNS / !SPL / !ENDTRNS.
 */
export function parseQuickBooksIif(
  text: string,
  datePref: QuickBooksDateFormatPref = 'MDY'
): ParsedIifResult {
  const clean = text.replace(/^\uFEFF/, '');
  const lines = clean.split(/\r\n|\n|\r/);

  const vendors: ParsedIifVendor[] = [];
  const items: ParsedIifItem[] = [];
  const vendorTransactions: ParsedIifVendorTx[] = [];
  const warnings: string[] = [];
  const excludedSamples: string[] = [];
  let excludedCustomerCount = 0;

  let vendHeaders: string[] = [];
  let custHeaders: string[] = [];
  let invItemHeaders: string[] = [];
  let trnsHeaders: string[] = [];
  let splHeaders: string[] = [];

  const customerNamesSet = new Set<string>();
  const vendorNamesSet = new Set<string>();

  interface RawTrnsBlock {
    header: Record<string, string>;
    splits: Record<string, string>[];
    lineNo: number;
  }
  let activeTrns: RawTrnsBlock | null = null;
  const rawTrnsBlocks: RawTrnsBlock[] = [];

  const toMap = (headers: string[], cols: string[]): Record<string, string> => {
    const rec: Record<string, string> = {};
    for (let i = 1; i < headers.length; i++) {
      const key = String(headers[i] || '').trim().toUpperCase();
      if (!key) continue;
      rec[key] = (cols[i] || '').trim();
    }
    return rec;
  };

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const rawLine = lines[lineIdx];
    if (!rawLine || !rawLine.trim()) continue;
    const cols = splitDelimitedLine(rawLine, '\t');
    const tag = (cols[0] || '').trim().toUpperCase();

    if (tag === '!VEND') {
      vendHeaders = cols;
      continue;
    }
    if (tag === '!CUST') {
      custHeaders = cols;
      continue;
    }
    if (tag === '!INVITEM') {
      invItemHeaders = cols;
      continue;
    }
    if (tag === '!TRNS') {
      trnsHeaders = cols;
      continue;
    }
    if (tag === '!SPL') {
      splHeaders = cols;
      continue;
    }
    if (tag === '!ENDTRNS' || tag.startsWith('!')) {
      continue;
    }

    if (tag === 'CUST') {
      const m = toMap(custHeaders, cols);
      const cname = m.NAME || m.COMPANYNAME || 'Unnamed Customer';
      customerNamesSet.add(normalizeLookupKey(cname));
      excludedCustomerCount++;
      if (excludedSamples.length < 10) {
        excludedSamples.push(`Customer excluded (!CUST): ${cname}`);
      }
      continue;
    }

    if (tag === 'VEND') {
      const m = toMap(vendHeaders, cols);
      const name = sanitizeText(m.NAME || m.COMPANYNAME || m.PRINTAS || '', 100);
      if (!name) continue;
      vendorNamesSet.add(normalizeLookupKey(name));
      const qbId = sanitizeText(m.REFNUM || m.LISTID || m.ACCTNUM || name, 60);
      const phone = sanitizeText(m.PHONE1 || m.PHONE2 || m.ALTPHONE || '', 30);
      const city = sanitizeText(m.CITY || m.STATE || '', 60);
      const addrParts = [m.ADDR1, m.ADDR2, m.ADDR3, m.ADDR4, m.ADDR5, m.NOTE, m.CONT1, m.EMAIL]
        .map((x) => (x || '').trim())
        .filter(Boolean);
      const openBal = parseQuickBooksNumber(m.OPENBAL ?? m.OPENINGBALANCE ?? 0) ?? 0;
      const curBal = parseQuickBooksNumber(m.BALANCE ?? m.CURRENTBALANCE ?? m.OPENBAL ?? 0) ?? openBal;
      const creditLimit = Math.max(0, parseQuickBooksNumber(m.LIMIT ?? 0) ?? 0);

      vendors.push({
        name,
        qbId,
        phone,
        city,
        addressNote: addrParts.join(' · '),
        openingBalanceQb: openBal,
        currentBalanceQb: curBal,
        creditLimit,
      });
      continue;
    }

    if (tag === 'INVITEM') {
      const m = toMap(invItemHeaders, cols);
      const itemType = (m.INVITEMTYPE || 'INVENTORY').toUpperCase();
      // Skip tax/group/discount utility items
      if (['STAX', 'COMPTAX', 'GRP', 'DISC', 'SUBT', 'PMT'].includes(itemType)) {
        continue;
      }
      const rawName = sanitizeText(m.NAME || '', 120);
      if (!rawName) continue;
      // QB hierarchical item names look like "Door Locks:Mortise 8 inch Brass"
      const parts = rawName.split(':').map((p) => p.trim()).filter(Boolean);
      const shortName = parts[parts.length - 1] || rawName;
      const category =
        parts.length > 1
          ? sanitizeText(parts.slice(0, -1).join(' / '), 60)
          : sanitizeText(m.ACCNT || m.CATEGORY || 'Hardware & Accessories', 60);

      const desc = sanitizeText(m.DESC || m.PURCHASEDESC || shortName, 120);
      const sku = sanitizeText(m.MANUFPARTNUM || m.SKU || shortName, 40);
      const cost = Math.max(0, parseQuickBooksNumber(m.COST ?? 0) ?? 0);
      const salePrice = Math.max(0, parseQuickBooksNumber(m.PRICE ?? 0) ?? 0);
      const qtyOnHand = parseQuickBooksNumber(m.QNTY ?? m.QTY ?? m.ONHAND);
      const reorderLevel = Math.max(0, parseQuickBooksNumber(m.REORDERPOINT ?? 5) ?? 5);
      const preferredVendor = sanitizeText(m.PREFVEND || '', 100);
      const unit = sanitizeText(m.UNIT || m.UOM || 'pcs', 24) || 'pcs';
      const attrs = extractProductAttributes({ name: `${desc} ${shortName}`, urduAlias: '' });

      items.push({
        sku,
        name: sanitizeText(desc || shortName, 120),
        description: desc,
        itemType,
        category,
        unit,
        cost,
        salePrice,
        qtyOnHand,
        reorderLevel,
        preferredVendor,
        size: attrs.size === 'Standard' ? '' : attrs.size,
        color: attrs.color === '—' ? '' : attrs.color,
      });
      continue;
    }

    if (tag === 'TRNS') {
      const m = toMap(trnsHeaders, cols);
      activeTrns = { header: m, splits: [], lineNo: lineIdx + 1 };
      continue;
    }

    if (tag === 'SPL') {
      if (activeTrns) {
        activeTrns.splits.push(toMap(splHeaders, cols));
      }
      continue;
    }

    if (tag === 'ENDTRNS') {
      if (activeTrns) {
        rawTrnsBlocks.push(activeTrns);
        activeTrns = null;
      }
    }
  }

  if (activeTrns) {
    rawTrnsBlocks.push(activeTrns);
  }

  for (const blk of rawTrnsBlocks) {
    const h = blk.header;
    const trnsType = (h.TRNSTYPE || '').trim().toUpperCase();
    const trnsName = sanitizeText(h.NAME || '', 100);
    const trnsAccount = sanitizeText(h.ACCNT || '', 80);

    // 1. Strict Customer / AR Exclusion
    if (
      isCustomerOrArTransaction({
        txType: trnsType,
        account: trnsAccount,
      }) ||
      (trnsName &&
        customerNamesSet.has(normalizeLookupKey(trnsName)) &&
        !vendorNamesSet.has(normalizeLookupKey(trnsName)))
    ) {
      excludedCustomerCount++;
      if (excludedSamples.length < 10) {
        excludedSamples.push(
          `Customer/AR transaction excluded (${trnsType || 'TX'}): ${trnsName || h.DOCNUM || blk.lineNo}`
        );
      }
      continue;
    }

    const isoDate = normalizeQuickBooksDate(h.DATE || '', datePref);
    if (!isoDate) {
      warnings.push(
        `IIF line ${blk.lineNo}: Skipped transaction (${trnsType} ${h.DOCNUM || ''}) due to missing/unrecognized date "${h.DATE || ''}".`
      );
      continue;
    }

    const refNo = sanitizeText(h.DOCNUM || h.TRNSID || `QB-${blk.lineNo}`, 40);
    const memo = sanitizeText(h.MEMO || '', 260);
    const trnsAmount = parseQuickBooksNumber(h.AMOUNT ?? 0) ?? 0;

    // Identify vendor lines & splits
    if (trnsType === 'BILL' || trnsType === 'ITEMRCPT' || trnsType === 'ITEM RECEIPT') {
      const vendorName = trnsName || sanitizeText(blk.splits[0]?.NAME || '', 100);
      if (!vendorName) {
        warnings.push(`IIF line ${blk.lineNo}: ${trnsType} (${refNo}) has no Vendor NAME.`);
        continue;
      }

      const linesParsed: ParsedIifTxLine[] = blk.splits
        .map((sp) => {
          const itemRaw = sanitizeText(sp.INVITEM || sp.MEMO || '', 120);
          const itemShort = itemRaw.includes(':') ? itemRaw.split(':').pop()!.trim() : itemRaw;
          const spAmt = parseQuickBooksNumber(sp.AMOUNT ?? 0) ?? 0;
          const spQtyRaw = parseQuickBooksNumber(sp.QNTY ?? sp.QTY);
          const spPriceRaw = parseQuickBooksNumber(sp.PRICE);
          const qty = spQtyRaw !== null && spQtyRaw !== 0 ? Math.abs(spQtyRaw) : 1;
          const absAmt = Math.abs(spAmt);
          const unitPrice =
            spPriceRaw !== null && spPriceRaw >= 0
              ? spPriceRaw
              : qty > 0
                ? round2(absAmt / qty)
                : absAmt;
          return {
            itemSku: sanitizeText(itemShort, 40),
            itemName: sanitizeText(itemShort || sp.MEMO || sp.ACCNT || 'QuickBooks Item', 120),
            description: sanitizeText(sp.MEMO || '', 120),
            qty,
            unitPrice,
            amount: absAmt,
            account: sanitizeText(sp.ACCNT || '', 60),
          };
        })
        .filter((l) => l.amount > 0);

      // In QB IIF, normal BILL has negative TRNS.AMOUNT on Accounts Payable; positive TRNS.AMOUNT on BILL is Vendor Credit
      const isVendorCredit = trnsAmount > 0 && /accounts payable|a\/p/i.test(trnsAccount);
      const totalAmount = round2(
        Math.abs(trnsAmount) || linesParsed.reduce((sum, l) => sum + l.amount, 0)
      );
      if (totalAmount <= 0) continue;

      vendorTransactions.push({
        fingerprint: fnv1aHex(
          `iif|${trnsType}|${vendorName}|${isoDate}|${refNo}|${totalAmount}|${blk.lineNo}`
        ),
        qbTxType: trnsType,
        kind: isVendorCredit ? 'VENDOR_CREDIT' : 'PURCHASE_BILL',
        vendorName,
        date: isoDate,
        refNo,
        memo,
        amount: totalAmount,
        paymentMethod: 'Credit',
        account: trnsAccount,
        lines: linesParsed,
      });
      continue;
    }

    if (trnsType === 'BILLPMT' || trnsType === 'BILL PAYMENT' || trnsType === 'CHECK') {
      // Check if CHECK pays an AR customer refund (exclude) or a Vendor/AP
      const hasArSplit = blk.splits.some((sp) =>
        isCustomerOrArTransaction({ account: sp.ACCNT })
      );
      if (hasArSplit && trnsType === 'CHECK') {
        excludedCustomerCount++;
        if (excludedSamples.length < 10) {
          excludedSamples.push(`Customer check/refund excluded: ${trnsName || refNo}`);
        }
        continue;
      }

      const vendorName =
        trnsName || sanitizeText(blk.splits.find((s) => s.NAME)?.NAME || '', 100);
      // For CHECK, only import if it targets a vendor or AP account
      const hasApSplit =
        trnsType === 'BILLPMT' ||
        blk.splits.some((s) => /\b(accounts payable|a\/p)\b/i.test(s.ACCNT || '')) ||
        (vendorName && vendorNamesSet.has(normalizeLookupKey(vendorName)));

      if (!vendorName || !hasApSplit) {
        continue;
      }

      const payAmt = round2(Math.abs(trnsAmount));
      if (payAmt <= 0) continue;

      vendorTransactions.push({
        fingerprint: fnv1aHex(
          `iif|${trnsType}|${vendorName}|${isoDate}|${refNo}|${payAmt}|${blk.lineNo}`
        ),
        qbTxType: trnsType,
        kind: 'PAYMENT_MADE',
        vendorName,
        date: isoDate,
        refNo,
        memo,
        amount: payAmt,
        paymentMethod: inferPaymentMethodFromAccountOrMemo(trnsAccount, memo),
        account: trnsAccount,
        lines: [],
      });
      continue;
    }

    if (trnsType === 'GENERAL JOURNAL' || trnsType === 'GENJRNL' || trnsType === 'GJ') {
      // Inspect TRNS line + SPL lines for Accounts Payable / Vendor impact (never inherit trnsName onto non-AP splits)
      const allLines = [{ ...h }, ...blk.splits];
      for (const ln of allLines) {
        const lnAccnt = sanitizeText(ln.ACCNT || '', 80);
        if (isCustomerOrArTransaction({ account: lnAccnt })) {
          excludedCustomerCount++;
          continue;
        }
        const isExplicitApAccount = /\b(accounts payable|a\/p)\b/i.test(lnAccnt);
        const lnName = sanitizeText(ln.NAME || (isExplicitApAccount ? trnsName : ''), 100);
        const isApLine =
          isExplicitApAccount ||
          (!lnAccnt && lnName && vendorNamesSet.has(normalizeLookupKey(lnName)));
        if (!isApLine || !lnName) continue;

        const amt = parseQuickBooksNumber(ln.AMOUNT ?? 0) ?? 0;
        if (amt === 0) continue;
        // In double-entry IIF: negative on A/P increases payable (Credit), positive reduces payable (Debit)
        const kind = amt < 0 ? 'JOURNAL_CREDIT' : 'JOURNAL_DEBIT';
        vendorTransactions.push({
          fingerprint: fnv1aHex(
            `iif|GJ|${lnName}|${isoDate}|${refNo}|${amt}|${blk.lineNo}`
          ),
          qbTxType: 'GENERAL JOURNAL',
          kind,
          vendorName: lnName,
          date: isoDate,
          refNo,
          memo: sanitizeText(ln.MEMO || memo, 260),
          amount: Math.abs(amt),
          paymentMethod: 'Adjustment',
          account: lnAccnt,
          lines: [],
        });
      }
    }
  }

  return {
    vendors,
    items,
    vendorTransactions,
    excludedCustomerCount,
    excludedSamples,
    warnings,
  };
}

function guessFieldForHeader(header: string): QbColumnField {
  const h = normalizeLookupKey(header);
  if (!h) return 'ignore';
  if (h === 'party type' || h === 'entity type' || h === 'record type') return 'party_type';
  if (
    h === 'vendor id' ||
    h === 'listid' ||
    h === 'list id' ||
    h === 'qb id' ||
    h === 'refnum'
  ) {
    return 'vendor_id';
  }
  if (h === 'vendor code' || h === 'account no' || h === 'acct no') return 'vendor_code';
  if (
    h === 'vendor' ||
    h === 'vendor name' ||
    h === 'supplier' ||
    h === 'supplier name' ||
    h === 'company' ||
    h === 'company name' ||
    h === 'name' ||
    h === 'payee'
  ) {
    return 'vendor_name';
  }
  if (h === 'primary vendor' || h === 'preferred vendor' || h === 'pref vend') {
    return 'primary_vendor';
  }
  if (h.includes('phone') || h.includes('mobile') || h.includes('contact')) return 'phone';
  if (h.includes('city') || h.includes('town')) return 'city';
  if (h.includes('address') || h === 'bill from' || h === 'street') return 'address';
  if (h.includes('opening bal') || h === 'open bal' || h === 'opening') return 'opening_balance';
  if (h === 'balance' || h === 'current balance' || h === 'ending balance' || h === 'total balance') {
    return 'current_balance';
  }
  if (h === 'sku' || h === 'item code' || h === 'part no' || h === 'part number' || h === 'code') {
    return 'sku';
  }
  if (h === 'item' || h === 'item name' || h === 'product' || h === 'product name') {
    return 'item_name';
  }
  if (h === 'description' || h === 'purchase desc' || h === 'item description') return 'description';
  if (h === 'category' || h === 'group') return 'category';
  if (h === 'size' || h === 'dimension') return 'size';
  if (h === 'color' || h === 'colour' || h === 'finish') return 'color';
  if (h === 'unit' || h === 'uom' || h === 'u m') return 'unit';
  if (h === 'old qty' || h === 'qty before' || h === 'system qty') return 'old_qty';
  if (h === 'new qty' || h === 'physical qty' || h === 'counted qty') return 'new_qty';
  if (h === 'reason' || h === 'adjustment reason') return 'adjustment_reason';
  if (h === 'qty' || h === 'quantity' || h === 'qty on hand' || h === 'on hand' || h === 'qnty') {
    return 'qty';
  }
  if (
    h === 'cost' ||
    h === 'avg cost' ||
    h === 'unit cost' ||
    h === 'purchase rate' ||
    h === 'purchase price' ||
    h === 'rate'
  ) {
    return 'purchase_rate';
  }
  if (h === 'sales price' || h === 'sale price' || h === 'price') return 'sale_price';
  if (h === 'asset value' || h === 'valuation' || h === 'total value' || h === 'stock value') {
    return 'valuation';
  }
  if (h === 'reorder' || h === 'reorder point' || h === 'reorder level' || h === 'min qty') {
    return 'reorder_level';
  }
  if (h === 'date' || h === 'tx date' || h === 'trans date' || h === 'bill date') return 'tx_date';
  if (h === 'type' || h === 'trans type' || h === 'transaction type') return 'tx_type';
  if (h === 'num' || h === 'no' || h === 'ref' || h === 'ref no' || h === 'voucher' || h === 'bill no' || h === 'docnum') {
    return 'tx_ref';
  }
  if (h === 'debit' || h === 'paid' || h === 'payment') return 'debit';
  if (h === 'credit' || h === 'billed' || h === 'bill amount') return 'credit';
  if (h === 'amount' || h === 'total' || h === 'net amount') return 'amount';
  if (h === 'payment method' || h === 'pay method' || h === 'method') return 'payment_method';
  if (h === 'account' || h === 'split') return 'account';
  if (h === 'memo' || h === 'narration' || h === 'notes') return 'memo';
  return 'ignore';
}

function detectDatasetKindFromHeadersAndSheet(
  sheetName: string,
  headers: string[],
  mapping: Record<string, QbColumnField>
): QuickBooksDatasetKind {
  const s = sheetName.toLowerCase();
  const mappedFields = new Set(Object.values(mapping));
  const joinedHeaders = headers.map((h) => h.toLowerCase()).join(' | ');

  if (
    /\bcustomer\b|\bsales by customer\b|\breceivable\b|\bar aging\b/i.test(s) &&
    !/\bvendor\b/i.test(s)
  ) {
    return 'excluded_customer_data';
  }
  if (mappedFields.has('old_qty') && mappedFields.has('new_qty')) {
    return 'stock_adjustments';
  }
  if (
    (mappedFields.has('tx_date') || mappedFields.has('tx_type') || mappedFields.has('debit') || mappedFields.has('credit')) &&
    (mappedFields.has('vendor_name') || /\b(vendor|ledger|transaction|bill|payment)\b/i.test(s))
  ) {
    return 'vendor_transactions';
  }
  if (
    mappedFields.has('sku') ||
    mappedFields.has('item_name') ||
    /\b(item|inventory|stock|valuation)\b/i.test(s) ||
    /\b(on hand|avg cost|asset value)\b/i.test(joinedHeaders)
  ) {
    return 'inventory';
  }
  if (
    mappedFields.has('vendor_name') ||
    mappedFields.has('opening_balance') ||
    mappedFields.has('current_balance') ||
    /\b(vendor|supplier|payable)\b/i.test(s)
  ) {
    return mappedFields.has('tx_date') ? 'vendor_transactions' : 'vendors';
  }
  return 'vendors';
}

function findHeaderRowIndex(matrix: string[][]): number {
  let bestIdx = 0;
  let bestScore = -1;
  const limit = Math.min(matrix.length, 15);
  for (let i = 0; i < limit; i++) {
    const row = matrix[i];
    const nonEmpty = row.filter((c) => c.trim().length > 0);
    if (nonEmpty.length < 2) continue;
    let recognized = 0;
    for (const cell of nonEmpty) {
      if (guessFieldForHeader(cell) !== 'ignore') recognized++;
    }
    const score = recognized * 3 + nonEmpty.length;
    if (recognized >= 2 && score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx;
}

/**
 * Converts a 2D spreadsheet/CSV matrix (including QuickBooks indented hierarchical reports)
 * into clean normalized ParsedSourceTable rows + extracted report totals.
 */
export function normalizeMatrixToSourceTable(
  sheetName: string,
  rawMatrix: string[][]
): ParsedSourceTable {
  const matrix = rawMatrix.filter((r) => r.some((c) => String(c || '').trim().length > 0));
  if (matrix.length === 0) {
    return {
      sheetName,
      headers: [],
      rows: [],
      detectedKind: 'vendors',
      suggestedMapping: {},
      reportedSummaryTotals: { vendorClosingBalances: {} },
      excludedCustomerRows: 0,
      excludedSamples: [],
    };
  }

  const headerIdx = findHeaderRowIndex(matrix);
  const rawHeaderRow = matrix[headerIdx] || [];
  const colCount = Math.max(
    rawHeaderRow.length,
    ...matrix.slice(headerIdx, headerIdx + 30).map((r) => r.length)
  );

  const headers: string[] = [];
  const usedHeaders = new Set<string>();
  for (let c = 0; c < colCount; c++) {
    let base = sanitizeText(rawHeaderRow[c] || '', 60) || `Column_${c + 1}`;
    let candidate = base;
    let suffix = 2;
    while (usedHeaders.has(candidate)) {
      candidate = `${base}_${suffix++}`;
    }
    usedHeaders.add(candidate);
    headers.push(candidate);
  }

  const suggestedMapping: Record<string, QbColumnField> = {};
  for (const h of headers) {
    suggestedMapping[h] = guessFieldForHeader(h);
  }

  const detectedKind = detectDatasetKindFromHeadersAndSheet(sheetName, headers, suggestedMapping);
  const vendorClosingBalances: Record<string, number> = {};
  let totalInventoryQty: number | undefined;
  let totalInventoryValuation: number | undefined;
  let excludedCustomerRows = 0;
  const excludedSamples: string[] = [];

  const vendorCol = headers.find((h) => suggestedMapping[h] === 'vendor_name') || headers[0];
  const balanceCol = headers.find((h) => suggestedMapping[h] === 'current_balance');
  const amountCol = headers.find((h) => suggestedMapping[h] === 'amount');
  const qtyCol = headers.find((h) => suggestedMapping[h] === 'qty');
  const valCol = headers.find((h) => suggestedMapping[h] === 'valuation');
  const typeCol = headers.find((h) => suggestedMapping[h] === 'tx_type');
  const partyTypeCol = headers.find((h) => suggestedMapping[h] === 'party_type');
  const accountCol = headers.find((h) => suggestedMapping[h] === 'account');
  const dateCol = headers.find((h) => suggestedMapping[h] === 'tx_date');

  const rows: Record<string, string>[] = [];
  let activeHierarchicalVendor = '';

  for (let r = headerIdx + 1; r < matrix.length; r++) {
    const rawRow = matrix[r];
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = String(rawRow[c] ?? '').trim();
    }

    const firstCell = obj[headers[0]] || '';
    const vendorCell = vendorCol ? obj[vendorCol] || '' : firstCell;
    const totalMatch = (firstCell || vendorCell).match(/^total\s+(.+)$/i);
    const isGrandTotal = /^total$/i.test(firstCell.trim()) || /^grand\s+total$/i.test(firstCell.trim());

    if (totalMatch || isGrandTotal) {
      if (isGrandTotal) {
        if (qtyCol && obj[qtyCol]) {
          const q = parseQuickBooksNumber(obj[qtyCol]);
          if (q !== null) totalInventoryQty = q;
        }
        if (valCol && obj[valCol]) {
          const v = parseQuickBooksNumber(obj[valCol]);
          if (v !== null) totalInventoryValuation = v;
        }
      } else if (totalMatch) {
        const grpName = totalMatch[1].trim();
        const balRaw = (balanceCol && obj[balanceCol]) || (amountCol && obj[amountCol]) || '';
        const bal = parseQuickBooksNumber(balRaw);
        if (bal !== null && grpName) {
          vendorClosingBalances[normalizeLookupKey(grpName)] = bal;
        }
      }
      activeHierarchicalVendor = '';
      continue;
    }

    // QuickBooks hierarchical group header row: vendor name in col 0/vendorCol, no date/tx_type/amount
    const nonEmptyCount = headers.filter((h) => obj[h].length > 0).length;
    if (
      detectedKind === 'vendor_transactions' &&
      nonEmptyCount === 1 &&
      vendorCell &&
      (!dateCol || !obj[dateCol]) &&
      (!typeCol || !obj[typeCol])
    ) {
      activeHierarchicalVendor = vendorCell;
      continue;
    }

    // Carry forward hierarchical vendor name into blank child transaction rows
    if (detectedKind === 'vendor_transactions' && vendorCol && !obj[vendorCol] && activeHierarchicalVendor) {
      obj[vendorCol] = activeHierarchicalVendor;
    }

    // Strict Customer Isolation check per row
    if (
      detectedKind === 'excluded_customer_data' ||
      isCustomerOrArTransaction({
        txType: typeCol ? obj[typeCol] : '',
        partyType: partyTypeCol ? obj[partyTypeCol] : '',
        account: accountCol ? obj[accountCol] : '',
      })
    ) {
      excludedCustomerRows++;
      if (excludedSamples.length < 10) {
        excludedSamples.push(
          `Row ${r + 1} (${typeCol ? obj[typeCol] : 'Customer'}): ${vendorCell || firstCell}`
        );
      }
      continue;
    }

    rows.push(obj);
  }

  return {
    sheetName,
    headers,
    rows,
    detectedKind,
    suggestedMapping,
    reportedSummaryTotals: {
      vendorClosingBalances,
      totalInventoryQty,
      totalInventoryValuation,
    },
    excludedCustomerRows,
    excludedSamples,
  };
}

/**
 * Parses an uploaded QuickBooks file (IIF, XLSX, XLS, CSV, TSV, TXT, QBB/QBM/QBW, QBSDK JSON, PDF placeholder).
 */
export function parseQuickBooksSourceFile(params: {
  sourceId: string;
  fileName: string;
  fileSizeBytes: number;
  bytes: Uint8Array;
  forcedFormat?: QuickBooksFileFormat;
  datePref?: QuickBooksDateFormatPref;
  preExtractedPdfTables?: ParsedSourceTable[];
}): StagedQuickBooksFile {
  const {
    sourceId,
    fileName,
    fileSizeBytes,
    bytes,
    forcedFormat = 'auto',
    datePref = 'auto',
    preExtractedPdfTables,
  } = params;

  const decoder = new TextDecoder('utf-8', { fatal: false });
  const textSample = decoder.decode(bytes.slice(0, Math.min(bytes.length, 4096)));
  const detectedFormat = detectQuickBooksFileFormat(fileName, bytes, textSample);
  const effectiveFormat = forcedFormat === 'auto' ? detectedFormat : forcedFormat;
  const contentHash = fnv1aHex(
    `${fileName}|${fileSizeBytes}|${bytes.length}|${textSample.slice(0, 512)}|${bytes[bytes.length - 1] ?? 0}`
  );

  // 1. Unsupported Binary Company / Backup Files (.QBB, .QBM, .QBW)
  if (effectiveFormat === 'qbb' || effectiveFormat === 'qbm' || effectiveFormat === 'qbw') {
    return {
      sourceId,
      fileName,
      fileSizeBytes,
      contentHash,
      selectedFormat: forcedFormat,
      detectedFormat,
      detectedKind: 'unsupported_qb_binary',
      isDirectImportSupported: false,
      compatibilityNotice: buildQbCompatibilityGuide(effectiveFormat),
      requiresOcrVerification: false,
      ocrVerifiedByOwner: false,
      detectedDateFormat: 'MDY',
      tables: [],
      activeTableIndex: 0,
      columnMapping: {},
      warnings: [],
      errors: [
        `Direct parsing of ${effectiveFormat.toUpperCase()} company files is disabled to protect accounting integrity. Follow the QuickBooks export pathway shown below.`,
      ],
      excludedCustomerRecords: 0,
      excludedSamples: [],
    };
  }

  // 2. PDF Reports (Assisted OCR/AI Extraction with Mandatory Owner Verification)
  if (effectiveFormat === 'pdf') {
    const tables = preExtractedPdfTables || [];
    const primary = tables[0];
    return {
      sourceId,
      fileName,
      fileSizeBytes,
      contentHash,
      selectedFormat: forcedFormat,
      detectedFormat,
      detectedKind: tables.length > 0 ? primary.detectedKind : 'pdf_unverified',
      isDirectImportSupported: true,
      requiresOcrVerification: true,
      ocrVerifiedByOwner: false,
      detectedDateFormat: 'MDY',
      tables,
      activeTableIndex: 0,
      columnMapping: primary ? { ...primary.suggestedMapping } : {},
      warnings: [
        'PDF reports undergo assisted extraction and remain marked UNVERIFIED until you review every row and confirm reconciliation.',
      ],
      errors: [],
      excludedCustomerRecords: tables.reduce((s, t) => s + t.excludedCustomerRows, 0),
      excludedSamples: tables.flatMap((t) => t.excludedSamples).slice(0, 10),
    };
  }

  // 3. Windows QBSDK / QODBC Bridge JSON export
  if (effectiveFormat === 'qbsdk_json') {
    const fullText = decoder.decode(bytes);
    const parsedJson = JSON.parse(fullText) as {
      vendors?: ParsedIifVendor[];
      items?: ParsedIifItem[];
      vendorTransactions?: ParsedIifVendorTx[];
      excludedCustomerCount?: number;
    };
    const iifData: ParsedIifResult = {
      vendors: Array.isArray(parsedJson.vendors) ? parsedJson.vendors : [],
      items: Array.isArray(parsedJson.items) ? parsedJson.items : [],
      vendorTransactions: Array.isArray(parsedJson.vendorTransactions)
        ? parsedJson.vendorTransactions
        : [],
      excludedCustomerCount: Number(parsedJson.excludedCustomerCount || 0),
      excludedSamples: [],
      warnings: [],
    };
    return {
      sourceId,
      fileName,
      fileSizeBytes,
      contentHash,
      selectedFormat: forcedFormat,
      detectedFormat,
      detectedKind: 'mixed_iif',
      isDirectImportSupported: true,
      requiresOcrVerification: false,
      ocrVerifiedByOwner: true,
      detectedDateFormat: 'YMD',
      tables: [],
      activeTableIndex: 0,
      columnMapping: {},
      iifData,
      warnings: [],
      errors: [],
      excludedCustomerRecords: iifData.excludedCustomerCount,
      excludedSamples: [],
    };
  }

  // 4. Intuit .IIF
  if (effectiveFormat === 'iif') {
    const fullText = decoder.decode(bytes);
    const iifData = parseQuickBooksIif(fullText, datePref);
    return {
      sourceId,
      fileName,
      fileSizeBytes,
      contentHash,
      selectedFormat: forcedFormat,
      detectedFormat,
      detectedKind: 'mixed_iif',
      isDirectImportSupported: true,
      requiresOcrVerification: false,
      ocrVerifiedByOwner: true,
      detectedDateFormat: datePref === 'DMY' ? 'DMY' : 'MDY',
      tables: [],
      activeTableIndex: 0,
      columnMapping: {},
      iifData,
      warnings: iifData.warnings,
      errors: [],
      excludedCustomerRecords: iifData.excludedCustomerCount,
      excludedSamples: iifData.excludedSamples,
    };
  }

  // 5. Excel (.XLS, .XLSX)
  if (effectiveFormat === 'xlsx' || effectiveFormat === 'xls') {
    let wb: XLSX.WorkBook;
    try {
      wb = XLSX.read(bytes, { type: 'array', raw: false, cellDates: false });
    } catch (err) {
      return {
        sourceId,
        fileName,
        fileSizeBytes,
        contentHash,
        selectedFormat: forcedFormat,
        detectedFormat,
        detectedKind: 'vendors',
        isDirectImportSupported: false,
        requiresOcrVerification: false,
        ocrVerifiedByOwner: false,
        detectedDateFormat: 'MDY',
        tables: [],
        activeTableIndex: 0,
        columnMapping: {},
        warnings: [],
        errors: [
          `Unable to read Excel workbook (${err instanceof Error ? err.message : 'corrupt or unsupported Excel file'}). Try re-exporting from QuickBooks 2011 as .XLSX or .CSV.`,
        ],
        excludedCustomerRecords: 0,
        excludedSamples: [],
      };
    }
    const tables: ParsedSourceTable[] = [];
    for (const sheetName of wb.SheetNames) {
      const sheet = wb.Sheets[sheetName];
      if (!sheet) continue;
      const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
        header: 1,
        defval: '',
        blankrows: false,
      });
      const stringMatrix = matrix.map((row) => row.map((cell) => String(cell ?? '').trim()));
      const tbl = normalizeMatrixToSourceTable(sheetName, stringMatrix);
      if (tbl.headers.length > 0 && (tbl.rows.length > 0 || tbl.excludedCustomerRows > 0)) {
        tables.push(tbl);
      }
    }

    const first = tables[0];
    const dateSamples: string[] = [];
    if (first) {
      const dCol = first.headers.find((h) => first.suggestedMapping[h] === 'tx_date');
      if (dCol) {
        for (const r of first.rows.slice(0, 50)) {
          if (r[dCol]) dateSamples.push(r[dCol]);
        }
      }
    }

    return {
      sourceId,
      fileName,
      fileSizeBytes,
      contentHash,
      selectedFormat: forcedFormat,
      detectedFormat,
      detectedKind: first ? first.detectedKind : 'vendors',
      isDirectImportSupported: true,
      requiresOcrVerification: false,
      ocrVerifiedByOwner: true,
      detectedDateFormat: detectDateFormatFromSamples(dateSamples),
      tables,
      activeTableIndex: 0,
      columnMapping: first ? { ...first.suggestedMapping } : {},
      warnings: tables.length === 0 ? ['No tabular rows detected in workbook.'] : [],
      errors: [],
      excludedCustomerRecords: tables.reduce((s, t) => s + t.excludedCustomerRows, 0),
      excludedSamples: tables.flatMap((t) => t.excludedSamples).slice(0, 10),
    };
  }

  // 6. CSV / TSV / TXT
  const fullText = decoder.decode(bytes);
  const forcedDelim =
    effectiveFormat === 'tsv' ? '\t' : effectiveFormat === 'csv' ? ',' : undefined;
  const matrix = parseDelimitedTextToMatrix(fullText, forcedDelim);
  const table = normalizeMatrixToSourceTable(fileName, matrix);
  const dCol = table.headers.find((h) => table.suggestedMapping[h] === 'tx_date');
  const dateSamples = dCol ? table.rows.slice(0, 50).map((r) => r[dCol] || '') : [];

  return {
    sourceId,
    fileName,
    fileSizeBytes,
    contentHash,
    selectedFormat: forcedFormat,
    detectedFormat,
    detectedKind: table.detectedKind,
    isDirectImportSupported: true,
    requiresOcrVerification: false,
    ocrVerifiedByOwner: true,
    detectedDateFormat: detectDateFormatFromSamples(dateSamples),
    tables: [table],
    activeTableIndex: 0,
    columnMapping: { ...table.suggestedMapping },
    warnings: table.rows.length === 0 && table.excludedCustomerRows === 0 ? ['File contained no importable rows.'] : [],
    errors: [],
    excludedCustomerRecords: table.excludedCustomerRows,
    excludedSamples: table.excludedSamples,
  };
}

function getMappedCell(
  row: Record<string, string>,
  mapping: Record<string, QbColumnField>,
  targetField: QbColumnField
): string {
  for (const [col, field] of Object.entries(mapping)) {
    if (field === targetField && row[col] !== undefined && row[col] !== '') {
      return row[col].trim();
    }
  }
  return '';
}

function convertQbVendorAmountToHubBalance(
  amount: number,
  signConvention: VendorBalanceSignConvention
): number {
  if (amount === 0) return 0;
  if (signConvention === 'qb_positive_is_payable') {
    // In QuickBooks Desktop, positive A/P Vendor Balance = owed TO vendor.
    // In Yahya Business Hub, negative balance = payable owed TO vendor.
    return round2(-amount);
  }
  return round2(amount);
}

export interface BuildQuickBooksPlanInput {
  userId: string;
  userName: string;
  stagedFiles: StagedQuickBooksFile[];
  existingParties: Party[];
  existingProducts: Product[];
  existingProductCosts: Record<string, ProductCost>;
  existingInvoices: Invoice[];
  existingLedgerEntries: LedgerEntry[];
  existingStockAdjustments: StockAdjustment[];
  previouslyImportedHashes?: string[];
  dateFormatPreference?: QuickBooksDateFormatPref;
  vendorBalanceSignConvention?: VendorBalanceSignConvention;
  existingProductQtyPolicy?: ExistingProductQtyPolicy;
  manualVendorMappings?: Record<string, string>;
  manualProductMappings?: Record<string, string>;
}

/**
 * Compiles staged QuickBooks sources into a complete, deterministic, customer-isolated,
 * Firestore-rules-compliant Dry-Run Migration & Reconciliation Plan.
 */
export function buildQuickBooksDryRunPlan(input: BuildQuickBooksPlanInput): QuickBooksDryRunPlan {
  const {
    userId,
    userName,
    stagedFiles,
    existingParties,
    existingProducts,
    existingProductCosts,
    existingInvoices,
    existingLedgerEntries,
    existingStockAdjustments,
    previouslyImportedHashes = [],
    dateFormatPreference = 'auto',
    vendorBalanceSignConvention = 'qb_positive_is_payable',
    existingProductQtyPolicy = 'do_not_overwrite_existing',
    manualVendorMappings = {},
    manualProductMappings = {},
  } = input;

  const warnings: string[] = [];
  const blockingErrors: string[] = [];
  const duplicates: QuickBooksSkippedDuplicate[] = [];
  const failedRecords: QuickBooksFailedRecord[] = [];
  const excludedSamples: string[] = [];
  let excludedCustomerCount = 0;

  if (!userId) {
    blockingErrors.push('Authenticated Owner ID is required to build a migration plan.');
  }

  const prevHashSet = new Set(previouslyImportedHashes);

  // Check file-level errors, OCR verification gate & file duplicates
  const seenFileHashesInBatch = new Set<string>();
  for (const sf of stagedFiles) {
    excludedCustomerCount += sf.excludedCustomerRecords;
    for (const sample of sf.excludedSamples) {
      if (excludedSamples.length < 15) excludedSamples.push(sample);
    }
    if (!sf.isDirectImportSupported) {
      blockingErrors.push(
        `${sf.fileName}: Proprietary QuickBooks file cannot be imported directly. Remove it or upload exported .IIF / .XLSX / .CSV reports.`
      );
      continue;
    }
    if (sf.requiresOcrVerification && !sf.ocrVerifiedByOwner) {
      blockingErrors.push(
        `${sf.fileName}: PDF assisted extraction rows are marked UNVERIFIED. Review and confirm verification checkbox before proceeding.`
      );
    }
    if (seenFileHashesInBatch.has(sf.contentHash)) {
      duplicates.push({
        scope: 'file',
        key: sf.contentHash,
        label: sf.fileName,
        reason: 'Identical file staged more than once in this import batch.',
      });
    } else if (prevHashSet.has(sf.contentHash)) {
      warnings.push(
        `${sf.fileName}: Matches a previously imported file fingerprint. Matching entities and transactions will be checked for duplicates.`
      );
    }
    seenFileHashesInBatch.add(sf.contentHash);
  }

  // Existing entity lookup maps (NEVER match customer-only parties as vendors unless type is vendor/both!)
  const existingVendorsById = new Map<string, Party>();
  const existingVendorsByName = new Map<string, Party>();
  const existingVendorsByPhone = new Map<string, Party>();
  for (const p of existingParties) {
    if (p.type === 'customer') continue; // strict customer isolation
    existingVendorsById.set(p.partyId, p);
    existingVendorsByName.set(normalizeLookupKey(p.name), p);
    const cleanPhone = p.phone.replace(/\D/g, '');
    if (cleanPhone.length >= 7) existingVendorsByPhone.set(cleanPhone, p);
  }

  const existingProductsById = new Map<string, Product>();
  const existingProductsBySku = new Map<string, Product>();
  const existingProductsByName = new Map<string, Product>();
  for (const pr of existingProducts) {
    existingProductsById.set(pr.productId, pr);
    existingProductsBySku.set(normalizeLookupKey(pr.sku), pr);
    existingProductsByName.set(normalizeLookupKey(pr.name), pr);
  }

  const existingInvoiceIdSet = new Set(existingInvoices.map((inv) => inv.invoiceId));
  const existingInvoiceNaturalKeySet = new Set(
    existingInvoices
      .filter((i) => i.type === 'PURCHASE' && i.status !== 'voided')
      .map((i) => `${i.partyId}|${i.date}|${normalizeLookupKey(i.invoiceNo)}|${round2(i.netTotal)}`)
  );
  const existingLedgerIdSet = new Set(existingLedgerEntries.map((l) => l.entryId));
  const existingLedgerNaturalKeySet = new Set(
    existingLedgerEntries.map(
      (l) =>
        `${l.partyId}|${l.date}|${l.entryType}|${normalizeLookupKey(l.invoiceNo)}|${round2(l.debit)}|${round2(l.credit)}`
    )
  );
  const existingAdjustmentIdSet = new Set(existingStockAdjustments.map((a) => a.adjustmentId));

  // Staging accumulators
  interface StagedVendorMeta {
    qbName: string;
    normKey: string;
    qbId: string;
    phone: string;
    city: string;
    notes: string;
    openingBalanceHub: number;
    hasExplicitOpeningBal: boolean;
    reportedClosingBalanceHub: number | null;
    creditLimit: number;
  }

  interface StagedProductMeta {
    sku: string;
    normSku: string;
    name: string;
    normName: string;
    category: string;
    size: string;
    color: string;
    unit: string;
    qtyOnHand: number | null;
    cost: number;
    salePrice: number;
    reorderLevel: number;
    primaryVendorName: string;
    valuationReported: number | null;
  }

  interface StagedVendorTxMeta {
    sourceFile: string;
    rowNumber: number;
    fingerprint: string;
    kind: 'PURCHASE_BILL' | 'PAYMENT_MADE' | 'VENDOR_CREDIT' | 'JOURNAL_DEBIT' | 'JOURNAL_CREDIT' | 'OPENING';
    vendorName: string;
    date: string;
    refNo: string;
    memo: string;
    amount: number;
    paymentMethod: PaymentMethod | 'Adjustment';
    lines: ParsedIifTxLine[];
  }

  interface StagedAdjustmentMeta {
    sourceFile: string;
    rowNumber: number;
    skuOrName: string;
    date: string;
    oldQty: number | null;
    newQty: number;
    reason: string;
    notes: string;
  }

  const stagedVendors = new Map<string, StagedVendorMeta>();
  const stagedProducts = new Map<string, StagedProductMeta>();
  const stagedVendorTxs: StagedVendorTxMeta[] = [];
  const stagedStockAdjustments: StagedAdjustmentMeta[] = [];
  const qbReportedVendorClosingMap = new Map<string, number>();
  let qbReportedTotalInventoryQty: number | null = null;
  let qbReportedTotalInventoryValuation: number | null = null;

  const ensureStagedVendor = (
    name: string,
    patch: Partial<StagedVendorMeta> = {}
  ): StagedVendorMeta => {
    const cleanName = sanitizeText(name, 100);
    const norm = normalizeLookupKey(cleanName);
    const existing = stagedVendors.get(norm) || {
      qbName: cleanName,
      normKey: norm,
      qbId: patch.qbId || '',
      phone: '',
      city: '',
      notes: '',
      openingBalanceHub: 0,
      hasExplicitOpeningBal: false,
      reportedClosingBalanceHub: null,
      creditLimit: 0,
    };
    if (patch.qbId && !existing.qbId) existing.qbId = patch.qbId;
    if (patch.phone && !existing.phone) existing.phone = patch.phone;
    if (patch.city && !existing.city) existing.city = patch.city;
    if (patch.notes) {
      existing.notes = existing.notes
        ? `${existing.notes}; ${patch.notes}`
        : patch.notes;
    }
    if (patch.hasExplicitOpeningBal) {
      existing.openingBalanceHub = patch.openingBalanceHub ?? existing.openingBalanceHub;
      existing.hasExplicitOpeningBal = true;
    }
    if (patch.reportedClosingBalanceHub !== undefined && patch.reportedClosingBalanceHub !== null) {
      existing.reportedClosingBalanceHub = patch.reportedClosingBalanceHub;
    }
    if (patch.creditLimit && patch.creditLimit > existing.creditLimit) {
      existing.creditLimit = patch.creditLimit;
    }
    stagedVendors.set(norm, existing);
    return existing;
  };

  // Extract data from all staged files
  for (const sf of stagedFiles) {
    if (!sf.isDirectImportSupported) continue;
    const effectiveDatePref: QuickBooksDateFormatPref =
      dateFormatPreference === 'auto' ? sf.detectedDateFormat : dateFormatPreference;

    if (sf.iifData) {
      for (const v of sf.iifData.vendors) {
        const openHub = convertQbVendorAmountToHubBalance(
          v.openingBalanceQb,
          vendorBalanceSignConvention
        );
        const curHub = convertQbVendorAmountToHubBalance(
          v.currentBalanceQb,
          vendorBalanceSignConvention
        );
        ensureStagedVendor(v.name, {
          qbId: v.qbId,
          phone: v.phone,
          city: v.city,
          notes: v.addressNote,
          openingBalanceHub: openHub,
          hasExplicitOpeningBal: v.openingBalanceQb !== 0,
          reportedClosingBalanceHub: curHub,
          creditLimit: v.creditLimit,
        });
        if (v.currentBalanceQb !== 0) {
          qbReportedVendorClosingMap.set(normalizeLookupKey(v.name), curHub);
        }
      }

      for (const it of sf.iifData.items) {
        const normSku = normalizeLookupKey(it.sku || it.name);
        stagedProducts.set(normSku, {
          sku: sanitizeText(it.sku || it.name, 40),
          normSku,
          name: sanitizeText(it.name, 120),
          normName: normalizeLookupKey(it.name),
          category: sanitizeText(it.category || 'Hardware & Accessories', 60),
          size: sanitizeText(it.size, 30),
          color: sanitizeText(it.color, 30),
          unit: sanitizeText(it.unit || 'pcs', 24),
          qtyOnHand: it.qtyOnHand,
          cost: round2(it.cost),
          salePrice: round2(it.salePrice || (it.cost > 0 ? round2(it.cost * 1.25) : 0)),
          reorderLevel: Math.max(0, round2(it.reorderLevel)),
          primaryVendorName: it.preferredVendor,
          valuationReported:
            it.qtyOnHand !== null ? round2(it.qtyOnHand * it.cost) : null,
        });
        if (it.preferredVendor) ensureStagedVendor(it.preferredVendor);
      }

      for (let i = 0; i < sf.iifData.vendorTransactions.length; i++) {
        const tx = sf.iifData.vendorTransactions[i];
        ensureStagedVendor(tx.vendorName);
        stagedVendorTxs.push({
          sourceFile: sf.fileName,
          rowNumber: i + 1,
          fingerprint: tx.fingerprint,
          kind: tx.kind,
          vendorName: tx.vendorName,
          date: tx.date,
          refNo: tx.refNo,
          memo: tx.memo,
          amount: tx.amount,
          paymentMethod: tx.paymentMethod,
          lines: tx.lines,
        });
      }
      continue;
    }

    // Tabular Excel / CSV / TSV / TXT / Verified PDF tables
    for (let tIdx = 0; tIdx < sf.tables.length; tIdx++) {
      const table = sf.tables[tIdx];
      const effectiveKind =
        tIdx === sf.activeTableIndex && sf.detectedKind !== 'pdf_unverified'
          ? sf.detectedKind
          : table.detectedKind;
      const mapping =
        tIdx === sf.activeTableIndex && Object.keys(sf.columnMapping).length > 0
          ? sf.columnMapping
          : table.suggestedMapping;

      for (const [k, v] of Object.entries(table.reportedSummaryTotals.vendorClosingBalances)) {
        qbReportedVendorClosingMap.set(
          k,
          convertQbVendorAmountToHubBalance(v, vendorBalanceSignConvention)
        );
      }
      if (table.reportedSummaryTotals.totalInventoryQty !== undefined) {
        qbReportedTotalInventoryQty = round2(
          (qbReportedTotalInventoryQty || 0) + table.reportedSummaryTotals.totalInventoryQty
        );
      }
      if (table.reportedSummaryTotals.totalInventoryValuation !== undefined) {
        qbReportedTotalInventoryValuation = round2(
          (qbReportedTotalInventoryValuation || 0) +
            table.reportedSummaryTotals.totalInventoryValuation
        );
      }

      if (effectiveKind === 'excluded_customer_data') {
        excludedCustomerCount += table.rows.length;
        continue;
      }

      for (let rIdx = 0; rIdx < table.rows.length; rIdx++) {
        const row = table.rows[rIdx];
        const rowNo = rIdx + 2;

        const partyType = getMappedCell(row, mapping, 'party_type');
        const txTypeRaw = getMappedCell(row, mapping, 'tx_type');
        const accountRaw = getMappedCell(row, mapping, 'account');
        if (
          isCustomerOrArTransaction({
            txType: txTypeRaw,
            partyType,
            account: accountRaw,
          })
        ) {
          excludedCustomerCount++;
          if (excludedSamples.length < 15) {
            excludedSamples.push(`${sf.fileName} row ${rowNo}: excluded (${txTypeRaw || partyType})`);
          }
          continue;
        }

        // Handle Stock Adjustments sheet
        if (effectiveKind === 'stock_adjustments') {
          const skuOrName =
            getMappedCell(row, mapping, 'sku') || getMappedCell(row, mapping, 'item_name');
          const newQty = parseQuickBooksNumber(getMappedCell(row, mapping, 'new_qty'));
          const oldQty = parseQuickBooksNumber(getMappedCell(row, mapping, 'old_qty'));
          const dateIso =
            normalizeQuickBooksDate(getMappedCell(row, mapping, 'tx_date'), effectiveDatePref) ||
            new Date().toISOString().slice(0, 10);
          if (!skuOrName || newQty === null || newQty < 0) {
            failedRecords.push({
              sourceFile: sf.fileName,
              rowNumber: rowNo,
              rawSummary: JSON.stringify(row).slice(0, 140),
              reason: 'Missing SKU/item name or invalid physical/new quantity.',
            });
            continue;
          }
          stagedStockAdjustments.push({
            sourceFile: sf.fileName,
            rowNumber: rowNo,
            skuOrName,
            date: dateIso,
            oldQty,
            newQty,
            reason: sanitizeText(
              getMappedCell(row, mapping, 'adjustment_reason') || 'QuickBooks Stock Migration',
              80
            ),
            notes: sanitizeText(getMappedCell(row, mapping, 'memo'), 240),
          });
          continue;
        }

        // Handle Inventory / Item Valuation table
        if (effectiveKind === 'inventory') {
          const rawSku = getMappedCell(row, mapping, 'sku');
          const rawName = getMappedCell(row, mapping, 'item_name') || rawSku;
          if (!rawName && !rawSku) continue;

          const shortName = rawName.includes(':') ? rawName.split(':').pop()!.trim() : rawName;
          const desc = getMappedCell(row, mapping, 'description') || shortName;
          const catFromHierarchy =
            rawName.includes(':') ? rawName.split(':').slice(0, -1).join(' / ').trim() : '';
          const category =
            getMappedCell(row, mapping, 'category') || catFromHierarchy || 'Hardware & Accessories';
          const sku = sanitizeText(rawSku || shortName, 40);
          const qty = parseQuickBooksNumber(getMappedCell(row, mapping, 'qty'));
          const rate = Math.max(
            0,
            parseQuickBooksNumber(getMappedCell(row, mapping, 'purchase_rate')) ?? 0
          );
          const salePriceRaw = parseQuickBooksNumber(getMappedCell(row, mapping, 'sale_price'));
          const valuation = parseQuickBooksNumber(getMappedCell(row, mapping, 'valuation'));
          const effectiveRate =
            rate > 0
              ? rate
              : qty && qty > 0 && valuation && valuation > 0
                ? round2(valuation / qty)
                : 0;
          const salePrice =
            salePriceRaw !== null && salePriceRaw >= 0
              ? salePriceRaw
              : effectiveRate > 0
                ? round2(effectiveRate * 1.25)
                : 0;
          const sizeCell = getMappedCell(row, mapping, 'size');
          const colorCell = getMappedCell(row, mapping, 'color');
          const inferred = extractProductAttributes({ name: `${desc} ${shortName}`, urduAlias: '' });
          const primaryVendorName = getMappedCell(row, mapping, 'primary_vendor');
          if (primaryVendorName) ensureStagedVendor(primaryVendorName);

          const normSku = normalizeLookupKey(sku);
          stagedProducts.set(normSku, {
            sku,
            normSku,
            name: sanitizeText(desc || shortName, 120),
            normName: normalizeLookupKey(desc || shortName),
            category: sanitizeText(category, 60),
            size: sanitizeText(sizeCell || (inferred.size === 'Standard' ? '' : inferred.size), 30),
            color: sanitizeText(colorCell || (inferred.color === '—' ? '' : inferred.color), 30),
            unit: sanitizeText(getMappedCell(row, mapping, 'unit') || 'pcs', 24),
            qtyOnHand: qty,
            cost: round2(effectiveRate),
            salePrice: round2(salePrice),
            reorderLevel: Math.max(
              0,
              parseQuickBooksNumber(getMappedCell(row, mapping, 'reorder_level')) ?? 5
            ),
            primaryVendorName,
            valuationReported: valuation,
          });
          continue;
        }

        // Handle Vendor Transactions / Vendor Ledger table
        if (effectiveKind === 'vendor_transactions') {
          const vendorName = getMappedCell(row, mapping, 'vendor_name');
          const rawDate = getMappedCell(row, mapping, 'tx_date');
          const refNo = sanitizeText(getMappedCell(row, mapping, 'tx_ref') || `QB-${rowNo}`, 40);
          const memo = sanitizeText(getMappedCell(row, mapping, 'memo'), 260);
          const debitVal = parseQuickBooksNumber(getMappedCell(row, mapping, 'debit')) ?? 0;
          const creditVal = parseQuickBooksNumber(getMappedCell(row, mapping, 'credit')) ?? 0;
          const amtVal = parseQuickBooksNumber(getMappedCell(row, mapping, 'amount'));
          const curBalVal = parseQuickBooksNumber(getMappedCell(row, mapping, 'current_balance'));
          const payMethodCell = getMappedCell(row, mapping, 'payment_method');

          if (!vendorName) {
            failedRecords.push({
              sourceFile: sf.fileName,
              rowNumber: rowNo,
              rawSummary: JSON.stringify(row).slice(0, 140),
              reason: 'Missing vendor name on transaction row.',
            });
            continue;
          }

          ensureStagedVendor(vendorName, {
            qbId: getMappedCell(row, mapping, 'vendor_id'),
            reportedClosingBalanceHub:
              curBalVal !== null
                ? convertQbVendorAmountToHubBalance(curBalVal, vendorBalanceSignConvention)
                : null,
          });

          const isoDate = normalizeQuickBooksDate(rawDate, effectiveDatePref);
          const upperType = txTypeRaw.toUpperCase();

          // Opening balance row in a transaction report
          if (/opening|bal\s*b\/f|balance\s*forward/i.test(`${txTypeRaw} ${memo}`)) {
            const signedAmt =
              creditVal > 0
                ? -creditVal
                : debitVal > 0
                  ? debitVal
                  : amtVal !== null
                    ? convertQbVendorAmountToHubBalance(amtVal, vendorBalanceSignConvention)
                    : 0;
            if (signedAmt !== 0) {
              stagedVendorTxs.push({
                sourceFile: sf.fileName,
                rowNumber: rowNo,
                fingerprint: fnv1aHex(
                  `tbl|OPENING|${vendorName}|${isoDate || '1970-01-01'}|${refNo}|${signedAmt}|${rowNo}`
                ),
                kind: 'OPENING',
                vendorName,
                date: isoDate || new Date().toISOString().slice(0, 10),
                refNo,
                memo: memo || 'QuickBooks Opening Balance',
                amount: signedAmt,
                paymentMethod: 'Adjustment',
                lines: [],
              });
            }
            continue;
          }

          if (!isoDate) {
            failedRecords.push({
              sourceFile: sf.fileName,
              rowNumber: rowNo,
              rawSummary: `${vendorName} | ${txTypeRaw} | ${rawDate}`,
              reason: `Invalid or missing transaction date "${rawDate}".`,
            });
            continue;
          }

          let kind: StagedVendorTxMeta['kind'] = 'PURCHASE_BILL';
          let txAmount = 0;
          if (creditVal > 0 && debitVal === 0) {
            kind = /journal|adj/i.test(upperType) ? 'JOURNAL_CREDIT' : 'PURCHASE_BILL';
            txAmount = creditVal;
          } else if (debitVal > 0 && creditVal === 0) {
            kind = /credit/i.test(upperType)
              ? 'VENDOR_CREDIT'
              : /journal|adj/i.test(upperType)
                ? 'JOURNAL_DEBIT'
                : 'PAYMENT_MADE';
            txAmount = debitVal;
          } else if (amtVal !== null && amtVal !== 0) {
            if (/bill\s*pmt|payment|check|cheque|advance|paid/i.test(upperType)) {
              kind = 'PAYMENT_MADE';
              txAmount = Math.abs(amtVal);
            } else if (/credit/i.test(upperType)) {
              kind = 'VENDOR_CREDIT';
              txAmount = Math.abs(amtVal);
            } else if (/bill|item\s*receipt|purchase/i.test(upperType)) {
              kind = amtVal < 0 ? 'VENDOR_CREDIT' : 'PURCHASE_BILL';
              txAmount = Math.abs(amtVal);
            } else {
              kind = amtVal < 0 ? 'PAYMENT_MADE' : 'PURCHASE_BILL';
              txAmount = Math.abs(amtVal);
            }
          }

          if (txAmount <= 0) continue;

          // Optional item detail columns inside Vendor Transaction Detail export
          const itemNameCell = getMappedCell(row, mapping, 'item_name');
          const skuCell = getMappedCell(row, mapping, 'sku');
          const qtyCell = parseQuickBooksNumber(getMappedCell(row, mapping, 'qty'));
          const rateCell = parseQuickBooksNumber(getMappedCell(row, mapping, 'purchase_rate'));
          const txLines: ParsedIifTxLine[] = [];
          if (kind === 'PURCHASE_BILL' && (itemNameCell || skuCell)) {
            const qty = qtyCell && qtyCell > 0 ? qtyCell : 1;
            const unitPrice = rateCell && rateCell >= 0 ? rateCell : round2(txAmount / qty);
            txLines.push({
              itemSku: sanitizeText(skuCell || itemNameCell, 40),
              itemName: sanitizeText(itemNameCell || skuCell, 120),
              description: memo,
              qty,
              unitPrice,
              amount: round2(qty * unitPrice),
              account: accountRaw,
            });
          }

          stagedVendorTxs.push({
            sourceFile: sf.fileName,
            rowNumber: rowNo,
            fingerprint: fnv1aHex(
              `tbl|${kind}|${vendorName}|${isoDate}|${refNo}|${txAmount}|${memo}|${rowNo}`
            ),
            kind,
            vendorName,
            date: isoDate,
            refNo,
            memo,
            amount: round2(txAmount),
            paymentMethod:
              kind === 'PAYMENT_MADE'
                ? inferPaymentMethodFromAccountOrMemo(payMethodCell || accountRaw, memo)
                : kind === 'PURCHASE_BILL'
                  ? 'Credit'
                  : 'Adjustment',
            lines: txLines,
          });
          continue;
        }

        // Default: Vendors List / Vendor Balances table
        const vendorName = getMappedCell(row, mapping, 'vendor_name');
        if (!vendorName) continue;
        const qbId = sanitizeText(
          getMappedCell(row, mapping, 'vendor_id') || getMappedCell(row, mapping, 'vendor_code'),
          60
        );
        const phone = sanitizeText(getMappedCell(row, mapping, 'phone'), 30);
        const city = sanitizeText(getMappedCell(row, mapping, 'city'), 60);
        const addr = sanitizeText(getMappedCell(row, mapping, 'address'), 120);
        const memo = sanitizeText(getMappedCell(row, mapping, 'memo') || getMappedCell(row, mapping, 'notes'), 150);
        const openRaw = parseQuickBooksNumber(getMappedCell(row, mapping, 'opening_balance'));
        const curRaw = parseQuickBooksNumber(getMappedCell(row, mapping, 'current_balance'));
        const effectiveBalRaw = openRaw !== null ? openRaw : curRaw;
        const openHub =
          effectiveBalRaw !== null
            ? convertQbVendorAmountToHubBalance(effectiveBalRaw, vendorBalanceSignConvention)
            : 0;
        const curHub =
          curRaw !== null
            ? convertQbVendorAmountToHubBalance(curRaw, vendorBalanceSignConvention)
            : openHub;

        ensureStagedVendor(vendorName, {
          qbId,
          phone,
          city,
          notes: [addr, memo].filter(Boolean).join(' · '),
          openingBalanceHub: openHub,
          hasExplicitOpeningBal: effectiveBalRaw !== null && effectiveBalRaw !== 0,
          reportedClosingBalanceHub: curHub,
        });
        if (curRaw !== null) {
          qbReportedVendorClosingMap.set(normalizeLookupKey(vendorName), curHub);
        }
      }
    }
  }

  // Merge closing balance maps
  for (const [normKey, v] of stagedVendors.entries()) {
    const reported = qbReportedVendorClosingMap.get(normKey);
    if (reported !== undefined && v.reportedClosingBalanceHub === null) {
      v.reportedClosingBalanceHub = reported;
    }
  }

  // Resolve Vendors -> Existing Party OR New Party
  const vendorResolutionMap = new Map<
    string,
    { party: Party; action: 'create' | 'link_existing'; matchReason: string }
  >();
  const vendorMatchCandidates: QuickBooksDryRunPlan['vendorMatchCandidates'] = [];
  const newVendors: Party[] = [];

  for (const [normKey, v] of stagedVendors.entries()) {
    const manualChoice = manualVendorMappings[normKey] || manualVendorMappings[v.qbName];
    let matched: Party | undefined;
    let matchReason = 'Create new vendor';

    if (manualChoice && manualChoice !== '__new__') {
      matched = existingVendorsById.get(manualChoice);
      matchReason = matched ? 'Owner manual mapping' : matchReason;
    } else if (!manualChoice || manualChoice !== '__new__') {
      matched = existingVendorsByName.get(normKey);
      if (matched) {
        matchReason = 'Exact name match';
      } else if (v.phone) {
        const cleanPhone = v.phone.replace(/\D/g, '');
        if (cleanPhone.length >= 7) {
          matched = existingVendorsByPhone.get(cleanPhone);
          if (matched) matchReason = 'Phone number match';
        }
      }
    }

    if (matched) {
      vendorResolutionMap.set(normKey, {
        party: matched,
        action: 'link_existing',
        matchReason,
      });
      vendorMatchCandidates.push({
        qbVendorName: v.qbName,
        qbOriginalId: v.qbId,
        suggestedPartyId: matched.partyId,
        matchReason,
      });
    } else {
      const partyId = buildDeterministicDocId('qb_vnd', v.qbId || normKey || v.qbName);
      const qbTag = v.qbId ? sanitizeText(`QB:${v.qbId}`, 100) : '';
      const newParty: Party = {
        partyId,
        hubId: HUB_ID,
        name: sanitizeText(v.qbName, 100),
        urduName: qbTag,
        type: 'vendor',
        phone: sanitizeText(v.phone, 30),
        city: sanitizeText(v.city, 60),
        openingBalance: 0, // populated accurately below
        currentBalance: 0,
        creditLimit: Math.max(0, v.creditLimit),
        createdBy: userId,
      };
      newVendors.push(newParty);
      vendorResolutionMap.set(normKey, {
        party: newParty,
        action: 'create',
        matchReason: 'New vendor staged',
      });
      vendorMatchCandidates.push({
        qbVendorName: v.qbName,
        qbOriginalId: v.qbId,
        suggestedPartyId: null,
        matchReason: 'New vendor staged',
      });
    }
  }

  // Group transactions by vendor to detect whether chronological transactions exist vs opening balances only
  const txsByVendorNorm = new Map<string, StagedVendorTxMeta[]>();
  for (const tx of stagedVendorTxs) {
    const norm = normalizeLookupKey(tx.vendorName);
    const list = txsByVendorNorm.get(norm) || [];
    list.push(tx);
    txsByVendorNorm.set(norm, list);
  }

  // Resolve Products -> Existing Product OR New Product (preserving Size/Color via encodeProductAttributesInAlias)
  const productResolutionMap = new Map<
    string,
    { product: Product; action: 'create' | 'link_existing'; matchReason: string }
  >();
  const productMatchCandidates: QuickBooksDryRunPlan['productMatchCandidates'] = [];
  const newProducts: Product[] = [];
  const productUpdates: Product[] = [];
  const productCostUpserts: ProductCost[] = [];
  const stockAdjustments: StockAdjustment[] = [];

  for (const [normSku, item] of stagedProducts.entries()) {
    const manualChoice = manualProductMappings[normSku] || manualProductMappings[item.sku];
    let matched: Product | undefined;
    let matchReason = 'Create new SKU';

    if (manualChoice && manualChoice !== '__new__') {
      matched = existingProductsById.get(manualChoice);
      matchReason = matched ? 'Owner manual mapping' : matchReason;
    } else if (manualChoice !== '__new__') {
      matched = existingProductsBySku.get(normSku) || existingProductsByName.get(item.normName);
      if (matched) {
        matchReason = existingProductsBySku.has(normSku) ? 'Exact SKU match' : 'Product name match';
      }
    }

    const primaryVendorRes = item.primaryVendorName
      ? vendorResolutionMap.get(normalizeLookupKey(item.primaryVendorName))
      : undefined;

    if (matched) {
      productResolutionMap.set(normSku, {
        product: matched,
        action: 'link_existing',
        matchReason,
      });
      productMatchCandidates.push({
        qbSkuOrName: item.sku,
        qbName: item.name,
        suggestedProductId: matched.productId,
        matchReason,
      });

      // Strictly do NOT overwrite existing product quantities automatically unless owner explicitly selected stock adjustment reconciliation
      if (
        existingProductQtyPolicy === 'create_stock_adjustment_to_match_qb' &&
        item.qtyOnHand !== null &&
        round2(item.qtyOnHand) !== round2(matched.stockQty)
      ) {
        const diff = round2(item.qtyOnHand - matched.stockQty);
        const adjId = buildDeterministicDocId(
          'qb_adj',
          `${matched.productId}|${item.qtyOnHand}|${matched.stockQty}`
        );
        if (existingAdjustmentIdSet.has(adjId)) {
          duplicates.push({
            scope: 'stock_adjustment',
            key: adjId,
            label: `${matched.sku} (${matched.name})`,
            reason: 'Matching QuickBooks stock reconciliation adjustment already exists.',
          });
        } else {
          const todayIso = new Date().toISOString().slice(0, 10);
          stockAdjustments.push({
            adjustmentId: adjId,
            hubId: HUB_ID,
            productId: matched.productId,
            sku: matched.sku,
            productName: matched.name,
            date: todayIso,
            systemQtyBefore: round2(matched.stockQty),
            physicalQty: Math.max(0, round2(item.qtyOnHand)),
            difference: diff,
            stockQtyAfter: Math.max(0, round2(item.qtyOnHand)),
            reason: 'QuickBooks Stock Reconciliation',
            notes: `Migrated from QB QOH=${item.qtyOnHand} (prior=${matched.stockQty})`,
            createdBy: userId,
          });
          productUpdates.push({
            ...matched,
            stockQty: Math.max(0, round2(item.qtyOnHand)),
          });
        }
      }

      if (!existingProductCosts[matched.productId] && item.cost > 0) {
        productCostUpserts.push({
          productId: matched.productId,
          hubId: HUB_ID,
          purchasePrice: Math.max(0, round2(item.cost)),
          lastPurchaseDate: new Date().toISOString().slice(0, 10),
          updatedBy: userId,
        });
      }
    } else {
      const productId = buildDeterministicDocId('qb_prd', normSku || item.name);
      const initialQty = Math.max(0, round2(item.qtyOnHand ?? 0));
      const encodedAlias = encodeProductAttributesInAlias('', item.size, item.color);
      const newProd: Product = {
        productId,
        hubId: HUB_ID,
        sku: sanitizeText(item.sku, 40) || 'SKU-QB',
        name: sanitizeText(item.name, 120) || 'QuickBooks Item',
        urduAlias: encodedAlias,
        category: sanitizeText(item.category || 'Hardware & Accessories', 60) || 'Hardware & Accessories',
        unit: sanitizeText(item.unit || 'pcs', 24) || 'pcs',
        primaryVendorId: primaryVendorRes?.party.partyId || '',
        salePrice: Math.max(0, round2(item.salePrice)),
        stockQty: initialQty,
        reorderLevel: Math.max(0, round2(item.reorderLevel)),
        createdBy: userId,
      };
      newProducts.push(newProd);
      productResolutionMap.set(normSku, {
        product: newProd,
        action: 'create',
        matchReason: 'New SKU staged',
      });
      productMatchCandidates.push({
        qbSkuOrName: item.sku,
        qbName: item.name,
        suggestedProductId: null,
        matchReason: 'New SKU staged',
      });

      if (item.cost > 0 || !existingProductCosts[productId]) {
        productCostUpserts.push({
          productId,
          hubId: HUB_ID,
          purchasePrice: Math.max(0, round2(item.cost)),
          lastPurchaseDate: item.cost > 0 ? new Date().toISOString().slice(0, 10) : '',
          updatedBy: userId,
        });
      }
    }
  }

  // Also resolve standalone Stock Adjustments uploaded via adjustment sheets
  for (const adj of stagedStockAdjustments) {
    const normKey = normalizeLookupKey(adj.skuOrName);
    const resolved =
      productResolutionMap.get(normKey)?.product ||
      existingProductsBySku.get(normKey) ||
      existingProductsByName.get(normKey);
    if (!resolved) {
      failedRecords.push({
        sourceFile: adj.sourceFile,
        rowNumber: adj.rowNumber,
        rawSummary: adj.skuOrName,
        reason: `No matching product found for stock adjustment SKU/name "${adj.skuOrName}".`,
      });
      continue;
    }
    const beforeQty = adj.oldQty !== null ? round2(adj.oldQty) : round2(resolved.stockQty);
    const diff = round2(adj.newQty - beforeQty);
    if (diff === 0) continue;
    const adjId = buildDeterministicDocId(
      'qb_adj',
      `${resolved.productId}|${adj.date}|${beforeQty}|${adj.newQty}|${adj.reason}`
    );
    if (existingAdjustmentIdSet.has(adjId)) {
      duplicates.push({
        scope: 'stock_adjustment',
        key: adjId,
        label: `${resolved.sku} (${adj.date})`,
        reason: 'Stock adjustment already imported.',
      });
      continue;
    }
    stockAdjustments.push({
      adjustmentId: adjId,
      hubId: HUB_ID,
      productId: resolved.productId,
      sku: resolved.sku,
      productName: resolved.name,
      date: adj.date,
      systemQtyBefore: beforeQty,
      physicalQty: adj.newQty,
      difference: diff,
      stockQtyAfter: adj.newQty,
      reason: adj.reason,
      notes: adj.notes || 'QuickBooks stock adjustment migration',
      createdBy: userId,
    });
  }

  // Build Invoices (PURCHASE), LedgerEntries, and Vendor Balance Reconciliations
  const purchaseInvoices: Invoice[] = [];
  const ledgerEntries: LedgerEntry[] = [];
  const vendorReconciliations: VendorReconciliationRow[] = [];
  const vendorUpdates: PartyBalanceUpdatePlan[] = [];

  const seenInvoiceNaturalInBatch = new Set<string>();
  const seenLedgerNaturalInBatch = new Set<string>();

  let totalPurchaseVolume = 0;
  let totalVendorPayments = 0;
  let totalOpeningPayables = 0;
  let purchaseHistoryLinesCount = 0;

  // Placeholder product for bill summaries that have no itemized SKU lines (Firestore requires 1..30 items on Invoice)
  const fallbackProductForSummary =
    newProducts[0] ||
    existingProducts[0] || {
      productId: 'qb_summary_item',
      sku: 'QB-PUR',
      name: 'QuickBooks Purchase Summary',
      unit: 'lot',
    };

  for (const [normKey, vendorMeta] of stagedVendors.entries()) {
    const resolvedVendor = vendorResolutionMap.get(normKey);
    if (!resolvedVendor) continue;
    const party = resolvedVendor.party;
    const rawTxs = [...(txsByVendorNorm.get(normKey) || [])].sort((a, b) =>
      a.date.localeCompare(b.date)
    );

    const hasExplicitOpeningTx = rawTxs.some((t) => t.kind === 'OPENING');
    let importedPurchases = 0;
    let importedPayments = 0;
    let importedOpeningSigned = 0;
    let txCountForVendor = 0;

    // 1. Opening Balance Handling:
    // If vendor is NEW and has explicit opening balance without an OPENING row in transactions:
    // Record OPENING ledger entry (except if closing == sum(txs), meaning QB current balance already reflects those txs without an extra opening balance!)
    const txNetDeltaSigned = rawTxs.reduce((acc, t) => {
      if (t.kind === 'PURCHASE_BILL' || t.kind === 'JOURNAL_CREDIT') return round2(acc - t.amount);
      if (t.kind === 'PAYMENT_MADE' || t.kind === 'VENDOR_CREDIT' || t.kind === 'JOURNAL_DEBIT') {
        return round2(acc + t.amount);
      }
      if (t.kind === 'OPENING') return round2(acc + t.amount);
      return acc;
    }, 0);

    let impliedOpeningSigned = 0;
    if (!hasExplicitOpeningTx) {
      if (vendorMeta.hasExplicitOpeningBal && rawTxs.length === 0) {
        impliedOpeningSigned = vendorMeta.openingBalanceHub;
      } else if (
        vendorMeta.hasExplicitOpeningBal &&
        vendorMeta.reportedClosingBalanceHub !== null &&
        Math.abs(round2(vendorMeta.reportedClosingBalanceHub - txNetDeltaSigned)) > 0.01
      ) {
        // Carry forward historical opening prior to exported transaction window
        impliedOpeningSigned = round2(vendorMeta.reportedClosingBalanceHub - txNetDeltaSigned);
      }
    }

    if (impliedOpeningSigned !== 0) {
      const openDate = rawTxs[0]?.date || new Date().toISOString().slice(0, 10);
      const debit = impliedOpeningSigned > 0 ? impliedOpeningSigned : 0;
      const credit = impliedOpeningSigned < 0 ? Math.abs(impliedOpeningSigned) : 0;
      const openEntryId = buildDeterministicDocId(
        'qb_ldg',
        `OPENING|${party.partyId}|${openDate}|${debit}|${credit}`
      );
      const natKey = `${party.partyId}|${openDate}|OPENING|qb-open|${debit}|${credit}`;

      if (
        existingLedgerIdSet.has(openEntryId) ||
        existingLedgerNaturalKeySet.has(natKey) ||
        seenLedgerNaturalInBatch.has(natKey)
      ) {
        duplicates.push({
          scope: 'ledger',
          key: openEntryId,
          label: `${party.name} Opening Balance (${openDate})`,
          reason: 'Opening balance ledger entry already exists.',
        });
      } else {
        seenLedgerNaturalInBatch.add(natKey);
        ledgerEntries.push({
          entryId: openEntryId,
          hubId: HUB_ID,
          partyId: party.partyId,
          partyName: party.name,
          invoiceId: '',
          invoiceNo: 'QB-OPEN',
          entryType: 'OPENING',
          date: openDate,
          debit,
          credit,
          paymentMethod: 'Adjustment',
          notes: sanitizeText(
            `QuickBooks migrated opening balance${vendorMeta.qbId ? ` (QB ID: ${vendorMeta.qbId})` : ''}`,
            300
          ),
          createdBy: userId,
        });
        importedOpeningSigned = round2(importedOpeningSigned + impliedOpeningSigned);
        if (impliedOpeningSigned < 0) {
          totalOpeningPayables = round2(totalOpeningPayables + Math.abs(impliedOpeningSigned));
        }
        txCountForVendor++;
      }
    }

    // 2. Chronological Historical Vendor Transactions
    for (const tx of rawTxs) {
      if (tx.kind === 'OPENING') {
        const debit = tx.amount > 0 ? tx.amount : 0;
        const credit = tx.amount < 0 ? Math.abs(tx.amount) : 0;
        const entryId = buildDeterministicDocId('qb_ldg', `${party.partyId}|${tx.fingerprint}`);
        const natKey = `${party.partyId}|${tx.date}|OPENING|${normalizeLookupKey(tx.refNo)}|${debit}|${credit}`;
        if (
          existingLedgerIdSet.has(entryId) ||
          existingLedgerNaturalKeySet.has(natKey) ||
          seenLedgerNaturalInBatch.has(natKey)
        ) {
          duplicates.push({
            scope: 'ledger',
            key: entryId,
            label: `${party.name} ${tx.refNo} (${tx.date})`,
            reason: 'Duplicate opening balance entry.',
          });
          continue;
        }
        seenLedgerNaturalInBatch.add(natKey);
        ledgerEntries.push({
          entryId,
          hubId: HUB_ID,
          partyId: party.partyId,
          partyName: party.name,
          invoiceId: '',
          invoiceNo: sanitizeText(tx.refNo || 'QB-OPEN', 40),
          entryType: 'OPENING',
          date: tx.date,
          debit,
          credit,
          paymentMethod: 'Adjustment',
          notes: sanitizeText(tx.memo || 'QuickBooks Opening Balance', 300),
          createdBy: userId,
        });
        importedOpeningSigned = round2(importedOpeningSigned + tx.amount);
        if (tx.amount < 0) totalOpeningPayables = round2(totalOpeningPayables + Math.abs(tx.amount));
        txCountForVendor++;
        continue;
      }

      if (tx.kind === 'PURCHASE_BILL') {
        // Resolve line items if provided; split cleanly into <= 30 items per Invoice (firestore.rules max 30!)
        const mappedItems: InvoiceItem[] = [];
        for (const ln of tx.lines) {
          const matchedProd =
            productResolutionMap.get(normalizeLookupKey(ln.itemSku))?.product ||
            productResolutionMap.get(normalizeLookupKey(ln.itemName))?.product ||
            existingProductsBySku.get(normalizeLookupKey(ln.itemSku)) ||
            existingProductsByName.get(normalizeLookupKey(ln.itemName));

          const qty = Math.max(0.01, round2(ln.qty || 1));
          const unitPrice = Math.max(0, round2(ln.unitPrice));
          const lineTotal = round2(qty * unitPrice);

          mappedItems.push({
            productId: matchedProd?.productId || fallbackProductForSummary.productId,
            sku: sanitizeText(matchedProd?.sku || ln.itemSku || 'QB-ITEM', 40),
            name: sanitizeText(matchedProd?.name || ln.itemName || 'QuickBooks Purchase Item', 120),
            unit: sanitizeText(matchedProd?.unit || 'pcs', 24),
            qty,
            unitPrice,
            costAtSale: unitPrice,
            lineTotal,
          });
          purchaseHistoryLinesCount++;
        }

        const createInvoiceDoc = mappedItems.length > 0;
        let primaryInvoiceId = '';

        if (createInvoiceDoc) {
          // Chunk into <= 30 items per Firestore Invoice document
          const chunks: InvoiceItem[][] = [];
          for (let i = 0; i < mappedItems.length; i += 30) {
            chunks.push(mappedItems.slice(i, i + 30));
          }
          for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
            const chunkItems = chunks[cIdx];
            const chunkSubtotal = round2(chunkItems.reduce((s, it) => s + it.lineTotal, 0));
            const invNoSuffix = chunks.length > 1 ? `-${cIdx + 1}` : '';
            const invoiceNo = sanitizeText(`QB-${tx.refNo}${invNoSuffix}`, 40);
            const invoiceId = buildDeterministicDocId(
              'qb_inv',
              `${party.partyId}|${tx.fingerprint}|${cIdx}`
            );
            const natInvKey = `${party.partyId}|${tx.date}|${normalizeLookupKey(invoiceNo)}|${chunkSubtotal}`;

            if (
              existingInvoiceIdSet.has(invoiceId) ||
              existingInvoiceNaturalKeySet.has(natInvKey) ||
              seenInvoiceNaturalInBatch.has(natInvKey)
            ) {
              duplicates.push({
                scope: 'invoice',
                key: invoiceId,
                label: `${party.name} Bill ${invoiceNo} (${tx.date})`,
                reason: 'Purchase bill already exists in Hub or staged batch.',
              });
              continue;
            }
            seenInvoiceNaturalInBatch.add(natInvKey);
            if (!primaryInvoiceId) primaryInvoiceId = invoiceId;

            purchaseInvoices.push({
              invoiceId,
              hubId: HUB_ID,
              invoiceNo,
              offlineTag: 'QB2011',
              type: 'PURCHASE',
              partyId: party.partyId,
              partyName: party.name,
              date: tx.date,
              items: chunkItems,
              subtotal: chunkSubtotal,
              discount: 0,
              netTotal: chunkSubtotal,
              amountPaid: 0,
              paymentMethod: 'Credit',
              notes: sanitizeText(
                tx.memo || `Migrated QuickBooks 2011 Bill (${tx.refNo})`,
                300
              ),
              status: 'active',
              createdBy: userId,
              createdByName: sanitizeText(userName || 'Owner', 80),
            });
          }
        }

        const ledgerInvoiceNo = sanitizeText(`QB-${tx.refNo}`, 40);
        const entryId = buildDeterministicDocId('qb_ldg', `${party.partyId}|${tx.fingerprint}`);
        const natLedgerKey = `${party.partyId}|${tx.date}|INVOICE_PURCHASE|${normalizeLookupKey(ledgerInvoiceNo)}|0|${tx.amount}`;

        if (
          existingLedgerIdSet.has(entryId) ||
          existingLedgerNaturalKeySet.has(natLedgerKey) ||
          seenLedgerNaturalInBatch.has(natLedgerKey)
        ) {
          duplicates.push({
            scope: 'ledger',
            key: entryId,
            label: `${party.name} Bill ${ledgerInvoiceNo} (${tx.date})`,
            reason: 'Purchase bill ledger entry already exists.',
          });
          continue;
        }
        seenLedgerNaturalInBatch.add(natLedgerKey);

        ledgerEntries.push({
          entryId,
          hubId: HUB_ID,
          partyId: party.partyId,
          partyName: party.name,
          invoiceId: primaryInvoiceId,
          invoiceNo: ledgerInvoiceNo,
          entryType: 'INVOICE_PURCHASE',
          date: tx.date,
          debit: 0,
          credit: tx.amount,
          paymentMethod: 'Credit',
          notes: sanitizeText(
            tx.memo || `QuickBooks Purchase Bill (${tx.refNo})`,
            300
          ),
          createdBy: userId,
        });
        importedPurchases = round2(importedPurchases + tx.amount);
        totalPurchaseVolume = round2(totalPurchaseVolume + tx.amount);
        txCountForVendor++;
        continue;
      }

      // Payment, Vendor Credit, or Journal Debit/Credit
      const entryType: LedgerEntryType =
        tx.kind === 'JOURNAL_CREDIT' ? 'INVOICE_PURCHASE' : 'PAYMENT_MADE';
      const debit = entryType === 'PAYMENT_MADE' ? tx.amount : 0;
      const credit = entryType === 'INVOICE_PURCHASE' ? tx.amount : 0;
      const ledgerInvoiceNo = sanitizeText(`QB-${tx.refNo}`, 40);
      const entryId = buildDeterministicDocId('qb_ldg', `${party.partyId}|${tx.fingerprint}`);
      const natLedgerKey = `${party.partyId}|${tx.date}|${entryType}|${normalizeLookupKey(ledgerInvoiceNo)}|${debit}|${credit}`;

      if (
        existingLedgerIdSet.has(entryId) ||
        existingLedgerNaturalKeySet.has(natLedgerKey) ||
        seenLedgerNaturalInBatch.has(natLedgerKey)
      ) {
        duplicates.push({
          scope: 'ledger',
          key: entryId,
          label: `${party.name} ${ledgerInvoiceNo} (${tx.date})`,
          reason: 'Vendor payment/adjustment ledger entry already exists.',
        });
        continue;
      }
      seenLedgerNaturalInBatch.add(natLedgerKey);

      const tagPrefix =
        tx.kind === 'VENDOR_CREDIT'
          ? '[QB Vendor Credit] '
          : tx.kind === 'JOURNAL_DEBIT' || tx.kind === 'JOURNAL_CREDIT'
            ? '[QB Journal Adj] '
            : '';

      ledgerEntries.push({
        entryId,
        hubId: HUB_ID,
        partyId: party.partyId,
        partyName: party.name,
        invoiceId: '',
        invoiceNo: ledgerInvoiceNo,
        entryType,
        date: tx.date,
        debit,
        credit,
        paymentMethod: tx.paymentMethod,
        notes: sanitizeText(`${tagPrefix}${tx.memo || tx.refNo}`, 300),
        createdBy: userId,
      });

      if (entryType === 'PAYMENT_MADE') {
        importedPayments = round2(importedPayments + debit);
        totalVendorPayments = round2(totalVendorPayments + debit);
      } else {
        importedPurchases = round2(importedPurchases + credit);
        totalPurchaseVolume = round2(totalPurchaseVolume + credit);
      }
      txCountForVendor++;
    }

    const netImportDelta = round2(importedOpeningSigned - importedPurchases + importedPayments);
    const existingBal = resolvedVendor.action === 'create' ? 0 : round2(party.currentBalance);
    const importedClosingBalance = round2(existingBal + netImportDelta);

    if (resolvedVendor.action === 'create') {
      party.openingBalance = importedOpeningSigned;
      party.currentBalance = importedClosingBalance;
    } else if (netImportDelta !== 0) {
      vendorUpdates.push({
        partyId: party.partyId,
        partyName: party.name,
        existingParty: party,
        nextBalance: importedClosingBalance,
        balanceDelta: netImportDelta,
      });
    }

    const qbReportedClosing =
      vendorMeta.reportedClosingBalanceHub !== null
        ? vendorMeta.reportedClosingBalanceHub
        : null;
    const variance =
      qbReportedClosing !== null
        ? round2(importedClosingBalance - qbReportedClosing)
        : null;

    vendorReconciliations.push({
      vendorKey: normKey,
      qbVendorName: vendorMeta.qbName,
      qbOriginalId: vendorMeta.qbId,
      targetPartyId: party.partyId,
      partyName: party.name,
      action: resolvedVendor.action,
      existingBalance: existingBal,
      qbOpeningBalanceSigned: importedOpeningSigned,
      importedPurchases,
      importedPayments,
      importedClosingBalance,
      qbReportedClosingBalance: qbReportedClosing,
      variance,
      transactionCount: txCountForVendor,
      isBalanced: variance === null || Math.abs(variance) <= 0.05,
    });
  }

  // Sort chronological ledger entries cleanly
  ledgerEntries.sort(compareLedgerEntriesChronologically);

  // Inventory Reconciliation Summary
  const newStockQty = round2(newProducts.reduce((s, p) => s + p.stockQty, 0));
  const existingMatchedQtyDelta = round2(
    stockAdjustments.reduce((s, a) => s + a.difference, 0)
  );
  const importedTotalQty = round2(newStockQty + existingMatchedQtyDelta);
  const costMapNew = new Map(productCostUpserts.map((c) => [c.productId, c.purchasePrice]));
  const importedTotalCostValue = round2(
    newProducts.reduce((s, p) => s + p.stockQty * (costMapNew.get(p.productId) ?? 0), 0)
  );
  const qtyVariance =
    qbReportedTotalInventoryQty !== null
      ? round2(importedTotalQty - qbReportedTotalInventoryQty)
      : null;
  const valuationVariance =
    qbReportedTotalInventoryValuation !== null
      ? round2(importedTotalCostValue - qbReportedTotalInventoryValuation)
      : null;

  if (vendorReconciliations.some((v) => !v.isBalanced)) {
    warnings.push(
      'One or more vendors show a variance between calculated chronological ledger closing balance and QuickBooks reported balance. Review the Vendor Reconciliation table before committing.'
    );
  }

  const totalOperations =
    newVendors.length +
    vendorUpdates.length +
    newProducts.length +
    productUpdates.length +
    productCostUpserts.length +
    purchaseInvoices.length +
    ledgerEntries.length +
    stockAdjustments.length;

  const estimatedBatches = totalOperations === 0 ? 0 : Math.ceil(totalOperations / 350);

  return {
    planId: `qb_plan_${Date.now()}_${fnv1aHex(stagedFiles.map((f) => f.contentHash).join('|'))}`,
    generatedAtIso: new Date().toISOString(),
    sourceFiles: stagedFiles.map((sf) => ({
      sourceId: sf.sourceId,
      fileName: sf.fileName,
      contentHash: sf.contentHash,
      detectedKind: sf.detectedKind,
      requiresOcrVerification: sf.requiresOcrVerification,
      ocrVerifiedByOwner: sf.ocrVerifiedByOwner,
    })),
    newVendors,
    vendorUpdates,
    newProducts,
    productUpdates,
    productCostUpserts,
    purchaseInvoices,
    ledgerEntries,
    stockAdjustments,
    vendorReconciliations,
    inventoryReconciliation: {
      existingSkuCount: existingProducts.length,
      newSkuCount: newProducts.length,
      matchedSkuCount: productMatchCandidates.filter((c) => c.suggestedProductId !== null).length,
      newStockQty,
      existingMatchedQtyDelta,
      qbReportedTotalQty: qbReportedTotalInventoryQty,
      qtyVariance,
      importedTotalCostValue,
      qbReportedTotalValuation: qbReportedTotalInventoryValuation,
      valuationVariance,
      adjustmentsCount: stockAdjustments.length,
      purchaseHistoryLinesCount,
    },
    duplicates,
    excludedCustomerCount,
    excludedCustomerSamples: excludedSamples,
    failedRecords,
    warnings,
    blockingErrors,
    vendorMatchCandidates,
    productMatchCandidates,
    totals: {
      totalFiles: stagedFiles.length,
      totalVendorsCreated: newVendors.length,
      totalVendorsLinked: vendorMatchCandidates.filter((v) => v.suggestedPartyId !== null).length,
      totalProductsCreated: newProducts.length,
      totalProductsUpdated: productUpdates.length,
      totalPurchaseInvoices: purchaseInvoices.length,
      totalLedgerEntries: ledgerEntries.length,
      totalStockAdjustments: stockAdjustments.length,
      totalOperations,
      estimatedBatches,
      totalPurchaseVolume,
      totalVendorPayments,
      totalOpeningPayables,
    },
    canCommit: blockingErrors.length === 0 && totalOperations > 0,
  };
}

export function buildFailedRecordsCsv(plan: QuickBooksDryRunPlan): string {
  const header = ['SourceFile', 'RowNumber', 'Summary', 'Reason'];
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [
    header.join(','),
    ...plan.failedRecords.map((f) =>
      [f.sourceFile, f.rowNumber, f.rawSummary, f.reason].map(esc).join(',')
    ),
    ...plan.duplicates.map((d) =>
      ['DUPLICATE', '-', `${d.scope}: ${d.label}`, d.reason].map(esc).join(',')
    ),
  ];
  return lines.join('\n');
}

export function buildQbSummaryReportText(plan: QuickBooksDryRunPlan): string {
  return [
    `Yahya Business Hub — QuickBooks 2011 Migration Summary`,
    `Plan ID: ${plan.planId}`,
    `Generated: ${plan.generatedAtIso}`,
    ``,
    `Totals:`,
    `- Files Processed: ${plan.totals.totalFiles}`,
    `- New Vendors Staged: ${plan.totals.totalVendorsCreated}`,
    `- Linked Existing Vendors: ${plan.totals.totalVendorsLinked}`,
    `- New SKUs Staged: ${plan.totals.totalProductsCreated}`,
    `- Purchase Bills (PURCHASE): ${plan.totals.totalPurchaseInvoices}`,
    `- Vendor Ledger Entries: ${plan.totals.totalLedgerEntries}`,
    `- Stock Adjustments: ${plan.totals.totalStockAdjustments}`,
    `- Excluded Customer/AR Records: ${plan.excludedCustomerCount}`,
    `- Skipped Duplicates: ${plan.duplicates.length}`,
    `- Failed/Skipped Rows: ${plan.failedRecords.length}`,
    ``,
    `Financial Reconciliation:`,
    `- Opening Payables Migrated: Rs. ${plan.totals.totalOpeningPayables}`,
    `- Total Purchase Volume: Rs. ${plan.totals.totalPurchaseVolume}`,
    `- Total Vendor Payments: Rs. ${plan.totals.totalVendorPayments}`,
    `- New Inventory Cost Valuation: Rs. ${plan.inventoryReconciliation.importedTotalCostValue}`,
  ].join('\n');
}

export const WINDOWS_QBSDK_BRIDGE_TEMPLATES = {
  qodbcSqlQueries: `-- QODBC / QuickBooks 2011 Read-Only Export Queries (Exclude Customers & Sales)
-- 1. Vendors List:
SELECT ListID, Name, AccountNumber, Phone, BillingAddressCity, Balance, CreditLimit FROM Vendor WHERE IsActive = 1

-- 2. Inventory & Item Valuation:
SELECT ListID, Name, ManufacturerPartNumber, PurchaseDesc, PurchaseCost, SalesPrice, QuantityOnHand, ReorderPoint, PrefVendorRefFullName FROM ItemInventory WHERE IsActive = 1

-- 3. Vendor Bills & Payments (Accounts Payable Only):
SELECT TxnID, TxnType, VendorRefFullName, TxnDate, RefNumber, AmountDue, Memo FROM Bill
SELECT TxnID, PayeeEntityRefFullName, TxnDate, RefNumber, Amount, BankAccountRefFullName, Memo FROM BillPaymentCheck`,
  qbsdkJsonContractExample: JSON.stringify(
    {
      format: 'qbsdk_v1',
      excludedCustomerCount: 0,
      vendors: [
        {
          name: 'Al-Noor Hardware Brass Works',
          qbId: '80000012-1301205540',
          phone: '0300-8451234',
          city: 'Gujranwala',
          addressNote: 'GT Road Industrial Estate',
          openingBalanceQb: 25000,
          currentBalanceQb: 40000,
          creditLimit: 500000,
        },
      ],
      items: [
        {
          sku: 'YH-BH-8SS',
          name: '8" Brass Door Handle',
          description: '8" Brass Door Handle Antique Brass',
          itemType: 'INVENTORY',
          category: 'Brass Handles',
          unit: 'pcs',
          cost: 450,
          salePrice: 650,
          qtyOnHand: 40,
          reorderLevel: 10,
          preferredVendor: 'Al-Noor Hardware Brass Works',
          size: '8 inch',
          color: 'Antique Brass',
        },
      ],
      vendorTransactions: [
        {
          fingerprint: 'qbsdk_bill_101',
          qbTxType: 'BILL',
          kind: 'PURCHASE_BILL',
          vendorName: 'Al-Noor Hardware Brass Works',
          date: '2026-01-15',
          refNo: 'BILL-101',
          memo: 'Initial brass stock purchase',
          amount: 18000,
          paymentMethod: 'Credit',
          account: 'Accounts Payable',
          lines: [
            {
              itemSku: 'YH-BH-8SS',
              itemName: '8" Brass Door Handle',
              description: '8 inch batch',
              qty: 40,
              unitPrice: 450,
              amount: 18000,
              account: 'Inventory Asset',
            },
          ],
        },
      ],
    },
    null,
    2
  ),
};
