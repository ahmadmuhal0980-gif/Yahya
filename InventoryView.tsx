import React, { useEffect, useMemo, useState } from 'react';
import {
  Plus,
  Search,
  Pencil,
  AlertTriangle,
  X,
  Printer,
  FileDown,
  Share2,
  Package,
  Truck,
  Award,
  TrendingUp,
  ClipboardCheck,
  History,
  CheckCircle2,
  Clock,
} from 'lucide-react';
import {
  formatPKR,
  saveProduct,
  saveStockAdjustment,
  todayISO,
  type SaveStockAdjustmentResult,
} from '../services/accountingService';
import {
  listOutboxRecords,
  releaseOutboxReservation,
  type OutboxRecord,
} from '../services/offlineOutbox';
import {
  STOCK_ADJUSTMENT_REASONS,
  canAdjustStock,
  computeStockAdjustmentDiff,
  filterStockAdjustments,
} from '../services/stockAdjustmentEngine';
import {
  BRAND_NAME,
  encodeProductAttributesInAlias,
  extractProductAttributes,
  type InventoryStockReport,
} from '../services/reportEngine';
import {
  buildBestSellingItemsReport,
  buildInventoryByItemReport,
  buildInventoryByVendorReport,
  buildItemProfitabilityReport,
  searchVendorsForInventory,
  type BestSellingSortBy,
  type ProfitabilitySortBy,
} from '../services/inventoryAnalyticsEngine';
import {
  createInventoryReportPdf,
  downloadPdfDocument,
  sharePdfDocument,
} from '../services/pdfService';
import { VoiceInput, VoiceSelect } from './VoiceInput';
import { matchPartyByVoice } from '../services/voiceCommandEngine';
import { DateRangeFilterBar } from './DateRangeFilterBar';
import { BestSellingItemsPanel } from './BestSellingItemsPanel';
import { ItemProfitabilityPanel } from './ItemProfitabilityPanel';
import {
  DEFAULT_APP_SETTINGS,
  hasRepresentativePermission,
} from '../services/settingsEngine';
import { safePlayNotificationBeep } from '../services/settingsService';
import type {
  AppSettings,
  Invoice,
  Party,
  Product,
  ProductCost,
  StockAdjustment,
  StockAdjustmentReason,
  UserRole,
} from '../types';

export type InventorySubTab =
  | 'by_item'
  | 'by_vendor'
  | 'best_selling'
  | 'profitability'
  | 'adjustment_history';

interface InventoryViewProps {
  userId: string;
  role: UserRole;
  userActive?: boolean;
  isOnline?: boolean;
  products: Product[];
  productCosts: Record<string, ProductCost>;
  parties: Party[];
  invoices: Invoice[];
  stockAdjustments?: StockAdjustment[];
  settings?: AppSettings;
}

export const InventoryView: React.FC<InventoryViewProps> = ({
  userId,
  role,
  userActive = true,
  isOnline = true,
  products,
  productCosts,
  parties,
  invoices,
  stockAdjustments = [],
  settings = DEFAULT_APP_SETTINGS,
}) => {
  const isOwner = role === 'owner';
  const canViewInventory = hasRepresentativePermission(settings, role, 'viewInventory');
  const canManage =
    (role === 'owner' || role === 'representative' || role === 'manager' || role === 'cashier') &&
    hasRepresentativePermission(settings, role, 'manageProducts');
  const canManageVendors =
    role === 'owner' ||
    (role === 'representative' &&
      (hasRepresentativePermission(settings, role, 'createPurchaseEntries') ||
        hasRepresentativePermission(settings, role, 'createVendorPayments') ||
        hasRepresentativePermission(settings, role, 'viewLedgers'))) ||
    role === 'manager' ||
    role === 'cashier';
  const canAdjust =
    canAdjustStock(role, userActive) &&
    settings.inventory.enablePhysicalStockAdjustment &&
    (isOwner || hasRepresentativePermission(settings, role, 'manageProducts'));

  const [subTab, setSubTab] = useState<InventorySubTab>('by_item');

  // Date range filter state (staged + applied via Apply Filter / Clear Filter)
  const [draftFromDate, setDraftFromDate] = useState('');
  const [draftToDate, setDraftToDate] = useState('');
  const [appliedFromDate, setAppliedFromDate] = useState('');
  const [appliedToDate, setAppliedToDate] = useState('');

  // Inventory by Item filters
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [stockOnlyLow, setStockOnlyLow] = useState(false);

  // Inventory by Vendor state
  const [vendorSearch, setVendorSearch] = useState('');
  const [selectedVendorId, setSelectedVendorId] = useState('');
  const [vendorItemSearch, setVendorItemSearch] = useState('');

  // Best Selling & Profitability state
  const [bestSellingSearch, setBestSellingSearch] = useState('');
  const [bestSellingSort, setBestSellingSort] = useState<BestSellingSortBy>('qty_desc');
  const [profitabilitySearch, setProfitabilitySearch] = useState('');
  const [profitabilitySort, setProfitabilitySort] =
    useState<ProfitabilitySortBy>('profit_desc');

  // SKU Add / Edit modal
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [showModal, setShowModal] = useState(false);
  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [urduAlias, setUrduAlias] = useState('');
  const [size, setSize] = useState('');
  const [color, setColor] = useState('');
  const [category, setCategory] = useState('Door Locks & Handles');
  const [unit, setUnit] = useState('pcs');
  const [primaryVendorId, setPrimaryVendorId] = useState('');
  const [salePrice, setSalePrice] = useState('0');
  const [purchasePrice, setPurchasePrice] = useState('0');
  const [stockQty, setStockQty] = useState('0');
  const [reorderLevel, setReorderLevel] = useState('10');
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  // Stock Adjustment History filters & offline outbox tracking
  const [historySearch, setHistorySearch] = useState('');
  const [historyProductId, setHistoryProductId] = useState('');
  const [outboxAdjustments, setOutboxAdjustments] = useState<OutboxRecord[]>([]);

  // Physical Stock Count / Stock Adjustment Modal state
  const [showAdjustModal, setShowAdjustModal] = useState(false);
  const [adjProductSearch, setAdjProductSearch] = useState('');
  const [adjSelectedProductId, setAdjSelectedProductId] = useState('');
  const [adjBaselineSystemStock, setAdjBaselineSystemStock] = useState(0);
  const [adjPhysicalQty, setAdjPhysicalQty] = useState('');
  const [adjReason, setAdjReason] = useState<StockAdjustmentReason>('Physical Count');
  const [adjDate, setAdjDate] = useState(todayISO);
  const [adjNotes, setAdjNotes] = useState('');
  const [adjIdempotencyKey, setAdjIdempotencyKey] = useState('');
  const [adjConflict, setAdjConflict] = useState<{
    previousSystemStock: number;
    latestSystemStock: number;
  } | null>(null);
  const [adjError, setAdjError] = useState<string | null>(null);
  const [isSavingAdjustment, setIsSavingAdjustment] = useState(false);
  const [adjConfirmPending, setAdjConfirmPending] = useState(false);

  useEffect(() => {
    let active = true;
    const loadOutbox = async () => {
      try {
        const records = await listOutboxRecords();
        if (active) {
          setOutboxAdjustments(
            records.filter(
              (r) =>
                r.kind === 'STOCK_ADJUSTMENT' &&
                (r.status === 'pending' || r.status === 'conflict') &&
                Boolean(r.payload)
            )
          );
        }
      } catch {
        // ignore outbox read errors
      }
    };
    void loadOutbox();
    const onUpdated = () => void loadOutbox();
    window.addEventListener('yahya-outbox-updated', onUpdated);
    return () => {
      active = false;
      window.removeEventListener('yahya-outbox-updated', onUpdated);
    };
  }, [stockAdjustments.length]);

  const vendors = useMemo(
    () => parties.filter((p) => p.type === 'vendor' || p.type === 'both'),
    [parties]
  );
  const productsMap = useMemo(
    () => new Map(products.map((p) => [p.productId, p])),
    [products]
  );

  const categories = useMemo(() => {
    const set = new Set<string>(products.map((p) => p.category));
    return ['ALL', ...Array.from(set)];
  }, [products]);

  const handleApplyDateFilter = () => {
    setAppliedFromDate(draftFromDate);
    setAppliedToDate(draftToDate);
  };

  const handleClearDateFilter = () => {
    setDraftFromDate('');
    setDraftToDate('');
    setAppliedFromDate('');
    setAppliedToDate('');
  };

  // 1. Inventory by Item Report
  const itemReport = useMemo(
    () =>
      buildInventoryByItemReport({
        products,
        productCosts,
        parties,
        invoices,
        stockAdjustments,
        isOwner,
        fromDate: appliedFromDate,
        toDate: appliedToDate,
        search,
        categoryFilter,
        lowStockOnly: stockOnlyLow,
      }),
    [
      products,
      productCosts,
      parties,
      invoices,
      stockAdjustments,
      isOwner,
      appliedFromDate,
      appliedToDate,
      search,
      categoryFilter,
      stockOnlyLow,
    ]
  );

  // Adapt itemReport to InventoryStockReport shape for PDF service
  const pdfStockReport: InventoryStockReport = useMemo(
    () => ({
      rows: itemReport.rows.map((r) => ({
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
      totalSkus: itemReport.totalSkus,
      totalUnits: itemReport.totalQuantityAvailable,
      lowStockCount: itemReport.lowStockCount,
      missingCostCount: itemReport.missingCostCount,
      missingCostSkus: itemReport.missingCostSkus,
      totalCostValue: itemReport.totalCostValue,
      totalRetailValue: itemReport.totalRetailValue,
      totalStockValue: itemReport.totalInventoryValue,
    }),
    [itemReport]
  );

  // 2. Inventory by Vendor
  const matchingVendors = useMemo(
    () => searchVendorsForInventory(parties, vendorSearch, canManageVendors),
    [parties, vendorSearch, canManageVendors]
  );

  const selectedVendor = useMemo(
    () => vendors.find((v) => v.partyId === selectedVendorId) || null,
    [vendors, selectedVendorId]
  );

  const vendorReport = useMemo(() => {
    if (!selectedVendor) return null;
    return buildInventoryByVendorReport({
      vendor: selectedVendor,
      products,
      productCosts,
      invoices,
      stockAdjustments,
      isOwner,
      fromDate: appliedFromDate,
      toDate: appliedToDate,
      search: vendorItemSearch,
    });
  }, [
    selectedVendor,
    products,
    productCosts,
    invoices,
    stockAdjustments,
    isOwner,
    appliedFromDate,
    appliedToDate,
    vendorItemSearch,
  ]);

  // 3. Best Selling Items
  const bestSellingReport = useMemo(
    () =>
      buildBestSellingItemsReport({
        products,
        invoices,
        fromDate: appliedFromDate,
        toDate: appliedToDate,
        search: bestSellingSearch,
        sortBy: bestSellingSort,
      }),
    [products, invoices, appliedFromDate, appliedToDate, bestSellingSearch, bestSellingSort]
  );

  // 4. Item Profitability
  const profitabilityReport = useMemo(
    () =>
      buildItemProfitabilityReport({
        products,
        productCosts,
        invoices,
        fromDate: appliedFromDate,
        toDate: appliedToDate,
        search: profitabilitySearch,
        sortBy: profitabilitySort,
      }),
    [
      products,
      productCosts,
      invoices,
      appliedFromDate,
      appliedToDate,
      profitabilitySearch,
      profitabilitySort,
    ]
  );

  // 5. Stock Adjustment History (Firestore + offline outbox pending/conflict entries)
  const historyRows = useMemo(() => {
    const firestoreIds = new Set(stockAdjustments.map((a) => a.adjustmentId));
    const outboxByAdjId = new Map<string, OutboxRecord>();
    const combined: StockAdjustment[] = [...stockAdjustments];

    for (const rec of outboxAdjustments) {
      const p = rec.payload;
      if (!p) continue;
      outboxByAdjId.set(p.adjustmentId, rec);
      if (!firestoreIds.has(p.adjustmentId)) {
        combined.push({
          adjustmentId: p.adjustmentId,
          hubId: 'yahya_main',
          productId: p.productId,
          sku: p.sku,
          productName: p.productName,
          date: p.date,
          systemQtyBefore: p.expectedSystemQty,
          physicalQty: p.physicalQty,
          difference: p.difference,
          stockQtyAfter: p.physicalQty,
          reason: p.reason,
          notes: p.notes,
          createdBy: p.userId,
          hasPendingWrites: rec.status === 'pending',
        });
      }
    }

    const filtered = filterStockAdjustments({
      adjustments: combined,
      fromDate: appliedFromDate,
      toDate: appliedToDate,
      productId: historyProductId,
      search: historySearch,
    });

    return filtered.map((adj) => ({
      adj,
      outbox: outboxByAdjId.get(adj.adjustmentId),
    }));
  }, [
    stockAdjustments,
    outboxAdjustments,
    appliedFromDate,
    appliedToDate,
    historyProductId,
    historySearch,
  ]);

  const conflictOutboxCount = useMemo(
    () => outboxAdjustments.filter((r) => r.status === 'conflict').length,
    [outboxAdjustments]
  );

  const adjModalProducts = useMemo(() => {
    const q = adjProductSearch.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.sku.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.urduAlias.toLowerCase().includes(q)
    );
  }, [products, adjProductSearch]);

  const adjSelectedProduct = useMemo(
    () => productsMap.get(adjSelectedProductId) || null,
    [productsMap, adjSelectedProductId]
  );

  const adjParsedPhysicalQty =
    adjPhysicalQty.trim() === '' ? NaN : Number(adjPhysicalQty);
  const adjDiff =
    adjPhysicalQty.trim() === ''
      ? null
      : computeStockAdjustmentDiff(adjBaselineSystemStock, adjParsedPhysicalQty);

  const dateStatusNote = useMemo(() => {
    if (!appliedFromDate && !appliedToDate) {
      if (subTab === 'adjustment_history') {
        return 'Showing all recorded stock adjustments';
      }
      return subTab === 'by_item' || subTab === 'by_vendor'
        ? 'Showing live current stock & all-time movements'
        : 'Showing all active dates';
    }
    if (subTab === 'adjustment_history') {
      return `Adjustments period: ${appliedFromDate || 'Start'} to ${appliedToDate || 'Present'}`;
    }
    if (subTab === 'by_item' || subTab === 'by_vendor') {
      return `Stock as of: ${appliedToDate || 'Present'} · Movements: ${
        appliedFromDate || 'Start'
      } to ${appliedToDate || 'Present'}`;
    }
    return `Sales period: ${appliedFromDate || 'Start'} to ${appliedToDate || 'Present'}`;
  }, [appliedFromDate, appliedToDate, subTab]);

  const handleDownloadStockPdf = () => {
    const subtitle = `Category: ${categoryFilter === 'ALL' ? 'All' : categoryFilter}${
      stockOnlyLow ? ' · Low Stock Only' : ''
    }${appliedToDate ? ` · As of ${appliedToDate}` : ''}${
      appliedFromDate ? ` · Movements from ${appliedFromDate}` : ''
    }${search.trim() ? ` · Search: "${search.trim()}"` : ''}`;
    const doc = createInventoryReportPdf(pdfStockReport, isOwner, subtitle);
    const filename = `yahya-inventory-stock-${appliedToDate || todayISO()}.pdf`;
    downloadPdfDocument(doc, filename);
    setExportNotice(`Downloaded ${filename}`);
  };

  const handleShareStockPdf = async () => {
    const subtitle = `Category: ${categoryFilter === 'ALL' ? 'All' : categoryFilter}${
      stockOnlyLow ? ' · Low Stock Only' : ''
    }${appliedToDate ? ` · As of ${appliedToDate}` : ''}`;
    const doc = createInventoryReportPdf(pdfStockReport, isOwner, subtitle);
    const filename = `yahya-inventory-stock-${appliedToDate || todayISO()}.pdf`;
    const res = await sharePdfDocument(
      doc,
      filename,
      `${BRAND_NAME} — Inventory Stock Report`,
      `${pdfStockReport.totalSkus} SKUs · Total Stock Value: ${formatPKR(
        pdfStockReport.totalStockValue
      )}`
    );
    setExportNotice(res.message);
  };

  const openAddModal = () => {
    setEditingProduct(null);
    setSku(`YH-${Math.floor(100 + Math.random() * 900)}`);
    setName('');
    setUrduAlias('');
    setSize('');
    setColor('');
    setCategory('Door Locks & Handles');
    setUnit(settings.inventory.defaultUnit || 'pcs');
    setPrimaryVendorId(vendors[0]?.partyId || '');
    setSalePrice('0');
    setPurchasePrice('0');
    setStockQty('0');
    setReorderLevel(String(settings.inventory.defaultReorderLevel ?? 10));
    setErrorMsg(null);
    setShowModal(true);
  };

  const openEditModal = (prod: Product) => {
    const attrs = extractProductAttributes(prod);
    setEditingProduct(prod);
    setSku(prod.sku);
    setName(prod.name);
    setUrduAlias(attrs.cleanAlias);
    setSize(attrs.size === 'Standard' ? '' : attrs.size);
    setColor(attrs.color === '—' ? '' : attrs.color);
    setCategory(prod.category);
    setUnit(prod.unit);
    setPrimaryVendorId(prod.primaryVendorId);
    setSalePrice(String(prod.salePrice));
    setPurchasePrice(isOwner ? String(productCosts[prod.productId]?.purchasePrice ?? 0) : '0');
    setStockQty(String(prod.stockQty));
    setReorderLevel(String(prod.reorderLevel));
    setErrorMsg(null);
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sku.trim() || !name.trim()) {
      setErrorMsg('SKU and product name are required.');
      return;
    }
    setIsSaving(true);
    setErrorMsg(null);
    try {
      await saveProduct(
        userId,
        {
          sku,
          name,
          urduAlias: encodeProductAttributesInAlias(urduAlias, size, color),
          category,
          unit,
          primaryVendorId,
          salePrice: Number(salePrice) || 0,
          purchasePrice: isOwner ? Number(purchasePrice) || 0 : undefined,
          stockQty: Number(stockQty) || 0,
          reorderLevel: Number(reorderLevel) || 0,
        },
        editingProduct || undefined,
        isOwner,
        editingProduct ? productCosts[editingProduct.productId] : undefined,
        { role, settings }
      );
      safePlayNotificationBeep(settings);
      setShowModal(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save product.');
    } finally {
      setIsSaving(false);
    }
  };

  const nextAdjustmentKey = () =>
    `adj_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const openAdjustModal = (preselectedProduct?: Product) => {
    const initial = preselectedProduct || products[0] || null;
    setAdjProductSearch('');
    setAdjSelectedProductId(initial?.productId || '');
    setAdjBaselineSystemStock(initial ? initial.stockQty : 0);
    setAdjPhysicalQty('');
    setAdjReason('Physical Count');
    setAdjDate(todayISO());
    setAdjNotes('');
    setAdjIdempotencyKey(nextAdjustmentKey());
    setAdjConflict(null);
    setAdjError(null);
    setAdjConfirmPending(false);
    setShowAdjustModal(true);
  };

  const handleSelectAdjustProduct = (prod: Product) => {
    setAdjSelectedProductId(prod.productId);
    setAdjBaselineSystemStock(prod.stockQty);
    setAdjPhysicalQty('');
    setAdjConflict(null);
    setAdjError(null);
    setAdjConfirmPending(false);
    setAdjIdempotencyKey(nextAdjustmentKey());
  };

  const handleConfirmAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canAdjust) {
      setAdjError('Only verified active staff may perform stock adjustments.');
      return;
    }
    if (!adjSelectedProduct) {
      setAdjError('Please select a product to adjust.');
      return;
    }
    const diffCheck = computeStockAdjustmentDiff(adjBaselineSystemStock, adjParsedPhysicalQty);
    if (!diffCheck.isValid) {
      setAdjError(diffCheck.validationError || 'Enter a valid non-negative physical count.');
      return;
    }
    if (!diffCheck.requiresAdjustment) {
      setAdjError('No adjustment required: physical stock matches system stock.');
      return;
    }

    if (settings.preferences.confirmBeforeStockAdjustment && !adjConfirmPending) {
      setAdjConfirmPending(true);
      return;
    }

    setIsSavingAdjustment(true);
    setAdjError(null);
    setAdjConflict(null);
    try {
      const res: SaveStockAdjustmentResult = await saveStockAdjustment({
        idempotencyKey: adjIdempotencyKey || nextAdjustmentKey(),
        userId,
        role,
        active: userActive,
        product: adjSelectedProduct,
        expectedSystemQty: adjBaselineSystemStock,
        physicalQty: adjParsedPhysicalQty,
        date: adjDate,
        reason: adjReason,
        notes: adjNotes,
        isOffline: !isOnline,
        settings,
      });

      if (res.status === 'conflict') {
        setAdjConflict({
          previousSystemStock: res.expectedSystemStock,
          latestSystemStock: res.latestSystemStock,
        });
        setAdjBaselineSystemStock(res.latestSystemStock);
        setAdjConfirmPending(false);
        setAdjIdempotencyKey(nextAdjustmentKey());
        return;
      }

      if (res.status === 'queued_offline') {
        safePlayNotificationBeep(settings);
        setShowAdjustModal(false);
        setAdjConfirmPending(false);
        if (settings.preferences.showSuccessMessages) {
          setExportNotice(
            `Offline stock adjustment queued for ${adjSelectedProduct.sku} (${
              res.adjustment.difference >= 0 ? '+' : ''
            }${res.adjustment.difference}). It will sync automatically when internet returns.`
          );
        }
        return;
      }

      if (res.status === 'duplicate_skipped') {
        setShowAdjustModal(false);
        setAdjConfirmPending(false);
        setExportNotice('This stock adjustment was already submitted; duplicate update prevented.');
        return;
      }

      safePlayNotificationBeep(settings);
      setShowAdjustModal(false);
      setAdjConfirmPending(false);
      if (settings.preferences.showSuccessMessages) {
        setExportNotice(
          `Saved stock adjustment for ${adjSelectedProduct.sku}: ${res.adjustment.systemQtyBefore} → ${res.adjustment.stockQtyAfter} (${
            res.adjustment.difference > 0
              ? `+${res.adjustment.difference}`
              : res.adjustment.difference
          }).`
        );
      }
    } catch (err) {
      setAdjError(err instanceof Error ? err.message : 'Unable to save stock adjustment.');
    } finally {
      setIsSavingAdjustment(false);
    }
  };

  const inventoryTabs: Array<{
    key: InventorySubTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    ownerOnly?: boolean;
  }> = [
    { key: 'by_item', label: 'Inventory by Item', icon: Package },
    { key: 'by_vendor', label: 'Inventory by Vendor', icon: Truck },
    { key: 'best_selling', label: 'Best Selling Items', icon: Award },
    { key: 'profitability', label: 'Item Profitability', icon: TrendingUp, ownerOnly: true },
    { key: 'adjustment_history', label: 'Adjustment History', icon: History },
  ];

  const visibleTabs = inventoryTabs.filter((t) => !t.ownerOnly || isOwner);
  const effectiveSubTab: InventorySubTab =
    subTab === 'profitability' && !isOwner ? 'by_item' : subTab;

  if (!canViewInventory) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-sm text-slate-600 dark:text-slate-300">
        Viewing inventory is currently restricted for Representatives in Settings.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Inventory Header + Submenu + Date Filters */}
      <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {visibleTabs.map((t) => {
              const Icon = t.icon;
              const active = effectiveSubTab === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setSubTab(t.key)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {t.label}
                  {t.key === 'adjustment_history' && conflictOutboxCount > 0 && (
                    <span className="ml-0.5 px-1.5 py-0.2 text-[10px] font-bold bg-red-600 text-white rounded-full">
                      {conflictOutboxCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {effectiveSubTab === 'by_item' && canAdjust && (
              <button
                type="button"
                onClick={() => openAdjustModal()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-amber-600 rounded-lg hover:bg-amber-700 transition-colors whitespace-nowrap shrink-0"
              >
                <ClipboardCheck className="w-3.5 h-3.5" />
                Physical Stock Count / Stock Adjustment
              </button>
            )}
            {effectiveSubTab === 'by_item' && (
              <>
                <button
                  type="button"
                  onClick={handleDownloadStockPdf}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  Stock PDF
                </button>
                <button
                  type="button"
                  onClick={() => void handleShareStockPdf()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100 whitespace-nowrap"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  Share PDF
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Print
            </button>
            {canManage && (
              <button
                type="button"
                onClick={openAddModal}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Add SKU
              </button>
            )}
          </div>
        </div>

        {/* Date-Range Filter Controls across all Inventory Views */}
        <DateRangeFilterBar
          draftFromDate={draftFromDate}
          draftToDate={draftToDate}
          onChangeDraftFromDate={setDraftFromDate}
          onChangeDraftToDate={setDraftToDate}
          onApplyFilter={handleApplyDateFilter}
          onClearFilter={handleClearDateFilter}
          appliedFromDate={appliedFromDate}
          appliedToDate={appliedToDate}
          statusNote={dateStatusNote}
        />

        {/* Inventory by Item Quick Search + Category Filter */}
        {effectiveSubTab === 'by_item' && (
          <div className="space-y-3 pt-2 border-t border-slate-100">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 z-10 pointer-events-none" />
                  <VoiceInput
                    fieldId="inventory-search"
                    fieldLabel="Inventory Search"
                    voiceMode="text"
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    onVoiceValue={(val) => setSearch(val)}
                    placeholder="Search item name, SKU, category, size, color..."
                    className="pl-9 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg w-72 max-w-full focus:outline-none focus:ring-2 focus:ring-amber-500 focus:bg-white"
                  />
                </div>

                {settings.inventory.enableLowStockAlerts && (
                  <button
                    type="button"
                    onClick={() => setStockOnlyLow((v) => !v)}
                    className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                      stockOnlyLow
                        ? 'bg-red-50 border-red-200 text-red-700'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Low Stock ({itemReport.lowStockCount})
                  </button>
                )}
              </div>

              <div className="text-xs text-slate-500 font-mono tabular-nums">
                {itemReport.totalSkus} SKUs ·{' '}
                {isOwner
                  ? `Inventory Value: ${formatPKR(itemReport.totalInventoryValue)}`
                  : `Retail Value: ${formatPKR(itemReport.totalRetailValue)}`}
              </div>
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto max-w-full">
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    categoryFilter === cat
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {cat === 'ALL' ? 'All Categories' : cat}
                </button>
              ))}
            </div>
          </div>
        )}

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

      {/* TAB 1: Inventory by Item */}
      {effectiveSubTab === 'by_item' && (
        <div className="space-y-4">
          {/* Distinction Banner: As-Of-Date Stock vs Period Movements */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
            <div className="p-3 bg-white border border-slate-200 rounded-lg">
              <div className="text-slate-500">
                Stock Qty ({appliedToDate ? `As of ${appliedToDate}` : 'Live'})
              </div>
              <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
                {itemReport.totalQuantityAvailable}
              </div>
            </div>
            <div className="p-3 bg-white border border-slate-200 rounded-lg">
              <div className="text-slate-500">
                {isOwner ? 'Total Inventory Value' : 'Total Retail Value'}
              </div>
              <div className="mt-1 text-base font-bold font-mono tabular-nums text-emerald-700">
                {formatPKR(itemReport.totalInventoryValue)}
              </div>
            </div>
            <div className="p-3 bg-white border border-slate-200 rounded-lg">
              <div className="text-slate-500">Purchased (Period)</div>
              <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
                +{itemReport.totalPurchasedInPeriod}
              </div>
            </div>
            <div className="p-3 bg-white border border-slate-200 rounded-lg">
              <div className="text-slate-500">Sold (Period)</div>
              <div className="mt-1 text-base font-bold font-mono tabular-nums text-amber-700">
                -{itemReport.totalSoldInPeriod}
              </div>
            </div>
            <div className="p-3 bg-white border border-slate-200 rounded-lg">
              <div className="text-slate-500">Returns (Period)</div>
              <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-800">
                +{itemReport.totalReturnedInPeriod}
              </div>
            </div>
            <div className="p-3 bg-white border border-slate-200 rounded-lg">
              <div className="text-slate-500">Low Stock Items</div>
              <div className="mt-1 text-base font-bold font-mono tabular-nums text-red-700">
                {itemReport.lowStockCount}
              </div>
            </div>
          </div>

          {isOwner && itemReport.missingCostCount > 0 && (
            <div className="no-print px-4 py-2.5 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <strong>{itemReport.missingCostCount} stocked item{itemReport.missingCostCount === 1 ? '' : 's'} missing purchase cost</strong>{' '}
                ({itemReport.missingCostSkus.slice(0, 6).join(', ')}
                {itemReport.missingCostSkus.length > 6 ? `, +${itemReport.missingCostSkus.length - 6} more` : ''}).
                Excluded from cost valuation until set by Owner or via a Purchase Bill.
              </div>
            </div>
          )}

          <div className="print-card bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="hidden print:block px-5 py-4 border-b-2 border-slate-900">
              <div className="text-base font-bold uppercase text-slate-900">{BRAND_NAME}</div>
              <div className="text-xs text-slate-600">
                Inventory by Item · {dateStatusNote} · Total Value:{' '}
                {formatPKR(itemReport.totalInventoryValue)}
              </div>
            </div>

            {itemReport.rows.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No matching inventory items found.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                      <th className="py-3 px-4 font-medium">Item Code</th>
                      <th className="py-3 px-4 font-medium">Item Name &amp; Specs</th>
                      <th className="py-3 px-4 font-medium text-right">
                        Qty Available {appliedToDate ? `(${appliedToDate})` : ''}
                      </th>
                      <th className="py-3 px-4 font-medium text-right">Purchased</th>
                      <th className="py-3 px-4 font-medium text-right">Sold</th>
                      <th className="py-3 px-4 font-medium text-right">Returns</th>
                      <th className="py-3 px-4 font-medium text-right">Adj (+/-)</th>
                      {isOwner && <th className="py-3 px-4 font-medium text-right">Unit Cost</th>}
                      <th className="py-3 px-4 font-medium text-right">Sale Price</th>
                      <th className="py-3 px-4 font-medium text-right">
                        {isOwner ? 'Total Value' : 'Retail Value'}
                      </th>
                      {canManage && (
                        <th className="no-print py-3 px-4 font-medium text-right">Actions</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {itemReport.rows.map((r) => {
                      const liveProduct = productsMap.get(r.productId);
                      return (
                        <tr key={r.productId} className="hover:bg-slate-50">
                          <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-700 whitespace-nowrap">
                            {r.sku}
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-medium text-slate-900">{r.name}</div>
                            <div className="text-xs text-slate-500 mt-0.5">
                              {r.category}
                              {r.size !== 'Standard' ? ` · ${r.size}` : ''}
                              {r.color !== '—' ? ` · ${r.color}` : ''}
                              {r.urduAlias ? ` · ${r.urduAlias}` : ''}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                            <span
                              className={
                                r.isLowStock ? 'text-red-700 font-semibold' : 'text-slate-900'
                              }
                            >
                              {r.stockAsOfToDate} {r.unit}
                            </span>
                            {r.isLowStock && (
                              <div className="text-[11px] font-sans text-red-600">
                                Reorder ≤ {r.reorderLevel}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-700">
                            {r.purchasedQtyInPeriod > 0 ? `+${r.purchasedQtyInPeriod}` : '0'}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-amber-700">
                            {r.soldQtyInPeriod > 0 ? `-${r.soldQtyInPeriod}` : '0'}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-600">
                            {r.returnedQtyInPeriod > 0 ? `+${r.returnedQtyInPeriod}` : '0'}
                          </td>
                          <td
                            className={`py-3 px-4 text-right font-mono tabular-nums text-xs ${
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
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600">
                              {r.isCostMissing || r.unitCost === null ? (
                                <span className="inline-block font-sans text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                                  Missing Cost
                                </span>
                              ) : (
                                formatPKR(r.unitCost)
                              )}
                            </td>
                          )}
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-800">
                            {formatPKR(r.salePrice)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-emerald-700">
                            {isOwner && (r.isCostMissing || r.costValueAsOfToDate === null) ? (
                              <span className="font-sans text-[11px] font-semibold text-amber-700">
                                Missing Cost
                              </span>
                            ) : (
                              formatPKR(r.stockValueAsOfToDate)
                            )}
                          </td>
                          {canManage && (
                            <td className="no-print py-3 px-4 text-right whitespace-nowrap">
                              {liveProduct && (
                                <div className="inline-flex items-center gap-2.5">
                                  {canAdjust && (
                                    <button
                                      type="button"
                                      onClick={() => openAdjustModal(liveProduct)}
                                      className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 hover:text-amber-900"
                                      title="Physical Stock Count"
                                    >
                                      <ClipboardCheck className="w-3.5 h-3.5" />
                                      Count
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => openEditModal(liveProduct)}
                                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-amber-700"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                    Edit
                                  </button>
                                </div>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="bg-slate-100 border-t border-slate-300 text-xs font-bold text-slate-900">
                      <td className="py-3 px-4" colSpan={2}>
                        Total ({itemReport.totalSkus} Items)
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {itemReport.totalQuantityAvailable}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        +{itemReport.totalPurchasedInPeriod}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-800">
                        -{itemReport.totalSoldInPeriod}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        +{itemReport.totalReturnedInPeriod}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {itemReport.totalAdjustmentsInPeriod > 0
                          ? `+${itemReport.totalAdjustmentsInPeriod}`
                          : itemReport.totalAdjustmentsInPeriod}
                      </td>
                      {isOwner && <td className="py-3 px-4" />}
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600">
                        {isOwner ? `Retail: ${formatPKR(itemReport.totalRetailValue)}` : ''}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700">
                        {formatPKR(itemReport.totalInventoryValue)}
                      </td>
                      {canManage && <td className="no-print py-3 px-4" />}
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: Inventory by Vendor (FIFO Layer Attribution) */}
      {effectiveSubTab === 'by_vendor' && (
        <div className="space-y-4">
          <div className="no-print bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Search &amp; Select Vendor
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Search by vendor name, mobile number, or vendor code to view FIFO remaining stock and period purchases.
                </p>
              </div>
              {selectedVendor && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedVendorId('');
                    setVendorItemSearch('');
                  }}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
                >
                  Change Vendor
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 z-10 pointer-events-none" />
                <VoiceInput
                  fieldId="inventory-vendor-search"
                  fieldLabel="Search Vendor"
                  voiceMode="text"
                  type="text"
                  value={vendorSearch}
                  onChange={(e) => setVendorSearch(e.target.value)}
                  onVoiceValue={(val) => setVendorSearch(val)}
                  placeholder="Search vendor name, mobile number, or code..."
                  className="w-full pl-9 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500 focus:bg-white"
                />
              </div>

              {selectedVendor && (
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 z-10 pointer-events-none" />
                  <VoiceInput
                    fieldId="inventory-vendor-item-search"
                    fieldLabel="Search Vendor Items"
                    voiceMode="text"
                    type="text"
                    value={vendorItemSearch}
                    onChange={(e) => setVendorItemSearch(e.target.value)}
                    onVoiceValue={(val) => setVendorItemSearch(val)}
                    placeholder="Filter items inside selected vendor..."
                    className="w-full pl-9 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500 focus:bg-white"
                  />
                </div>
              )}
            </div>

            {!selectedVendor && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-72 overflow-y-auto pt-1">
                {matchingVendors.length === 0 ? (
                  <div className="sm:col-span-2 lg:col-span-3 p-6 text-center text-xs text-slate-500 bg-slate-50 rounded-lg border border-dashed border-slate-200">
                    No vendors match your search.
                  </div>
                ) : (
                  matchingVendors.map((v) => (
                    <button
                      key={v.partyId}
                      type="button"
                      onClick={() => setSelectedVendorId(v.partyId)}
                      className="text-left p-3 bg-slate-50 hover:bg-amber-50/70 border border-slate-200 hover:border-amber-300 rounded-lg transition-colors"
                    >
                      <div className="font-semibold text-sm text-slate-900 truncate">
                        {v.name}
                      </div>
                      <div className="text-xs text-slate-500 font-mono mt-0.5 truncate">
                        {v.phone || 'No Phone'} · Code: {v.partyId}
                      </div>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          {selectedVendor && vendorReport && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div className="p-3 bg-white border border-slate-200 rounded-lg">
                  <div className="text-slate-500">Selected Vendor</div>
                  <div className="mt-1 text-sm font-bold text-slate-900 truncate">
                    {vendorReport.vendor.name}
                  </div>
                  <div className="text-[11px] text-slate-500 font-mono truncate">
                    {vendorReport.vendor.phone || vendorReport.vendor.partyId}
                  </div>
                </div>
                <div className="p-3 bg-white border border-slate-200 rounded-lg">
                  <div className="text-slate-500">
                    Remaining Stock Qty ({appliedToDate ? `As of ${appliedToDate}` : 'Live'})
                  </div>
                  <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
                    {vendorReport.totalRemainingQuantity}
                  </div>
                </div>
                <div className="p-3 bg-white border border-slate-200 rounded-lg">
                  <div className="text-slate-500">Purchased in Period</div>
                  <div className="mt-1 text-base font-bold font-mono tabular-nums text-amber-700">
                    +{vendorReport.totalPurchasedInPeriodQuantity}
                  </div>
                </div>
                <div className="p-3 bg-white border border-slate-200 rounded-lg">
                  <div className="text-slate-500">
                    {isOwner ? 'Total Remaining Stock Value' : 'Total Retail Value'}
                  </div>
                  <div className="mt-1 text-base font-bold font-mono tabular-nums text-emerald-700">
                    {formatPKR(
                      isOwner
                        ? vendorReport.totalRemainingValue ?? 0
                        : vendorReport.totalRetailValue
                    )}
                  </div>
                </div>
              </div>

              <div className="print-card bg-white border border-slate-200 rounded-xl overflow-hidden">
                {vendorReport.rows.length === 0 ? (
                  <div className="p-10 text-center text-sm text-slate-500">
                    No stock or purchases found for {vendorReport.vendor.name} matching your filters.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                          <th className="py-3 px-4 font-semibold">Item Code</th>
                          <th className="py-3 px-4 font-semibold">Item Name</th>
                          <th className="py-3 px-4 font-semibold">Size</th>
                          <th className="py-3 px-4 font-semibold">Color</th>
                          <th className="py-3 px-4 font-semibold text-right">
                            Remaining Qty {appliedToDate ? `(${appliedToDate})` : ''}
                          </th>
                          <th className="py-3 px-4 font-semibold text-right">Purchased (Period)</th>
                          {isOwner && (
                            <th className="py-3 px-4 font-semibold text-right">Unit Cost</th>
                          )}
                          <th className="py-3 px-4 font-semibold text-right">
                            {isOwner ? 'Total Remaining Value' : 'Retail Value'}
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-sm">
                        {vendorReport.rows.map((r) => (
                          <tr key={r.productId} className="hover:bg-slate-50">
                            <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-700 whitespace-nowrap">
                              {r.sku}
                            </td>
                            <td className="py-3 px-4">
                              <div className="font-medium text-slate-900">{r.name}</div>
                              <div className="text-xs text-slate-500">{r.category}</div>
                            </td>
                            <td className="py-3 px-4 text-xs font-mono text-slate-600 whitespace-nowrap">
                              {r.size}
                            </td>
                            <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                              {r.color}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                              {r.remainingQty} {r.unit}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-amber-700 whitespace-nowrap">
                              {r.purchasedInPeriodQty > 0 ? `+${r.purchasedInPeriodQty} ${r.unit}` : '0'}
                            </td>
                            {isOwner && (
                              <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600">
                                {r.isCostMissing || r.unitCost === null ? (
                                  <span className="inline-block font-sans text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                                    Missing Cost
                                  </span>
                                ) : (
                                  formatPKR(r.unitCost)
                                )}
                              </td>
                            )}
                            <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-emerald-700">
                              {isOwner && (r.isCostMissing || r.totalRemainingValue === null) ? (
                                <span className="font-sans text-[11px] font-semibold text-amber-700">
                                  Missing Cost
                                </span>
                              ) : (
                                formatPKR(
                                  isOwner ? r.totalRemainingValue ?? 0 : r.totalRetailValue
                                )
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="bg-slate-100 border-t border-slate-300 text-xs font-bold text-slate-900">
                          <td className="py-3 px-4" colSpan={4}>
                            Vendor Total ({vendorReport.totalSkus} Items)
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums">
                            {vendorReport.totalRemainingQuantity}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-800">
                            +{vendorReport.totalPurchasedInPeriodQuantity}
                          </td>
                          {isOwner && <td className="py-3 px-4" />}
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700">
                            {formatPKR(
                              isOwner
                                ? vendorReport.totalRemainingValue ?? 0
                                : vendorReport.totalRetailValue
                            )}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Best Selling Items */}
      {effectiveSubTab === 'best_selling' && (
        <BestSellingItemsPanel
          report={bestSellingReport}
          search={bestSellingSearch}
          onChangeSearch={setBestSellingSearch}
          sortBy={bestSellingSort}
          onChangeSortBy={setBestSellingSort}
        />
      )}

      {/* TAB 4: Item Profitability (Owner Only) */}
      {effectiveSubTab === 'profitability' && (
        <ItemProfitabilityPanel
          report={profitabilityReport}
          isOwner={isOwner}
          search={profitabilitySearch}
          onChangeSearch={setProfitabilitySearch}
          sortBy={profitabilitySort}
          onChangeSortBy={setProfitabilitySort}
        />
      )}

      {/* TAB 5: Permanent Stock Adjustment History */}
      {effectiveSubTab === 'adjustment_history' && (
        <div className="space-y-4">
          <div className="no-print bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 z-10 pointer-events-none" />
                <input
                  type="text"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder="Search SKU, item name, reason, notes, user..."
                  className="pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg w-72 max-w-full focus:outline-none focus:ring-2 focus:ring-amber-500 focus:bg-white"
                />
              </div>

              <select
                value={historyProductId}
                onChange={(e) => setHistoryProductId(e.target.value)}
                className="px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
              >
                <option value="">All Items</option>
                {products.map((p) => (
                  <option key={p.productId} value={p.productId}>
                    {p.sku} — {p.name}
                  </option>
                ))}
              </select>
            </div>

            {canAdjust && (
              <button
                type="button"
                onClick={() => openAdjustModal()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-amber-600 rounded-lg hover:bg-amber-700 transition-colors whitespace-nowrap"
              >
                <ClipboardCheck className="w-3.5 h-3.5" />
                Physical Stock Count / Stock Adjustment
              </button>
            )}
          </div>

          <div className="print-card bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Stock Adjustment Audit Ledger ({historyRows.length})
                </h3>
                <p className="text-xs text-slate-500">
                  Permanent append-only record of physical counts and stock adjustments. Records cannot be edited or deleted.
                </p>
              </div>
            </div>

            {historyRows.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No stock adjustment records match your current filters.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-3 px-4 font-semibold">Date</th>
                      <th className="py-3 px-4 font-semibold">Item &amp; SKU</th>
                      <th className="py-3 px-4 font-semibold text-right">System Before</th>
                      <th className="py-3 px-4 font-semibold text-right">Physical Count</th>
                      <th className="py-3 px-4 font-semibold text-right">Difference</th>
                      <th className="py-3 px-4 font-semibold text-right">Stock After</th>
                      <th className="py-3 px-4 font-semibold">Reason &amp; Notes</th>
                      <th className="py-3 px-4 font-semibold">Recorded By</th>
                      <th className="py-3 px-4 font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {historyRows.map(({ adj, outbox }) => {
                      const isConflict = outbox?.status === 'conflict';
                      const isPending =
                        !isConflict &&
                        (outbox?.status === 'pending' || Boolean(adj.hasPendingWrites));
                      return (
                        <tr
                          key={adj.adjustmentId}
                          className={isConflict ? 'bg-red-50/70' : 'hover:bg-slate-50'}
                        >
                          <td className="py-3 px-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                            {adj.date}
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-mono text-xs font-semibold text-slate-800">
                              {adj.sku}
                            </div>
                            <div className="text-xs text-slate-600">{adj.productName}</div>
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600">
                            {adj.systemQtyBefore}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                            {adj.physicalQty}
                          </td>
                          <td
                            className={`py-3 px-4 text-right font-mono tabular-nums font-bold ${
                              adj.difference > 0 ? 'text-emerald-700' : 'text-red-700'
                            }`}
                          >
                            {adj.difference > 0 ? `+${adj.difference}` : adj.difference}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                            {adj.stockQtyAfter}
                          </td>
                          <td className="py-3 px-4 text-xs">
                            <div className="font-medium text-slate-900">{adj.reason}</div>
                            {adj.notes && (
                              <div className="text-slate-500 mt-0.5">{adj.notes}</div>
                            )}
                            {isConflict && outbox?.conflictInfo && (
                              <div className="mt-1 text-[11px] text-red-700 font-medium">
                                Conflict: expected system stock {outbox.conflictInfo.expectedSystemStock}, live stock is now {outbox.conflictInfo.latestSystemStock}.
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 font-mono text-[11px] text-slate-500">
                            {adj.createdBy}
                          </td>
                          <td className="py-3 px-4 text-xs whitespace-nowrap">
                            {isConflict && outbox ? (
                              <div className="flex flex-col gap-1">
                                <span className="inline-flex items-center gap-1 text-red-700 font-semibold">
                                  <AlertTriangle className="w-3.5 h-3.5" />
                                  Sync Conflict
                                </span>
                                <div className="no-print flex items-center gap-2">
                                  {canAdjust && productsMap.get(adj.productId) && (
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        const prod = productsMap.get(adj.productId);
                                        await releaseOutboxReservation(outbox.idempotencyKey);
                                        if (prod) openAdjustModal(prod);
                                      }}
                                      className="text-[11px] font-semibold text-amber-700 hover:underline"
                                    >
                                      Recount
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void releaseOutboxReservation(outbox.idempotencyKey)
                                    }
                                    className="text-[11px] text-slate-500 hover:underline"
                                  >
                                    Dismiss
                                  </button>
                                </div>
                              </div>
                            ) : isPending ? (
                              <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
                                <Clock className="w-3.5 h-3.5" />
                                Pending Sync
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Saved
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Physical Stock Count / Stock Adjustment Modal */}
      {showAdjustModal && canAdjust && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <form
            onSubmit={(e) => void handleConfirmAdjustment(e)}
            className="w-full max-w-xl bg-white border border-slate-200 rounded-xl p-6 my-auto space-y-4"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Physical Stock Count / Stock Adjustment
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Atomically update SKU stock to the verified physical shop/warehouse quantity and log a permanent audit entry.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAdjustModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Product Search & Selector */}
            <div className="space-y-2">
              <label className="block text-xs font-medium text-slate-700">
                Select Product
              </label>
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={adjProductSearch}
                  onChange={(e) => setAdjProductSearch(e.target.value)}
                  placeholder="Search product by SKU or name..."
                  className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500 focus:bg-white"
                />
              </div>

              <select
                value={adjSelectedProductId}
                onChange={(e) => {
                  const prod = productsMap.get(e.target.value);
                  if (prod) handleSelectAdjustProduct(prod);
                }}
                className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
              >
                <option value="">-- Choose an existing product --</option>
                {adjModalProducts.map((p) => (
                  <option key={p.productId} value={p.productId}>
                    {p.sku} — {p.name} (System: {p.stockQty} {p.unit})
                  </option>
                ))}
              </select>
            </div>

            {adjSelectedProduct && (
              <>
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <div className="text-slate-500">Item SKU &amp; Name</div>
                    <div className="font-mono font-bold text-slate-900 mt-0.5">
                      {adjSelectedProduct.sku}
                    </div>
                    <div className="text-slate-700 truncate">{adjSelectedProduct.name}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">System Stock Quantity</div>
                    <div className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                      {adjBaselineSystemStock} {adjSelectedProduct.unit}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Difference Preview</div>
                    {!adjDiff ? (
                      <div className="text-slate-400 mt-1">Enter physical count</div>
                    ) : !adjDiff.isValid ? (
                      <div className="text-red-700 font-semibold mt-1">
                        {adjDiff.validationError}
                      </div>
                    ) : adjDiff.requiresAdjustment ? (
                      <div
                        className={`mt-0.5 font-mono tabular-nums font-bold ${
                          adjDiff.difference > 0 ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        <span className="text-base">
                          {adjDiff.difference > 0
                            ? `+${adjDiff.difference}`
                            : adjDiff.difference}{' '}
                          {adjSelectedProduct.unit}
                        </span>
                        <div className="text-[11px] font-sans font-semibold">
                          {adjDiff.statusLabel} → New stock: {adjDiff.physicalQty}
                        </div>
                      </div>
                    ) : (
                      <div className="text-slate-600 font-semibold mt-1">
                        0 · {adjDiff.statusLabel}
                      </div>
                    )}
                  </div>
                </div>

                {adjSelectedProduct.stockQty !== adjBaselineSystemStock && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      System stock updated in the background from{' '}
                      <strong>{adjBaselineSystemStock}</strong> to{' '}
                      <strong>{adjSelectedProduct.stockQty}</strong>. Refresh baseline before saving.
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setAdjBaselineSystemStock(adjSelectedProduct.stockQty);
                        setAdjConflict(null);
                        setAdjIdempotencyKey(nextAdjustmentKey());
                      }}
                      className="px-2.5 py-1 text-xs font-semibold bg-amber-700 text-white rounded hover:bg-amber-800"
                    >
                      Refresh System Qty
                    </button>
                  </div>
                )}

                {adjConflict && (
                  <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-900">
                    <strong>Concurrent stock change detected:</strong> system stock changed from{' '}
                    {adjConflict.previousSystemStock} to{' '}
                    <strong>{adjConflict.latestSystemStock}</strong> before saving. The baseline has
                    been refreshed to {adjConflict.latestSystemStock}. Please verify your physical
                    count and confirm again.
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Actual Physical Count ({adjSelectedProduct.unit})
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      required
                      value={adjPhysicalQty}
                      onChange={(e) => setAdjPhysicalQty(e.target.value)}
                      placeholder="Enter counted quantity"
                      className="w-full px-3 py-2 text-right font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Adjustment Date
                    </label>
                    <input
                      type="date"
                      required
                      value={adjDate}
                      onChange={(e) => setAdjDate(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Reason for Adjustment
                    </label>
                    <select
                      value={adjReason}
                      onChange={(e) => setAdjReason(e.target.value as StockAdjustmentReason)}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                    >
                      {STOCK_ADJUSTMENT_REASONS.map((reason) => (
                        <option key={reason} value={reason}>
                          {reason}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Notes (Optional)
                    </label>
                    <textarea
                      rows={2}
                      maxLength={300}
                      value={adjNotes}
                      onChange={(e) => setAdjNotes(e.target.value)}
                      placeholder="e.g. Shelf recount verified by counter staff"
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                    />
                  </div>
                </div>
              </>
            )}

            {adjError && <p className="text-xs text-red-600">{adjError}</p>}

            {adjConfirmPending && adjDiff && (
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-300 text-xs text-amber-950">
                <strong>Confirm Physical Stock Adjustment:</strong> Update{' '}
                <span className="font-mono font-semibold">{adjSelectedProduct?.sku}</span> from{' '}
                {adjBaselineSystemStock} to {adjDiff.physicalQty} ({adjDiff.difference > 0 ? `+${adjDiff.difference}` : adjDiff.difference})? Click{' '}
                <strong>Confirm &amp; Finalize</strong> below to save permanently.
              </div>
            )}

            <div className="pt-2 flex justify-end gap-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => {
                  setAdjConfirmPending(false);
                  setShowAdjustModal(false);
                }}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  isSavingAdjustment ||
                  !adjSelectedProduct ||
                  !adjDiff ||
                  !adjDiff.isValid ||
                  !adjDiff.requiresAdjustment
                }
                className="px-4 py-2 text-xs font-semibold text-white bg-amber-600 rounded-lg hover:bg-amber-700 disabled:opacity-40"
              >
                {isSavingAdjustment
                  ? 'Saving Adjustment...'
                  : adjConfirmPending
                  ? 'Confirm & Finalize Adjustment'
                  : 'Confirm & Save Adjustment'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add / Edit SKU Modal */}
      {showModal && canManage && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <form
            onSubmit={(e) => void handleSave(e)}
            className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-6 my-auto"
          >
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">
                {editingProduct ? 'Edit Inventory SKU' : 'Add New Inventory SKU'}
              </h3>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">SKU Code</label>
                <VoiceInput
                  fieldId="sku-code"
                  fieldLabel="SKU Code"
                  voiceMode="sku"
                  type="text"
                  required
                  maxLength={40}
                  value={sku}
                  onChange={(e) => setSku(e.target.value)}
                  onVoiceValue={(val) => setSku(val)}
                  className="w-full px-3 py-2 font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                <VoiceInput
                  fieldId="sku-category"
                  fieldLabel="Category"
                  voiceMode="text"
                  type="text"
                  required
                  maxLength={60}
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  onVoiceValue={(val) => setCategory(val)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Product Name</label>
                <VoiceInput
                  fieldId="sku-name"
                  fieldLabel="Product Name"
                  voiceMode="text"
                  type="text"
                  required
                  maxLength={120}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  onVoiceValue={(val) => setName(val)}
                  placeholder='e.g. 8" Solid Brass Door Handle'
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Urdu / Voice Aliases
                </label>
                <VoiceInput
                  fieldId="sku-urdu-alias"
                  fieldLabel="Urdu / Voice Aliases"
                  voiceMode="text"
                  type="text"
                  maxLength={90}
                  value={urduAlias}
                  onChange={(e) => setUrduAlias(e.target.value)}
                  onVoiceValue={(val) => setUrduAlias(val)}
                  placeholder="e.g. پیتل ہینڈل brass handle darwaza"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Size / Dimension
                </label>
                <VoiceInput
                  fieldId="sku-size"
                  fieldLabel="Size / Dimension"
                  voiceMode="text"
                  type="text"
                  maxLength={24}
                  value={size}
                  onChange={(e) => setSize(e.target.value)}
                  onVoiceValue={(val) => setSize(val)}
                  placeholder='e.g. 8", 12mm'
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Color / Finish
                </label>
                <VoiceInput
                  fieldId="sku-color"
                  fieldLabel="Color / Finish"
                  voiceMode="text"
                  type="text"
                  maxLength={24}
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                  onVoiceValue={(val) => setColor(val)}
                  placeholder="e.g. Antique Brass, SS"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Unit</label>
                <select
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                >
                  <option value="pcs">pcs</option>
                  <option value="box">box</option>
                  <option value="set">set</option>
                  <option value="dozen">dozen</option>
                  <option value="kg">kg</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Primary Vendor</label>
                <VoiceSelect
                  fieldId="sku-primary-vendor"
                  fieldLabel="Primary Vendor"
                  value={primaryVendorId}
                  onChange={(e) => setPrimaryVendorId(e.target.value)}
                  onVoiceMatch={(spoken) => {
                    const matched = matchPartyByVoice(spoken, vendors);
                    if (matched) setPrimaryVendorId(matched.partyId);
                  }}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                >
                  <option value="">None / In-House Mfg</option>
                  {vendors.map((v) => (
                    <option key={v.partyId} value={v.partyId}>
                      {v.name}
                    </option>
                  ))}
                </VoiceSelect>
              </div>
              {isOwner ? (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Purchase / Avg Cost (Rs)
                  </label>
                  <VoiceInput
                    fieldId="sku-purchase-price"
                    fieldLabel="Purchase Cost"
                    voiceMode="number"
                    type="number"
                    min="0"
                    step="any"
                    value={purchasePrice}
                    onChange={(e) => setPurchasePrice(e.target.value)}
                    onVoiceValue={(val) => {
                      if (val) setPurchasePrice(val);
                    }}
                    className="w-full px-3 py-2 text-right font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>
              ) : (
                <div className="sm:col-span-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-[11px] text-slate-600">
                  Purchase cost is Owner-only. New items are flagged as Missing Cost until updated by the Owner or via a Purchase Bill.
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Retail Sale Price (Rs)
                </label>
                <VoiceInput
                  fieldId="sku-sale-price"
                  fieldLabel="Retail Sale Price"
                  voiceMode="number"
                  type="number"
                  min="0"
                  step="any"
                  value={salePrice}
                  onChange={(e) => setSalePrice(e.target.value)}
                  onVoiceValue={(val) => {
                    if (val) setSalePrice(val);
                  }}
                  className="w-full px-3 py-2 text-right font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Stock On Hand</label>
                {editingProduct ? (
                  <div className="px-3 py-2 bg-slate-100 border border-slate-200 rounded-lg">
                    <div className="text-sm font-mono font-semibold text-slate-800">
                      {editingProduct.stockQty} {editingProduct.unit}
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Locked on edit. Use Purchase, Sale, Return, or Physical Stock Adjustment.
                    </p>
                  </div>
                ) : (
                  <VoiceInput
                    fieldId="sku-stock-qty"
                    fieldLabel="Stock On Hand"
                    voiceMode="number"
                    type="number"
                    min="0"
                    step="any"
                    value={stockQty}
                    onChange={(e) => setStockQty(e.target.value)}
                    onVoiceValue={(val) => {
                      if (val) setStockQty(val);
                    }}
                    className="w-full px-3 py-2 text-right font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Reorder Alert At</label>
                <VoiceInput
                  fieldId="sku-reorder-level"
                  fieldLabel="Reorder Level"
                  voiceMode="number"
                  type="number"
                  min="0"
                  step="any"
                  value={reorderLevel}
                  onChange={(e) => setReorderLevel(e.target.value)}
                  onVoiceValue={(val) => {
                    if (val) setReorderLevel(val);
                  }}
                  className="w-full px-3 py-2 text-right font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>
            </div>

            {errorMsg && <p className="mt-3 text-xs text-red-600">{errorMsg}</p>}

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-40"
              >
                {isSaving ? 'Saving...' : 'Save SKU'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
