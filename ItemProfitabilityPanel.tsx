import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  FileText,
  Lock,
  Search,
  TrendingUp,
} from 'lucide-react';
import { formatPKR } from '../services/accountingService';
import type {
  ItemProfitabilityReport,
  ProfitabilitySortBy,
} from '../services/inventoryAnalyticsEngine';
import { AnalyticsBarChart, type AnalyticsChartDatum } from './AnalyticsBarChart';
import { VoiceInput } from './VoiceInput';

interface ItemProfitabilityPanelProps {
  report: ItemProfitabilityReport;
  isOwner: boolean;
  search: string;
  onChangeSearch: (val: string) => void;
  sortBy: ProfitabilitySortBy;
  onChangeSortBy: (val: ProfitabilitySortBy) => void;
  showSearchControls?: boolean;
}

const PAGE_SIZE = 25;

function formatPctOrUnavailable(val: number | null): string {
  return val === null ? 'Unavailable' : `${val.toFixed(1)}%`;
}

export const ItemProfitabilityPanel: React.FC<ItemProfitabilityPanelProps> = ({
  report,
  isOwner,
  search,
  onChangeSearch,
  sortBy,
  onChangeSortBy,
  showSearchControls = true,
}) => {
  const [chartMetric, setChartMetric] = useState<'profit' | 'markup' | 'margin'>('profit');
  const [page, setPage] = useState(1);
  const [showAllRows, setShowAllRows] = useState(false);

  const totalPages = Math.max(1, Math.ceil(report.items.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);

  const visibleItems = useMemo(() => {
    if (showAllRows) return report.items;
    const start = (safePage - 1) * PAGE_SIZE;
    return report.items.slice(start, start + PAGE_SIZE);
  }, [report.items, showAllRows, safePage]);

  const chartData: AnalyticsChartDatum[] = useMemo(
    () =>
      report.items.map((item) => {
        if (chartMetric === 'markup') {
          return {
            id: item.productId,
            label: item.name,
            subLabel: item.sku,
            value: item.profitPctOnCost,
            formattedValue: formatPctOrUnavailable(item.profitPctOnCost),
            secondaryText: formatPKR(item.grossProfit),
          };
        }
        if (chartMetric === 'margin') {
          return {
            id: item.productId,
            label: item.name,
            subLabel: item.sku,
            value: item.grossProfitMarginPct,
            formattedValue: formatPctOrUnavailable(item.grossProfitMarginPct),
            secondaryText: formatPKR(item.grossProfit),
          };
        }
        return {
          id: item.productId,
          label: item.name,
          subLabel: item.sku,
          value: item.grossProfit,
          formattedValue: formatPKR(item.grossProfit),
          secondaryText:
            item.grossProfitMarginPct !== null
              ? `${item.grossProfitMarginPct.toFixed(1)}% margin`
              : 'Unavailable',
        };
      }),
    [report.items, chartMetric]
  );

  if (!isOwner) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2">
        <div className="w-10 h-10 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center mx-auto">
          <Lock className="w-5 h-5" />
        </div>
        <h3 className="text-sm font-semibold text-slate-900">
          Owner Permission Required
        </h3>
        <p className="text-xs text-slate-500 max-w-md mx-auto">
          Cost of goods sold and item gross profit margins are restricted to the business owner account.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* KPI Summary (Agrees with P&L Net Revenue, COGS, Gross Profit) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 text-xs">
        <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
          <div className="text-slate-500">Total Net Sales</div>
          <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
            {formatPKR(report.totalNetSalesValue)}
          </div>
        </div>
        <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
          <div className="text-slate-500">Total COGS</div>
          <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-800">
            {formatPKR(report.totalCostOfGoodsSold)}
          </div>
        </div>
        <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
          <div className="text-slate-500 flex items-center gap-1">
            <TrendingUp className="w-3.5 h-3.5 text-emerald-700" />
            Total Gross Profit
          </div>
          <div
            className={`mt-1 text-base font-bold font-mono tabular-nums ${
              report.totalGrossProfit < 0 ? 'text-red-700' : 'text-emerald-700'
            }`}
          >
            {formatPKR(report.totalGrossProfit)}
          </div>
        </div>
        <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
          <div className="text-slate-500">Avg Profit % on Cost</div>
          <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
            {formatPctOrUnavailable(report.overallProfitPctOnCost)}
          </div>
        </div>
        <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
          <div className="text-slate-500">Overall Gross Margin %</div>
          <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
            {formatPctOrUnavailable(report.overallGrossProfitMarginPct)}
          </div>
        </div>
      </div>

      {/* Controls Bar */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        {showSearchControls ? (
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 z-10 pointer-events-none" />
            <VoiceInput
              fieldId="profitability-search"
              fieldLabel="Search Item Profitability"
              voiceMode="text"
              type="text"
              value={search}
              onChange={(e) => {
                onChangeSearch(e.target.value);
                setPage(1);
              }}
              onVoiceValue={(val) => {
                onChangeSearch(val);
                setPage(1);
              }}
              placeholder="Filter items by name, SKU, category..."
              className="w-full pl-8 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500 focus:bg-white"
            />
          </div>
        ) : (
          <div className="text-xs text-slate-500">
            Profitability across {report.items.length} active sold items
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="inline-flex items-center gap-1.5 text-slate-600 font-medium">
            <ArrowUpDown className="w-3.5 h-3.5" />
            Sort:
          </label>
          <select
            aria-label="Sort item profitability"
            value={sortBy}
            onChange={(e) => {
              onChangeSortBy(e.target.value as ProfitabilitySortBy);
              setPage(1);
            }}
            className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
          >
            <option value="profit_desc">Highest Total Gross Profit</option>
            <option value="profit_asc">Lowest Total Gross Profit</option>
            <option value="markup_desc">Highest Profit % on Cost</option>
            <option value="markup_asc">Lowest Profit % on Cost</option>
            <option value="margin_desc">Highest Gross Profit Margin %</option>
            <option value="margin_asc">Lowest Gross Profit Margin %</option>
          </select>
        </div>
      </div>

      {/* Negative Profit Alert Strip if any item sold below cost */}
      {report.negativeProfitItems.length > 0 && (
        <div className="flex items-start gap-2.5 px-4 py-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
          <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
          <div>
            <strong>Negative Gross Profit Alert:</strong>{' '}
            {report.negativeProfitItems
              .map((it) => `${it.name} (${formatPKR(it.grossProfit)})`)
              .join(', ')}
          </div>
        </div>
      )}

      {/* Profitability Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {report.items.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No active sales found for the selected date range and filters.
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-3 font-semibold w-12">Rank</th>
                    <th className="py-2.5 px-3 font-semibold">Item Code</th>
                    <th className="py-2.5 px-3 font-semibold">Item Name</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Qty Sold</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Net Sales</th>
                    <th className="py-2.5 px-3 font-semibold text-right">COGS</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Gross Profit</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Profit % on Cost</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Gross Margin %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleItems.map((row) => {
                    const isNeg = row.grossProfit < 0;
                    const isLowest =
                      report.items.length > 1 &&
                      report.lowestProfitItem &&
                      row.productId === report.lowestProfitItem.productId &&
                      !isNeg;

                    return (
                      <tr
                        key={row.productId}
                        className={
                          isNeg
                            ? 'bg-red-50/50 hover:bg-red-50/80'
                            : isLowest
                            ? 'bg-amber-50/35 hover:bg-amber-50/60'
                            : 'hover:bg-slate-50'
                        }
                      >
                        <td className="py-2.5 px-3 font-mono font-semibold text-slate-700">
                          #{row.rank}
                        </td>
                        <td className="py-2.5 px-3 font-mono font-semibold text-slate-700 whitespace-nowrap">
                          {row.sku}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-medium text-slate-900">
                            {row.name}
                            {isNeg && (
                              <span className="ml-2 text-[11px] font-semibold text-red-700">
                                Loss
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500">{row.category}</div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                          {row.quantitySold} {row.unit}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                          {formatPKR(row.netSalesValue)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {formatPKR(row.costOfGoodsSold)}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                            isNeg ? 'text-red-700' : 'text-emerald-700'
                          }`}
                        >
                          {formatPKR(row.grossProfit)}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap ${
                            row.profitPctOnCost === null
                              ? 'text-slate-400 italic font-sans'
                              : row.profitPctOnCost < 0
                              ? 'text-red-700 font-semibold'
                              : 'text-slate-800'
                          }`}
                        >
                          {formatPctOrUnavailable(row.profitPctOnCost)}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap ${
                            row.grossProfitMarginPct === null
                              ? 'text-slate-400 italic font-sans'
                              : row.grossProfitMarginPct < 0
                              ? 'text-red-700 font-semibold'
                              : 'text-slate-800'
                          }`}
                        >
                          {formatPctOrUnavailable(row.grossProfitMarginPct)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-100 border-t border-slate-300 font-bold text-slate-900">
                    <td className="py-2.5 px-3" colSpan={3}>
                      Total ({report.totalItemsCount} Items)
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {report.totalQuantitySold}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {formatPKR(report.totalNetSalesValue)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {formatPKR(report.totalCostOfGoodsSold)}
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-mono tabular-nums ${
                        report.totalGrossProfit < 0 ? 'text-red-700' : 'text-emerald-700'
                      }`}
                    >
                      {formatPKR(report.totalGrossProfit)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {formatPctOrUnavailable(report.overallProfitPctOnCost)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {formatPctOrUnavailable(report.overallGrossProfitMarginPct)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {report.items.length > PAGE_SIZE && (
              <div className="no-print px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-600 font-mono tabular-nums">
                  {showAllRows
                    ? `Showing all ${report.items.length} items`
                    : `Page ${safePage} of ${totalPages} (${report.items.length} items total)`}
                </span>
                <div className="flex items-center gap-2">
                  {!showAllRows && (
                    <>
                      <button
                        type="button"
                        disabled={safePage <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        className="px-2.5 py-1 bg-white border border-slate-200 rounded hover:bg-slate-100 disabled:opacity-40"
                      >
                        Prev
                      </button>
                      <button
                        type="button"
                        disabled={safePage >= totalPages}
                        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                        className="px-2.5 py-1 bg-white border border-slate-200 rounded hover:bg-slate-100 disabled:opacity-40"
                      >
                        Next
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowAllRows((v) => !v)}
                    className="px-2.5 py-1 font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded hover:bg-amber-100"
                  >
                    {showAllRows ? `Paginate (${PAGE_SIZE}/page)` : 'Show All'}
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Graph Section */}
      <AnalyticsBarChart
        title="Item Profitability Chart"
        subtitle="Switch between Total Gross Profit, Profit Percentage on Cost (Markup), and Gross Profit Margin %."
        metrics={[
          { key: 'profit', label: 'Gross Profit Amount' },
          { key: 'markup', label: 'Profit % on Cost' },
          { key: 'margin', label: 'Gross Profit Margin %' },
        ]}
        activeMetric={chartMetric}
        onChangeMetric={(m) => setChartMetric(m as 'profit' | 'markup' | 'margin')}
        data={chartData}
        accentTone="emerald"
        emptyMessage="No item profitability data available to plot."
      />

      {/* Dynamic Written Summary Below Graph */}
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 sm:p-5">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1.5">
          <FileText className="w-3.5 h-3.5 text-emerald-700" />
          Profitability Summary
        </div>
        <p className="text-sm text-slate-700 leading-relaxed">
          {report.writtenSummary}
        </p>
      </div>
    </div>
  );
};
