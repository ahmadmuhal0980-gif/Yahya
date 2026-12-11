import type {
  Expense,
  Invoice,
  LedgerEntry,
  StaffSession,
  StockAdjustment,
  UserProfile,
  UserRole,
} from '../types';
import { round2 } from './accountingEngine';

export interface StaffDirectoryEntry {
  uid: string;
  name: string;
  email: string;
  role: UserRole;
  active: boolean;
}

export interface StaffSessionAuditRow {
  sessionId: string;
  uid: string;
  userName: string;
  userEmail: string;
  role: UserRole;
  loginDate: string;
  deviceLabel: string;
  status: StaffSession['status'];
  presenceLabel: 'Online' | 'Idle / Unclosed' | 'Ended';
  loginAtMs: number | null;
  lastSeenAtMs: number | null;
  logoutAtMs: number | null;
  durationLabel: string;
  sessionInvoicesCount: number;
  sessionGrossCashCollected: number;
  sessionNetCashDrawer: number;
}

export interface StaffAuditSummaryRow {
  uid: string;
  name: string;
  email: string;
  role: UserRole;
  active: boolean;
  sessionCount: number;
  activeSessionCount: number;
  lastLoginAtMs: number | null;
  lastSeenAtMs: number | null;
  lastDeviceLabel: string;
  saleInvoicesCount: number;
  returnInvoicesCount: number;
  purchaseInvoicesCount: number;
  voidedInvoicesCount: number;
  totalActiveInvoicesCount: number;
  salesNetTotal: number;
  returnsNetTotal: number;
  purchasesNetTotal: number;
  creditBilledTotal: number;
  cashFromSales: number;
  cashFromKhataReceipts: number;
  grossCashCollected: number;
  cashRefundsOnReturns: number;
  cashVendorPayouts: number;
  cashExpenses: number;
  totalCashPaidOut: number;
  netCashDrawer: number;
  bankCollected: number;
  bankPaidOut: number;
  stockAdjustmentsCount: number;
}

export interface StaffAuditTimelineItem {
  id: string;
  date: string;
  timestampMs: number | null;
  uid: string;
  staffName: string;
  kind:
    | 'SALE_INVOICE'
    | 'RETURN_INVOICE'
    | 'PURCHASE_BILL'
    | 'VOIDED_INVOICE'
    | 'KHATA_RECEIPT'
    | 'VENDOR_PAYOUT'
    | 'EXPENSE'
    | 'STOCK_ADJUSTMENT';
  refNo: string;
  partyOrItem: string;
  paymentMethod: string;
  totalAmount: number;
  cashDrawerDelta: number;
  bankDelta: number;
  invoice?: Invoice;
}

export interface StaffAuditReport {
  fromDate: string;
  toDate: string;
  staffDirectory: StaffDirectoryEntry[];
  summaryRows: StaffAuditSummaryRow[];
  sessionRows: StaffSessionAuditRow[];
  timeline: StaffAuditTimelineItem[];
  totals: {
    totalStaffWithActivity: number;
    totalSessions: number;
    onlineSessions: number;
    idleSessions: number;
    totalActiveInvoices: number;
    totalVoidedInvoices: number;
    totalGrossCashCollected: number;
    totalCashPaidOut: number;
    totalNetCashDrawer: number;
    totalBankCollected: number;
    totalCreditBilled: number;
  };
}

export function parseFirestoreTimestampMs(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === 'string') {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === 'object') {
    const obj = value as {
      toMillis?: () => number;
      seconds?: number;
      nanoseconds?: number;
      _seconds?: number;
      _nanoseconds?: number;
    };
    if (typeof obj.toMillis === 'function') {
      const ms = obj.toMillis();
      return Number.isFinite(ms) ? ms : null;
    }
    const sec =
      typeof obj.seconds === 'number'
        ? obj.seconds
        : typeof obj._seconds === 'number'
        ? obj._seconds
        : null;
    if (sec !== null && Number.isFinite(sec)) {
      const ns =
        typeof obj.nanoseconds === 'number'
          ? obj.nanoseconds
          : typeof obj._nanoseconds === 'number'
          ? obj._nanoseconds
          : 0;
      return Math.round(sec * 1000 + ns / 1_000_000);
    }
  }
  return null;
}

export function timestampMsToIsoDate(ms: number | null): string {
  if (!ms) return '';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function inferDeviceLabel(userAgent?: string): string {
  const ua = (userAgent || '').trim();
  if (!ua) return 'Browser Session';

  let os = 'Desktop';
  if (/android/i.test(ua)) os = 'Android';
  else if (/iphone|ipad|ipod/i.test(ua)) os = 'iOS';
  else if (/windows/i.test(ua)) os = 'Windows';
  else if (/mac os x|macintosh/i.test(ua)) os = 'macOS';
  else if (/linux/i.test(ua)) os = 'Linux';

  let browser = 'Browser';
  if (/edg\//i.test(ua)) browser = 'Edge';
  else if (/opr\/|opera/i.test(ua)) browser = 'Opera';
  else if (/chrome|crios/i.test(ua)) browser = 'Chrome';
  else if (/firefox|fxios/i.test(ua)) browser = 'Firefox';
  else if (/safari/i.test(ua)) browser = 'Safari';

  return `${os} · ${browser}`.slice(0, 120);
}

export function buildStaffSessionId(uid: string, nowMs = Date.now()): string {
  const safeUid = uid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'staff';
  const rand = Math.random().toString(36).slice(2, 8);
  return `sess_${safeUid}_${nowMs}_${rand}`.slice(0, 128);
}

const ACTIVE_IDLE_THRESHOLD_MS = 10 * 60 * 1000;

export function classifySessionPresence(
  session: Pick<StaffSession, 'status' | 'loginAt' | 'lastSeenAt'>,
  nowMs = Date.now()
): 'Online' | 'Idle / Unclosed' | 'Ended' {
  if (session.status === 'ended') return 'Ended';
  const lastSeenMs = parseFirestoreTimestampMs(session.lastSeenAt);
  const loginMs = parseFirestoreTimestampMs(session.loginAt);
  const refMs = lastSeenMs ?? loginMs;
  if (!refMs) return 'Online';
  return nowMs - refMs <= ACTIVE_IDLE_THRESHOLD_MS ? 'Online' : 'Idle / Unclosed';
}

export function formatSessionDuration(
  loginMs: number | null,
  endMs: number | null
): string {
  if (!loginMs || !endMs || endMs < loginMs) return '—';
  const totalSec = Math.floor((endMs - loginMs) / 1000);
  if (totalSec < 60) return '< 1m';
  const totalMin = Math.floor(totalSec / 60);
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours === 0) return `${mins}m`;
  return `${hours}h ${mins}m`;
}

function createEmptySummaryRow(entry: StaffDirectoryEntry): StaffAuditSummaryRow {
  return {
    uid: entry.uid,
    name: entry.name,
    email: entry.email,
    role: entry.role,
    active: entry.active,
    sessionCount: 0,
    activeSessionCount: 0,
    lastLoginAtMs: null,
    lastSeenAtMs: null,
    lastDeviceLabel: '—',
    saleInvoicesCount: 0,
    returnInvoicesCount: 0,
    purchaseInvoicesCount: 0,
    voidedInvoicesCount: 0,
    totalActiveInvoicesCount: 0,
    salesNetTotal: 0,
    returnsNetTotal: 0,
    purchasesNetTotal: 0,
    creditBilledTotal: 0,
    cashFromSales: 0,
    cashFromKhataReceipts: 0,
    grossCashCollected: 0,
    cashRefundsOnReturns: 0,
    cashVendorPayouts: 0,
    cashExpenses: 0,
    totalCashPaidOut: 0,
    netCashDrawer: 0,
    bankCollected: 0,
    bankPaidOut: 0,
    stockAdjustmentsCount: 0,
  };
}

export function buildStaffAuditReport(params: {
  staffUsers: UserProfile[];
  sessions: StaffSession[];
  invoices: Invoice[];
  ledgerEntries: LedgerEntry[];
  expenses: Expense[];
  stockAdjustments?: StockAdjustment[];
  fromDate: string;
  toDate: string;
  selectedUid?: string;
  search?: string;
  nowMs?: number;
}): StaffAuditReport {
  const {
    staffUsers,
    sessions,
    invoices,
    ledgerEntries,
    expenses,
    stockAdjustments = [],
    fromDate,
    toDate,
    selectedUid = 'ALL',
    search = '',
    nowMs = Date.now(),
  } = params;

  const q = search.trim().toLowerCase();

  // 1. Unified staff directory across users, sessions, and activity records
  const directoryMap = new Map<string, StaffDirectoryEntry>();

  const ensureDirectoryEntry = (
    uid: string,
    fallbackName?: string,
    fallbackEmail?: string,
    fallbackRole?: UserRole,
    fallbackActive?: boolean
  ) => {
    if (!uid) return null;
    const existing = directoryMap.get(uid);
    if (existing) {
      if (fallbackName && existing.name.startsWith('Staff (')) {
        existing.name = fallbackName;
      }
      if (fallbackEmail && !existing.email) {
        existing.email = fallbackEmail;
      }
      return existing;
    }
    const created: StaffDirectoryEntry = {
      uid,
      name: fallbackName || `Staff (${uid.slice(0, 6)})`,
      email: fallbackEmail || '',
      role: fallbackRole || 'representative',
      active: fallbackActive ?? true,
    };
    directoryMap.set(uid, created);
    return created;
  };

  for (const u of staffUsers) {
    directoryMap.set(u.uid, {
      uid: u.uid,
      name: u.name || u.email || `Staff (${u.uid.slice(0, 6)})`,
      email: u.email || '',
      role: u.role,
      active: u.active,
    });
  }
  for (const s of sessions) {
    ensureDirectoryEntry(s.uid, s.userName, s.userEmail, s.role, true);
  }
  for (const inv of invoices) {
    ensureDirectoryEntry(inv.createdBy, inv.createdByName);
  }
  for (const le of ledgerEntries) {
    ensureDirectoryEntry(le.createdBy);
  }
  for (const exp of expenses) {
    ensureDirectoryEntry(exp.createdBy);
  }
  for (const adj of stockAdjustments) {
    ensureDirectoryEntry(adj.createdBy);
  }

  const staffDirectory = Array.from(directoryMap.values()).sort((a, b) =>
    a.name.localeCompare(b.name)
  );

  const summaryMap = new Map<string, StaffAuditSummaryRow>();
  for (const entry of staffDirectory) {
    summaryMap.set(entry.uid, createEmptySummaryRow(entry));
  }

  const invoiceMap = new Map(invoices.map((i) => [i.invoiceId, i]));
  const voidedInvoiceIds = new Set(
    invoices.filter((i) => i.status === 'voided').map((i) => i.invoiceId)
  );

  // Track which invoices already have double-entry payment ledger entries (prevents double counting)
  const invoicePaymentLedgerIds = new Set<string>();
  for (const le of ledgerEntries) {
    if (!le.invoiceId || le.entryId.startsWith('ldg_void_')) continue;
    if (le.entryType === 'PAYMENT_RECEIVED' || le.entryType === 'PAYMENT_MADE') {
      invoicePaymentLedgerIds.add(le.invoiceId);
    }
  }

  const timeline: StaffAuditTimelineItem[] = [];

  const matchesSearchForStaff = (uid: string, extraFields: string[]): boolean => {
    if (!q) return true;
    const member = directoryMap.get(uid);
    if (
      member &&
      (member.name.toLowerCase().includes(q) ||
        member.email.toLowerCase().includes(q) ||
        member.role.toLowerCase().includes(q))
    ) {
      return true;
    }
    return extraFields.some((f) => f && f.toLowerCase().includes(q));
  };

  // 2. Process Invoices (Counts, Totals, Credit Billed, & Timeline)
  for (const inv of invoices) {
    if (inv.date < fromDate || inv.date > toDate) continue;
    if (selectedUid !== 'ALL' && inv.createdBy !== selectedUid) continue;

    const row = summaryMap.get(inv.createdBy);
    if (!row) continue;

    const staffName = row.name || inv.createdByName || inv.createdBy;
    const invCreatedMs = parseFirestoreTimestampMs(inv.createdAt);

    if (inv.status === 'voided') {
      row.voidedInvoicesCount += 1;
      if (matchesSearchForStaff(inv.createdBy, [inv.invoiceNo, inv.partyName, inv.notes, 'voided'])) {
        timeline.push({
          id: `tl_inv_${inv.invoiceId}`,
          date: inv.date,
          timestampMs: invCreatedMs,
          uid: inv.createdBy,
          staffName,
          kind: 'VOIDED_INVOICE',
          refNo: inv.invoiceNo,
          partyOrItem: inv.partyName,
          paymentMethod: inv.paymentMethod,
          totalAmount: round2(inv.netTotal),
          cashDrawerDelta: 0,
          bankDelta: 0,
          invoice: inv,
        });
      }
      continue;
    }

    const net = round2(inv.netTotal);
    const paid = round2(inv.amountPaid);

    if (inv.type === 'SALE') {
      row.saleInvoicesCount += 1;
      row.totalActiveInvoicesCount += 1;
      row.salesNetTotal = round2(row.salesNetTotal + net);
      row.creditBilledTotal = round2(row.creditBilledTotal + Math.max(0, net - paid));
    } else if (inv.type === 'RETURN') {
      row.returnInvoicesCount += 1;
      row.totalActiveInvoicesCount += 1;
      row.returnsNetTotal = round2(row.returnsNetTotal + net);
    } else if (inv.type === 'PURCHASE') {
      row.purchaseInvoicesCount += 1;
      row.totalActiveInvoicesCount += 1;
      row.purchasesNetTotal = round2(row.purchasesNetTotal + net);
    }

    // Fallback cash/bank attribution only if invoice has paid > 0 without payment ledger entries
    let invCashDelta = 0;
    let invBankDelta = 0;
    if (paid > 0) {
      if (!invoicePaymentLedgerIds.has(inv.invoiceId)) {
        if (inv.paymentMethod === 'Cash') {
          if (inv.type === 'SALE') {
            row.cashFromSales = round2(row.cashFromSales + paid);
            invCashDelta = paid;
          } else if (inv.type === 'RETURN') {
            row.cashRefundsOnReturns = round2(row.cashRefundsOnReturns + paid);
            invCashDelta = -paid;
          } else if (inv.type === 'PURCHASE') {
            row.cashVendorPayouts = round2(row.cashVendorPayouts + paid);
            invCashDelta = -paid;
          }
        } else if (inv.paymentMethod === 'Bank/JazzCash') {
          if (inv.type === 'SALE') {
            row.bankCollected = round2(row.bankCollected + paid);
            invBankDelta = paid;
          } else {
            row.bankPaidOut = round2(row.bankPaidOut + paid);
            invBankDelta = -paid;
          }
        }
      } else {
        if (inv.paymentMethod === 'Cash') {
          invCashDelta = inv.type === 'SALE' ? paid : -paid;
        } else if (inv.paymentMethod === 'Bank/JazzCash') {
          invBankDelta = inv.type === 'SALE' ? paid : -paid;
        }
      }
    }

    if (matchesSearchForStaff(inv.createdBy, [inv.invoiceNo, inv.partyName, inv.notes, inv.paymentMethod])) {
      timeline.push({
        id: `tl_inv_${inv.invoiceId}`,
        date: inv.date,
        timestampMs: invCreatedMs,
        uid: inv.createdBy,
        staffName,
        kind:
          inv.type === 'SALE'
            ? 'SALE_INVOICE'
            : inv.type === 'RETURN'
            ? 'RETURN_INVOICE'
            : 'PURCHASE_BILL',
        refNo: inv.invoiceNo,
        partyOrItem: inv.partyName,
        paymentMethod: inv.paymentMethod,
        totalAmount: net,
        cashDrawerDelta: round2(invCashDelta),
        bankDelta: round2(invBankDelta),
        invoice: inv,
      });
    }
  }

  // 3. Process Double-Entry Ledger Payments (Cash Drawer Collections & Payouts + Bank/JazzCash)
  for (const le of ledgerEntries) {
    if (le.date < fromDate || le.date > toDate) continue;
    if (selectedUid !== 'ALL' && le.createdBy !== selectedUid) continue;
    if (le.entryId.startsWith('ldg_void_')) continue;
    if (le.invoiceId && voidedInvoiceIds.has(le.invoiceId)) continue;
    if (le.paymentMethod !== 'Cash' && le.paymentMethod !== 'Bank/JazzCash') continue;

    const row = summaryMap.get(le.createdBy);
    if (!row) continue;

    const linkedInv = le.invoiceId ? invoiceMap.get(le.invoiceId) : undefined;
    const isCash = le.paymentMethod === 'Cash';

    if (le.entryType === 'PAYMENT_RECEIVED' && le.credit > 0) {
      const amt = round2(le.credit);
      if (isCash) {
        if (linkedInv?.type === 'SALE') {
          row.cashFromSales = round2(row.cashFromSales + amt);
        } else {
          row.cashFromKhataReceipts = round2(row.cashFromKhataReceipts + amt);
        }
      } else {
        row.bankCollected = round2(row.bankCollected + amt);
      }

      // Only add standalone Khata receipts to timeline (invoice-linked receipts already show on invoice row)
      if (
        !le.invoiceId &&
        matchesSearchForStaff(le.createdBy, [le.partyName, le.notes, le.paymentMethod, 'receipt'])
      ) {
        timeline.push({
          id: `tl_pay_${le.entryId}`,
          date: le.date,
          timestampMs: parseFirestoreTimestampMs(le.createdAt),
          uid: le.createdBy,
          staffName: row.name,
          kind: 'KHATA_RECEIPT',
          refNo: le.invoiceNo || 'RCPT',
          partyOrItem: le.partyName,
          paymentMethod: le.paymentMethod,
          totalAmount: amt,
          cashDrawerDelta: isCash ? amt : 0,
          bankDelta: isCash ? 0 : amt,
        });
      }
    } else if (le.entryType === 'PAYMENT_MADE' && le.debit > 0) {
      const amt = round2(le.debit);
      if (isCash) {
        if (linkedInv?.type === 'RETURN') {
          row.cashRefundsOnReturns = round2(row.cashRefundsOnReturns + amt);
        } else {
          row.cashVendorPayouts = round2(row.cashVendorPayouts + amt);
        }
      } else {
        row.bankPaidOut = round2(row.bankPaidOut + amt);
      }

      if (
        !le.invoiceId &&
        matchesSearchForStaff(le.createdBy, [le.partyName, le.notes, le.paymentMethod, 'payout'])
      ) {
        timeline.push({
          id: `tl_pay_${le.entryId}`,
          date: le.date,
          timestampMs: parseFirestoreTimestampMs(le.createdAt),
          uid: le.createdBy,
          staffName: row.name,
          kind: 'VENDOR_PAYOUT',
          refNo: le.invoiceNo || 'PAY',
          partyOrItem: le.partyName,
          paymentMethod: le.paymentMethod,
          totalAmount: amt,
          cashDrawerDelta: isCash ? -amt : 0,
          bankDelta: isCash ? 0 : -amt,
        });
      }
    }
  }

  // 4. Process Operating Expenses Paid in Cash/Bank
  for (const exp of expenses) {
    if (exp.date < fromDate || exp.date > toDate) continue;
    if (selectedUid !== 'ALL' && exp.createdBy !== selectedUid) continue;
    const row = summaryMap.get(exp.createdBy);
    if (!row) continue;

    const amt = round2(exp.amount);
    const isCash = exp.paymentMethod === 'Cash';
    if (isCash) {
      row.cashExpenses = round2(row.cashExpenses + amt);
    } else {
      row.bankPaidOut = round2(row.bankPaidOut + amt);
    }

    if (matchesSearchForStaff(exp.createdBy, [exp.category, exp.notes, exp.paymentMethod])) {
      timeline.push({
        id: `tl_exp_${exp.expenseId}`,
        date: exp.date,
        timestampMs: parseFirestoreTimestampMs(exp.createdAt),
        uid: exp.createdBy,
        staffName: row.name,
        kind: 'EXPENSE',
        refNo: 'EXP',
        partyOrItem: `${exp.category}${exp.notes ? ` · ${exp.notes}` : ''}`,
        paymentMethod: exp.paymentMethod,
        totalAmount: amt,
        cashDrawerDelta: isCash ? -amt : 0,
        bankDelta: isCash ? 0 : -amt,
      });
    }
  }

  // 5. Process Stock Adjustments Count
  for (const adj of stockAdjustments) {
    if (adj.date < fromDate || adj.date > toDate) continue;
    if (selectedUid !== 'ALL' && adj.createdBy !== selectedUid) continue;
    const row = summaryMap.get(adj.createdBy);
    if (!row) continue;
    row.stockAdjustmentsCount += 1;

    if (matchesSearchForStaff(adj.createdBy, [adj.sku, adj.productName, adj.reason, adj.notes])) {
      timeline.push({
        id: `tl_adj_${adj.adjustmentId}`,
        date: adj.date,
        timestampMs: parseFirestoreTimestampMs(adj.createdAt),
        uid: adj.createdBy,
        staffName: row.name,
        kind: 'STOCK_ADJUSTMENT',
        refNo: adj.sku,
        partyOrItem: `${adj.productName} (${adj.difference >= 0 ? '+' : ''}${adj.difference})`,
        paymentMethod: adj.reason,
        totalAmount: 0,
        cashDrawerDelta: 0,
        bankDelta: 0,
      });
    }
  }

  // 6. Process Staff Login Sessions + Per-Session Activity Attribution
  const filteredSessions = sessions
    .filter((s) => {
      const sDate = s.loginDate || timestampMsToIsoDate(parseFirestoreTimestampMs(s.loginAt));
      if (!sDate || sDate < fromDate || sDate > toDate) return false;
      if (selectedUid !== 'ALL' && s.uid !== selectedUid) return false;
      if (q) {
        return matchesSearchForStaff(s.uid, [
          s.sessionId,
          s.deviceLabel,
          s.status,
          s.userName,
          s.userEmail,
        ]);
      }
      return true;
    })
    .slice()
    .sort((a, b) => {
      const aMs = parseFirestoreTimestampMs(a.loginAt) ?? 0;
      const bMs = parseFirestoreTimestampMs(b.loginAt) ?? 0;
      if (bMs !== aMs) return bMs - aMs;
      return b.sessionId.localeCompare(a.sessionId);
    });

  // Group all user sessions chronologically to determine session time windows
  const userSessionsAsc = new Map<
    string,
    Array<{ sessionId: string; loginDate: string; startMs: number | null; endMs: number | null }>
  >();
  for (const s of filteredSessions) {
    const startMs = parseFirestoreTimestampMs(s.loginAt);
    const logoutMs = parseFirestoreTimestampMs(s.logoutAt);
    const list = userSessionsAsc.get(s.uid) || [];
    list.push({
      sessionId: s.sessionId,
      loginDate: s.loginDate,
      startMs,
      endMs: logoutMs,
    });
    userSessionsAsc.set(s.uid, list);
  }
  for (const list of userSessionsAsc.values()) {
    list.sort((a, b) => (a.startMs ?? 0) - (b.startMs ?? 0));
    for (let i = 0; i < list.length; i++) {
      if (list[i].endMs === null && i + 1 < list.length && list[i + 1].startMs !== null) {
        list[i].endMs = list[i + 1].startMs;
      }
    }
  }

  const findAttributedSessionId = (
    uid: string,
    date: string,
    tsMs: number | null
  ): string | null => {
    const list = userSessionsAsc.get(uid);
    if (!list || list.length === 0) return null;
    if (tsMs !== null) {
      // Match exact session window (5s tolerance for client/server clock skew)
      for (let i = list.length - 1; i >= 0; i--) {
        const w = list[i];
        if (w.startMs !== null && tsMs >= w.startMs - 5000 && (w.endMs === null || tsMs <= w.endMs + 5000)) {
          return w.sessionId;
        }
      }
    }
    // Fallback to latest session on matching calendar date when timestamps are absent
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].loginDate === date) return list[i].sessionId;
    }
    return null;
  };

  const sessionStatsMap = new Map<
    string,
    { invoicesCount: number; grossCash: number; netCash: number }
  >();
  for (const item of timeline) {
    if (
      item.kind === 'SALE_INVOICE' ||
      item.kind === 'RETURN_INVOICE' ||
      item.kind === 'PURCHASE_BILL' ||
      item.kind === 'KHATA_RECEIPT' ||
      item.kind === 'VENDOR_PAYOUT' ||
      item.kind === 'EXPENSE'
    ) {
      const sid = findAttributedSessionId(item.uid, item.date, item.timestampMs);
      if (!sid) continue;
      const st = sessionStatsMap.get(sid) || {
        invoicesCount: 0,
        grossCash: 0,
        netCash: 0,
      };
      if (
        item.kind === 'SALE_INVOICE' ||
        item.kind === 'RETURN_INVOICE' ||
        item.kind === 'PURCHASE_BILL'
      ) {
        st.invoicesCount += 1;
      }
      if (item.cashDrawerDelta > 0) {
        st.grossCash = round2(st.grossCash + item.cashDrawerDelta);
      }
      st.netCash = round2(st.netCash + item.cashDrawerDelta);
      sessionStatsMap.set(sid, st);
    }
  }

  let onlineSessions = 0;
  let idleSessions = 0;

  const sessionRows: StaffSessionAuditRow[] = filteredSessions.map((s) => {
    const loginAtMs = parseFirestoreTimestampMs(s.loginAt);
    const lastSeenAtMs = parseFirestoreTimestampMs(s.lastSeenAt);
    const logoutAtMs = parseFirestoreTimestampMs(s.logoutAt);
    const presenceLabel = classifySessionPresence(s, nowMs);

    if (presenceLabel === 'Online') onlineSessions += 1;
    else if (presenceLabel === 'Idle / Unclosed') idleSessions += 1;

    const sumRow = summaryMap.get(s.uid);
    if (sumRow) {
      sumRow.sessionCount += 1;
      if (s.status === 'active') sumRow.activeSessionCount += 1;
      if (loginAtMs !== null && (sumRow.lastLoginAtMs === null || loginAtMs > sumRow.lastLoginAtMs)) {
        sumRow.lastLoginAtMs = loginAtMs;
        sumRow.lastDeviceLabel = s.deviceLabel || 'Browser Session';
      }
      const refSeen = lastSeenAtMs ?? loginAtMs;
      if (refSeen !== null && (sumRow.lastSeenAtMs === null || refSeen > sumRow.lastSeenAtMs)) {
        sumRow.lastSeenAtMs = refSeen;
      }
    }

    const st = sessionStatsMap.get(s.sessionId);
    return {
      sessionId: s.sessionId,
      uid: s.uid,
      userName: s.userName,
      userEmail: s.userEmail,
      role: s.role,
      loginDate: s.loginDate,
      deviceLabel: s.deviceLabel,
      status: s.status,
      presenceLabel,
      loginAtMs,
      lastSeenAtMs,
      logoutAtMs,
      durationLabel: formatSessionDuration(loginAtMs, logoutAtMs ?? lastSeenAtMs),
      sessionInvoicesCount: st?.invoicesCount || 0,
      sessionGrossCashCollected: st?.grossCash || 0,
      sessionNetCashDrawer: st?.netCash || 0,
    };
  });

  // 7. Finalize Summary Rows & Global Totals
  const summaryRows: StaffAuditSummaryRow[] = [];
  for (const row of summaryMap.values()) {
    if (selectedUid !== 'ALL' && row.uid !== selectedUid) continue;
    row.grossCashCollected = round2(row.cashFromSales + row.cashFromKhataReceipts);
    row.totalCashPaidOut = round2(
      row.cashRefundsOnReturns + row.cashVendorPayouts + row.cashExpenses
    );
    row.netCashDrawer = round2(row.grossCashCollected - row.totalCashPaidOut);

    if (
      q &&
      !matchesSearchForStaff(row.uid, []) &&
      row.sessionCount === 0 &&
      row.totalActiveInvoicesCount === 0 &&
      row.grossCashCollected === 0 &&
      row.totalCashPaidOut === 0
    ) {
      continue;
    }

    summaryRows.push(row);
  }

  summaryRows.sort((a, b) => {
    if (b.netCashDrawer !== a.netCashDrawer) return b.netCashDrawer - a.netCashDrawer;
    if (b.totalActiveInvoicesCount !== a.totalActiveInvoicesCount) {
      return b.totalActiveInvoicesCount - a.totalActiveInvoicesCount;
    }
    return a.name.localeCompare(b.name);
  });

  timeline.sort((a, b) => {
    const dCmp = b.date.localeCompare(a.date);
    if (dCmp !== 0) return dCmp;
    const tCmp = (b.timestampMs ?? 0) - (a.timestampMs ?? 0);
    if (tCmp !== 0) return tCmp;
    return b.id.localeCompare(a.id);
  });

  const totals = {
    totalStaffWithActivity: summaryRows.filter(
      (r) =>
        r.sessionCount > 0 ||
        r.totalActiveInvoicesCount > 0 ||
        r.voidedInvoicesCount > 0 ||
        r.grossCashCollected > 0 ||
        r.totalCashPaidOut > 0
    ).length,
    totalSessions: sessionRows.length,
    onlineSessions,
    idleSessions,
    totalActiveInvoices: summaryRows.reduce((s, r) => s + r.totalActiveInvoicesCount, 0),
    totalVoidedInvoices: summaryRows.reduce((s, r) => s + r.voidedInvoicesCount, 0),
    totalGrossCashCollected: round2(summaryRows.reduce((s, r) => s + r.grossCashCollected, 0)),
    totalCashPaidOut: round2(summaryRows.reduce((s, r) => s + r.totalCashPaidOut, 0)),
    totalNetCashDrawer: round2(summaryRows.reduce((s, r) => s + r.netCashDrawer, 0)),
    totalBankCollected: round2(summaryRows.reduce((s, r) => s + r.bankCollected, 0)),
    totalCreditBilled: round2(summaryRows.reduce((s, r) => s + r.creditBilledTotal, 0)),
  };

  return {
    fromDate,
    toDate,
    staffDirectory,
    summaryRows,
    sessionRows,
    timeline,
    totals,
  };
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const formulaSafe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return `"${formulaSafe.replace(/"/g, '""')}"`;
}

export function buildStaffAuditSummaryCsv(rows: StaffAuditSummaryRow[]): string {
  const headers = [
    'Staff Name',
    'Email',
    'Role',
    'Account Status',
    'Login Sessions',
    'Sale Invoices',
    'Return Invoices',
    'Purchase Bills',
    'Voided Invoices',
    'Sales Net Total (PKR)',
    'Cash From Sales (PKR)',
    'Khata Cash Receipts (PKR)',
    'Gross Cash Collected (PKR)',
    'Cash Refunds & Payouts (PKR)',
    'Net Cash Drawer (PKR)',
    'Bank/JazzCash Collected (PKR)',
    'Credit Billed (PKR)',
  ];

  const lines = rows.map((r) =>
    [
      r.name,
      r.email,
      r.role,
      r.active ? 'Active' : 'Suspended',
      r.sessionCount,
      r.saleInvoicesCount,
      r.returnInvoicesCount,
      r.purchaseInvoicesCount,
      r.voidedInvoicesCount,
      r.salesNetTotal,
      r.cashFromSales,
      r.cashFromKhataReceipts,
      r.grossCashCollected,
      r.totalCashPaidOut,
      r.netCashDrawer,
      r.bankCollected,
      r.creditBilledTotal,
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  return `\uFEFF${[headers.map(escapeCsvCell).join(','), ...lines].join('\n')}`;
}

export function buildStaffSessionsCsv(sessions: StaffSessionAuditRow[]): string {
  const headers = [
    'Session ID',
    'Staff Name',
    'Email',
    'Role',
    'Login Date',
    'Login Time',
    'Last Seen',
    'Logout Time',
    'Duration',
    'Presence Status',
    'Device / Browser',
    'Session Invoices',
    'Session Net Cash (PKR)',
  ];

  const fmtIso = (ms: number | null) => (ms ? new Date(ms).toISOString() : '');

  const lines = sessions.map((s) =>
    [
      s.sessionId,
      s.userName,
      s.userEmail,
      s.role,
      s.loginDate,
      fmtIso(s.loginAtMs),
      fmtIso(s.lastSeenAtMs),
      fmtIso(s.logoutAtMs),
      s.durationLabel,
      s.presenceLabel,
      s.deviceLabel,
      s.sessionInvoicesCount,
      s.sessionNetCashDrawer,
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  return `\uFEFF${[headers.map(escapeCsvCell).join(','), ...lines].join('\n')}`;
}
