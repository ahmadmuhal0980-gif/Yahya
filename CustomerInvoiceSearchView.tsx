import React, { useMemo, useState } from 'react';
import {
  Search,
  Phone,
  Clock,
  Printer,
  FileText,
  X,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';
import { formatPKR } from '../services/accountingService';
import {
  formatMobileDisplay,
  searchInvoicesByCustomerMobile,
  WALKIN_CASH_PARTY_ID,
} from '../services/customerMobileEngine';
import { MobileVoiceField } from './MobileVoiceField';
import type { Invoice, Party } from '../types';

interface CustomerInvoiceSearchViewProps {
  parties: Party[];
  invoices: Invoice[];
  onOpenReceipt: (invoice: Invoice) => void;
}

export const CustomerInvoiceSearchView: React.FC<CustomerInvoiceSearchViewProps> = ({
  parties,
  invoices,
  onOpenReceipt,
}) => {
  const [inputMobile, setInputMobile] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');

  const searchResult = useMemo(() => {
    if (!submittedQuery.trim()) return null;
    return searchInvoicesByCustomerMobile({
      queryMobile: submittedQuery,
      parties,
      invoices,
    });
  }, [submittedQuery, parties, invoices]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittedQuery(inputMobile.trim());
  };

  const handleClear = () => {
    setInputMobile('');
    setSubmittedQuery('');
  };

  const quickCustomers = useMemo(() => {
    return parties
      .filter(
        (p) =>
          p.partyId !== WALKIN_CASH_PARTY_ID &&
          (p.type === 'customer' || p.type === 'both') &&
          Boolean(p.phone && p.phone.trim())
      )
      .slice(0, 6);
  }, [parties]);

  return (
    <div className="space-y-5">
      {/* Search Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="max-w-2xl">
          <h2 className="text-base font-bold text-slate-900">
            Customer Invoice Search (By Mobile Number)
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Search any customer mobile number in standard formats (03001234567, 0300-1234567, +923001234567, 923001234567) to view complete billing history and reprint historical receipts.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <MobileVoiceField
              fieldId="customer-invoice-mobile-search"
              fieldLabel="Customer Mobile Number"
              maxLength={30}
              value={inputMobile}
              onChange={(val) => setInputMobile(val)}
              onConfirmNumber={(confirmed) => {
                setInputMobile(confirmed);
                if (confirmed.trim()) setSubmittedQuery(confirmed.trim());
              }}
              confirmButtonLabel="Confirm & Search Invoices"
              placeholder="Enter or speak mobile number (e.g. 0300-1234567 or +923001234567)"
              leftIcon={
                <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 z-10 pointer-events-none" />
              }
              inputClassName="w-full pl-10 py-2.5 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:bg-white"
            />
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              <Search className="w-3.5 h-3.5" />
              Search Invoices
            </button>
            {(inputMobile || submittedQuery) && (
              <button
                type="button"
                onClick={handleClear}
                className="inline-flex items-center justify-center gap-1 px-3.5 py-2.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors whitespace-nowrap"
              >
                <X className="w-3.5 h-3.5" />
                Clear
              </button>
            )}
          </div>
        </form>

        {quickCustomers.length > 0 && (
          <div className="mt-4 pt-3 border-t border-slate-100 flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-medium text-slate-500">Quick Lookup:</span>
            {quickCustomers.map((c) => (
              <button
                key={c.partyId}
                type="button"
                onClick={() => {
                  setInputMobile(c.phone);
                  setSubmittedQuery(c.phone);
                }}
                className="px-2.5 py-1 text-xs bg-slate-50 hover:bg-amber-50 border border-slate-200 hover:border-amber-300 rounded-md text-slate-700 transition-colors"
              >
                <span className="font-medium">{c.name}</span>{' '}
                <span className="font-mono text-slate-500">({formatMobileDisplay(c.phone)})</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Results Area */}
      {!searchResult ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
          Enter a customer&apos;s mobile number above and press <strong>Search Invoices</strong> to inspect all previous invoices, paid amounts, and remaining balances.
        </div>
      ) : !searchResult.validMobile ? (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-5 flex items-start gap-3 text-xs text-amber-900">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
          <div>
            <div className="font-semibold text-sm">Invalid or Incomplete Mobile Number</div>
            <p className="mt-1">
              &ldquo;{submittedQuery}&rdquo; is not a valid Pakistani mobile number. Enter an 11-digit number such as{' '}
              <span className="font-mono font-semibold">03001234567</span>,{' '}
              <span className="font-mono font-semibold">0300-1234567</span>, or{' '}
              <span className="font-mono font-semibold">+923001234567</span>.
            </p>
          </div>
        </div>
      ) : searchResult.matchedParties.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
          <div className="text-sm font-semibold text-slate-900">
            No Customer Found for {searchResult.formattedMobile}
          </div>
          <p className="text-xs text-slate-500 mt-1">
            No customer account is saved with mobile number{' '}
            <span className="font-mono">{searchResult.normalizedMobile}</span>. New customers entered on POS bills are saved automatically when their invoice is posted.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Customer Summary Strip */}
          {searchResult.primaryParty && (
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-100">
                <div>
                  <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 mb-1">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Customer Record Found
                  </div>
                  <h3 className="text-lg font-bold text-slate-900">
                    {searchResult.primaryParty.name}
                    {searchResult.primaryParty.urduName && (
                      <span className="text-sm font-normal text-slate-500 ml-2">
                        ({searchResult.primaryParty.urduName})
                      </span>
                    )}
                  </h3>
                  <div className="text-xs text-slate-500 mt-1 flex flex-wrap items-center gap-2">
                    <span className="font-mono font-medium text-slate-700">
                      {searchResult.formattedMobile}
                    </span>
                    {searchResult.primaryParty.city && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{searchResult.primaryParty.city}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>
                      Current Khata Balance:{' '}
                      <strong
                        className={`font-mono ${
                          searchResult.primaryParty.currentBalance > 0
                            ? 'text-red-700'
                            : 'text-emerald-700'
                        }`}
                      >
                        {formatPKR(searchResult.primaryParty.currentBalance)}
                      </strong>
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-right">
                  <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                    <div className="text-[11px] text-slate-500">Invoices</div>
                    <div className="text-sm font-bold font-mono tabular-nums text-slate-900">
                      {searchResult.summary.totalInvoices}
                    </div>
                  </div>
                  <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                    <div className="text-[11px] text-slate-500">Total Billed</div>
                    <div className="text-sm font-bold font-mono tabular-nums text-slate-900">
                      {formatPKR(searchResult.summary.totalAmount)}
                    </div>
                  </div>
                  <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                    <div className="text-[11px] text-slate-500">Total Paid</div>
                    <div className="text-sm font-bold font-mono tabular-nums text-emerald-700">
                      {formatPKR(searchResult.summary.totalPaid)}
                    </div>
                  </div>
                  <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                    <div className="text-[11px] text-slate-500">Unpaid on Bills</div>
                    <div className="text-sm font-bold font-mono tabular-nums text-amber-800">
                      {formatPKR(searchResult.summary.totalRemaining)}
                    </div>
                  </div>
                </div>
              </div>

              {searchResult.invoices.length === 0 ? (
                <div className="py-8 text-center text-sm text-slate-500">
                  Customer account exists, but no invoices have been created for {searchResult.primaryParty.name} yet.
                </div>
              ) : (
                <div className="mt-4 overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                        <th className="py-2.5 px-4 font-medium">Invoice No</th>
                        <th className="py-2.5 px-4 font-medium">Invoice Date</th>
                        <th className="py-2.5 px-4 font-medium">Customer Name</th>
                        <th className="py-2.5 px-4 font-medium text-right">Total Amount</th>
                        <th className="py-2.5 px-4 font-medium text-right">Amount Paid</th>
                        <th className="py-2.5 px-4 font-medium text-right">Remaining Balance</th>
                        <th className="py-2.5 px-4 font-medium">Status</th>
                        <th className="py-2.5 px-4 font-medium text-right">Receipt</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {searchResult.invoices.map(({ invoice: inv, remainingBalance }) => (
                        <tr
                          key={inv.invoiceId}
                          onClick={() => onOpenReceipt(inv)}
                          className="hover:bg-slate-50 cursor-pointer transition-colors"
                        >
                          <td className="py-2.5 px-4 font-mono text-xs font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                            <span className="inline-flex items-center gap-1.5">
                              <FileText className="w-3.5 h-3.5 text-slate-400" />
                              {inv.invoiceNo}
                            </span>
                            {inv.hasPendingWrites && (
                              <span className="ml-2 inline-flex items-center gap-1 text-amber-700 font-sans font-medium">
                                <Clock className="w-3 h-3" />
                                Pending Sync
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-4 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                            {inv.date}
                          </td>
                          <td className="py-2.5 px-4 text-slate-900 font-medium">
                            {inv.partyName}
                            <div className="text-[11px] text-slate-400 font-normal">
                              {inv.items.length} item{inv.items.length === 1 ? '' : 's'} · {inv.type}
                            </div>
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                            {formatPKR(inv.netTotal)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-700">
                            {formatPKR(inv.amountPaid)}
                          </td>
                          <td
                            className={`py-2.5 px-4 text-right font-mono tabular-nums font-semibold ${
                              remainingBalance > 0 ? 'text-red-700' : 'text-slate-600'
                            }`}
                          >
                            {formatPKR(remainingBalance)}
                          </td>
                          <td className="py-2.5 px-4 text-xs whitespace-nowrap">
                            {inv.status === 'voided' ? (
                              <span className="px-2 py-0.5 rounded bg-red-50 text-red-700 border border-red-200 font-medium">
                                Voided
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-medium">
                                Active · {inv.paymentMethod}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenReceipt(inv);
                              }}
                              className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-amber-700 whitespace-nowrap"
                            >
                              <Printer className="w-3.5 h-3.5" />
                              View / Print / PDF
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
