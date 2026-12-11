import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  Trash2,
  Check,
  Printer,
  Search,
  Clock,
  Mic,
  MicOff,
  SkipForward,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { VoiceInvoicePanel } from './VoiceInvoicePanel';
import { useVoiceContext } from './VoiceContext';
import { VoiceInput, VoiceSelect } from './VoiceInput';
import { MobileVoiceField } from './MobileVoiceField';
import {
  describeSequentialStep,
  getNextSequentialTarget,
  matchPartyByVoice,
  matchProductByVoice,
  parseSpokenNumber,
  parseSpokenPhone,
  type SequentialFocusTarget,
} from '../services/voiceCommandEngine';
import {
  getDefaultPaymentStateForInvoiceType,
  isProductCostMissing,
  resolveInvoiceAmountPaid,
} from '../services/accountingEngine';
import { formatPKR, makeSafeId, saveAtomicInvoice, todayISO } from '../services/accountingService';
import {
  findPartyByMobile,
  formatMobileDisplay,
  normalizeMobileNumber,
  resolveInvoiceCustomerPlan,
  WALKIN_CASH_PARTY_ID,
  WALKIN_CASH_PARTY_NAME,
  type CustomerEntryMode,
} from '../services/customerMobileEngine';
import {
  DEFAULT_APP_SETTINGS,
  formatDisplayCurrency,
  formatDisplayDate,
  hasRepresentativePermission,
  validateSaleStockAvailability,
} from '../services/settingsEngine';
import { safePlayNotificationBeep } from '../services/settingsService';
import type {
  AppSettings,
  Invoice,
  InvoiceType,
  Party,
  PaymentMethod,
  Product,
  ProductCost,
  UserRole,
  VoiceParseResult,
} from '../types';

interface DraftRow {
  rowId: string;
  productId: string;
  qty: number;
  unitPrice: number;
  note?: string;
}

interface InvoiceBuilderViewProps {
  userId: string;
  userName: string;
  role: UserRole;
  parties: Party[];
  products: Product[];
  productCosts: Record<string, ProductCost>;
  invoices: Invoice[];
  isOnline: boolean;
  settings?: AppSettings;
  onInvoiceSaved: (invoiceId: string) => void;
  onOpenReceipt: (invoice: Invoice) => void;
  onQuickAddParty: () => void;
  onOpenCustomerSearch?: () => void;
}

export const InvoiceBuilderView: React.FC<InvoiceBuilderViewProps> = ({
  userId,
  userName,
  role,
  parties,
  products,
  productCosts,
  invoices,
  isOnline,
  settings = DEFAULT_APP_SETTINGS,
  onInvoiceSaved,
  onOpenReceipt,
  onQuickAddParty,
  onOpenCustomerSearch,
}) => {
  const allowSalesOrReturn = hasRepresentativePermission(settings, role, 'createSalesInvoices');
  const allowPurchase = hasRepresentativePermission(settings, role, 'createPurchaseEntries');
  const fmtMoney = (amt: number) => formatDisplayCurrency(amt, settings);
  const fmtDate = (iso: string) => formatDisplayDate(iso, settings);

  const [invoiceType, setInvoiceType] = useState<InvoiceType>(() =>
    allowSalesOrReturn ? 'SALE' : allowPurchase ? 'PURCHASE' : 'SALE'
  );
  const [customerMode, setCustomerMode] = useState<CustomerEntryMode>('quick');
  const [partyId, setPartyId] = useState<string>('');
  const [customerName, setCustomerName] = useState<string>('');
  const [customerMobile, setCustomerMobile] = useState<string>('');
  const [isMobileVoicePending, setIsMobileVoicePending] = useState(false);
  const [date, setDate] = useState<string>(todayISO());
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(
    settings.invoice.defaultPaymentMethod || 'Cash'
  );
  const [discount, setDiscount] = useState<number>(0);
  const [amountPaid, setAmountPaid] = useState<string>('');
  const [notes, setNotes] = useState<string>(settings.invoice.defaultNotes || '');
  const [rows, setRows] = useState<DraftRow[]>([
    { rowId: 'r1', productId: '', qty: 1, unitPrice: 0 },
  ]);
  const [draftIdempotencyKey, setDraftIdempotencyKey] = useState<string>(
    () => `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
  );
  const [isSaving, setIsSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [invoiceFilter, setInvoiceFilter] = useState<'ALL' | InvoiceType>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Sequential Voice Entry State
  const { activeFieldId, startSequentialVoice, stopVoice } = useVoiceContext();
  const SEQUENTIAL_VOICE_ID = 'invoice-sequential-voice';
  const isSequentialListening = activeFieldId === SEQUENTIAL_VOICE_ID;
  const [seqTarget, setSeqTarget] = useState<SequentialFocusTarget>({ step: 'party', rowIndex: 0 });
  const [seqFeedback, setSeqFeedback] = useState<string | null>(null);

  // DOM Focus Refs for Automatic Sequential Field Navigation
  const partySelectRef = useRef<HTMLSelectElement | null>(null);
  const customerNameInputRef = useRef<HTMLInputElement | null>(null);
  const itemSelectRefs = useRef<Record<string, HTMLSelectElement | null>>({});
  const qtyInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const rateInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const discountInputRef = useRef<HTMLInputElement | null>(null);
  const amountPaidInputRef = useRef<HTMLInputElement | null>(null);
  const notesInputRef = useRef<HTMLInputElement | null>(null);

  const availableParties = useMemo(() => {
    if (invoiceType === 'PURCHASE') {
      return parties.filter((p) => p.type === 'vendor' || p.type === 'both');
    }
    return parties.filter(
      (p) => p.partyId !== WALKIN_CASH_PARTY_ID && (p.type === 'customer' || p.type === 'both')
    );
  }, [parties, invoiceType]);

  const productsMap = useMemo(() => {
    const m = new Map<string, Product>();
    for (const p of products) m.set(p.productId, p);
    return m;
  }, [products]);

  const validLineItems = useMemo(() => {
    return rows
      .filter((r) => r.productId && productsMap.has(r.productId) && r.qty > 0)
      .map((r) => {
        const product = productsMap.get(r.productId)!;
        const cost = productCosts[product.productId]?.purchasePrice ?? 0;
        const lineTotal = Math.round(r.qty * r.unitPrice * 100) / 100;
        return { ...r, product, currentCost: cost, lineTotal };
      });
  }, [rows, productsMap, productCosts]);

  const subtotal = useMemo(
    () => Math.round(validLineItems.reduce((s, r) => s + r.lineTotal, 0) * 100) / 100,
    [validLineItems]
  );

  const netTotal = Math.max(0, Math.round((subtotal - (Number(discount) || 0)) * 100) / 100);
  const resolvedPayment = useMemo(
    () =>
      resolveInvoiceAmountPaid({
        invoiceType,
        paymentMethod,
        amountPaidInput: amountPaid,
        netTotal,
      }),
    [invoiceType, paymentMethod, amountPaid, netTotal]
  );
  const effectivePaid = resolvedPayment.amountPaid;

  const selectedParty = useMemo(
    () => parties.find((p) => p.partyId === partyId),
    [parties, partyId]
  );

  // Keep invoiceType aligned with live Representative permissions
  useEffect(() => {
    if (invoiceType === 'PURCHASE' && !allowPurchase && allowSalesOrReturn) {
      setInvoiceType('SALE');
      setPartyId('');
    } else if ((invoiceType === 'SALE' || invoiceType === 'RETURN') && !allowSalesOrReturn && allowPurchase) {
      setInvoiceType('PURCHASE');
      setPartyId('');
    }
  }, [invoiceType, allowPurchase, allowSalesOrReturn]);

  // Stock availability validation (warnings vs strict negative-stock blocking)
  const stockAvailability = useMemo(
    () =>
      validateSaleStockAvailability({
        invoiceType,
        items: validLineItems.map((it) => ({ productId: it.product.productId, qty: it.qty })),
        productsMap,
        settings,
      }),
    [invoiceType, validLineItems, productsMap, settings]
  );

  const normalizedQuickMobile = useMemo(
    () => normalizeMobileNumber(customerMobile),
    [customerMobile]
  );

  const mobileMatchedParty = useMemo(
    () =>
      invoiceType === 'PURCHASE' || customerMode !== 'quick'
        ? null
        : findPartyByMobile(parties, customerMobile, invoiceType),
    [parties, customerMobile, invoiceType, customerMode]
  );

  // Latest state mirrors for sequential voice callbacks (avoids stale closures)
  const customerModeRef = useRef(customerMode);
  customerModeRef.current = customerMode;

  // Latest state mirrors for sequential voice callbacks (avoids stale closures)
  const seqTargetRef = useRef(seqTarget);
  seqTargetRef.current = seqTarget;
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const availablePartiesRef = useRef(availableParties);
  availablePartiesRef.current = availableParties;
  const productsRef = useRef(products);
  productsRef.current = products;
  const productsMapRef = useRef(productsMap);
  productsMapRef.current = productsMap;
  const invoiceTypeRef = useRef(invoiceType);
  invoiceTypeRef.current = invoiceType;
  const productCostsRef = useRef(productCosts);
  productCostsRef.current = productCosts;

  const handleProductChange = (rowId: string, newProductId: string) => {
    const prod = productsMapRef.current.get(newProductId);
    const knownCost = prod ? productCostsRef.current[prod.productId]?.purchasePrice ?? 0 : 0;
    const defaultRate = prod
      ? invoiceTypeRef.current === 'PURCHASE'
        ? knownCost > 0
          ? knownCost
          : 0
        : prod.salePrice
      : 0;

    setRows((prev) =>
      prev.map((r) =>
        r.rowId === rowId
          ? { ...r, productId: newProductId, unitPrice: defaultRate }
          : r
      )
    );
  };

  // Focus the active sequential field whenever seqTarget or rows update during active session
  useEffect(() => {
    if (!isSequentialListening) return;
    const row = rows[seqTarget.rowIndex];
    const targetEl: HTMLElement | null =
      seqTarget.step === 'party'
        ? invoiceType === 'PURCHASE' || customerMode === 'existing'
          ? partySelectRef.current
          : customerNameInputRef.current
        : seqTarget.step === 'item' && row
        ? itemSelectRefs.current[row.rowId] ?? null
        : seqTarget.step === 'qty' && row
        ? qtyInputRefs.current[row.rowId] ?? null
        : seqTarget.step === 'rate' && row
        ? rateInputRefs.current[row.rowId] ?? null
        : seqTarget.step === 'discount'
        ? discountInputRef.current
        : seqTarget.step === 'amountPaid'
        ? amountPaidInputRef.current
        : seqTarget.step === 'notes'
        ? notesInputRef.current
        : null;

    if (targetEl) {
      targetEl.focus();
      if ('select' in targetEl && typeof (targetEl as HTMLInputElement).select === 'function') {
        try {
          (targetEl as HTMLInputElement).select();
        } catch {
          // ignore select errors on non-text elements
        }
      }
    }
  }, [isSequentialListening, seqTarget, rows]);

  const advanceSequentialField = () => {
    const next = getNextSequentialTarget(seqTargetRef.current, rowsRef.current.length);
    seqTargetRef.current = next;
    setSeqTarget(next);
  };

  const addSequentialItemRow = () => {
    const currentRows = rowsRef.current;
    if (currentRows.length >= 30) {
      setSeqFeedback('Maximum 30 items per invoice reached.');
      return;
    }
    const newRowId = `r_${Date.now()}_${currentRows.length}`;
    const updated = [
      ...currentRows,
      { rowId: newRowId, productId: '', qty: 1, unitPrice: 0 },
    ];
    rowsRef.current = updated;
    setRows(updated);
    const next: SequentialFocusTarget = { step: 'item', rowIndex: updated.length - 1 };
    seqTargetRef.current = next;
    setSeqTarget(next);
    setSeqFeedback(`Added Item #${updated.length}. Speak product name or SKU.`);
  };

  const applySequentialValue = (text: string, target: SequentialFocusTarget) => {
    const clean = text.trim();
    if (!clean) return;
    const currentRow = rowsRef.current[target.rowIndex];

    if (target.step === 'party') {
      const matched = matchPartyByVoice(clean, availablePartiesRef.current);
      if (matched) {
        setPartyId(matched.partyId);
        if (invoiceTypeRef.current !== 'PURCHASE') {
          setCustomerMode('existing');
        }
        setSeqFeedback(`Selected party: ${matched.name}`);
      } else if (invoiceTypeRef.current !== 'PURCHASE' && customerModeRef.current !== 'existing') {
        const spokenPhone = parseSpokenPhone(clean);
        if (normalizeMobileNumber(spokenPhone)) {
          setCustomerMobile(spokenPhone);
          setSeqFeedback(`Customer mobile set to: ${spokenPhone}`);
        } else {
          setCustomerName(clean);
          setSeqFeedback(`Customer name set to: ${clean}`);
        }
      } else {
        setSeqFeedback(`No party matched "${clean}". Speak again or choose manually.`);
      }
      return;
    }

    if (target.step === 'item' && currentRow) {
      const matchedProd = matchProductByVoice(clean, productsRef.current);
      if (matchedProd) {
        handleProductChange(currentRow.rowId, matchedProd.productId);
        setSeqFeedback(`Selected item: ${matchedProd.name}`);
      } else {
        setSeqFeedback(`No SKU/item matched "${clean}". Speak again or choose manually.`);
      }
      return;
    }

    if (target.step === 'qty' && currentRow) {
      const num = parseSpokenNumber(clean);
      if (num !== null && num > 0) {
        setRows((prev) =>
          prev.map((r) => (r.rowId === currentRow.rowId ? { ...r, qty: num } : r))
        );
        setSeqFeedback(`Qty set to ${num}`);
      } else {
        setSeqFeedback(`Could not parse quantity from "${clean}".`);
      }
      return;
    }

    if (target.step === 'rate' && currentRow) {
      const num = parseSpokenNumber(clean);
      if (num !== null && num >= 0) {
        setRows((prev) =>
          prev.map((r) => (r.rowId === currentRow.rowId ? { ...r, unitPrice: num } : r))
        );
        setSeqFeedback(`Rate set to Rs ${num}`);
      } else {
        setSeqFeedback(`Could not parse rate from "${clean}".`);
      }
      return;
    }

    if (target.step === 'discount') {
      const num = parseSpokenNumber(clean);
      if (num !== null && num >= 0) {
        setDiscount(num);
        setSeqFeedback(`Discount set to Rs ${num}`);
      }
      return;
    }

    if (target.step === 'amountPaid') {
      const num = parseSpokenNumber(clean);
      if (num !== null && num >= 0) {
        setAmountPaid(String(num));
        setSeqFeedback(`Amount Paid set to Rs ${num}`);
      }
      return;
    }

    if (target.step === 'notes') {
      setNotes(clean);
      setSeqFeedback(`Remarks set: "${clean}"`);
    }
  };

  const toggleSequentialVoice = () => {
    if (isSequentialListening) {
      stopVoice(SEQUENTIAL_VOICE_ID);
      return;
    }

    const initialTarget: SequentialFocusTarget =
      !partyId && !customerName.trim() && customerMode !== 'walkin'
        ? { step: 'party', rowIndex: 0 }
        : { step: 'item', rowIndex: Math.max(0, rows.length - 1) };
    seqTargetRef.current = initialTarget;
    setSeqTarget(initialTarget);
    setSeqFeedback('Listening — say "Next" / "اگلا" for next field, "Next Item" / "اگلا آئٹم" for new row, "Stop" / "بند" to stop.');

    startSequentialVoice({
      fieldId: SEQUENTIAL_VOICE_ID,
      stepLabel: 'Sequential Invoice Entry',
      onUtterance: (_raw, parsed) => {
        if (parsed.cleanedText) {
          applySequentialValue(parsed.cleanedText, seqTargetRef.current);
        }

        if (parsed.command === 'STOP') {
          setSeqFeedback('Sequential voice stopped. Review bill and press Post Invoice when ready.');
          stopVoice(SEQUENTIAL_VOICE_ID);
          return;
        }
        if (parsed.command === 'NEXT_ITEM') {
          addSequentialItemRow();
          return;
        }
        if (parsed.command === 'NEXT_FIELD') {
          advanceSequentialField();
        }
      },
      onStopCallback: () => {
        // Keep entered draft untouched
      },
    });
  };

  const handleApplyVoice = (parsed: VoiceParseResult) => {
    if (parsed.matchedPartyId) {
      setPartyId(parsed.matchedPartyId);
      if (invoiceType !== 'PURCHASE') {
        setCustomerMode('existing');
      }
    } else if (parsed.suggestedPartyName && invoiceType !== 'PURCHASE') {
      setCustomerMode('quick');
      setCustomerName(parsed.suggestedPartyName);
    }
    const defaults = getDefaultPaymentStateForInvoiceType(invoiceType);
    let nextMethod: PaymentMethod = defaults.paymentMethod;
    if (
      parsed.paymentMethod === 'Cash' ||
      parsed.paymentMethod === 'Bank/JazzCash' ||
      parsed.paymentMethod === 'Credit'
    ) {
      nextMethod = parsed.paymentMethod;
    }
    setPaymentMethod(nextMethod);
    if (typeof parsed.discount === 'number' && parsed.discount >= 0) {
      setDiscount(parsed.discount);
    }
    if (typeof parsed.amountPaid === 'number' && parsed.amountPaid >= 0) {
      setAmountPaid(String(parsed.amountPaid));
    } else if (nextMethod === 'Credit') {
      setAmountPaid('0');
    } else if (invoiceType === 'PURCHASE') {
      setAmountPaid('');
    } else {
      setAmountPaid(defaults.amountPaid);
    }

    if (Array.isArray(parsed.items) && parsed.items.length > 0) {
      const mappedRows: DraftRow[] = parsed.items.map((it, idx) => {
        const prod = it.productId ? productsMap.get(it.productId) : undefined;
        const rate =
          it.unitPrice > 0
            ? it.unitPrice
            : prod
            ? invoiceType === 'PURCHASE'
              ? (productCosts[prod.productId]?.purchasePrice ?? 0) > 0
                ? productCosts[prod.productId].purchasePrice
                : 0
              : prod.salePrice
            : 0;
        return {
          rowId: `v_${Date.now()}_${idx}`,
          productId: prod?.productId || '',
          qty: Math.max(1, Number(it.qty) || 1),
          unitPrice: rate,
          note: !prod && it.spokenName ? `Spoken: "${it.spokenName}"` : undefined,
        };
      });
      setRows(mappedRows);
    }
    setFeedback({
      type: 'ok',
      text: parsed.interpretationSummary || 'Voice command populated. Review and save.',
    });
  };

  const handleSaveInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    setFeedback(null);

    if (invoiceType !== 'PURCHASE' && customerMode === 'quick' && isMobileVoicePending) {
      setFeedback({
        type: 'err',
        text: 'Please confirm or clear the voice-recognized mobile number before saving the invoice.',
      });
      return;
    }

    const customerPlan = resolveInvoiceCustomerPlan({
      mode: customerMode,
      invoiceType,
      selectedPartyId: partyId,
      customerName,
      customerMobile,
      parties,
      userId,
      generatePartyId: () => makeSafeId('pty'),
    });

    if (customerPlan.validationError) {
      setFeedback({ type: 'err', text: customerPlan.validationError });
      return;
    }
    if (validLineItems.length === 0) {
      setFeedback({ type: 'err', text: 'Add at least one product line item with quantity > 0.' });
      return;
    }
    if (stockAvailability.blockingErrors.length > 0) {
      setFeedback({
        type: 'err',
        text: stockAvailability.blockingErrors[0],
      });
      return;
    }
    if (resolvedPayment.requiresExplicitAmount) {
      setFeedback({
        type: 'err',
        text: 'Enter Amount Paid Now (or enter 0 / select Credit) before saving a Purchase Bill.',
      });
      amountPaidInputRef.current?.focus();
      return;
    }

    setIsSaving(true);
    try {
      const result = await saveAtomicInvoice({
        idempotencyKey: draftIdempotencyKey,
        userId,
        userName,
        type: invoiceType,
        party: customerPlan.party,
        partyNameOverride: customerPlan.invoicePartyName,
        createPartyBeforeInvoice: customerPlan.shouldCreatePartyDoc,
        date,
        items: validLineItems.map((it) => ({
          product: it.product,
          qty: it.qty,
          unitPrice: it.unitPrice,
          currentCost: it.currentCost,
          currentCostMissing: isProductCostMissing(productCosts[it.product.productId]),
          hasExistingCostRecord: Boolean(productCosts[it.product.productId]),
        })),
        discount: Number(discount) || 0,
        amountPaid: effectivePaid,
        paymentMethod,
        notes,
        isOffline: !isOnline,
        existingInvoiceCount: invoices.length,
        role,
        settings,
      });

      if (result.duplicateSkipped) {
        setFeedback({
          type: 'ok',
          text: `Duplicate submission prevented for ${result.invoiceNo}.`,
        });
        return;
      }

      const nextDefaults = getDefaultPaymentStateForInvoiceType(invoiceType);
      setDraftIdempotencyKey(`${Date.now()}_${Math.random().toString(36).slice(2, 10)}`);
      setRows([{ rowId: `r_${Date.now()}`, productId: '', qty: 1, unitPrice: 0 }]);
      setDiscount(0);
      setPaymentMethod(
        invoiceType === 'SALE'
          ? settings.invoice.defaultPaymentMethod || nextDefaults.paymentMethod
          : nextDefaults.paymentMethod
      );
      setAmountPaid(
        invoiceType === 'SALE' && settings.invoice.defaultPaymentMethod === 'Credit'
          ? '0'
          : nextDefaults.amountPaid
      );
      setNotes(settings.invoice.defaultNotes || '');
      setPartyId('');
      setCustomerName('');
      setCustomerMobile('');

      const customerNote =
        customerPlan.resolutionKind === 'new_customer_created'
          ? ` New customer "${customerPlan.party.name}" (${customerPlan.party.phone}) saved.`
          : customerPlan.resolutionKind === 'existing_mobile_matched'
          ? ` Matched existing customer "${customerPlan.party.name}".`
          : customerPlan.resolutionKind === 'walkin_cash'
          ? ` Billed to ${customerPlan.invoicePartyName}.`
          : '';

      safePlayNotificationBeep(settings);
      if (settings.preferences.showSuccessMessages) {
        setFeedback({
          type: 'ok',
          text: isOnline
            ? `Saved ${result.invoiceNo} atomically (stock & Khata updated).${customerNote}`
            : `Queued ${result.invoiceNo} offline in IndexedDB — will auto-sync on reconnect.${customerNote}`,
        });
      }
      onInvoiceSaved(result.invoiceId);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to commit invoice.',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const filteredInvoices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return invoices.filter((inv) => {
      if (invoiceFilter !== 'ALL' && inv.type !== invoiceFilter) return false;
      if (!q) return true;
      return (
        inv.invoiceNo.toLowerCase().includes(q) ||
        inv.partyName.toLowerCase().includes(q) ||
        inv.date.includes(q)
      );
    });
  }, [invoices, invoiceFilter, searchQuery]);

  return (
    <div className="space-y-6">
      {!allowSalesOrReturn && !allowPurchase ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 text-center text-sm text-slate-600 dark:text-slate-300">
          Creating sales invoices and purchase entries is currently restricted for your role in Settings.
        </div>
      ) : (
        <>
          <VoiceInvoicePanel
            invoiceType={invoiceType}
            parties={parties}
            products={products}
            isOnline={isOnline}
            onApplyParsed={handleApplyVoice}
          />

          <form
            onSubmit={(e) => void handleSaveInvoice(e)}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-4 pb-4 mb-5 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                {allowSalesOrReturn && (
                  <button
                    type="button"
                    onClick={() => {
                      const defaults = getDefaultPaymentStateForInvoiceType('SALE');
                      const preferred = settings.invoice.defaultPaymentMethod || defaults.paymentMethod;
                      setInvoiceType('SALE');
                      setPartyId('');
                      setPaymentMethod(preferred);
                      setAmountPaid(preferred === 'Credit' ? '0' : defaults.amountPaid);
                    }}
                    className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      invoiceType === 'SALE'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    Sales Invoice
                  </button>
                )}
                {allowPurchase && (
                  <button
                    type="button"
                    onClick={() => {
                      const defaults = getDefaultPaymentStateForInvoiceType('PURCHASE');
                      setInvoiceType('PURCHASE');
                      setPartyId('');
                      setPaymentMethod(defaults.paymentMethod);
                      setAmountPaid(defaults.amountPaid);
                    }}
                    className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      invoiceType === 'PURCHASE'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    Purchase Bill
                  </button>
                )}
                {allowSalesOrReturn && (
                  <button
                    type="button"
                    onClick={() => {
                      const defaults = getDefaultPaymentStateForInvoiceType('RETURN');
                      setInvoiceType('RETURN');
                      setPartyId('');
                      setPaymentMethod(defaults.paymentMethod);
                      setAmountPaid(defaults.amountPaid);
                    }}
                    className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      invoiceType === 'RETURN'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    Sales Return
                  </button>
                )}
              </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={toggleSequentialVoice}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                isSequentialListening
                  ? 'bg-red-600 text-white hover:bg-red-700 animate-pulse'
                  : 'bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100'
              }`}
            >
              {isSequentialListening ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
              {isSequentialListening ? 'Stop Sequential Voice' : 'Sequential Voice Entry'}
            </button>
            <div className="text-xs text-slate-500 hidden sm:flex items-center gap-2">
              <span>{validLineItems.length} valid items</span>
              <span aria-hidden="true">·</span>
              <span>Atomic stock &amp; ledger batch</span>
            </div>
          </div>
        </div>

        {(isSequentialListening || seqFeedback) && (
          <div
            className={`mb-4 px-3.5 py-2.5 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2 ${
              isSequentialListening
                ? 'bg-amber-50 border-amber-300 text-amber-950'
                : 'bg-slate-50 border-slate-200 text-slate-700'
            }`}
          >
            <div className="space-y-0.5">
              <div className="font-semibold">
                {isSequentialListening
                  ? describeSequentialStep(seqTarget)
                  : 'Sequential Voice Summary'}
              </div>
              {seqFeedback && <div className="text-[11px] opacity-90">{seqFeedback}</div>}
            </div>
            {isSequentialListening && (
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={advanceSequentialField}
                  className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-amber-300 rounded font-medium text-amber-900 hover:bg-amber-100"
                >
                  <SkipForward className="w-3 h-3" />
                  Next (اگلا)
                </button>
                <button
                  type="button"
                  onClick={addSequentialItemRow}
                  className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-amber-300 rounded font-medium text-amber-900 hover:bg-amber-100"
                >
                  <Plus className="w-3 h-3" />
                  Next Item
                </button>
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-5">
          {invoiceType === 'PURCHASE' ? (
            <div className="md:col-span-2">
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-medium text-slate-700">
                  Vendor / Supplier
                </label>
                <button
                  type="button"
                  onClick={onQuickAddParty}
                  className="text-xs font-medium text-amber-700 hover:underline"
                >
                  + New Party
                </button>
              </div>
              <VoiceSelect
                ref={partySelectRef}
                fieldId="inv-party"
                fieldLabel="Vendor Name"
                value={partyId}
                highlightSequential={isSequentialListening && seqTarget.step === 'party'}
                onChange={(e) => setPartyId(e.target.value)}
                onVoiceMatch={(spoken) => {
                  const matched = matchPartyByVoice(spoken, availableParties);
                  if (matched) {
                    setPartyId(matched.partyId);
                    setFeedback({ type: 'ok', text: `Matched vendor: ${matched.name}` });
                  } else {
                    setFeedback({
                      type: 'err',
                      text: `Could not match vendor "${spoken}". Pick manually or create a new party.`,
                    });
                  }
                }}
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:bg-white"
              >
                <option value="">Select vendor...</option>
                {availableParties.map((p) => (
                  <option key={p.partyId} value={p.partyId}>
                    {p.name} {p.urduName ? `(${p.urduName})` : ''} — Bal: {formatPKR(p.currentBalance)}
                  </option>
                ))}
              </VoiceSelect>
            </div>
          ) : (
            <div className="md:col-span-2 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setCustomerMode('quick');
                      setPartyId('');
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                      customerMode === 'quick'
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    Name &amp; Mobile
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCustomerMode('walkin');
                      setCustomerMobile('');
                      setPartyId('');
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                      customerMode === 'walkin'
                        ? 'bg-amber-600 text-white border-amber-600'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    Walk-in / Cash Customer
                  </button>
                  {availableParties.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setCustomerMode('existing')}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                        customerMode === 'existing'
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <Users className="w-3.5 h-3.5" />
                      Saved Customer ({availableParties.length})
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={onQuickAddParty}
                  className="text-xs font-medium text-amber-700 hover:underline"
                >
                  + Full Khata Party
                </button>
              </div>

              {customerMode === 'existing' && (
                <div>
                  <VoiceSelect
                    ref={partySelectRef}
                    fieldId="inv-party"
                    fieldLabel="Customer Name"
                    value={partyId}
                    highlightSequential={isSequentialListening && seqTarget.step === 'party'}
                    onChange={(e) => setPartyId(e.target.value)}
                    onVoiceMatch={(spoken) => {
                      const matched = matchPartyByVoice(spoken, availableParties);
                      if (matched) {
                        setPartyId(matched.partyId);
                        setFeedback({ type: 'ok', text: `Matched customer: ${matched.name}` });
                      } else {
                        setFeedback({
                          type: 'err',
                          text: `Could not match customer "${spoken}". Pick manually or use Name & Mobile.`,
                        });
                      }
                    }}
                    className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:bg-white"
                  >
                    <option value="">Select saved customer...</option>
                    {availableParties.map((p) => (
                      <option key={p.partyId} value={p.partyId}>
                        {p.name}
                        {p.phone ? ` · ${p.phone}` : ''}
                        {p.urduName ? ` (${p.urduName})` : ''} — Bal: {formatPKR(p.currentBalance)}
                      </option>
                    ))}
                  </VoiceSelect>
                  {selectedParty && (
                    <div className="mt-1.5 text-xs text-slate-600 flex flex-wrap items-center gap-2">
                      <span>Selected: <strong>{selectedParty.name}</strong></span>
                      {selectedParty.phone && <span className="font-mono">{selectedParty.phone}</span>}
                      <span>· Balance: <strong className="font-mono">{formatPKR(selectedParty.currentBalance)}</strong></span>
                    </div>
                  )}
                </div>
              )}

              {customerMode === 'quick' && (
                <div className="space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Customer Mobile Number
                      </label>
                      <MobileVoiceField
                        fieldId="inv-customer-mobile"
                        fieldLabel="Customer Mobile Number"
                        maxLength={30}
                        value={customerMobile}
                        onChange={(val) => setCustomerMobile(val)}
                        onConfirmNumber={(confirmed) => setCustomerMobile(confirmed)}
                        onPendingChange={setIsMobileVoicePending}
                        onVoiceCommand={(cmd) => {
                          if (cmd === 'NEXT_FIELD') {
                            customerNameInputRef.current?.focus();
                          }
                        }}
                        placeholder="0300-1234567 (leave blank for Walk-in)"
                        inputClassName="w-full px-3.5 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Customer Name {mobileMatchedParty ? '(Matched)' : '(Auto-saved with mobile)'}
                      </label>
                      <VoiceInput
                        ref={customerNameInputRef}
                        fieldId="inv-customer-name"
                        fieldLabel="Customer Name"
                        voiceMode="text"
                        type="text"
                        maxLength={100}
                        value={mobileMatchedParty ? mobileMatchedParty.name : customerName}
                        readOnly={Boolean(mobileMatchedParty)}
                        highlightSequential={isSequentialListening && seqTarget.step === 'party'}
                        onChange={(e) => setCustomerName(e.target.value)}
                        onVoiceValue={(val) => setCustomerName(val)}
                        placeholder="e.g. Tariq Builders or Walk-in name"
                        className={`w-full px-3.5 py-2 text-sm border rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500 ${
                          mobileMatchedParty
                            ? 'bg-emerald-50/70 border-emerald-300 font-medium'
                            : 'bg-slate-50 border-slate-200 focus:bg-white'
                        }`}
                      />
                    </div>
                  </div>

                  {mobileMatchedParty ? (
                    <div className="px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-2">
                      <span>
                        Existing customer matched: <strong>{mobileMatchedParty.name}</strong> ({mobileMatchedParty.phone || formatMobileDisplay(customerMobile)}) · Khata Bal:{' '}
                        <strong className="font-mono">{formatPKR(mobileMatchedParty.currentBalance)}</strong>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setCustomerMobile('');
                          setCustomerName('');
                        }}
                        className="font-medium underline hover:text-emerald-700"
                      >
                        Clear
                      </button>
                    </div>
                  ) : customerMobile.trim() && !normalizedQuickMobile ? (
                    <div className="px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800">
                      Enter a complete mobile number (e.g. 0300-1234567 or +923001234567), or clear mobile for Walk-in / Cash Customer.
                    </div>
                  ) : normalizedQuickMobile ? (
                    <div className="px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700">
                      New customer ({formatMobileDisplay(normalizedQuickMobile)}) will be saved automatically when this invoice is posted.
                    </div>
                  ) : (
                    <div className="text-xs text-slate-500">
                      No mobile number entered — saves cleanly as{' '}
                      <strong>{customerName.trim() || WALKIN_CASH_PARTY_NAME}</strong> without creating a permanent customer record.
                    </div>
                  )}
                </div>
              )}

              {customerMode === 'walkin' && (
                <div className="p-3 bg-amber-50/60 border border-amber-200 rounded-lg space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
                    <span>
                      Billing Mode: <strong>{WALKIN_CASH_PARTY_NAME}</strong> (no mobile required, no permanent Khata record created)
                    </span>
                  </div>
                  <VoiceInput
                    ref={customerNameInputRef}
                    fieldId="inv-walkin-name"
                    fieldLabel="Walk-in Customer Name"
                    voiceMode="text"
                    type="text"
                    maxLength={100}
                    value={customerName}
                    highlightSequential={isSequentialListening && seqTarget.step === 'party'}
                    onChange={(e) => setCustomerName(e.target.value)}
                    onVoiceValue={(val) => setCustomerName(val)}
                    placeholder="Optional name to print on slip (defaults to Walk-in / Cash Customer)"
                    className="w-full px-3 py-2 text-sm bg-white border border-amber-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>
              )}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Invoice Date
            </label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:bg-white"
            />
          </div>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-lg mb-5">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <th className="py-2.5 px-3 font-medium">Product / SKU</th>
                <th className="py-2.5 px-3 font-medium w-28 text-right">Qty</th>
                <th className="py-2.5 px-3 font-medium w-36 text-right">
                  {invoiceType === 'PURCHASE' ? 'Purchase Rate' : 'Unit Rate'}
                </th>
                <th className="py-2.5 px-3 font-medium w-36 text-right">Line Total</th>
                <th className="py-2.5 px-3 w-12"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {rows.map((row, rowIndex) => {
                const prod = row.productId ? productsMap.get(row.productId) : undefined;
                const lineTotal = Math.round(row.qty * row.unitPrice * 100) / 100;
                const isSeqRow = isSequentialListening && seqTarget.rowIndex === rowIndex;
                return (
                  <tr key={row.rowId} className="hover:bg-slate-50/70">
                    <td className="p-2.5">
                      <VoiceSelect
                        ref={(el) => {
                          itemSelectRefs.current[row.rowId] = el;
                        }}
                        fieldId={`inv-item-${row.rowId}`}
                        fieldLabel={`Item #${rowIndex + 1}`}
                        value={row.productId}
                        highlightSequential={isSeqRow && seqTarget.step === 'item'}
                        onChange={(e) => handleProductChange(row.rowId, e.target.value)}
                        onVoiceMatch={(spoken) => {
                          const matched = matchProductByVoice(spoken, products);
                          if (matched) {
                            handleProductChange(row.rowId, matched.productId);
                            setFeedback({
                              type: 'ok',
                              text: `Matched item #${rowIndex + 1}: ${matched.sku} · ${matched.name}`,
                            });
                          } else {
                            setFeedback({
                              type: 'err',
                              text: `No SKU/product matched "${spoken}". Pick manually.`,
                            });
                          }
                        }}
                        className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500"
                      >
                        <option value="">Choose item...</option>
                        {products.map((p) => (
                          <option key={p.productId} value={p.productId}>
                            {p.sku} · {p.name}
                            {settings.inventory.showItemWiseStockQty
                              ? ` (Stock: ${p.stockQty} ${p.unit})`
                              : ''}
                          </option>
                        ))}
                      </VoiceSelect>
                      {row.note && !prod && (
                        <div className="text-xs text-amber-700 mt-1">{row.note}</div>
                      )}
                      {prod &&
                        invoiceType === 'SALE' &&
                        row.qty > prod.stockQty &&
                        (settings.inventory.enableStockWarnings ||
                          !settings.inventory.allowNegativeStockSales) && (
                          <div
                            className={`text-xs mt-1 font-medium ${
                              !settings.inventory.allowNegativeStockSales
                                ? 'text-red-700'
                                : 'text-amber-700'
                            }`}
                          >
                            {!settings.inventory.allowNegativeStockSales
                              ? `Blocked: exceeds available stock (${prod.stockQty} ${prod.unit} on hand)`
                              : `Warning: exceeds current stock (${prod.stockQty} ${prod.unit} on hand)`}
                          </div>
                        )}
                    </td>
                    <td className="p-2.5">
                      <VoiceInput
                        ref={(el) => {
                          qtyInputRefs.current[row.rowId] = el;
                        }}
                        fieldId={`inv-qty-${row.rowId}`}
                        fieldLabel={`Qty #${rowIndex + 1}`}
                        voiceMode="number"
                        type="number"
                        min="0.01"
                        step="any"
                        value={row.qty}
                        highlightSequential={isSeqRow && seqTarget.step === 'qty'}
                        onChange={(e) => {
                          const v = Math.max(0, Number(e.target.value));
                          setRows((prev) =>
                            prev.map((r) => (r.rowId === row.rowId ? { ...r, qty: v } : r))
                          );
                        }}
                        onVoiceValue={(val) => {
                          const parsed = Number(val);
                          if (Number.isFinite(parsed) && parsed > 0) {
                            setRows((prev) =>
                              prev.map((r) => (r.rowId === row.rowId ? { ...r, qty: parsed } : r))
                            );
                          }
                        }}
                        onVoiceCommand={(cmd) => {
                          if (cmd === 'NEXT_FIELD') {
                            rateInputRefs.current[row.rowId]?.focus();
                          }
                        }}
                        className="w-full px-2.5 py-2 text-sm text-right font-mono tabular-nums bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-500"
                      />
                    </td>
                    <td className="p-2.5">
                      <VoiceInput
                        ref={(el) => {
                          rateInputRefs.current[row.rowId] = el;
                        }}
                        fieldId={`inv-rate-${row.rowId}`}
                        fieldLabel={`Rate #${rowIndex + 1}`}
                        voiceMode="number"
                        type="number"
                        min="0"
                        step="any"
                        value={row.unitPrice}
                        highlightSequential={isSeqRow && seqTarget.step === 'rate'}
                        onChange={(e) => {
                          const v = Math.max(0, Number(e.target.value));
                          setRows((prev) =>
                            prev.map((r) =>
                              r.rowId === row.rowId ? { ...r, unitPrice: v } : r
                            )
                          );
                        }}
                        onVoiceValue={(val) => {
                          const parsed = Number(val);
                          if (Number.isFinite(parsed) && parsed >= 0) {
                            setRows((prev) =>
                              prev.map((r) =>
                                r.rowId === row.rowId ? { ...r, unitPrice: parsed } : r
                              )
                            );
                          }
                        }}
                        onVoiceCommand={(cmd) => {
                          if (cmd === 'NEXT_FIELD') {
                            discountInputRef.current?.focus();
                          }
                        }}
                        className="w-full px-2.5 py-2 text-sm text-right font-mono tabular-nums bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-500"
                      />
                    </td>
                    <td className="p-2.5 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {formatPKR(lineTotal)}
                    </td>
                    <td className="p-2.5 text-center">
                      {rows.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setRows((prev) => prev.filter((r) => r.rowId !== row.rowId))
                          }
                          className="p-1.5 text-slate-400 hover:text-red-600 rounded-md transition-colors"
                          aria-label="Remove line"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
          <button
            type="button"
            disabled={rows.length >= 30}
            onClick={() =>
              setRows((prev) => [
                ...prev,
                { rowId: `r_${Date.now()}_${prev.length}`, productId: '', qty: 1, unitPrice: 0 },
              ])
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Line Item
          </button>

          <div className="text-xs text-slate-500">
            Maximum 30 items per invoice
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 pt-4 border-t border-slate-200">
          <div className="lg:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Payment Method
              </label>
              <select
                value={paymentMethod}
                onChange={(e) => {
                  const m = e.target.value as PaymentMethod;
                  setPaymentMethod(m);
                  if (m === 'Credit') setAmountPaid('0');
                  else setAmountPaid('');
                }}
                className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-500"
              >
                <option value="Cash">Cash</option>
                <option value="Bank/JazzCash">Bank / JazzCash</option>
                <option value="Credit">Credit (Khata / Udhar)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Discount (Rs)
              </label>
              <VoiceInput
                ref={discountInputRef}
                fieldId="inv-discount"
                fieldLabel="Discount"
                voiceMode="number"
                type="number"
                min="0"
                value={discount}
                highlightSequential={isSequentialListening && seqTarget.step === 'discount'}
                onChange={(e) => setDiscount(Math.max(0, Number(e.target.value)))}
                onVoiceValue={(val) => {
                  const parsed = Number(val);
                  if (Number.isFinite(parsed) && parsed >= 0) setDiscount(parsed);
                }}
                onVoiceCommand={(cmd) => {
                  if (cmd === 'NEXT_FIELD') {
                    amountPaidInputRef.current?.focus();
                  }
                }}
                className="w-full px-3 py-2 text-sm text-right font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label className="block text-xs font-medium text-slate-700">
                  Amount Paid Now (Rs)
                </label>
                {invoiceType === 'PURCHASE' && paymentMethod !== 'Credit' && netTotal > 0 && (
                  <button
                    type="button"
                    onClick={() => setAmountPaid(String(netTotal))}
                    className="text-[11px] font-medium text-amber-700 hover:underline"
                  >
                    Full Paid
                  </button>
                )}
              </div>
              <VoiceInput
                ref={amountPaidInputRef}
                fieldId="inv-amount-paid"
                fieldLabel="Amount Paid"
                voiceMode="number"
                type="number"
                min="0"
                max={netTotal}
                placeholder={
                  paymentMethod === 'Credit' || invoiceType === 'PURCHASE' || invoiceType === 'RETURN'
                    ? '0'
                    : String(netTotal)
                }
                value={amountPaid}
                highlightSequential={isSequentialListening && seqTarget.step === 'amountPaid'}
                onChange={(e) => setAmountPaid(e.target.value)}
                onVoiceValue={(val) => {
                  if (val) setAmountPaid(val);
                }}
                onVoiceCommand={(cmd) => {
                  if (cmd === 'NEXT_FIELD') {
                    notesInputRef.current?.focus();
                  }
                }}
                className="w-full px-3 py-2 text-sm text-right font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div className="sm:col-span-3">
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Remarks / Bilty No (Optional)
              </label>
              <VoiceInput
                ref={notesInputRef}
                fieldId="inv-notes"
                fieldLabel="Remarks / Bilty No"
                voiceMode="text"
                type="text"
                maxLength={300}
                value={notes}
                highlightSequential={isSequentialListening && seqTarget.step === 'notes'}
                onChange={(e) => setNotes(e.target.value)}
                onVoiceValue={(val) => setNotes(val)}
                placeholder="Transport bilty, delivery instructions, or counter notes..."
                className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 flex flex-col justify-between">
            <div className="space-y-2 text-xs">
              <div className="flex justify-between text-slate-600">
                <span>Subtotal</span>
                <span className="font-mono tabular-nums">{fmtMoney(subtotal)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Discount</span>
                <span className="font-mono tabular-nums">-{fmtMoney(discount || 0)}</span>
              </div>
              <div className="flex justify-between text-base font-bold text-slate-900 pt-2 border-t border-slate-200">
                <span>Net Total</span>
                <span className="font-mono tabular-nums">{fmtMoney(netTotal)}</span>
              </div>
              <div className="flex justify-between text-emerald-700 font-medium">
                <span>Paid Now</span>
                <span className="font-mono tabular-nums">{fmtMoney(effectivePaid)}</span>
              </div>
              <div className="flex justify-between text-slate-700">
                <span>To Khata Balance</span>
                <span className="font-mono tabular-nums font-semibold">
                  {fmtMoney(Math.max(0, netTotal - effectivePaid))}
                </span>
              </div>
            </div>

            {stockAvailability.blockingErrors.length > 0 && (
              <div className="mt-3 px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                {stockAvailability.blockingErrors[0]}
              </div>
            )}

            <button
              type="submit"
              disabled={
                isSaving ||
                validLineItems.length === 0 ||
                stockAvailability.blockingErrors.length > 0
              }
              className="mt-4 w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-amber-600 rounded-lg hover:bg-amber-700 disabled:opacity-40 transition-colors whitespace-nowrap"
            >
              <Check className="w-4 h-4" />
              {isSaving ? 'Posting...' : `Post ${invoiceType} Invoice`}
            </button>
          </div>
        </div>

        {feedback && (
          <div
            className={`mt-4 px-4 py-2.5 rounded-lg text-xs font-medium border ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            {feedback.text}
          </div>
        )}
          </form>
        </>
      )}

      {/* Recent Invoices Register */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 sm:px-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Invoice Register</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Click any invoice to view print-ready A4 or 80mm thermal slip.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenCustomerSearch && (
              <button
                type="button"
                onClick={onOpenCustomerSearch}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100 whitespace-nowrap shrink-0"
              >
                <Search className="w-3.5 h-3.5" />
                Search by Mobile
              </button>
            )}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 z-10 pointer-events-none" />
              <VoiceInput
                fieldId="inv-register-search"
                fieldLabel="Invoice Search"
                voiceMode="text"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onVoiceValue={(val) => setSearchQuery(val)}
                placeholder="Search invoice or party..."
                className="pl-8 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(['ALL', 'SALE', 'PURCHASE', 'RETURN'] as const)
                .filter((t) => allowPurchase || t !== 'PURCHASE')
                .map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setInvoiceFilter(tab)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      invoiceFilter === tab
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab === 'ALL' ? 'All' : tab}
                  </button>
                ))}
            </div>
          </div>
        </div>

        {filteredInvoices.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No invoices recorded yet. Create your first bill above or speak an order with Voice Billing.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                  <th className="py-2.5 px-4 font-medium">Invoice No</th>
                  <th className="py-2.5 px-4 font-medium">Date</th>
                  <th className="py-2.5 px-4 font-medium">Party</th>
                  <th className="py-2.5 px-4 font-medium">Type</th>
                  <th className="py-2.5 px-4 font-medium text-right">Net Total</th>
                  <th className="py-2.5 px-4 font-medium text-right">Paid</th>
                  <th className="py-2.5 px-4 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredInvoices.map((inv) => (
                  <tr
                    key={inv.invoiceId}
                    className="hover:bg-slate-50 cursor-pointer"
                    onClick={() => onOpenReceipt(inv)}
                  >
                    <td className="py-2.5 px-4 font-mono text-xs font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                      {inv.invoiceNo}
                      {inv.hasPendingWrites && (
                        <span className="ml-2 inline-flex items-center gap-1 text-amber-700 font-sans font-medium">
                          <Clock className="w-3 h-3" />
                          Pending
                        </span>
                      )}
                      {inv.status === 'voided' && (
                        <span className="ml-2 text-red-600 font-sans font-medium">Voided</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                      {fmtDate(inv.date)}
                    </td>
                    <td className="py-2.5 px-4 text-slate-900 font-medium">{inv.partyName}</td>
                    <td className="py-2.5 px-4 text-xs text-slate-600">
                      {inv.type} · {inv.paymentMethod}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {fmtMoney(inv.netTotal)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-700">
                      {fmtMoney(inv.amountPaid)}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenReceipt(inv);
                        }}
                        className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-amber-700"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        View
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
