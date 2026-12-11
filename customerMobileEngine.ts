import type { Invoice, InvoiceType, Party } from '../types';
import { HUB_ID } from '../types';

export const WALKIN_CASH_PARTY_ID = 'pty_walkin_cash';
export const WALKIN_CASH_PARTY_NAME = 'Walk-in / Cash Customer';

function cleanStr(val: string, maxLen: number): string {
  return val.trim().slice(0, maxLen);
}

/**
 * Convert Urdu (۰-۹) and Arabic-Indic (٠-٩) digits to ASCII 0-9.
 */
function toAsciiDigits(raw: string): string {
  return raw
    .replace(/[\u06F0-\u06F9]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0))
    .replace(/[\u0660-\u0669]/g, (ch) => String(ch.charCodeAt(0) - 0x0660));
}

/**
 * Normalize Pakistani mobile (and optional landline) numbers into a canonical string.
 * Examples:
 *  - "03001234567"      -> "03001234567"
 *  - "0300-1234567"     -> "03001234567"
 *  - "+92 300 1234567"  -> "03001234567"
 *  - "923001234567"     -> "03001234567"
 *  - "00923001234567"   -> "03001234567"
 *  - "+9203001234567"   -> "03001234567"
 *  - "3001234567"       -> "03001234567"
 *  - "۰۳۰۰-۱۲۳۴۵۶۷"     -> "03001234567"
 * Missing or invalid values ("", "000", "123", "0300-0000000") return null
 * so unrelated customers with missing/invalid numbers are never matched or merged.
 */
export function normalizeMobileNumber(raw: string | undefined | null): string | null {
  if (!raw || typeof raw !== 'string') return null;

  const trimmed = toAsciiDigits(raw).trim();
  if (!trimmed) return null;

  // Reject inputs containing unexpected alphabetic words like "N/A" or "walkin"
  if (/[a-zA-Z\u0600-\u06FF]/.test(trimmed)) return null;

  const hadPlus = trimmed.startsWith('+');
  const hadDoubleZeroIntl = !hadPlus && trimmed.startsWith('00') && !trimmed.startsWith('0092');
  let digits = trimmed.replace(/\D/g, '');
  if (!digits) return null;

  // Strip Pakistan country code prefixes (+92, 0092, 92) without removing or duplicating digits
  if (digits.startsWith('0092') && digits.length >= 13) {
    digits = digits.slice(4);
  } else if ((hadPlus || digits.length >= 12) && digits.startsWith('92')) {
    digits = digits.slice(2);
  }

  // Handle +920300... -> 0300...
  if (digits.startsWith('03') && digits.length === 11) {
    // already canonical 03XXXXXXXXX
  } else if (digits.startsWith('3') && digits.length === 10) {
    digits = `0${digits}`;
  } else if (digits.startsWith('003') && digits.length === 12) {
    digits = digits.slice(1);
  }

  // Validate Pakistani mobile: 03XXXXXXXXX (11 digits)
  if (/^03\d{9}$/.test(digits)) {
    const subscriberPart = digits.slice(4);
    // Reject placeholder patterns like 03000000000 or 03111111111
    if (/^(\d)\1+$/.test(digits) || /^0+$/.test(subscriberPart)) {
      return null;
    }
    return digits;
  }

  // Validate Pakistani landline: 0[12456789]XXXXXXXX (10-12 digits; 03 is strictly 11-digit mobile)
  if (/^0[12456789]\d{8,10}$/.test(digits)) {
    if (/^(\d)\1+$/.test(digits) || /^0+$/.test(digits.slice(2))) {
      return null;
    }
    return digits;
  }

  // Support valid non-Pakistani international numbers (+CountryCodeSubscriber, 8-15 digits)
  if (hadPlus || hadDoubleZeroIntl) {
    const intlDigits = hadDoubleZeroIntl ? digits.slice(2) : digits;
    if (/^[1-9]\d{7,14}$/.test(intlDigits) && !/^(\d)\1+$/.test(intlDigits)) {
      return `+${intlDigits}`;
    }
  }

  return null;
}

export function formatMobileDisplay(rawOrNormalized: string): string {
  const norm = normalizeMobileNumber(rawOrNormalized);
  if (!norm) return cleanStr(rawOrNormalized, 30);
  if (/^03\d{9}$/.test(norm)) {
    return `${norm.slice(0, 4)}-${norm.slice(4)}`;
  }
  return norm;
}

export type MobileValidationKind =
  | 'empty'
  | 'pk_mobile'
  | 'pk_landline'
  | 'international'
  | 'incomplete_or_invalid';

export interface MobileValidationResult {
  isValid: boolean;
  kind: MobileValidationKind;
  normalized: string | null;
  digitsOnly: string;
  digitCount: number;
  warning: string | null;
  statusLabel: string;
}

/**
 * Validates raw or voice-recognized phone numbers and produces actionable guidance
 * without ever inventing missing digits.
 */
export function validateMobileNumber(raw: string | undefined | null): MobileValidationResult {
  const trimmed = toAsciiDigits(raw || '').trim();
  if (!trimmed) {
    return {
      isValid: false,
      kind: 'empty',
      normalized: null,
      digitsOnly: '',
      digitCount: 0,
      warning: null,
      statusLabel: 'No digits yet',
    };
  }

  const hadPlus = trimmed.startsWith('+');
  const digitsOnly = trimmed.replace(/\D/g, '');
  const displayValue = hadPlus ? `+${digitsOnly}` : digitsOnly;
  const digitCount = digitsOnly.length;
  const normalized = normalizeMobileNumber(displayValue);

  if (normalized) {
    if (normalized.startsWith('+')) {
      return {
        isValid: true,
        kind: 'international',
        normalized,
        digitsOnly: displayValue,
        digitCount,
        warning: null,
        statusLabel: `Valid international number (${digitCount} digits)`,
      };
    }
    if (/^03\d{9}$/.test(normalized)) {
      return {
        isValid: true,
        kind: 'pk_mobile',
        normalized,
        digitsOnly: displayValue,
        digitCount,
        warning: null,
        statusLabel: `Valid Pakistani mobile (${formatMobileDisplay(normalized)})`,
      };
    }
    return {
      isValid: true,
      kind: 'pk_landline',
      normalized,
      digitsOnly: displayValue,
      digitCount,
      warning: null,
      statusLabel: `Valid Pakistani landline (${normalized})`,
    };
  }

  // Provide specific length/prefix warnings for uncertain or incomplete mobile numbers
  let warning = '';
  if (!digitsOnly) {
    warning = 'No valid digits detected. Speak each digit clearly (e.g. 0 3 0 0...) or edit manually.';
  } else if (digitsOnly.startsWith('03')) {
    if (digitCount < 11) {
      const missing = 11 - digitCount;
      warning = `Incomplete Pakistani mobile number: ${digitCount} of 11 digits captured (${missing} missing). Tap Continue Recording to speak remaining digits, or Edit Number.`;
    } else if (digitCount > 11) {
      warning = `Unexpected length: ${digitCount} digits captured starting with 03. Pakistani mobile numbers are 11 digits (03XXXXXXXXX). Please Edit or Speak Again.`;
    } else {
      warning = 'Placeholder or repeated zero mobile number detected. Please verify the digits.';
    }
  } else if (digitsOnly.startsWith('92') || digitsOnly.startsWith('0092')) {
    const expectedLen = digitsOnly.startsWith('0092') ? 14 : 12;
    if (digitCount < expectedLen) {
      warning = `Incomplete +92 mobile number (${digitCount} digits captured). Speak the remaining digits or edit manually.`;
    } else {
      warning = `Unexpected +92 mobile format (${digitCount} digits). Expected +923001234567 or 923001234567.`;
    }
  } else if (hadPlus) {
    warning = `International number looks incomplete or invalid (${digitCount} digits). Verify country code and digits.`;
  } else if (digitCount < 11) {
    warning = `Unexpected length (${digitCount} digits). Pakistani mobile numbers have 11 digits starting with 03 (e.g. 03001234567).`;
  } else {
    warning = `Unrecognized format (${digitCount} digits). Pakistani mobile numbers begin with 03, 923, or +923.`;
  }

  return {
    isValid: false,
    kind: 'incomplete_or_invalid',
    normalized: null,
    digitsOnly: displayValue,
    digitCount,
    warning,
    statusLabel: `Needs review (${digitCount} digit${digitCount === 1 ? '' : 's'})`,
  };
}

/**
 * Formats a digit sequence in readable visual chunks for review without altering stored digits.
 */
export function formatSpokenDigitsReadable(raw: string): string {
  const cleaned = toAsciiDigits(raw).trim();
  if (!cleaned) return '';
  const hasPlus = cleaned.startsWith('+');
  const d = cleaned.replace(/\D/g, '');
  if (!d) return '';
  if (hasPlus && d.startsWith('92') && d.length >= 5) {
    return `+92 ${d.slice(2, 5)} ${d.slice(5)}`.trim();
  }
  if (hasPlus) {
    return `+${d}`;
  }
  if (d.startsWith('92') && d.length >= 11) {
    return `92 ${d.slice(2, 5)} ${d.slice(5)}`.trim();
  }
  if (d.length > 4) {
    return `${d.slice(0, 4)} ${d.slice(4)}`;
  }
  return d;
}

export function buildWalkInCashParty(userId: string): Party {
  return {
    partyId: WALKIN_CASH_PARTY_ID,
    hubId: HUB_ID,
    name: WALKIN_CASH_PARTY_NAME,
    urduName: 'کیش / واک ان گاہک',
    type: 'customer',
    phone: '',
    city: '',
    openingBalance: 0,
    currentBalance: 0,
    creditLimit: 0,
    createdBy: userId,
  };
}

export function findPartiesByMobile(
  parties: Party[],
  rawMobile: string | undefined | null
): Party[] {
  const norm = normalizeMobileNumber(rawMobile);
  if (!norm) return [];
  return parties.filter(
    (p) =>
      p.partyId !== WALKIN_CASH_PARTY_ID &&
      normalizeMobileNumber(p.phone) === norm
  );
}

export function findPartyByMobile(
  parties: Party[],
  rawMobile: string | undefined | null,
  invoiceType: InvoiceType = 'SALE'
): Party | null {
  const matches = findPartiesByMobile(parties, rawMobile);
  if (matches.length === 0) return null;

  if (invoiceType === 'PURCHASE') {
    return (
      matches.find((p) => p.type === 'vendor' || p.type === 'both') ||
      matches[0]
    );
  }
  return (
    matches.find((p) => p.type === 'customer' || p.type === 'both') ||
    matches[0]
  );
}

/**
 * Filters customers and vendors by role permission, account type filter, and search query
 * matching name, Urdu name, vendor/party code (partyId), mobile number (normalized or digits), or city.
 */
export function filterPartiesByQuery(
  parties: Party[],
  params: {
    filterType: 'ALL' | 'customer' | 'vendor';
    search: string;
    canManageVendors: boolean;
  }
): Party[] {
  const { filterType, search, canManageVendors } = params;
  const q = search.trim().toLowerCase();
  const qDigits = toAsciiDigits(q).replace(/\D/g, '');
  const qNormMobile = q ? normalizeMobileNumber(q) : null;

  return parties.filter((p) => {
    if (!canManageVendors && p.type === 'vendor') return false;
    if (filterType !== 'ALL' && p.type !== filterType && p.type !== 'both') return false;
    if (!q) return true;

    const phoneDigits = toAsciiDigits(p.phone || '').replace(/\D/g, '');
    const phoneMatches =
      (p.phone || '').toLowerCase().includes(q) ||
      (qDigits.length >= 2 && phoneDigits.includes(qDigits)) ||
      (qNormMobile !== null && normalizeMobileNumber(p.phone) === qNormMobile);

    return (
      p.name.toLowerCase().includes(q) ||
      (p.urduName || '').toLowerCase().includes(q) ||
      p.partyId.toLowerCase().includes(q) ||
      (p.city || '').toLowerCase().includes(q) ||
      phoneMatches
    );
  });
}

export type CustomerEntryMode = 'quick' | 'existing' | 'walkin';

export interface ResolvedInvoiceCustomerPlan {
  party: Party;
  invoicePartyName: string;
  shouldCreatePartyDoc: boolean;
  matchedExistingParty: Party | null;
  normalizedMobile: string | null;
  resolutionKind:
    | 'existing_selected'
    | 'existing_mobile_matched'
    | 'new_customer_created'
    | 'walkin_cash';
  validationError?: string;
}

export function resolveInvoiceCustomerPlan(params: {
  mode: CustomerEntryMode;
  invoiceType: InvoiceType;
  selectedPartyId?: string;
  customerName?: string;
  customerMobile?: string;
  parties: Party[];
  userId: string;
  generatePartyId?: () => string;
}): ResolvedInvoiceCustomerPlan {
  const {
    mode,
    invoiceType,
    selectedPartyId = '',
    customerName = '',
    customerMobile = '',
    parties,
    userId,
    generatePartyId = () => `pty_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
  } = params;

  const existingWalkIn = parties.find((p) => p.partyId === WALKIN_CASH_PARTY_ID);

  // Purchases always bill to an existing vendor party
  if (invoiceType === 'PURCHASE') {
    const vendor = parties.find((p) => p.partyId === selectedPartyId);
    if (!vendor) {
      return {
        party: existingWalkIn || buildWalkInCashParty(userId),
        invoicePartyName: '',
        shouldCreatePartyDoc: false,
        matchedExistingParty: null,
        normalizedMobile: null,
        resolutionKind: 'existing_selected',
        validationError: 'Select a vendor or supplier first.',
      };
    }
    return {
      party: vendor,
      invoicePartyName: vendor.name,
      shouldCreatePartyDoc: false,
      matchedExistingParty: vendor,
      normalizedMobile: normalizeMobileNumber(vendor.phone),
      resolutionKind: 'existing_selected',
    };
  }

  // 1. Explicit Saved Customer selection
  if (mode === 'existing') {
    const chosen = parties.find((p) => p.partyId === selectedPartyId);
    if (!chosen) {
      return {
        party: existingWalkIn || buildWalkInCashParty(userId),
        invoicePartyName: '',
        shouldCreatePartyDoc: false,
        matchedExistingParty: null,
        normalizedMobile: null,
        resolutionKind: 'existing_selected',
        validationError: 'Select an existing customer or switch to Walk-in / Name & Mobile.',
      };
    }
    return {
      party: chosen,
      invoicePartyName: chosen.name,
      shouldCreatePartyDoc: false,
      matchedExistingParty: chosen,
      normalizedMobile: normalizeMobileNumber(chosen.phone),
      resolutionKind: 'existing_selected',
    };
  }

  // 2. Explicit Walk-in / Cash Customer mode (no permanent customer record required)
  if (mode === 'walkin') {
    const walkInParty = existingWalkIn || buildWalkInCashParty(userId);
    const cleanedName = cleanStr(customerName, 100);
    return {
      party: walkInParty,
      invoicePartyName: cleanedName || WALKIN_CASH_PARTY_NAME,
      shouldCreatePartyDoc: !existingWalkIn,
      matchedExistingParty: existingWalkIn || null,
      normalizedMobile: null,
      resolutionKind: 'walkin_cash',
    };
  }

  // 3. Name & Mobile (Quick Counter Billing)
  const rawMobile = customerMobile.trim();
  const normMobile = normalizeMobileNumber(rawMobile);
  const cleanedName = cleanStr(customerName, 100);

  if (rawMobile && !normMobile) {
    return {
      party: existingWalkIn || buildWalkInCashParty(userId),
      invoicePartyName: cleanedName || WALKIN_CASH_PARTY_NAME,
      shouldCreatePartyDoc: false,
      matchedExistingParty: null,
      normalizedMobile: null,
      resolutionKind: 'walkin_cash',
      validationError:
        'Enter a valid mobile number (e.g. 0300-1234567 or +923001234567), or leave mobile blank for Walk-in / Cash Customer.',
    };
  }

  if (normMobile) {
    const matched = findPartyByMobile(parties, normMobile, invoiceType);
    if (matched) {
      return {
        party: matched,
        invoicePartyName: matched.name,
        shouldCreatePartyDoc: false,
        matchedExistingParty: matched,
        normalizedMobile: normMobile,
        resolutionKind: 'existing_mobile_matched',
      };
    }

    if (!cleanedName) {
      return {
        party: existingWalkIn || buildWalkInCashParty(userId),
        invoicePartyName: '',
        shouldCreatePartyDoc: false,
        matchedExistingParty: null,
        normalizedMobile: normMobile,
        resolutionKind: 'new_customer_created',
        validationError:
          'Enter Customer Name to save this new mobile number, or clear mobile for Walk-in / Cash Customer.',
      };
    }

    const newParty: Party = {
      partyId: generatePartyId(),
      hubId: HUB_ID,
      name: cleanedName,
      urduName: '',
      type: 'customer',
      phone: formatMobileDisplay(normMobile),
      city: '',
      openingBalance: 0,
      currentBalance: 0,
      creditLimit: 50000,
      createdBy: userId,
    };

    return {
      party: newParty,
      invoicePartyName: newParty.name,
      shouldCreatePartyDoc: true,
      matchedExistingParty: null,
      normalizedMobile: normMobile,
      resolutionKind: 'new_customer_created',
    };
  }

  // No mobile number provided -> fall back cleanly to Walk-in / Cash Customer
  const walkInParty = existingWalkIn || buildWalkInCashParty(userId);
  return {
    party: walkInParty,
    invoicePartyName: cleanedName || WALKIN_CASH_PARTY_NAME,
    shouldCreatePartyDoc: !existingWalkIn,
    matchedExistingParty: existingWalkIn || null,
    normalizedMobile: null,
    resolutionKind: 'walkin_cash',
  };
}

export interface CustomerInvoiceSearchRow {
  invoice: Invoice;
  remainingBalance: number;
}

export interface CustomerMobileSearchResult {
  validMobile: boolean;
  normalizedMobile: string | null;
  formattedMobile: string;
  matchedParties: Party[];
  primaryParty: Party | null;
  invoices: CustomerInvoiceSearchRow[];
  summary: {
    totalInvoices: number;
    activeInvoices: number;
    totalAmount: number;
    totalPaid: number;
    totalRemaining: number;
  };
}

/**
 * Pure read-only search retrieving all historical invoices for a customer by mobile number,
 * sorted newest first, preserving all historical invoice line prices and totals.
 */
export function searchInvoicesByCustomerMobile(params: {
  queryMobile: string;
  parties: Party[];
  invoices: Invoice[];
}): CustomerMobileSearchResult {
  const normalizedMobile = normalizeMobileNumber(params.queryMobile);
  if (!normalizedMobile) {
    return {
      validMobile: false,
      normalizedMobile: null,
      formattedMobile: params.queryMobile.trim(),
      matchedParties: [],
      primaryParty: null,
      invoices: [],
      summary: {
        totalInvoices: 0,
        activeInvoices: 0,
        totalAmount: 0,
        totalPaid: 0,
        totalRemaining: 0,
      },
    };
  }

  const matchedParties = findPartiesByMobile(params.parties, normalizedMobile);
  const matchedPartyIds = new Set(matchedParties.map((p) => p.partyId));

  const customerInvoices = params.invoices
    .filter((inv) => matchedPartyIds.has(inv.partyId))
    .slice()
    .sort((a, b) => {
      const dateCmp = b.date.localeCompare(a.date);
      if (dateCmp !== 0) return dateCmp;
      const noCmp = b.invoiceNo.localeCompare(a.invoiceNo);
      if (noCmp !== 0) return noCmp;
      return b.invoiceId.localeCompare(a.invoiceId);
    });

  const rows: CustomerInvoiceSearchRow[] = customerInvoices.map((inv) => {
    const remainingBalance =
      inv.status === 'voided'
        ? 0
        : Math.max(0, Math.round((inv.netTotal - inv.amountPaid) * 100) / 100);
    return {
      invoice: inv,
      remainingBalance,
    };
  });

  let activeInvoices = 0;
  let totalAmount = 0;
  let totalPaid = 0;
  let totalRemaining = 0;

  for (const r of rows) {
    if (r.invoice.status === 'voided') continue;
    activeInvoices += 1;
    totalAmount = Math.round((totalAmount + r.invoice.netTotal) * 100) / 100;
    totalPaid = Math.round((totalPaid + r.invoice.amountPaid) * 100) / 100;
    totalRemaining = Math.round((totalRemaining + r.remainingBalance) * 100) / 100;
  }

  const primaryParty =
    matchedParties.find((p) => p.type === 'customer' || p.type === 'both') ||
    matchedParties[0] ||
    null;

  return {
    validMobile: true,
    normalizedMobile,
    formattedMobile: formatMobileDisplay(normalizedMobile),
    matchedParties,
    primaryParty,
    invoices: rows,
    summary: {
      totalInvoices: rows.length,
      activeInvoices,
      totalAmount,
      totalPaid,
      totalRemaining,
    },
  };
}
