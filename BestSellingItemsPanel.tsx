import React, { useMemo, useState } from 'react';
import { Award, ArrowUpDown, Search, TrendingDown, FileText } from 'lucide-react';
import { formatPKR } from '../services/accountingService';
import type {
  BestSellingItemsReport,
  BestSellingSortBy,
} from '../services/inventoryAnalyticsEngine';
import { AnalyticsBarChart, type AnalyticsChartDatum } from './AnalyticsBarChart';
import { VoiceInput } from './VoiceInput';

interface BestSellingItemsPanelProps {
  report: BestSellingItemsReport;
  search: string;
  onChangeSearch: (val: string) => void;
  sortBy: BestSellingSortBy;
  onChangeSortBy: (val: BestSellingSortBy) => void;
  showSearchControls?: boolean;
}

const PAGE_SIZE = 25;

export const BestSellingItemsPanel: React.FC<BestSellingItemsPanelProps> = ({
  report,
  search,
  onChangeSearch,
  sortBy,
  onChangeSortBy,
  showSearchControls = true,
}) => {
  const [chartMetric, setChartMetric] = useState<'qty' | 'sales' | 'share'>('qty');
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
        if (chartMetric === 'sales') {
          return {
            id: item.productId,
            label: item.name,
            subLabel: item.sku,
            value: item.totalSalesValue,
            formattedValue: formatPKR(item.totalSalesValue),
            secondaryText: `${item.totalQtySold} ${item.unit}`,
          };
        }
        if (chartMetric === 'share') {
          return {
            id: item.productId,
            label: item.name,
            subLabel: item.sku,
            value: item.salesSharePct,
            formattedValue: `${item.salesSharePct.toFixed(1)}%`,
            secondaryText: `${item.qtySharePct.toFixed(1)}% qty`,
          };
        }
        return {
          id: item.productId,
          label: item.name,
          subLabel: item.sku,
          value: item.totalQtySold,
          formattedValue: `${item.totalQtySold} ${item.unit}`,
          secondaryText: `${item.qtySharePct.toFixed(1)}%`,
        };
      }),
    [report.items, chartMetric]
  );

  return (
    <div className="space-y-4">
      {/* KPI Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
          <div className="text-slate-500">Sold Items in Period</div>
          <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
            {report.totalItemsSoldCount}
          </div>
        </div>
        <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
          <div className="text-slate-500">Total Quantity Sold</div>
          <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
            {report.totalQuantitySold}
          </div>
        </div>
        <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
          <div className="text-slate-500">Total Net Sales Value</div>
          <div className="mt-1 text-base font-bold font-mono tabular-nums text-emerald-700">
            {formatPKR(report.totalSalesValue)}
          </div>
        </div>
        <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
          <div className="text-slate-500 flex items-center gap-1">
            <Award className="w-3.5 h-3.5 text-amber-600" />
            Best Seller (Qty)
          </div>
          <div
            className="mt-1 text-xs font-semibold text-slate-900 truncate"
            title={report.topSeller ? `${report.topSeller.name} (${report.topSeller.totalQtySold})` : ''}
          >
            {report.topSeller
              ? `${report.topSeller.name} (${report.topSeller.totalQtySold} ${report.topSeller.unit})`
              : '—'}
          </div>
        </div>
      </div>

      {/* Controls Bar */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        {showSearchControls ? (
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 z-10 pointer-events-none" />
            <VoiceInput
              fieldId="best-selling-search"
              fieldLabel="Search Best Selling Items"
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
            Showing all {report.items.length} active sold items
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="inline-flex items-center gap-1.5 text-slate-600 font-medium">
            <ArrowUpDown className="w-3.5 h-3.5" />
            Sort:
          </label>
          <select
            aria-label="Sort best selling items"
            value={sortBy}
            onChange={(e) => {
              onChangeSortBy(e.target.value as BestSellingSortBy);
              setPage(1);
            }}
            className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
          >
            <option value="qty_desc">Highest Quantity Sold</option>
            <option value="sales_desc">Highest Sales Value</option>
            <option value="qty_asc">Lowest Quantity Sold</option>
            <option value="sales_asc">Lowest Sales Value</option>
          </select>
        </div>
      </div>

      {/* Full Items Table (No Top-10 Limit) */}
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
                    <th className="py-2.5 px-3 font-semibold text-right">Qty Sold (Net)</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Sales Value (Net)</th>
                    <th className="py-2.5 px-3 font-semibold text-right">% of Total Qty</th>
                    <th className="py-2.5 px-3 font-semibold text-right">% of Total Sales</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleItems.map((row) => {
                    const isTop =
                      report.topSeller && row.productId === report.topSeller.productId;
                    const isLowest =
                      report.items.length > 1 &&
                      report.lowestSeller &&
                      row.productId === report.lowestSeller.productId;

                    return (
                      <tr
                        key={row.productId}
                        className={
                          isLowest
                            ? 'bg-amber-50/40 hover:bg-amber-50/70'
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
                            {isTop && (
                              <span className="ml-2 text-[11px] font-semibold text-emerald-700">
                                Top Seller
                              </span>
                            )}
                            {isLowest && (
                              <span className="ml-2 text-[11px] font-medium text-amber-700">
                                Lowest Seller
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {row.category}
                            {row.returnedQty > 0
                              ? ` · Gross ${row.grossQtySold} − Ret ${row.returnedQty}`
                              : ''}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                          {row.totalQtySold} {row.unit}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-emerald-700 whitespace-nowrap">
                          {formatPKR(row.totalSalesValue)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                          {row.qtySharePct.toFixed(1)}%
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                          {row.salesSharePct.toFixed(1)}%
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-100 border-t border-slate-300 font-bold text-slate-900">
                    <td className="py-2.5 px-3" colSpan={3}>
                      Total ({report.totalItemsSoldCount} Items)
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {report.totalQuantitySold}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {formatPKR(report.totalSalesValue)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {report.totalQuantitySold > 0 ? '100.0%' : '0.0%'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {report.totalSalesValue > 0 ? '100.0%' : '0.0%'}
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

      {/* Lowest Selling Item Note */}
      {report.items.length > 1 && report.lowestSeller && (
        <div className="flex items-center gap-2.5 px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700">
          <TrendingDown className="w-4 h-4 text-amber-700 shrink-0" />
          <span>
            <strong className="text-slate-900">Lowest Selling Item in Period:</strong>{' '}
            {report.lowestSeller.name} ({report.lowestSeller.sku}) —{' '}
            <span className="font-mono tabular-nums font-semibold">
              {report.lowestSeller.totalQtySold} {report.lowestSeller.unit}
            </span>{' '}
            sold ({formatPKR(report.lowestSeller.totalSalesValue)} ·{' '}
            {report.lowestSeller.salesSharePct.toFixed(1)}% of sales)
          </span>
        </div>
      )}

      {/* Graph Section */}
      <AnalyticsBarChart
        title="Best Selling Items Performance Chart"
        subtitle="Compare items by quantity sold, net sales value, or percentage share of total sales."
        metrics={[
          { key: 'qty', label: 'Quantity Sold' },
          { key: 'sales', label: 'Sales Value' },
          { key: 'share', label: '% of Total Sales' },
        ]}
        activeMetric={chartMetric}
        onChangeMetric={(m) => setChartMetric(m as 'qty' | 'sales' | 'share')}
        data={chartData}
        accentTone="amber"
        emptyMessage="No active sales data to plot in this period."
      />

      {/* Dynamic Written Summary Below Graph */}
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 sm:p-5">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-700 mb-1.5">
          <FileText className="w-3.5 h-3.5 text-amber-700" />
          Sales Performance Summary
        </div>
        <p className="text-sm text-slate-700 leading-relaxed">
          {report.writtenSummary}
        </p>
      </div>
    </div>
  );
};
