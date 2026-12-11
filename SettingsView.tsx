import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Check,
  CheckCircle2,
  Cloud,
  CloudOff,
  Database,
  Download,
  FileText,
  Globe,
  Info,
  LayoutDashboard,
  Lock,
  Package,
  Palette,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Settings as SettingsIcon,
  ShieldCheck,
  Sliders,
  Upload,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import type {
  AccentColor,
  AppSettings,
  CardAppearance,
  ChartPeriod,
  DashboardDensity,
  DateFormatOption,
  Expense,
  Invoice,
  LedgerEntry,
  Party,
  PaymentMethod,
  Product,
  ProductCost,
  RepresentativePermissionKey,
  StockUnitOption,
  ThemeMode,
  TimeFormatOption,
  UserRole,
} from '../types';
import { isOwnerRole } from '../types';
import {
  ACCENT_THEME_MAP,
  cloneAppSettings,
  formatDisplayCurrency,
  formatDisplayDate,
  formatDisplayTime,
  isValidSafeLogoUrl,
  resetAllSettingsToDefault,
  resetAppearancePreferences,
  validateAndNormalizeAppSettings,
} from '../services/settingsEngine';
import { safePlayNotificationBeep } from '../services/settingsService';
import { exportBusinessBackup, exportInvoicesCSV, todayISO } from '../services/accountingService';

type SettingsCategoryId =
  | 'appearance'
  | 'regional'
  | 'invoice'
  | 'inventory'
  | 'permissions'
  | 'backup'
  | 'preferences';

interface SettingsViewProps {
  userId: string;
  role: UserRole;
  savedSettings: AppSettings;
  onSaveSettings: (nextSettings: AppSettings) => Promise<{ status: 'saved' | 'queued_offline' }>;
  isOffline: boolean;
  pendingSyncCount: number;
  lastSyncMs: number | null;
  onSyncNow: () => Promise<number>;
  onOpenExportCenter: () => void;
  parties: Party[];
  products: Product[];
  productCosts: Record<string, ProductCost>;
  invoices: Invoice[];
  ledgerEntries: LedgerEntry[];
  expenses: Expense[];
}

interface CategoryMeta {
  id: SettingsCategoryId;
  title: string;
  titleUr: string;
  description: string;
  icon: React.FC<{ className?: string }>;
  badgeClass: string;
  iconBg: string;
  keywords: string;
}

const CATEGORIES: CategoryMeta[] = [
  {
    id: 'appearance',
    title: 'Dashboard Appearance',
    titleUr: 'ڈیش بورڈ کی شکل و صورت',
    description: 'Theme, accent colors, card styles, layout density & charts',
    icon: Palette,
    badgeClass: 'text-blue-700 bg-blue-50 border-blue-200 dark:text-blue-300 dark:bg-blue-950/60 dark:border-blue-800',
    iconBg: 'bg-blue-600 text-white',
    keywords: 'theme light dark system accent color royal blue teal emerald violet orange card density chart period',
  },
  {
    id: 'regional',
    title: 'Language & Regional',
    titleUr: 'زبان اور علاقائی ترتیبات',
    description: 'English / Urdu RTL, PKR formatting, dates, time & timezone',
    icon: Globe,
    badgeClass: 'text-teal-700 bg-teal-50 border-teal-200 dark:text-teal-300 dark:bg-teal-950/60 dark:border-teal-800',
    iconBg: 'bg-teal-600 text-white',
    keywords: 'language english urdu rtl currency pkr rs date format dd-mm-yyyy time 12h 24h timezone karachi',
  },
  {
    id: 'invoice',
    title: 'Invoice & Sales',
    titleUr: 'بل اور فروخت کی ترتیبات',
    description: 'Shop header, logo, numbering, print layout & optional fields',
    icon: FileText,
    badgeClass: 'text-emerald-700 bg-emerald-50 border-emerald-200 dark:text-emerald-300 dark:bg-emerald-950/60 dark:border-emerald-800',
    iconBg: 'bg-emerald-600 text-white',
    keywords: 'invoice business name address phone logo footer numbering prefix a4 thermal print payment method notes',
  },
  {
    id: 'inventory',
    title: 'Inventory Preferences',
    titleUr: 'اسٹاک اور انوینٹری',
    description: 'Low stock alerts, negative stock policy, units & adjustments',
    icon: Package,
    badgeClass: 'text-orange-700 bg-orange-50 border-orange-200 dark:text-orange-300 dark:bg-orange-950/60 dark:border-orange-800',
    iconBg: 'bg-orange-600 text-white',
    keywords: 'inventory stock reorder level alert unit negative stock warning adjustment value quantity',
  },
  {
    id: 'permissions',
    title: 'User Permissions',
    titleUr: 'اسٹاف اور اجازت نامے',
    description: 'Representative permissions & permanently protected owner controls',
    icon: ShieldCheck,
    badgeClass: 'text-violet-700 bg-violet-50 border-violet-200 dark:text-violet-300 dark:bg-violet-950/60 dark:border-violet-800',
    iconBg: 'bg-violet-600 text-white',
    keywords: 'permissions representative owner role access sales purchase product inventory ledger payment security',
  },
  {
    id: 'backup',
    title: 'Backup & Sync',
    titleUr: 'بیک اپ اور سنک',
    description: 'Connection status, pending queue, manual sync & exports',
    icon: Database,
    badgeClass: 'text-blue-700 bg-blue-50 border-blue-200 dark:text-blue-300 dark:bg-blue-950/60 dark:border-blue-800',
    iconBg: 'bg-indigo-600 text-white',
    keywords: 'backup sync offline online connection queue export json csv cloud',
  },
  {
    id: 'preferences',
    title: 'App Preferences',
    titleUr: 'ایپ ترجیحات',
    description: 'Confirmations, notifications, sound cues & layout resets',
    icon: Sliders,
    badgeClass: 'text-amber-800 bg-amber-50 border-amber-200 dark:text-amber-300 dark:bg-amber-950/60 dark:border-amber-800',
    iconBg: 'bg-amber-600 text-white',
    keywords: 'confirm delete void stock adjustment toast success sound notification reset default',
  },
];

const ToggleRow: React.FC<{
  label: string;
  description?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}> = ({ label, description, checked, disabled = false, onChange }) => (
  <div className="flex items-center justify-between gap-4 py-3 border-b border-slate-100 dark:border-slate-800 last:border-b-0">
    <div className="min-w-0">
      <div className="text-sm font-medium text-slate-900 dark:text-slate-100">{label}</div>
      {description && (
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
          {description}
        </p>
      )}
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-40 disabled:cursor-not-allowed ${
        checked ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-700'
      }`}
    >
      <span
        className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
          checked ? 'translate-x-5 rtl:-translate-x-5' : 'translate-x-0.5 rtl:-translate-x-0.5'
        }`}
      />
    </button>
  </div>
);

export const SettingsView: React.FC<SettingsViewProps> = ({
  role,
  savedSettings,
  onSaveSettings,
  isOffline,
  pendingSyncCount,
  lastSyncMs,
  onSyncNow,
  onOpenExportCenter,
  parties,
  products,
  productCosts,
  invoices,
  ledgerEntries,
  expenses,
}) => {
  const isOwner = isOwnerRole(role);
  const [activeCategory, setActiveCategory] = useState<SettingsCategoryId>('appearance');
  const [searchQuery, setSearchQuery] = useState('');
  const [draft, setDraft] = useState<AppSettings>(() => cloneAppSettings(savedSettings));
  const [isSaving, setIsSaving] = useState(false);
  const [isSyncingNow, setIsSyncingNow] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [confirmModal, setConfirmModal] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    tone: 'amber' | 'violet' | 'red';
    onConfirm: () => void;
  } | null>(null);

  // Keep draft synced cleanly when savedSettings changes externally (and no unsaved edits exist)
  const savedSerialized = useMemo(() => JSON.stringify(savedSettings), [savedSettings]);
  const draftSerialized = useMemo(() => JSON.stringify(draft), [draft]);
  const hasUnsavedChanges = savedSerialized !== draftSerialized;

  const isUrdu = draft.regional.language === 'ur';

  const visibleCategories = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return CATEGORIES;
    return CATEGORIES.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.titleUr.includes(q) ||
        c.description.toLowerCase().includes(q) ||
        c.keywords.toLowerCase().includes(q)
    );
  }, [searchQuery]);

  const effectiveCategory: SettingsCategoryId = useMemo(() => {
    if (visibleCategories.some((c) => c.id === activeCategory)) return activeCategory;
    return visibleCategories[0]?.id || 'appearance';
  }, [visibleCategories, activeCategory]);

  const handleSave = async () => {
    if (!isOwner) {
      setFeedback({ type: 'err', text: 'Only the Owner can modify shop-wide settings.' });
      return;
    }
    setFeedback(null);
    setIsSaving(true);
    try {
      const normalized = validateAndNormalizeAppSettings(draft);
      const res = await onSaveSettings(normalized);
      setDraft(cloneAppSettings(res.status === 'saved' ? normalized : normalized));
      safePlayNotificationBeep(normalized);
      setFeedback({
        type: 'ok',
        text:
          res.status === 'queued_offline'
            ? 'Settings saved locally and queued in the offline outbox for automatic sync when online.'
            : 'Settings & preferences saved and synced across Yahya Business Hub.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not save settings.',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleCancelUnsaved = () => {
    setDraft(cloneAppSettings(savedSettings));
    setFeedback({ type: 'ok', text: 'Unsaved changes discarded.' });
  };

  const handleLogoFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!/^image\/(png|jpeg|jpg|webp)$/i.test(file.type)) {
      setFeedback({ type: 'err', text: 'Please select a PNG, JPEG, or WEBP image file.' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          const maxDim = 96;
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
          canvas.width = Math.max(16, Math.round(img.width * scale));
          canvas.height = Math.max(16, Math.round(img.height * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) return;
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL('image/png', 0.85);
          if (!isValidSafeLogoUrl(dataUrl)) {
            setFeedback({
              type: 'err',
              text: 'Resized logo exceeded size limit. Please choose a simpler icon.',
            });
            return;
          }
          setDraft((prev) => ({
            ...prev,
            invoice: { ...prev.invoice, logoUrl: dataUrl },
          }));
          setFeedback({ type: 'ok', text: 'Invoice logo attached. Click Save Settings to apply.' });
        } catch {
          setFeedback({ type: 'err', text: 'Could not process selected image.' });
        }
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  };

  const handleSyncClick = async () => {
    setIsSyncingNow(true);
    try {
      const count = await onSyncNow();
      setFeedback({
        type: 'ok',
        text:
          count > 0
            ? `Synchronized ${count} queued item(s) with Cloud Firestore.`
            : 'Everything is already up to date with Cloud Firestore.',
      });
    } catch {
      setFeedback({ type: 'err', text: 'Sync could not complete. Check internet connection.' });
    } finally {
      setIsSyncingNow(false);
    }
  };

  const requestResetAppearance = () => {
    setConfirmModal({
      title: 'Reset Dashboard Appearance?',
      message:
        'This resets theme, accent color, card style, chart periods, and card visibility back to defaults. All business records, invoices, ledgers, and stock quantities remain completely untouched.',
      confirmLabel: 'Reset Appearance',
      tone: 'amber',
      onConfirm: () => {
        setDraft((prev) => resetAppearancePreferences(prev));
        setConfirmModal(null);
        setFeedback({ type: 'ok', text: 'Appearance preview reset to defaults. Click Save Settings to persist.' });
      },
    });
  };

  const requestResetAll = () => {
    setConfirmModal({
      title: 'Reset All Preferences to Default?',
      message:
        'This restores all appearance, language, invoice template, inventory preference, permission, and app behavior settings to factory defaults. Existing business data, Khata balances, stock counts, and historical invoices will NEVER be modified or deleted.',
      confirmLabel: 'Reset Preferences',
      tone: 'red',
      onConfirm: () => {
        setDraft((prev) => resetAllSettingsToDefault(prev));
        setConfirmModal(null);
        setFeedback({ type: 'ok', text: 'All settings restored to default in preview. Click Save Settings to persist.' });
      },
    });
  };

  const toggleRepPermission = (key: RepresentativePermissionKey, label: string, nextVal: boolean) => {
    if (!isOwner) return;
    setConfirmModal({
      title: `${nextVal ? 'Enable' : 'Restrict'} Representative Access?`,
      message: `${
        nextVal ? 'Allow' : 'Restrict'
      } staff Representatives to "${label}". Security rules and server checks enforce this change immediately once saved.`,
      confirmLabel: nextVal ? 'Enable Permission' : 'Restrict Permission',
      tone: 'violet',
      onConfirm: () => {
        setDraft((prev) => ({
          ...prev,
          representativePermissions: {
            ...prev.representativePermissions,
            [key]: nextVal,
          },
        }));
        setConfirmModal(null);
      },
    });
  };

  const accent = ACCENT_THEME_MAP[draft.appearance.accentColor] || ACCENT_THEME_MAP.royal_blue;

  if (!isOwner) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center max-w-xl mx-auto">
        <div className="w-12 h-12 rounded-xl bg-violet-50 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300 flex items-center justify-center mx-auto mb-3">
          <Lock className="w-6 h-6" />
        </div>
        <h3 className="text-base font-bold text-slate-900 dark:text-white">
          Owner Access Required
        </h3>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5">
          Application settings, representative permissions, invoice templates, and backup controls are strictly protected for the shop Owner.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Colorful Hero Banner */}
      <div className={`rounded-2xl bg-gradient-to-r ${accent.gradientHeader} p-5 sm:p-6 text-white shadow-sm`}>
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-white/15 backdrop-blur flex items-center justify-center shrink-0">
              <SettingsIcon className="w-6 h-6 text-white" />
            </div>
            <div>
              <h2 className="text-lg sm:text-xl font-bold tracking-tight">
                {isUrdu ? 'ترتیبات اور ترجیحات · Yahya Business Hub' : 'Settings & Preferences'}
              </h2>
              <p className="text-xs sm:text-sm text-white/85 mt-0.5">
                {isUrdu
                  ? 'دکان کی تھیم، زبان، بل فارمیٹ، اسٹاک انتباہات اور اسٹاف اجازت نامے ترتیب دیں۔'
                  : 'Customize shop dashboard appearance, regional formatting, invoice layout, inventory behavior & permissions.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {hasUnsavedChanges && (
              <button
                type="button"
                onClick={handleCancelUnsaved}
                disabled={isSaving}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold bg-white/15 hover:bg-white/25 text-white rounded-xl transition-colors min-h-[44px]"
              >
                <X className="w-4 h-4" />
                Cancel Changes
              </button>
            )}
            <button
              type="button"
              onClick={requestResetAll}
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold bg-white/15 hover:bg-white/25 text-white rounded-xl transition-colors min-h-[44px]"
            >
              <RotateCcw className="w-4 h-4" />
              Reset to Default
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={isSaving || !hasUnsavedChanges}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold bg-white text-slate-900 hover:bg-slate-100 disabled:opacity-50 rounded-xl shadow-sm transition-colors min-h-[44px]"
            >
              <Save className="w-4 h-4" />
              {isSaving ? 'Saving...' : hasUnsavedChanges ? 'Save Settings' : 'Saved'}
            </button>
          </div>
        </div>

        {/* Search Field inside Header */}
        <div className="mt-4 relative max-w-md">
          <Search className="w-4 h-4 text-white/70 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search settings (e.g. theme, Urdu, logo, negative stock, permissions)..."
            className="w-full pl-10 pr-9 py-2.5 text-xs sm:text-sm bg-white/15 placeholder:text-white/75 text-white border border-white/25 rounded-xl focus:outline-none focus:bg-white/20"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-white/80 hover:text-white p-1"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Feedback & Unsaved Notice */}
      {hasUnsavedChanges && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200">
          <div className="flex items-center gap-2 font-medium">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>You have unsaved changes. Click <strong>Save Settings</strong> to apply them across your hub.</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCancelUnsaved}
              className="px-3 py-1.5 font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={isSaving}
              className={`px-3 py-1.5 font-semibold rounded-lg ${accent.primaryButton}`}
            >
              Save Now
            </button>
          </div>
        </div>
      )}

      {feedback && (
        <div
          className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-xs font-medium ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-800 text-red-800 dark:text-red-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="p-1 opacity-70 hover:opacity-100"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Responsive Layout: Category Cards + Active Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Category Navigation */}
        <div className="lg:col-span-4 space-y-2.5">
          {visibleCategories.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 text-center text-xs text-slate-500">
              No settings matched "{searchQuery}".
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2.5">
              {visibleCategories.map((cat) => {
                const Icon = cat.icon;
                const active = effectiveCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setActiveCategory(cat.id)}
                    className={`w-full text-left p-3.5 rounded-xl border transition-all flex items-start gap-3 min-h-[68px] ${
                      active
                        ? 'bg-white dark:bg-slate-900 border-blue-500 dark:border-blue-500 ring-2 ring-blue-500/20 shadow-sm'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${cat.iconBg}`}>
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {isUrdu ? cat.titleUr : cat.title}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                        {cat.description}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Active Settings Content Panel */}
        <div className="lg:col-span-8">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-6">
            {/* 2. Dashboard Appearance */}
            {effectiveCategory === 'appearance' && (
              <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
                  <div>
                    <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <Palette className="w-4 h-4 text-blue-600" />
                      Dashboard Appearance
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Appearance updates only change visual presentation and never alter accounting math.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={requestResetAppearance}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reset Appearance
                  </button>
                </div>

                {/* Theme Selector */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                    Dashboard Theme
                  </label>
                  <div className="grid grid-cols-3 gap-2.5">
                    {(
                      [
                        { id: 'light', label: 'Light' },
                        { id: 'dark', label: 'Dark' },
                        { id: 'system', label: 'System' },
                      ] as Array<{ id: ThemeMode; label: string }>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            appearance: { ...prev.appearance, theme: opt.id },
                          }))
                        }
                        className={`px-3 py-2.5 rounded-xl border text-xs font-semibold transition-colors min-h-[44px] ${
                          draft.appearance.theme === opt.id
                            ? accent.activeTab
                            : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Accent Color Swatches */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                    Dashboard Accent Color
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {(Object.keys(ACCENT_THEME_MAP) as AccentColor[]).map((colorId) => {
                      const tok = ACCENT_THEME_MAP[colorId];
                      const selected = draft.appearance.accentColor === colorId;
                      return (
                        <button
                          key={colorId}
                          type="button"
                          onClick={() =>
                            setDraft((prev) => ({
                              ...prev,
                              appearance: { ...prev.appearance, accentColor: colorId },
                            }))
                          }
                          className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl border text-xs font-medium transition-all min-h-[44px] ${
                            selected
                              ? 'border-slate-900 dark:border-white bg-slate-50 dark:bg-slate-800 shadow-sm'
                              : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                          }`}
                        >
                          <span className={`w-4 h-4 rounded-full shrink-0 ${tok.swatchBg}`} />
                          <span className="text-slate-800 dark:text-slate-100">{tok.label}</span>
                          {selected && <Check className="w-3.5 h-3.5 ml-auto text-emerald-600" />}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Card Appearance & Density */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                      Card Appearance
                    </label>
                    <select
                      value={draft.appearance.cardAppearance}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          appearance: {
                            ...prev.appearance,
                            cardAppearance: e.target.value as CardAppearance,
                          },
                        }))
                      }
                      className="w-full px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100"
                    >
                      <option value="bordered">Clean Bordered Cards</option>
                      <option value="elevated">Elevated Shadow Cards</option>
                      <option value="soft">Soft Surface Cards</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                      Dashboard Layout Spacing
                    </label>
                    <select
                      value={draft.appearance.density}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          appearance: {
                            ...prev.appearance,
                            density: e.target.value as DashboardDensity,
                          },
                        }))
                      }
                      className="w-full px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100"
                    >
                      <option value="comfortable">Comfortable Spacing</option>
                      <option value="compact">Compact High-Density</option>
                    </select>
                  </div>
                </div>

                {/* Chart Settings */}
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-4">
                  <ToggleRow
                    label="Show Dashboard Charts"
                    description="Display visual Sales and Net Profit overview charts on the main dashboard."
                    checked={draft.appearance.showCharts}
                    onChange={(val) =>
                      setDraft((prev) => ({
                        ...prev,
                        appearance: { ...prev.appearance, showCharts: val },
                      }))
                    }
                  />

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                        Sales Chart Period
                      </label>
                      <select
                        value={draft.appearance.salesChartPeriod}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            appearance: {
                              ...prev.appearance,
                              salesChartPeriod: e.target.value as ChartPeriod,
                            },
                          }))
                        }
                        className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                      >
                        <option value="daily">Daily</option>
                        <option value="weekly">Weekly</option>
                        <option value="monthly">Monthly</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                        Profit Chart Period (Owner-Only)
                      </label>
                      <select
                        value={draft.appearance.profitChartPeriod}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            appearance: {
                              ...prev.appearance,
                              profitChartPeriod: e.target.value as ChartPeriod,
                            },
                          }))
                        }
                        className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                      >
                        <option value="daily">Daily</option>
                        <option value="weekly">Weekly</option>
                        <option value="monthly">Monthly</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* Visible Dashboard Cards */}
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2 flex items-center gap-1.5">
                    <LayoutDashboard className="w-3.5 h-3.5" />
                    Show or Hide Dashboard Cards
                  </h4>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl px-4">
                    {(
                      [
                        ['todaysSales', "Today's Sales Card", 'Counter sales summary and active invoice count'],
                        ['customerReceivables', 'Customer Receivables Card', 'Total customer Khata amounts receivable'],
                        ['vendorPayables', 'Vendor Payables Card', 'Supplier amounts payable overview'],
                        ['lowStockAndSync', 'Low Stock & Sync Queue Card', 'Alert count & pending offline queue summary'],
                        ['salesChart', 'Sales Overview Chart', 'Interactive bar chart by Daily / Weekly / Monthly period'],
                        ['profitChart', 'Net Profit Overview Chart (Owner)', 'Owner-only profit trend chart'],
                        ['recentInvoices', 'Recent Counter Invoices Table', 'Quick access to latest counter receipts'],
                        ['reorderWatchlist', 'Reorder & Low Stock Watchlist', 'Items currently at or below reorder threshold'],
                      ] as const
                    ).map(([key, label, desc]) => (
                      <ToggleRow
                        key={key}
                        label={label}
                        description={desc}
                        checked={draft.appearance.visibleCards[key]}
                        onChange={(val) =>
                          setDraft((prev) => ({
                            ...prev,
                            appearance: {
                              ...prev.appearance,
                              visibleCards: {
                                ...prev.appearance.visibleCards,
                                [key]: val,
                              },
                            },
                          }))
                        }
                      />
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* 3. Language & Regional */}
            {effectiveCategory === 'regional' && (
              <div className="space-y-6">
                <div className="border-b border-slate-100 dark:border-slate-800 pb-4">
                  <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Globe className="w-4 h-4 text-teal-600" />
                    Language & Regional Preferences
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Regional display settings only affect presentation and never alter stored ISO dates or numbers.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Interface Language
                    </label>
                    <select
                      value={draft.regional.language}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          regional: {
                            ...prev.regional,
                            language: e.target.value as 'en' | 'ur',
                          },
                        }))
                      }
                      className="w-full px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100"
                    >
                      <option value="en">English (LTR)</option>
                      <option value="ur">اردو — Urdu (RTL Layout)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Currency Display Symbol (PKR)
                    </label>
                    <select
                      value={draft.regional.currencySymbol}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          regional: { ...prev.regional, currencySymbol: e.target.value },
                        }))
                      }
                      className="w-full px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100"
                    >
                      <option value="Rs.">Rs. (PKR)</option>
                      <option value="Rs">Rs (PKR)</option>
                      <option value="PKR">PKR</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Date Display Format
                    </label>
                    <select
                      value={draft.regional.dateFormat}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          regional: {
                            ...prev.regional,
                            dateFormat: e.target.value as DateFormatOption,
                          },
                        }))
                      }
                      className="w-full px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100"
                    >
                      <option value="DD-MM-YYYY">DD-MM-YYYY (Recommended for Pakistan)</option>
                      <option value="DD/MM/YYYY">DD/MM/YYYY</option>
                      <option value="YYYY-MM-DD">YYYY-MM-DD (ISO)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Time Format
                    </label>
                    <select
                      value={draft.regional.timeFormat}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          regional: {
                            ...prev.regional,
                            timeFormat: e.target.value as TimeFormatOption,
                          },
                        }))
                      }
                      className="w-full px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100"
                    >
                      <option value="12h">12-Hour (AM / PM)</option>
                      <option value="24h">24-Hour</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Decimal Precision
                    </label>
                    <select
                      value={draft.regional.decimalPlaces}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          regional: {
                            ...prev.regional,
                            decimalPlaces: Number(e.target.value) === 2 ? 2 : 0,
                          },
                        }))
                      }
                      className="w-full px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100"
                    >
                      <option value={0}>Whole Rupees (e.g. Rs. 12,500)</option>
                      <option value={2}>Two Decimals (e.g. Rs. 12,500.00)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Timezone
                    </label>
                    <select
                      value={draft.regional.timezone}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          regional: { ...prev.regional, timezone: e.target.value },
                        }))
                      }
                      className="w-full px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100"
                    >
                      <option value="Asia/Karachi">Asia/Karachi (PKT · UTC+5)</option>
                      <option value="Asia/Dubai">Asia/Dubai (GST · UTC+4)</option>
                      <option value="UTC">UTC</option>
                    </select>
                  </div>
                </div>

                <ToggleRow
                  label="Group Numbers with Commas (12,500)"
                  description="Formats large PKR amounts with thousand separators across dashboards and PDFs."
                  checked={draft.regional.useThousandGrouping}
                  onChange={(val) =>
                    setDraft((prev) => ({
                      ...prev,
                      regional: { ...prev.regional, useThousandGrouping: val },
                    }))
                  }
                />

                {/* Preview Card */}
                <div className="p-4 rounded-xl bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800">
                  <div className="text-xs font-semibold text-teal-800 dark:text-teal-300 mb-2">
                    Live Regional Display Preview
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <div className="bg-white dark:bg-slate-900 rounded-lg p-2.5 border border-teal-100 dark:border-teal-900">
                      <div className="text-slate-500">Currency</div>
                      <div className="font-mono font-bold text-slate-900 dark:text-white mt-0.5">
                        {formatDisplayCurrency(45250, draft)}
                      </div>
                    </div>
                    <div className="bg-white dark:bg-slate-900 rounded-lg p-2.5 border border-teal-100 dark:border-teal-900">
                      <div className="text-slate-500">Date</div>
                      <div className="font-mono font-bold text-slate-900 dark:text-white mt-0.5">
                        {formatDisplayDate(todayISO(), draft)}
                      </div>
                    </div>
                    <div className="bg-white dark:bg-slate-900 rounded-lg p-2.5 border border-teal-100 dark:border-teal-900">
                      <div className="text-slate-500">Time ({draft.regional.timezone})</div>
                      <div className="font-mono font-bold text-slate-900 dark:text-white mt-0.5">
                        {formatDisplayTime(Date.now(), draft)}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* 4. Invoice & Sales Settings */}
            {effectiveCategory === 'invoice' && (
              <div className="space-y-6">
                <div className="border-b border-slate-100 dark:border-slate-800 pb-4">
                  <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <FileText className="w-4 h-4 text-emerald-600" />
                    Invoice & Sales Settings
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Applies to newly generated invoices and print receipts without modifying any previously issued invoice records.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Business Name on Invoices *
                    </label>
                    <input
                      type="text"
                      maxLength={120}
                      value={draft.invoice.businessName}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          invoice: { ...prev.invoice, businessName: e.target.value },
                        }))
                      }
                      className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Business Phone Number
                    </label>
                    <input
                      type="text"
                      maxLength={40}
                      value={draft.invoice.businessPhone}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          invoice: { ...prev.invoice, businessPhone: e.target.value },
                        }))
                      }
                      placeholder="+92 300 0000000"
                      className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Shop Address
                    </label>
                    <input
                      type="text"
                      maxLength={180}
                      value={draft.invoice.shopAddress}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          invoice: { ...prev.invoice, shopAddress: e.target.value },
                        }))
                      }
                      placeholder="Shop address in Gujranwala, Pakistan"
                      className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Invoice Footer Message
                    </label>
                    <input
                      type="text"
                      maxLength={200}
                      value={draft.invoice.footerMessage}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          invoice: { ...prev.invoice, footerMessage: e.target.value },
                        }))
                      }
                      className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>

                {/* Safe Logo Upload / URL */}
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        Invoice Logo (Optional)
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Upload a small shop emblem (PNG/JPEG/WEBP, resized automatically) or enter a secure https:// image URL.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg cursor-pointer hover:bg-slate-100 text-slate-700 dark:text-slate-200">
                        <Upload className="w-3.5 h-3.5" />
                        Upload Image
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={handleLogoFileUpload}
                          className="hidden"
                        />
                      </label>
                      {draft.invoice.logoUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            setDraft((prev) => ({
                              ...prev,
                              invoice: { ...prev.invoice, logoUrl: '' },
                            }))
                          }
                          className="px-2.5 py-2 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                  <input
                    type="text"
                    value={draft.invoice.logoUrl.startsWith('data:image/') ? '' : draft.invoice.logoUrl}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        invoice: { ...prev.invoice, logoUrl: e.target.value },
                      }))
                    }
                    placeholder={
                      draft.invoice.logoUrl.startsWith('data:image/')
                        ? 'Uploaded raster logo attached cleanly'
                        : 'https://example.com/logo.png (optional)'
                    }
                    className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                  {draft.invoice.logoUrl && isValidSafeLogoUrl(draft.invoice.logoUrl) && (
                    <div className="flex items-center gap-3 pt-1">
                      <img
                        src={draft.invoice.logoUrl}
                        alt="Shop Logo Preview"
                        className="w-12 h-12 object-contain rounded-lg border border-slate-200 bg-white p-1"
                      />
                      <span className="text-[11px] text-emerald-700 dark:text-emerald-300 font-medium">
                        Logo validated for A4 invoices & receipts.
                      </span>
                    </div>
                  )}
                </div>

                {/* Numbering & Defaults */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Sale Prefix
                    </label>
                    <input
                      type="text"
                      maxLength={10}
                      value={draft.invoice.salePrefix}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          invoice: { ...prev.invoice, salePrefix: e.target.value.toUpperCase() },
                        }))
                      }
                      className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Purchase Prefix
                    </label>
                    <input
                      type="text"
                      maxLength={10}
                      value={draft.invoice.purchasePrefix}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          invoice: { ...prev.invoice, purchasePrefix: e.target.value.toUpperCase() },
                        }))
                      }
                      className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Return Prefix
                    </label>
                    <input
                      type="text"
                      maxLength={10}
                      value={draft.invoice.returnPrefix}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          invoice: { ...prev.invoice, returnPrefix: e.target.value.toUpperCase() },
                        }))
                      }
                      className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Default Print Layout
                    </label>
                    <select
                      value={draft.invoice.defaultPrintLayout}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          invoice: {
                            ...prev.invoice,
                            defaultPrintLayout: e.target.value as 'a4' | 'thermal',
                          },
                        }))
                      }
                      className="w-full px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100"
                    >
                      <option value="a4">Standard A4 Invoice</option>
                      <option value="thermal">80mm Thermal POS Slip</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Default Payment Method
                    </label>
                    <select
                      value={draft.invoice.defaultPaymentMethod}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          invoice: {
                            ...prev.invoice,
                            defaultPaymentMethod: e.target.value as PaymentMethod,
                          },
                        }))
                      }
                      className="w-full px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100"
                    >
                      <option value="Cash">Cash</option>
                      <option value="Bank/JazzCash">Bank / JazzCash</option>
                      <option value="Credit">Credit (Khata / Udhar)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Default Invoice Notes
                    </label>
                    <input
                      type="text"
                      maxLength={240}
                      value={draft.invoice.defaultNotes}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          invoice: { ...prev.invoice, defaultNotes: e.target.value },
                        }))
                      }
                      placeholder="e.g. Goods checked at counter"
                      className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>

                {/* Optional Invoice Fields */}
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                    Show or Hide Optional Invoice Fields
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl px-4">
                    {(
                      [
                        ['showPartyPhone', 'Customer / Vendor Phone'],
                        ['showPartyCity', 'Customer / Vendor City'],
                        ['showStaffName', 'Prepared By (Staff Name)'],
                        ['showItemSku', 'Item SKU Codes'],
                        ['showDiscountLine', 'Discount Line'],
                        ['showKhataBalance', 'Balance to Khata Line'],
                        ['showNotes', 'Remarks / Bilty Notes'],
                        ['showSignatureFooter', 'Signature Lines on A4'],
                      ] as const
                    ).map(([key, label]) => (
                      <ToggleRow
                        key={key}
                        label={label}
                        checked={draft.invoice.optionalFields[key]}
                        onChange={(val) =>
                          setDraft((prev) => ({
                            ...prev,
                            invoice: {
                              ...prev.invoice,
                              optionalFields: {
                                ...prev.invoice.optionalFields,
                                [key]: val,
                              },
                            },
                          }))
                        }
                      />
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* 5. Inventory Settings */}
            {effectiveCategory === 'inventory' && (
              <div className="space-y-6">
                <div className="border-b border-slate-100 dark:border-slate-800 pb-4">
                  <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Package className="w-4 h-4 text-orange-600" />
                    Inventory Settings
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Configure stock warnings, default reorder thresholds, negative stock rules, and inventory visibility. Existing item quantities and costs remain untouched.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Default Minimum Stock Alert Quantity
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={100000}
                      value={draft.inventory.defaultReorderLevel}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          inventory: {
                            ...prev.inventory,
                            defaultReorderLevel: Math.max(0, Math.round(Number(e.target.value) || 0)),
                          },
                        }))
                      }
                      className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100"
                    />
                    <p className="text-[11px] text-slate-500 mt-1">
                      Pre-filled when creating a new hardware or kitchen SKU.
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Default Stock Display Unit
                    </label>
                    <select
                      value={draft.inventory.defaultUnit}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          inventory: {
                            ...prev.inventory,
                            defaultUnit: e.target.value as StockUnitOption,
                          },
                        }))
                      }
                      className="w-full px-3 py-2.5 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100"
                    >
                      <option value="pcs">pcs (Pieces)</option>
                      <option value="box">box (Boxes)</option>
                      <option value="set">set (Sets)</option>
                      <option value="dozen">dozen (Dozen)</option>
                      <option value="kg">kg (Kilograms)</option>
                    </select>
                  </div>
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl px-4">
                  <ToggleRow
                    label="Enable Low-Stock Alerts"
                    description="Highlight items at or below minimum stock levels across Inventory and Dashboard."
                    checked={draft.inventory.enableLowStockAlerts}
                    onChange={(val) =>
                      setDraft((prev) => ({
                        ...prev,
                        inventory: { ...prev.inventory, enableLowStockAlerts: val },
                      }))
                    }
                  />
                  <ToggleRow
                    label="Enable Stock Quantity Warnings"
                    description="Show a clear alert in the invoice builder when sold quantity exceeds current stock."
                    checked={draft.inventory.enableStockWarnings}
                    onChange={(val) =>
                      setDraft((prev) => ({
                        ...prev,
                        inventory: { ...prev.inventory, enableStockWarnings: val },
                      }))
                    }
                  />
                  <ToggleRow
                    label="Allow Negative Stock Sales"
                    description="When turned OFF, sales invoices cannot be posted if item quantity exceeds available stock."
                    checked={draft.inventory.allowNegativeStockSales}
                    onChange={(val) =>
                      setDraft((prev) => ({
                        ...prev,
                        inventory: { ...prev.inventory, allowNegativeStockSales: val },
                      }))
                    }
                  />
                  <ToggleRow
                    label="Enable Physical Stock Count & Adjustment"
                    description="Allow staff to open the Physical Stock Count / Stock Adjustment workflow in Inventory."
                    checked={draft.inventory.enablePhysicalStockAdjustment}
                    onChange={(val) =>
                      setDraft((prev) => ({
                        ...prev,
                        inventory: { ...prev.inventory, enablePhysicalStockAdjustment: val },
                      }))
                    }
                  />
                  <ToggleRow
                    label="Show Inventory Valuation Card on Dashboard (Owner-Only)"
                    description="Displays total cost-basis shop inventory value card for the Owner."
                    checked={draft.inventory.showInventoryValueOnDashboard}
                    onChange={(val) =>
                      setDraft((prev) => ({
                        ...prev,
                        inventory: { ...prev.inventory, showInventoryValueOnDashboard: val },
                      }))
                    }
                  />
                  <ToggleRow
                    label="Show Item-Wise Stock Quantity"
                    description="Display available stock counts alongside SKUs in invoice item pickers and tables."
                    checked={draft.inventory.showItemWiseStockQty}
                    onChange={(val) =>
                      setDraft((prev) => ({
                        ...prev,
                        inventory: { ...prev.inventory, showItemWiseStockQty: val },
                      }))
                    }
                  />
                </div>
              </div>
            )}

            {/* 6. User & Representative Permissions */}
            {effectiveCategory === 'permissions' && (
              <div className="space-y-6">
                <div className="border-b border-slate-100 dark:border-slate-800 pb-4">
                  <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Users className="w-4 h-4 text-violet-600" />
                    User & Representative Permissions
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Configure what approved Representatives can do. Changes are enforced in UI controls, backend services, and database security rules.
                  </p>
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl px-4">
                  {(
                    [
                      ['createSalesInvoices', 'Allow Representatives to create Sales Invoices & Returns', 'Counter billing and customer sales returns'],
                      ['createPurchaseEntries', 'Allow Representatives to create Purchase Bills', 'Receiving supplier stock bills'],
                      ['manageProducts', 'Allow Representatives to add/edit Products & SKUs', 'Create new hardware/kitchen SKUs and update selling prices'],
                      ['viewInventory', 'Allow Representatives to view Inventory & Stock Alerts', 'Access stock levels, physical count adjustments, and reorder alerts'],
                      ['createCustomerPayments', 'Allow Representatives to record Customer Receipts', 'Receive payments toward customer Khata balances'],
                      ['createVendorPayments', 'Allow Representatives to record Vendor Payments', 'Record payouts toward supplier balances'],
                      ['editPermittedTransactions', 'Allow Representatives to edit permitted Parties & Records', 'Update party names/phones/limits (Voiding invoices remains Owner-only)'],
                      ['viewLedgers', 'Allow Representatives to view Customer & Vendor Khata Ledgers', 'Access Khata ledger statements and balances'],
                    ] as const
                  ).map(([key, label, desc]) => (
                    <ToggleRow
                      key={key}
                      label={label}
                      description={desc}
                      checked={draft.representativePermissions[key]}
                      onChange={(val) => toggleRepPermission(key, label, val)}
                    />
                  ))}
                </div>

                {/* Locked Owner-Only Safeguards */}
                <div className="p-4 rounded-xl bg-violet-50/70 dark:bg-violet-950/30 border border-violet-200 dark:border-violet-800 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-violet-900 dark:text-violet-200 uppercase tracking-wider">
                    <Lock className="w-3.5 h-3.5" />
                    Permanently Owner-Only Protected Controls
                  </div>
                  <p className="text-xs text-violet-900/90 dark:text-violet-200/80 leading-relaxed">
                    Representatives can never gain access to: Profit &amp; Loss (P&amp;L) statements, item margins and confidential purchase cost editing, shop expenses, voiding/deleting invoices, staff user management, data export/backup, or application-wide settings.
                  </p>
                </div>
              </div>
            )}

            {/* 7. Backup & Sync Settings */}
            {effectiveCategory === 'backup' && (
              <div className="space-y-6">
                <div className="border-b border-slate-100 dark:border-slate-800 pb-4">
                  <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Database className="w-4 h-4 text-indigo-600" />
                    Backup & Synchronization
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Monitor connection health, replay queued offline changes safely, and export complete read-only business backups.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                    <div className="text-xs text-slate-500 dark:text-slate-400">Internet & Offline Status</div>
                    <div className="mt-1.5 flex items-center gap-2 text-sm font-bold">
                      {isOffline ? (
                        <>
                          <CloudOff className="w-4 h-4 text-amber-600" />
                          <span className="text-amber-700 dark:text-amber-400">Offline Mode Active</span>
                        </>
                      ) : (
                        <>
                          <Cloud className="w-4 h-4 text-emerald-600" />
                          <span className="text-emerald-700 dark:text-emerald-400">Connected (Online)</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                    <div className="text-xs text-slate-500 dark:text-slate-400">Pending Sync Queue</div>
                    <div className="mt-1.5 text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                      {pendingSyncCount} pending operation(s)
                    </div>
                  </div>

                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                    <div className="text-xs text-slate-500 dark:text-slate-400">Last Successful Sync</div>
                    <div className="mt-1.5 text-sm font-semibold font-mono text-slate-900 dark:text-white">
                      {lastSyncMs
                        ? `${formatDisplayDate(new Date(lastSyncMs).toISOString().slice(0, 10), draft)} · ${formatDisplayTime(lastSyncMs, draft)}`
                        : 'Live Stream Active'}
                    </div>
                  </div>

                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                    <div className="text-xs text-slate-500 dark:text-slate-400">Backup Readiness</div>
                    <div className="mt-1.5 text-sm font-semibold text-emerald-700 dark:text-emerald-400">
                      {invoices.length} invoices · {products.length} SKUs · {parties.length} parties ready
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={handleSyncClick}
                    disabled={isOffline || isSyncingNow}
                    className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-xl disabled:opacity-50 min-h-[44px] ${accent.primaryButton}`}
                  >
                    <RefreshCw className={`w-4 h-4 ${isSyncingNow ? 'animate-spin' : ''}`} />
                    {isSyncingNow ? 'Syncing...' : 'Sync Now'}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      exportBusinessBackup({
                        parties,
                        products,
                        productCosts,
                        invoices,
                        ledgerEntries,
                        expenses,
                      })
                    }
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl hover:bg-slate-200 dark:hover:bg-slate-700 min-h-[44px]"
                  >
                    <Download className="w-4 h-4" />
                    Export Full JSON Backup
                  </button>

                  <button
                    type="button"
                    onClick={() => exportInvoicesCSV(invoices)}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl hover:bg-slate-200 dark:hover:bg-slate-700 min-h-[44px]"
                  >
                    <Download className="w-4 h-4" />
                    Export Invoices CSV
                  </button>

                  <button
                    type="button"
                    onClick={onOpenExportCenter}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 rounded-xl hover:bg-indigo-100 min-h-[44px]"
                  >
                    <Database className="w-4 h-4" />
                    Open Owner Export Center
                  </button>
                </div>
              </div>
            )}

            {/* 8. Application Preferences */}
            {effectiveCategory === 'preferences' && (
              <div className="space-y-6">
                <div className="border-b border-slate-100 dark:border-slate-800 pb-4">
                  <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Sliders className="w-4 h-4 text-amber-600" />
                    Application Preferences
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Safety confirmations, save alerts, sound cues, and preference resets.
                  </p>
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl px-4">
                  <ToggleRow
                    label="Confirm Before Deleting Records"
                    description="Prompt before deleting expenses or records."
                    checked={draft.preferences.confirmBeforeDelete}
                    onChange={(val) =>
                      setDraft((prev) => ({
                        ...prev,
                        preferences: { ...prev.preferences, confirmBeforeDelete: val },
                      }))
                    }
                  />
                  <ToggleRow
                    label="Confirm Before Voiding / Cancelling Invoices"
                    description="Show a confirmation check before reversing an active invoice."
                    checked={draft.preferences.confirmBeforeVoidInvoice}
                    onChange={(val) =>
                      setDraft((prev) => ({
                        ...prev,
                        preferences: { ...prev.preferences, confirmBeforeVoidInvoice: val },
                      }))
                    }
                  />
                  <ToggleRow
                    label="Confirm Before Saving Stock Adjustments"
                    description="Ask for double-check confirmation before applying physical stock count changes."
                    checked={draft.preferences.confirmBeforeStockAdjustment}
                    onChange={(val) =>
                      setDraft((prev) => ({
                        ...prev,
                        preferences: { ...prev.preferences, confirmBeforeStockAdjustment: val },
                      }))
                    }
                  />
                  <ToggleRow
                    label="Show Success Messages After Saving"
                    description="Display confirmation banners after posting invoices, receipts, or stock updates."
                    checked={draft.preferences.showSuccessMessages}
                    onChange={(val) =>
                      setDraft((prev) => ({
                        ...prev,
                        preferences: { ...prev.preferences, showSuccessMessages: val },
                      }))
                    }
                  />
                  <ToggleRow
                    label="Enable Sound Notifications"
                    description="Play a gentle confirmation chime when invoices or settings are saved."
                    checked={draft.preferences.enableSoundNotifications}
                    onChange={(val) =>
                      setDraft((prev) => ({
                        ...prev,
                        preferences: { ...prev.preferences, enableSoundNotifications: val },
                      }))
                    }
                  />
                  <ToggleRow
                    label="Enable Low-Stock Notifications"
                    description="Highlight low-stock alerts proactively in the top status strip and dashboard."
                    checked={draft.preferences.enableLowStockNotifications}
                    onChange={(val) =>
                      setDraft((prev) => ({
                        ...prev,
                        preferences: { ...prev.preferences, enableLowStockNotifications: val },
                      }))
                    }
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => safePlayNotificationBeep({ ...draft, preferences: { ...draft.preferences, enableSoundNotifications: true } })}
                    className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 rounded-xl hover:bg-slate-200"
                  >
                    <Volume2 className="w-4 h-4" />
                    Test Sound Chime
                  </button>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={requestResetAppearance}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-xl hover:bg-amber-100"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reset Dashboard Layout
                    </button>
                    <button
                      type="button"
                      onClick={requestResetAll}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-xl hover:bg-red-100"
                    >
                      <Bell className="w-3.5 h-3.5" />
                      Reset All Preferences
                    </button>
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 flex items-start gap-2.5 text-xs text-blue-900 dark:text-blue-200">
                  <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                  <span>
                    Resetting layout or preferences strictly restores interface settings. No business invoices, customer/vendor Khata balances, product prices, or inventory quantities are ever deleted.
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Confirmation Modal */}
      {confirmModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl max-w-md w-full p-5 shadow-xl space-y-4">
            <h4 className="text-base font-bold text-slate-900 dark:text-white">
              {confirmModal.title}
            </h4>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {confirmModal.message}
            </p>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setConfirmModal(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 rounded-xl hover:bg-slate-200"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmModal.onConfirm}
                className={`px-4 py-2 text-xs font-semibold text-white rounded-xl ${
                  confirmModal.tone === 'red'
                    ? 'bg-red-600 hover:bg-red-700'
                    : confirmModal.tone === 'violet'
                    ? 'bg-violet-600 hover:bg-violet-700'
                    : 'bg-amber-600 hover:bg-amber-700'
                }`}
              >
                {confirmModal.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
