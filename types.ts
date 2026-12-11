export type UserRole = 'owner' | 'representative' | 'pending' | 'manager' | 'cashier';

export function isOwnerRole(role: UserRole): boolean {
  return role === 'owner';
}

export function isRepresentativeRole(role: UserRole): boolean {
  return role === 'representative' || role === 'manager' || role === 'cashier';
}

export function isActiveStaffRole(role: UserRole): boolean {
  return role === 'owner' || isRepresentativeRole(role);
}

export interface UserProfile {
  uid: string;
  name: string;
  email: string;
  role: UserRole;
  active: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type StaffSessionStatus = 'active' | 'ended';

export interface StaffSession {
  sessionId: string;
  hubId: string;
  uid: string;
  userName: string;
  userEmail: string;
  role: Exclude<UserRole, 'pending'>;
  loginDate: string; // YYYY-MM-DD
  deviceLabel: string;
  status: StaffSessionStatus;
  loginAt?: unknown;
  lastSeenAt?: unknown;
  logoutAt?: unknown | null;
}

export type PartyType = 'customer' | 'vendor' | 'both';

export interface Party {
  partyId: string;
  hubId: string;
  name: string;
  urduName: string;
  type: PartyType;
  phone: string;
  city: string;
  openingBalance: number; // + receivable from customer, - payable to vendor
  currentBalance: number;
  creditLimit: number;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
  hasPendingWrites?: boolean;
}

export interface Product {
  productId: string;
  hubId: string;
  sku: string;
  name: string;
  urduAlias: string;
  category: string;
  unit: string;
  primaryVendorId: string;
  salePrice: number;
  stockQty: number;
  reorderLevel: number;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
  hasPendingWrites?: boolean;
}

export interface ProductCost {
  productId: string;
  hubId: string;
  purchasePrice: number;
  lastPurchaseDate: string;
  updatedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type InvoiceType = 'SALE' | 'PURCHASE' | 'RETURN';
export type PaymentMethod = 'Cash' | 'Bank/JazzCash' | 'Credit';

export interface InvoiceItem {
  productId: string;
  sku: string;
  name: string;
  qty: number;
  unit: string;
  unitPrice: number;
  costAtSale: number;
  lineTotal: number;
}

export interface Invoice {
  invoiceId: string;
  hubId: string;
  invoiceNo: string;
  offlineTag: string;
  type: InvoiceType;
  partyId: string;
  partyName: string;
  date: string;
  items: InvoiceItem[];
  subtotal: number;
  discount: number;
  netTotal: number;
  amountPaid: number;
  paymentMethod: PaymentMethod;
  notes: string;
  status: 'active' | 'voided';
  createdBy: string;
  createdByName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
  hasPendingWrites?: boolean;
}

export type LedgerEntryType =
  | 'INVOICE_SALE'
  | 'INVOICE_PURCHASE'
  | 'INVOICE_RETURN'
  | 'PAYMENT_RECEIVED'
  | 'PAYMENT_MADE'
  | 'OPENING';

export interface LedgerEntry {
  entryId: string;
  hubId: string;
  partyId: string;
  partyName: string;
  invoiceId: string;
  invoiceNo: string;
  entryType: LedgerEntryType;
  date: string;
  debit: number;
  credit: number;
  paymentMethod: PaymentMethod | 'Adjustment';
  notes: string;
  createdBy: string;
  createdAt?: unknown;
  hasPendingWrites?: boolean;
}

export type ExpenseCategory =
  | 'Shop Rent'
  | 'Electricity'
  | 'Freight/Bilty'
  | 'Factory Labour'
  | 'Maintenance'
  | 'Other';

export interface Expense {
  expenseId: string;
  hubId: string;
  category: ExpenseCategory;
  amount: number;
  date: string;
  paymentMethod: 'Cash' | 'Bank/JazzCash';
  notes: string;
  createdBy: string;
  createdAt?: unknown;
  hasPendingWrites?: boolean;
}

export interface VoiceParsedItem {
  productId: string;
  spokenName: string;
  qty: number;
  unitPrice: number;
  confidence: string;
}

export interface VoiceParseResult {
  matchedPartyId: string;
  suggestedPartyName: string;
  paymentMethod: PaymentMethod;
  amountPaid: number;
  discount: number;
  interpretationSummary: string;
  items: VoiceParsedItem[];
}

export type StockAdjustmentReason =
  | 'Physical Count'
  | 'Damage / Breakage'
  | 'Theft / Loss'
  | 'Unrecorded Inflow'
  | 'Data Entry Correction'
  | 'Other';

export interface StockAdjustment {
  adjustmentId: string;
  hubId: string;
  productId: string;
  sku: string;
  productName: string;
  date: string;
  systemQtyBefore: number;
  physicalQty: number;
  difference: number;
  stockQtyAfter: number;
  reason: string;
  notes: string;
  createdBy: string;
  createdAt?: unknown;
  hasPendingWrites?: boolean;
}

export type ThemeMode = 'light' | 'dark' | 'system';
export type AccentColor = 'royal_blue' | 'teal' | 'emerald' | 'violet' | 'orange' | 'amber';
export type CardAppearance = 'bordered' | 'elevated' | 'soft';
export type DashboardDensity = 'comfortable' | 'compact';
export type ChartPeriod = 'daily' | 'weekly' | 'monthly';
export type AppLanguage = 'en' | 'ur';
export type DateFormatOption = 'DD-MM-YYYY' | 'YYYY-MM-DD' | 'DD/MM/YYYY';
export type TimeFormatOption = '12h' | '24h';
export type InvoicePrintLayout = 'a4' | 'thermal';
export type StockUnitOption = 'pcs' | 'box' | 'set' | 'dozen' | 'kg';

export interface DashboardCardVisibility {
  todaysSales: boolean;
  customerReceivables: boolean;
  vendorPayables: boolean;
  lowStockAndSync: boolean;
  recentInvoices: boolean;
  reorderWatchlist: boolean;
  salesChart: boolean;
  profitChart: boolean;
}

export interface DashboardAppearanceSettings {
  theme: ThemeMode;
  accentColor: AccentColor;
  cardAppearance: CardAppearance;
  density: DashboardDensity;
  showCharts: boolean;
  salesChartPeriod: ChartPeriod;
  profitChartPeriod: ChartPeriod;
  visibleCards: DashboardCardVisibility;
}

export interface RegionalSettings {
  language: AppLanguage;
  currencyCode: 'PKR';
  currencySymbol: string;
  useThousandGrouping: boolean;
  decimalPlaces: 0 | 2;
  dateFormat: DateFormatOption;
  timeFormat: TimeFormatOption;
  timezone: string;
}

export interface InvoiceOptionalFields {
  showPartyPhone: boolean;
  showPartyCity: boolean;
  showStaffName: boolean;
  showItemSku: boolean;
  showDiscountLine: boolean;
  showKhataBalance: boolean;
  showNotes: boolean;
  showSignatureFooter: boolean;
}

export interface InvoiceSettings {
  businessName: string;
  shopAddress: string;
  businessPhone: string;
  logoUrl: string;
  footerMessage: string;
  salePrefix: string;
  purchasePrefix: string;
  returnPrefix: string;
  defaultPrintLayout: InvoicePrintLayout;
  defaultPaymentMethod: PaymentMethod;
  defaultNotes: string;
  optionalFields: InvoiceOptionalFields;
}

export interface InventorySettings {
  defaultReorderLevel: number;
  enableLowStockAlerts: boolean;
  defaultUnit: StockUnitOption;
  enableStockWarnings: boolean;
  allowNegativeStockSales: boolean;
  enablePhysicalStockAdjustment: boolean;
  showInventoryValueOnDashboard: boolean;
  showItemWiseStockQty: boolean;
}

export type RepresentativePermissionKey =
  | 'createSalesInvoices'
  | 'createPurchaseEntries'
  | 'manageProducts'
  | 'viewInventory'
  | 'createCustomerPayments'
  | 'createVendorPayments'
  | 'editPermittedTransactions'
  | 'viewLedgers';

export type RepresentativePermissions = Record<RepresentativePermissionKey, boolean>;

export interface ApplicationPreferences {
  confirmBeforeDelete: boolean;
  confirmBeforeVoidInvoice: boolean;
  confirmBeforeStockAdjustment: boolean;
  showSuccessMessages: boolean;
  enableSoundNotifications: boolean;
  enableLowStockNotifications: boolean;
}

export interface AppSettings {
  settingsId: string;
  hubId: string;
  appearance: DashboardAppearanceSettings;
  regional: RegionalSettings;
  invoice: InvoiceSettings;
  inventory: InventorySettings;
  representativePermissions: RepresentativePermissions;
  preferences: ApplicationPreferences;
  updatedBy: string;
  updatedAt?: unknown;
}

export const HUB_ID = 'yahya_main';
export const BOOTSTRAPPED_OWNER_EMAIL = 'yahyahardware2025@gmail.com';

