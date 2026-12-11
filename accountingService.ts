import {
  doc,
  getDoc,
  increment,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  waitForPendingWrites,
  writeBatch,
  deleteDoc,
} from 'firebase/firestore';
import type { User as FirebaseUser } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  BOOTSTRAPPED_OWNER_EMAIL,
  HUB_ID,
  type AppSettings,
  type Expense,
  type ExpenseCategory,
  type Invoice,
  type InvoiceType,
  type LedgerEntry,
  type Party,
  type PartyType,
  type PaymentMethod,
  type Product,
  type ProductCost,
  type StockAdjustment,
  type UserProfile,
  type UserRole,
} from '../types';
import {
  buildAtomicInvoicePlan,
  buildProductCostSavePlan,
  buildVoidInvoicePlan,
  cleanStr,
  formatPKR,
  sanitizeIdempotencyKey,
  todayISO,
} from './accountingEngine';
import {
  getOutboxRecord,
  listOutboxRecords,
  markAllPendingOutboxSynced,
  markOutboxSynced,
  releaseOutboxReservation,
  reserveOutboxOperation,
  setLastSyncTimestampMs,
  type OfflineStockAdjustmentPayload,
} from './offlineOutbox';
import {
  buildDeterministicAdjustmentId,
  buildStockAdjustmentRecord,
  executeStockAdjustmentTransaction,
  reconcileOfflineStockAdjustments,
  type StockAdjustmentExecutionResult,
} from './stockAdjustmentEngine';
import {
  buildWalkInCashParty,
  formatMobileDisplay,
  normalizeMobileNumber,
} from './customerMobileEngine';
import {
  getInvoicePrefixForType,
  hasRepresentativePermission,
  validateSaleStockAvailability,
} from './settingsEngine';
import { reconcilePendingSettingsOutbox } from './settingsService';

export { formatPKR, todayISO };

export function makeSafeId(prefix: string): string {
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16) || 'doc';
  const rand = Math.random().toString(36).slice(2, 8);
  return `${cleanPrefix}_${Date.now()}_${rand}`;
}

async function runStockAdjustmentFirestoreTx(
  payload: OfflineStockAdjustmentPayload
): Promise<StockAdjustmentExecutionResult> {
  const prodRef = doc(db, 'products', payload.productId);
  const adjRef = doc(db, 'stock_adjustments', payload.adjustmentId);

  return runTransaction(db, async (tx) => {
    return executeStockAdjustmentTransaction(
      {
        getProduct: async () => {
          const snap = await tx.get(prodRef);
          return snap.exists() ? (snap.data() as Product) : null;
        },
        getAdjustment: async () => {
          const snap = await tx.get(adjRef);
          return snap.exists() ? (snap.data() as StockAdjustment) : null;
        },
        updateProductStock: (_productId, newStockQty) => {
          tx.update(prodRef, {
            stockQty: newStockQty,
            updatedAt: serverTimestamp(),
          });
        },
        createAdjustment: (record) => {
          tx.set(adjRef, {
            ...record,
            createdAt: serverTimestamp(),
          });
        },
      },
      {
        adjustmentId: payload.adjustmentId,
        userId: payload.userId,
        role: payload.role,
        active: payload.active,
        productId: payload.productId,
        sku: payload.sku,
        productName: payload.productName,
        expectedSystemQty: payload.expectedSystemQty,
        physicalQty: payload.physicalQty,
        date: payload.date,
        reason: payload.reason,
        notes: payload.notes,
      }
    );
  });
}

export async function reconcileOfflineSync(): Promise<number> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return 0;
  }
  try {
    await waitForPendingWrites(db);
    const regularCount = await markAllPendingOutboxSynced({
      excludeKinds: ['STOCK_ADJUSTMENT', 'SETTINGS'],
    });
    const records = await listOutboxRecords();
    const settingsSynced = await reconcilePendingSettingsOutbox(records);
    const adjRes = await reconcileOfflineStockAdjustments(
      records,
      runStockAdjustmentFirestoreTx
    );
    setLastSyncTimestampMs(Date.now());
    return regularCount + settingsSynced + adjRes.syncedCount + adjRes.skippedCount;
  } catch {
    return 0;
  }
}

export async function ensureUserProfile(firebaseUser: FirebaseUser): Promise<UserProfile> {
  const userRef = doc(db, 'users', firebaseUser.uid);
  const path = `users/${firebaseUser.uid}`;
  try {
    const snap = await getDoc(userRef);
    const isOwnerEmail =
      firebaseUser.email?.toLowerCase() === BOOTSTRAPPED_OWNER_EMAIL.toLowerCase() &&
      firebaseUser.emailVerified;

    if (!snap.exists()) {
      const profile: UserProfile = {
        uid: firebaseUser.uid,
        name: cleanStr(
          firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'Staff Member',
          80
        ),
        email: cleanStr(firebaseUser.email || 'user@yahyahub.local', 120),
        role: isOwnerEmail ? 'owner' : 'pending',
        active: isOwnerEmail,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(userRef, profile);
      return profile;
    }

    const existing = snap.data() as UserProfile;
    if (isOwnerEmail && (existing.role !== 'owner' || !existing.active)) {
      await updateDoc(userRef, {
        role: 'owner',
        active: true,
        updatedAt: serverTimestamp(),
      });
      return { ...existing, role: 'owner', active: true };
    }
    return existing;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateStaffRole(
  targetUid: string,
  role: UserRole,
  active: boolean
): Promise<void> {
  const path = `users/${targetUid}`;
  try {
    await updateDoc(doc(db, 'users', targetUid), {
      role,
      active,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveParty(
  userId: string,
  input: {
    partyId?: string;
    name: string;
    urduName: string;
    type: PartyType;
    phone: string;
    city: string;
    openingBalance: number;
    creditLimit: number;
  },
  existingParty?: Party,
  options?: { role?: UserRole; settings?: AppSettings }
): Promise<string> {
  const isEdit = Boolean(existingParty);
  if (options?.role && options?.settings) {
    if (isEdit) {
      if (!hasRepresentativePermission(options.settings, options.role, 'editPermittedTransactions')) {
        throw new Error('Your role does not currently have permission to edit parties.');
      }
    } else if (
      !hasRepresentativePermission(options.settings, options.role, 'createSalesInvoices') &&
      !hasRepresentativePermission(options.settings, options.role, 'createPurchaseEntries') &&
      !hasRepresentativePermission(options.settings, options.role, 'editPermittedTransactions')
    ) {
      throw new Error('Your role does not currently have permission to create parties.');
    }
  }
  const partyId = existingParty?.partyId || makeSafeId('pty');
  const path = `parties/${partyId}`;

  try {
    const batch = writeBatch(db);
    const partyRef = doc(db, 'parties', partyId);

    const normalizedPhone = normalizeMobileNumber(input.phone);
    const formattedPhone = normalizedPhone
      ? formatMobileDisplay(normalizedPhone)
      : cleanStr(input.phone, 30);

    if (isEdit && existingParty) {
      batch.update(partyRef, {
        name: cleanStr(input.name, 100),
        urduName: cleanStr(input.urduName, 100),
        type: input.type,
        phone: formattedPhone,
        city: cleanStr(input.city, 60),
        creditLimit: Math.max(0, Number(input.creditLimit) || 0),
        updatedAt: serverTimestamp(),
      });
    } else {
      const opening = Number(input.openingBalance) || 0;
      batch.set(partyRef, {
        partyId,
        hubId: HUB_ID,
        name: cleanStr(input.name, 100),
        urduName: cleanStr(input.urduName, 100),
        type: input.type,
        phone: formattedPhone,
        city: cleanStr(input.city, 60),
        openingBalance: opening,
        currentBalance: opening,
        creditLimit: Math.max(0, Number(input.creditLimit) || 0),
        createdBy: userId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (opening !== 0) {
        const entryId = `ldg_open_${partyId}`.slice(0, 128);
        batch.set(doc(db, 'ledger_entries', entryId), {
          entryId,
          hubId: HUB_ID,
          partyId,
          partyName: cleanStr(input.name, 100),
          invoiceId: '',
          invoiceNo: '',
          entryType: 'OPENING',
          date: todayISO(),
          debit: opening > 0 ? opening : 0,
          credit: opening < 0 ? Math.abs(opening) : 0,
          paymentMethod: 'Adjustment',
          notes: 'Opening balance',
          createdBy: userId,
          createdAt: serverTimestamp(),
        });
      }
    }

    await batch.commit();
    return partyId;
  } catch (error) {
    handleFirestoreError(error, isEdit ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function saveProduct(
  userId: string,
  input: {
    sku: string;
    name: string;
    urduAlias: string;
    category: string;
    unit: string;
    primaryVendorId: string;
    salePrice: number;
    purchasePrice?: number;
    stockQty: number;
    reorderLevel: number;
  },
  existingProduct?: Product,
  canEditCost = true,
  existingCost?: ProductCost,
  options?: { allowDirectStockUpdate?: boolean; role?: UserRole; settings?: AppSettings }
): Promise<string> {
  if (
    options?.role &&
    options?.settings &&
    !hasRepresentativePermission(options.settings, options.role, 'manageProducts')
  ) {
    throw new Error('Your role does not currently have permission to create or edit products.');
  }
  const isEdit = Boolean(existingProduct);
  const productId = existingProduct?.productId || makeSafeId('prd');
  const path = `products/${productId}`;

  try {
    const batch = writeBatch(db);
    const prodRef = doc(db, 'products', productId);

    if (isEdit && existingProduct) {
      batch.update(prodRef, {
        sku: cleanStr(input.sku, 40),
        name: cleanStr(input.name, 120),
        urduAlias: cleanStr(input.urduAlias, 120),
        category: cleanStr(input.category, 60),
        unit: cleanStr(input.unit, 24),
        primaryVendorId: cleanStr(input.primaryVendorId, 128),
        salePrice: Math.max(0, Number(input.salePrice) || 0),
        stockQty: options?.allowDirectStockUpdate
          ? Number(input.stockQty) || 0
          : existingProduct.stockQty,
        reorderLevel: Math.max(0, Number(input.reorderLevel) || 0),
        updatedAt: serverTimestamp(),
      });

      const costPlan = buildProductCostSavePlan({
        isEdit: true,
        canEditCost,
        purchasePriceInput: input.purchasePrice,
        existingCost,
        today: todayISO(),
      });

      if (costPlan.operation === 'update') {
        batch.update(doc(db, 'product_costs', productId), {
          purchasePrice: costPlan.purchasePrice,
          lastPurchaseDate: costPlan.lastPurchaseDate,
          updatedBy: userId,
          updatedAt: serverTimestamp(),
        });
      } else if (costPlan.operation === 'create') {
        batch.set(doc(db, 'product_costs', productId), {
          productId,
          hubId: HUB_ID,
          purchasePrice: costPlan.purchasePrice,
          lastPurchaseDate: costPlan.lastPurchaseDate,
          updatedBy: userId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } else {
      batch.set(prodRef, {
        productId,
        hubId: HUB_ID,
        sku: cleanStr(input.sku, 40),
        name: cleanStr(input.name, 120),
        urduAlias: cleanStr(input.urduAlias, 120),
        category: cleanStr(input.category, 60),
        unit: cleanStr(input.unit, 24),
        primaryVendorId: cleanStr(input.primaryVendorId, 128),
        salePrice: Math.max(0, Number(input.salePrice) || 0),
        stockQty: Number(input.stockQty) || 0,
        reorderLevel: Math.max(0, Number(input.reorderLevel) || 0),
        createdBy: userId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const costPlan = buildProductCostSavePlan({
        isEdit: false,
        canEditCost,
        purchasePriceInput: input.purchasePrice,
        today: todayISO(),
      });
      if (costPlan.operation === 'create') {
        batch.set(doc(db, 'product_costs', productId), {
          productId,
          hubId: HUB_ID,
          purchasePrice: costPlan.purchasePrice,
          lastPurchaseDate: costPlan.lastPurchaseDate,
          updatedBy: userId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    await batch.commit();
    return productId;
  } catch (error) {
    handleFirestoreError(error, isEdit ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function saveAtomicInvoice(params: {
  idempotencyKey?: string;
  userId: string;
  userName: string;
  type: InvoiceType;
  party: Party;
  partyNameOverride?: string;
  createPartyBeforeInvoice?: boolean;
  date: string;
  items: Array<{
    product: Product;
    qty: number;
    unitPrice: number;
    currentCost: number;
    currentCostMissing?: boolean;
    hasExistingCostRecord?: boolean;
  }>;
  discount: number;
  amountPaid: number;
  paymentMethod: PaymentMethod;
  notes: string;
  isOffline: boolean;
  existingInvoiceCount: number;
  role?: UserRole;
  settings?: AppSettings;
}): Promise<{ invoiceId: string; invoiceNo: string; offlineTag: string; duplicateSkipped?: boolean }> {
  const {
    userId,
    userName,
    type,
    party,
    partyNameOverride,
    createPartyBeforeInvoice = false,
    date,
    items,
    discount,
    amountPaid,
    paymentMethod,
    notes,
    isOffline,
    existingInvoiceCount,
    role,
    settings,
  } = params;

  if (role && settings) {
    const reqPerm = type === 'PURCHASE' ? 'createPurchaseEntries' : 'createSalesInvoices';
    if (!hasRepresentativePermission(settings, role, reqPerm)) {
      throw new Error(
        type === 'PURCHASE'
          ? 'Representative permission to create purchase bills is disabled in Settings.'
          : 'Representative permission to create sales/return invoices is disabled in Settings.'
      );
    }
  }

  if (type === 'SALE' && settings && !settings.inventory.allowNegativeStockSales) {
    const pMap = new Map<string, Product>();
    for (const row of items) {
      pMap.set(row.product.productId, row.product);
    }
    const stockCheck = validateSaleStockAvailability({
      invoiceType: type,
      items: items.map((r) => ({ productId: r.product.productId, qty: r.qty })),
      productsMap: pMap,
      settings,
    });
    if (stockCheck.blockingErrors.length > 0) {
      throw new Error(stockCheck.blockingErrors[0]);
    }
  }

  const invoicePartyName = cleanStr(partyNameOverride || party.name, 100) || party.name;
  const key = sanitizeIdempotencyKey(params.idempotencyKey);
  const plan = buildAtomicInvoicePlan({
    idempotencyKey: key,
    userId,
    type,
    party,
    partyNameOverride: invoicePartyName,
    date,
    items,
    discount,
    amountPaid,
    paymentMethod,
    notes,
    isOffline,
    existingInvoiceCount,
    prefixOverride: settings ? getInvoicePrefixForType(type, settings) : undefined,
  });

  const reserved = await reserveOutboxOperation({
    idempotencyKey: key,
    kind: 'INVOICE',
    label: `${type} ${plan.invoiceNo} · ${invoicePartyName}`,
    targetDocId: plan.invoiceId,
    status: 'pending',
    createdAtMs: Date.now(),
  });

  if (!reserved) {
    return {
      invoiceId: plan.invoiceId,
      invoiceNo: plan.invoiceNo,
      offlineTag: plan.offlineTag,
      duplicateSkipped: true,
    };
  }

  const costExistsMap = new Map<string, boolean>();
  for (const row of items) {
    costExistsMap.set(row.product.productId, Boolean(row.hasExistingCostRecord));
  }

  try {
    const batch = writeBatch(db);

    if (createPartyBeforeInvoice) {
      batch.set(doc(db, 'parties', party.partyId), {
        partyId: party.partyId,
        hubId: HUB_ID,
        name: cleanStr(party.name, 100),
        urduName: cleanStr(party.urduName || '', 100),
        type: party.type,
        phone: cleanStr(party.phone || '', 30),
        city: cleanStr(party.city || '', 60),
        openingBalance: 0,
        currentBalance: plan.partyBalanceDelta,
        creditLimit: Math.max(0, Number(party.creditLimit) || 0),
        createdBy: userId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (plan.partyBalanceDelta !== 0) {
      batch.update(doc(db, 'parties', party.partyId), {
        currentBalance: increment(plan.partyBalanceDelta),
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(doc(db, 'invoices', plan.invoiceId), {
      invoiceId: plan.invoiceId,
      hubId: HUB_ID,
      invoiceNo: cleanStr(plan.invoiceNo, 40),
      offlineTag: cleanStr(plan.offlineTag, 40),
      type,
      partyId: party.partyId,
      partyName: invoicePartyName,
      date,
      items: plan.lineItems,
      subtotal: plan.subtotal,
      discount: plan.discount,
      netTotal: plan.netTotal,
      amountPaid: plan.amountPaid,
      paymentMethod,
      notes: cleanStr(notes, 300),
      status: 'active',
      createdBy: userId,
      createdByName: cleanStr(userName, 80),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    for (const adj of plan.stockAdjustments) {
      batch.update(doc(db, 'products', adj.productId), {
        stockQty: increment(adj.stockDelta),
        updatedAt: serverTimestamp(),
      });

      if (type === 'PURCHASE' && typeof adj.newWeightedCost === 'number') {
        const costRef = doc(db, 'product_costs', adj.productId);
        if (costExistsMap.get(adj.productId)) {
          batch.update(costRef, {
            purchasePrice: Math.max(0, adj.newWeightedCost),
            lastPurchaseDate: date,
            updatedBy: userId,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(costRef, {
            productId: adj.productId,
            hubId: HUB_ID,
            purchasePrice: Math.max(0, adj.newWeightedCost),
            lastPurchaseDate: date,
            updatedBy: userId,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }
    }

    for (const row of plan.ledgerRows) {
      batch.set(doc(db, 'ledger_entries', row.entryId), {
        ...row,
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();
    if (!isOffline && typeof navigator !== 'undefined' && navigator.onLine) {
      void markOutboxSynced(key);
    }

    return {
      invoiceId: plan.invoiceId,
      invoiceNo: plan.invoiceNo,
      offlineTag: plan.offlineTag,
    };
  } catch (error) {
    await releaseOutboxReservation(key);
    handleFirestoreError(error, OperationType.WRITE, `invoices/${plan.invoiceId}`);
  }
}

export async function voidInvoice(
  userId: string,
  invoice: Invoice,
  productsMap: Map<string, Product>,
  party: Party | undefined,
  context?: {
    productCosts?: Record<string, ProductCost>;
    allInvoices?: Invoice[];
  }
): Promise<void> {
  if (invoice.status === 'voided') return;
  const path = `invoices/${invoice.invoiceId}`;
  const plan = buildVoidInvoicePlan(invoice, {
    productsMap,
    productCosts: context?.productCosts,
    allInvoices: context?.allInvoices,
  });

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'invoices', invoice.invoiceId), {
      status: 'voided',
      updatedAt: serverTimestamp(),
    });

    for (const adj of plan.stockDeltas) {
      if (productsMap.has(adj.productId)) {
        batch.update(doc(db, 'products', adj.productId), {
          stockQty: increment(adj.stockDelta),
          updatedAt: serverTimestamp(),
        });
      }
    }

    for (const costUpd of plan.costUpdates) {
      const costRef = doc(db, 'product_costs', costUpd.productId);
      const existingCost = context?.productCosts?.[costUpd.productId];
      if (existingCost) {
        batch.update(costRef, {
          purchasePrice: Math.max(0, costUpd.newPurchasePrice),
          lastPurchaseDate: costUpd.lastPurchaseDate,
          updatedBy: userId,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(costRef, {
          productId: costUpd.productId,
          hubId: HUB_ID,
          purchasePrice: Math.max(0, costUpd.newPurchasePrice),
          lastPurchaseDate: costUpd.lastPurchaseDate,
          updatedBy: userId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    if (party) {
      if (plan.partyBalanceDelta !== 0) {
        batch.update(doc(db, 'parties', party.partyId), {
          currentBalance: increment(plan.partyBalanceDelta),
          updatedAt: serverTimestamp(),
        });
      }

      const entryId = `ldg_void_${invoice.invoiceId}`.slice(0, 128);
      batch.set(doc(db, 'ledger_entries', entryId), {
        entryId,
        hubId: HUB_ID,
        partyId: party.partyId,
        partyName: cleanStr(party.name, 100),
        invoiceId: invoice.invoiceId,
        invoiceNo: invoice.invoiceNo,
        entryType: plan.entryType,
        date: todayISO(),
        debit: plan.debit,
        credit: plan.credit,
        paymentMethod: 'Adjustment',
        notes: `Voided invoice ${invoice.invoiceNo}`,
        createdBy: userId,
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function recordLedgerPayment(params: {
  idempotencyKey?: string;
  userId: string;
  party: Party;
  direction: 'RECEIVED' | 'MADE';
  amount: number;
  date: string;
  paymentMethod: PaymentMethod;
  notes: string;
  isOffline?: boolean;
  role?: UserRole;
  settings?: AppSettings;
}): Promise<{ duplicateSkipped?: boolean }> {
  const { userId, party, direction, amount, date, paymentMethod, notes, isOffline, role, settings } = params;
  if (role && settings) {
    const reqPerm = direction === 'RECEIVED' ? 'createCustomerPayments' : 'createVendorPayments';
    if (!hasRepresentativePermission(settings, role, reqPerm)) {
      throw new Error(
        direction === 'RECEIVED'
          ? 'Representative permission to record customer receipts is disabled in Settings.'
          : 'Representative permission to record vendor payments is disabled in Settings.'
      );
    }
  }
  const safeAmount = Math.max(0.01, Number(amount) || 0);
  const key = sanitizeIdempotencyKey(params.idempotencyKey);
  const entryId = `ldg_pay_${key}`.slice(0, 128);
  const path = `ledger_entries/${entryId}`;

  const reserved = await reserveOutboxOperation({
    idempotencyKey: key,
    kind: 'PAYMENT',
    label: `${direction === 'RECEIVED' ? 'Receipt' : 'Payout'} · ${party.name}`,
    targetDocId: entryId,
    status: 'pending',
    createdAtMs: Date.now(),
  });

  if (!reserved) {
    return { duplicateSkipped: true };
  }

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'ledger_entries', entryId), {
      entryId,
      hubId: HUB_ID,
      partyId: party.partyId,
      partyName: cleanStr(party.name, 100),
      invoiceId: '',
      invoiceNo: '',
      entryType: direction === 'RECEIVED' ? 'PAYMENT_RECEIVED' : 'PAYMENT_MADE',
      date,
      debit: direction === 'MADE' ? safeAmount : 0,
      credit: direction === 'RECEIVED' ? safeAmount : 0,
      paymentMethod,
      notes: cleanStr(
        notes || (direction === 'RECEIVED' ? 'Customer Cash Receipt' : 'Vendor Payout'),
        300
      ),
      createdBy: userId,
      createdAt: serverTimestamp(),
    });

    const balanceDelta = direction === 'RECEIVED' ? -safeAmount : safeAmount;
    batch.update(doc(db, 'parties', party.partyId), {
      currentBalance: increment(balanceDelta),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    if (!isOffline && typeof navigator !== 'undefined' && navigator.onLine) {
      void markOutboxSynced(key);
    }
    return {};
  } catch (error) {
    await releaseOutboxReservation(key);
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveExpense(
  userId: string,
  input: {
    category: ExpenseCategory;
    amount: number;
    date: string;
    paymentMethod: 'Cash' | 'Bank/JazzCash';
    notes: string;
  }
): Promise<string> {
  const expenseId = makeSafeId('exp');
  const path = `expenses/${expenseId}`;
  try {
    await setDoc(doc(db, 'expenses', expenseId), {
      expenseId,
      hubId: HUB_ID,
      category: input.category,
      amount: Math.max(1, Number(input.amount) || 0),
      date: input.date,
      paymentMethod: input.paymentMethod,
      notes: cleanStr(input.notes, 300),
      createdBy: userId,
      createdAt: serverTimestamp(),
    });
    return expenseId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteExpense(expenseId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'expenses', expenseId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `expenses/${expenseId}`);
  }
}

export async function seedStarterCatalog(userId: string): Promise<void> {
  try {
    const batch = writeBatch(db);
    const today = todayISO();

    const starterParties: Array<Omit<Party, 'createdAt' | 'updatedAt'>> = [
      {
        partyId: 'pty_ali_hardware',
        hubId: HUB_ID,
        name: 'Ali Hardware Store',
        urduName: 'علی ہارڈویئر سٹور',
        type: 'customer',
        phone: '0300-4129801',
        city: 'Lahore',
        openingBalance: 18500,
        currentBalance: 18500,
        creditLimit: 150000,
        createdBy: userId,
      },
      {
        partyId: 'pty_bilal_traders',
        hubId: HUB_ID,
        name: 'Bilal Traders',
        urduName: 'بلال ٹریڈرز',
        type: 'customer',
        phone: '0321-8451120',
        city: 'Gujranwala',
        openingBalance: 12000,
        currentBalance: 12000,
        creditLimit: 100000,
        createdBy: userId,
      },
      {
        partyId: 'pty_chenab_foundry',
        hubId: HUB_ID,
        name: 'Chenab Brass Foundry',
        urduName: 'چناب براس فاؤنڈری',
        type: 'vendor',
        phone: '0333-7710042',
        city: 'Gujranwala',
        openingBalance: -42000,
        currentBalance: -42000,
        creditLimit: 300000,
        createdBy: userId,
      },
      {
        partyId: 'pty_al_noor_steel',
        hubId: HUB_ID,
        name: 'Al-Noor Steel & Fittings',
        urduName: 'النور سٹیل فٹنگز',
        type: 'vendor',
        phone: '0345-6109934',
        city: 'Sialkot',
        openingBalance: -15000,
        currentBalance: -15000,
        creditLimit: 250000,
        createdBy: userId,
      },
      buildWalkInCashParty(userId),
    ];

    for (const p of starterParties) {
      batch.set(doc(db, 'parties', p.partyId), {
        ...p,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (p.openingBalance !== 0) {
        const entryId = `ldg_open_${p.partyId}`;
        batch.set(doc(db, 'ledger_entries', entryId), {
          entryId,
          hubId: HUB_ID,
          partyId: p.partyId,
          partyName: p.name,
          invoiceId: '',
          invoiceNo: '',
          entryType: 'OPENING',
          date: today,
          debit: p.openingBalance > 0 ? p.openingBalance : 0,
          credit: p.openingBalance < 0 ? Math.abs(p.openingBalance) : 0,
          paymentMethod: 'Adjustment',
          notes: 'Opening balance',
          createdBy: userId,
          createdAt: serverTimestamp(),
        });
      }
    }

    const starterProducts: Array<{
      prod: Omit<Product, 'createdAt' | 'updatedAt'>;
      cost: number;
    }> = [
      {
        prod: {
          productId: 'prd_brass_handle_8',
          hubId: HUB_ID,
          sku: 'YH-BH-08',
          name: '8" Solid Brass Door Handle',
          urduAlias: 'پیتل ہینڈل دروازہ brass handle darwaza',
          category: 'Door Locks & Handles',
          unit: 'pcs',
          primaryVendorId: 'pty_chenab_foundry',
          salePrice: 850,
          stockQty: 64,
          reorderLevel: 15,
          createdBy: userId,
        },
        cost: 610,
      },
      {
        prod: {
          productId: 'prd_mortise_lock',
          hubId: HUB_ID,
          sku: 'YH-DL-01',
          name: 'Heavy Duty Mortise Door Lock',
          urduAlias: 'دروازہ تالا لاک door lock tala',
          category: 'Door Locks & Handles',
          unit: 'pcs',
          primaryVendorId: 'pty_chenab_foundry',
          salePrice: 1850,
          stockQty: 38,
          reorderLevel: 12,
          createdBy: userId,
        },
        cost: 1320,
      },
      {
        prod: {
          productId: 'prd_curtain_bracket_12',
          hubId: HUB_ID,
          sku: 'YH-CB-12',
          name: '12mm Stainless Curtain Bracket',
          urduAlias: 'پردہ بریکٹ curtain bracket parda',
          category: 'Curtain Brackets',
          unit: 'box',
          primaryVendorId: 'pty_al_noor_steel',
          salePrice: 1200,
          stockQty: 42,
          reorderLevel: 10,
          createdBy: userId,
        },
        cost: 880,
      },
      {
        prod: {
          productId: 'prd_curtain_finial',
          hubId: HUB_ID,
          sku: 'YH-CF-04',
          name: 'Antique Brass Curtain Finial Pair',
          urduAlias: 'پردہ نوب گولڈن finial curtain cap',
          category: 'Curtain Brackets',
          unit: 'set',
          primaryVendorId: 'pty_chenab_foundry',
          salePrice: 460,
          stockQty: 9,
          reorderLevel: 12,
          createdBy: userId,
        },
        cost: 310,
      },
      {
        prod: {
          productId: 'prd_kitchen_rack',
          hubId: HUB_ID,
          sku: 'YH-KA-18',
          name: 'SS Dish & Cutlery Kitchen Basket',
          urduAlias: 'کچن باسکٹ ریک kitchen basket rack',
          category: 'Kitchen Accessories',
          unit: 'pcs',
          primaryVendorId: 'pty_al_noor_steel',
          salePrice: 3400,
          stockQty: 18,
          reorderLevel: 6,
          createdBy: userId,
        },
        cost: 2450,
      },
      {
        prod: {
          productId: 'prd_hydraulic_hinge',
          hubId: HUB_ID,
          sku: 'YH-KH-02',
          name: 'Soft-Close Hydraulic Cabinet Hinge',
          urduAlias: 'قبضہ ہائیڈرولک kabza hinge',
          category: 'Kitchen Accessories',
          unit: 'dozen',
          primaryVendorId: 'pty_al_noor_steel',
          salePrice: 1450,
          stockQty: 7,
          reorderLevel: 10,
          createdBy: userId,
        },
        cost: 1040,
      },
    ];

    for (const item of starterProducts) {
      batch.set(doc(db, 'products', item.prod.productId), {
        ...item.prod,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'product_costs', item.prod.productId), {
        productId: item.prod.productId,
        hubId: HUB_ID,
        purchasePrice: item.cost,
        lastPurchaseDate: today,
        updatedBy: userId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const starterExpenses: Array<Omit<Expense, 'createdAt'>> = [
      {
        expenseId: 'exp_rent_01',
        hubId: HUB_ID,
        category: 'Shop Rent',
        amount: 35000,
        date: today,
        paymentMethod: 'Bank/JazzCash',
        notes: 'Monthly showroom & godown rent',
        createdBy: userId,
      },
      {
        expenseId: 'exp_labour_01',
        hubId: HUB_ID,
        category: 'Factory Labour',
        amount: 24000,
        date: today,
        paymentMethod: 'Cash',
        notes: 'Weekly workshop polishing & assembly wages',
        createdBy: userId,
      },
      {
        expenseId: 'exp_bilty_01',
        hubId: HUB_ID,
        category: 'Freight/Bilty',
        amount: 4500,
        date: today,
        paymentMethod: 'Cash',
        notes: 'Gujranwala brass casting bilty charges',
        createdBy: userId,
      },
    ];

    for (const exp of starterExpenses) {
      batch.set(doc(db, 'expenses', exp.expenseId), {
        ...exp,
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'starter_catalog');
  }
}

export function exportBusinessBackup(data: {
  parties: Party[];
  products: Product[];
  productCosts: Record<string, ProductCost>;
  invoices: Invoice[];
  ledgerEntries: LedgerEntry[];
  expenses: Expense[];
}): void {
  const payload = {
    exportedAt: new Date().toISOString(),
    business: 'Yahya Business Hub',
    ...data,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `yahya-hub-backup-${todayISO()}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportInvoicesCSV(invoices: Invoice[]): void {
  const headers = ['Invoice No', 'Date', 'Type', 'Party', 'Status', 'Subtotal', 'Discount', 'Net Total', 'Paid', 'Method'];
  const rows = invoices.map((inv) => [
    inv.invoiceNo,
    inv.date,
    inv.type,
    `"${inv.partyName.replace(/"/g, '""')}"`,
    inv.status,
    inv.subtotal,
    inv.discount,
    inv.netTotal,
    inv.amountPaid,
    inv.paymentMethod,
  ]);
  const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `yahya-hub-invoices-${todayISO()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export type SaveStockAdjustmentResult =
  | { status: 'applied'; adjustment: StockAdjustment }
  | { status: 'queued_offline'; adjustment: StockAdjustment; idempotencyKey: string }
  | { status: 'duplicate_skipped'; adjustment?: StockAdjustment }
  | { status: 'conflict'; latestSystemStock: number; expectedSystemStock: number };

export async function saveStockAdjustment(params: {
  idempotencyKey?: string;
  userId: string;
  role: UserRole;
  active: boolean;
  product: Product;
  expectedSystemQty: number;
  physicalQty: number;
  date: string;
  reason: string;
  notes: string;
  isOffline: boolean;
  settings?: AppSettings;
}): Promise<SaveStockAdjustmentResult> {
  if (params.settings && !params.settings.inventory.enablePhysicalStockAdjustment) {
    throw new Error('Physical Stock Count & Stock Adjustment is currently disabled in Settings.');
  }
  const key = sanitizeIdempotencyKey(params.idempotencyKey);
  const adjustmentId = buildDeterministicAdjustmentId(key);

  const planned = buildStockAdjustmentRecord({
    adjustmentId,
    idempotencyKey: key,
    userId: params.userId,
    role: params.role,
    active: params.active,
    product: params.product,
    expectedSystemQty: params.expectedSystemQty,
    physicalQty: params.physicalQty,
    date: params.date,
    reason: params.reason,
    notes: params.notes,
  });

  const payload: OfflineStockAdjustmentPayload = {
    adjustmentId,
    userId: params.userId,
    role: params.role,
    active: params.active,
    productId: planned.productId,
    sku: planned.sku,
    productName: planned.productName,
    date: planned.date,
    expectedSystemQty: planned.systemQtyBefore,
    physicalQty: planned.physicalQty,
    difference: planned.difference,
    reason: planned.reason,
    notes: planned.notes,
  };

  const reserved = await reserveOutboxOperation({
    idempotencyKey: key,
    kind: 'STOCK_ADJUSTMENT',
    label: `Stock Count ${planned.sku} (${planned.difference >= 0 ? '+' : ''}${planned.difference})`,
    targetDocId: adjustmentId,
    status: 'pending',
    createdAtMs: Date.now(),
    payload,
  });

  if (!reserved) {
    const existing = await getOutboxRecord(key);
    if (existing?.status === 'conflict' && existing.conflictInfo) {
      return {
        status: 'conflict',
        latestSystemStock: existing.conflictInfo.latestSystemStock,
        expectedSystemStock: existing.conflictInfo.expectedSystemStock,
      };
    }
    return {
      status: 'duplicate_skipped',
      adjustment: planned,
    };
  }

  const offlineNow =
    params.isOffline || (typeof navigator !== 'undefined' && !navigator.onLine);
  if (offlineNow) {
    return {
      status: 'queued_offline',
      adjustment: planned,
      idempotencyKey: key,
    };
  }

  try {
    const txRes = await runStockAdjustmentFirestoreTx(payload);
    if (txRes.status === 'conflict') {
      await releaseOutboxReservation(key);
      return {
        status: 'conflict',
        latestSystemStock: txRes.latestSystemStock,
        expectedSystemStock: txRes.expectedSystemStock,
      };
    }
    void markOutboxSynced(key);
    return txRes;
  } catch (error) {
    const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
    const isNetworkOffline =
      msg.includes('offline') ||
      msg.includes('unavailable') ||
      msg.includes('network');
    if (isNetworkOffline) {
      return {
        status: 'queued_offline',
        adjustment: planned,
        idempotencyKey: key,
      };
    }
    await releaseOutboxReservation(key);
    handleFirestoreError(error, OperationType.WRITE, `stock_adjustments/${adjustmentId}`);
  }
}

