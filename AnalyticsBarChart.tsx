import React, { useMemo, useState } from 'react';
import { BarChart3 } from 'lucide-react';

export interface AnalyticsChartDatum {
  id: string;
  label: string;
  subLabel?: string;
  value: number | null;
  formattedValue: string;
  secondaryText?: string;
}

export interface AnalyticsChartMetricOption {
  key: string;
  label: string;
}

interface AnalyticsBarChartProps {
  title: string;
  subtitle?: string;
  metrics: AnalyticsChartMetricOption[];
  activeMetric: string;
  onChangeMetric: (metricKey: string) => void;
  data: AnalyticsChartDatum[];
  accentTone?: 'amber' | 'emerald';
  emptyMessage?: string;
}

const CHART_DISPLAY_CAP = 12;

export const AnalyticsBarChart: React.FC<AnalyticsBarChartProps> = ({
  title,
  subtitle,
  metrics,
  activeMetric,
  onChangeMetric,
  data,
  accentTone = 'amber',
  emptyMessage = 'No data available for chart.',
}) => {
  const [sliceMode, setSliceMode] = useState<'top' | 'bottom'>('top');

  const validItems = useMemo(
    () => data.filter((d) => d.value !== null && Number.isFinite(d.value)),
    [data]
  );

  const visibleData = useMemo(() => {
    if (validItems.length <= CHART_DISPLAY_CAP) return validItems;
    if (sliceMode === 'top') return validItems.slice(0, CHART_DISPLAY_CAP);
    return validItems.slice(-CHART_DISPLAY_CAP);
  }, [validItems, sliceMode]);

  const { maxAbsValue, hasNegative } = useMemo(() => {
    let maxAbs = 0;
    let neg = false;
    for (const d of visibleData) {
      const val = d.value ?? 0;
      if (val < 0) neg = true;
      maxAbs = Math.max(maxAbs, Math.abs(val));
    }
    return { maxAbsValue: maxAbs > 0 ? maxAbs : 1, hasNegative: neg };
  }, [visibleData]);

  const positiveBarClass =
    accentTone === 'emerald' ? 'bg-emerald-600' : 'bg-amber-600';

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className="p-2 bg-slate-100 rounded-lg text-slate-700 shrink-0">
            <BarChart3 className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
            {subtitle && (
              <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {validItems.length > CHART_DISPLAY_CAP && (
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-[11px]">
              <button
                type="button"
                onClick={() => setSliceMode('top')}
                className={`px-2.5 py-1 rounded font-medium transition-colors ${
                  sliceMode === 'top'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                First {CHART_DISPLAY_CAP}
              </button>
              <button
                type="button"
                onClick={() => setSliceMode('bottom')}
                className={`px-2.5 py-1 rounded font-medium transition-colors ${
                  sliceMode === 'bottom'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Last {CHART_DISPLAY_CAP}
              </button>
            </div>
          )}

          <div
            role="tablist"
            aria-label="Chart metric selector"
            className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg"
          >
            {metrics.map((m) => {
              const active = m.key === activeMetric;
              return (
                <button
                  key={m.key}
                  role="tab"
                  aria-selected={active}
                  type="button"
                  onClick={() => onChangeMetric(m.key)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {m.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {visibleData.length === 0 ? (
        <div className="py-8 text-center text-xs text-slate-500 bg-slate-50 rounded-lg border border-dashed border-slate-200">
          {emptyMessage}
        </div>
      ) : (
        <div className="space-y-2.5">
          {visibleData.map((d) => {
            const val = d.value ?? 0;
            const isNeg = val < 0;
            const absPct = Math.min(100, (Math.abs(val) / maxAbsValue) * 100);

            return (
              <div
                key={d.id}
                className="grid grid-cols-1 sm:grid-cols-12 gap-1.5 sm:gap-3 items-center text-xs"
              >
                <div className="sm:col-span-4 min-w-0">
                  <div className="font-medium text-slate-900 truncate" title={d.label}>
                    {d.label}
                  </div>
                  {d.subLabel && (
                    <div className="text-[11px] font-mono text-slate-500 truncate">
                      {d.subLabel}
                    </div>
                  )}
                </div>

                <div className="sm:col-span-5">
                  {hasNegative ? (
                    <div className="relative h-5 bg-slate-100 rounded overflow-hidden flex items-center">
                      <div className="w-1/2 h-full flex justify-end items-center border-r border-slate-300 pr-0.5">
                        {isNeg && (
                          <div
                            className="h-3.5 bg-red-600 rounded-l transition-all duration-300"
                            style={{ width: `${Math.max(absPct, 3)}%` }}
                          />
                        )}
                      </div>
                      <div className="w-1/2 h-full flex justify-start items-center pl-0.5">
                        {!isNeg && val > 0 && (
                          <div
                            className={`h-3.5 ${positiveBarClass} rounded-r transition-all duration-300`}
                            style={{ width: `${Math.max(absPct, 3)}%` }}
                          />
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="relative h-5 bg-slate-100 rounded overflow-hidden flex items-center">
                      {val > 0 && (
                        <div
                          className={`h-full ${positiveBarClass} rounded transition-all duration-300`}
                          style={{ width: `${Math.max(absPct, 2)}%` }}
                        />
                      )}
                    </div>
                  )}
                </div>

                <div className="sm:col-span-3 flex items-center sm:justify-end gap-2 font-mono tabular-nums whitespace-nowrap">
                  <span
                    className={`font-semibold ${
                      isNeg ? 'text-red-700' : 'text-slate-900'
                    }`}
                  >
                    {d.formattedValue}
                  </span>
                  {d.secondaryText && (
                    <span className="text-[11px] text-slate-500">
                      {d.secondaryText}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
