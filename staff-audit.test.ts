import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStaffAuditReport,
  buildStaffAuditSummaryCsv,
  buildStaffSessionsCsv,
  classifySessionPresence,
  formatSessionDuration,
  parseFirestoreTimestampMs,
} from '../src/services/staffAuditEngine.ts';
import type {
  Expense,
  Invoice,
  LedgerEntry,
  StaffSession,
  StockAdjustment,
  UserProfile,
} from '../src/types.ts';

const OWNER_UID = 'owner_yahya';
const REP1_UID = 'rep_ali';
const REP2_UID = 'rep_bilal';

const staffUsers: UserProfile[] = [
  {
    uid: OWNER_UID,
    name: 'Yahya Owner',
    email: 'yahyahardware2025@gmail.com',
    role: 'owner',
    active: true,
  },
  {
    uid: REP1_UID,
    name: 'Ali Counter',
    email: 'ali@yahyahub.local',
    role: 'representative',
    active: true,
  },
  {
    uid: REP2_UID,
    name: 'Bilal Counter',
    email: 'bilal@yahyahub.local',
    role: 'representative',
    active: true,
  },
];

function makeInvoice(
  partial: Omit<Invoice, 'hubId' | 'offlineTag' | 'items' | 'subtotal' | 'discount' | 'notes'> & {
    subtotal?: number;
    discount?: number;
    notes?: string;
  }
): Invoice {
  return {
    hubId: 'yahya_main',
    offlineTag: '',
    items: [],
    subtotal: partial.subtotal ?? partial.netTotal,
    discount: partial.discount ?? 0,
    notes: partial.notes ?? '',
    ...partial,
  };
}

function makeLedgerEntry(
  partial: Omit<LedgerEntry, 'hubId' | 'invoiceId' | 'invoiceNo'> & {
    invoiceId?: string;
    invoiceNo?: string;
  }
): LedgerEntry {
  return {
    hubId: 'yahya_main',
    invoiceId: partial.invoiceId ?? '',
    invoiceNo: partial.invoiceNo ?? '',
    ...partial,
  };
}

test('Staff Audit: attributes invoice counts, voids, and credit sales per staff without double-counting', () => {
  const invoices: Invoice[] = [
    makeInvoice({
      invoiceId: 'inv_1',
      invoiceNo: 'INV-001',
      type: 'SALE',
      date: '2026-12-10',
      partyId: 'p1',
      partyName: 'Tariq Hardware',
      netTotal: 10000,
      paymentMethod: 'Cash',
      amountPaid: 10000,
      status: 'active',
      createdBy: REP1_UID,
      createdByName: 'Ali Counter',
      createdAt: '2026-12-10T09:30:00Z',
    }),
    makeInvoice({
      invoiceId: 'inv_2',
      invoiceNo: 'INV-002',
      type: 'SALE',
      date: '2026-12-10',
      partyId: 'p2',
      partyName: 'Sialkot Traders',
      netTotal: 5000,
      paymentMethod: 'Cash',
      amountPaid: 2000,
      status: 'active',
      createdBy: REP1_UID,
      createdByName: 'Ali Counter',
      createdAt: '2026-12-10T11:00:00Z',
    }),
    makeInvoice({
      invoiceId: 'inv_3',
      invoiceNo: 'RET-001',
      type: 'RETURN',
      date: '2026-12-10',
      partyId: 'p1',
      partyName: 'Tariq Hardware',
      netTotal: 1500,
      paymentMethod: 'Cash',
      amountPaid: 1500,
      status: 'active',
      createdBy: REP1_UID,
      createdByName: 'Ali Counter',
      createdAt: '2026-12-10T12:15:00Z',
    }),
    makeInvoice({
      invoiceId: 'inv_4_void',
      invoiceNo: 'INV-003',
      type: 'SALE',
      date: '2026-12-10',
      partyId: 'p1',
      partyName: 'Tariq Hardware',
      netTotal: 8000,
      paymentMethod: 'Cash',
      amountPaid: 8000,
      notes: 'mistake',
      status: 'voided',
      createdBy: REP1_UID,
      createdByName: 'Ali Counter',
      createdAt: '2026-12-10T13:00:00Z',
    }),
    makeInvoice({
      invoiceId: 'inv_5',
      invoiceNo: 'INV-004',
      type: 'SALE',
      date: '2026-12-10',
      partyId: 'p3',
      partyName: 'Gujranwala Steel',
      netTotal: 12000,
      paymentMethod: 'Bank/JazzCash',
      amountPaid: 12000,
      status: 'active',
      createdBy: REP2_UID,
      createdByName: 'Bilal Counter',
      createdAt: '2026-12-10T14:00:00Z',
    }),
    makeInvoice({
      invoiceId: 'inv_6',
      invoiceNo: 'PUR-001',
      type: 'PURCHASE',
      date: '2026-12-10',
      partyId: 'v1',
      partyName: 'Al-Noor Foundry',
      netTotal: 4000,
      paymentMethod: 'Cash',
      amountPaid: 4000,
      status: 'active',
      createdBy: REP2_UID,
      createdByName: 'Bilal Counter',
      createdAt: '2026-12-10T15:00:00Z',
    }),
  ];

  const ledgerEntries: LedgerEntry[] = [
    makeLedgerEntry({
      entryId: 'ldg_pay_1',
      date: '2026-12-10',
      partyId: 'p1',
      partyName: 'Tariq Hardware',
      invoiceId: 'inv_1',
      invoiceNo: 'INV-001',
      entryType: 'PAYMENT_RECEIVED',
      debit: 0,
      credit: 10000,
      paymentMethod: 'Cash',
      notes: 'Paid on counter',
      createdBy: REP1_UID,
      createdAt: '2026-12-10T09:30:00Z',
    }),
    makeLedgerEntry({
      entryId: 'ldg_pay_2',
      date: '2026-12-10',
      partyId: 'p2',
      partyName: 'Sialkot Traders',
      invoiceId: 'inv_2',
      invoiceNo: 'INV-002',
      entryType: 'PAYMENT_RECEIVED',
      debit: 0,
      credit: 2000,
      paymentMethod: 'Cash',
      notes: 'Partial cash',
      createdBy: REP1_UID,
      createdAt: '2026-12-10T11:00:00Z',
    }),
    makeLedgerEntry({
      entryId: 'ldg_pay_3',
      date: '2026-12-10',
      partyId: 'p1',
      partyName: 'Tariq Hardware',
      invoiceId: 'inv_3',
      invoiceNo: 'RET-001',
      entryType: 'PAYMENT_MADE',
      debit: 1500,
      credit: 0,
      paymentMethod: 'Cash',
      notes: 'Refund paid',
      createdBy: REP1_UID,
      createdAt: '2026-12-10T12:15:00Z',
    }),
    makeLedgerEntry({
      entryId: 'ldg_pay_void',
      date: '2026-12-10',
      partyId: 'p1',
      partyName: 'Tariq Hardware',
      invoiceId: 'inv_4_void',
      invoiceNo: 'INV-003',
      entryType: 'PAYMENT_RECEIVED',
      debit: 0,
      credit: 8000,
      paymentMethod: 'Cash',
      notes: 'Should be ignored',
      createdBy: REP1_UID,
      createdAt: '2026-12-10T13:00:00Z',
    }),
    makeLedgerEntry({
      entryId: 'ldg_void_1',
      date: '2026-12-10',
      partyId: 'p1',
      partyName: 'Tariq Hardware',
      invoiceId: 'inv_4_void',
      invoiceNo: 'INV-003',
      entryType: 'PAYMENT_MADE',
      debit: 8000,
      credit: 0,
      paymentMethod: 'Cash',
      notes: 'Void reversal',
      createdBy: REP1_UID,
      createdAt: '2026-12-10T13:05:00Z',
    }),
    makeLedgerEntry({
      entryId: 'ldg_khata_1',
      date: '2026-12-10',
      partyId: 'p2',
      partyName: 'Sialkot Traders',
      entryType: 'PAYMENT_RECEIVED',
      debit: 0,
      credit: 4500,
      paymentMethod: 'Cash',
      notes: 'Khata recovery',
      createdBy: REP1_UID,
      createdAt: '2026-12-10T16:00:00Z',
    }),
    makeLedgerEntry({
      entryId: 'ldg_vendor_1',
      date: '2026-12-10',
      partyId: 'v1',
      partyName: 'Al-Noor Foundry',
      entryType: 'PAYMENT_MADE',
      debit: 1000,
      credit: 0,
      paymentMethod: 'Cash',
      notes: 'Vendor advance',
      createdBy: REP2_UID,
      createdAt: '2026-12-10T16:30:00Z',
    }),
  ];

  const expenses: Expense[] = [
    {
      expenseId: 'exp_1',
      hubId: 'yahya_main',
      date: '2026-12-10',
      category: 'Other',
      amount: 500,
      paymentMethod: 'Cash',
      notes: 'Counter tea',
      createdBy: OWNER_UID,
      createdAt: '2026-12-10T17:00:00Z',
    },
  ];

  const stockAdjustments: StockAdjustment[] = [
    {
      adjustmentId: 'adj_1',
      hubId: 'yahya_main',
      date: '2026-12-10',
      productId: 'prod_1',
      sku: 'YH-01',
      productName: 'Brass Handle',
      systemQtyBefore: 10,
      physicalQty: 9,
      difference: -1,
      stockQtyAfter: 9,
      reason: 'Damage / Breakage',
      notes: '',
      createdBy: REP1_UID,
      createdAt: '2026-12-10T17:15:00Z',
    },
  ];

  const report = buildStaffAuditReport({
    staffUsers,
    sessions: [],
    invoices,
    ledgerEntries,
    expenses,
    stockAdjustments,
    fromDate: '2026-12-10',
    toDate: '2026-12-10',
  });

  const ali = report.summaryRows.find((r) => r.uid === REP1_UID)!;
  assert.equal(ali.saleInvoicesCount, 2);
  assert.equal(ali.returnInvoicesCount, 1);
  assert.equal(ali.voidedInvoicesCount, 1);
  assert.equal(ali.totalActiveInvoicesCount, 3);
  assert.equal(ali.salesNetTotal, 15000);
  assert.equal(ali.creditBilledTotal, 3000);
  assert.equal(ali.cashFromSales, 12000);
  assert.equal(ali.cashFromKhataReceipts, 4500);
  assert.equal(ali.grossCashCollected, 16500);
  assert.equal(ali.cashRefundsOnReturns, 1500);
  assert.equal(ali.netCashDrawer, 15000);
  assert.equal(ali.stockAdjustmentsCount, 1);

  const bilal = report.summaryRows.find((r) => r.uid === REP2_UID)!;
  assert.equal(bilal.saleInvoicesCount, 1);
  assert.equal(bilal.purchaseInvoicesCount, 1);
  assert.equal(bilal.bankCollected, 12000);
  assert.equal(bilal.cashFromSales, 0);
  assert.equal(bilal.cashVendorPayouts, 5000);
  assert.equal(bilal.netCashDrawer, -5000);

  const owner = report.summaryRows.find((r) => r.uid === OWNER_UID)!;
  assert.equal(owner.cashExpenses, 500);
  assert.equal(owner.netCashDrawer, -500);

  assert.equal(report.totals.totalActiveInvoices, 5);
  assert.equal(report.totals.totalVoidedInvoices, 1);
  assert.equal(report.totals.totalGrossCashCollected, 16500);
  assert.equal(report.totals.totalCashPaidOut, 7000);
  assert.equal(report.totals.totalNetCashDrawer, 9500);
  assert.equal(report.totals.totalBankCollected, 12000);
  assert.equal(report.totals.totalCreditBilled, 3000);
});

test('Staff Audit: parses Firestore timestamps, classifies presence, and attributes activity per login session window', () => {
  const nowMs = Date.parse('2026-12-10T15:00:00Z');
  const s1LoginSec = Math.floor(Date.parse('2026-12-10T09:00:00Z') / 1000);
  const s1LogoutSec = Math.floor(Date.parse('2026-12-10T12:00:00Z') / 1000);
  const s2LoginSec = Math.floor(Date.parse('2026-12-10T13:00:00Z') / 1000);
  const s2LastSeenSec = Math.floor(Date.parse('2026-12-10T14:56:00Z') / 1000);
  const staleLastSeenSec = Math.floor(Date.parse('2026-12-10T14:00:00Z') / 1000);

  assert.equal(parseFirestoreTimestampMs({ seconds: s1LoginSec, nanoseconds: 0 }), s1LoginSec * 1000);
  assert.equal(formatSessionDuration(0, 0), '—');
  assert.equal(formatSessionDuration(1000, 1000 + 185 * 60 * 1000), '3h 5m');

  const sessions: StaffSession[] = [
    {
      sessionId: 'sess_ali_morning',
      hubId: 'yahya_main',
      uid: REP1_UID,
      userName: 'Ali Counter',
      userEmail: 'ali@yahyahub.local',
      role: 'representative',
      loginDate: '2026-12-10',
      deviceLabel: 'Windows · Chrome',
      status: 'ended',
      loginAt: { seconds: s1LoginSec, nanoseconds: 0 },
      lastSeenAt: { seconds: s1LogoutSec, nanoseconds: 0 },
      logoutAt: { seconds: s1LogoutSec, nanoseconds: 0 },
    },
    {
      sessionId: 'sess_ali_afternoon',
      hubId: 'yahya_main',
      uid: REP1_UID,
      userName: 'Ali Counter',
      userEmail: 'ali@yahyahub.local',
      role: 'representative',
      loginDate: '2026-12-10',
      deviceLabel: 'Android · Chrome',
      status: 'active',
      loginAt: { seconds: s2LoginSec, nanoseconds: 0 },
      lastSeenAt: { seconds: s2LastSeenSec, nanoseconds: 0 },
      logoutAt: null,
    },
    {
      sessionId: 'sess_bilal_stale',
      hubId: 'yahya_main',
      uid: REP2_UID,
      userName: 'Bilal Counter',
      userEmail: 'bilal@yahyahub.local',
      role: 'representative',
      loginDate: '2026-12-10',
      deviceLabel: 'Windows · Edge',
      status: 'active',
      loginAt: { seconds: s2LoginSec, nanoseconds: 0 },
      lastSeenAt: { seconds: staleLastSeenSec, nanoseconds: 0 },
      logoutAt: null,
    },
  ];

  assert.equal(classifySessionPresence(sessions[0], nowMs), 'Ended');
  assert.equal(classifySessionPresence(sessions[1], nowMs), 'Online');
  assert.equal(classifySessionPresence(sessions[2], nowMs), 'Idle / Unclosed');

  const invoices: Invoice[] = [
    makeInvoice({
      invoiceId: 'inv_am',
      invoiceNo: 'INV-101',
      type: 'SALE',
      date: '2026-12-10',
      partyId: 'p1',
      partyName: 'Morning Customer',
      netTotal: 2500,
      paymentMethod: 'Cash',
      amountPaid: 2500,
      status: 'active',
      createdBy: REP1_UID,
      createdByName: 'Ali Counter',
      createdAt: '2026-12-10T10:30:00Z',
    }),
    makeInvoice({
      invoiceId: 'inv_pm',
      invoiceNo: 'INV-102',
      type: 'SALE',
      date: '2026-12-10',
      partyId: 'p2',
      partyName: 'Afternoon Customer',
      netTotal: 7500,
      paymentMethod: 'Cash',
      amountPaid: 7500,
      status: 'active',
      createdBy: REP1_UID,
      createdByName: 'Ali Counter',
      createdAt: '2026-12-10T14:15:00Z',
    }),
  ];

  const report = buildStaffAuditReport({
    staffUsers,
    sessions,
    invoices,
    ledgerEntries: [],
    expenses: [],
    fromDate: '2026-12-10',
    toDate: '2026-12-10',
    nowMs,
  });

  assert.equal(report.totals.totalSessions, 3);
  assert.equal(report.totals.onlineSessions, 1);
  assert.equal(report.totals.idleSessions, 1);

  const morningRow = report.sessionRows.find((r) => r.sessionId === 'sess_ali_morning')!;
  assert.equal(morningRow.presenceLabel, 'Ended');
  assert.equal(morningRow.durationLabel, '3h 0m');
  assert.equal(morningRow.sessionInvoicesCount, 1);
  assert.equal(morningRow.sessionNetCashDrawer, 2500);

  const afternoonRow = report.sessionRows.find((r) => r.sessionId === 'sess_ali_afternoon')!;
  assert.equal(afternoonRow.presenceLabel, 'Online');
  assert.equal(afternoonRow.sessionInvoicesCount, 1);
  assert.equal(afternoonRow.sessionNetCashDrawer, 7500);
});

test('Staff Audit: respects date, staff, and search filters plus CSV formula neutralization', () => {
  const dirtyStaff: UserProfile[] = [
    {
      uid: 'rep_formula',
      name: '=cmd|calc',
      email: '+evil@example.com',
      role: 'representative',
      active: true,
    },
  ];

  const report = buildStaffAuditReport({
    staffUsers: [...staffUsers, ...dirtyStaff],
    sessions: [
      {
        sessionId: 'sess_formula',
        hubId: 'yahya_main',
        uid: 'rep_formula',
        userName: '=cmd|calc',
        userEmail: '+evil@example.com',
        role: 'representative',
        loginDate: '2026-12-09',
        deviceLabel: '@Android',
        status: 'ended',
        loginAt: '2026-12-09T09:00:00Z',
        lastSeenAt: '2026-12-09T10:00:00Z',
        logoutAt: '2026-12-09T10:00:00Z',
      },
    ],
    invoices: [],
    ledgerEntries: [],
    expenses: [],
    fromDate: '2026-12-09',
    toDate: '2026-12-09',
    selectedUid: 'rep_formula',
  });

  assert.equal(report.summaryRows.length, 1);
  assert.equal(report.sessionRows.length, 1);

  const summaryCsv = buildStaffAuditSummaryCsv(report.summaryRows);
  assert.ok(summaryCsv.startsWith('\uFEFF'));
  assert.ok(summaryCsv.includes('"\'=cmd|calc"'));
  assert.ok(summaryCsv.includes('"\'+evil@example.com"'));

  const sessionsCsv = buildStaffSessionsCsv(report.sessionRows);
  assert.ok(sessionsCsv.includes('"\'@Android"'));
});
