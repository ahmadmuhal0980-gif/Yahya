import React, { useEffect, useMemo, useState } from 'react';
import {
  Plus,
  Search,
  ArrowDownLeft,
  ArrowUpRight,
  X,
  Printer,
  FileDown,
  Share2,
} from 'lucide-react';
import {
  compareLedgerEntriesChronologically,
  computePartyReceivablesAndPayables,
  getPartyUnledgeredOpeningBalance,
  reconcilePartyLedgerBalance,
} from '../services/accountingEngine';
import { formatPKR, recordLedgerPayment, todayISO } from '../services/accountingService';
import { BRAND_NAME, buildPartyLedgerReport } from '../services/reportEngine';
import {
  createPartyLedgerPdf,
  downloadPdfDocument,
  sharePdfDocument,
} from '../services/pdfService';
import { VoiceInput } from './VoiceInput';
import { PartyFormModal } from './PartyFormModal';
import { filterPartiesByQuery } from '../services/customerMobileEngine';
import {
  DEFAULT_APP_SETTINGS,
  formatDisplayCurrency,
  formatDisplayDate,
  hasRepresentativePermission,
} from '../services/settingsEngine';
import { safePlayNotificationBeep } from '../services/settingsService';
import type {
  AppSettings,
  Invoice,
  LedgerEntry,
  Party,
  PartyType,
  PaymentMethod,
  UserRole,
} from '../types';

interface LedgerViewProps {
  userId: string;
  role: UserRole;
  parties: Party[];
  ledgerEntries: LedgerEntry[];
  invoices?: Invoice[];
  settings?: AppSettings;
  showNewPartyModalExternal: boolean;
  onCloseNewPartyModalExternal: () => void;
  onOpenNewPartyModalExternal: () => void;
  requestedPartyFilter?: 'ALL' | 'customer' | 'vendor';
  requestedFilterNonce?: number;
  defaultNewPartyType?: PartyType;
}

export const LedgerView: React.FC<LedgerViewProps> = ({
  userId,
  role,
  parties,
  ledgerEntries,
  invoices = [],
  settings = DEFAULT_APP_SETTINGS,
  showNewPartyModalExternal,
  onCloseNewPartyModalExternal,
  onOpenNewPartyModalExternal,
  requestedPartyFilter = 'ALL',
  requestedFilterNonce = 0,
  defaultNewPartyType = 'customer',
}) => {
  const canViewLedgers = hasRepresentativePermission(settings, role, 'viewLedgers');
  const canReceiveCustomerCash = hasRepresentativePermission(
    settings,
    role,
    'createCustomerPayments'
  );
  const canPayVendor = hasRepresentativePermission(settings, role, 'createVendorPayments');
  const canCreateParty =
    role === 'owner' ||
    hasRepresentativePermission(settings, role, 'editPermittedTransactions') ||
    hasRepresentativePermission(settings, role, 'createSalesInvoices') ||
    hasRepresentativePermission(settings, role, 'createPurchaseEntries');
  const fmtMoney = (amt: number) => formatDisplayCurrency(amt, settings);
  const fmtDate = (iso: string) => formatDisplayDate(iso, settings);

  const [filterType, setFilterType] = useState<'ALL' | 'customer' | 'vendor'>(
    requestedPartyFilter
  );
  const [search, setSearch] = useState('');
  const [selectedPartyId, setSelectedPartyId] = useState<string>('');
  const [stmtFromDate, setStmtFromDate] = useState('2020-01-01');
  const [stmtToDate, setStmtToDate] = useState(todayISO);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  // Payment modal state
  const [paymentModalParty, setPaymentModalParty] = useState<Party | null>(null);
  const [payDirection, setPayDirection] = useState<'RECEIVED' | 'MADE'>('RECEIVED');
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('Cash');
  const [payDate, setPayDate] = useState(todayISO());
  const [payNotes, setPayNotes] = useState('');
  const [payIdempotencyKey, setPayIdempotencyKey] = useState(
    () => `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
  );
  const [isSubmittingPay, setIsSubmittingPay] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);

  const canManageVendors =
    role === 'owner' ||
    (role === 'representative' &&
      (canPayVendor ||
        hasRepresentativePermission(settings, role, 'createPurchaseEntries') ||
        canViewLedgers)) ||
    role === 'manager';

  useEffect(() => {
    if (requestedFilterNonce > 0) {
      if (requestedPartyFilter === 'vendor' && !canManageVendors) {
        setFilterType('ALL');
      } else {
        setFilterType(requestedPartyFilter);
      }
    }
  }, [requestedFilterNonce, requestedPartyFilter, canManageVendors]);

  const [modalInitialPartyType, setModalInitialPartyType] = useState<PartyType>(defaultNewPartyType);

  useEffect(() => {
    if (showNewPartyModalExternal) {
      setModalInitialPartyType(canManageVendors ? defaultNewPartyType : 'customer');
    }
  }, [showNewPartyModalExternal, defaultNewPartyType, canManageVendors]);

  const visibleParties = useMemo(() => {
    return filterPartiesByQuery(parties, {
      filterType,
      search,
      canManageVendors,
    });
  }, [parties, filterType, search, canManageVendors]);

  const activeParty = useMemo(
    () =>
      visibleParties.find((p) => p.partyId === selectedPartyId) ||
      visibleParties[0] ||
      null,
    [visibleParties, selectedPartyId]
  );

  const { statementOpening, statementRows } = useMemo(() => {
    if (!activeParty) return { statementOpening: 0, statementRows: [] };
    const allPartyEntries = ledgerEntries
      .filter((e) => e.partyId === activeParty.partyId)
      .slice()
      .sort(compareLedgerEntriesChronologically);

    const unledgeredOpening =
      allPartyEntries.length === 0
        ? Math.round(activeParty.currentBalance * 100) / 100
        : getPartyUnledgeredOpeningBalance(activeParty, allPartyEntries);

    let opening = unledgeredOpening;
    const periodEntries: LedgerEntry[] = [];
    for (const e of allPartyEntries) {
      if (e.date < stmtFromDate) {
        opening = Math.round((opening + e.debit - e.credit) * 100) / 100;
      } else if (e.date <= stmtToDate) {
        periodEntries.push(e);
      }
    }

    let running = opening;
    const rows = periodEntries.map((e) => {
      running = Math.round((running + e.debit - e.credit) * 100) / 100;
      return { ...e, runningBalance: running };
    });

    return { statementOpening: opening, statementRows: rows };
  }, [activeParty, ledgerEntries, stmtFromDate, stmtToDate]);

  const activeReconciliation = useMemo(
    () => (activeParty ? reconcilePartyLedgerBalance(activeParty, ledgerEntries) : null),
    [activeParty, ledgerEntries]
  );

  const activePartyKind: 'vendor' | 'customer' =
    activeParty?.type === 'vendor' ? 'vendor' : 'customer';

  const handleDownloadStatementPdf = () => {
    if (!activeParty) return;
    const rep = buildPartyLedgerReport({
      parties,
      ledgerEntries,
      invoices,
      partyKind: activePartyKind,
      selectedPartyId: activeParty.partyId,
      fromDate: stmtFromDate,
      toDate: stmtToDate,
    });
    const doc = createPartyLedgerPdf(rep, `Period: ${stmtFromDate} to ${stmtToDate}`);
    const safeName = activeParty.name.replace(/[^a-zA-Z0-9_-]/g, '_');
    const filename = `${safeName}-khata-${todayISO()}.pdf`;
    downloadPdfDocument(doc, filename);
    setExportNotice(`Downloaded ${filename}`);
  };

  const handleShareStatementPdf = async () => {
    if (!activeParty) return;
    const rep = buildPartyLedgerReport({
      parties,
      ledgerEntries,
      invoices,
      partyKind: activePartyKind,
      selectedPartyId: activeParty.partyId,
      fromDate: stmtFromDate,
      toDate: stmtToDate,
    });
    const doc = createPartyLedgerPdf(rep, `Period: ${stmtFromDate} to ${stmtToDate}`);
    const safeName = activeParty.name.replace(/[^a-zA-Z0-9_-]/g, '_');
    const filename = `${safeName}-khata-${todayISO()}.pdf`;
    const res = await sharePdfDocument(
      doc,
      filename,
      `${BRAND_NAME} — ${activeParty.name} Khata Statement`,
      `Statement (${stmtFromDate} to ${stmtToDate}) · Closing Balance: ${formatPKR(rep.totals.closingBalance)}`
    );
    setExportNotice(res.message);
  };

  const totals = useMemo(() => {
    const summary = computePartyReceivablesAndPayables(parties, ledgerEntries);
    return {
      receivables: summary.customerReceivables,
      payables: canManageVendors ? summary.vendorPayables : 0,
      customerCredits: summary.customerCredits,
      vendorAdvances: canManageVendors ? summary.vendorAdvances : 0,
      byPartyId: summary.byPartyId,
    };
  }, [parties, ledgerEntries, canManageVendors]);

  const handlePaymentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentModalParty || isSubmittingPay) return;
    const amt = Number(payAmount);
    if (!amt || amt <= 0) return;

    setIsSubmittingPay(true);
    setPayError(null);
    try {
      await recordLedgerPayment({
        idempotencyKey: payIdempotencyKey,
        userId,
        party: paymentModalParty,
        direction: payDirection,
        amount: amt,
        date: payDate,
        paymentMethod: payMethod,
        notes: payNotes,
        isOffline: typeof navigator !== 'undefined' ? !navigator.onLine : false,
        role,
        settings,
      });
      safePlayNotificationBeep(settings);
      setPayIdempotencyKey(`${Date.now()}_${Math.random().toString(36).slice(2, 10)}`);
      setPaymentModalParty(null);
      setPayAmount('');
      setPayNotes('');
      if (settings.preferences.showSuccessMessages) {
        setExportNotice(`Recorded ${fmtMoney(amt)} payment for ${paymentModalParty.name}.`);
      }
    } catch (err) {
      setPayError(err instanceof Error ? err.message : 'Unable to post payment.');
    } finally {
      setIsSubmittingPay(false);
    }
  };

  if (!canViewLedgers) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-sm text-slate-600 dark:text-slate-300">
        Viewing Customer &amp; Vendor Khata Ledgers is currently restricted for Representatives in Settings.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Khata Summary Strip */}
      <div className="no-print grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Total Customer Receivables (Dr)</div>
          <div className="mt-1 text-xl font-bold font-mono tabular-nums text-emerald-700">
            {fmtMoney(totals.receivables)}
          </div>
        </div>
        {canManageVendors && (
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs text-slate-500">Total Vendor Payables (Cr)</div>
            <div className="mt-1 text-xl font-bold font-mono tabular-nums text-red-700">
              {fmtMoney(totals.payables)}
            </div>
          </div>
        )}
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between">
          <div>
            <div className="text-xs text-slate-500">Active Accounts</div>
            <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
              {visibleParties.length}
            </div>
          </div>
          {canCreateParty && (
            <button
              type="button"
              onClick={() => {
                setModalInitialPartyType(
                  filterType === 'vendor' && canManageVendors ? 'vendor' : 'customer'
                );
                onOpenNewPartyModalExternal();
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              {filterType === 'vendor' && canManageVendors ? 'Add Vendor' : 'Add Party'}
            </button>
          )}
        </div>
      </div>

      {/* Master-Detail Khata Ledger Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Party List */}
        <div className="no-print lg:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-3.5 border-b border-slate-200 space-y-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 z-10 pointer-events-none" />
              <VoiceInput
                fieldId="ledger-party-search"
                fieldLabel="Party Search"
                voiceMode="text"
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onVoiceValue={(val) => setSearch(val)}
                placeholder="Search name, mobile, vendor code, city..."
                className="w-full pl-8 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setFilterType('ALL')}
                className={`flex-1 py-1 text-xs font-medium rounded-md transition-colors ${
                  filterType === 'ALL' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                All
              </button>
              <button
                type="button"
                onClick={() => setFilterType('customer')}
                className={`flex-1 py-1 text-xs font-medium rounded-md transition-colors ${
                  filterType === 'customer' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Customers
              </button>
              {canManageVendors && (
                <button
                  type="button"
                  onClick={() => setFilterType('vendor')}
                  className={`flex-1 py-1 text-xs font-medium rounded-md transition-colors ${
                    filterType === 'vendor' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  Vendors
                </button>
              )}
            </div>
          </div>

          <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto">
            {visibleParties.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">No parties match your filter.</div>
            ) : (
              visibleParties.map((p) => {
                const isSelected = activeParty?.partyId === p.partyId;
                return (
                  <button
                    key={p.partyId}
                    type="button"
                    onClick={() => setSelectedPartyId(p.partyId)}
                    className={`w-full text-left px-4 py-3 transition-colors flex items-center justify-between gap-2 ${
                      isSelected ? 'bg-amber-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 truncate">{p.name}</div>
                      <div className="text-xs text-slate-500 truncate mt-0.5">
                        <span className="capitalize">{p.type}</span> ·{' '}
                        <span className="font-mono text-[11px]">{p.partyId}</span>
                        {p.phone ? ` · ${p.phone}` : p.city ? ` · ${p.city}` : ''}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      {(() => {
                        const bal = totals.byPartyId[p.partyId] ?? p.currentBalance;
                        const statusText =
                          bal > 0
                            ? p.type === 'vendor'
                              ? 'Advance Paid'
                              : 'Receivable'
                            : bal < 0
                            ? p.type === 'customer'
                              ? 'Credit / Overpaid'
                              : 'Payable'
                            : 'Settled';
                        return (
                          <>
                            <div
                              className={`text-xs font-mono tabular-nums font-semibold ${
                                bal > 0
                                  ? 'text-emerald-700'
                                  : bal < 0
                                  ? 'text-red-700'
                                  : 'text-slate-600'
                              }`}
                            >
                              {formatPKR(Math.abs(bal))}
                            </div>
                            <div className="text-[11px] text-slate-400">{statusText}</div>
                          </>
                        );
                      })()}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Selected Party Statement */}
        <div className="print-card lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
          {!activeParty ? (
            <div className="p-10 text-center text-sm text-slate-500">
              Select a customer or vendor to inspect their double-entry Khata statement.
            </div>
          ) : (
            <>
              <div className="hidden print:block px-5 py-4 border-b-2 border-slate-900">
                <div className="text-base font-bold uppercase text-slate-900">{BRAND_NAME}</div>
                <div className="text-xs text-slate-600">
                  Khata Statement · {stmtFromDate} to {stmtToDate}
                </div>
              </div>

              <div className="p-5 border-b border-slate-200 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h3 className="text-base font-bold text-slate-900">
                      {activeParty.name}{' '}
                      {activeParty.urduName && (
                        <span className="text-sm font-normal text-slate-500 ml-1">
                          ({activeParty.urduName})
                        </span>
                      )}
                    </h3>
                    <div className="text-xs text-slate-500 mt-1 flex flex-wrap items-center gap-2">
                      <span className="capitalize">{activeParty.type}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-[11px] text-slate-600">
                        Code: {activeParty.partyId}
                      </span>
                      {activeParty.phone && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">{activeParty.phone}</span>
                        </>
                      )}
                      {activeParty.city && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{activeParty.city}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>
                        Credit Limit:{' '}
                        <span className="font-mono tabular-nums">
                          {formatPKR(activeParty.creditLimit)}
                        </span>
                      </span>
                    </div>
                  </div>

                  <div className="no-print flex flex-wrap items-center gap-2">
                    {canReceiveCustomerCash &&
                      (activeParty.type === 'customer' || activeParty.type === 'both') && (
                        <button
                          type="button"
                          onClick={() => {
                            setPayError(null);
                            setPaymentModalParty(activeParty);
                            setPayDirection('RECEIVED');
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 whitespace-nowrap shrink-0"
                        >
                          <ArrowDownLeft className="w-3.5 h-3.5" />
                          Receive Cash
                        </button>
                      )}
                    {canReceiveCustomerCash &&
                      activeParty.type === 'customer' &&
                      (totals.byPartyId[activeParty.partyId] ?? activeParty.currentBalance) < 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setPayError(null);
                            setPaymentModalParty(activeParty);
                            setPayDirection('MADE');
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-900 bg-slate-100 rounded-lg hover:bg-slate-200 whitespace-nowrap shrink-0"
                        >
                          <ArrowUpRight className="w-3.5 h-3.5" />
                          Refund Credit
                        </button>
                      )}
                    {canPayVendor &&
                      (activeParty.type === 'vendor' || activeParty.type === 'both') && (
                        <button
                          type="button"
                          onClick={() => {
                            setPayError(null);
                            setPaymentModalParty(activeParty);
                            setPayDirection('MADE');
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-900 bg-slate-100 rounded-lg hover:bg-slate-200 whitespace-nowrap shrink-0"
                        >
                          <ArrowUpRight className="w-3.5 h-3.5" />
                          Pay Vendor
                        </button>
                      )}
                  </div>
                </div>

                <div className="no-print flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="date"
                      value={stmtFromDate}
                      onChange={(e) => setStmtFromDate(e.target.value)}
                      className="px-2 py-1 font-mono bg-slate-50 border border-slate-200 rounded-md"
                    />
                    <span className="text-slate-400">to</span>
                    <input
                      type="date"
                      value={stmtToDate}
                      onChange={(e) => setStmtToDate(e.target.value)}
                      className="px-2 py-1 font-mono bg-slate-50 border border-slate-200 rounded-md"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleDownloadStatementPdf}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
                    >
                      <FileDown className="w-3.5 h-3.5" />
                      Statement PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleShareStatementPdf()}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      Share PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Print
                    </button>
                  </div>
                </div>

                {activeReconciliation && !activeReconciliation.isReconciled && (
                  <div className="no-print px-3 py-2 bg-amber-50 border border-amber-200 text-amber-900 text-xs rounded-lg">
                    Reconciliation notice: cached party balance ({formatPKR(activeReconciliation.cachedBalance)}) differs from ledger balance ({formatPKR(activeReconciliation.ledgerBalance)}) by {formatPKR(activeReconciliation.discrepancy)}. Reports use the reconciled ledger balance.
                  </div>
                )}

                {exportNotice && (
                  <div className="no-print px-3 py-2 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs rounded-lg flex items-center justify-between gap-2">
                    <span>{exportNotice}</span>
                    <button
                      type="button"
                      onClick={() => setExportNotice(null)}
                      className="font-medium hover:underline"
                    >
                      Dismiss
                    </button>
                  </div>
                )}
              </div>

              {statementRows.length === 0 && statementOpening === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  No ledger transactions recorded for {activeParty.name} yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                        <th className="py-2.5 px-4 font-medium">Date</th>
                        <th className="py-2.5 px-4 font-medium">Particulars</th>
                        <th className="py-2.5 px-4 font-medium text-right">Debit (Dr)</th>
                        <th className="py-2.5 px-4 font-medium text-right">Credit (Cr)</th>
                        <th className="py-2.5 px-4 font-medium text-right">Running Bal</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {statementOpening !== 0 && (
                        <tr className="bg-slate-50/70">
                          <td className="py-2.5 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                            {stmtFromDate}
                          </td>
                          <td className="py-2.5 px-4 font-medium text-slate-700">
                            Opening Balance (Carried Forward)
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500">
                            —
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500">
                            —
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                            {formatPKR(statementOpening)}
                          </td>
                        </tr>
                      )}
                      {statementRows.map((row) => (
                        <tr key={row.entryId} className="hover:bg-slate-50">
                          <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                            {fmtDate(row.date)}
                          </td>
                          <td className="py-2.5 px-4">
                            <div className="font-medium text-slate-900">{row.notes}</div>
                            <div className="text-slate-400">
                              {row.entryType.replace('_', ' ')} · {row.paymentMethod}
                              {row.invoiceNo ? ` · ${row.invoiceNo}` : ''}
                            </div>
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900">
                            {row.debit > 0 ? fmtMoney(row.debit) : '—'}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-700">
                            {row.credit > 0 ? fmtMoney(row.credit) : '—'}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                            {fmtMoney(row.runningBalance)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Record Payment Modal */}
      {paymentModalParty && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={(e) => void handlePaymentSubmit(e)}
            className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6"
          >
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">
                {payDirection === 'RECEIVED' ? 'Record Customer Receipt' : 'Record Vendor Payout'}
              </h3>
              <button
                type="button"
                onClick={() => setPaymentModalParty(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3.5 text-sm">
              <div className="text-xs text-slate-600">
                Account: <strong className="text-slate-900">{paymentModalParty.name}</strong> (Current:{' '}
                <span className="font-mono">{formatPKR(paymentModalParty.currentBalance)}</span>)
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Amount (Rs)</label>
                <VoiceInput
                  fieldId="ledger-pay-amount"
                  fieldLabel="Payment Amount"
                  voiceMode="number"
                  type="number"
                  required
                  min="1"
                  step="any"
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  onVoiceValue={(val) => {
                    if (val) setPayAmount(val);
                  }}
                  className="w-full px-3 py-2 font-mono text-right bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Method</label>
                  <select
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg"
                  >
                    <option value="Cash">Cash</option>
                    <option value="Bank/JazzCash">Bank / JazzCash</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Date</label>
                  <input
                    type="date"
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="w-full px-3 py-2 font-mono bg-slate-50 border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
                <VoiceInput
                  fieldId="ledger-pay-notes"
                  fieldLabel="Payment Notes"
                  voiceMode="text"
                  type="text"
                  maxLength={300}
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  onVoiceValue={(val) => setPayNotes(val)}
                  placeholder="Receipt # or JazzCash reference..."
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg"
                />
              </div>
            </div>

            {payError && (
              <p className="mt-3 text-xs text-red-600">{payError}</p>
            )}

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPaymentModalParty(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmittingPay}
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-40"
              >
                {isSubmittingPay ? 'Recording...' : 'Post Payment'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Shared Add Party / Vendor Modal */}
      <PartyFormModal
        isOpen={showNewPartyModalExternal}
        userId={userId}
        role={role}
        settings={settings}
        parties={parties}
        canManageVendors={canManageVendors}
        defaultPartyType={modalInitialPartyType}
        onClose={onCloseNewPartyModalExternal}
        onPartyCreated={(newId) => setSelectedPartyId(newId)}
      />
    </div>
  );
};
