import test from 'node:test';
import assert from 'node:assert/strict';
import { formatInvoiceShareSummary, shareInvoiceSummary } from '../src/services/pdfService.ts';
import { DEFAULT_APP_SETTINGS } from '../src/services/settingsEngine.ts';
import type { Invoice, Party } from '../src/types.ts';

test('formatInvoiceShareSummary formats complete WhatsApp/Email invoice summary', () => {
  const invoice: Invoice = {
    invoiceId: 'inv-1',
    hubId: 'yahya_main',
    invoiceNo: 'YH-1042',
    offlineTag: '',
    type: 'SALE',
    partyId: 'p-1',
    partyName: 'Al-Noor Hardware',
    date: '2026-11-30',
    items: [
      {
        productId: 'pr-1',
        sku: 'HDL-01',
        name: 'Brass Door Handle 8"',
        qty: 4,
        unit: 'pcs',
        unitPrice: 850,
        costAtSale: 600,
        lineTotal: 3400,
      },
    ],
    subtotal: 3400,
    discount: 200,
    netTotal: 3200,
    amountPaid: 2000,
    paymentMethod: 'Cash',
    notes: 'Counter pickup',
    status: 'active',
    createdBy: 'u-1',
    createdByName: 'Yahya',
  };

  const party: Party = {
    partyId: 'p-1',
    hubId: 'yahya_main',
    name: 'Al-Noor Hardware',
    urduName: '',
    type: 'customer',
    phone: '0300-1234567',
    city: 'Gujranwala',
    openingBalance: 0,
    currentBalance: 1200,
    creditLimit: 50000,
    createdBy: 'u-1',
  };

  const summary = formatInvoiceShareSummary(invoice, party, DEFAULT_APP_SETTINGS);
  assert.ok(summary.title.includes('YH-1042'));
  assert.ok(summary.text.includes('Al-Noor Hardware'));
  assert.ok(summary.text.includes('0300-1234567'));
  assert.ok(summary.text.includes('Brass Door Handle 8"'));
  assert.ok(summary.text.includes('Discount'));
  assert.ok(summary.text.includes('Net Total'));
  assert.ok(summary.text.includes('Balance to Khata'));
  assert.ok(summary.text.includes('Counter pickup'));
});

test('formatInvoiceShareSummary marks voided invoices clearly', () => {
  const invoice: Invoice = {
    invoiceId: 'inv-2',
    hubId: 'yahya_main',
    invoiceNo: 'YH-1043',
    offlineTag: '',
    type: 'SALE',
    partyId: 'p-1',
    partyName: 'Walk-in Customer',
    date: '2026-11-30',
    items: [],
    subtotal: 500,
    discount: 0,
    netTotal: 500,
    amountPaid: 500,
    paymentMethod: 'Cash',
    notes: '',
    status: 'voided',
    createdBy: 'u-1',
    createdByName: 'Yahya',
  };

  const summary = formatInvoiceShareSummary(invoice, undefined, DEFAULT_APP_SETTINGS);
  assert.ok(summary.text.includes('VOIDED (Reversed)'));
});

test('shareInvoiceSummary invokes navigator.share when available and handles AbortError gracefully', async () => {
  const invoice: Invoice = {
    invoiceId: 'inv-3',
    hubId: 'yahya_main',
    invoiceNo: 'YH-1044',
    offlineTag: '',
    type: 'SALE',
    partyId: 'p-1',
    partyName: 'Lahore Traders',
    date: '2026-12-01',
    items: [],
    subtotal: 1200,
    discount: 0,
    netTotal: 1200,
    amountPaid: 1200,
    paymentMethod: 'Cash',
    notes: '',
    status: 'active',
    createdBy: 'u-1',
    createdByName: 'Yahya',
  };

  const originalDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let sharedPayload: ShareData | undefined;

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      share: async (data: ShareData) => {
        sharedPayload = data;
      },
    },
  });

  try {
    const res = await shareInvoiceSummary(invoice, undefined, DEFAULT_APP_SETTINGS);
    assert.equal(res.status, 'shared_text');
    assert.ok(sharedPayload?.title?.includes('YH-1044'));
    assert.ok(sharedPayload?.text?.includes('Lahore Traders'));

    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        share: async () => {
          const err = new Error('User cancelled');
          err.name = 'AbortError';
          throw err;
        },
      },
    });
    const cancelled = await shareInvoiceSummary(invoice, undefined, DEFAULT_APP_SETTINGS);
    assert.equal(cancelled.status, 'cancelled');
  } finally {
    if (originalDesc) {
      Object.defineProperty(globalThis, 'navigator', originalDesc);
    }
  }
});
