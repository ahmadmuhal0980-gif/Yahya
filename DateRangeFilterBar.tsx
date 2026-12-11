import React from 'react';
import { Calendar, Check, RotateCcw } from 'lucide-react';
import { todayISO } from '../services/accountingService';

interface DateRangeFilterBarProps {
  draftFromDate: string;
  draftToDate: string;
  onChangeDraftFromDate: (val: string) => void;
  onChangeDraftToDate: (val: string) => void;
  onApplyFilter: () => void;
  onClearFilter: () => void;
  onApplyPreset?: (from: string, to: string) => void;
  appliedFromDate: string;
  appliedToDate: string;
  statusNote?: string;
}

function getMonthStartISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

function getDaysAgoISO(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export const DateRangeFilterBar: React.FC<DateRangeFilterBarProps> = ({
  draftFromDate,
  draftToDate,
  onChangeDraftFromDate,
  onChangeDraftToDate,
  onApplyFilter,
  onClearFilter,
  onApplyPreset,
  appliedFromDate,
  appliedToDate,
  statusNote,
}) => {
  const isDirty = draftFromDate !== appliedFromDate || draftToDate !== appliedToDate;
  const isInverted = Boolean(
    draftFromDate && draftToDate && draftFromDate > draftToDate
  );

  const applyPresetRange = (from: string, to: string) => {
    onChangeDraftFromDate(from);
    onChangeDraftToDate(to);
    if (onApplyPreset) {
      onApplyPreset(from, to);
    }
  };

  return (
    <div className="space-y-2 pt-2 border-t border-slate-100">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-2.5">
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              From Date
            </label>
            <div className="relative">
              <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="date"
                aria-label="From Date"
                value={draftFromDate}
                onChange={(e) => onChangeDraftFromDate(e.target.value)}
                className="pl-8 pr-2.5 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500 focus:bg-white"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              To Date
            </label>
            <div className="relative">
              <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="date"
                aria-label="To Date"
                value={draftToDate}
                onChange={(e) => onChangeDraftToDate(e.target.value)}
                className="pl-8 pr-2.5 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500 focus:bg-white"
              />
            </div>
          </div>

          <button
            type="button"
            disabled={isInverted}
            onClick={onApplyFilter}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap disabled:opacity-40 ${
              isDirty
                ? 'bg-amber-600 text-white hover:bg-amber-700'
                : 'bg-slate-900 text-white hover:bg-slate-800'
            }`}
          >
            <Check className="w-3.5 h-3.5" />
            Apply Filter
          </button>

          <button
            type="button"
            onClick={onClearFilter}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Clear Filter
          </button>

          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <button
              type="button"
              onClick={() => {
                const t = todayISO();
                applyPresetRange(t, t);
              }}
              className="px-2.5 py-1.5 text-slate-600 bg-slate-100 rounded-md hover:bg-slate-200 whitespace-nowrap"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => applyPresetRange(getMonthStartISO(), todayISO())}
              className="px-2.5 py-1.5 text-slate-600 bg-slate-100 rounded-md hover:bg-slate-200 whitespace-nowrap"
            >
              This Month
            </button>
            <button
              type="button"
              onClick={() => applyPresetRange(getDaysAgoISO(29), todayISO())}
              className="px-2.5 py-1.5 text-slate-600 bg-slate-100 rounded-md hover:bg-slate-200 whitespace-nowrap"
            >
              Last 30 Days
            </button>
          </div>
        </div>

        <div className="text-[11px] text-slate-500 font-mono tabular-nums">
          {statusNote ||
            (appliedFromDate || appliedToDate
              ? `Active Range: ${appliedFromDate || 'Start'} → ${appliedToDate || 'Present'}`
              : 'Showing All Dates (Live Stock)')}
        </div>
      </div>

      {isInverted && (
        <p className="text-[11px] text-red-600">
          From Date cannot be later than To Date.
        </p>
      )}
    </div>
  );
};
