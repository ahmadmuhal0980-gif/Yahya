import React, { useMemo, useState } from 'react';
import { Plus, Trash2, Printer, FileDown, Share2 } from 'lucide-react';
import {
  deleteExpense,
  formatPKR,
  saveExpense,
  todayISO,
} from '../services/accountingService';
import { computeProfitAndLoss } from '../services/accountingEngine';
import { BRAND_NAME } from '../services/reportEngine';
import {
  createProfitLossPdf,
  downloadPdfDocument,
  sharePdfDocument,
} from '../services/pdfService';
import {
  DEFAULT_APP_SETTINGS,
  formatDisplayCurrency,
  formatDisplayDate,
} from '../services/settingsEngine';
import { VoiceInput } from './VoiceInput';
import type { AppSettings, Expense, ExpenseCategory, Invoice, ProductCost } from '../types';

interface ProfitLossViewProps {
  userId: string;
  invoices: Invoice[];
  expenses: Expense[];
  productCosts: Record<string, ProductCost>;
  settings?: AppSettings;
}

const CATEGORIES: ExpenseCategory[] = [
  'Shop Rent',
  'Electricity',
  'Freight/Bilty',
  'Factory Labour',
  'Maintenance',
  'Other',
];

export const ProfitLossView: React.FC<ProfitLossViewProps> = ({
  userId,
  invoices,
  expenses,
  productCosts,
  settings = DEFAULT_APP_SETTINGS,
}) => {
  const fmtMoney = (amt: number) => formatDisplayCurrency(amt, settings);
  const fmtDate = (iso: string) => formatDisplayDate(iso, settings);
  const [fromDate, setFromDate] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
  });
  const [toDate, setToDate] = useState(todayISO);

  const [expCategory, setExpCategory] = useState<ExpenseCategory>('Factory Labour');
  const [expAmount, setExpAmount] = useState('');
  const [expDate, setExpDate] = useState(todayISO);
  const [expMethod, setExpMethod] = useState<'Cash' | 'Bank/JazzCash'>('Cash');
  const [expNotes, setExpNotes] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [confirmDeleteExpenseId, setConfirmDeleteExpenseId] = useState<string | null>(null);

  const pnl = useMemo(
    () => computeProfitAndLoss(invoices, expenses, productCosts, fromDate, toDate),
    [invoices, expenses, productCosts, fromDate, toDate]
  );

  const handleDownloadPdf = () => {
    const doc = createProfitLossPdf(pnl, fromDate, toDate);
    const filename = `yahya-profit-loss-${fromDate}-to-${toDate}.pdf`;
    downloadPdfDocument(doc, filename);
    setExportNotice(`Downloaded ${filename}`);
  };

  const handleSharePdf = async () => {
    const doc = createProfitLossPdf(pnl, fromDate, toDate);
    const filename = `yahya-profit-loss-${fromDate}-to-${toDate}.pdf`;
    const res = await sharePdfDocument(
      doc,
      filename,
      `${BRAND_NAME} — Profit & Loss (${fromDate} to ${toDate})`,
      `Net Revenue: ${formatPKR(pnl.netRevenue)} · Net Profit: ${formatPKR(pnl.netProfit)}`
    );
    setExportNotice(res.message);
  };

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(expAmount);
    if (!amt || amt <= 0) return;

    setIsSaving(true);
    try {
      await saveExpense(userId, {
        category: expCategory,
        amount: amt,
        date: expDate,
        paymentMethod: expMethod,
        notes: expNotes,
      });
      setExpAmount('');
      setExpNotes('');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="hidden print:block pb-3 border-b-2 border-slate-900">
        <div className="text-lg font-bold uppercase text-slate-900">{BRAND_NAME}</div>
        <div className="text-xs text-slate-600">
          Profit &amp; Loss Statement · {fromDate} to {toDate}
        </div>
      </div>

      {/* Date Range Bar */}
      <div className="no-print bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Real-Time Profit &amp; Loss Statement (Owner Only)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Calculated from historical cost-at-sale COGS, returns, and operating overheads.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="text-slate-500">From</label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="px-2.5 py-1.5 font-mono bg-slate-50 border border-slate-200 rounded-lg"
            />
            <label className="text-slate-500">To</label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="px-2.5 py-1.5 font-mono bg-slate-50 border border-slate-200 rounded-lg"
            />
            <button
              type="button"
              onClick={() => {
                setFromDate('2020-01-01');
                setToDate(todayISO());
              }}
              className="px-3 py-1.5 font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 whitespace-nowrap"
            >
              All Time
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={handleDownloadPdf}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
          >
            <FileDown className="w-3.5 h-3.5" />
            Download PDF
          </button>
          <button
            type="button"
            onClick={() => void handleSharePdf()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100"
          >
            <Share2 className="w-3.5 h-3.5" />
            Share PDF
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800"
          >
            <Printer className="w-3.5 h-3.5" />
            Print P&amp;L
          </button>
        </div>

        {exportNotice && (
          <div className="px-3.5 py-2 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs rounded-lg flex items-center justify-between gap-2">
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

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Net Sales Revenue</div>
          <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
            {formatPKR(pnl.netRevenue)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Cost of Goods Sold (COGS)</div>
          <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
            {formatPKR(pnl.cogs)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">
            Gross Profit ({pnl.grossMarginPct.toFixed(1)}%)
          </div>
          <div className="mt-1 text-xl font-bold font-mono tabular-nums text-emerald-700">
            {formatPKR(pnl.grossProfit)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">
            Net Profit / Loss ({pnl.netMarginPct.toFixed(1)}%)
          </div>
          <div
            className={`mt-1 text-xl font-bold font-mono tabular-nums ${
              pnl.netProfit >= 0 ? 'text-emerald-700' : 'text-red-700'
            }`}
          >
            {formatPKR(pnl.netProfit)}
          </div>
        </div>
      </div>

      {/* Statement + Expense Entry */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h4 className="text-sm font-semibold text-slate-900">Income Statement Summary</h4>
          </div>
          <div className="divide-y divide-slate-100 text-sm">
            <div className="px-5 py-3 flex justify-between">
              <span className="text-slate-600">Gross Sales</span>
              <span className="font-mono tabular-nums text-slate-900">{formatPKR(pnl.grossSales)}</span>
            </div>
            <div className="px-5 py-3 flex justify-between">
              <span className="text-slate-600">Less: Discounts &amp; Sales Returns</span>
              <span className="font-mono tabular-nums text-slate-600">
                -{formatPKR(pnl.discounts + pnl.salesReturns)}
              </span>
            </div>
            <div className="px-5 py-3 flex justify-between bg-slate-50 font-semibold">
              <span className="text-slate-900">Net Revenue</span>
              <span className="font-mono tabular-nums text-slate-900">{formatPKR(pnl.netRevenue)}</span>
            </div>
            <div className="px-5 py-3 flex justify-between">
              <span className="text-slate-600">Less: Cost of Goods Sold (COGS)</span>
              <span className="font-mono tabular-nums text-red-700">-{formatPKR(pnl.cogs)}</span>
            </div>
            <div className="px-5 py-3 flex justify-between bg-slate-50 font-semibold">
              <span className="text-slate-900">Gross Profit</span>
              <span className="font-mono tabular-nums text-emerald-700">
                {formatPKR(pnl.grossProfit)}
              </span>
            </div>
            {pnl.byCategory.map((c) => (
              <div key={c.category} className="px-5 py-2.5 flex justify-between text-xs">
                <span className="text-slate-500">Expense · {c.category}</span>
                <span className="font-mono tabular-nums text-slate-700">
                  {formatPKR(c.amount)}
                </span>
              </div>
            ))}
            <div className="px-5 py-3.5 flex justify-between bg-slate-900 text-white font-bold">
              <span>Net Operating Profit</span>
              <span className="font-mono tabular-nums">{formatPKR(pnl.netProfit)}</span>
            </div>
          </div>
        </div>

        {/* Log Shop / Factory Expense */}
        <div className="no-print lg:col-span-5 space-y-5">
          <form
            onSubmit={(e) => void handleAddExpense(e)}
            className="bg-white border border-slate-200 rounded-xl p-5"
          >
            <h4 className="text-sm font-semibold text-slate-900 mb-3.5">
              Log Shop / Factory Expense
            </h4>
            <div className="space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                  <select
                    value={expCategory}
                    onChange={(e) => setExpCategory(e.target.value as ExpenseCategory)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Amount (Rs)</label>
                  <VoiceInput
                    fieldId="pnl-expense-amount"
                    fieldLabel="Expense Amount"
                    voiceMode="number"
                    type="number"
                    required
                    min="1"
                    value={expAmount}
                    onChange={(e) => setExpAmount(e.target.value)}
                    onVoiceValue={(val) => {
                      if (val) setExpAmount(val);
                    }}
                    className="w-full px-3 py-2 text-right font-mono bg-slate-50 border border-slate-200 rounded-lg text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Date</label>
                  <input
                    type="date"
                    value={expDate}
                    onChange={(e) => setExpDate(e.target.value)}
                    className="w-full px-3 py-2 font-mono bg-slate-50 border border-slate-200 rounded-lg text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Paid Via</label>
                  <select
                    value={expMethod}
                    onChange={(e) => setExpMethod(e.target.value as 'Cash' | 'Bank/JazzCash')}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs"
                  >
                    <option value="Cash">Cash</option>
                    <option value="Bank/JazzCash">Bank / JazzCash</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
                <VoiceInput
                  fieldId="pnl-expense-notes"
                  fieldLabel="Expense Notes"
                  voiceMode="text"
                  type="text"
                  maxLength={300}
                  value={expNotes}
                  onChange={(e) => setExpNotes(e.target.value)}
                  onVoiceValue={(val) => setExpNotes(val)}
                  placeholder="Wages, WAPDA bill, transport bilty..."
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs"
                />
              </div>

              <button
                type="submit"
                disabled={isSaving}
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-40"
              >
                <Plus className="w-3.5 h-3.5" />
                {isSaving ? 'Recording...' : 'Record Expense'}
              </button>
            </div>
          </form>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 text-xs font-semibold text-slate-900">
              Expense Entries ({pnl.filteredExpenses.length})
            </div>
            {pnl.filteredExpenses.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No expenses in this date range.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
                {pnl.filteredExpenses.map((exp) => (
                  <div key={exp.expenseId} className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900">{exp.category}</div>
                      <div className="text-slate-500 truncate">
                        {fmtDate(exp.date)} · {exp.paymentMethod}
                        {exp.notes ? ` · ${exp.notes}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono tabular-nums font-semibold text-slate-900">
                        {fmtMoney(exp.amount)}
                      </span>
                      {confirmDeleteExpenseId === exp.expenseId ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteExpenseId(null);
                              void deleteExpense(exp.expenseId);
                            }}
                            className="px-2 py-0.5 text-[11px] font-semibold bg-red-600 text-white rounded hover:bg-red-700"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteExpenseId(null)}
                            className="px-2 py-0.5 text-[11px] font-medium bg-slate-100 text-slate-700 rounded hover:bg-slate-200"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            if (settings.preferences.confirmBeforeDelete) {
                              setConfirmDeleteExpenseId(exp.expenseId);
                            } else {
                              void deleteExpense(exp.expenseId);
                            }
                          }}
                          className="p-1 text-slate-400 hover:text-red-600"
                          aria-label="Delete expense"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
