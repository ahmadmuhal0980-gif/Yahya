import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Clock,
  Download,
  Eye,
  FileSpreadsheet,
  Lock,
  Receipt,
  Search,
  ShieldCheck,
  Users,
  XCircle,
} from 'lucide-react';
import { todayISO } from '../services/accountingEngine';
import { triggerBlobDownload } from '../services/ownerExportService';
import {
  DEFAULT_APP_SETTINGS,
  formatDisplayCurrency,
  formatDisplayDate,
  formatDisplayTime,
} from '../services/settingsEngine';
import {
  buildStaffAuditReport,
  buildStaffAuditSummaryCsv,
  buildStaffSessionsCsv,
  timestampMsToIsoDate,
  type StaffAuditTimelineItem,
} from '../services/staffAuditEngine';
import { ownerCloseStaleStaffSession } from '../services/staffSessionService';
import {
  isOwnerRole,
  type AppSettings,
  type Expense,
  type Invoice,
  type LedgerEntry,
  type StaffSession,
  type StockAdjustment,
  type UserProfile,
  type UserRole,
} from '../types';

interface StaffAuditViewProps {
  role: UserRole;
  staffUsers: UserProfile[];
  sessions: StaffSession[];
  invoices: Invoice[];
  ledgerEntries: LedgerEntry[];
  expenses: Expense[];
  stockAdjustments: StockAdjustment[];
  settings?: AppSettings;
  sessionListenerError?: string | null;
  onOpenReceipt?: (inv: Invoice) => void;
}

type AuditSectionTab = 'summary' | 'sessions' | 'timeline';

function getMonthStartIso(today: string): string {
  return `${today.slice(0, 7)}-01`;
}

function getDaysAgoIso(days: number): string {
  const d = new Date(Date.now() - days * 86400 * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function timelineKindLabel(kind: StaffAuditTimelineItem['kind']): string {
  switch (kind) {
    case 'SALE_INVOICE':
      return 'Sale Invoice';
    case 'RETURN_INVOICE':
      return 'Return Invoice';
    case 'PURCHASE_BILL':
      return 'Purchase Bill';
    case 'VOIDED_INVOICE':
      return 'Voided Invoice';
    case 'KHATA_RECEIPT':
      return 'Khata Receipt';
    case 'VENDOR_PAYOUT':
      return 'Vendor Payout';
    case 'EXPENSE':
      return 'Expense';
    case 'STOCK_ADJUSTMENT':
      return 'Stock Adjustment';
  }
}

export const StaffAuditView: React.FC<StaffAuditViewProps> = ({
  role,
  staffUsers,
  sessions,
  invoices,
  ledgerEntries,
  expenses,
  stockAdjustments,
  settings = DEFAULT_APP_SETTINGS,
  sessionListenerError,
  onOpenReceipt,
}) => {
  if (!isOwnerRole(role)) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 max-w-lg mx-auto mt-8 text-center">
        <Lock className="w-8 h-8 text-amber-600 mx-auto mb-3" />
        <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
          Owner Access Required
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
          The Staff Audit Trail, individual login logs, and cash drawer reconciliations are restricted strictly to the Business Owner.
        </p>
      </div>
    );
  }

  const today = todayISO();
  const [fromDate, setFromDate] = useState<string>(today);
  const [toDate, setToDate] = useState<string>(today);
  const [selectedUid, setSelectedUid] = useState<string>('ALL');
  const [search, setSearch] = useState<string>('');
  const [activeSection, setActiveSection] = useState<AuditSectionTab>('summary');
  const [inspectedUid, setInspectedUid] = useState<string | null>(null);
  const [closingSessionId, setClosingSessionId] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  const normalizedFrom = fromDate <= toDate ? fromDate : toDate;
  const normalizedTo = fromDate <= toDate ? toDate : fromDate;

  const report = useMemo(
    () =>
      buildStaffAuditReport({
        staffUsers,
        sessions,
        invoices,
        ledgerEntries,
        expenses,
        stockAdjustments,
        fromDate: normalizedFrom,
        toDate: normalizedTo,
        selectedUid,
        search,
      }),
    [
      staffUsers,
      sessions,
      invoices,
      ledgerEntries,
      expenses,
      stockAdjustments,
      normalizedFrom,
      normalizedTo,
      selectedUid,
      search,
    ]
  );

  const inspectedSummary = useMemo(
    () =>
      inspectedUid
        ? report.summaryRows.find((r) => r.uid === inspectedUid) || null
        : report.summaryRows.length === 1
        ? report.summaryRows[0]
        : null,
    [inspectedUid, report.summaryRows]
  );

  const inspectedSessions = useMemo(() => {
    if (!inspectedSummary) return [];
    return report.sessionRows.filter((s) => s.uid === inspectedSummary.uid);
  }, [inspectedSummary, report.sessionRows]);

  const handleCloseStaleSession = async (sessionId: string) => {
    setClosingSessionId(sessionId);
    setActionNotice(null);
    try {
      await ownerCloseStaleStaffSession(sessionId);
      setActionNotice({
        type: 'ok',
        text: 'Session marked as ended and timestamped.',
      });
    } catch (err) {
      setActionNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to end session.',
      });
    } finally {
      setClosingSessionId(null);
    }
  };

  const handleExportSummaryCsv = () => {
    const csv = buildStaffAuditSummaryCsv(report.summaryRows);
    const filename = `yahya-staff-audit-summary-${normalizedFrom}-to-${normalizedTo}.csv`;
    triggerBlobDownload([csv], filename, 'text/csv;charset=utf-8;');
  };

  const handleExportSessionsCsv = () => {
    const csv = buildStaffSessionsCsv(report.sessionRows);
    const filename = `yahya-staff-sessions-${normalizedFrom}-to-${normalizedTo}.csv`;
    triggerBlobDownload([csv], filename, 'text/csv;charset=utf-8;');
  };

  const formatDateTimeCell = (ms: number | null): string => {
    if (!ms) return '—';
    const d = timestampMsToIsoDate(ms);
    return `${formatDisplayDate(d, settings)} · ${formatDisplayTime(ms, settings)}`;
  };

  return (
    <div className="space-y-6">
      {/* Header & Exports */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-amber-600 dark:text-amber-400" />
            <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100 tracking-tight">
              Staff Audit Trail &amp; Cash Drawer Reconciliation
            </h1>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed max-w-2xl">
            Owner-only audit tracking individual staff login sessions, counter invoice counts, and expected physical Cash Drawer collections versus Bank/JazzCash and Credit billing.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportSummaryCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Export Summary CSV
          </button>
          <button
            type="button"
            onClick={handleExportSessionsCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-blue-600 rounded-lg hover:bg-slate-800 dark:hover:bg-blue-700 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export Sessions CSV
          </button>
        </div>
      </div>

      {sessionListenerError && (
        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl px-4 py-3 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>
            Login session stream notice: {sessionListenerError}. Invoice and Cash Drawer calculations below remain live from accounting ledgers.
          </span>
        </div>
      )}

      {sessions.length >= 500 && (
        <div className="bg-slate-100 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-2.5 text-xs text-slate-700 dark:text-slate-300">
          Showing the latest 500 login session logs. Export older historical sessions via the Data Export tab if needed.
        </div>
      )}

      {actionNotice && (
        <div
          className={`rounded-xl px-4 py-2.5 text-xs border ${
            actionNotice.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-200'
              : 'bg-red-50 border-red-200 text-red-800 dark:bg-red-950/40 dark:border-red-800 dark:text-red-200'
          }`}
        >
          {actionNotice.text}
        </div>
      )}

      {/* Filter Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setFromDate(today);
                setToDate(today);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                normalizedFrom === today && normalizedTo === today
                  ? 'bg-slate-900 text-white border-slate-900 dark:bg-blue-600 dark:border-blue-600'
                  : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => {
                setFromDate(getDaysAgoIso(6));
                setToDate(today);
              }}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Last 7 Days
            </button>
            <button
              type="button"
              onClick={() => {
                setFromDate(getMonthStartIso(today));
                setToDate(today);
              }}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              This Month
            </button>
            <button
              type="button"
              onClick={() => {
                setFromDate('2020-01-01');
                setToDate(today);
              }}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              All Time
            </button>
          </div>

          <span className="text-xs text-slate-500 dark:text-slate-400">
            Range: {formatDisplayDate(normalizedFrom, settings)} to{' '}
            {formatDisplayDate(normalizedTo, settings)}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
              From Date
            </label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value || today)}
              className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
              To Date
            </label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value || today)}
              className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
              Staff Member
            </label>
            <select
              value={selectedUid}
              onChange={(e) => {
                setSelectedUid(e.target.value);
                setInspectedUid(e.target.value === 'ALL' ? null : e.target.value);
              }}
              className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
            >
              <option value="ALL">All Staff ({report.staffDirectory.length})</option>
              {report.staffDirectory.map((member) => (
                <option key={member.uid} value={member.uid}>
                  {member.name} ({member.role})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
              Search Invoice, Party, Staff, Device
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Name, INV#, party, browser..."
                className="w-full pl-8 pr-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>
        </div>
      </div>

      {/* 4-Card KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Login Sessions</span>
            <Clock className="w-4 h-4 text-slate-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {report.totals.totalSessions}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            {report.totals.onlineSessions} Online · {report.totals.idleSessions} Idle/Unclosed ·{' '}
            {report.totals.totalStaffWithActivity} Active Staff
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Invoices Processed</span>
            <Receipt className="w-4 h-4 text-slate-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {report.totals.totalActiveInvoices}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Active bills &amp; returns · {report.totals.totalVoidedInvoices} Voided
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Gross Cash Collected</span>
            <Banknote className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {formatDisplayCurrency(report.totals.totalGrossCashCollected, settings)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            Cash Paid Out: {formatDisplayCurrency(report.totals.totalCashPaidOut, settings)}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Net Cash Drawer Expected</span>
            <Users className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          </div>
          <div
            className={`mt-2 text-2xl font-bold tabular-nums ${
              report.totals.totalNetCashDrawer >= 0
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-red-700 dark:text-red-400'
            }`}
          >
            {formatDisplayCurrency(report.totals.totalNetCashDrawer, settings)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            Bank/JazzCash: {formatDisplayCurrency(report.totals.totalBankCollected, settings)} · Credit:{' '}
            {formatDisplayCurrency(report.totals.totalCreditBilled, settings)}
          </div>
        </div>
      </div>

      {/* Section Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
        <button
          type="button"
          onClick={() => setActiveSection('summary')}
          className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors ${
            activeSection === 'summary'
              ? 'bg-slate-900 text-white dark:bg-blue-600'
              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
          }`}
        >
          Staff Summary &amp; Cash Drawer ({report.summaryRows.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveSection('sessions')}
          className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors ${
            activeSection === 'sessions'
              ? 'bg-slate-900 text-white dark:bg-blue-600'
              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
          }`}
        >
          Login Sessions ({report.sessionRows.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveSection('timeline')}
          className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors ${
            activeSection === 'timeline'
              ? 'bg-slate-900 text-white dark:bg-blue-600'
              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
          }`}
        >
          Activity &amp; Cash Timeline ({report.timeline.length})
        </button>
      </div>

      {/* Section 1: Per-Staff Summary & Cash Drawer */}
      {activeSection === 'summary' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Individual Staff Performance &amp; Physical Till Accountability
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Select a staff row to inspect their cash drawer breakdown and counter sessions.
                </p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-4 py-3 font-medium">Staff Member</th>
                    <th className="px-4 py-3 font-medium">Sessions &amp; Last Seen</th>
                    <th className="px-4 py-3 font-medium">Invoices (Sale/Ret/Pur/Void)</th>
                    <th className="px-4 py-3 font-medium text-right">Gross Cash In</th>
                    <th className="px-4 py-3 font-medium text-right">Cash Paid Out</th>
                    <th className="px-4 py-3 font-medium text-right">Net Cash Drawer</th>
                    <th className="px-4 py-3 font-medium text-right">Bank &amp; Credit</th>
                    <th className="px-4 py-3 font-medium text-right">Drill-Down</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {report.summaryRows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={8}
                        className="px-4 py-10 text-center text-slate-500 dark:text-slate-400"
                      >
                        No staff activity found for the selected date range and filters.
                      </td>
                    </tr>
                  ) : (
                    report.summaryRows.map((row) => {
                      const isSelected = inspectedSummary?.uid === row.uid;
                      return (
                        <tr
                          key={row.uid}
                          onClick={() => setInspectedUid(isSelected ? null : row.uid)}
                          className={`cursor-pointer transition-colors ${
                            isSelected
                              ? 'bg-blue-50/70 dark:bg-blue-950/30'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                          }`}
                        >
                          <td className="px-4 py-3 align-top">
                            <div className="font-semibold text-slate-900 dark:text-slate-100">
                              {row.name}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {row.email || '—'}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 capitalize">
                              {row.role} · {row.active ? 'Active' : 'Suspended'}
                            </div>
                          </td>

                          <td className="px-4 py-3 align-top">
                            <div className="font-medium text-slate-900 dark:text-slate-100 tabular-nums">
                              {row.sessionCount} session{row.sessionCount === 1 ? '' : 's'}
                              {row.activeSessionCount > 0 ? ` (${row.activeSessionCount} open)` : ''}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              Last seen: {formatDateTimeCell(row.lastSeenAtMs)}
                            </div>
                            <div className="text-[11px] text-slate-400 dark:text-slate-500">
                              {row.lastDeviceLabel}
                            </div>
                          </td>

                          <td className="px-4 py-3 align-top tabular-nums">
                            <div className="font-semibold text-slate-900 dark:text-slate-100">
                              {row.totalActiveInvoicesCount} active
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              S:{row.saleInvoicesCount} · R:{row.returnInvoicesCount} · P:
                              {row.purchaseInvoicesCount} · V:{row.voidedInvoicesCount}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              Sales Total: {formatDisplayCurrency(row.salesNetTotal, settings)}
                            </div>
                          </td>

                          <td className="px-4 py-3 align-top text-right tabular-nums">
                            <div className="font-medium text-emerald-700 dark:text-emerald-400">
                              {formatDisplayCurrency(row.grossCashCollected, settings)}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              Sales: {formatDisplayCurrency(row.cashFromSales, settings)}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              Khata: {formatDisplayCurrency(row.cashFromKhataReceipts, settings)}
                            </div>
                          </td>

                          <td className="px-4 py-3 align-top text-right tabular-nums">
                            <div className="font-medium text-slate-700 dark:text-slate-300">
                              {formatDisplayCurrency(row.totalCashPaidOut, settings)}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              Ret: {formatDisplayCurrency(row.cashRefundsOnReturns, settings)} · Pay:{' '}
                              {formatDisplayCurrency(row.cashVendorPayouts, settings)}
                            </div>
                            {row.cashExpenses > 0 && (
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                Exp: {formatDisplayCurrency(row.cashExpenses, settings)}
                              </div>
                            )}
                          </td>

                          <td className="px-4 py-3 align-top text-right tabular-nums">
                            <div
                              className={`text-sm font-bold ${
                                row.netCashDrawer >= 0
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-red-700 dark:text-red-400'
                              }`}
                            >
                              {formatDisplayCurrency(row.netCashDrawer, settings)}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              Physical Till
                            </div>
                          </td>

                          <td className="px-4 py-3 align-top text-right tabular-nums">
                            <div className="text-slate-700 dark:text-slate-200">
                              Bank: {formatDisplayCurrency(row.bankCollected, settings)}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              Credit: {formatDisplayCurrency(row.creditBilledTotal, settings)}
                            </div>
                          </td>

                          <td className="px-4 py-3 align-top text-right">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setInspectedUid(isSelected ? null : row.uid);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                            >
                              <Eye className="w-3 h-3" />
                              {isSelected ? 'Hide' : 'Inspect'}
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Drill-down Cash Drawer Reconciliation Card */}
          {inspectedSummary && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Cash Drawer Reconciliation — {inspectedSummary.name}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Period {formatDisplayDate(normalizedFrom, settings)} to{' '}
                    {formatDisplayDate(normalizedTo, settings)} · {inspectedSummary.email}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveSection('timeline')}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  View Activity Timeline
                </button>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-2.5 text-xs">
                  <div className="font-semibold text-slate-900 dark:text-slate-100 pb-1 border-b border-slate-100 dark:border-slate-800">
                    Physical Cash Till Breakdown
                  </div>
                  <div className="flex justify-between tabular-nums">
                    <span className="text-slate-600 dark:text-slate-400">
                      + Cash Received on Sales Invoices
                    </span>
                    <span className="font-medium text-emerald-700 dark:text-emerald-400">
                      {formatDisplayCurrency(inspectedSummary.cashFromSales, settings)}
                    </span>
                  </div>
                  <div className="flex justify-between tabular-nums">
                    <span className="text-slate-600 dark:text-slate-400">
                      + Standalone Khata Cash Receipts
                    </span>
                    <span className="font-medium text-emerald-700 dark:text-emerald-400">
                      {formatDisplayCurrency(inspectedSummary.cashFromKhataReceipts, settings)}
                    </span>
                  </div>
                  <div className="flex justify-between tabular-nums pt-1 border-t border-slate-100 dark:border-slate-800 font-semibold">
                    <span className="text-slate-800 dark:text-slate-200">Gross Cash Collected</span>
                    <span className="text-slate-900 dark:text-slate-100">
                      {formatDisplayCurrency(inspectedSummary.grossCashCollected, settings)}
                    </span>
                  </div>
                  <div className="flex justify-between tabular-nums">
                    <span className="text-slate-600 dark:text-slate-400">
                      − Cash Refunded on Sales Returns
                    </span>
                    <span className="font-medium text-red-700 dark:text-red-400">
                      {formatDisplayCurrency(inspectedSummary.cashRefundsOnReturns, settings)}
                    </span>
                  </div>
                  <div className="flex justify-between tabular-nums">
                    <span className="text-slate-600 dark:text-slate-400">
                      − Cash Paid to Vendors / Purchases
                    </span>
                    <span className="font-medium text-red-700 dark:text-red-400">
                      {formatDisplayCurrency(inspectedSummary.cashVendorPayouts, settings)}
                    </span>
                  </div>
                  <div className="flex justify-between tabular-nums">
                    <span className="text-slate-600 dark:text-slate-400">
                      − Operating Cash Expenses
                    </span>
                    <span className="font-medium text-red-700 dark:text-red-400">
                      {formatDisplayCurrency(inspectedSummary.cashExpenses, settings)}
                    </span>
                  </div>
                  <div className="flex justify-between tabular-nums pt-2 border-t border-slate-200 dark:border-slate-700 text-sm font-bold">
                    <span className="text-slate-900 dark:text-slate-100">
                      Expected Net Cash Drawer
                    </span>
                    <span
                      className={
                        inspectedSummary.netCashDrawer >= 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-700 dark:text-red-400'
                      }
                    >
                      {formatDisplayCurrency(inspectedSummary.netCashDrawer, settings)}
                    </span>
                  </div>
                </div>

                <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-2.5 text-xs">
                  <div className="font-semibold text-slate-900 dark:text-slate-100 pb-1 border-b border-slate-100 dark:border-slate-800">
                    Non-Cash Channels &amp; Counter Activity
                  </div>
                  <div className="flex justify-between tabular-nums">
                    <span className="text-slate-600 dark:text-slate-400">
                      Bank / JazzCash Collected
                    </span>
                    <span className="font-medium text-slate-900 dark:text-slate-100">
                      {formatDisplayCurrency(inspectedSummary.bankCollected, settings)}
                    </span>
                  </div>
                  <div className="flex justify-between tabular-nums">
                    <span className="text-slate-600 dark:text-slate-400">
                      Bank / JazzCash Paid Out
                    </span>
                    <span className="font-medium text-slate-900 dark:text-slate-100">
                      {formatDisplayCurrency(inspectedSummary.bankPaidOut, settings)}
                    </span>
                  </div>
                  <div className="flex justify-between tabular-nums">
                    <span className="text-slate-600 dark:text-slate-400">
                      Credit Billed to Customer Khata
                    </span>
                    <span className="font-medium text-slate-900 dark:text-slate-100">
                      {formatDisplayCurrency(inspectedSummary.creditBilledTotal, settings)}
                    </span>
                  </div>
                  <div className="flex justify-between tabular-nums">
                    <span className="text-slate-600 dark:text-slate-400">
                      Stock Adjustments Recorded
                    </span>
                    <span className="font-medium text-slate-900 dark:text-slate-100">
                      {inspectedSummary.stockAdjustmentsCount}
                    </span>
                  </div>
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                    <div className="font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Recent Login Sessions ({inspectedSessions.length})
                    </div>
                    {inspectedSessions.length === 0 ? (
                      <div className="text-slate-500 dark:text-slate-400">
                        No login session documents logged in this date range.
                      </div>
                    ) : (
                      <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                        {inspectedSessions.slice(0, 5).map((s) => (
                          <div
                            key={s.sessionId}
                            className="flex items-center justify-between gap-2 text-[11px] bg-slate-50 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800 rounded px-2.5 py-1.5"
                          >
                            <div className="min-w-0 truncate">
                              <span className="font-medium text-slate-800 dark:text-slate-200">
                                {formatDateTimeCell(s.loginAtMs)}
                              </span>
                              <span className="text-slate-400"> · {s.deviceLabel}</span>
                            </div>
                            <span className="shrink-0 font-medium text-slate-700 dark:text-slate-300 tabular-nums">
                              {s.presenceLabel} ({s.sessionInvoicesCount} inv)
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Section 2: Individual Staff Login Sessions */}
      {activeSection === 'sessions' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Individual Staff Login &amp; Device Sessions
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Immutable login timestamps, last active heartbeat, duration, device label, and per-session counter output.
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="px-4 py-3 font-medium">Staff Member</th>
                  <th className="px-4 py-3 font-medium">Login Time</th>
                  <th className="px-4 py-3 font-medium">Last Seen / Logout</th>
                  <th className="px-4 py-3 font-medium">Duration</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Device / Browser</th>
                  <th className="px-4 py-3 font-medium text-right">Session Invoices</th>
                  <th className="px-4 py-3 font-medium text-right">Session Net Cash</th>
                  <th className="px-4 py-3 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {report.sessionRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={9}
                      className="px-4 py-10 text-center text-slate-500 dark:text-slate-400"
                    >
                      No login sessions recorded in this date range yet. Sessions log automatically whenever active staff sign in or open the hub.
                    </td>
                  </tr>
                ) : (
                  report.sessionRows.map((s) => (
                    <tr
                      key={s.sessionId}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                    >
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          {s.userName}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {s.userEmail} · <span className="capitalize">{s.role}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-slate-700 dark:text-slate-300 whitespace-nowrap tabular-nums">
                        {formatDateTimeCell(s.loginAtMs)}
                      </td>
                      <td className="px-4 py-3 text-slate-700 dark:text-slate-300 whitespace-nowrap tabular-nums">
                        {s.logoutAtMs
                          ? `Out: ${formatDateTimeCell(s.logoutAtMs)}`
                          : `Seen: ${formatDateTimeCell(s.lastSeenAtMs)}`}
                      </td>
                      <td className="px-4 py-3 text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                        {s.durationLabel}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`inline-block px-2 py-0.5 text-[11px] font-medium rounded border ${
                            s.presenceLabel === 'Online'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
                              : s.presenceLabel === 'Idle / Unclosed'
                              ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800'
                              : 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
                          }`}
                        >
                          {s.presenceLabel}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {s.deviceLabel}
                      </td>
                      <td className="px-4 py-3 text-right font-medium text-slate-900 dark:text-slate-100 tabular-nums">
                        {s.sessionInvoicesCount}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                        {formatDisplayCurrency(s.sessionNetCashDrawer, settings)}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {s.status === 'active' ? (
                          <button
                            type="button"
                            disabled={closingSessionId === s.sessionId}
                            onClick={() => void handleCloseStaleSession(s.sessionId)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                          >
                            <XCircle className="w-3 h-3" />
                            {closingSessionId === s.sessionId ? 'Ending...' : 'End Session'}
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-400">Closed</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Section 3: Activity & Cash Timeline */}
      {activeSection === 'timeline' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Chronological Staff Activity &amp; Cash Drawer Log
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Every invoice, void, Khata receipt, vendor payout, expense, and stock adjustment attributed to the staff user who recorded it.
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="px-4 py-3 font-medium">Date &amp; Time</th>
                  <th className="px-4 py-3 font-medium">Staff Member</th>
                  <th className="px-4 py-3 font-medium">Event Type</th>
                  <th className="px-4 py-3 font-medium">Ref #</th>
                  <th className="px-4 py-3 font-medium">Party / Details</th>
                  <th className="px-4 py-3 font-medium">Method</th>
                  <th className="px-4 py-3 font-medium text-right">Doc Total</th>
                  <th className="px-4 py-3 font-medium text-right">Cash Drawer +/-</th>
                  <th className="px-4 py-3 font-medium text-right">Bank +/-</th>
                  <th className="px-4 py-3 font-medium text-right">Receipt</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {report.timeline.length === 0 ? (
                  <tr>
                    <td
                      colSpan={10}
                      className="px-4 py-10 text-center text-slate-500 dark:text-slate-400"
                    >
                      No activity entries matched your filters.
                    </td>
                  </tr>
                ) : (
                  report.timeline.map((item) => (
                    <tr
                      key={item.id}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                    >
                      <td className="px-4 py-3 whitespace-nowrap text-slate-700 dark:text-slate-300 tabular-nums">
                        <div>{formatDisplayDate(item.date, settings)}</div>
                        {item.timestampMs && (
                          <div className="text-[11px] text-slate-400">
                            {formatDisplayTime(item.timestampMs, settings)}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {item.staffName}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`inline-block px-2 py-0.5 text-[11px] font-medium rounded border ${
                            item.kind === 'VOIDED_INVOICE'
                              ? 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800'
                              : item.kind === 'SALE_INVOICE' || item.kind === 'KHATA_RECEIPT'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                              : 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
                          }`}
                        >
                          {timelineKindLabel(item.kind)}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {item.refNo}
                      </td>
                      <td className="px-4 py-3 text-slate-700 dark:text-slate-300 max-w-[240px] truncate">
                        {item.partyOrItem}
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {item.paymentMethod}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-900 dark:text-slate-100">
                        {item.totalAmount > 0
                          ? formatDisplayCurrency(item.totalAmount, settings)
                          : '—'}
                      </td>
                      <td
                        className={`px-4 py-3 text-right font-semibold tabular-nums whitespace-nowrap ${
                          item.cashDrawerDelta > 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : item.cashDrawerDelta < 0
                            ? 'text-red-700 dark:text-red-400'
                            : 'text-slate-400'
                        }`}
                      >
                        {item.cashDrawerDelta === 0
                          ? '—'
                          : `${item.cashDrawerDelta > 0 ? '+' : ''}${formatDisplayCurrency(
                              item.cashDrawerDelta,
                              settings
                            )}`}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-300">
                        {item.bankDelta === 0
                          ? '—'
                          : `${item.bankDelta > 0 ? '+' : ''}${formatDisplayCurrency(
                              item.bankDelta,
                              settings
                            )}`}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {item.invoice && onOpenReceipt ? (
                          <button
                            type="button"
                            onClick={() => onOpenReceipt(item.invoice!)}
                            className="px-2.5 py-1 text-[11px] font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            View
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
