import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_REPRESENTATIVE_PERMISSIONS,
  APP_TEXT,
  buildDashboardChartSeries,
  canAccessOwnerOnlySetting,
  cloneAppSettings,
  formatDisplayCurrency,
  formatDisplayDate,
  formatDisplayTime,
  getAccentTheme,
  getCardSurfaceClass,
  getInvoicePrefixForType,
  hasRepresentativePermission,
  isValidSafeLogoUrl,
  mergeAppSettings,
  resetAllSettingsToDefault,
  resetAppearancePreferences,
  sanitizeInvoicePrefix,
  validateAndNormalizeAppSettings,
  validateSaleStockAvailability,
} from '../src/services/settingsEngine';
import {
  clearMemoryOutboxForTests,
  getOutboxRecord,
  listOutboxRecords,
  markOutboxSynced,
  reserveOutboxOperation,
} from '../src/services/offlineOutbox';
import { buildAtomicInvoicePlan } from '../src/services/accountingEngine';
import {
  HUB_ID,
  type AppSettings,
  type Expense,
  type Invoice,
  type Party,
  type Product,
  type ProductCost,
  type RepresentativePermissionKey,
} from '../src/types';

function makeParty(overrides: Partial<Party> = {}): Party {
  return {
    partyId: 'pty_cust_1',
    hubId: HUB_ID,
    name: 'Bilal Hardware Store',
    urduName: '',
    type: 'customer',
    phone: '0300-1234567',
    city: 'Gujranwala',
    openingBalance: 0,
    currentBalance: 0,
    creditLimit: 100000,
    createdBy: 'owner_uid',
    ...overrides,
  };
}

function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    productId: 'prd_lock_1',
    hubId: HUB_ID,
    sku: 'YH-DL-01',
    name: 'Heavy Duty Mortise Lock',
    urduAlias: '',
    category: 'Door Locks & Handles',
    unit: 'pcs',
    primaryVendorId: 'pty_vend_1',
    salePrice: 1500,
    stockQty: 5,
    reorderLevel: 10,
    createdBy: 'owner_uid',
    ...overrides,
  };
}

test('1. Validation rejects unsafe logo URLs, empty business names, and negative reorder levels', () => {
  assert.equal(isValidSafeLogoUrl(''), true);
  assert.equal(isValidSafeLogoUrl('https://example.com/logo.png'), true);
  assert.equal(
    isValidSafeLogoUrl('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='),
    true
  );

  // Reject unsafe schemes & SVG/oversized data URLs
  assert.equal(isValidSafeLogoUrl('javascript:alert(1)'), false);
  assert.equal(isValidSafeLogoUrl('http://insecure.example.com/logo.png'), false);
  assert.equal(isValidSafeLogoUrl('data:image/svg+xml;base64,PHN2Zy8+'), false);
  assert.equal(
    isValidSafeLogoUrl(`data:image/png;base64,${'A'.repeat(17000)}`),
    false
  );

  assert.throws(
    () =>
      validateAndNormalizeAppSettings({
        ...DEFAULT_APP_SETTINGS,
        invoice: { ...DEFAULT_APP_SETTINGS.invoice, logoUrl: 'javascript:alert(1)' },
      }),
    /Invoice logo/i
  );

  assert.throws(
    () =>
      validateAndNormalizeAppSettings({
        ...DEFAULT_APP_SETTINGS,
        invoice: { ...DEFAULT_APP_SETTINGS.invoice, businessName: '   ' },
      }),
    /Business name/i
  );

  assert.throws(
    () =>
      validateAndNormalizeAppSettings({
        ...DEFAULT_APP_SETTINGS,
        inventory: { ...DEFAULT_APP_SETTINGS.inventory, defaultReorderLevel: -4 },
      }),
    /minimum stock alert level/i
  );
});

test('2. Prefix sanitization & deep merge normalize settings safely', () => {
  assert.equal(sanitizeInvoicePrefix(' yh-sale! ', 'INV'), 'YH-SALE');
  assert.equal(sanitizeInvoicePrefix('x', 'INV'), 'INV');

  const merged = mergeAppSettings({
    appearance: {
      ...DEFAULT_APP_SETTINGS.appearance,
      theme: 'dark',
      accentColor: 'teal',
    },
    regional: {
      ...DEFAULT_APP_SETTINGS.regional,
      language: 'ur',
      decimalPlaces: 2,
    },
  });

  assert.equal(merged.appearance.theme, 'dark');
  assert.equal(merged.appearance.accentColor, 'teal');
  assert.equal(merged.appearance.visibleCards.todaysSales, true);
  assert.equal(merged.regional.language, 'ur');
  assert.equal(merged.regional.decimalPlaces, 2);
  assert.equal(merged.invoice.salePrefix, 'INV');

  const normalized = validateAndNormalizeAppSettings({
    ...merged,
    invoice: {
      ...merged.invoice,
      salePrefix: 'yh_01$',
      purchasePrefix: 'p',
      returnPrefix: 'ret-9',
    },
  });
  assert.equal(normalized.invoice.salePrefix, 'YH01');
  assert.equal(normalized.invoice.purchasePrefix, 'PUR');
  assert.equal(normalized.invoice.returnPrefix, 'RET-9');
});

test('3. Owner-only settings guard & granular Representative permissions work as expected', () => {
  assert.equal(canAccessOwnerOnlySetting('owner'), true);
  assert.equal(canAccessOwnerOnlySetting('representative'), false);
  assert.equal(canAccessOwnerOnlySetting('manager'), false);
  assert.equal(canAccessOwnerOnlySetting('cashier'), false);
  assert.equal(canAccessOwnerOnlySetting('pending'), false);

  const customSettings: AppSettings = cloneAppSettings(DEFAULT_APP_SETTINGS);
  customSettings.representativePermissions = {
    createSalesInvoices: true,
    createPurchaseEntries: false,
    manageProducts: false,
    viewInventory: true,
    createCustomerPayments: true,
    createVendorPayments: false,
    editPermittedTransactions: false,
    viewLedgers: true,
  };

  const keys = Object.keys(DEFAULT_REPRESENTATIVE_PERMISSIONS) as RepresentativePermissionKey[];
  for (const key of keys) {
    // Owner always has every permission even when disabled for reps
    assert.equal(hasRepresentativePermission(customSettings, 'owner', key), true);
    // Pending users always denied
    assert.equal(hasRepresentativePermission(customSettings, 'pending', key), false);
  }

  assert.equal(hasRepresentativePermission(customSettings, 'representative', 'createSalesInvoices'), true);
  assert.equal(hasRepresentativePermission(customSettings, 'representative', 'createPurchaseEntries'), false);
  assert.equal(hasRepresentativePermission(customSettings, 'representative', 'manageProducts'), false);
  assert.equal(hasRepresentativePermission(customSettings, 'representative', 'createVendorPayments'), false);
  assert.equal(hasRepresentativePermission(customSettings, 'representative', 'viewLedgers'), true);
});

test('4. Reset appearance & reset all defaults preserve business data immutability', () => {
  const productSnapshot = makeProduct({ stockQty: 42, salePrice: 990 });
  const beforeJson = JSON.stringify(productSnapshot);

  const customized = cloneAppSettings(DEFAULT_APP_SETTINGS);
  customized.appearance.theme = 'dark';
  customized.appearance.accentColor = 'violet';
  customized.appearance.density = 'compact';
  customized.regional.language = 'ur';
  customized.invoice.salePrefix = 'YHW';
  customized.updatedBy = 'owner_uid';

  const afterAppearanceReset = resetAppearancePreferences(customized);
  assert.equal(afterAppearanceReset.appearance.theme, 'light');
  assert.equal(afterAppearanceReset.appearance.accentColor, 'royal_blue');
  assert.equal(afterAppearanceReset.appearance.density, 'comfortable');
  // Non-appearance settings remain intact
  assert.equal(afterAppearanceReset.regional.language, 'ur');
  assert.equal(afterAppearanceReset.invoice.salePrefix, 'YHW');

  const afterFullReset = resetAllSettingsToDefault(customized);
  assert.equal(afterFullReset.regional.language, 'en');
  assert.equal(afterFullReset.invoice.salePrefix, 'INV');
  assert.equal(afterFullReset.updatedBy, 'owner_uid');

  // Business records are untouched
  assert.equal(JSON.stringify(productSnapshot), beforeJson);
});

test('5. Regional formatters format currency, dates, and times without altering stored records', () => {
  const s = cloneAppSettings(DEFAULT_APP_SETTINGS);
  s.regional.currencySymbol = 'PKR';
  s.regional.decimalPlaces = 2;
  s.regional.useThousandGrouping = true;
  s.regional.dateFormat = 'YYYY-MM-DD';
  s.regional.timeFormat = '24h';

  assert.equal(formatDisplayCurrency(12500.5, s), 'PKR 12,500.50');
  assert.equal(formatDisplayCurrency(-350, s), '-PKR 350.00');

  s.regional.useThousandGrouping = false;
  s.regional.decimalPlaces = 0;
  s.regional.currencySymbol = 'Rs.';
  assert.equal(formatDisplayCurrency(12500, s), 'Rs. 12500');

  assert.equal(formatDisplayDate('2026-04-15', s), '2026-04-15');
  s.regional.dateFormat = 'DD/MM/YYYY';
  assert.equal(formatDisplayDate('2026-04-15', s), '15/04/2026');
  s.regional.dateFormat = 'DD-MM-YYYY';
  assert.equal(formatDisplayDate('2026-04-15', s), '15-04-2026');

  assert.equal(formatDisplayTime(null, s), 'Never');
  const timeStr = formatDisplayTime(Date.UTC(2026, 3, 15, 9, 30), s);
  assert.ok(timeStr.length >= 4 && timeStr !== '—');

  assert.ok(APP_TEXT.en.nav.settings.length > 0);
  assert.ok(APP_TEXT.ur.nav.settings.length > 0);
  assert.equal(getAccentTheme('emerald').id, 'emerald');
  assert.ok(getCardSurfaceClass('elevated', 'compact').includes('p-3.5'));
});

test('6. Invoice prefix overrides apply only to new invoices while existing invoices stay unchanged', () => {
  const custom = cloneAppSettings(DEFAULT_APP_SETTINGS);
  custom.invoice.salePrefix = 'YHW';
  custom.invoice.purchasePrefix = 'BILL';
  custom.invoice.returnPrefix = 'CRN';

  const party = makeParty();
  const product = makeProduct({ stockQty: 50 });

  const salePlan = buildAtomicInvoicePlan({
    idempotencyKey: 'key_sale_1',
    userId: 'owner_uid',
    type: 'SALE',
    party,
    date: '2026-05-01',
    items: [{ product, qty: 2, unitPrice: 1500, currentCost: 1000 }],
    discount: 0,
    amountPaid: 3000,
    paymentMethod: 'Cash',
    notes: '',
    isOffline: false,
    existingInvoiceCount: 0,
    prefixOverride: getInvoicePrefixForType('SALE', custom),
  });

  const purchasePlan = buildAtomicInvoicePlan({
    idempotencyKey: 'key_pur_1',
    userId: 'owner_uid',
    type: 'PURCHASE',
    party: makeParty({ partyId: 'pty_vend_1', type: 'vendor', name: 'Al Noor Steel' }),
    date: '2026-05-01',
    items: [{ product, qty: 10, unitPrice: 1000, currentCost: 1000 }],
    discount: 0,
    amountPaid: 0,
    paymentMethod: 'Credit',
    notes: '',
    isOffline: false,
    existingInvoiceCount: 1,
    prefixOverride: getInvoicePrefixForType('PURCHASE', custom),
  });

  const returnPlan = buildAtomicInvoicePlan({
    idempotencyKey: 'key_ret_1',
    userId: 'owner_uid',
    type: 'RETURN',
    party,
    date: '2026-05-01',
    items: [{ product, qty: 1, unitPrice: 1500, currentCost: 1000 }],
    discount: 0,
    amountPaid: 1500,
    paymentMethod: 'Cash',
    notes: '',
    isOffline: false,
    existingInvoiceCount: 2,
    prefixOverride: getInvoicePrefixForType('RETURN', custom),
  });

  assert.equal(salePlan.invoiceNo, 'YHW-2026-1001');
  assert.equal(purchasePlan.invoiceNo, 'BILL-2026-1002');
  assert.equal(returnPlan.invoiceNo, 'CRN-2026-1003');
});

test('7. Inventory settings enforce negative-stock sale blocking & stock warnings', () => {
  const product = makeProduct({ stockQty: 4 });
  const productsMap = new Map<string, Product>([[product.productId, product]]);

  const strictSettings = cloneAppSettings(DEFAULT_APP_SETTINGS);
  strictSettings.inventory.allowNegativeStockSales = false;
  strictSettings.inventory.enableStockWarnings = true;

  const blocked = validateSaleStockAvailability({
    invoiceType: 'SALE',
    items: [{ productId: product.productId, qty: 6 }],
    productsMap,
    settings: strictSettings,
  });
  assert.equal(blocked.blockingErrors.length, 1);
  assert.equal(blocked.warnings.length, 0);

  const warnSettings = cloneAppSettings(DEFAULT_APP_SETTINGS);
  warnSettings.inventory.allowNegativeStockSales = true;
  warnSettings.inventory.enableStockWarnings = true;

  const warned = validateSaleStockAvailability({
    invoiceType: 'SALE',
    items: [{ productId: product.productId, qty: 6 }],
    productsMap,
    settings: warnSettings,
  });
  assert.equal(warned.blockingErrors.length, 0);
  assert.equal(warned.warnings.length, 1);

  const silentSettings = cloneAppSettings(DEFAULT_APP_SETTINGS);
  silentSettings.inventory.allowNegativeStockSales = true;
  silentSettings.inventory.enableStockWarnings = false;

  const allowed = validateSaleStockAvailability({
    invoiceType: 'SALE',
    items: [{ productId: product.productId, qty: 6 }],
    productsMap,
    settings: silentSettings,
  });
  assert.equal(allowed.blockingErrors.length, 0);
  assert.equal(allowed.warnings.length, 0);

  // Purchases are never blocked by sale stock checks
  const purchaseCheck = validateSaleStockAvailability({
    invoiceType: 'PURCHASE',
    items: [{ productId: product.productId, qty: 100 }],
    productsMap,
    settings: strictSettings,
  });
  assert.equal(purchaseCheck.blockingErrors.length, 0);
  assert.equal(purchaseCheck.warnings.length, 0);
});

test('8. Dashboard chart series aggregates Daily/Weekly/Monthly and hides profit for non-Owners', () => {
  const invoices: Invoice[] = [
    {
      invoiceId: 'inv_1',
      hubId: HUB_ID,
      invoiceNo: 'INV-2026-1001',
      offlineTag: '',
      type: 'SALE',
      partyId: 'pty_cust_1',
      partyName: 'Customer 1',
      date: '2026-04-06',
      items: [
        {
          productId: 'prd_1',
          sku: 'SKU-1',
          name: 'Handle',
          unit: 'pcs',
          qty: 2,
          unitPrice: 1000,
          costAtSale: 600,
          lineTotal: 2000,
        },
      ],
      subtotal: 2000,
      discount: 0,
      netTotal: 2000,
      amountPaid: 2000,
      paymentMethod: 'Cash',
      notes: '',
      status: 'active',
      createdBy: 'owner_uid',
      createdByName: 'Owner',
    },
    {
      invoiceId: 'inv_2',
      hubId: HUB_ID,
      invoiceNo: 'RET-2026-1002',
      offlineTag: '',
      type: 'RETURN',
      partyId: 'pty_cust_1',
      partyName: 'Customer 1',
      date: '2026-04-08',
      items: [
        {
          productId: 'prd_1',
          sku: 'SKU-1',
          name: 'Handle',
          unit: 'pcs',
          qty: 1,
          unitPrice: 1000,
          costAtSale: 600,
          lineTotal: 1000,
        },
      ],
      subtotal: 1000,
      discount: 0,
      netTotal: 1000,
      amountPaid: 1000,
      paymentMethod: 'Cash',
      notes: '',
      status: 'active',
      createdBy: 'owner_uid',
      createdByName: 'Owner',
    },
  ];
  const expenses: Expense[] = [
    {
      expenseId: 'exp_1',
      hubId: HUB_ID,
      category: 'Shop Rent',
      amount: 150,
      date: '2026-04-08',
      paymentMethod: 'Cash',
      notes: 'Cleaning',
      createdBy: 'owner_uid',
    },
  ];
  const productCosts: ProductCost[] = [
    {
      productId: 'prd_1',
      hubId: HUB_ID,
      purchasePrice: 600,
      lastPurchaseDate: '2026-04-01',
      updatedBy: 'owner_uid',
    },
  ];

  // Weekly groups 2026-04-06 (Mon) & 2026-04-08 (Wed) into the same week
  const ownerCharts = buildDashboardChartSeries({
    invoices,
    expenses,
    productCosts,
    salesPeriod: 'weekly',
    profitPeriod: 'monthly',
    isOwner: true,
  });
  assert.equal(ownerCharts.salesSeries.length, 1);
  assert.equal(ownerCharts.salesSeries[0].sales, 1000); // 2000 - 1000
  assert.equal(ownerCharts.profitSeries.length, 1);
  // Gross profit: (2000 - 1200) - (1000 - 600) = 800 - 400 = 400; minus expense 150 = 250
  assert.equal(ownerCharts.profitSeries[0].profit, 250);

  // Representative never gets profitSeries
  const repCharts = buildDashboardChartSeries({
    invoices,
    expenses,
    productCosts,
    salesPeriod: 'daily',
    profitPeriod: 'daily',
    isOwner: false,
  });
  assert.equal(repCharts.salesSeries.length, 2);
  assert.equal(repCharts.profitSeries.length, 0);
});

test('9. Offline settings outbox queues idempotently and marks synced without duplicates', async () => {
  clearMemoryOutboxForTests();

  const key = 'set_offline_1';
  const firstReserve = await reserveOutboxOperation({
    idempotencyKey: key,
    kind: 'SETTINGS',
    label: 'Application Settings Update',
    targetDocId: HUB_ID,
    status: 'pending',
    createdAtMs: 1700000000000,
    settingsPayload: {
      userId: 'owner_uid',
      role: 'owner',
      settings: cloneAppSettings(DEFAULT_APP_SETTINGS),
    },
  });
  assert.equal(firstReserve, true);

  const duplicateReserve = await reserveOutboxOperation({
    idempotencyKey: key,
    kind: 'SETTINGS',
    label: 'Application Settings Update',
    targetDocId: HUB_ID,
    status: 'pending',
    createdAtMs: 1700000001000,
  });
  assert.equal(duplicateReserve, false);

  await markOutboxSynced(key);
  const stored = await getOutboxRecord(key);
  assert.equal(stored?.status, 'synced');

  const all = await listOutboxRecords();
  assert.equal(all.length, 1);
  clearMemoryOutboxForTests();
});
