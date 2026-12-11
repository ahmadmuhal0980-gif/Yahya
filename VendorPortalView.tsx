import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  Calendar,
  ChevronRight,
  FileText,
  Plus,
  Receipt,
  Search,
  Truck,
  Wallet,
  X,
} from 'lucide-react';
import { formatPKR, recordLedgerPayment, todayISO } from '../services/accountingService';
import {
  buildVendorLedgerAccount,
  buildVendorPaymentsHistory,
  buildVendorPurchaseBills,
  filterVendorsByQuery,
  type VendorPaymentHistoryRow,
} from '../services/vendorHistoryEngine';
import {
  DEFAULT_APP_SETTINGS,
  formatDisplayCurrency,
  hasRepresentativePermission,
} from '../services/settingsEngine';
import { safePlayNotificationBeep } from '../services/settingsService';
import type {
  AppSettings,
  Invoice,
  LedgerEntry,
  Party,
  PaymentMethod,
  UserRole,
} from '../types';
import { VoiceInput } from './VoiceInput';
import { PartyFormModal } from './PartyFormModal';

export type VendorSectionTab = 'bills' | 'ledger' | 'payments';
export type VendorPortalStage = 'search' | 'actions' | 'detail';

interface VendorPortalViewProps {
  userId: string;
  role: UserRole;
  settings?: AppSettings;
  activeSection: VendorSectionTab;
  onChangeSection: (section: VendorSectionTab) => void;
  selectedVendorId: string;
  onSelectVendorId: (vendorId: string) => void;
  searchResetNonce?: number;
  parties: Party[];
  invoices: Invoice[];
  ledgerEntries: LedgerEntry[];
  onOpenReceipt: (invoice: Invoice) => void;
  showAddVendorModal: boolean;
  onOpenAddVendorModal: () => void;
  onCloseAddVendorModal: () => void;
}

interface PaymentDetailTarget {
  entry: LedgerEntry;
  referenceNo: string;
  date: string;
  paymentMethod: PaymentMethod | 'Adjustment';
  amountPaid: number;
  relatedInvoice: Invoice | null;
  relatedInvoiceLabel: string;
  notes: string;
}

export const VendorPortalView: React.FC<VendorPortalViewProps> = ({
  userId,
  role,
  settings = DEFAULT_APP_SETTINGS,
  activeSection,
  onChangeSection,
  selectedVendorId,
  onSelectVendorId,
  searchResetNonce = 0,
  parties,
  invoices,
  ledgerEntries,
  onOpenReceipt,
  showAddVendorModal,
  onOpenAddVendorModal,
  onCloseAddVendorModal,
}) => {
  const canPayVendor = hasRepresentativePermission(settings, role, 'createVendorPayments');
  const canCreateVendor =
    role === 'owner' ||
    hasRepresentativePermission(settings, role, 'editPermittedTransactions') ||
    hasRepresentativePermission(settings, role, 'createPurchaseEntries');
  const canManageVendors =
    role === 'owner' ||
    (role === 'representative' &&
      (canPayVendor ||
        hasRepresentativePermission(settings, role, 'createPurchaseEntries') ||
        hasRepresentativePermission(settings, role, 'viewLedgers'))) ||
    role === 'manager';
  const fmtMoney = (amt: number) => formatDisplayCurrency(amt, settings);

  const [stage, setStage] = useState<VendorPortalStage>(
    selectedVendorId ? 'actions' : 'search'
  );
  const [vendorSearch, setVendorSearch] = useState('');
  const [fromDate, setFromDate] = useState('2020-01-01');
  const [toDate, setToDate] = useState(todayISO);
  const [paymentMethodFilter, setPaymentMethodFilter] = useState<'ALL' | PaymentMethod>('ALL');

  // Payment detail inspection modal
  const [selectedPaymentDetail, setSelectedPaymentDetail] = useState<PaymentDetailTarget | null>(
    null
  );

  // Pay Vendor modal
  const [showPayModal, setShowPayModal] = useState(false);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('Cash');
  const [payDate, setPayDate] = useState(todayISO);
  const [payNotes, setPayNotes] = useState('');
  const [payIdempotencyKey, setPayIdempotencyKey] = useState(
    () => `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
  );
  const [isSubmittingPay, setIsSubmittingPay] = useState(false);
  const [payNotice, setPayNotice] = useState<string | null>(null);

  // When Vendor nav icon is clicked fresh, return cleanly to the Search Vendor screen
  useEffect(() => {
    if (searchResetNonce > 0) {
      setStage('search');
      setVendorSearch('');
      setPayNotice(null);
    }
  }, [searchResetNonce]);

  const allVendors = useMemo(
    () => filterVendorsByQuery(parties, '', canManageVendors),
    [parties, canManageVendors]
  );

  const filteredVendors = useMemo(
    () => filterVendorsByQuery(parties, vendorSearch, canManageVendors),
    [parties, vendorSearch, canManageVendors]
  );

  const selectedVendor = useMemo(() => {
    if (!selectedVendorId) return null;
    return allVendors.find((v) => v.partyId === selectedVendorId) || null;
  }, [allVendors, selectedVendorId]);

  // Ensure invalid/deleted vendor reverts to search stage safely
  useEffect(() => {
    if (!selectedVendor && stage !== 'search') {
      setStage('search');
    }
  }, [selectedVendor, stage]);

  const ledgerAccount = useMemo(() => {
    if (!selectedVendor) return null;
    return buildVendorLedgerAccount({
      vendor: selectedVendor,
      ledgerEntries,
      invoices,
      fromDate,
      toDate,
    });
  }, [selectedVendor, ledgerEntries, invoices, fromDate, toDate]);

  const paymentsHistory = useMemo(() => {
    if (!selectedVendor) return null;
    return buildVendorPaymentsHistory({
      vendor: selectedVendor,
      ledgerEntries,
      invoices,
      fromDate,
      toDate,
      paymentMethod: paymentMethodFilter,
    });
  }, [selectedVendor, ledgerEntries, invoices, fromDate, toDate, paymentMethodFilter]);

  const purchaseBills = useMemo(() => {
    if (!selectedVendor) return null;
    return buildVendorPurchaseBills({
      vendor: selectedVendor,
      invoices,
      fromDate,
      toDate,
    });
  }, [selectedVendor, invoices, fromDate, toDate]);

  const handleSelectVendor = (vendorId: string) => {
    onSelectVendorId(vendorId);
    setPayNotice(null);
    setStage('actions');
  };

  const handleReturnToSearch = () => {
    onSelectVendorId('');
    setStage('search');
    setPayNotice(null);
  };

  const handleOpenDetailSection = (section: VendorSectionTab) => {
    if (!selectedVendor) return;
    onChangeSection(section);
    setStage('detail');
  };

  const handleOpenPaymentDetailFromLedger = (
    entry: LedgerEntry,
    linkedInvoice: Invoice | null
  ) => {
    setSelectedPaymentDetail({
      entry,
      referenceNo: entry.entryId,
      date: entry.date,
      paymentMethod: entry.paymentMethod,
      amountPaid: entry.debit,
      relatedInvoice: linkedInvoice,
      relatedInvoiceLabel: entry.invoiceNo ? entry.invoiceNo : 'Advance / Unlinked Payment',
      notes: (entry.notes || '').trim() || 'Vendor Payment',
    });
  };

  const handleOpenPaymentDetailFromHistory = (row: VendorPaymentHistoryRow) => {
    setSelectedPaymentDetail({
      entry: row.entry,
      referenceNo: row.referenceNo,
      date: row.date,
      paymentMethod: row.paymentMethod,
      amountPaid: row.amountPaid,
      relatedInvoice: row.relatedInvoice,
      relatedInvoiceLabel: row.relatedInvoiceLabel,
      notes: row.notes,
    });
  };

  const handlePaySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedVendor || isSubmittingPay) return;
    const amt = Number(payAmount);
    if (!amt || amt <= 0) return;

    setIsSubmittingPay(true);
    try {
      await recordLedgerPayment({
        idempotencyKey: payIdempotencyKey,
        userId,
        party: selectedVendor,
        direction: 'MADE',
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
      setShowPayModal(false);
      setPayAmount('');
      setPayNotes('');
      if (settings.preferences.showSuccessMessages) {
        setPayNotice(`Recorded ${fmtMoney(amt)} payment to ${selectedVendor.name}.`);
      }
    } catch (err) {
      setPayNotice(err instanceof Error ? err.message : 'Unable to record vendor payment.');
    } finally {
      setIsSubmittingPay(false);
    }
  };

  if (!canManageVendors) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-600">
        Your current role does not have permission to access vendor accounts.
      </div>
    );
  }

  const outstandingBalance = ledgerAccount?.currentOutstandingBalance ?? 0;

  return (
    <div className="space-y-5">
      {/* STAGE 1: SEARCH & SELECT VENDOR (Three action options hidden until selected) */}
      {stage === 'search' && (
        <div className="space-y-4">
          <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <label
                htmlFor="vendor-portal-search"
                className="text-sm font-semibold text-slate-900"
              >
                Search Vendor
              </label>
              {canCreateVendor && (
                <button
                  type="button"
                  onClick={onOpenAddVendorModal}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Vendor
                </button>
              )}
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 z-10 pointer-events-none" />
              <VoiceInput
                id="vendor-portal-search"
                fieldId="vendor-portal-search"
                fieldLabel="Search Vendor"
                voiceMode="text"
                type="text"
                value={vendorSearch}
                onChange={(e) => setVendorSearch(e.target.value)}
                onVoiceValue={(val) => setVendorSearch(val)}
                placeholder="Search by vendor name, mobile number, or vendor code..."
                className="w-full pl-9 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>
                Select a vendor from the list below to open Vendor Bills, Vendor Ledger, or Vendor Payments.
              </span>
              {vendorSearch.trim() !== '' && (
                <button
                  type="button"
                  onClick={() => setVendorSearch('')}
                  className="text-amber-700 font-medium hover:underline whitespace-nowrap ml-2"
                >
                  Clear search
                </button>
              )}
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">Vendors</h2>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                {filteredVendors.length} matching
              </span>
            </div>

            {allVendors.length === 0 ? (
              <div className="p-10 text-center space-y-3">
                <Truck className="w-8 h-8 text-slate-400 mx-auto" />
                <div className="text-sm font-semibold text-slate-900">No Vendors Found</div>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Add your first supplier or vendor to inspect purchase bills, vendor ledger, and payment history.
                </p>
                <button
                  type="button"
                  onClick={onOpenAddVendorModal}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add First Vendor
                </button>
              </div>
            ) : filteredVendors.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No vendors match &ldquo;{vendorSearch}&rdquo;. Try another name, mobile number, or vendor code.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {filteredVendors.map((v) => {
                  const payable = Math.round(-v.currentBalance * 100) / 100;
                  return (
                    <button
                      key={v.partyId}
                      type="button"
                      onClick={() => handleSelectVendor(v.partyId)}
                      className="w-full min-h-[60px] text-left px-4 py-3.5 hover:bg-amber-50/50 transition-colors flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-baseline gap-2">
                          <span className="text-sm font-semibold text-slate-900 truncate">
                            {v.name}
                          </span>
                          {v.urduName && (
                            <span className="text-xs text-slate-500">{v.urduName}</span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="font-mono">{v.partyId}</span>
                          {v.phone && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">{v.phone}</span>
                            </>
                          )}
                          {v.city && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{v.city}</span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <div className="text-right">
                          <div
                            className={`text-xs font-mono tabular-nums font-semibold ${
                              payable > 0
                                ? 'text-red-700'
                                : payable < 0
                                ? 'text-emerald-700'
                                : 'text-slate-600'
                            }`}
                          >
                            {formatPKR(Math.abs(payable))}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {payable > 0 ? 'Payable' : payable < 0 ? 'Advance' : 'Settled'}
                          </div>
                        </div>
                        <ChevronRight className="w-4 h-4 text-slate-400" />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* STAGE 2: VENDOR SELECTED -> ACTION HUB (Vendor Bills, Vendor Ledger, Vendor Payments) */}
      {stage === 'actions' && selectedVendor && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={handleReturnToSearch}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Search Vendor
            </button>

            {canCreateVendor && (
              <button
                type="button"
                onClick={onOpenAddVendorModal}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Vendor
              </button>
            )}
          </div>

          <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="text-xs text-slate-500">Selected Vendor</div>
              <div className="mt-0.5 flex flex-wrap items-baseline gap-2">
                <h2 className="text-xl font-bold text-slate-900 truncate">
                  {selectedVendor.name}
                </h2>
                {selectedVendor.urduName && (
                  <span className="text-sm text-slate-500">{selectedVendor.urduName}</span>
                )}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                <span className="font-mono text-slate-600">Code: {selectedVendor.partyId}</span>
                {selectedVendor.phone && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{selectedVendor.phone}</span>
                  </>
                )}
                {selectedVendor.city && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{selectedVendor.city}</span>
                  </>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 shrink-0">
              <div className="text-left sm:text-right">
                <div className="text-xs text-slate-500">Current Outstanding Balance</div>
                <div
                  className={`text-xl font-bold font-mono tabular-nums ${
                    outstandingBalance > 0
                      ? 'text-red-700'
                      : outstandingBalance < 0
                      ? 'text-emerald-700'
                      : 'text-slate-900'
                  }`}
                >
                  {formatPKR(Math.abs(outstandingBalance))}{' '}
                  <span className="text-xs font-sans font-semibold">
                    {outstandingBalance > 0
                      ? 'Payable'
                      : outstandingBalance < 0
                      ? 'Advance'
                      : 'Settled'}
                  </span>
                </div>
              </div>

              {canPayVendor && (
                <button
                  type="button"
                  onClick={() => {
                    setPayDate(todayISO());
                    setPayAmount(outstandingBalance > 0 ? String(outstandingBalance) : '');
                    setPayNotes('');
                    setShowPayModal(true);
                  }}
                  className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-amber-600 rounded-lg hover:bg-amber-700 whitespace-nowrap shrink-0"
                >
                  <ArrowUpRight className="w-3.5 h-3.5" />
                  Pay Vendor
                </button>
              )}
            </div>
          </section>

          {payNotice && (
            <div className="px-4 py-2.5 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs rounded-xl flex items-center justify-between gap-2">
              <span>{payNotice}</span>
              <button
                type="button"
                onClick={() => setPayNotice(null)}
                className="font-semibold hover:underline"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Three Clear Options Shown Only After Selecting a Vendor */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <button
              type="button"
              onClick={() => handleOpenDetailSection('bills')}
              className="min-h-[112px] text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-amber-500 hover:bg-amber-50/30 transition-colors flex items-start justify-between gap-3"
            >
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-slate-900 font-semibold text-base">
                  <Receipt className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>Vendor Bills</span>
                </div>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Purchase invoices for {selectedVendor.name}, paid amounts, and bill balances.
                </p>
                {purchaseBills && (
                  <div className="pt-1 text-xs font-mono tabular-nums text-slate-700">
                    {purchaseBills.activeBillCount} bill
                    {purchaseBills.activeBillCount === 1 ? '' : 's'} ·{' '}
                    {formatPKR(purchaseBills.totalPurchases)}
                  </div>
                )}
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0 mt-1" />
            </button>

            <button
              type="button"
              onClick={() => handleOpenDetailSection('ledger')}
              className="min-h-[112px] text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-amber-500 hover:bg-amber-50/30 transition-colors flex items-start justify-between gap-3"
            >
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-slate-900 font-semibold text-base">
                  <BookOpen className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>Vendor Ledger</span>
                </div>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Complete account with purchases, payments, opening balance, and running balance.
                </p>
                {ledgerAccount && (
                  <div className="pt-1 text-xs font-mono tabular-nums text-slate-700">
                    {ledgerAccount.rows.length} entr
                    {ledgerAccount.rows.length === 1 ? 'y' : 'ies'} · Bal{' '}
                    {formatPKR(Math.abs(ledgerAccount.currentOutstandingBalance))}
                  </div>
                )}
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0 mt-1" />
            </button>

            <button
              type="button"
              onClick={() => handleOpenDetailSection('payments')}
              className="min-h-[112px] text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-amber-500 hover:bg-amber-50/30 transition-colors flex items-start justify-between gap-3"
            >
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-slate-900 font-semibold text-base">
                  <Wallet className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>Vendor Payments</span>
                </div>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Payments made to {selectedVendor.name} by date, method, and purchase bill.
                </p>
                {paymentsHistory && (
                  <div className="pt-1 text-xs font-mono tabular-nums text-emerald-700">
                    {paymentsHistory.paymentCount} payment
                    {paymentsHistory.paymentCount === 1 ? '' : 's'} ·{' '}
                    {formatPKR(paymentsHistory.totalPaid)}
                  </div>
                )}
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0 mt-1" />
            </button>
          </div>
        </div>
      )}

      {/* STAGE 3: SELECTED VENDOR DETAIL SCREENS (Bills / Ledger / Payments) */}
      {stage === 'detail' && selectedVendor && (
        <div className="space-y-4">
          {/* Persistent Selected Vendor Header with Back & Change Vendor */}
          <section className="no-print bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setStage('actions')}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Back
                </button>
                <button
                  type="button"
                  onClick={handleReturnToSearch}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100"
                >
                  <Search className="w-3.5 h-3.5" />
                  Change Vendor
                </button>
              </div>

              {canPayVendor && (
                <button
                  type="button"
                  onClick={() => {
                    setPayDate(todayISO());
                    setPayAmount(outstandingBalance > 0 ? String(outstandingBalance) : '');
                    setPayNotes('');
                    setShowPayModal(true);
                  }}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-amber-600 rounded-lg hover:bg-amber-700 whitespace-nowrap shrink-0"
                >
                  <ArrowUpRight className="w-3.5 h-3.5" />
                  Pay Vendor
                </button>
              )}
            </div>

            <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-baseline gap-2">
                  <h2 className="text-lg font-bold text-slate-900 truncate">
                    {selectedVendor.name}
                  </h2>
                  {selectedVendor.urduName && (
                    <span className="text-sm text-slate-500">{selectedVendor.urduName}</span>
                  )}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                  <span className="font-mono text-slate-600">Code: {selectedVendor.partyId}</span>
                  {selectedVendor.phone && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{selectedVendor.phone}</span>
                    </>
                  )}
                  {selectedVendor.city && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{selectedVendor.city}</span>
                    </>
                  )}
                </div>
              </div>

              <div className="text-left sm:text-right shrink-0">
                <div className="text-xs text-slate-500">Current Outstanding Balance</div>
                <div
                  className={`text-lg font-bold font-mono tabular-nums ${
                    outstandingBalance > 0
                      ? 'text-red-700'
                      : outstandingBalance < 0
                      ? 'text-emerald-700'
                      : 'text-slate-900'
                  }`}
                >
                  {formatPKR(Math.abs(outstandingBalance))}{' '}
                  <span className="text-xs font-sans font-semibold">
                    {outstandingBalance > 0
                      ? 'Payable'
                      : outstandingBalance < 0
                      ? 'Advance'
                      : 'Settled'}
                  </span>
                </div>
              </div>
            </div>
          </section>

          {payNotice && (
            <div className="no-print px-4 py-2.5 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs rounded-xl flex items-center justify-between gap-2">
              <span>{payNotice}</span>
              <button
                type="button"
                onClick={() => setPayNotice(null)}
                className="font-semibold hover:underline"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Section Switcher (Keeps selectedVendor active) + Date Filter */}
          <div className="no-print flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div
              role="tablist"
              aria-label="Vendor actions"
              className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg self-start"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeSection === 'bills'}
                onClick={() => onChangeSection('bills')}
                className={`px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  activeSection === 'bills'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Vendor Bills
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeSection === 'ledger'}
                onClick={() => onChangeSection('ledger')}
                className={`px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  activeSection === 'ledger'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Vendor Ledger
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeSection === 'payments'}
                onClick={() => onChangeSection('payments')}
                className={`px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  activeSection === 'payments'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Vendor Payments
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <div className="inline-flex items-center gap-1.5 text-slate-500">
                <Calendar className="w-3.5 h-3.5" />
                <span>Range</span>
              </div>
              <input
                type="date"
                aria-label="From date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="px-2.5 py-1.5 font-mono bg-white border border-slate-200 rounded-lg text-slate-800"
              />
              <span className="text-slate-400">to</span>
              <input
                type="date"
                aria-label="To date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="px-2.5 py-1.5 font-mono bg-white border border-slate-200 rounded-lg text-slate-800"
              />
              {(fromDate !== '2020-01-01' || toDate !== todayISO()) && (
                <button
                  type="button"
                  onClick={() => {
                    setFromDate('2020-01-01');
                    setToDate(todayISO());
                  }}
                  className="px-2.5 py-1.5 text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
                >
                  Reset
                </button>
              )}
            </div>
          </div>

          {/* 1. VENDOR BILLS */}
          {activeSection === 'bills' && purchaseBills && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <div className="text-xs text-slate-500">Total Purchases</div>
                  <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
                    {formatPKR(purchaseBills.totalPurchases)}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500 font-mono tabular-nums">
                    {purchaseBills.activeBillCount} active bill
                    {purchaseBills.activeBillCount === 1 ? '' : 's'}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <div className="text-xs text-slate-500">Total Paid Against Bills</div>
                  <div className="mt-1 text-xl font-bold font-mono tabular-nums text-emerald-700">
                    {formatPKR(purchaseBills.totalPaid)}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <div className="text-xs text-slate-500">Total Bill Outstanding</div>
                  <div
                    className={`mt-1 text-xl font-bold font-mono tabular-nums ${
                      purchaseBills.totalOutstanding > 0 ? 'text-red-700' : 'text-slate-900'
                    }`}
                  >
                    {formatPKR(purchaseBills.totalOutstanding)}
                  </div>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Vendor Bills · {selectedVendor.name}
                    </h3>
                    <p className="text-xs text-slate-500">
                      Purchase invoices only — tap any bill to open original purchase invoice details.
                    </p>
                  </div>
                  <span className="text-xs text-slate-500 font-mono tabular-nums">
                    {purchaseBills.billCount} bill{purchaseBills.billCount === 1 ? '' : 's'}
                  </span>
                </div>

                {purchaseBills.rows.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    No purchase bills found for {selectedVendor.name} in the selected date range.
                  </div>
                ) : (
                  <>
                    <div className="hidden md:block overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                            <th className="py-2.5 px-4 font-medium">Invoice Date</th>
                            <th className="py-2.5 px-4 font-medium">Invoice Number</th>
                            <th className="py-2.5 px-4 font-medium">Supplier Inv #</th>
                            <th className="py-2.5 px-4 font-medium text-right">Total Bill Amount</th>
                            <th className="py-2.5 px-4 font-medium text-right">Paid Amount</th>
                            <th className="py-2.5 px-4 font-medium text-right">Outstanding</th>
                            <th className="py-2.5 px-4 font-medium text-right">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-xs">
                          {purchaseBills.rows.map((row) => (
                            <tr
                              key={row.invoiceId}
                              onClick={() => onOpenReceipt(row.invoice)}
                              className="hover:bg-amber-50/50 cursor-pointer transition-colors"
                            >
                              <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                                {row.date}
                              </td>
                              <td className="py-2.5 px-4 font-mono whitespace-nowrap">
                                <span className="text-amber-700 underline underline-offset-2 font-semibold">
                                  {row.internalInvoiceNo}
                                </span>
                                {row.invoice.offlineTag && (
                                  <span className="ml-1.5 text-[11px] text-slate-400">
                                    ({row.invoice.offlineTag})
                                  </span>
                                )}
                              </td>
                              <td className="py-2.5 px-4 font-mono text-slate-700 whitespace-nowrap">
                                {row.supplierInvoiceNo || '—'}
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                                {formatPKR(row.totalBillAmount)}
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                                {formatPKR(row.amountPaid)}
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums text-red-700 whitespace-nowrap">
                                {row.outstandingAmount > 0 ? formatPKR(row.outstandingAmount) : '—'}
                              </td>
                              <td className="py-2.5 px-4 text-right whitespace-nowrap font-semibold">
                                <span
                                  className={
                                    row.paymentStatus === 'Paid'
                                      ? 'text-emerald-700'
                                      : row.paymentStatus === 'Partial'
                                      ? 'text-amber-700'
                                      : row.paymentStatus === 'Voided'
                                      ? 'text-slate-400 line-through'
                                      : 'text-red-700'
                                  }
                                >
                                  {row.paymentStatus}
                                </span>
                                {row.invoice.hasPendingWrites && (
                                  <span className="ml-1.5 text-[11px] font-normal text-amber-700">
                                    · Pending
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div className="md:hidden divide-y divide-slate-100">
                      {purchaseBills.rows.map((row) => (
                        <button
                          key={row.invoiceId}
                          type="button"
                          onClick={() => onOpenReceipt(row.invoice)}
                          className="w-full text-left p-4 hover:bg-slate-50 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-mono font-semibold text-amber-700">
                              {row.internalInvoiceNo}
                              {row.supplierInvoiceNo ? ` · Sup: ${row.supplierInvoiceNo}` : ''}
                            </span>
                            <span className="text-xs font-mono tabular-nums text-slate-500">
                              {row.date}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-xs font-mono tabular-nums">
                            <span className="font-semibold text-slate-900">
                              Total: {formatPKR(row.totalBillAmount)}
                            </span>
                            <span
                              className={
                                row.paymentStatus === 'Paid'
                                  ? 'text-emerald-700 font-semibold'
                                  : row.paymentStatus === 'Partial'
                                  ? 'text-amber-700 font-semibold'
                                  : row.paymentStatus === 'Voided'
                                  ? 'text-slate-400 line-through'
                                  : 'text-red-700 font-semibold'
                              }
                            >
                              {row.paymentStatus}
                            </span>
                          </div>
                          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500">
                            <span>Paid: {formatPKR(row.amountPaid)}</span>
                            <span>Outstanding: {formatPKR(row.outstandingAmount)}</span>
                          </div>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {/* 2. VENDOR LEDGER */}
          {activeSection === 'ledger' && ledgerAccount && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <div className="text-xs text-slate-500">Total Purchases</div>
                  <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
                    {formatPKR(ledgerAccount.periodTotalPurchases)}
                  </div>
                  {ledgerAccount.periodTotalPurchases !== ledgerAccount.allTimeTotalPurchases && (
                    <div className="mt-0.5 text-[11px] text-slate-500 font-mono tabular-nums">
                      All-time: {formatPKR(ledgerAccount.allTimeTotalPurchases)}
                    </div>
                  )}
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <div className="text-xs text-slate-500">Total Payments</div>
                  <div className="mt-1 text-xl font-bold font-mono tabular-nums text-emerald-700">
                    {formatPKR(ledgerAccount.periodTotalPayments)}
                  </div>
                  {ledgerAccount.periodTotalPayments !== ledgerAccount.allTimeTotalPayments && (
                    <div className="mt-0.5 text-[11px] text-slate-500 font-mono tabular-nums">
                      All-time: {formatPKR(ledgerAccount.allTimeTotalPayments)}
                    </div>
                  )}
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <div className="text-xs text-slate-500">Current Outstanding Balance</div>
                  <div
                    className={`mt-1 text-xl font-bold font-mono tabular-nums ${
                      ledgerAccount.currentOutstandingBalance > 0
                        ? 'text-red-700'
                        : ledgerAccount.currentOutstandingBalance < 0
                        ? 'text-emerald-700'
                        : 'text-slate-900'
                    }`}
                  >
                    {formatPKR(Math.abs(ledgerAccount.currentOutstandingBalance))}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    {ledgerAccount.currentOutstandingBalance > 0
                      ? 'Payable to Vendor'
                      : ledgerAccount.currentOutstandingBalance < 0
                      ? 'Advance Credit with Vendor'
                      : 'Account Settled'}
                  </div>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Vendor Ledger · {selectedVendor.name}
                    </h3>
                    <p className="text-xs text-slate-500">
                      Chronological purchases, payments, opening balance, and running balance.
                    </p>
                  </div>
                  <span className="text-xs text-slate-500 font-mono tabular-nums">
                    {ledgerAccount.rows.length} entr{ledgerAccount.rows.length === 1 ? 'y' : 'ies'}
                  </span>
                </div>

                {ledgerAccount.rows.length === 0 &&
                ledgerAccount.openingPayableBeforePeriod === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    No ledger transactions recorded for {selectedVendor.name} in the selected date range.
                  </div>
                ) : (
                  <>
                    <div className="hidden md:block overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                            <th className="py-2.5 px-4 font-medium">Date</th>
                            <th className="py-2.5 px-4 font-medium">Type</th>
                            <th className="py-2.5 px-4 font-medium">Invoice / Payment Ref</th>
                            <th className="py-2.5 px-4 font-medium">Description</th>
                            <th className="py-2.5 px-4 font-medium text-right">Purchase</th>
                            <th className="py-2.5 px-4 font-medium text-right">Payment</th>
                            <th className="py-2.5 px-4 font-medium text-right">Running Bal</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-xs">
                          {ledgerAccount.openingPayableBeforePeriod !== 0 && (
                            <tr className="bg-slate-50/70">
                              <td className="py-2.5 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                                Before {fromDate}
                              </td>
                              <td className="py-2.5 px-4 font-medium text-slate-700 whitespace-nowrap">
                                Opening Balance
                              </td>
                              <td className="py-2.5 px-4 font-mono text-slate-500">—</td>
                              <td className="py-2.5 px-4 text-slate-600">
                                Balance brought forward
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-400">
                                —
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-400">
                                —
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                                {formatPKR(Math.abs(ledgerAccount.openingPayableBeforePeriod))}{' '}
                                <span className="text-[11px] font-sans font-normal text-slate-500">
                                  {ledgerAccount.openingPayableBeforePeriod > 0 ? 'Cr' : 'Adv'}
                                </span>
                              </td>
                            </tr>
                          )}

                          {ledgerAccount.rows.map((row) => {
                            const canClickInvoice = Boolean(row.linkedInvoice);
                            const canClickPayment = row.isPayment;
                            const isClickable = canClickInvoice || canClickPayment;

                            return (
                              <tr
                                key={row.entryId}
                                onClick={() => {
                                  if (row.entryType === 'INVOICE_PURCHASE' && row.linkedInvoice) {
                                    onOpenReceipt(row.linkedInvoice);
                                  } else if (row.isPayment) {
                                    handleOpenPaymentDetailFromLedger(row.entry, row.linkedInvoice);
                                  } else if (row.linkedInvoice) {
                                    onOpenReceipt(row.linkedInvoice);
                                  }
                                }}
                                className={
                                  isClickable
                                    ? 'hover:bg-amber-50/50 cursor-pointer transition-colors'
                                    : 'hover:bg-slate-50'
                                }
                              >
                                <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                                  {row.date}
                                </td>
                                <td className="py-2.5 px-4 whitespace-nowrap font-medium text-slate-800">
                                  {row.typeLabel}
                                </td>
                                <td className="py-2.5 px-4 font-mono text-slate-700 whitespace-nowrap">
                                  <span
                                    className={
                                      isClickable ? 'text-amber-700 underline underline-offset-2' : ''
                                    }
                                  >
                                    {row.reference}
                                  </span>
                                </td>
                                <td className="py-2.5 px-4 text-slate-700">
                                  <div className="font-medium text-slate-900">{row.description}</div>
                                  <div className="text-[11px] text-slate-400">
                                    {row.entry.paymentMethod}
                                    {row.entry.hasPendingWrites ? ' · Pending Sync' : ''}
                                  </div>
                                </td>
                                <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                                  {row.purchaseAmount > 0 ? formatPKR(row.purchaseAmount) : '—'}
                                </td>
                                <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                                  {row.paymentAmount > 0 ? formatPKR(row.paymentAmount) : '—'}
                                </td>
                                <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold whitespace-nowrap text-slate-900">
                                  {formatPKR(Math.abs(row.runningPayableBalance))}{' '}
                                  <span className="text-[11px] font-sans font-normal text-slate-500">
                                    {row.runningPayableBalance > 0
                                      ? 'Cr'
                                      : row.runningPayableBalance < 0
                                      ? 'Adv'
                                      : ''}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    <div className="md:hidden divide-y divide-slate-100">
                      {ledgerAccount.openingPayableBeforePeriod !== 0 && (
                        <div className="p-4 bg-slate-50/70 space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-slate-800">
                              Opening Balance (Brought Forward)
                            </span>
                            <span className="font-mono tabular-nums text-slate-500">
                              Before {fromDate}
                            </span>
                          </div>
                          <div className="text-xs font-mono tabular-nums font-semibold text-slate-900">
                            Bal: {formatPKR(Math.abs(ledgerAccount.openingPayableBeforePeriod))}{' '}
                            {ledgerAccount.openingPayableBeforePeriod > 0 ? 'Payable' : 'Adv'}
                          </div>
                        </div>
                      )}

                      {ledgerAccount.rows.map((row) => (
                        <button
                          key={row.entryId}
                          type="button"
                          onClick={() => {
                            if (row.entryType === 'INVOICE_PURCHASE' && row.linkedInvoice) {
                              onOpenReceipt(row.linkedInvoice);
                            } else if (row.isPayment) {
                              handleOpenPaymentDetailFromLedger(row.entry, row.linkedInvoice);
                            } else if (row.linkedInvoice) {
                              onOpenReceipt(row.linkedInvoice);
                            }
                          }}
                          className="w-full text-left p-4 hover:bg-slate-50 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-900">
                              {row.typeLabel}
                            </span>
                            <span className="text-xs font-mono tabular-nums text-slate-500">
                              {row.date}
                            </span>
                          </div>
                          <div className="text-xs text-slate-700">{row.description}</div>
                          <div className="text-[11px] font-mono text-amber-700">
                            Ref: {row.reference} · {row.entry.paymentMethod}
                          </div>
                          <div className="flex items-center justify-between pt-1 text-xs font-mono tabular-nums">
                            <span className="text-slate-600">
                              {row.purchaseAmount > 0
                                ? `Purchase: ${formatPKR(row.purchaseAmount)}`
                                : row.paymentAmount > 0
                                ? `Paid: ${formatPKR(row.paymentAmount)}`
                                : row.debit > 0
                                ? `Adj Dr: ${formatPKR(row.debit)}`
                                : `Credit: ${formatPKR(row.credit)}`}
                            </span>
                            <span className="font-semibold text-slate-900">
                              Bal: {formatPKR(Math.abs(row.runningPayableBalance))}{' '}
                              {row.runningPayableBalance > 0
                                ? 'Payable'
                                : row.runningPayableBalance < 0
                                ? 'Adv'
                                : ''}
                            </span>
                          </div>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {/* 3. VENDOR PAYMENTS */}
          {activeSection === 'payments' && paymentsHistory && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-center">
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <div className="text-xs text-slate-500">Total Paid ({fromDate} to {toDate})</div>
                  <div className="mt-1 text-xl font-bold font-mono tabular-nums text-emerald-700">
                    {formatPKR(paymentsHistory.totalPaid)}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <div className="text-xs text-slate-500">Payment Transactions</div>
                  <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
                    {paymentsHistory.paymentCount}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    {paymentsHistory.linkedPaymentCount} Bill-linked ·{' '}
                    {paymentsHistory.advancePaymentCount} Advance / Unlinked
                  </div>
                </div>

                <div className="no-print bg-white border border-slate-200 rounded-xl p-4">
                  <label className="block text-xs text-slate-500 mb-1.5">
                    Payment Method Filter
                  </label>
                  <select
                    aria-label="Filter by payment method"
                    value={paymentMethodFilter}
                    onChange={(e) =>
                      setPaymentMethodFilter(e.target.value as 'ALL' | PaymentMethod)
                    }
                    className="w-full px-3 py-1.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg text-slate-800"
                  >
                    <option value="ALL">All Methods</option>
                    <option value="Cash">Cash</option>
                    <option value="Bank/JazzCash">Bank / JazzCash</option>
                    <option value="Credit">Credit</option>
                  </select>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Vendor Payments · {selectedVendor.name}
                    </h3>
                    <p className="text-xs text-slate-500">
                      Payments made to this vendor only — tap a row to inspect full payment details.
                    </p>
                  </div>
                </div>

                {paymentsHistory.rows.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    No payments recorded for {selectedVendor.name} matching this filter.
                  </div>
                ) : (
                  <>
                    <div className="hidden md:block overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                            <th className="py-2.5 px-4 font-medium">Payment Date</th>
                            <th className="py-2.5 px-4 font-medium">Payment Reference</th>
                            <th className="py-2.5 px-4 font-medium">Method</th>
                            <th className="py-2.5 px-4 font-medium">Related Purchase Bill</th>
                            <th className="py-2.5 px-4 font-medium">Notes</th>
                            <th className="py-2.5 px-4 font-medium text-right">Amount</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-xs">
                          {paymentsHistory.rows.map((row) => (
                            <tr
                              key={row.entryId}
                              onClick={() => handleOpenPaymentDetailFromHistory(row)}
                              className="hover:bg-amber-50/50 cursor-pointer transition-colors"
                            >
                              <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                                {row.date}
                              </td>
                              <td className="py-2.5 px-4 font-mono text-amber-700 underline underline-offset-2 whitespace-nowrap">
                                {row.referenceNo}
                              </td>
                              <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">
                                {row.paymentMethod}
                              </td>
                              <td className="py-2.5 px-4 whitespace-nowrap">
                                {row.isAdvancePayment ? (
                                  <span className="text-slate-500">Advance / Unlinked Payment</span>
                                ) : (
                                  <span className="font-mono text-slate-800">
                                    {row.relatedInvoiceLabel}
                                  </span>
                                )}
                              </td>
                              <td className="py-2.5 px-4 text-slate-700">{row.notes}</td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-emerald-700 whitespace-nowrap">
                                {formatPKR(row.amountPaid)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div className="md:hidden divide-y divide-slate-100">
                      {paymentsHistory.rows.map((row) => (
                        <button
                          key={row.entryId}
                          type="button"
                          onClick={() => handleOpenPaymentDetailFromHistory(row)}
                          className="w-full text-left p-4 hover:bg-slate-50 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-mono text-amber-700 font-semibold">
                              {row.referenceNo}
                            </span>
                            <span className="text-xs font-mono tabular-nums text-slate-500">
                              {row.date}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs text-slate-700">
                              {row.paymentMethod} · {row.relatedInvoiceLabel}
                            </span>
                            <span className="text-sm font-mono tabular-nums font-bold text-emerald-700">
                              {formatPKR(row.amountPaid)}
                            </span>
                          </div>
                          <div className="text-xs text-slate-500">{row.notes}</div>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Payment Details Modal */}
      {selectedPaymentDetail && selectedVendor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-amber-700" />
                <h3 className="text-base font-semibold text-slate-900">Vendor Payment Details</h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPaymentDetail(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
                aria-label="Close payment details"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <dl className="grid grid-cols-2 gap-y-3 gap-x-4 text-xs">
              <div>
                <dt className="text-slate-500">Vendor</dt>
                <dd className="font-semibold text-slate-900 mt-0.5">{selectedVendor.name}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Payment Date</dt>
                <dd className="font-mono tabular-nums text-slate-900 mt-0.5">
                  {selectedPaymentDetail.date}
                </dd>
              </div>
              <div className="col-span-2">
                <dt className="text-slate-500">Payment Reference Number</dt>
                <dd className="font-mono text-slate-900 mt-0.5 break-all">
                  {selectedPaymentDetail.referenceNo}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Payment Method</dt>
                <dd className="font-medium text-slate-900 mt-0.5">
                  {selectedPaymentDetail.paymentMethod}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Amount Paid</dt>
                <dd className="font-mono tabular-nums text-base font-bold text-emerald-700 mt-0.5">
                  {formatPKR(selectedPaymentDetail.amountPaid)}
                </dd>
              </div>
              <div className="col-span-2">
                <dt className="text-slate-500">Related Purchase Bill</dt>
                <dd className="mt-0.5 text-slate-900">
                  {selectedPaymentDetail.relatedInvoice ? (
                    <button
                      type="button"
                      onClick={() => {
                        const inv = selectedPaymentDetail.relatedInvoice;
                        setSelectedPaymentDetail(null);
                        if (inv) onOpenReceipt(inv);
                      }}
                      className="inline-flex items-center gap-1.5 font-mono font-semibold text-amber-700 hover:underline"
                    >
                      <Receipt className="w-3.5 h-3.5" />
                      Open {selectedPaymentDetail.relatedInvoice.invoiceNo} (
                      {formatPKR(selectedPaymentDetail.relatedInvoice.netTotal)})
                    </button>
                  ) : (
                    <span className="text-slate-600">
                      {selectedPaymentDetail.relatedInvoiceLabel}
                    </span>
                  )}
                </dd>
              </div>
              <div className="col-span-2">
                <dt className="text-slate-500">Notes</dt>
                <dd className="text-slate-800 mt-0.5">{selectedPaymentDetail.notes}</dd>
              </div>
            </dl>

            <div className="pt-3 border-t border-slate-100 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedPaymentDetail(null)}
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Pay Vendor Modal (reusing recordLedgerPayment) */}
      {showPayModal && selectedVendor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={(e) => void handlePaySubmit(e)}
            className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6"
          >
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">Record Vendor Payout</h3>
              <button
                type="button"
                onClick={() => setShowPayModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
                aria-label="Close payout modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3.5 text-sm">
              <div className="text-xs text-slate-600">
                Vendor: <strong className="text-slate-900">{selectedVendor.name}</strong> · Balance:{' '}
                <span className="font-mono">{formatPKR(Math.abs(outstandingBalance))}</span>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Amount (Rs)
                </label>
                <VoiceInput
                  fieldId="vendor-portal-pay-amount"
                  fieldLabel="Vendor Payment Amount"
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
                  fieldId="vendor-portal-pay-notes"
                  fieldLabel="Vendor Payment Notes"
                  voiceMode="text"
                  type="text"
                  maxLength={300}
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  onVoiceValue={(val) => setPayNotes(val)}
                  placeholder="Receipt #, JazzCash ref, or Advance..."
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg"
                />
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowPayModal(false)}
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

      {/* Shared Add Vendor Modal */}
      <PartyFormModal
        isOpen={showAddVendorModal}
        userId={userId}
        role={role}
        settings={settings}
        parties={parties}
        canManageVendors={canManageVendors}
        defaultPartyType="vendor"
        onClose={onCloseAddVendorModal}
        onPartyCreated={(newId) => handleSelectVendor(newId)}
      />
    </div>
  );
};
