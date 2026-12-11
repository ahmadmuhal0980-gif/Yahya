import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  AlertTriangle,
  Database,
  Clock,
  Receipt,
  Package,
  BarChart3,
  TrendingUp,
} from 'lucide-react';
import {
  computePartyReceivablesAndPayables,
  isProductCostMissing,
} from '../services/accountingEngine';
import { todayISO } from '../services/accountingService';
import {
  APP_TEXT,
  DEFAULT_APP_SETTINGS,
  buildDashboardChartSeries,
  formatDisplayCurrency,
  formatDisplayDate,
  getAccentTheme,
  getCardSurfaceClass,
  hasRepresentativePermission,
} from '../services/settingsEngine';
import type {
  AppSettings,
  ChartPeriod,
  Expense,
  Invoice,
  LedgerEntry,
  Party,
  Product,
  ProductCost,
  UserRole,
} from '../types';

interface DashboardOverviewProps {
  role: UserRole;
  parties: Party[];
  ledgerEntries?: LedgerEntry[];
  products: Product[];
  productCosts: Record<string, ProductCost>;
  invoices: Invoice[];
  expenses?: Expense[];
  pendingSyncCount: number;
  isSeeding: boolean;
  settings?: AppSettings;
  onSeedCatalog: () => Promise<void>;
  onNavigate: (tab: 'pos' | 'inventory' | 'ledger' | 'pnl' | 'staff' | 'settings') => void;
  onOpenReceipt: (invoice: Invoice) => void;
}

export const DashboardOverview: React.FC<DashboardOverviewProps> = ({
  role,
  parties,
  ledgerEntries = [],
  products,
  productCosts,
  invoices,
  expenses = [],
  pendingSyncCount,
  isSeeding,
  settings = DEFAULT_APP_SETTINGS,
  onSeedCatalog,
  onNavigate,
  onOpenReceipt,
}) => {
  const today = todayISO();
  const isOwner = role === 'owner';
  const canSeeVendorPayables =
    isOwner ||
    hasRepresentativePermission(settings, role, 'createVendorPayments') ||
    hasRepresentativePermission(settings, role, 'createPurchaseEntries') ||
    hasRepresentativePermission(settings, role, 'viewLedgers');
  const canSeeInventory =
    isOwner || hasRepresentativePermission(settings, role, 'viewInventory');
  const canSeeLedgers =
    isOwner || hasRepresentativePermission(settings, role, 'viewLedgers');

  const appearance = settings.appearance;
  const accent = getAccentTheme(appearance.accentColor);
  const cardClass = getCardSurfaceClass(appearance.cardAppearance, appearance.density);
  const lang = settings.regional.language;
  const copy = APP_TEXT[lang].dashboard;
  const fmtMoney = (amt: number) => formatDisplayCurrency(amt, settings);
  const fmtDate = (iso: string) => formatDisplayDate(iso, settings);

  const [salesPeriodOverride, setSalesPeriodOverride] = useState<ChartPeriod>(
    appearance.salesChartPeriod
  );
  const [profitPeriodOverride, setProfitPeriodOverride] = useState<ChartPeriod>(
    appearance.profitChartPeriod
  );

  useEffect(() => {
    setSalesPeriodOverride(appearance.salesChartPeriod);
  }, [appearance.salesChartPeriod]);

  useEffect(() => {
    setProfitPeriodOverride(appearance.profitChartPeriod);
  }, [appearance.profitChartPeriod]);

  const metrics = useMemo(() => {
    let todaySales = 0;

    for (const inv of invoices) {
      if (inv.status === 'voided') continue;
      if (inv.type === 'SALE' && inv.date === today) {
        todaySales += inv.netTotal;
      }
    }

    const partyBalances = computePartyReceivablesAndPayables(parties, ledgerEntries);
    const receivables = partyBalances.customerReceivables;
    const payables = canSeeVendorPayables ? partyBalances.vendorPayables : 0;
    const customerCredits = partyBalances.customerCredits;
    const vendorAdvances = canSeeVendorPayables ? partyBalances.vendorAdvances : 0;

    const lowStock = settings.inventory.enableLowStockAlerts
      ? products.filter((p) => p.stockQty <= p.reorderLevel)
      : [];
    let inventoryValuation = 0;
    let missingCostCount = 0;
    let stockedSkusCount = 0;
    if (isOwner) {
      for (const p of products) {
        const qty = Math.max(0, p.stockQty);
        if (qty > 0) stockedSkusCount += 1;
        const costRec = productCosts[p.productId];
        if (isProductCostMissing(costRec)) {
          if (qty > 0) missingCostCount += 1;
          continue;
        }
        inventoryValuation += qty * (costRec?.purchasePrice ?? 0);
      }
    }

    return {
      todaySales,
      receivables,
      payables,
      customerCredits,
      vendorAdvances,
      lowStock,
      inventoryValuation,
      missingCostCount,
      stockedSkusCount,
    };
  }, [
    invoices,
    parties,
    ledgerEntries,
    products,
    productCosts,
    today,
    isOwner,
    canSeeVendorPayables,
    settings.inventory.enableLowStockAlerts,
  ]);

  const chartData = useMemo(
    () =>
      buildDashboardChartSeries({
        invoices,
        expenses,
        productCosts: Object.values(productCosts),
        salesPeriod: salesPeriodOverride,
        profitPeriod: profitPeriodOverride,
        isOwner,
      }),
    [invoices, expenses, productCosts, salesPeriodOverride, profitPeriodOverride, isOwner]
  );

  const maxSalesPoint = Math.max(1, ...chartData.salesSeries.map((pt) => Math.abs(pt.sales)));
  const maxProfitPoint = Math.max(1, ...chartData.profitSeries.map((pt) => Math.abs(pt.profit)));

  const visibleCards = appearance.visibleCards;
  const gridGap = appearance.density === 'compact' ? 'gap-3' : 'gap-4';
  const stackGap = appearance.density === 'compact' ? 'space-y-4' : 'space-y-6';
  const isEmpty = products.length === 0 && parties.length === 0;

  return (
    <div className={stackGap}>
      {isEmpty && role === 'owner' && (
        <div className={`${cardClass} flex flex-col sm:flex-row sm:items-center justify-between gap-4`}>
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Initialize Yahya Hardware &amp; Kitchen Accessories Catalog
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-300 mt-1 max-w-2xl">
              Your Cloud Firestore database is connected and ready. Load starter hardware &amp; kitchen SKUs, customer/vendor Khata accounts, and sample expenses—or add your own items manually.
            </p>
          </div>
          <button
            type="button"
            disabled={isSeeding}
            onClick={() => void onSeedCatalog()}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 ${accent.primaryButton}`}
          >
            <Database className="w-4 h-4" />
            {isSeeding ? 'Loading Catalog...' : 'Load Starter Catalog'}
          </button>
        </div>
      )}

      {/* 4-Column KPI Strip (Visibility Configurable in Settings) */}
      {(visibleCards.todaysSales ||
        visibleCards.customerReceivables ||
        visibleCards.vendorPayables ||
        visibleCards.lowStockAndSync) && (
        <div className={`grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 ${gridGap}`}>
          {visibleCards.todaysSales && (
            <div className={cardClass}>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {copy.todaysSales} ({fmtDate(today)})
              </div>
              <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {fmtMoney(metrics.todaySales)}
              </div>
              <button
                type="button"
                onClick={() => onNavigate('pos')}
                className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline"
              >
                New Counter Bill <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          )}

          {visibleCards.customerReceivables && (
            <div className={cardClass}>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {copy.customerReceivables}
              </div>
              <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                {fmtMoney(metrics.receivables)}
              </div>
              {metrics.customerCredits > 0 && (
                <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  Customer Advances: {fmtMoney(metrics.customerCredits)}
                </div>
              )}
              {canSeeLedgers && (
                <button
                  type="button"
                  onClick={() => onNavigate('ledger')}
                  className="mt-2.5 inline-flex items-center gap-1 text-xs font-medium text-slate-700 dark:text-slate-300 hover:underline"
                >
                  Open Khata Ledgers <ArrowRight className="w-3 h-3" />
                </button>
              )}
            </div>
          )}

          {visibleCards.vendorPayables &&
            (isOwner ? (
              <div className={`${cardClass} flex flex-col justify-between gap-2.5`}>
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {copy.vendorPayables}
                  </div>
                  <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-red-700 dark:text-red-400">
                    {fmtMoney(metrics.payables)}
                  </div>
                  {metrics.vendorAdvances > 0 && (
                    <div className="mt-0.5 text-[11px] text-emerald-700 dark:text-emerald-400 font-mono tabular-nums">
                      Vendor Advances: {fmtMoney(metrics.vendorAdvances)}
                    </div>
                  )}
                </div>
                {settings.inventory.showInventoryValueOnDashboard && (
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-slate-500 dark:text-slate-400">
                        {copy.stockValue}
                      </span>
                      <span
                        className={`font-mono tabular-nums font-semibold ${
                          metrics.missingCostCount > 0 &&
                          metrics.stockedSkusCount > 0 &&
                          metrics.missingCostCount === metrics.stockedSkusCount
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-slate-900 dark:text-white'
                        }`}
                      >
                        {metrics.missingCostCount > 0 &&
                        metrics.stockedSkusCount > 0 &&
                        metrics.missingCostCount === metrics.stockedSkusCount
                          ? 'Cost Missing'
                          : fmtMoney(metrics.inventoryValuation)}
                      </span>
                    </div>
                    {metrics.missingCostCount > 0 && (
                      <div className="text-[11px] text-amber-700 dark:text-amber-400">
                        {metrics.missingCostCount} stocked SKU
                        {metrics.missingCostCount === 1 ? '' : 's'} missing cost
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : canSeeVendorPayables ? (
              <div className={cardClass}>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {copy.vendorPayables}
                </div>
                <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-red-700 dark:text-red-400">
                  {fmtMoney(metrics.payables)}
                </div>
                {canSeeLedgers && (
                  <button
                    type="button"
                    onClick={() => onNavigate('ledger')}
                    className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-slate-700 dark:text-slate-300 hover:underline"
                  >
                    Manage Vendor Accounts <ArrowRight className="w-3 h-3" />
                  </button>
                )}
              </div>
            ) : (
              <div className={cardClass}>
                <div className="text-xs text-slate-500 dark:text-slate-400">Active SKUs in Shop</div>
                <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {products.length}
                </div>
                {canSeeInventory && (
                  <button
                    type="button"
                    onClick={() => onNavigate('inventory')}
                    className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-slate-700 dark:text-slate-300 hover:underline"
                  >
                    Check Stock Availability <ArrowRight className="w-3 h-3" />
                  </button>
                )}
              </div>
            ))}

          {visibleCards.lowStockAndSync && (
            <div className={cardClass}>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {copy.lowStockAndSync}
              </div>
              <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {settings.inventory.enableLowStockAlerts
                  ? `${metrics.lowStock.length} Alerts`
                  : `${products.length} SKUs`}
              </div>
              <div className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                {pendingSyncCount > 0 ? (
                  <span className="text-amber-700 dark:text-amber-400 font-medium">
                    {pendingSyncCount} offline writes queued
                  </span>
                ) : (
                  'Cloud & IndexedDB synchronized'
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Configurable Sales & Owner-Only Profit Charts */}
      {appearance.showCharts && (visibleCards.salesChart || (isOwner && visibleCards.profitChart)) && (
        <div
          className={`grid grid-cols-1 ${
            visibleCards.salesChart && isOwner && visibleCards.profitChart
              ? 'lg:grid-cols-2'
              : ''
          } gap-5`}
        >
          {visibleCards.salesChart && (
            <section className={cardClass}>
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                <div className="flex items-center gap-2">
                  <BarChart3 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    {copy.salesTrend}
                  </h3>
                </div>
                <div className="flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg text-[11px]">
                  {(['daily', 'weekly', 'monthly'] as const).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setSalesPeriodOverride(p)}
                      className={`px-2 py-1 rounded-md font-medium capitalize transition-colors ${
                        salesPeriodOverride === p
                          ? accent.activeNav
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>

              {chartData.salesSeries.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  No sales activity recorded yet.
                </div>
              ) : (
                <div className="mt-4 space-y-2.5">
                  {chartData.salesSeries.map((pt) => {
                    const pct = Math.max(4, Math.round((Math.abs(pt.sales) / maxSalesPoint) * 100));
                    return (
                      <div key={pt.key} className="space-y-1 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-slate-600 dark:text-slate-300">
                            {pt.label}
                          </span>
                          <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                            {fmtMoney(pt.sales)}
                          </span>
                        </div>
                        <div className="h-2.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all"
                            style={{
                              width: `${pct}%`,
                              backgroundColor: pt.sales >= 0 ? accent.barHex : '#dc2626',
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {isOwner && visibleCards.profitChart && (
            <section className={cardClass}>
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                <div className="flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    {copy.profitTrend}
                  </h3>
                </div>
                <div className="flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg text-[11px]">
                  {(['daily', 'weekly', 'monthly'] as const).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setProfitPeriodOverride(p)}
                      className={`px-2 py-1 rounded-md font-medium capitalize transition-colors ${
                        profitPeriodOverride === p
                          ? 'bg-emerald-600 text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>

              {chartData.profitSeries.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  No profit &amp; loss periods recorded yet.
                </div>
              ) : (
                <div className="mt-4 space-y-2.5">
                  {chartData.profitSeries.map((pt) => {
                    const pct = Math.max(4, Math.round((Math.abs(pt.profit) / maxProfitPoint) * 100));
                    return (
                      <div key={pt.key} className="space-y-1 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-slate-600 dark:text-slate-300">
                            {pt.label}
                          </span>
                          <span
                            className={`font-mono tabular-nums font-semibold ${
                              pt.profit >= 0
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-red-700 dark:text-red-400'
                            }`}
                          >
                            {fmtMoney(pt.profit)}
                          </span>
                        </div>
                        <div className="h-2.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all"
                            style={{
                              width: `${pct}%`,
                              backgroundColor: pt.profit >= 0 ? '#059669' : '#dc2626',
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* Main Split: Recent Counter Invoices + Low Stock Reorder Watch */}
      {(visibleCards.recentInvoices || visibleCards.reorderWatchlist) && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {visibleCards.recentInvoices && (
            <div
              className={`${
                visibleCards.reorderWatchlist ? 'lg:col-span-7' : 'lg:col-span-12'
              } bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden`}
            >
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Receipt className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    {copy.recentInvoices}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('pos')}
                  className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline"
                >
                  Open POS
                </button>
              </div>

              {invoices.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                  No invoices created yet. Open POS Billing to record a sale or purchase.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {invoices.slice(0, 8).map((inv) => (
                    <button
                      key={inv.invoiceId}
                      type="button"
                      onClick={() => onOpenReceipt(inv)}
                      className="w-full text-left px-5 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 flex items-center justify-between gap-3 transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-900 dark:text-white truncate">
                          {inv.partyName}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                          {inv.invoiceNo} · {fmtDate(inv.date)} · {inv.type}
                          {inv.hasPendingWrites && (
                            <span className="ml-2 inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-sans">
                              <Clock className="w-3 h-3" /> Pending
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-sm font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                          {fmtMoney(inv.netTotal)}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {inv.paymentMethod}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {visibleCards.reorderWatchlist && (
            <div
              className={`${
                visibleCards.recentInvoices ? 'lg:col-span-5' : 'lg:col-span-12'
              } bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden`}
            >
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Package className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    {copy.reorderWatchlist}
                  </h3>
                </div>
                {canSeeInventory && (
                  <button
                    type="button"
                    onClick={() => onNavigate('inventory')}
                    className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline"
                  >
                    Inventory
                  </button>
                )}
              </div>

              {!settings.inventory.enableLowStockAlerts ? (
                <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                  Low stock alerts are turned off in Inventory Settings.
                </div>
              ) : metrics.lowStock.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                  All SKUs are above reorder thresholds.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {metrics.lowStock.map((p) => (
                    <div key={p.productId} className="px-5 py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-900 dark:text-white truncate">
                          {p.name}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                          {p.sku}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="inline-flex items-center gap-1 text-xs font-mono tabular-nums font-semibold text-red-700 dark:text-red-400">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          {p.stockQty} {p.unit}
                        </div>
                        <div className="text-[11px] text-slate-400">Min {p.reorderLevel}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
