import React, { useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { collection, doc, limit, onSnapshot, query, where } from 'firebase/firestore';
import {
  LayoutDashboard,
  Receipt,
  Package,
  BookOpen,
  TrendingUp,
  Users,
  ClipboardCheck,
  LogOut,
  WifiOff,
  RefreshCw,
  Plus,
  Lock,
  FileBarChart2,
  HardDriveDownload,
  FileSearch,
  Truck,
  Settings as SettingsIcon,
  Bell,
  FileUp,
} from 'lucide-react';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from './firebase';
import { useOnlineStatus } from './hooks/usePWA';
import {
  ensureUserProfile,
  reconcileOfflineSync,
  seedStarterCatalog,
  voidInvoice,
} from './services/accountingService';
import {
  getLastSyncTimestampMs,
  listOutboxRecords,
  type OutboxRecord,
} from './services/offlineOutbox';
import {
  APP_TEXT,
  DEFAULT_APP_SETTINGS,
  SETTINGS_DOC_ID,
  getAccentTheme,
  hasRepresentativePermission,
  mergeAppSettings,
} from './services/settingsEngine';
import {
  cacheNonSecurityDisplaySettings,
  loadCachedDisplayFallback,
  saveAppSettings,
} from './services/settingsService';
import {
  BOOTSTRAPPED_OWNER_EMAIL,
  HUB_ID,
  isActiveStaffRole,
  isOwnerRole,
  isRepresentativeRole,
  type AppSettings,
  type Expense,
  type Invoice,
  type LedgerEntry,
  type Party,
  type PartyType,
  type Product,
  type ProductCost,
  type StaffSession,
  type StockAdjustment,
  type UserProfile,
  type UserRole,
} from './types';
import {
  endStaffSession,
  getActiveStoredSessionId,
  heartbeatStaffSession,
  startOrResumeStaffSession,
} from './services/staffSessionService';
import { parseFirestoreTimestampMs } from './services/staffAuditEngine';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PWAInstallButton } from './components/PWAInstallButton';
import { DashboardOverview } from './components/DashboardOverview';
import { InvoiceBuilderView } from './components/InvoiceBuilderView';
import { InventoryView } from './components/InventoryView';
import { LedgerView } from './components/LedgerView';
import { ProfitLossView } from './components/ProfitLossView';
import { StaffRolesView } from './components/StaffRolesView';
import { StaffAuditView } from './components/StaffAuditView';
import { ReportsView } from './components/ReportsView';
import { OwnerExportView } from './components/OwnerExportView';
import { CustomerInvoiceSearchView } from './components/CustomerInvoiceSearchView';
import { VendorPortalView, type VendorSectionTab } from './components/VendorPortalView';
import { InvoiceReceiptModal } from './components/InvoiceReceiptModal';
import { SettingsView } from './components/SettingsView';
import { QuickBooksImportView } from './components/QuickBooksImportView';
import { VoiceProvider } from './components/VoiceContext';
import { VoiceLangSwitcher } from './components/VoiceInput';

type TabKey =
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
  | 'settings';

function BusinessHubShell() {
  const isOnline = useOnlineStatus();

  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  // Owner preview role toggle (UI-only view filter for Owner testing Representative workflows)
  const [previewRole, setPreviewRole] = useState<UserRole | null>(null);

  const [activeTab, setActiveTab] = useState<TabKey>('overview');
  const [parties, setParties] = useState<Party[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [productCosts, setProductCosts] = useState<Record<string, ProductCost>>({});
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [ledgerEntries, setLedgerEntries] = useState<LedgerEntry[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [stockAdjustments, setStockAdjustments] = useState<StockAdjustment[]>([]);
  const [staffUsers, setStaffUsers] = useState<UserProfile[]>([]);
  const [staffSessions, setStaffSessions] = useState<StaffSession[]>([]);
  const [sessionListenerError, setSessionListenerError] = useState<string | null>(null);
  const activeSessionIdRef = useRef<string | null>(null);
  const [outboxPendingCount, setOutboxPendingCount] = useState(0);
  const [outboxConflicts, setOutboxConflicts] = useState<OutboxRecord[]>([]);
  const [appSettings, setAppSettings] = useState<AppSettings>(() => loadCachedDisplayFallback());
  const [lastSyncMs, setLastSyncMs] = useState<number | null>(() => getLastSyncTimestampMs());

  const [selectedReceiptId, setSelectedReceiptId] = useState<string | null>(null);
  const [showNewPartyModal, setShowNewPartyModal] = useState(false);
  const [vendorSectionTab, setVendorSectionTab] = useState<VendorSectionTab>('bills');
  const [selectedVendorId, setSelectedVendorId] = useState<string>('');
  const [vendorSearchResetNonce, setVendorSearchResetNonce] = useState(0);
  const [showVendorAddModal, setShowVendorAddModal] = useState(false);
  const [ledgerFilterIntent, setLedgerFilterIntent] = useState<'ALL' | 'customer' | 'vendor'>('ALL');
  const [ledgerFilterNonce, setLedgerFilterNonce] = useState(0);
  const [defaultNewPartyType, setDefaultNewPartyType] = useState<PartyType>('customer');
  const [isSeeding, setIsSeeding] = useState(false);

  // Sync light/dark/system theme class on document root
  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const root = document.documentElement;
    const theme = appSettings.appearance.theme;
    const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
    const apply = () => {
      const isDark = theme === 'dark' || (theme === 'system' && Boolean(mq?.matches));
      root.classList.toggle('dark', isDark);
    };
    apply();
    if (theme === 'system' && mq) {
      mq.addEventListener('change', apply);
      return () => mq.removeEventListener('change', apply);
    }
  }, [appSettings.appearance.theme]);

  // 1. Auth & User Profile Bootstrap
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (!user) {
        setUserProfile(null);
        setAuthLoading(false);
        return;
      }
      try {
        const profile = await ensureUserProfile(user);
        setUserProfile(profile);
        setAuthError(null);
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Unable to load user profile.');
      } finally {
        setAuthLoading(false);
      }
    });
    return () => unsub();
  }, []);

  const actualRole: UserRole = userProfile?.role ?? 'pending';
  const effectiveRole: UserRole =
    actualRole === 'owner' && previewRole ? previewRole : actualRole;
  const isActiveStaff = Boolean(userProfile?.active && isActiveStaffRole(actualRole));

  // 1b. Individual Staff Login Session & Quota-Safe Heartbeat
  useEffect(() => {
    if (!firebaseUser || !userProfile || !isActiveStaff) {
      activeSessionIdRef.current = null;
      return;
    }

    let cancelled = false;
    const bootSession = async () => {
      const sid = await startOrResumeStaffSession(userProfile);
      if (!cancelled) {
        activeSessionIdRef.current = sid;
      }
    };
    void bootSession();

    const intervalId = window.setInterval(() => {
      const sid = activeSessionIdRef.current;
      if (!sid || !isOnline) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      void heartbeatStaffSession(sid, userProfile);
    }, 180_000);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [firebaseUser, userProfile, isActiveStaff, isOnline]);

  // Auto-reconcile IndexedDB outbox when internet reconnects
  useEffect(() => {
    let active = true;
    const refreshOutbox = async () => {
      try {
        const records = await listOutboxRecords();
        if (active) {
          setOutboxPendingCount(records.filter((r) => r.status === 'pending').length);
          setOutboxConflicts(
            records.filter((r) => r.kind === 'STOCK_ADJUSTMENT' && r.status === 'conflict')
          );
        }
      } catch {
        // ignore outbox read errors
      }
    };

    const runSync = async () => {
      if (isOnline && firebaseUser && isActiveStaff) {
        await reconcileOfflineSync();
        if (active) {
          setLastSyncMs(getLastSyncTimestampMs());
        }
      }
      await refreshOutbox();
      if (active) {
        setLastSyncMs(getLastSyncTimestampMs());
      }
    };

    void runSync();

    const onOnline = () => {
      void runSync();
    };
    const onOutboxUpdated = () => {
      void refreshOutbox();
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('yahya-outbox-updated', onOutboxUpdated);
    return () => {
      active = false;
      window.removeEventListener('online', onOnline);
      window.removeEventListener('yahya-outbox-updated', onOutboxUpdated);
    };
  }, [isOnline, firebaseUser, isActiveStaff, invoices.length, ledgerEntries.length, stockAdjustments.length]);

  // 2. Role-Scoped Real-Time Firestore Listeners (Offline IndexedDB Persistent Cache)
  useEffect(() => {
    if (!firebaseUser || !isActiveStaff) {
      setParties([]);
      setProducts([]);
      setProductCosts({});
      setInvoices([]);
      setLedgerEntries([]);
      setExpenses([]);
      setStockAdjustments([]);
      setStaffUsers([]);
      setStaffSessions([]);
      setSessionListenerError(null);
      return;
    }

    const unsubs: Array<() => void> = [];

    // Parties
    unsubs.push(
      onSnapshot(
        query(collection(db, 'parties'), where('hubId', '==', HUB_ID)),
        { includeMetadataChanges: true },
        (snap) => {
          const list = snap.docs.map((d) => ({
            ...(d.data() as Party),
            hasPendingWrites: d.metadata.hasPendingWrites,
          }));
          list.sort((a, b) => a.name.localeCompare(b.name));
          setParties(list);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'parties')
      )
    );

    // Products
    unsubs.push(
      onSnapshot(
        query(collection(db, 'products'), where('hubId', '==', HUB_ID)),
        { includeMetadataChanges: true },
        (snap) => {
          const list = snap.docs.map((d) => ({
            ...(d.data() as Product),
            hasPendingWrites: d.metadata.hasPendingWrites,
          }));
          list.sort((a, b) => a.name.localeCompare(b.name));
          setProducts(list);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'products')
      )
    );

    // Product Costs (needed by Owner and Representative for weighted-average COGS on purchase entries;
    // UI display of Avg Cost / Margins / Valuation remains strictly isolated to Owner)
    if (isOwnerRole(actualRole) || actualRole === 'representative' || actualRole === 'manager') {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'product_costs'), where('hubId', '==', HUB_ID)),
          { includeMetadataChanges: true },
          (snap) => {
            const map: Record<string, ProductCost> = {};
            for (const d of snap.docs) {
              map[d.id] = d.data() as ProductCost;
            }
            setProductCosts(map);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'product_costs')
        )
      );
    } else {
      setProductCosts({});
    }

    // Invoices (Legacy cashier query kept narrow until updated rules are deployed)
    const invoicesQuery =
      actualRole === 'cashier'
        ? query(
            collection(db, 'invoices'),
            where('hubId', '==', HUB_ID),
            where('type', 'in', ['SALE', 'RETURN'])
          )
        : query(collection(db, 'invoices'), where('hubId', '==', HUB_ID));

    unsubs.push(
      onSnapshot(
        invoicesQuery,
        { includeMetadataChanges: true },
        (snap) => {
          const list = snap.docs.map((d) => ({
            ...(d.data() as Invoice),
            hasPendingWrites: d.metadata.hasPendingWrites,
          }));
          list.sort((a, b) => {
            const cmp = b.date.localeCompare(a.date);
            return cmp !== 0 ? cmp : b.invoiceId.localeCompare(a.invoiceId);
          });
          setInvoices(list);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'invoices')
      )
    );

    // Operating Expenses (Owner only)
    if (isOwnerRole(actualRole)) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'expenses'), where('hubId', '==', HUB_ID)),
          { includeMetadataChanges: true },
          (snap) => {
            const list = snap.docs.map((d) => ({
              ...(d.data() as Expense),
              hasPendingWrites: d.metadata.hasPendingWrites,
            }));
            list.sort((a, b) => b.date.localeCompare(a.date));
            setExpenses(list);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'expenses')
        )
      );
    } else {
      setExpenses([]);
    }

    // Staff Users List (Bootstrapped Owner only)
    if (firebaseUser.email?.toLowerCase() === BOOTSTRAPPED_OWNER_EMAIL.toLowerCase()) {
      unsubs.push(
        onSnapshot(
          collection(db, 'users'),
          (snap) => {
            const list = snap.docs.map((d) => d.data() as UserProfile);
            list.sort((a, b) => a.name.localeCompare(b.name));
            setStaffUsers(list);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'users')
        )
      );
    }

    // Individual Staff Login Sessions (Owner-only audit stream, capped at 500)
    if (isOwnerRole(actualRole)) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'staff_sessions'), where('hubId', '==', HUB_ID), limit(500)),
          (snap) => {
            const list = snap.docs.map((d) => d.data() as StaffSession);
            list.sort((a, b) => {
              const aMs = parseFirestoreTimestampMs(a.loginAt) ?? 0;
              const bMs = parseFirestoreTimestampMs(b.loginAt) ?? 0;
              return bMs !== aMs ? bMs - aMs : b.sessionId.localeCompare(a.sessionId);
            });
            setStaffSessions(list);
            setSessionListenerError(null);
          },
          (err) => {
            const code = (err as { code?: string })?.code;
            if (code === 'permission-denied') {
              setSessionListenerError('Owner permission required to list staff login sessions.');
              return;
            }
            setSessionListenerError(err instanceof Error ? err.message : 'Session stream unavailable.');
            handleFirestoreError(err, OperationType.LIST, 'staff_sessions');
          }
        )
      );
    } else {
      setStaffSessions([]);
      setSessionListenerError(null);
    }

    // Application Settings & Preferences (Real-time sync across Owner & Staff)
    unsubs.push(
      onSnapshot(
        doc(db, 'app_settings', SETTINGS_DOC_ID),
        { includeMetadataChanges: true },
        (snap) => {
          if (snap.exists()) {
            const merged = mergeAppSettings(snap.data() as Partial<AppSettings>);
            setAppSettings(merged);
            cacheNonSecurityDisplaySettings(merged);
          } else {
            setAppSettings(DEFAULT_APP_SETTINGS);
          }
        },
        (err) => {
          const code = (err as { code?: string })?.code;
          if (code === 'permission-denied') {
            console.warn('App settings listener fallback to defaults:', err);
            return;
          }
          handleFirestoreError(err, OperationType.GET, `app_settings/${SETTINGS_DOC_ID}`);
        }
      )
    );

    return () => {
      for (const u of unsubs) u();
    };
  }, [firebaseUser, isActiveStaff, actualRole]);

  // 2b. Permission-Gated Listeners (Ledger Entries & Stock Adjustments)
  const actualCanViewLedgers =
    isOwnerRole(actualRole) ||
    hasRepresentativePermission(appSettings, actualRole, 'viewLedgers');
  const actualCanViewInventory =
    isOwnerRole(actualRole) ||
    hasRepresentativePermission(appSettings, actualRole, 'viewInventory');

  useEffect(() => {
    if (!firebaseUser || !isActiveStaff) {
      setLedgerEntries([]);
      setStockAdjustments([]);
      return;
    }

    const unsubs: Array<() => void> = [];

    if (actualCanViewLedgers) {
      const ledgerQuery =
        actualRole === 'cashier'
          ? query(
              collection(db, 'ledger_entries'),
              where('hubId', '==', HUB_ID),
              where('entryType', 'in', [
                'INVOICE_SALE',
                'INVOICE_RETURN',
                'PAYMENT_RECEIVED',
                'OPENING',
              ])
            )
          : query(collection(db, 'ledger_entries'), where('hubId', '==', HUB_ID));

      unsubs.push(
        onSnapshot(
          ledgerQuery,
          { includeMetadataChanges: true },
          (snap) => {
            const list = snap.docs.map((d) => ({
              ...(d.data() as LedgerEntry),
              hasPendingWrites: d.metadata.hasPendingWrites,
            }));
            setLedgerEntries(list);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'ledger_entries')
        )
      );
    } else {
      setLedgerEntries([]);
    }

    if (actualCanViewInventory) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'stock_adjustments'), where('hubId', '==', HUB_ID)),
          { includeMetadataChanges: true },
          (snap) => {
            const list = snap.docs.map((d) => ({
              ...(d.data() as StockAdjustment),
              hasPendingWrites: d.metadata.hasPendingWrites,
            }));
            list.sort((a, b) => {
              const cmp = b.date.localeCompare(a.date);
              return cmp !== 0 ? cmp : b.adjustmentId.localeCompare(a.adjustmentId);
            });
            setStockAdjustments(list);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'stock_adjustments')
        )
      );
    } else {
      setStockAdjustments([]);
    }

    return () => {
      for (const u of unsubs) u();
    };
  }, [firebaseUser, isActiveStaff, actualRole, actualCanViewLedgers, actualCanViewInventory]);

  const pendingSyncCount = useMemo(() => {
    const firestorePending =
      invoices.filter((i) => i.hasPendingWrites).length +
      parties.filter((p) => p.hasPendingWrites).length +
      products.filter((p) => p.hasPendingWrites).length +
      ledgerEntries.filter((l) => l.hasPendingWrites).length +
      stockAdjustments.filter((a) => a.hasPendingWrites).length;
    return Math.max(firestorePending, outboxPendingCount);
  }, [invoices, parties, products, ledgerEntries, stockAdjustments, outboxPendingCount]);

  const selectedReceipt = useMemo(
    () => invoices.find((i) => i.invoiceId === selectedReceiptId) || null,
    [invoices, selectedReceiptId]
  );

  const productsMap = useMemo(() => {
    const m = new Map<string, Product>();
    for (const p of products) m.set(p.productId, p);
    return m;
  }, [products]);

  const partiesMap = useMemo(() => {
    const m = new Map<string, Party>();
    for (const p of parties) m.set(p.partyId, p);
    return m;
  }, [parties]);

  const handleSignIn = async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-in cancelled or blocked.');
    }
  };

  const handleSignOut = async () => {
    const sid = activeSessionIdRef.current || getActiveStoredSessionId(firebaseUser?.uid);
    activeSessionIdRef.current = null;
    await endStaffSession(sid);
    setPreviewRole(null);
    await signOut(auth);
  };

  const handleSeedCatalog = async () => {
    if (!firebaseUser) return;
    setIsSeeding(true);
    try {
      await seedStarterCatalog(firebaseUser.uid);
    } finally {
      setIsSeeding(false);
    }
  };

  const lang = appSettings.regional.language;
  const langText = APP_TEXT[lang];
  const accent = getAccentTheme(appSettings.appearance.accentColor);

  const canViewInventory =
    isOwnerRole(effectiveRole) ||
    hasRepresentativePermission(appSettings, effectiveRole, 'viewInventory');
  const canViewLedgers =
    isOwnerRole(effectiveRole) ||
    hasRepresentativePermission(appSettings, effectiveRole, 'viewLedgers');
  const canManageVendors =
    isOwnerRole(effectiveRole) ||
    (isActiveStaffRole(effectiveRole) &&
      (hasRepresentativePermission(appSettings, effectiveRole, 'createVendorPayments') ||
        hasRepresentativePermission(appSettings, effectiveRole, 'createPurchaseEntries') ||
        canViewLedgers));

  const lowStockCount = useMemo(() => {
    if (!appSettings.inventory.enableLowStockAlerts || !canViewInventory) return 0;
    return products.filter((p) => p.stockQty <= p.reorderLevel).length;
  }, [products, appSettings.inventory.enableLowStockAlerts, canViewInventory]);

  const navItems: Array<{
    key: TabKey;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    ownerOnly?: boolean;
    allowed?: boolean;
  }> = [
    { key: 'overview', label: langText.nav.overview, icon: LayoutDashboard },
    { key: 'pos', label: langText.nav.pos, icon: Receipt },
    { key: 'customer_search', label: langText.nav.customer_search, icon: FileSearch },
    { key: 'inventory', label: langText.nav.inventory, icon: Package, allowed: canViewInventory },
    { key: 'ledger', label: langText.nav.ledger, icon: BookOpen, allowed: canViewLedgers },
    { key: 'reports', label: langText.nav.reports, icon: FileBarChart2 },
    { key: 'pnl', label: langText.nav.pnl, icon: TrendingUp, ownerOnly: true },
    { key: 'export', label: langText.nav.export, icon: HardDriveDownload, ownerOnly: true },
    { key: 'qb_import', label: langText.nav.qb_import, icon: FileUp, ownerOnly: true },
    { key: 'staff', label: langText.nav.staff, icon: Users, ownerOnly: true },
    { key: 'staff_audit', label: langText.nav.staff_audit, icon: ClipboardCheck, ownerOnly: true },
    { key: 'settings', label: langText.nav.settings, icon: SettingsIcon, ownerOnly: true },
  ];

  const visibleNav = navItems.filter((item) => {
    if (item.ownerOnly) return isOwnerRole(effectiveRole);
    if (!isActiveStaffRole(effectiveRole)) return false;
    return item.allowed !== undefined ? item.allowed : true;
  });

  // Keep active tab valid when Owner toggles preview role or updates permissions
  useEffect(() => {
    const isVendorPortalAllowed = activeTab === 'vendor_portal' && canManageVendors;
    if (!isVendorPortalAllowed && !visibleNav.some((item) => item.key === activeTab)) {
      setActiveTab('overview');
    }
    if (!canManageVendors) {
      setShowVendorAddModal(false);
    }
  }, [effectiveRole, activeTab, visibleNav, canManageVendors]);

  const handleSelectNavTab = (tab: TabKey) => {
    setShowVendorAddModal(false);
    if (tab === 'ledger') {
      setLedgerFilterIntent('ALL');
      setLedgerFilterNonce((n) => n + 1);
      setDefaultNewPartyType('customer');
    }
    setActiveTab(tab);
  };

  const handleOpenVendorPortal = () => {
    if (!canManageVendors) return;
    setShowVendorAddModal(false);
    setSelectedVendorId('');
    setVendorSearchResetNonce((n) => n + 1);
    setActiveTab('vendor_portal');
  };

  if (authLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="bg-white border border-slate-200 rounded-xl px-6 py-5 text-sm text-slate-600 flex items-center gap-3">
          <RefreshCw className="w-4 h-4 animate-spin text-amber-600" />
          Connecting to Yahya Business Hub...
        </div>
      </div>
    );
  }

  // Signed Out Gate
  if (!firebaseUser) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col">
        <header className="px-6 py-4 border-b border-slate-200 bg-white flex items-center justify-between gap-8">
          <span className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            Yahya Business Hub
          </span>
          <div className="flex items-center gap-3 shrink-0">
            <PWAInstallButton />
            <button
              type="button"
              onClick={() => void handleSignIn()}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              Sign in with Google
            </button>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-3xl w-full bg-white border border-slate-200 rounded-xl p-8 sm:p-10">
            <div className="max-w-xl">
              <div className="text-xs font-medium text-amber-700 mb-2">
                Shop Counter POS · Manufacturing Inventory · Double-Entry Khata
              </div>
              <h1 className="text-3xl sm:text-4xl font-bold text-slate-900 tracking-tight text-balance">
                Offline-First Accounting &amp; Voice Billing for Hardware Operations
              </h1>
              <p className="mt-3 text-sm text-slate-600 leading-relaxed">
                Real-time Cloud Firestore synced to IndexedDB for zero-downtime counter billing, automatic weighted-average COGS, customer and vendor ledgers, and bilingual Urdu/English voice invoicing.
              </p>

              <div className="mt-6 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => void handleSignIn()}
                  className="px-5 py-2.5 text-sm font-semibold text-white bg-amber-600 rounded-lg hover:bg-amber-700 transition-colors whitespace-nowrap shrink-0"
                >
                  Sign in with Google to Open Hub
                </button>
              </div>

              {authError && (
                <p className="mt-4 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {authError}
                </p>
              )}
            </div>

            <div className="mt-8 pt-6 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-5 text-xs">
              <div>
                <div className="font-semibold text-slate-900">Atomic Counter Billing</div>
                <p className="text-slate-500 mt-1 leading-relaxed">
                  Every invoice updates stock, weighted average cost, and Khata ledger balances together—even offline.
                </p>
              </div>
              <div>
                <div className="font-semibold text-slate-900">Urdu &amp; English Voice Input</div>
                <p className="text-slate-500 mt-1 leading-relaxed">
                  Speak orders in Urdu or English to fuzzy-match SKUs, party accounts, quantities, and rates.
                </p>
              </div>
              <div>
                <div className="font-semibold text-slate-900">Role-Isolated Security</div>
                <p className="text-slate-500 mt-1 leading-relaxed">
                  Owner controls P&amp;L, overheads, and approvals; Representatives manage stock, billing, purchases, and Khata ledgers.
                </p>
              </div>
            </div>
          </div>
        </main>
      </div>
    );
  }

  // Pending Staff Approval Gate
  if (!isActiveStaff) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center gap-2.5 text-amber-700 mb-3">
            <Lock className="w-5 h-5" />
            <h2 className="text-base font-bold text-slate-900">Account Pending Approval</h2>
          </div>
          <p className="text-sm text-slate-600 leading-relaxed">
            Signed in as <strong>{firebaseUser.email}</strong>. An Owner must activate your account and assign your role (Owner or Representative) in <strong>Staff &amp; Backups</strong> before business ledgers become accessible.
          </p>
          <div className="mt-5 flex items-center justify-between pt-4 border-t border-slate-100">
            <span className="text-xs font-mono text-slate-400">Role: {actualRole}</span>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      dir={lang === 'ur' ? 'rtl' : 'ltr'}
      className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col lg:flex-row"
    >
      {/* Desktop Left Sidebar */}
      <aside className="no-print hidden lg:flex lg:w-64 lg:flex-col bg-slate-900 dark:bg-slate-950 dark:border-r dark:border-slate-800 text-slate-100 shrink-0">
        <div className="px-5 py-5 border-b border-slate-800">
          <div className="text-base font-bold tracking-tight text-white truncate">
            {lang === 'ur' ? langText.hubName : appSettings.invoice.businessName || langText.hubName}
          </div>
          <div className="text-xs text-slate-400 mt-1 truncate">
            {lang === 'ur' ? langText.hubSubtitle : appSettings.invoice.shopAddress || langText.hubSubtitle}
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const active =
              item.key === 'ledger'
                ? activeTab === 'ledger' && ledgerFilterIntent !== 'vendor'
                : activeTab === item.key;
            return (
              <React.Fragment key={item.key}>
                <button
                  type="button"
                  onClick={() => handleSelectNavTab(item.key)}
                  className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                    active
                      ? accent.activeNav
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>

                {item.key === 'customer_search' && canManageVendors && (
                  <button
                    type="button"
                    onClick={handleOpenVendorPortal}
                    className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                      activeTab === 'vendor_portal'
                        ? accent.activeNav
                        : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                    }`}
                  >
                    <Truck className="w-4 h-4 shrink-0" />
                    <span className="truncate">{langText.nav.vendor_portal}</span>
                  </button>
                )}
              </React.Fragment>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800 space-y-3">
          {actualRole === 'owner' && (
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Owner Role Preview
              </label>
              <select
                value={previewRole || 'owner'}
                onChange={(e) => {
                  const val = e.target.value as UserRole;
                  setPreviewRole(val === 'owner' ? null : val);
                }}
                className="w-full px-2.5 py-1.5 text-xs bg-slate-800 border border-slate-700 rounded-md text-slate-100"
              >
                <option value="owner">Owner (Full Access)</option>
                <option value="representative">Preview: Representative</option>
              </select>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 text-xs">
            <div className="min-w-0">
              <div className="font-medium text-white truncate">{userProfile?.name}</div>
              <div className="text-slate-400 capitalize">
                {isRepresentativeRole(effectiveRole) ? 'Representative' : effectiveRole}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="p-2 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors"
              title="Sign Out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Workspace */}
      <div
        className={`flex-1 flex flex-col min-w-0 pb-20 lg:pb-0 ${
          selectedReceipt ? 'no-print' : ''
        }`}
      >
        {/* Top Bar Contract */}
        <header className="no-print bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <span className="lg:hidden text-base font-bold text-slate-900 dark:text-white whitespace-nowrap shrink-0">
              {langText.hubName}
            </span>
            <span className="hidden lg:inline text-sm font-semibold text-slate-900 dark:text-white whitespace-nowrap shrink-0">
              {activeTab === 'vendor_portal'
                ? langText.nav.vendor_portal
                : visibleNav.find((n) => n.key === activeTab)?.label || langText.nav.overview}
            </span>
            <span className="hidden sm:inline text-slate-300 dark:text-slate-700" aria-hidden="true">/</span>
            <span className="hidden sm:inline text-xs text-slate-500 dark:text-slate-400 truncate">
              {isOnline
                ? pendingSyncCount > 0
                  ? `Syncing ${pendingSyncCount} queued changes`
                  : 'Cloud Synced'
                : 'Offline Mode'}
            </span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {appSettings.preferences.enableLowStockNotifications && lowStockCount > 0 && (
              <button
                type="button"
                onClick={() => handleSelectNavTab('inventory')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-orange-800 bg-orange-50 border border-orange-200 rounded-lg hover:bg-orange-100 dark:bg-orange-950/60 dark:text-orange-300 dark:border-orange-800 whitespace-nowrap"
                title="Low stock items need review"
              >
                <Bell className="w-3.5 h-3.5" />
                <span>{lowStockCount} Low</span>
              </button>
            )}
            <VoiceLangSwitcher />
            <PWAInstallButton />
            <button
              type="button"
              onClick={() => setActiveTab('pos')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${accent.primaryButton}`}
            >
              <Plus className="w-3.5 h-3.5" />
              {lang === 'ur' ? 'نیا بل' : 'New Bill'}
            </button>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="lg:hidden p-2 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded-lg border border-slate-200 dark:border-slate-700"
              aria-label="Sign Out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Connectivity & Pending Queue Banner */}
        {(!isOnline || pendingSyncCount > 0) && (
          <div
            className={`no-print px-4 sm:px-6 py-2 text-xs font-medium flex items-center justify-between gap-3 border-b ${
              !isOnline
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : 'bg-slate-100 border-slate-200 text-slate-700'
            }`}
          >
            <div className="flex items-center gap-2">
              {!isOnline ? (
                <WifiOff className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
              )}
              <span>
                {!isOnline
                  ? 'Offline Mode — Counter bills & payments save to IndexedDB and auto-sync when internet returns.'
                  : `Synchronizing ${pendingSyncCount} offline transaction(s) to Cloud Firestore...`}
              </span>
            </div>
          </div>
        )}

        {outboxConflicts.length > 0 && (
          <div className="no-print px-4 sm:px-6 py-2.5 text-xs font-medium flex flex-wrap items-center justify-between gap-3 border-b bg-red-50 border-red-200 text-red-900">
            <span>
              {outboxConflicts.length} offline stock adjustment(s) paused due to a concurrent stock change on another device. Review and recount in Inventory Adjustment History.
            </span>
            <button
              type="button"
              onClick={() => setActiveTab('inventory')}
              className="px-3 py-1 text-xs font-semibold bg-red-700 text-white rounded-md hover:bg-red-800 whitespace-nowrap"
            >
              Review Conflicts
            </button>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
          {activeTab === 'overview' && (
            <DashboardOverview
              role={effectiveRole}
              parties={parties}
              ledgerEntries={ledgerEntries}
              products={products}
              productCosts={productCosts}
              invoices={invoices}
              expenses={expenses}
              pendingSyncCount={pendingSyncCount}
              isSeeding={isSeeding}
              settings={appSettings}
              onSeedCatalog={handleSeedCatalog}
              onNavigate={setActiveTab}
              onOpenReceipt={(inv) => setSelectedReceiptId(inv.invoiceId)}
            />
          )}

          {activeTab === 'pos' && (
            <InvoiceBuilderView
              userId={firebaseUser.uid}
              userName={userProfile?.name || 'Staff'}
              role={effectiveRole}
              parties={parties}
              products={products}
              productCosts={productCosts}
              invoices={invoices}
              isOnline={isOnline}
              settings={appSettings}
              onInvoiceSaved={(id) => setSelectedReceiptId(id)}
              onOpenReceipt={(inv) => setSelectedReceiptId(inv.invoiceId)}
              onQuickAddParty={() => {
                setLedgerFilterIntent('ALL');
                setLedgerFilterNonce((n) => n + 1);
                setDefaultNewPartyType('customer');
                setActiveTab('ledger');
                setShowNewPartyModal(true);
              }}
              onOpenCustomerSearch={() => handleSelectNavTab('customer_search')}
            />
          )}

          {activeTab === 'customer_search' && (
            <CustomerInvoiceSearchView
              parties={parties}
              invoices={invoices}
              onOpenReceipt={(inv) => setSelectedReceiptId(inv.invoiceId)}
            />
          )}

          {activeTab === 'vendor_portal' && canManageVendors && (
            <VendorPortalView
              userId={firebaseUser.uid}
              role={effectiveRole}
              settings={appSettings}
              activeSection={vendorSectionTab}
              onChangeSection={setVendorSectionTab}
              selectedVendorId={selectedVendorId}
              onSelectVendorId={setSelectedVendorId}
              searchResetNonce={vendorSearchResetNonce}
              parties={parties}
              invoices={invoices}
              ledgerEntries={ledgerEntries}
              onOpenReceipt={(inv) => setSelectedReceiptId(inv.invoiceId)}
              showAddVendorModal={showVendorAddModal}
              onOpenAddVendorModal={() => setShowVendorAddModal(true)}
              onCloseAddVendorModal={() => setShowVendorAddModal(false)}
            />
          )}

          {activeTab === 'inventory' && canViewInventory && (
            <InventoryView
              userId={firebaseUser.uid}
              role={effectiveRole}
              userActive={Boolean(userProfile?.active)}
              isOnline={isOnline}
              products={products}
              productCosts={productCosts}
              parties={parties}
              invoices={invoices}
              stockAdjustments={stockAdjustments}
              settings={appSettings}
            />
          )}

          {activeTab === 'ledger' && canViewLedgers && (
            <LedgerView
              userId={firebaseUser.uid}
              role={effectiveRole}
              parties={parties}
              ledgerEntries={ledgerEntries}
              invoices={invoices}
              settings={appSettings}
              showNewPartyModalExternal={showNewPartyModal}
              onOpenNewPartyModalExternal={() => setShowNewPartyModal(true)}
              onCloseNewPartyModalExternal={() => setShowNewPartyModal(false)}
              requestedPartyFilter={ledgerFilterIntent}
              requestedFilterNonce={ledgerFilterNonce}
              defaultNewPartyType={defaultNewPartyType}
            />
          )}

          {activeTab === 'reports' && (
            <ReportsView
              userId={firebaseUser.uid}
              role={effectiveRole}
              parties={parties}
              products={products}
              productCosts={productCosts}
              invoices={invoices}
              ledgerEntries={ledgerEntries}
              expenses={expenses}
              stockAdjustments={stockAdjustments}
              onOpenReceipt={(inv) => setSelectedReceiptId(inv.invoiceId)}
            />
          )}

          {activeTab === 'pnl' && effectiveRole === 'owner' && (
            <ProfitLossView
              userId={firebaseUser.uid}
              invoices={invoices}
              expenses={expenses}
              productCosts={productCosts}
              settings={appSettings}
            />
          )}

          {activeTab === 'export' && effectiveRole === 'owner' && (
            <OwnerExportView
              uid={firebaseUser.uid}
              email={firebaseUser.email || userProfile?.email || ''}
              role={effectiveRole}
              isOnline={isOnline}
              parties={parties}
              products={products}
              productCosts={productCosts}
              invoices={invoices}
              ledgerEntries={ledgerEntries}
              expenses={expenses}
              staffUsers={staffUsers}
            />
          )}

          {activeTab === 'qb_import' && effectiveRole === 'owner' && (
            <QuickBooksImportView
              uid={firebaseUser.uid}
              email={firebaseUser.email || userProfile?.email || ''}
              userName={userProfile?.name || 'Owner'}
              role={effectiveRole}
              isOnline={isOnline}
              parties={parties}
              products={products}
              productCosts={productCosts}
              invoices={invoices}
              ledgerEntries={ledgerEntries}
              expenses={expenses}
              stockAdjustments={stockAdjustments}
              staffUsers={staffUsers}
            />
          )}

          {activeTab === 'staff' && effectiveRole === 'owner' && (
            <StaffRolesView
              currentUid={firebaseUser.uid}
              staffUsers={staffUsers}
              parties={parties}
              products={products}
              productCosts={productCosts}
              invoices={invoices}
              ledgerEntries={ledgerEntries}
              expenses={expenses}
              onOpenExportCenter={() => setActiveTab('export')}
            />
          )}

          {activeTab === 'staff_audit' && effectiveRole === 'owner' && (
            <StaffAuditView
              role={effectiveRole}
              staffUsers={staffUsers}
              sessions={staffSessions}
              invoices={invoices}
              ledgerEntries={ledgerEntries}
              expenses={expenses}
              stockAdjustments={stockAdjustments}
              settings={appSettings}
              sessionListenerError={sessionListenerError}
              onOpenReceipt={(inv) => setSelectedReceiptId(inv.invoiceId)}
            />
          )}

          {activeTab === 'settings' && effectiveRole === 'owner' && (
            <SettingsView
              userId={firebaseUser.uid}
              role={effectiveRole}
              savedSettings={appSettings}
              onSaveSettings={async (nextSettings) => {
                const res = await saveAppSettings({
                  userId: firebaseUser.uid,
                  role: actualRole,
                  settings: nextSettings,
                  isOffline: !isOnline,
                });
                setAppSettings(res.settings);
                setLastSyncMs(getLastSyncTimestampMs());
                return { status: res.status };
              }}
              isOffline={!isOnline}
              pendingSyncCount={pendingSyncCount}
              lastSyncMs={lastSyncMs}
              onSyncNow={async () => {
                const synced = await reconcileOfflineSync();
                setLastSyncMs(getLastSyncTimestampMs());
                return synced;
              }}
              onOpenExportCenter={() => setActiveTab('export')}
              parties={parties}
              products={products}
              productCosts={productCosts}
              invoices={invoices}
              ledgerEntries={ledgerEntries}
              expenses={expenses}
            />
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar (<= 15% viewport, >= 44px touch targets) */}
      <nav className="no-print lg:hidden fixed bottom-0 inset-x-0 z-40 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-center gap-1 px-1 py-1 overflow-x-auto">
        {visibleNav.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.key;
          const vendorActive = activeTab === 'vendor_portal';
          return (
            <React.Fragment key={item.key}>
              <button
                type="button"
                onClick={() => handleSelectNavTab(item.key)}
                className={`min-h-[44px] min-w-[60px] flex-1 flex flex-col items-center justify-center gap-0.5 rounded-lg text-[11px] font-medium transition-colors shrink-0 ${
                  active ? 'text-blue-700 dark:text-blue-400' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span className="truncate max-w-[64px]">{item.label.split(' ')[0]}</span>
              </button>

              {item.key === 'customer_search' && canManageVendors && (
                <button
                  type="button"
                  onClick={handleOpenVendorPortal}
                  className={`min-h-[44px] min-w-[60px] flex-1 flex flex-col items-center justify-center gap-0.5 rounded-lg text-[11px] font-medium transition-colors shrink-0 ${
                    vendorActive
                      ? 'text-blue-700 bg-blue-50/70 dark:text-blue-400 dark:bg-blue-950/50'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <Truck className="w-4 h-4" />
                  <span className="truncate max-w-[64px]">Vendor</span>
                </button>
              )}
            </React.Fragment>
          );
        })}
      </nav>

      {/* Receipt Print & Void Modal */}
      {selectedReceipt && (
        <InvoiceReceiptModal
          invoice={selectedReceipt}
          role={effectiveRole}
          party={partiesMap.get(selectedReceipt.partyId)}
          productsMap={productsMap}
          settings={appSettings}
          onClose={() => setSelectedReceiptId(null)}
          onVoidInvoice={async (inv) => {
            await voidInvoice(
              firebaseUser.uid,
              inv,
              productsMap,
              partiesMap.get(inv.partyId),
              {
                productCosts,
                allInvoices: invoices,
              }
            );
          }}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <VoiceProvider>
        <BusinessHubShell />
      </VoiceProvider>
    </ErrorBoundary>
  );
}
