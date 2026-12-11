import React, { useState } from 'react';
import {
  Printer,
  X,
  Ban,
  CheckCircle2,
  Clock,
  FileDown,
  Share2,
  Send,
  Zap,
} from 'lucide-react';
import {
  createInvoicePdf,
  downloadPdfDocument,
  shareInvoiceSummary,
  sharePdfDocument,
} from '../services/pdfService';
import {
  BRAND_NAME,
  extractProductAttributes,
} from '../services/reportEngine';
import {
  DEFAULT_APP_SETTINGS,
  formatDisplayCurrency,
  formatDisplayDate,
  isValidSafeLogoUrl,
} from '../services/settingsEngine';
import type { AppSettings, Invoice, Party, Product, UserRole } from '../types';

interface InvoiceReceiptModalProps {
  invoice: Invoice;
  role: UserRole;
  party?: Party;
  productsMap?: Map<string, Product>;
  settings?: AppSettings;
  onClose: () => void;
  onVoidInvoice?: (invoice: Invoice) => Promise<void>;
}

export const InvoiceReceiptModal: React.FC<InvoiceReceiptModalProps> = ({
  invoice,
  role,
  party,
  productsMap,
  settings = DEFAULT_APP_SETTINGS,
  onClose,
  onVoidInvoice,
}) => {
  const invCfg = settings.invoice;
  const optFields = invCfg.optionalFields;
  const brandTitle = invCfg.businessName || BRAND_NAME;
  const brandSubline = [invCfg.shopAddress, invCfg.businessPhone].filter(Boolean).join(' · ');
  const footerMessage = invCfg.footerMessage || `Thank you for choosing ${brandTitle}`;
  const safeLogo =
    invCfg.logoUrl && isValidSafeLogoUrl(invCfg.logoUrl) ? invCfg.logoUrl.trim() : '';

  const [format, setFormat] = useState<'a4' | 'thermal'>(
    invCfg.defaultPrintLayout || 'a4'
  );
  const [isVoiding, setIsVoiding] = useState(false);
  const [isSharing, setIsSharing] = useState(false);
  const [showVoidConfirm, setShowVoidConfirm] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const fmtMoney = (amt: number) => formatDisplayCurrency(amt, settings);
  const fmtDate = (iso: string) => formatDisplayDate(iso, settings);

  const executeVoid = async () => {
    if (!onVoidInvoice) return;
    setIsVoiding(true);
    try {
      await onVoidInvoice(invoice);
      setShowVoidConfirm(false);
    } finally {
      setIsVoiding(false);
    }
  };

  const handleVoidClick = () => {
    if (!onVoidInvoice) return;
    if (settings.preferences.confirmBeforeVoidInvoice) {
      setShowVoidConfirm(true);
    } else {
      void executeVoid();
    }
  };

  const handleDownloadPdf = () => {
    const doc = createInvoicePdf(invoice, format, party, productsMap, settings);
    const suffix = format === 'thermal' ? '80mm' : 'A4';
    const filename = `${invoice.invoiceNo.replace(/[^a-zA-Z0-9_-]/g, '_')}-${suffix}.pdf`;
    downloadPdfDocument(doc, filename);
    setActionNotice(`Downloaded ${filename}`);
  };

  const handleSharePdf = async () => {
    if (isSharing) return;
    setIsSharing(true);
    try {
      const doc = createInvoicePdf(invoice, format, party, productsMap, settings);
      const suffix = format === 'thermal' ? '80mm' : 'A4';
      const filename = `${invoice.invoiceNo.replace(/[^a-zA-Z0-9_-]/g, '_')}-${suffix}.pdf`;
      const res = await sharePdfDocument(
        doc,
        filename,
        `${brandTitle} — ${invoice.invoiceNo}`,
        `${invoice.type} Invoice ${invoice.invoiceNo} for ${invoice.partyName} · Net Total: ${fmtMoney(invoice.netTotal)}`
      );
      setActionNotice(res.message);
    } finally {
      setIsSharing(false);
    }
  };

  const handleShareSummary = async () => {
    if (isSharing) return;
    setIsSharing(true);
    try {
      const res = await shareInvoiceSummary(invoice, party, settings);
      setActionNotice(res.message);
    } finally {
      setIsSharing(false);
    }
  };

  const handleQuickPrint = () => {
    window.print();
  };

  const balanceDue = Math.max(0, invoice.netTotal - invoice.amountPaid);

  return (
    <div className="print-surface fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 overflow-y-auto">
      <style>
        {format === 'thermal'
          ? `@media print { @page { size: 80mm auto; margin: 4mm; } }`
          : `@media print { @page { size: A4 portrait; margin: 12mm; } }`}
      </style>

      <div className="print-card w-full max-w-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden my-auto">
        <div className="no-print flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-slate-900 dark:text-white font-mono tabular-nums">
              {invoice.invoiceNo}
            </span>
            <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
            {invoice.hasPendingWrites ? (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-300">
                <Clock className="w-3.5 h-3.5" />
                Pending Sync
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Synced
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 dark:bg-slate-700 rounded-lg">
              <button
                type="button"
                onClick={() => setFormat('a4')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  format === 'a4'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                A4 Invoice
              </button>
              <button
                type="button"
                onClick={() => setFormat('thermal')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  format === 'thermal'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                80mm Slip
              </button>
            </div>

            {role === 'owner' && invoice.status === 'active' && onVoidInvoice && (
              <button
                type="button"
                disabled={isVoiding}
                onClick={handleVoidClick}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100 transition-colors whitespace-nowrap"
              >
                <Ban className="w-3.5 h-3.5" />
                {isVoiding ? 'Voiding...' : 'Void'}
              </button>
            )}

            <button
              type="button"
              onClick={handleDownloadPdf}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 transition-colors whitespace-nowrap"
            >
              <FileDown className="w-3.5 h-3.5" />
              Download PDF
            </button>

            <button
              type="button"
              disabled={isSharing}
              onClick={() => void handleShareSummary()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5" />
              Share
            </button>

            <button
              type="button"
              disabled={isSharing}
              onClick={() => void handleSharePdf()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <Share2 className="w-3.5 h-3.5" />
              Share PDF
            </button>

            <button
              type="button"
              onClick={handleQuickPrint}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-amber-600 rounded-lg hover:bg-amber-700 transition-colors whitespace-nowrap"
            >
              <Zap className="w-3.5 h-3.5" />
              Quick Print
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Print
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-500 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white rounded-lg hover:bg-slate-200/60 dark:hover:bg-slate-700 transition-colors"
              aria-label="Close receipt preview"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {showVoidConfirm && (
          <div className="no-print px-5 py-3 bg-red-50 border-b border-red-200 flex flex-wrap items-center justify-between gap-3 text-xs text-red-900">
            <div>
              <strong>Confirm Void Invoice {invoice.invoiceNo}?</strong> This will reverse inventory quantities and party Khata entries.
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowVoidConfirm(false)}
                className="px-3 py-1 font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isVoiding}
                onClick={() => void executeVoid()}
                className="px-3 py-1 font-semibold text-white bg-red-600 rounded-md hover:bg-red-700 disabled:opacity-50"
              >
                {isVoiding ? 'Voiding...' : 'Confirm Void'}
              </button>
            </div>
          </div>
        )}

        {actionNotice && (
          <div className="no-print px-5 py-2 bg-emerald-50 border-b border-emerald-200 text-xs text-emerald-800 flex items-center justify-between gap-2">
            <span>{actionNotice}</span>
            <button
              type="button"
              onClick={() => setActionNotice(null)}
              className="text-emerald-700 hover:underline font-medium"
            >
              Dismiss
            </button>
          </div>
        )}

        <div className="print-surface p-6 flex justify-center bg-slate-100/70 dark:bg-slate-950">
          <div
            className={`print-card bg-white border border-slate-200 text-slate-900 ${
              format === 'thermal'
                ? 'w-[302px] p-4 font-mono text-[11px] leading-snug'
                : 'w-full p-6 sm:p-8'
            }`}
          >
            {/* Brand Header */}
            <div
              className={
                format === 'thermal'
                  ? 'text-center border-b border-dashed border-slate-300 pb-3 mb-3'
                  : 'flex items-start justify-between border-b-2 border-slate-900 pb-4 mb-5 gap-4'
              }
            >
              <div className={format === 'thermal' ? '' : 'flex items-start gap-3'}>
                {safeLogo && format === 'a4' && (
                  <img
                    src={safeLogo}
                    alt={`${brandTitle} logo`}
                    className="w-12 h-12 object-contain rounded border border-slate-200 bg-white shrink-0"
                  />
                )}
                <div>
                  <h2
                    className={
                      format === 'thermal'
                        ? 'text-sm font-bold text-slate-900 tracking-tight uppercase'
                        : 'text-lg font-bold text-slate-900 tracking-tight uppercase'
                    }
                  >
                    {brandTitle}
                  </h2>
                  {brandSubline && (
                    <p className="text-[11px] text-slate-500 mt-0.5">{brandSubline}</p>
                  )}
                </div>
              </div>
              <div className={format === 'thermal' ? 'mt-2 pt-2 border-t border-dashed border-slate-200' : 'text-right shrink-0'}>
                <div className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                  {invoice.type === 'SALE'
                    ? 'SALES INVOICE'
                    : invoice.type === 'PURCHASE'
                    ? 'PURCHASE BILL'
                    : 'SALES RETURN'}
                </div>
                <div className="text-sm font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                  {invoice.invoiceNo}
                </div>
                <div className="text-xs text-slate-500 font-mono tabular-nums">
                  {fmtDate(invoice.date)}
                </div>
              </div>
            </div>

            {invoice.status === 'voided' && (
              <div className="mb-4 px-3 py-2 bg-red-50 border border-red-200 text-red-700 text-xs font-semibold rounded-md">
                VOIDED — Stock and ledger entries for this invoice have been reversed.
              </div>
            )}

            <div
              className={`flex flex-wrap justify-between gap-2 text-xs text-slate-600 mb-4 pb-3 ${
                format === 'thermal'
                  ? 'border-b border-dashed border-slate-300'
                  : 'border-b border-slate-200'
              }`}
            >
              <div>
                <span className="text-slate-400">Party:</span>{' '}
                <span className="font-semibold text-slate-900">{invoice.partyName}</span>
                {optFields.showPartyPhone && party?.phone && (
                  <span className="text-slate-500 font-mono ml-2">({party.phone})</span>
                )}
                {optFields.showPartyCity && party?.city && (
                  <span className="text-slate-500 ml-1">· {party.city}</span>
                )}
              </div>
              <div>
                <span className="text-slate-400">Payment:</span>{' '}
                <span className="font-medium text-slate-800">{invoice.paymentMethod}</span>
                {optFields.showStaffName && (
                  <>
                    <span className="mx-1.5 text-slate-300">·</span>
                    <span className="text-slate-400">Staff:</span>{' '}
                    <span className="font-medium text-slate-800">{invoice.createdByName}</span>
                  </>
                )}
              </div>
            </div>

            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <th className="py-2 font-medium">Item</th>
                  <th className="py-2 font-medium text-right">Qty</th>
                  <th className="py-2 font-medium text-right">Rate</th>
                  <th className="py-2 font-medium text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {invoice.items.map((item, idx) => {
                  const prod = productsMap?.get(item.productId);
                  const attrs = prod ? extractProductAttributes(prod) : null;
                  return (
                    <tr key={`${item.productId}-${idx}`}>
                      <td className="py-2 pr-2">
                        <div className="font-medium text-slate-900">{item.name}</div>
                        {optFields.showItemSku && (
                          <div className="text-slate-400 font-mono text-[11px]">
                            {item.sku}
                            {attrs && (attrs.size !== 'Standard' || attrs.color !== '—')
                              ? ` · ${[attrs.size, attrs.color].filter((x) => x && x !== '—').join(' / ')}`
                              : ''}
                          </div>
                        )}
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {item.qty} {item.unit}
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {fmtMoney(item.unitPrice)}
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {fmtMoney(item.lineTotal)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            <div
              className={`mt-4 pt-4 space-y-1.5 text-xs ${
                format === 'thermal'
                  ? 'border-t border-dashed border-slate-300'
                  : 'border-t border-slate-200'
              }`}
            >
              <div className="flex justify-between text-slate-600">
                <span>Subtotal</span>
                <span className="font-mono tabular-nums">{fmtMoney(invoice.subtotal)}</span>
              </div>
              {optFields.showDiscountLine && invoice.discount > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>Discount</span>
                  <span className="font-mono tabular-nums">-{fmtMoney(invoice.discount)}</span>
                </div>
              )}
              <div className="flex justify-between text-sm font-bold text-slate-900 pt-1.5 border-t border-slate-200">
                <span>Net Total</span>
                <span className="font-mono tabular-nums">{fmtMoney(invoice.netTotal)}</span>
              </div>
              <div className="flex justify-between text-emerald-700">
                <span>Amount Paid ({invoice.paymentMethod})</span>
                <span className="font-mono tabular-nums">{fmtMoney(invoice.amountPaid)}</span>
              </div>
              {optFields.showKhataBalance && (
                <div className="flex justify-between font-semibold text-slate-900">
                  <span>Balance Added to Khata</span>
                  <span className="font-mono tabular-nums">{fmtMoney(balanceDue)}</span>
                </div>
              )}
            </div>

            {optFields.showNotes && invoice.notes && (
              <div className="mt-4 pt-3 border-t border-slate-100 text-xs text-slate-500">
                Note: {invoice.notes}
              </div>
            )}

            {format === 'a4' ? (
              <div className="mt-8 pt-4 border-t border-slate-200 space-y-3">
                <div className="text-center text-[11px] font-medium text-slate-600">
                  {footerMessage}
                </div>
                {optFields.showSignatureFooter && (
                  <div className="flex justify-between text-[11px] text-slate-500">
                    <span>Receiver Signature</span>
                    <span>Authorized Signatory · {brandTitle}</span>
                  </div>
                )}
              </div>
            ) : (
              <div className="mt-4 pt-3 border-t border-dashed border-slate-300 text-center text-[10px] text-slate-500">
                {footerMessage}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
