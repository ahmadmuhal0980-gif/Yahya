import type {
  AccentColor,
  AppLanguage,
  ApplicationPreferences,
  AppSettings,
  CardAppearance,
  ChartPeriod,
  DashboardAppearanceSettings,
  DashboardDensity,
  DateFormatOption,
  Expense,
  InventorySettings,
  Invoice,
  InvoicePrintLayout,
  InvoiceSettings,
  InvoiceType,
  PaymentMethod,
  Product,
  ProductCost,
  RegionalSettings,
  RepresentativePermissionKey,
  RepresentativePermissions,
  StockUnitOption,
  ThemeMode,
  TimeFormatOption,
  UserRole,
} from '../types';
import { HUB_ID, isOwnerRole, isRepresentativeRole } from '../types';
import { cleanStr, round2 } from './accountingEngine';

export const SETTINGS_DOC_ID = HUB_ID;

export const DEFAULT_REPRESENTATIVE_PERMISSIONS: RepresentativePermissions = {
  createSalesInvoices: true,
  createPurchaseEntries: true,
  manageProducts: true,
  viewInventory: true,
  createCustomerPayments: true,
  createVendorPayments: true,
  editPermittedTransactions: true,
  viewLedgers: true,
};

export const DEFAULT_APP_SETTINGS: AppSettings = {
  settingsId: SETTINGS_DOC_ID,
  hubId: HUB_ID,
  appearance: {
    theme: 'light',
    accentColor: 'royal_blue',
    cardAppearance: 'bordered',
    density: 'comfortable',
    showCharts: true,
    salesChartPeriod: 'daily',
    profitChartPeriod: 'daily',
    visibleCards: {
      todaysSales: true,
      customerReceivables: true,
      vendorPayables: true,
      lowStockAndSync: true,
      recentInvoices: true,
      reorderWatchlist: true,
      salesChart: true,
      profitChart: true,
    },
  },
  regional: {
    language: 'en',
    currencyCode: 'PKR',
    currencySymbol: 'Rs.',
    useThousandGrouping: true,
    decimalPlaces: 0,
    dateFormat: 'DD-MM-YYYY',
    timeFormat: '12h',
    timezone: 'Asia/Karachi',
  },
  invoice: {
    businessName: 'YAHYA HARDWARE & KITCHEN ACCESSORIES',
    shopAddress: 'Gujranwala, Pakistan',
    businessPhone: '+92 300 0000000',
    logoUrl: '',
    footerMessage: 'Thank you for choosing Yahya Hardware!',
    salePrefix: 'INV',
    purchasePrefix: 'PUR',
    returnPrefix: 'RET',
    defaultPrintLayout: 'a4',
    defaultPaymentMethod: 'Cash',
    defaultNotes: '',
    optionalFields: {
      showPartyPhone: true,
      showPartyCity: true,
      showStaffName: true,
      showItemSku: true,
      showDiscountLine: true,
      showKhataBalance: true,
      showNotes: true,
      showSignatureFooter: true,
    },
  },
  inventory: {
    defaultReorderLevel: 10,
    enableLowStockAlerts: true,
    defaultUnit: 'pcs',
    enableStockWarnings: true,
    allowNegativeStockSales: true,
    enablePhysicalStockAdjustment: true,
    showInventoryValueOnDashboard: true,
    showItemWiseStockQty: true,
  },
  representativePermissions: { ...DEFAULT_REPRESENTATIVE_PERMISSIONS },
  preferences: {
    confirmBeforeDelete: true,
    confirmBeforeVoidInvoice: true,
    confirmBeforeStockAdjustment: true,
    showSuccessMessages: true,
    enableSoundNotifications: false,
    enableLowStockNotifications: true,
  },
  updatedBy: '',
};

export interface AccentThemeTokens {
  id: AccentColor;
  label: string;
  swatchBg: string;
  primaryButton: string;
  activeNav: string;
  activeTab: string;
  badge: string;
  ring: string;
  barHex: string;
  gradientHeader: string;
}

export const ACCENT_THEME_MAP: Record<AccentColor, AccentThemeTokens> = {
  royal_blue: {
    id: 'royal_blue',
    label: 'Royal Blue',
    swatchBg: 'bg-blue-600',
    primaryButton: 'bg-blue-600 hover:bg-blue-700 text-white',
    activeNav: 'bg-blue-600 text-white shadow-sm',
    activeTab: 'bg-blue-600 text-white border-blue-600',
    badge: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800',
    ring: 'focus:ring-blue-500',
    barHex: '#2563eb',
    gradientHeader: 'from-blue-600 via-indigo-600 to-teal-600',
  },
  teal: {
    id: 'teal',
    label: 'Teal',
    swatchBg: 'bg-teal-600',
    primaryButton: 'bg-teal-600 hover:bg-teal-700 text-white',
    activeNav: 'bg-teal-600 text-white shadow-sm',
    activeTab: 'bg-teal-600 text-white border-teal-600',
    badge: 'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/60 dark:text-teal-300 dark:border-teal-800',
    ring: 'focus:ring-teal-500',
    barHex: '#0d9488',
    gradientHeader: 'from-teal-600 via-emerald-600 to-blue-600',
  },
  emerald: {
    id: 'emerald',
    label: 'Emerald Green',
    swatchBg: 'bg-emerald-600',
    primaryButton: 'bg-emerald-600 hover:bg-emerald-700 text-white',
    activeNav: 'bg-emerald-600 text-white shadow-sm',
    activeTab: 'bg-emerald-600 text-white border-emerald-600',
    badge: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
    ring: 'focus:ring-emerald-500',
    barHex: '#059669',
    gradientHeader: 'from-emerald-600 via-teal-600 to-blue-600',
  },
  violet: {
    id: 'violet',
    label: 'Violet',
    swatchBg: 'bg-violet-600',
    primaryButton: 'bg-violet-600 hover:bg-violet-700 text-white',
    activeNav: 'bg-violet-600 text-white shadow-sm',
    activeTab: 'bg-violet-600 text-white border-violet-600',
    badge: 'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/60 dark:text-violet-300 dark:border-violet-800',
    ring: 'focus:ring-violet-500',
    barHex: '#7c3aed',
    gradientHeader: 'from-violet-600 via-blue-600 to-teal-600',
  },
  orange: {
    id: 'orange',
    label: 'Orange',
    swatchBg: 'bg-orange-600',
    primaryButton: 'bg-orange-600 hover:bg-orange-700 text-white',
    activeNav: 'bg-orange-600 text-white shadow-sm',
    activeTab: 'bg-orange-600 text-white border-orange-600',
    badge: 'bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/60 dark:text-orange-300 dark:border-orange-800',
    ring: 'focus:ring-orange-500',
    barHex: '#ea580c',
    gradientHeader: 'from-orange-500 via-amber-600 to-blue-600',
  },
  amber: {
    id: 'amber',
    label: 'Warm Amber',
    swatchBg: 'bg-amber-600',
    primaryButton: 'bg-amber-600 hover:bg-amber-700 text-white',
    activeNav: 'bg-amber-600 text-white shadow-sm',
    activeTab: 'bg-amber-600 text-white border-amber-600',
    badge: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
    ring: 'focus:ring-amber-500',
    barHex: '#d97706',
    gradientHeader: 'from-amber-600 via-orange-600 to-blue-600',
  },
};

export function getAccentTheme(accent?: AccentColor): AccentThemeTokens {
  return ACCENT_THEME_MAP[accent || DEFAULT_APP_SETTINGS.appearance.accentColor] || ACCENT_THEME_MAP.royal_blue;
}

export function getCardSurfaceClass(appearance: CardAppearance, density: DashboardDensity): string {
  const padding = density === 'compact' ? 'p-3.5' : 'p-5';
  if (appearance === 'elevated') {
    return `bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-xl shadow-md shadow-slate-200/60 dark:shadow-black/30 ${padding}`;
  }
  if (appearance === 'soft') {
    return `bg-slate-50/90 dark:bg-slate-900/90 border border-slate-200/70 dark:border-slate-800 rounded-xl ${padding}`;
  }
  return `bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl ${padding}`;
}

export function cloneAppSettings(settings: AppSettings): AppSettings {
  return {
    ...settings,
    appearance: {
      ...settings.appearance,
      visibleCards: { ...settings.appearance.visibleCards },
    },
    regional: { ...settings.regional },
    invoice: {
      ...settings.invoice,
      optionalFields: { ...settings.invoice.optionalFields },
    },
    inventory: { ...settings.inventory },
    representativePermissions: { ...settings.representativePermissions },
    preferences: { ...settings.preferences },
  };
}

export function mergeAppSettings(partial?: Partial<AppSettings> | null): AppSettings {
  const base = cloneAppSettings(DEFAULT_APP_SETTINGS);
  if (!partial || typeof partial !== 'object') return base;

  const pApp = partial.appearance;
  if (pApp && typeof pApp === 'object') {
    base.appearance = {
      ...base.appearance,
      ...pApp,
      visibleCards: {
        ...base.appearance.visibleCards,
        ...(pApp.visibleCards || {}),
      },
    };
  }

  if (partial.regional && typeof partial.regional === 'object') {
    base.regional = { ...base.regional, ...partial.regional };
  }

  if (partial.invoice && typeof partial.invoice === 'object') {
    base.invoice = {
      ...base.invoice,
      ...partial.invoice,
      optionalFields: {
        ...base.invoice.optionalFields,
        ...(partial.invoice.optionalFields || {}),
      },
    };
  }

  if (partial.inventory && typeof partial.inventory === 'object') {
    base.inventory = { ...base.inventory, ...partial.inventory };
  }

  if (partial.representativePermissions && typeof partial.representativePermissions === 'object') {
    base.representativePermissions = {
      ...base.representativePermissions,
      ...partial.representativePermissions,
    };
  }

  if (partial.preferences && typeof partial.preferences === 'object') {
    base.preferences = { ...base.preferences, ...partial.preferences };
  }

  if (typeof partial.updatedBy === 'string') {
    base.updatedBy = partial.updatedBy;
  }
  if (partial.updatedAt !== undefined) {
    base.updatedAt = partial.updatedAt;
  }
  return base;
}

const VALID_THEMES: ThemeMode[] = ['light', 'dark', 'system'];
const VALID_ACCENTS: AccentColor[] = ['royal_blue', 'teal', 'emerald', 'violet', 'orange', 'amber'];
const VALID_CARD_APPEARANCES: CardAppearance[] = ['bordered', 'elevated', 'soft'];
const VALID_DENSITIES: DashboardDensity[] = ['comfortable', 'compact'];
const VALID_PERIODS: ChartPeriod[] = ['daily', 'weekly', 'monthly'];
const VALID_LANGUAGES: AppLanguage[] = ['en', 'ur'];
const VALID_DATE_FORMATS: DateFormatOption[] = ['DD-MM-YYYY', 'YYYY-MM-DD', 'DD/MM/YYYY'];
const VALID_TIME_FORMATS: TimeFormatOption[] = ['12h', '24h'];
const VALID_LAYOUTS: InvoicePrintLayout[] = ['a4', 'thermal'];
const VALID_PAYMENTS: PaymentMethod[] = ['Cash', 'Bank/JazzCash', 'Credit'];
const VALID_UNITS: StockUnitOption[] = ['pcs', 'box', 'set', 'dozen', 'kg'];

export function isValidSafeLogoUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return true;
  if (/^https:\/\/[^\s<>'"]{4,390}$/i.test(trimmed)) return true;
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[a-zA-Z0-9+/=]{16,15900}$/i.test(trimmed)) {
    return true;
  }
  return false;
}

export function sanitizeInvoicePrefix(raw: string, fallback: string): string {
  const cleaned = raw.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 10);
  return cleaned.length >= 2 ? cleaned : fallback;
}

export function validateAndNormalizeAppSettings(input: Partial<AppSettings>): AppSettings {
  const merged = mergeAppSettings(input);

  const logoTrimmed = (merged.invoice.logoUrl || '').trim();
  if (!isValidSafeLogoUrl(logoTrimmed)) {
    throw new Error(
      'Invoice logo must be empty, a valid https:// image URL, or a PNG/JPEG/WEBP image under 12KB.'
    );
  }

  const businessName = cleanStr(merged.invoice.businessName, 120);
  if (!businessName) {
    throw new Error('Business name on invoices cannot be empty.');
  }

  const reorderRaw = Number(merged.inventory.defaultReorderLevel);
  if (!Number.isFinite(reorderRaw) || reorderRaw < 0 || reorderRaw > 100000) {
    throw new Error('Default minimum stock alert level must be between 0 and 100,000.');
  }

  const normalized: AppSettings = {
    settingsId: SETTINGS_DOC_ID,
    hubId: HUB_ID,
    appearance: {
      theme: VALID_THEMES.includes(merged.appearance.theme) ? merged.appearance.theme : 'light',
      accentColor: VALID_ACCENTS.includes(merged.appearance.accentColor)
        ? merged.appearance.accentColor
        : 'royal_blue',
      cardAppearance: VALID_CARD_APPEARANCES.includes(merged.appearance.cardAppearance)
        ? merged.appearance.cardAppearance
        : 'bordered',
      density: VALID_DENSITIES.includes(merged.appearance.density)
        ? merged.appearance.density
        : 'comfortable',
      showCharts: Boolean(merged.appearance.showCharts),
      salesChartPeriod: VALID_PERIODS.includes(merged.appearance.salesChartPeriod)
        ? merged.appearance.salesChartPeriod
        : 'daily',
      profitChartPeriod: VALID_PERIODS.includes(merged.appearance.profitChartPeriod)
        ? merged.appearance.profitChartPeriod
        : 'daily',
      visibleCards: {
        todaysSales: Boolean(merged.appearance.visibleCards.todaysSales),
        customerReceivables: Boolean(merged.appearance.visibleCards.customerReceivables),
        vendorPayables: Boolean(merged.appearance.visibleCards.vendorPayables),
        lowStockAndSync: Boolean(merged.appearance.visibleCards.lowStockAndSync),
        recentInvoices: Boolean(merged.appearance.visibleCards.recentInvoices),
        reorderWatchlist: Boolean(merged.appearance.visibleCards.reorderWatchlist),
        salesChart: Boolean(merged.appearance.visibleCards.salesChart),
        profitChart: Boolean(merged.appearance.visibleCards.profitChart),
      },
    },
    regional: {
      language: VALID_LANGUAGES.includes(merged.regional.language) ? merged.regional.language : 'en',
      currencyCode: 'PKR',
      currencySymbol: cleanStr(merged.regional.currencySymbol || 'Rs.', 8) || 'Rs.',
      useThousandGrouping: Boolean(merged.regional.useThousandGrouping),
      decimalPlaces: merged.regional.decimalPlaces === 2 ? 2 : 0,
      dateFormat: VALID_DATE_FORMATS.includes(merged.regional.dateFormat)
        ? merged.regional.dateFormat
        : 'DD-MM-YYYY',
      timeFormat: VALID_TIME_FORMATS.includes(merged.regional.timeFormat)
        ? merged.regional.timeFormat
        : '12h',
      timezone: cleanStr(merged.regional.timezone || 'Asia/Karachi', 60) || 'Asia/Karachi',
    },
    invoice: {
      businessName,
      shopAddress: cleanStr(merged.invoice.shopAddress, 180) || 'Gujranwala, Pakistan',
      businessPhone: cleanStr(merged.invoice.businessPhone, 40),
      logoUrl: logoTrimmed,
      footerMessage:
        cleanStr(merged.invoice.footerMessage, 200) || 'Thank you for choosing Yahya Hardware!',
      salePrefix: sanitizeInvoicePrefix(merged.invoice.salePrefix, 'INV'),
      purchasePrefix: sanitizeInvoicePrefix(merged.invoice.purchasePrefix, 'PUR'),
      returnPrefix: sanitizeInvoicePrefix(merged.invoice.returnPrefix, 'RET'),
      defaultPrintLayout: VALID_LAYOUTS.includes(merged.invoice.defaultPrintLayout)
        ? merged.invoice.defaultPrintLayout
        : 'a4',
      defaultPaymentMethod: VALID_PAYMENTS.includes(merged.invoice.defaultPaymentMethod)
        ? merged.invoice.defaultPaymentMethod
        : 'Cash',
      defaultNotes: cleanStr(merged.invoice.defaultNotes, 240),
      optionalFields: {
        showPartyPhone: Boolean(merged.invoice.optionalFields.showPartyPhone),
        showPartyCity: Boolean(merged.invoice.optionalFields.showPartyCity),
        showStaffName: Boolean(merged.invoice.optionalFields.showStaffName),
        showItemSku: Boolean(merged.invoice.optionalFields.showItemSku),
        showDiscountLine: Boolean(merged.invoice.optionalFields.showDiscountLine),
        showKhataBalance: Boolean(merged.invoice.optionalFields.showKhataBalance),
        showNotes: Boolean(merged.invoice.optionalFields.showNotes),
        showSignatureFooter: Boolean(merged.invoice.optionalFields.showSignatureFooter),
      },
    },
    inventory: {
      defaultReorderLevel: Math.round(reorderRaw),
      enableLowStockAlerts: Boolean(merged.inventory.enableLowStockAlerts),
      defaultUnit: VALID_UNITS.includes(merged.inventory.defaultUnit)
        ? merged.inventory.defaultUnit
        : 'pcs',
      enableStockWarnings: Boolean(merged.inventory.enableStockWarnings),
      allowNegativeStockSales: Boolean(merged.inventory.allowNegativeStockSales),
      enablePhysicalStockAdjustment: Boolean(merged.inventory.enablePhysicalStockAdjustment),
      showInventoryValueOnDashboard: Boolean(merged.inventory.showInventoryValueOnDashboard),
      showItemWiseStockQty: Boolean(merged.inventory.showItemWiseStockQty),
    },
    representativePermissions: {
      createSalesInvoices: Boolean(merged.representativePermissions.createSalesInvoices),
      createPurchaseEntries: Boolean(merged.representativePermissions.createPurchaseEntries),
      manageProducts: Boolean(merged.representativePermissions.manageProducts),
      viewInventory: Boolean(merged.representativePermissions.viewInventory),
      createCustomerPayments: Boolean(merged.representativePermissions.createCustomerPayments),
      createVendorPayments: Boolean(merged.representativePermissions.createVendorPayments),
      editPermittedTransactions: Boolean(merged.representativePermissions.editPermittedTransactions),
      viewLedgers: Boolean(merged.representativePermissions.viewLedgers),
    },
    preferences: {
      confirmBeforeDelete: Boolean(merged.preferences.confirmBeforeDelete),
      confirmBeforeVoidInvoice: Boolean(merged.preferences.confirmBeforeVoidInvoice),
      confirmBeforeStockAdjustment: Boolean(merged.preferences.confirmBeforeStockAdjustment),
      showSuccessMessages: Boolean(merged.preferences.showSuccessMessages),
      enableSoundNotifications: Boolean(merged.preferences.enableSoundNotifications),
      enableLowStockNotifications: Boolean(merged.preferences.enableLowStockNotifications),
    },
    updatedBy: cleanStr(merged.updatedBy || '', 128),
  };

  return normalized;
}

export function resetAppearancePreferences(current: AppSettings): AppSettings {
  const next = cloneAppSettings(current);
  next.appearance = cloneAppSettings(DEFAULT_APP_SETTINGS).appearance;
  return next;
}

export function resetAllSettingsToDefault(current?: AppSettings): AppSettings {
  const next = cloneAppSettings(DEFAULT_APP_SETTINGS);
  if (current?.updatedBy) {
    next.updatedBy = current.updatedBy;
  }
  return next;
}

export function hasRepresentativePermission(
  settings: AppSettings | undefined,
  role: UserRole,
  permissionKey: RepresentativePermissionKey
): boolean {
  if (isOwnerRole(role)) return true;
  if (!isRepresentativeRole(role)) return false;
  if (!settings) return DEFAULT_REPRESENTATIVE_PERMISSIONS[permissionKey];
  return Boolean(settings.representativePermissions[permissionKey]);
}

export function canAccessOwnerOnlySetting(role: UserRole): boolean {
  return isOwnerRole(role);
}

export function formatDisplayCurrency(amount: number, settings?: AppSettings): string {
  const num = Number(amount) || 0;
  const regional = settings?.regional || DEFAULT_APP_SETTINGS.regional;
  const symbol = regional.currencySymbol || 'Rs.';
  const decimals = regional.decimalPlaces === 2 ? 2 : 0;
  const abs = Math.abs(decimals === 0 ? Math.round(num) : round2(num));
  const formatted = regional.useThousandGrouping
    ? abs.toLocaleString('en-PK', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      })
    : decimals === 2
    ? abs.toFixed(2)
    : String(abs);

  const prefix = symbol.endsWith('.') ? `${symbol} ` : `${symbol} `;
  return num < 0 ? `-${prefix}${formatted}` : `${prefix}${formatted}`;
}

export function formatDisplayDate(isoDate: string, settings?: AppSettings): string {
  const clean = (isoDate || '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);
  if (!match) return clean || '—';
  const [, yyyy, mm, dd] = match;
  const fmt = settings?.regional?.dateFormat || DEFAULT_APP_SETTINGS.regional.dateFormat;
  if (fmt === 'YYYY-MM-DD') return `${yyyy}-${mm}-${dd}`;
  if (fmt === 'DD/MM/YYYY') return `${dd}/${mm}/${yyyy}`;
  return `${dd}-${mm}-${yyyy}`;
}

export function formatDisplayTime(dateOrMs: number | Date | null | undefined, settings?: AppSettings): string {
  if (!dateOrMs) return 'Never';
  const dateObj = dateOrMs instanceof Date ? dateOrMs : new Date(dateOrMs);
  if (Number.isNaN(dateObj.getTime())) return '—';
  const timeFormat = settings?.regional?.timeFormat || DEFAULT_APP_SETTINGS.regional.timeFormat;
  const timezone = settings?.regional?.timezone || DEFAULT_APP_SETTINGS.regional.timezone;
  try {
    return new Intl.DateTimeFormat('en-PK', {
      hour: '2-digit',
      minute: '2-digit',
      second: undefined,
      hour12: timeFormat === '12h',
      timeZone: timezone,
    }).format(dateObj);
  } catch {
    return dateObj.toLocaleTimeString('en-PK', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: timeFormat === '12h',
    });
  }
}

export function getInvoicePrefixForType(type: InvoiceType, settings?: AppSettings): string {
  const invSettings = settings?.invoice || DEFAULT_APP_SETTINGS.invoice;
  if (type === 'SALE') return sanitizeInvoicePrefix(invSettings.salePrefix, 'INV');
  if (type === 'PURCHASE') return sanitizeInvoicePrefix(invSettings.purchasePrefix, 'PUR');
  return sanitizeInvoicePrefix(invSettings.returnPrefix, 'RET');
}

export interface StockValidationResult {
  warnings: string[];
  blockingErrors: string[];
}

export function validateSaleStockAvailability(params: {
  invoiceType: InvoiceType;
  items: Array<{ productId: string; qty: number }>;
  productsMap: Map<string, Product>;
  settings?: AppSettings;
}): StockValidationResult {
  const { invoiceType, items, productsMap, settings } = params;
  if (invoiceType !== 'SALE') {
    return { warnings: [], blockingErrors: [] };
  }

  const inventoryCfg = settings?.inventory || DEFAULT_APP_SETTINGS.inventory;
  const qtyByProduct = new Map<string, number>();
  for (const item of items) {
    if (!item.productId || item.qty <= 0) continue;
    qtyByProduct.set(item.productId, round2((qtyByProduct.get(item.productId) || 0) + item.qty));
  }

  const warnings: string[] = [];
  const blockingErrors: string[] = [];

  for (const [productId, requestedQty] of qtyByProduct.entries()) {
    const product = productsMap.get(productId);
    if (!product) continue;
    if (requestedQty > product.stockQty) {
      const msg = `${product.sku} (${product.name}) requested ${requestedQty} ${product.unit} exceeds available stock (${product.stockQty} ${product.unit}).`;
      if (!inventoryCfg.allowNegativeStockSales) {
        blockingErrors.push(msg);
      } else if (inventoryCfg.enableStockWarnings) {
        warnings.push(msg);
      }
    }
  }

  return { warnings, blockingErrors };
}

export interface DashboardChartPoint {
  key: string;
  label: string;
  sales: number;
  profit: number;
}

function getBucketKeyAndLabel(isoDate: string, period: ChartPeriod): { key: string; label: string } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
    return { key: isoDate, label: isoDate };
  }
  if (period === 'monthly') {
    return { key: isoDate.slice(0, 7), label: isoDate.slice(0, 7) };
  }
  if (period === 'weekly') {
    const [y, m, d] = isoDate.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    const day = dt.getUTCDay();
    const diffToMonday = day === 0 ? -6 : 1 - day;
    dt.setUTCDate(dt.getUTCDate() + diffToMonday);
    const wy = dt.getUTCFullYear();
    const wm = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const wd = String(dt.getUTCDate()).padStart(2, '0');
    const wk = `${wy}-${wm}-${wd}`;
    return { key: wk, label: `Wk ${wd}/${wm}` };
  }
  return { key: isoDate, label: `${isoDate.slice(8, 10)}/${isoDate.slice(5, 7)}` };
}

export function buildDashboardChartSeries(params: {
  invoices: Invoice[];
  expenses: Expense[];
  productCosts: ProductCost[];
  salesPeriod: ChartPeriod;
  profitPeriod: ChartPeriod;
  isOwner: boolean;
}): {
  salesSeries: DashboardChartPoint[];
  profitSeries: DashboardChartPoint[];
} {
  const { invoices, expenses, productCosts, salesPeriod, profitPeriod, isOwner } = params;
  const costMap = new Map<string, number>();
  for (const c of productCosts) {
    costMap.set(c.productId, Number(c.purchasePrice) || 0);
  }

  const buildForPeriod = (period: ChartPeriod): DashboardChartPoint[] => {
    const map = new Map<string, DashboardChartPoint>();

    for (const inv of invoices) {
      if (inv.status === 'voided') continue;
      if (inv.type !== 'SALE' && inv.type !== 'RETURN') continue;

      const { key, label } = getBucketKeyAndLabel(inv.date, period);
      const existing = map.get(key) || { key, label, sales: 0, profit: 0 };
      const sign = inv.type === 'SALE' ? 1 : -1;
      const net = round2(inv.netTotal || 0);
      existing.sales = round2(existing.sales + sign * net);

      if (isOwner) {
        let invoiceCogs = 0;
        for (const item of inv.items || []) {
          const unitCost =
            typeof item.costAtSale === 'number' && Number.isFinite(item.costAtSale)
              ? item.costAtSale
              : costMap.get(item.productId) || 0;
          invoiceCogs += unitCost * (Number(item.qty) || 0);
        }
        existing.profit = round2(existing.profit + sign * (net - invoiceCogs));
      }
      map.set(key, existing);
    }

    if (isOwner) {
      for (const exp of expenses) {
        const { key, label } = getBucketKeyAndLabel(exp.date, period);
        const existing = map.get(key) || { key, label, sales: 0, profit: 0 };
        existing.profit = round2(existing.profit - (Number(exp.amount) || 0));
        map.set(key, existing);
      }
    }

    const sorted = Array.from(map.values()).sort((a, b) => a.key.localeCompare(b.key));
    const maxBuckets = period === 'daily' ? 10 : period === 'weekly' ? 8 : 6;
    return sorted.slice(-maxBuckets);
  };

  return {
    salesSeries: buildForPeriod(salesPeriod),
    profitSeries: isOwner ? buildForPeriod(profitPeriod) : [],
  };
}

export const APP_TEXT: Record<
  AppLanguage,
  {
    hubName: string;
    hubSubtitle: string;
    nav: Record<
      | 'overview'
      | 'pos'
      | 'customer_search'
      | 'vendor_portal'
      | 'inventory'
      | 'ledger'
      | 'reports'
      | 'pnl'
      | 'export'
      | 'qb_import'
      | 'staff'
      | 'staff_audit'
      | 'settings',
      string
    >;
    dashboard: {
      todaysSales: string;
      customerReceivables: string;
      vendorPayables: string;
      lowStockAndSync: string;
      recentInvoices: string;
      reorderWatchlist: string;
      salesTrend: string;
      profitTrend: string;
      stockValue: string;
    };
  }
> = {
  en: {
    hubName: 'Yahya Hardware',
    hubSubtitle: 'Gujranwala · Accounting Hub',
    nav: {
      overview: 'Dashboard Overview',
      pos: 'New Invoice / POS',
      customer_search: 'Customer Search',
      vendor_portal: 'Vendor Bills & Payments',
      inventory: 'Inventory',
      ledger: 'Khata Ledger',
      reports: 'Reports & Print',
      pnl: 'Profit & Loss',
      export: 'Data Export',
      qb_import: 'QUICKBOOKS DATA IMPORT',
      staff: 'Users & Staff',
      staff_audit: 'Staff Audit Trail',
      settings: 'Settings & Preferences',
    },
    dashboard: {
      todaysSales: "Today's Sales",
      customerReceivables: 'Customer Receivables',
      vendorPayables: 'Vendor Payables',
      lowStockAndSync: 'Low Stock & Sync Queue',
      recentInvoices: 'Recent Counter Invoices',
      reorderWatchlist: 'Reorder & Low Stock Watchlist',
      salesTrend: 'Sales Overview',
      profitTrend: 'Net Profit Overview (Owner)',
      stockValue: 'Inventory Valuation',
    },
  },
  ur: {
    hubName: 'یحییٰ ہارڈویئر',
    hubSubtitle: 'گوجرانوالہ · اکاؤنٹنگ ہب',
    nav: {
      overview: 'ڈیش بورڈ',
      pos: 'نیا بل / پوائنٹ آف سیل',
      customer_search: 'کسٹمر تلاش',
      vendor_portal: 'سپلائر بل اور ادائیگیاں',
      inventory: 'اسٹاک و انوینٹری',
      ledger: 'کھاتہ لیجر',
      reports: 'رپورٹس اور پرنٹ',
      pnl: 'نفع و نقصان',
      export: 'ڈیٹا ایکسپورٹ',
      qb_import: 'کوئیک بکس ڈیٹا امپورٹ',
      staff: 'اسٹاف اور رولز',
      staff_audit: 'اسٹاف آڈٹ ٹریل',
      settings: 'ترتیبات اور ترجیحات',
    },
    dashboard: {
      todaysSales: 'آج کی فروخت',
      customerReceivables: 'کسٹمرز سے وصولی',
      vendorPayables: 'سپلائرز کے واجبات',
      lowStockAndSync: 'کم اسٹاک اور سنک قطار',
      recentInvoices: 'حالیہ کاؤنٹر بل',
      reorderWatchlist: 'کم اسٹاک انتباہ',
      salesTrend: 'فروخت کا خلاصہ',
      profitTrend: 'خالص منافع کا خلاصہ (مالک)',
      stockValue: 'اسٹاک کی مالیت',
    },
  },
};
