import React, { useEffect, useMemo, useState } from 'react';
import {
  Printer,
  FileDown,
  Share2,
  Search,
  Plus,
  Trash2,
  Receipt,
  Package,
  Truck,
  Users,
  ShoppingBag,
  Factory,
  TrendingUp,
  Wallet,
  Scale,
  Award,
} from 'lucide-react';
import { computeProfitAndLoss } from '../services/accountingEngine';
import { formatPKR, saveProduct, todayISO } from '../services/accountingService';
import {
  BRAND_NAME,
  BRAND_TAGLINE,
  buildBalanceSheetReport,
  buildCashBookReport,
  buildManufacturingReport,
  buildPartyLedgerReport,
  buildPurchaseReport,
  type InventoryStockReport,
} from '../services/reportEngine';
import {
  buildBestSellingItemsReport,
  buildInventoryByItemReport,
  buildItemProfitabilityReport,
  type BestSellingSortBy,
  type ProfitabilitySortBy,
} from '../services/inventoryAnalyticsEngine';
import {
  createBalanceSheetPdf,
  createCashBookPdf,
  createInventoryReportPdf,
  createInvoicePdf,
  createManufacturingReportPdf,
  createPartyLedgerPdf,
  createProfitLossPdf,
  createPurchaseReportPdf,
  downloadPdfDocument,
  sharePdfDocument,
} from '../services/pdfService';
import { VoiceInput, VoiceSelect } from './VoiceInput';
import { matchPartyByVoice, matchProductByVoice } from '../services/voiceCommandEngine';
import { BestSellingItemsPanel } from './BestSellingItemsPanel';
import { ItemProfitabilityPanel } from './ItemProfitabilityPanel';
import {
  deleteProductionBatch,
  listProductionBatches,
  saveProductionBatch,
  type ProductionBatch,
} from '../services/productionStore';
import {
  isOwnerRole,
  type Expense,
  type Invoice,
  type LedgerEntry,
  type Party,
  type Product,
  type ProductCost,
  type StockAdjustment,
  type UserRole,
} from '../types';

export type ReportSection =
  | 'invoices'
  | 'inventory'
  | 'best_selling'
  | 'item_profitability'
  | 'vendor_ledger'
  | 'customer_ledger'
  | 'purchases'
  | 'manufacturing'
  | 'pnl'
  | 'cash_book'
  | 'balance_sheet';

interface ReportsViewProps {
  userId: string;
  role: UserRole;
  parties: Party[];
  products: Product[];
  productCosts: Record<string, ProductCost>;
  invoices: Invoice[];
  ledgerEntries: LedgerEntry[];
  expenses: Expense[];
  stockAdjustments?: StockAdjustment[];
  onOpenReceipt: (invoice: Invoice) => void;
}

export const ReportsView: React.FC<ReportsViewProps> = ({
  userId,
  role,
  parties,
  products,
  productCosts,
  invoices,
  ledgerEntries,
  expenses,
  stockAdjustments = [],
  onOpenReceipt,
}) => {
  const isOwner = isOwnerRole(role);

  const [section, setSection] = useState<ReportSection>('invoices');
  const [search, setSearch] = useState('');
  const initialFrom = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
  }, []);
  const [draftFromDate, setDraftFromDate] = useState(initialFrom);
  const [draftToDate, setDraftToDate] = useState(todayISO);
  const [fromDate, setFromDate] = useState(initialFrom);
  const [toDate, setToDate] = useState(todayISO);
  const [customerId, setCustomerId] = useState('');
  const [vendorId, setVendorId] = useState('');
  const [productId, setProductId] = useState('');

  // Section-specific toggles
  const [invoiceTypeFilter, setInvoiceTypeFilter] = useState<'SALE' | 'ALL' | 'RETURN' | 'PURCHASE'>('SALE');
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [inHouseOnly, setInHouseOnly] = useState(false);
  const [cashMethodFilter, setCashMethodFilter] = useState<'ALL' | 'Cash' | 'Bank/JazzCash'>('ALL');
  const [bestSellingSort, setBestSellingSort] = useState<BestSellingSortBy>('qty_desc');
  const [profitabilitySort, setProfitabilitySort] = useState<ProfitabilitySortBy>('profit_desc');
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  // Workshop Production Batches (IndexedDB)
  const [batches, setBatches] = useState<ProductionBatch[]>([]);
  const [showBatchForm, setShowBatchForm] = useState(false);
  const [batchDate, setBatchDate] = useState(todayISO);
  const [batchProductId, setBatchProductId] = useState('');
  const [batchQty, setBatchQty] = useState('');
  const [batchOperator, setBatchOperator] = useState('');
  const [batchNotes, setBatchNotes] = useState('');
  const [batchUpdateCloudStock, setBatchUpdateCloudStock] = useState(true);
  const [isSavingBatch, setIsSavingBatch] = useState(false);

  useEffect(() => {
    void listProductionBatches().then(setBatches).catch(() => setBatches([]));
  }, []);

  // Ensure Representative cannot stay on owner-only report sections
  useEffect(() => {
    if (
      !isOwner &&
      (section === 'pnl' ||
        section === 'cash_book' ||
        section === 'balance_sheet' ||
        section === 'item_profitability')
    ) {
      setSection('invoices');
    }
  }, [isOwner, section]);

  const customers = useMemo(
    () => parties.filter((p) => p.type === 'customer' || p.type === 'both'),
    [parties]
  );
  const vendors = useMemo(
    () => parties.filter((p) => p.type === 'vendor' || p.type === 'both'),
    [parties]
  );
  const categories = useMemo(
    () => ['ALL', ...Array.from(new Set(products.map((p) => p.category)))],
    [products]
  );
  const productsMap = useMemo(
    () => new Map(products.map((p) => [p.productId, p])),
    [products]
  );
  const partiesMap = useMemo(
    () => new Map(parties.map((p) => [p.partyId, p])),
    [parties]
  );

  // Filtered Sales/Invoices list for Section 1
  const filteredInvoices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return invoices.filter((inv) => {
      if (invoiceTypeFilter !== 'ALL' && inv.type !== invoiceTypeFilter) return false;
      if (inv.date < fromDate || inv.date > toDate) return false;
      if (customerId && inv.partyId !== customerId) return false;
      if (vendorId && inv.partyId !== vendorId) return false;
      if (productId && !inv.items.some((it) => it.productId === productId)) return false;
      if (q) {
        const m =
          inv.invoiceNo.toLowerCase().includes(q) ||
          inv.partyName.toLowerCase().includes(q) ||
          inv.notes.toLowerCase().includes(q) ||
          inv.items.some(
            (it) => it.name.toLowerCase().includes(q) || it.sku.toLowerCase().includes(q)
          );
        if (!m) return false;
      }
      return true;
    });
  }, [invoices, invoiceTypeFilter, fromDate, toDate, customerId, vendorId, productId, search]);

  const inventoryByItemReport = useMemo(
    () =>
      buildInventoryByItemReport({
        products,
        productCosts,
        parties,
        invoices,
        stockAdjustments,
        isOwner,
        fromDate,
        toDate,
        search,
        categoryFilter,
        vendorId,
        productId,
        lowStockOnly,
      }),
    [
      products,
      productCosts,
      parties,
      invoices,
      stockAdjustments,
      isOwner,
      fromDate,
      toDate,
      search,
      categoryFilter,
      vendorId,
      productId,
      lowStockOnly,
    ]
  );

  const inventoryReport: InventoryStockReport = useMemo(
    () => ({
      rows: inventoryByItemReport.rows.map((r) => ({
        productId: r.productId,
        sku: r.sku,
        name: r.name,
        category: r.category,
        size: r.size,
        color: r.color,
        unit: r.unit,
        vendorId: r.primaryVendorId,
        vendorName: r.vendorName,
        stockQty: r.stockAsOfToDate,
        reorderLevel: r.reorderLevel,
        isLowStock: r.isLowStock,
        unitCost: r.unitCost,
        isCostMissing: r.isCostMissing,
        salePrice: r.salePrice,
        costValue: r.costValueAsOfToDate,
        retailValue: r.retailValueAsOfToDate,
        stockValue: r.stockValueAsOfToDate,
      })),
      totalSkus: inventoryByItemReport.totalSkus,
      totalUnits: inventoryByItemReport.totalQuantityAvailable,
      lowStockCount: inventoryByItemReport.lowStockCount,
      missingCostCount: inventoryByItemReport.missingCostCount,
      missingCostSkus: inventoryByItemReport.missingCostSkus,
      totalCostValue: inventoryByItemReport.totalCostValue,
      totalRetailValue: inventoryByItemReport.totalRetailValue,
      totalStockValue: inventoryByItemReport.totalInventoryValue,
    }),
    [inventoryByItemReport]
  );

  const bestSellingReport = useMemo(
    () =>
      buildBestSellingItemsReport({
        products,
        invoices,
        fromDate,
        toDate,
        search,
        sortBy: bestSellingSort,
      }),
    [products, invoices, fromDate, toDate, search, bestSellingSort]
  );

  const itemProfitabilityReport = useMemo(
    () =>
      buildItemProfitabilityReport({
        products,
        productCosts,
        invoices,
        fromDate,
        toDate,
        search,
        sortBy: profitabilitySort,
      }),
    [products, productCosts, invoices, fromDate, toDate, search, profitabilitySort]
  );

  const vendorLedgerReport = useMemo(
    () =>
      buildPartyLedgerReport({
        parties,
        ledgerEntries,
        invoices,
        partyKind: 'vendor',
        selectedPartyId: vendorId || 'ALL',
        fromDate,
        toDate,
        productId,
        search,
      }),
    [parties, ledgerEntries, invoices, vendorId, fromDate, toDate, productId, search]
  );

  const customerLedgerReport = useMemo(
    () =>
      buildPartyLedgerReport({
        parties,
        ledgerEntries,
        invoices,
        partyKind: 'customer',
        selectedPartyId: customerId || 'ALL',
        fromDate,
        toDate,
        productId,
        search,
      }),
    [parties, ledgerEntries, invoices, customerId, fromDate, toDate, productId, search]
  );

  const purchaseReport = useMemo(
    () =>
      buildPurchaseReport({
        invoices,
        fromDate,
        toDate,
        vendorId,
        productId,
        search,
      }),
    [invoices, fromDate, toDate, vendorId, productId, search]
  );

  const manufacturingReport = useMemo(
    () =>
      buildManufacturingReport({
        products,
        productCosts,
        invoices,
        expenses,
        parties,
        batches,
        isOwner,
        fromDate,
        toDate,
        productId,
        vendorId,
        search,
        inHouseOnly,
      }),
    [
      products,
      productCosts,
      invoices,
      expenses,
      parties,
      batches,
      isOwner,
      fromDate,
      toDate,
      productId,
      vendorId,
      search,
      inHouseOnly,
    ]
  );

  const pnlReport = useMemo(
    () => computeProfitAndLoss(invoices, expenses, productCosts, fromDate, toDate),
    [invoices, expenses, productCosts, fromDate, toDate]
  );

  const cashBookReport = useMemo(
    () =>
      buildCashBookReport({
        invoices,
        ledgerEntries,
        expenses,
        fromDate,
        toDate,
        partyId: customerId || vendorId || '',
        productId,
        paymentMethodFilter: cashMethodFilter,
        search,
      }),
    [
      invoices,
      ledgerEntries,
      expenses,
      fromDate,
      toDate,
      customerId,
      vendorId,
      productId,
      cashMethodFilter,
      search,
    ]
  );

  const balanceSheetReport = useMemo(
    () =>
      buildBalanceSheetReport({
        parties,
        products,
        productCosts,
        invoices,
        ledgerEntries,
        expenses,
        asOfDate: toDate,
      }),
    [parties, products, productCosts, invoices, ledgerEntries, expenses, toDate]
  );

  const filterSubtitle = useMemo(() => {
    const parts = [`Period: ${fromDate} to ${toDate}`];
    if (customerId) parts.push(`Customer: ${partiesMap.get(customerId)?.name || customerId}`);
    if (vendorId) parts.push(`Vendor: ${partiesMap.get(vendorId)?.name || vendorId}`);
    if (productId) parts.push(`Product: ${productsMap.get(productId)?.name || productId}`);
    if (search.trim()) parts.push(`Search: "${search.trim()}"`);
    return parts.join(' · ');
  }, [fromDate, toDate, customerId, vendorId, productId, search, partiesMap, productsMap]);

  const buildCurrentReportPdf = () => {
    switch (section) {
      case 'invoices': {
        if (filteredInvoices.length === 1) {
          const inv = filteredInvoices[0];
          return {
            doc: createInvoicePdf(inv, 'a4', partiesMap.get(inv.partyId), productsMap),
            filename: `${inv.invoiceNo}-A4.pdf`,
            title: `${BRAND_NAME} — ${inv.invoiceNo}`,
          };
        }
        // Multi-invoice register fallback uses Purchase/Sales summary PDF via Purchase format or first invoice
        const firstInv = filteredInvoices[0];
        if (!firstInv) return null;
        return {
          doc: createInvoicePdf(firstInv, 'a4', partiesMap.get(firstInv.partyId), productsMap),
          filename: `${firstInv.invoiceNo}-A4.pdf`,
          title: `${BRAND_NAME} — ${firstInv.invoiceNo}`,
        };
      }
      case 'inventory':
        return {
          doc: createInventoryReportPdf(inventoryReport, isOwner, filterSubtitle),
          filename: `yahya-inventory-stock-${toDate}.pdf`,
          title: `${BRAND_NAME} — Inventory Stock Report`,
        };
      case 'best_selling':
        return null;
      case 'item_profitability':
        return null;
      case 'vendor_ledger':
        return {
          doc: createPartyLedgerPdf(vendorLedgerReport, filterSubtitle),
          filename: `yahya-vendor-ledger-${todayISO()}.pdf`,
          title: `${BRAND_NAME} — Vendor Ledger Statement`,
        };
      case 'customer_ledger':
        return {
          doc: createPartyLedgerPdf(customerLedgerReport, filterSubtitle),
          filename: `yahya-customer-ledger-${todayISO()}.pdf`,
          title: `${BRAND_NAME} — Customer Ledger Statement`,
        };
      case 'purchases':
        return {
          doc: createPurchaseReportPdf(purchaseReport, filterSubtitle),
          filename: `yahya-purchase-report-${todayISO()}.pdf`,
          title: `${BRAND_NAME} — Purchase Report`,
        };
      case 'manufacturing':
        return {
          doc: createManufacturingReportPdf(manufacturingReport, isOwner, filterSubtitle),
          filename: `yahya-manufacturing-report-${todayISO()}.pdf`,
          title: `${BRAND_NAME} — Manufacturing & Production Report`,
        };
      case 'pnl':
        return {
          doc: createProfitLossPdf(pnlReport, fromDate, toDate),
          filename: `yahya-profit-loss-${fromDate}-to-${toDate}.pdf`,
          title: `${BRAND_NAME} — Profit & Loss Statement`,
        };
      case 'cash_book':
        return {
          doc: createCashBookPdf(cashBookReport, filterSubtitle),
          filename: `yahya-cash-book-${fromDate}-to-${toDate}.pdf`,
          title: `${BRAND_NAME} — Cash & Bank Book`,
        };
      case 'balance_sheet':
        return {
          doc: createBalanceSheetPdf(balanceSheetReport),
          filename: `yahya-balance-sheet-${toDate}.pdf`,
          title: `${BRAND_NAME} — Balance Sheet As of ${toDate}`,
        };
    }
  };

  const handleDownloadPdf = () => {
    const built = buildCurrentReportPdf();
    if (!built) {
      setActionNotice('No matching records available to export as PDF.');
      return;
    }
    downloadPdfDocument(built.doc, built.filename);
    setActionNotice(`Downloaded ${built.filename}`);
  };

  const handleSharePdf = async () => {
    const built = buildCurrentReportPdf();
    if (!built) {
      setActionNotice('No matching records available to share.');
      return;
    }
    const res = await sharePdfDocument(built.doc, built.filename, built.title, filterSubtitle);
    setActionNotice(res.message);
  };

  const handleInvoiceQuickPdf = async (
    inv: Invoice,
    fmt: 'a4' | 'thermal',
    mode: 'download' | 'share'
  ) => {
    const doc = createInvoicePdf(inv, fmt, partiesMap.get(inv.partyId), productsMap);
    const filename = `${inv.invoiceNo}-${fmt === 'thermal' ? '80mm' : 'A4'}.pdf`;
    if (mode === 'download') {
      downloadPdfDocument(doc, filename);
      setActionNotice(`Downloaded ${filename}`);
    } else {
      const res = await sharePdfDocument(
        doc,
        filename,
        `${BRAND_NAME} — ${inv.invoiceNo}`,
        `${inv.type} Invoice ${inv.invoiceNo} · ${inv.partyName} · ${formatPKR(inv.netTotal)}`
      );
      setActionNotice(res.message);
    }
  };

  const handleSaveBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    const prod = productsMap.get(batchProductId);
    const qty = Number(batchQty);
    if (!prod || !qty || qty <= 0) return;

    setIsSavingBatch(true);
    try {
      const batch: ProductionBatch = {
        batchId: `bat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        date: batchDate,
        productId: prod.productId,
        sku: prod.sku,
        productName: prod.name,
        qtyProduced: qty,
        unit: prod.unit,
        operatorOrShift: batchOperator.trim() || 'Workshop',
        rawMaterialNotes: batchNotes.trim(),
        createdAtMs: Date.now(),
      };
      await saveProductionBatch(batch);

      if (batchUpdateCloudStock) {
        await saveProduct(
          userId,
          {
            sku: prod.sku,
            name: prod.name,
            urduAlias: prod.urduAlias,
            category: prod.category,
            unit: prod.unit,
            primaryVendorId: prod.primaryVendorId,
            salePrice: prod.salePrice,
            purchasePrice: productCosts[prod.productId]?.purchasePrice,
            stockQty: prod.stockQty + qty,
            reorderLevel: prod.reorderLevel,
          },
          prod,
          isOwner,
          productCosts[prod.productId],
          { allowDirectStockUpdate: true }
        );
      }

      setBatches(await listProductionBatches());
      setBatchQty('');
      setBatchOperator('');
      setBatchNotes('');
      setShowBatchForm(false);
      setActionNotice(
        batchUpdateCloudStock
          ? `Recorded production batch (+${qty} ${prod.unit} added to cloud stock).`
          : `Recorded local production batch (+${qty} ${prod.unit}).`
      );
    } finally {
      setIsSavingBatch(false);
    }
  };

  const handleDeleteBatch = async (batchId: string) => {
    await deleteProductionBatch(batchId);
    setBatches(await listProductionBatches());
  };

  const sectionTabs: Array<{
    key: ReportSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    ownerOnly?: boolean;
  }> = [
    { key: 'invoices', label: 'Sales Invoices', icon: Receipt },
    { key: 'inventory', label: 'Inventory Stock', icon: Package },
    { key: 'best_selling', label: 'Best Selling Items', icon: Award },
    { key: 'item_profitability', label: 'Item Profitability', icon: TrendingUp, ownerOnly: true },
    { key: 'vendor_ledger', label: 'Vendor Ledgers', icon: Truck },
    { key: 'customer_ledger', label: 'Customer Ledgers', icon: Users },
    { key: 'purchases', label: 'Purchase Reports', icon: ShoppingBag },
    { key: 'manufacturing', label: 'Manufacturing', icon: Factory },
    { key: 'pnl', label: 'Profit & Loss', icon: TrendingUp, ownerOnly: true },
    { key: 'cash_book', label: 'Cash Book', icon: Wallet, ownerOnly: true },
    { key: 'balance_sheet', label: 'Balance Sheet', icon: Scale, ownerOnly: true },
  ];

  const visibleTabs = sectionTabs.filter((t) => !t.ownerOnly || isOwner);

  return (
    <div className="space-y-5">
      {/* Report Navigation + Print/Export Bar */}
      <div className="no-print bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Reports, Statements &amp; PDF Center
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Print, download PDF, or share reports branded for {BRAND_NAME}.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadPdf}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
            >
              <FileDown className="w-3.5 h-3.5" />
              Download PDF
            </button>
            <button
              type="button"
              onClick={() => void handleSharePdf()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100 whitespace-nowrap"
            >
              <Share2 className="w-3.5 h-3.5" />
              Share PDF
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Report
            </button>
          </div>
        </div>

        {/* Section Selector */}
        <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-lg">
          {visibleTabs.map((t) => {
            const Icon = t.icon;
            const active = section === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setSection(t.key)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Universal Search & Multi-Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 pt-1">
          <div className="lg:col-span-2 relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 z-10 pointer-events-none" />
            <VoiceInput
              fieldId="reports-search"
              fieldLabel="Report Search"
              voiceMode="text"
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onVoiceValue={(val) => setSearch(val)}
              placeholder="Search SKU, item, invoice #, party, notes..."
              className="w-full pl-8 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500 focus:bg-white"
            />
          </div>

          <div>
            <input
              type="date"
              value={draftFromDate}
              onChange={(e) => setDraftFromDate(e.target.value)}
              aria-label="From Date"
              className="w-full px-2.5 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg"
            />
          </div>

          <div>
            <input
              type="date"
              value={draftToDate}
              onChange={(e) => setDraftToDate(e.target.value)}
              aria-label="To Date"
              className="w-full px-2.5 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg"
            />
          </div>

          <div>
            <VoiceSelect
              fieldId="reports-customer-filter"
              fieldLabel="Customer Filter"
              value={customerId}
              onChange={(e) => setCustomerId(e.target.value)}
              onVoiceMatch={(spoken) => {
                const matched = matchPartyByVoice(spoken, customers);
                if (matched) setCustomerId(matched.partyId);
              }}
              aria-label="Filter by Customer"
              className="w-full px-2.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
            >
              <option value="">All Customers</option>
              {customers.map((c) => (
                <option key={c.partyId} value={c.partyId}>
                  {c.name}
                </option>
              ))}
            </VoiceSelect>
          </div>

          <div>
            <VoiceSelect
              fieldId="reports-vendor-filter"
              fieldLabel="Vendor Filter"
              value={vendorId}
              onChange={(e) => setVendorId(e.target.value)}
              onVoiceMatch={(spoken) => {
                const matched = matchPartyByVoice(spoken, vendors);
                if (matched) setVendorId(matched.partyId);
              }}
              aria-label="Filter by Vendor"
              className="w-full px-2.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
            >
              <option value="">All Vendors</option>
              {vendors.map((v) => (
                <option key={v.partyId} value={v.partyId}>
                  {v.name}
                </option>
              ))}
            </VoiceSelect>
          </div>
        </div>

        {/* Secondary Product + Quick Date Presets + Contextual Toggles */}
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs pt-1 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-2">
            <VoiceSelect
              fieldId="reports-product-filter"
              fieldLabel="Product Filter"
              value={productId}
              onChange={(e) => setProductId(e.target.value)}
              onVoiceMatch={(spoken) => {
                const matched = matchProductByVoice(spoken, products);
                if (matched) setProductId(matched.productId);
              }}
              aria-label="Filter by Product"
              className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg max-w-[240px]"
            >
              <option value="">All Products</option>
              {products.map((p) => (
                <option key={p.productId} value={p.productId}>
                  {p.sku} · {p.name}
                </option>
              ))}
            </VoiceSelect>

            {section === 'invoices' && (
              <select
                value={invoiceTypeFilter}
                onChange={(e) =>
                  setInvoiceTypeFilter(e.target.value as 'SALE' | 'ALL' | 'RETURN' | 'PURCHASE')
                }
                className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
              >
                <option value="SALE">Sales Invoices Only</option>
                <option value="RETURN">Sales Returns Only</option>
                <option value="PURCHASE">Purchase Bills Only</option>
                <option value="ALL">All Invoice Types</option>
              </select>
            )}

            {section === 'inventory' && (
              <>
                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                >
                  {categories.map((c) => (
                    <option key={c} value={c}>
                      {c === 'ALL' ? 'All Categories' : c}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setLowStockOnly((v) => !v)}
                  className={`px-2.5 py-1.5 rounded-lg border font-medium ${
                    lowStockOnly
                      ? 'bg-red-50 border-red-200 text-red-700'
                      : 'bg-white border-slate-200 text-slate-600'
                  }`}
                >
                  Low Stock Only
                </button>
              </>
            )}

            {section === 'manufacturing' && (
              <>
                <button
                  type="button"
                  onClick={() => setInHouseOnly((v) => !v)}
                  className={`px-2.5 py-1.5 rounded-lg border font-medium ${
                    inHouseOnly
                      ? 'bg-amber-50 border-amber-200 text-amber-800'
                      : 'bg-white border-slate-200 text-slate-600'
                  }`}
                >
                  In-House Mfg Only
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBatchProductId(products[0]?.productId || '');
                    setShowBatchForm((v) => !v);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 text-white font-medium hover:bg-slate-800"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Log Production Batch
                </button>
              </>
            )}

            {section === 'cash_book' && (
              <select
                value={cashMethodFilter}
                onChange={(e) =>
                  setCashMethodFilter(e.target.value as 'ALL' | 'Cash' | 'Bank/JazzCash')
                }
                className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
              >
                <option value="ALL">Cash + Bank/JazzCash</option>
                <option value="Cash">Cash Only</option>
                <option value="Bank/JazzCash">Bank / JazzCash Only</option>
              </select>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setFromDate(draftFromDate || '2020-01-01');
                setToDate(draftToDate || todayISO());
              }}
              className={`px-3 py-1 font-semibold rounded transition-colors ${
                draftFromDate !== fromDate || draftToDate !== toDate
                  ? 'bg-amber-600 text-white hover:bg-amber-700'
                  : 'bg-slate-900 text-white hover:bg-slate-800'
              }`}
            >
              Apply Filter
            </button>
            <button
              type="button"
              onClick={() => {
                const t = todayISO();
                setDraftFromDate(t);
                setDraftToDate(t);
                setFromDate(t);
                setToDate(t);
              }}
              className="px-2.5 py-1 text-slate-600 bg-slate-100 rounded hover:bg-slate-200"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => {
                const d = new Date();
                const firstDay = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
                const today = todayISO();
                setDraftFromDate(firstDay);
                setDraftToDate(today);
                setFromDate(firstDay);
                setToDate(today);
              }}
              className="px-2.5 py-1 text-slate-600 bg-slate-100 rounded hover:bg-slate-200"
            >
              This Month
            </button>
            <button
              type="button"
              onClick={() => {
                const today = todayISO();
                setDraftFromDate('2020-01-01');
                setDraftToDate(today);
                setFromDate('2020-01-01');
                setToDate(today);
              }}
              className="px-2.5 py-1 text-slate-600 bg-slate-100 rounded hover:bg-slate-200"
            >
              All Time
            </button>
            <button
              type="button"
              onClick={() => {
                const today = todayISO();
                setDraftFromDate('2020-01-01');
                setDraftToDate(today);
                setFromDate('2020-01-01');
                setToDate(today);
                setSearch('');
                setCustomerId('');
                setVendorId('');
                setProductId('');
                setLowStockOnly(false);
                setInHouseOnly(false);
                setCategoryFilter('ALL');
              }}
              className="px-2.5 py-1 text-amber-800 bg-amber-50 rounded hover:bg-amber-100"
            >
              Clear Filter
            </button>
          </div>
        </div>

        {actionNotice && (
          <div className="px-3.5 py-2 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs rounded-lg flex items-center justify-between gap-2">
            <span>{actionNotice}</span>
            <button
              type="button"
              onClick={() => setActionNotice(null)}
              className="font-medium hover:underline"
            >
              Dismiss
            </button>
          </div>
        )}
      </div>

      {/* Optional Production Batch Form (No-Print) */}
      {section === 'manufacturing' && showBatchForm && (
        <form
          onSubmit={(e) => void handleSaveBatch(e)}
          className="no-print bg-white border border-slate-200 rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">
              Record Workshop / Manufacturing Production Batch
            </h3>
            <button
              type="button"
              onClick={() => setShowBatchForm(false)}
              className="text-xs text-slate-500 hover:text-slate-900"
            >
              Close
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Batch Date</label>
              <input
                type="date"
                required
                value={batchDate}
                onChange={(e) => setBatchDate(e.target.value)}
                className="w-full px-3 py-2 font-mono bg-slate-50 border border-slate-200 rounded-lg"
              />
            </div>
            <div className="lg:col-span-2">
              <label className="block font-medium text-slate-700 mb-1">Manufactured SKU</label>
              <VoiceSelect
                fieldId="batch-sku"
                fieldLabel="Manufactured SKU"
                required
                value={batchProductId}
                onChange={(e) => setBatchProductId(e.target.value)}
                onVoiceMatch={(spoken) => {
                  const matched = matchProductByVoice(spoken, products);
                  if (matched) setBatchProductId(matched.productId);
                }}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg"
              >
                <option value="">Select item...</option>
                {products.map((p) => (
                  <option key={p.productId} value={p.productId}>
                    {p.sku} · {p.name} ({p.unit})
                  </option>
                ))}
              </VoiceSelect>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Qty Produced</label>
              <VoiceInput
                fieldId="batch-qty"
                fieldLabel="Qty Produced"
                voiceMode="number"
                type="number"
                required
                min="1"
                step="any"
                value={batchQty}
                onChange={(e) => setBatchQty(e.target.value)}
                onVoiceValue={(val) => {
                  if (val) setBatchQty(val);
                }}
                className="w-full px-3 py-2 text-right font-mono bg-slate-50 border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Shift / Supervisor</label>
              <VoiceInput
                fieldId="batch-operator"
                fieldLabel="Shift / Supervisor"
                voiceMode="text"
                type="text"
                maxLength={60}
                value={batchOperator}
                onChange={(e) => setBatchOperator(e.target.value)}
                onVoiceValue={(val) => setBatchOperator(val)}
                placeholder="Polishing Unit / Morning"
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg"
              />
            </div>
            <div className="lg:col-span-3">
              <label className="block font-medium text-slate-700 mb-1">Raw Material &amp; Finish Notes</label>
              <VoiceInput
                fieldId="batch-notes"
                fieldLabel="Batch Notes"
                voiceMode="text"
                type="text"
                maxLength={200}
                value={batchNotes}
                onChange={(e) => setBatchNotes(e.target.value)}
                onVoiceValue={(val) => setBatchNotes(val)}
                placeholder="Brass casting lot #4, antique lacquer finish..."
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg"
              />
            </div>
            <div className="lg:col-span-2 flex items-end justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={batchUpdateCloudStock}
                  onChange={(e) => setBatchUpdateCloudStock(e.target.checked)}
                />
                Add produced qty to cloud stock
              </label>
              <button
                type="submit"
                disabled={isSavingBatch}
                className="px-4 py-2 font-semibold text-white bg-amber-600 rounded-lg hover:bg-amber-700 disabled:opacity-40 whitespace-nowrap"
              >
                {isSavingBatch ? 'Saving...' : 'Save Batch'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Printable Branded Report Sheet */}
      <div className="print-card bg-white border border-slate-200 rounded-xl p-5 sm:p-8">
        {/* Branded Document Header */}
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 mb-5 border-b-2 border-slate-900">
          <div>
            <h1 className="text-lg font-bold text-slate-900 uppercase tracking-tight">
              {BRAND_NAME}
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">{BRAND_TAGLINE}</p>
          </div>
          <div className="text-right">
            <div className="text-xs font-bold uppercase tracking-wider text-amber-700">
              {visibleTabs.find((t) => t.key === section)?.label}
            </div>
            <div className="text-xs text-slate-600 font-mono tabular-nums mt-0.5">
              Generated: {todayISO()}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">{filterSubtitle}</div>
          </div>
        </div>

        {/* 1. Sales Invoices Section */}
        {section === 'invoices' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-slate-500">Matching Invoices</div>
                <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
                  {filteredInvoices.length}
                </div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-slate-500">Net Billed Total</div>
                <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
                  {formatPKR(
                    filteredInvoices
                      .filter((i) => i.status === 'active')
                      .reduce((s, i) => s + i.netTotal, 0)
                  )}
                </div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-slate-500">Amount Paid</div>
                <div className="mt-1 text-base font-bold font-mono tabular-nums text-emerald-700">
                  {formatPKR(
                    filteredInvoices
                      .filter((i) => i.status === 'active')
                      .reduce((s, i) => s + i.amountPaid, 0)
                  )}
                </div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-slate-500">Balance to Khata</div>
                <div className="mt-1 text-base font-bold font-mono tabular-nums text-amber-700">
                  {formatPKR(
                    filteredInvoices
                      .filter((i) => i.status === 'active')
                      .reduce((s, i) => s + Math.max(0, i.netTotal - i.amountPaid), 0)
                  )}
                </div>
              </div>
            </div>

            {filteredInvoices.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No invoices match your selected filters.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-2.5 px-3 font-semibold">Invoice #</th>
                      <th className="py-2.5 px-3 font-semibold">Date</th>
                      <th className="py-2.5 px-3 font-semibold">Party</th>
                      <th className="py-2.5 px-3 font-semibold">Type / Method</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Net Total</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Paid</th>
                      <th className="no-print py-2.5 px-3 font-semibold text-right">
                        A4 / 80mm Print &amp; PDF
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredInvoices.map((inv) => (
                      <tr key={inv.invoiceId} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                          {inv.invoiceNo}
                          {inv.status === 'voided' && (
                            <span className="ml-1.5 text-red-600 font-sans">(Void)</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {inv.date}
                        </td>
                        <td className="py-2.5 px-3 font-medium text-slate-900">{inv.partyName}</td>
                        <td className="py-2.5 px-3 text-slate-600">
                          {inv.type} · {inv.paymentMethod}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {formatPKR(inv.netTotal)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700">
                          {formatPKR(inv.amountPaid)}
                        </td>
                        <td className="no-print py-2.5 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onOpenReceipt(inv)}
                              className="px-2 py-1 text-[11px] font-medium text-slate-700 bg-slate-100 rounded hover:bg-slate-200"
                            >
                              Preview / Print
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleInvoiceQuickPdf(inv, 'a4', 'download')}
                              className="px-2 py-1 text-[11px] font-medium text-slate-700 border border-slate-200 rounded hover:bg-slate-50"
                            >
                              A4 PDF
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleInvoiceQuickPdf(inv, 'thermal', 'download')}
                              className="px-2 py-1 text-[11px] font-medium text-slate-700 border border-slate-200 rounded hover:bg-slate-50"
                            >
                              80mm PDF
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleInvoiceQuickPdf(inv, 'a4', 'share')}
                              className="px-2 py-1 text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded hover:bg-amber-100"
                            >
                              Share
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* 2. Inventory Stock Report (As-Of-Date Stock + Period Movements) */}
        {section === 'inventory' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-slate-500">Total SKUs</div>
                <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
                  {inventoryByItemReport.totalSkus}
                </div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-slate-500">Stock Qty (As of {toDate})</div>
                <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
                  {inventoryByItemReport.totalQuantityAvailable}
                </div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-slate-500">Purchased ({fromDate}..{toDate})</div>
                <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
                  +{inventoryByItemReport.totalPurchasedInPeriod}
                </div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-slate-500">Sold ({fromDate}..{toDate})</div>
                <div className="mt-1 text-base font-bold font-mono tabular-nums text-amber-700">
                  -{inventoryByItemReport.totalSoldInPeriod}
                </div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-slate-500">Low Stock Alerts</div>
                <div className="mt-1 text-base font-bold font-mono tabular-nums text-red-700">
                  {inventoryByItemReport.lowStockCount}
                </div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-slate-500">
                  {isOwner ? 'Total Stock Value (Cost)' : 'Total Retail Stock Value'}
                </div>
                <div className="mt-1 text-base font-bold font-mono tabular-nums text-emerald-700">
                  {formatPKR(inventoryByItemReport.totalInventoryValue)}
                </div>
              </div>
            </div>

            {isOwner && inventoryByItemReport.missingCostCount > 0 && (
              <div className="px-3.5 py-2 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">
                <strong>
                  {inventoryByItemReport.missingCostCount} stocked SKU
                  {inventoryByItemReport.missingCostCount === 1 ? '' : 's'} missing purchase cost
                </strong>{' '}
                ({inventoryByItemReport.missingCostSkus.slice(0, 6).join(', ')}
                {inventoryByItemReport.missingCostSkus.length > 6
                  ? `, +${inventoryByItemReport.missingCostSkus.length - 6} more`
                  : ''}
                ) — excluded from cost valuation.
              </div>
            )}

            {inventoryByItemReport.rows.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No inventory items match your filter.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-2.5 px-3 font-semibold">Code</th>
                      <th className="py-2.5 px-3 font-semibold">Item Name &amp; Specs</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Qty ({toDate})</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Purchased</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Sold</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Returns</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Adj (+/-)</th>
                      {isOwner && <th className="py-2.5 px-3 font-semibold text-right">Unit Cost</th>}
                      <th className="py-2.5 px-3 font-semibold text-right">Sale Price</th>
                      <th className="py-2.5 px-3 font-semibold text-right">
                        {isOwner ? 'Stock Value (Cost)' : 'Retail Value'}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {inventoryByItemReport.rows.map((r) => (
                      <tr key={r.productId} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3 font-mono font-semibold text-slate-800 whitespace-nowrap">
                          {r.sku}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-medium text-slate-900">{r.name}</div>
                          <div className="text-[11px] text-slate-500">
                            {r.category} · {r.vendorName}
                            {r.size !== 'Standard' ? ` · ${r.size}` : ''}
                            {r.color !== '—' ? ` · ${r.color}` : ''}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <span className={r.isLowStock ? 'text-red-700 font-semibold' : 'text-slate-900'}>
                            {r.stockAsOfToDate} {r.unit}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                          {r.purchasedQtyInPeriod > 0 ? `+${r.purchasedQtyInPeriod}` : '0'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-700">
                          {r.soldQtyInPeriod > 0 ? `-${r.soldQtyInPeriod}` : '0'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                          {r.returnedQtyInPeriod > 0 ? `+${r.returnedQtyInPeriod}` : '0'}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono tabular-nums ${
                            r.adjustmentQtyInPeriod > 0
                              ? 'text-emerald-700 font-semibold'
                              : r.adjustmentQtyInPeriod < 0
                                ? 'text-red-700 font-semibold'
                                : 'text-slate-500'
                          }`}
                        >
                          {r.adjustmentQtyInPeriod > 0
                            ? `+${r.adjustmentQtyInPeriod}`
                            : r.adjustmentQtyInPeriod < 0
                              ? `${r.adjustmentQtyInPeriod}`
                              : '0'}
                        </td>
                        {isOwner && (
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                            {r.isCostMissing || r.unitCost === null ? (
                              <span className="font-sans text-[11px] font-semibold text-amber-700">
                                Missing Cost
                              </span>
                            ) : (
                              formatPKR(r.unitCost)
                            )}
                          </td>
                        )}
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                          {formatPKR(r.salePrice)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {isOwner && (r.isCostMissing || r.costValueAsOfToDate === null) ? (
                            <span className="font-sans text-[11px] font-semibold text-amber-700">
                              Missing Cost
                            </span>
                          ) : (
                            formatPKR(r.stockValueAsOfToDate)
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-slate-100 border-t border-slate-300 font-bold text-slate-900">
                      <td className="py-2.5 px-3" colSpan={2}>
                        Total ({inventoryByItemReport.totalSkus} SKUs)
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {inventoryByItemReport.totalQuantityAvailable}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        +{inventoryByItemReport.totalPurchasedInPeriod}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-800">
                        -{inventoryByItemReport.totalSoldInPeriod}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        +{inventoryByItemReport.totalReturnedInPeriod}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {inventoryByItemReport.totalAdjustmentsInPeriod > 0
                          ? `+${inventoryByItemReport.totalAdjustmentsInPeriod}`
                          : inventoryByItemReport.totalAdjustmentsInPeriod}
                      </td>
                      {isOwner && <td className="py-2.5 px-3"></td>}
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                        {isOwner ? `Retail: ${formatPKR(inventoryByItemReport.totalRetailValue)}` : ''}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {formatPKR(inventoryByItemReport.totalInventoryValue)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        )}

        {/* 2B. Best Selling Items Report */}
        {section === 'best_selling' && (
          <BestSellingItemsPanel
            report={bestSellingReport}
            search={search}
            onChangeSearch={setSearch}
            sortBy={bestSellingSort}
            onChangeSortBy={setBestSellingSort}
            showSearchControls={false}
          />
        )}

        {/* 2C. Item Profitability Ranking Report (Owner Only) */}
        {section === 'item_profitability' && (
          <ItemProfitabilityPanel
            report={itemProfitabilityReport}
            isOwner={isOwner}
            search={search}
            onChangeSearch={setSearch}
            sortBy={profitabilitySort}
            onChangeSortBy={setProfitabilitySort}
            showSearchControls={false}
          />
        )}

        {/* 3 & 4. Vendor or Customer Ledger Statements */}
        {(section === 'vendor_ledger' || section === 'customer_ledger') && (() => {
          const rep = section === 'vendor_ledger' ? vendorLedgerReport : customerLedgerReport;
          const isVendor = section === 'vendor_ledger';
          return (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-slate-500">Opening Balance</div>
                  <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
                    {formatPKR(rep.openingBalanceBeforePeriod)}
                  </div>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-slate-500">
                    {isVendor ? 'Period Purchases' : 'Period Sales'}
                  </div>
                  <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
                    {formatPKR(rep.totals.totalInvoiced)}
                  </div>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-slate-500">
                    {isVendor ? 'Payments Made' : 'Receipts & Returns'}
                  </div>
                  <div className="mt-1 text-base font-bold font-mono tabular-nums text-emerald-700">
                    {formatPKR(rep.totals.totalPayments + rep.totals.totalReturns)}
                  </div>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-slate-500">
                    {isVendor ? 'Outstanding Payable' : 'Outstanding Receivable'}
                  </div>
                  <div
                    className={`mt-1 text-base font-bold font-mono tabular-nums ${
                      isVendor ? 'text-red-700' : 'text-emerald-700'
                    }`}
                  >
                    {formatPKR(rep.totals.outstandingBalance)}
                  </div>
                </div>
              </div>

              {rep.mode === 'SINGLE' && rep.selectedParty ? (
                <div className="overflow-x-auto">
                  <div className="mb-2 text-xs text-slate-600">
                    Statement for <strong className="text-slate-900">{rep.selectedParty.name}</strong>
                    {rep.selectedParty.phone ? ` · ${rep.selectedParty.phone}` : ''}
                    {rep.selectedParty.city ? ` · ${rep.selectedParty.city}` : ''}
                  </div>
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <th className="py-2.5 px-3 font-semibold">Date</th>
                        <th className="py-2.5 px-3 font-semibold">Ref / Invoice</th>
                        <th className="py-2.5 px-3 font-semibold">Particulars</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Debit (Dr)</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Credit (Cr)</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Balance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      <tr className="bg-slate-50/60">
                        <td className="py-2 px-3 font-mono text-slate-500">—</td>
                        <td className="py-2 px-3 font-mono text-slate-500">OPEN</td>
                        <td className="py-2 px-3 text-slate-700 font-medium">
                          Opening Balance Carried Forward
                        </td>
                        <td className="py-2 px-3 text-right">—</td>
                        <td className="py-2 px-3 text-right">—</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold">
                          {formatPKR(rep.openingBalanceBeforePeriod)}
                        </td>
                      </tr>
                      {rep.statementLines.map((row) => (
                        <tr key={row.entryId} className="hover:bg-slate-50">
                          <td className="py-2 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                            {row.date}
                          </td>
                          <td className="py-2 px-3 font-mono text-slate-800 whitespace-nowrap">
                            {row.invoiceNo || row.entryType.replace('_', ' ')}
                          </td>
                          <td className="py-2 px-3 text-slate-700">
                            {row.notes} ({row.paymentMethod})
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-900">
                            {row.debit > 0 ? formatPKR(row.debit) : '—'}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-emerald-700">
                            {row.credit > 0 ? formatPKR(row.credit) : '—'}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                            {formatPKR(row.runningBalance)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="bg-slate-100 border-t border-slate-300 font-bold text-slate-900">
                        <td className="py-2.5 px-3" colSpan={3}>
                          Closing Statement Totals ({rep.statementLines.length} transactions)
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {formatPKR(rep.totals.totalDebit)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {formatPKR(rep.totals.totalCredit)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {formatPKR(rep.totals.closingBalance)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <div className="mb-2 text-xs text-slate-500">
                    Showing all {isVendor ? 'vendors' : 'customers'}. Select a specific{' '}
                    {isVendor ? 'vendor' : 'customer'} in the filter bar above for their line-by-line statement.
                  </div>
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <th className="py-2.5 px-3 font-semibold">Party Name</th>
                        <th className="py-2.5 px-3 font-semibold">City / Phone</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Opening</th>
                        <th className="py-2.5 px-3 font-semibold text-right">
                          {isVendor ? 'Purchases' : 'Sales'}
                        </th>
                        <th className="py-2.5 px-3 font-semibold text-right">
                          {isVendor ? 'Payments Made' : 'Receipts'}
                        </th>
                        <th className="py-2.5 px-3 font-semibold text-right">Outstanding Bal</th>
                        <th className="py-2.5 px-3 font-semibold">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {rep.summaryRows.map((r) => (
                        <tr
                          key={r.partyId}
                          onClick={() =>
                            isVendor ? setVendorId(r.partyId) : setCustomerId(r.partyId)
                          }
                          className="hover:bg-amber-50/40 cursor-pointer"
                        >
                          <td className="py-2.5 px-3 font-semibold text-slate-900">{r.name}</td>
                          <td className="py-2.5 px-3 text-slate-600">
                            {[r.city, r.phone].filter(Boolean).join(' · ') || '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                            {formatPKR(r.openingBeforePeriod)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900">
                            {formatPKR(r.periodInvoiced)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700">
                            {formatPKR(r.periodPayments)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-slate-900">
                            {formatPKR(r.outstandingAbs)}
                          </td>
                          <td className="py-2.5 px-3 text-slate-600">{r.statusLabel}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          );
        })()}

        {/* 5. Purchase Reports */}
        {section === 'purchases' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-slate-500">Purchase Bills</div>
                <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
                  {purchaseReport.billCount}
                </div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-slate-500">Units Purchased</div>
                <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
                  {purchaseReport.totalUnits}
                </div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-slate-500">Total Purchase Spend</div>
                <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
                  {formatPKR(purchaseReport.netTotal)}
                </div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-slate-500">Payable to Vendors</div>
                <div className="mt-1 text-base font-bold font-mono tabular-nums text-red-700">
                  {formatPKR(purchaseReport.balancePayable)}
                </div>
              </div>
            </div>

            {purchaseReport.rows.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No purchase bills match your selected filters.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-2.5 px-3 font-semibold">Bill #</th>
                      <th className="py-2.5 px-3 font-semibold">Date</th>
                      <th className="py-2.5 px-3 font-semibold">Vendor</th>
                      <th className="py-2.5 px-3 font-semibold">Items</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Qty</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Net Total</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Paid</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Payable</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {purchaseReport.rows.map((r) => (
                      <tr key={r.invoiceId} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                          {r.invoiceNo}
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {r.date}
                        </td>
                        <td className="py-2.5 px-3 font-medium text-slate-900">{r.vendorName}</td>
                        <td className="py-2.5 px-3 text-slate-600 max-w-xs truncate">
                          {r.itemSummary}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">{r.totalQty}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {formatPKR(r.netTotal)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700">
                          {formatPKR(r.amountPaid)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-red-700">
                          {formatPKR(r.balancePayable)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* 6. Manufacturing & Production Report */}
        {section === 'manufacturing' && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-slate-500">In-House Mfg SKUs</div>
                <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
                  {manufacturingReport.totals.inHouseSkuCount} / {manufacturingReport.totals.skuCount}
                </div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-slate-500">Batch Units Produced</div>
                <div className="mt-1 text-base font-bold font-mono tabular-nums text-emerald-700">
                  {manufacturingReport.totals.totalBatchProduced}
                </div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-slate-500">Units Dispatched / Sold</div>
                <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
                  {manufacturingReport.totals.totalSoldQty}
                </div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-slate-500">
                  {isOwner ? 'Workshop Overheads' : 'Suggested to Produce'}
                </div>
                <div className="mt-1 text-base font-bold font-mono tabular-nums text-amber-700">
                  {isOwner
                    ? formatPKR(manufacturingReport.totals.totalWorkshopExpense ?? 0)
                    : `${manufacturingReport.totals.totalSuggestedToProduce} units`}
                </div>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-3 font-semibold">SKU</th>
                    <th className="py-2.5 px-3 font-semibold">Product &amp; Size/Color</th>
                    <th className="py-2.5 px-3 font-semibold">Source</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Produced</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Purchased</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Sold</th>
                    <th className="py-2.5 px-3 font-semibold text-right">On Hand</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Need to Make</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {manufacturingReport.skuRows.map((r) => (
                    <tr key={r.productId} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3 font-mono font-semibold text-slate-800 whitespace-nowrap">
                        {r.sku}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-slate-900">{r.name}</div>
                        <div className="text-[11px] text-slate-500">
                          {[r.size, r.color].filter((x) => x && x !== '—').join(' · ')}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">{r.sourceLabel}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700">
                        {r.batchProducedQty} {r.unit}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                        {r.purchasedQty}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900">
                        {r.soldQty}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                        {r.currentStock} {r.unit}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {r.suggestedToProduce > 0 ? (
                          <span className="text-red-700 font-semibold">
                            +{r.suggestedToProduce} {r.unit}
                          </span>
                        ) : (
                          <span className="text-slate-400">Sufficient</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {manufacturingReport.batches.length > 0 && (
              <div className="pt-3 border-t border-slate-200">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-2">
                  Workshop Production Batch Log
                </h4>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <th className="py-2 px-3 font-semibold">Date</th>
                        <th className="py-2 px-3 font-semibold">Product</th>
                        <th className="py-2 px-3 font-semibold text-right">Qty Produced</th>
                        <th className="py-2 px-3 font-semibold">Shift / Unit</th>
                        <th className="py-2 px-3 font-semibold">Notes</th>
                        <th className="no-print py-2 px-3"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {manufacturingReport.batches.map((b) => (
                        <tr key={b.batchId}>
                          <td className="py-2 px-3 font-mono text-slate-600">{b.date}</td>
                          <td className="py-2 px-3 font-medium text-slate-900">
                            {b.sku} · {b.productName}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-emerald-700">
                            {b.qtyProduced} {b.unit}
                          </td>
                          <td className="py-2 px-3 text-slate-600">{b.operatorOrShift}</td>
                          <td className="py-2 px-3 text-slate-500">{b.rawMaterialNotes || '—'}</td>
                          <td className="no-print py-2 px-3 text-right">
                            <button
                              type="button"
                              onClick={() => void handleDeleteBatch(b.batchId)}
                              className="p-1 text-slate-400 hover:text-red-600"
                              aria-label="Delete batch"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {isOwner && manufacturingReport.workshopExpenses.length > 0 && (
              <div className="pt-3 border-t border-slate-200">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-2">
                  Factory &amp; Workshop Overheads (Owner Only)
                </h4>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg text-xs">
                  {manufacturingReport.workshopExpenses.map((e) => (
                    <div key={e.expenseId} className="px-3.5 py-2 flex justify-between gap-3">
                      <span className="text-slate-700">
                        <span className="font-mono text-slate-500 mr-2">{e.date}</span>
                        <strong>{e.category}</strong>
                        {e.notes ? ` · ${e.notes}` : ''}
                      </span>
                      <span className="font-mono tabular-nums font-semibold text-slate-900">
                        {formatPKR(e.amount)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* 7A. Profit & Loss (Owner Only) */}
        {section === 'pnl' && isOwner && (
          <div className="space-y-4">
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg text-sm">
              <div className="px-4 py-2.5 flex justify-between">
                <span className="text-slate-600">Gross Sales Revenue</span>
                <span className="font-mono tabular-nums font-medium">{formatPKR(pnlReport.grossSales)}</span>
              </div>
              <div className="px-4 py-2.5 flex justify-between">
                <span className="text-slate-600">Less: Discounts &amp; Sales Returns</span>
                <span className="font-mono tabular-nums text-red-700">
                  -{formatPKR(pnlReport.discounts + pnlReport.salesReturns)}
                </span>
              </div>
              <div className="px-4 py-2.5 flex justify-between bg-slate-50 font-semibold">
                <span>Net Sales Revenue</span>
                <span className="font-mono tabular-nums">{formatPKR(pnlReport.netRevenue)}</span>
              </div>
              <div className="px-4 py-2.5 flex justify-between">
                <span className="text-slate-600">Less: Cost of Goods Sold (COGS)</span>
                <span className="font-mono tabular-nums text-red-700">-{formatPKR(pnlReport.cogs)}</span>
              </div>
              <div className="px-4 py-2.5 flex justify-between bg-slate-50 font-semibold">
                <span>Gross Profit ({pnlReport.grossMarginPct.toFixed(1)}%)</span>
                <span className="font-mono tabular-nums text-emerald-700">
                  {formatPKR(pnlReport.grossProfit)}
                </span>
              </div>
              {pnlReport.byCategory.map((c) => (
                <div key={c.category} className="px-4 py-2 flex justify-between text-xs">
                  <span className="text-slate-500">Operating Expense · {c.category}</span>
                  <span className="font-mono tabular-nums text-slate-700">
                    -{formatPKR(c.amount)}
                  </span>
                </div>
              ))}
              <div className="px-4 py-3 flex justify-between bg-slate-900 text-white font-bold">
                <span>Net Operating Profit ({pnlReport.netMarginPct.toFixed(1)}%)</span>
                <span className="font-mono tabular-nums">{formatPKR(pnlReport.netProfit)}</span>
              </div>
            </div>
          </div>
        )}

        {/* 7B. Cash Book (Owner Only) */}
        {section === 'cash_book' && isOwner && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-slate-500">Opening Balance</div>
                <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
                  {formatPKR(cashBookReport.openingTotal)}
                </div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-slate-500">Total Cash/Bank Inflow</div>
                <div className="mt-1 text-base font-bold font-mono tabular-nums text-emerald-700">
                  {formatPKR(cashBookReport.totalInflow)}
                </div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-slate-500">Total Outflow (Pay + Exp)</div>
                <div className="mt-1 text-base font-bold font-mono tabular-nums text-red-700">
                  {formatPKR(cashBookReport.totalOutflow)}
                </div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-slate-500">Closing Cash &amp; Bank</div>
                <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
                  {formatPKR(cashBookReport.closingTotal)}
                </div>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-3 font-semibold">Date</th>
                    <th className="py-2.5 px-3 font-semibold">Ref</th>
                    <th className="py-2.5 px-3 font-semibold">Particulars</th>
                    <th className="py-2.5 px-3 font-semibold">Method</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Inflow (+)</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Outflow (-)</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  <tr className="bg-slate-50/60">
                    <td className="py-2 px-3 font-mono text-slate-500">—</td>
                    <td className="py-2 px-3 font-mono text-slate-500">OPEN</td>
                    <td className="py-2 px-3 text-slate-700">
                      Opening Cash ({formatPKR(cashBookReport.openingCash)}) + Bank (
                      {formatPKR(cashBookReport.openingBank)})
                    </td>
                    <td className="py-2 px-3 text-slate-500">All</td>
                    <td className="py-2 px-3 text-right">—</td>
                    <td className="py-2 px-3 text-right">—</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold">
                      {formatPKR(cashBookReport.openingTotal)}
                    </td>
                  </tr>
                  {cashBookReport.rows.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50">
                      <td className="py-2 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {r.date}
                      </td>
                      <td className="py-2 px-3 font-mono text-slate-700 whitespace-nowrap">
                        {r.refNo}
                      </td>
                      <td className="py-2 px-3 text-slate-800">
                        <span className="font-medium">{r.partyName}</span> — {r.particulars}
                      </td>
                      <td className="py-2 px-3 text-slate-600 whitespace-nowrap">
                        {r.paymentMethod}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-emerald-700">
                        {r.inflow > 0 ? formatPKR(r.inflow) : '—'}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-red-700">
                        {r.outflow > 0 ? formatPKR(r.outflow) : '—'}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {formatPKR(r.runningBalance)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-100 border-t border-slate-300 font-bold text-slate-900">
                    <td className="py-2.5 px-3" colSpan={4}>
                      Closing Split · Cash: {formatPKR(cashBookReport.closingCash)} · Bank/JazzCash:{' '}
                      {formatPKR(cashBookReport.closingBank)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {formatPKR(cashBookReport.totalInflow)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {formatPKR(cashBookReport.totalOutflow)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {formatPKR(cashBookReport.closingTotal)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )}

        {/* 7C. Balance Sheet (Owner Only) */}
        {section === 'balance_sheet' && isOwner && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-900 text-white text-xs font-bold uppercase tracking-wider">
                Assets (As of {balanceSheetReport.asOfDate})
              </div>
              <div className="divide-y divide-slate-100 text-sm">
                <div className="px-4 py-2.5 flex justify-between">
                  <span className="text-slate-600">Cash in Hand</span>
                  <span className="font-mono tabular-nums">{formatPKR(balanceSheetReport.assets.cashInHand)}</span>
                </div>
                <div className="px-4 py-2.5 flex justify-between">
                  <span className="text-slate-600">Bank / JazzCash Balance</span>
                  <span className="font-mono tabular-nums">{formatPKR(balanceSheetReport.assets.bankJazzCash)}</span>
                </div>
                <div className="px-4 py-2.5 flex justify-between">
                  <span className="text-slate-600">Accounts Receivable (Customer Khata)</span>
                  <span className="font-mono tabular-nums">{formatPKR(balanceSheetReport.assets.accountsReceivable)}</span>
                </div>
                {balanceSheetReport.assets.vendorAdvances > 0 && (
                  <div className="px-4 py-2.5 flex justify-between">
                    <span className="text-slate-600">Vendor Advances (Prepaid)</span>
                    <span className="font-mono tabular-nums">{formatPKR(balanceSheetReport.assets.vendorAdvances)}</span>
                  </div>
                )}
                <div className="px-4 py-2.5 flex items-start justify-between gap-2">
                  <div>
                    <div className="text-slate-600">Closing Inventory Stock (Weighted Cost)</div>
                    {(balanceSheetReport.missingCostCount ?? 0) > 0 && (
                      <div className="text-[11px] text-amber-700 mt-0.5">
                        Excludes {balanceSheetReport.missingCostCount} stocked SKU
                        {balanceSheetReport.missingCostCount === 1 ? '' : 's'} with missing purchase cost
                      </div>
                    )}
                  </div>
                  <span className="font-mono tabular-nums">{formatPKR(balanceSheetReport.assets.inventoryValuation)}</span>
                </div>
                <div className="px-4 py-3 flex justify-between bg-slate-100 font-bold text-slate-900">
                  <span>Total Assets</span>
                  <span className="font-mono tabular-nums">{formatPKR(balanceSheetReport.assets.totalAssets)}</span>
                </div>
              </div>
            </div>

            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-900 text-white text-xs font-bold uppercase tracking-wider">
                Liabilities &amp; Owner&apos;s Equity
              </div>
              <div className="divide-y divide-slate-100 text-sm">
                <div className="px-4 py-2.5 flex justify-between">
                  <span className="text-slate-600">Accounts Payable (Vendor Khata)</span>
                  <span className="font-mono tabular-nums text-red-700">
                    {formatPKR(balanceSheetReport.liabilities.accountsPayable)}
                  </span>
                </div>
                {balanceSheetReport.liabilities.customerCredits > 0 && (
                  <div className="px-4 py-2.5 flex justify-between">
                    <span className="text-slate-600">Customer Return / Advance Credits</span>
                    <span className="font-mono tabular-nums text-red-700">
                      {formatPKR(balanceSheetReport.liabilities.customerCredits)}
                    </span>
                  </div>
                )}
                {balanceSheetReport.liabilities.cashOverdraft > 0 && (
                  <div className="px-4 py-2.5 flex justify-between">
                    <span className="text-slate-600">Cash / Bank Overdraft</span>
                    <span className="font-mono tabular-nums text-red-700">
                      {formatPKR(balanceSheetReport.liabilities.cashOverdraft)}
                    </span>
                  </div>
                )}
                <div className="px-4 py-2.5 flex justify-between bg-slate-50 font-semibold">
                  <span>Total Liabilities</span>
                  <span className="font-mono tabular-nums">
                    {formatPKR(balanceSheetReport.liabilities.totalLiabilities)}
                  </span>
                </div>
                <div className="px-4 py-2.5 flex justify-between">
                  <span className="text-slate-600">Opening Capital &amp; Stock Reserves</span>
                  <span className="font-mono tabular-nums">
                    {formatPKR(balanceSheetReport.equity.openingCapitalAndReserves)}
                  </span>
                </div>
                <div className="px-4 py-2.5 flex justify-between">
                  <span className="text-slate-600">Cumulative Net Profit / (Loss)</span>
                  <span className="font-mono tabular-nums text-emerald-700">
                    {formatPKR(balanceSheetReport.equity.netProfitToDate)}
                  </span>
                </div>
                <div className="px-4 py-3 flex justify-between bg-slate-100 font-bold text-slate-900">
                  <span>Total Liabilities &amp; Owner&apos;s Equity</span>
                  <span className="font-mono tabular-nums">
                    {formatPKR(balanceSheetReport.totalLiabilitiesAndEquity)}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Print Footer */}
        <div className="mt-8 pt-3 border-t border-slate-200 flex justify-between text-[11px] text-slate-500">
          <span>{BRAND_NAME} · Financial &amp; Operational Record</span>
          <span>Prepared by {role === 'owner' ? 'Owner' : 'Representative'}</span>
        </div>
      </div>
    </div>
  );
};
