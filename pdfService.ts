import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatPKR, todayISO } from './accountingEngine';
import {
  BRAND_NAME,
  BRAND_TAGLINE,
  extractProductAttributes,
  type BalanceSheetReport,
  type CashBookReport,
  type InventoryStockReport,
  type ManufacturingReport,
  type PartyLedgerReport,
  type PurchaseReport,
} from './reportEngine';
import type { AppSettings, ExpenseCategory, Invoice, Party, Product } from '../types';
import {
  DEFAULT_APP_SETTINGS,
  formatDisplayCurrency,
  formatDisplayDate,
} from './settingsEngine';

type JsPDFWithAutoTable = jsPDF & {
  lastAutoTable?: { finalY: number };
};

function getLastY(doc: jsPDF, fallback: number): number {
  return (doc as JsPDFWithAutoTable).lastAutoTable?.finalY ?? fallback;
}

function drawA4BrandHeader(
  doc: jsPDF,
  docTitle: string,
  subtitle: string,
  metaRightTop: string,
  metaRightBottom?: string
): number {
  const pageWidth = doc.internal.pageSize.getWidth();

  // Top slate accent bar
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 6, 'F');
  doc.setFillColor(217, 119, 6);
  doc.rect(0, 6, pageWidth, 1.4, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(15, 23, 42);
  doc.text(BRAND_NAME.toUpperCase(), 14, 16);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text(BRAND_TAGLINE, 14, 21);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text(metaRightTop, pageWidth - 14, 16, { align: 'right' });

  if (metaRightBottom) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text(metaRightBottom, pageWidth - 14, 21, { align: 'right' });
  }

  // Divider
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.3);
  doc.line(14, 25, pageWidth - 14, 25);

  // Report title & filter line
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(15, 23, 42);
  doc.text(docTitle, 14, 31.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(71, 85, 105);
  const splitSub = doc.splitTextToSize(subtitle, pageWidth - 28);
  doc.text(splitSub, 14, 36.5);

  return 37 + splitSub.length * 4;
}

function finalizeA4Footers(doc: jsPDF): void {
  const totalPages = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const generatedAt = new Date().toISOString().slice(0, 16).replace('T', ' ');

  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.25);
    doc.line(14, pageHeight - 13, pageWidth - 14, pageHeight - 13);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `${BRAND_NAME} · Generated ${generatedAt}`,
      14,
      pageHeight - 8.5
    );
    doc.text(`Page ${i} of ${totalPages}`, pageWidth - 14, pageHeight - 8.5, {
      align: 'right',
    });
  }
}

export function createInvoicePdf(
  invoice: Invoice,
  format: 'a4' | 'thermal',
  party?: Party,
  productsMap?: Map<string, Product>,
  settings?: AppSettings
): jsPDF {
  const invCfg = settings?.invoice || DEFAULT_APP_SETTINGS.invoice;
  const optFields = invCfg.optionalFields || DEFAULT_APP_SETTINGS.invoice.optionalFields;
  const brandTitle = (invCfg.businessName || BRAND_NAME).toUpperCase();
  const brandAddress = invCfg.shopAddress || 'Gujranwala, Pakistan';
  const brandPhone = invCfg.businessPhone || '';
  const footerMessage = invCfg.footerMessage || 'Thank you for choosing Yahya Hardware!';
  const fmtMoney = (amt: number) =>
    settings ? formatDisplayCurrency(amt, settings) : formatPKR(amt);
  const fmtDate = (iso: string) =>
    settings ? formatDisplayDate(iso, settings) : iso;

  if (format === 'thermal') {
    const estimatedHeight = Math.max(125, 88 + invoice.items.length * 13);
    const doc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: [80, estimatedHeight],
    });

    let y = 8;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    const brandLines = doc.splitTextToSize(brandTitle, 72);
    doc.text(brandLines, 40, y, { align: 'center' });
    y += brandLines.length * 4.2;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(71, 85, 105);
    const subShop = [brandAddress, brandPhone].filter(Boolean).join(' · ');
    const subLines = doc.splitTextToSize(subShop || 'Door Locks · Brass Handles · Kitchen Accessories', 72);
    doc.text(subLines, 40, y, { align: 'center' });
    y += Math.max(1, subLines.length) * 3.5 + 0.8;

    doc.setDrawColor(148, 163, 184);
    doc.setLineDashPattern([1, 1], 0);
    doc.line(4, y, 76, y);
    y += 4;

    doc.setFont('courier', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text(`${invoice.type} RECEIPT: ${invoice.invoiceNo}`, 4, y);
    y += 4;
    doc.setFont('courier', 'normal');
    doc.setFontSize(7.5);
    doc.text(`Date: ${fmtDate(invoice.date)}   Pay: ${invoice.paymentMethod}`, 4, y);
    y += 3.8;
    doc.text(`Party: ${invoice.partyName.slice(0, 34)}`, 4, y);
    y += 3.8;
    if (optFields.showPartyPhone && party?.phone) {
      doc.text(`Phone: ${party.phone}`, 4, y);
      y += 3.8;
    }
    if (optFields.showStaffName) {
      doc.text(`Staff: ${invoice.createdByName.slice(0, 30)}`, 4, y);
      y += 3.5;
    }

    if (invoice.status === 'voided') {
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(185, 28, 28);
      doc.text('*** VOIDED INVOICE (REVERSED) ***', 40, y + 1.5, { align: 'center' });
      doc.setTextColor(15, 23, 42);
      y += 5;
    }

    doc.line(4, y, 76, y);
    y += 3.5;

    doc.setFont('courier', 'bold');
    doc.setFontSize(7);
    doc.text('ITEM', 4, y);
    doc.text('QTY', 45, y, { align: 'right' });
    doc.text('TOTAL', 76, y, { align: 'right' });
    y += 2;
    doc.line(4, y, 76, y);
    y += 3.5;

    doc.setFont('courier', 'normal');
    for (const item of invoice.items) {
      const nameLines = doc.splitTextToSize(`${item.name}`, 44);
      doc.text(nameLines, 4, y);
      doc.text(`${item.qty} ${item.unit}`, 45, y, { align: 'right' });
      doc.text(fmtMoney(item.lineTotal), 76, y, { align: 'right' });
      y += Math.max(1, nameLines.length) * 3.3;
      doc.setFontSize(6.5);
      doc.setTextColor(100, 116, 139);
      doc.text(
        optFields.showItemSku
          ? `${item.sku} @ ${fmtMoney(item.unitPrice)}`
          : `@ ${fmtMoney(item.unitPrice)}`,
        4,
        y
      );
      doc.setFontSize(7);
      doc.setTextColor(15, 23, 42);
      y += 3.6;
    }

    doc.line(4, y, 76, y);
    y += 4;

    const addTotalRow = (label: string, val: string, bold = false) => {
      doc.setFont('courier', bold ? 'bold' : 'normal');
      doc.setFontSize(bold ? 8.5 : 7.5);
      doc.text(label, 4, y);
      doc.text(val, 76, y, { align: 'right' });
      y += 4.2;
    };

    addTotalRow('Subtotal:', fmtMoney(invoice.subtotal));
    if (optFields.showDiscountLine && invoice.discount > 0) {
      addTotalRow('Discount:', `-${fmtMoney(invoice.discount)}`);
    }
    addTotalRow('NET TOTAL:', fmtMoney(invoice.netTotal), true);
    addTotalRow('Amount Paid:', fmtMoney(invoice.amountPaid));
    if (optFields.showKhataBalance) {
      addTotalRow(
        'Balance to Khata:',
        fmtMoney(Math.max(0, invoice.netTotal - invoice.amountPaid))
      );
    }

    if (optFields.showNotes && invoice.notes) {
      y += 1;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.8);
      const noteLines = doc.splitTextToSize(`Note: ${invoice.notes}`, 72);
      doc.text(noteLines, 4, y);
      y += noteLines.length * 3.2;
    }

    y += 3;
    doc.line(4, y, 76, y);
    y += 4;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    const footerLines = doc.splitTextToSize(footerMessage, 72);
    doc.text(footerLines, 40, y, { align: 'center' });
    return doc;
  }

  // A4 Invoice PDF
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const typeLabel =
    invoice.type === 'SALE'
      ? 'SALES INVOICE'
      : invoice.type === 'PURCHASE'
      ? 'PURCHASE BILL'
      : 'SALES RETURN NOTE';

  const pageWidth = doc.internal.pageSize.getWidth();
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 6, 'F');
  doc.setFillColor(217, 119, 6);
  doc.rect(0, 6, pageWidth, 1.4, 'F');

  let titleStartX = 14;
  if (invCfg.logoUrl && invCfg.logoUrl.startsWith('data:image/')) {
    try {
      const imgType = invCfg.logoUrl.includes('png') ? 'PNG' : 'JPEG';
      doc.addImage(invCfg.logoUrl, imgType, 14, 10, 12, 12);
      titleStartX = 29;
    } catch {
      titleStartX = 14;
    }
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.setTextColor(15, 23, 42);
  doc.text(brandTitle, titleStartX, 16);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(100, 116, 139);
  const subShopLine = [brandAddress, brandPhone].filter(Boolean).join(' · ') || BRAND_TAGLINE;
  doc.text(subShopLine.slice(0, 75), titleStartX, 21);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text(invoice.invoiceNo, pageWidth - 14, 16, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`Date: ${fmtDate(invoice.date)} · ${invoice.paymentMethod}`, pageWidth - 14, 21, {
    align: 'right',
  });

  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.3);
  doc.line(14, 25, pageWidth - 14, 25);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(15, 23, 42);
  doc.text(typeLabel, 14, 31.5);

  const partyLine = `Party: ${invoice.partyName}${
    optFields.showPartyPhone && party?.phone ? ` · Phone: ${party.phone}` : ''
  }${optFields.showPartyCity && party?.city ? ` · ${party.city}` : ''}`;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(71, 85, 105);
  const splitSub = doc.splitTextToSize(partyLine, pageWidth - 28);
  doc.text(splitSub, 14, 36.5);

  const startY = 37 + splitSub.length * 4;

  let cursorY = startY;
  if (invoice.status === 'voided') {
    doc.setFillColor(254, 226, 226);
    doc.rect(14, cursorY, 182, 7, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(185, 28, 28);
    doc.text('VOIDED — Stock and Khata ledger entries for this invoice were reversed.', 17, cursorY + 4.8);
    cursorY += 10;
  }

  if (optFields.showStaffName) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text(`Prepared By: ${invoice.createdByName}`, 14, cursorY);
    cursorY += 4;
  }

  autoTable(doc, {
    startY: cursorY,
    head: [optFields.showItemSku ? ['#', 'SKU', 'Item & Specs', 'Qty', 'Rate', 'Line Total'] : ['#', 'Item & Specs', 'Qty', 'Rate', 'Line Total']],
    body: invoice.items.map((it, i) => {
      const prod = productsMap?.get(it.productId);
      const attrs = prod ? extractProductAttributes(prod) : null;
      const spec =
        attrs && (attrs.size !== 'Standard' || attrs.color !== '—')
          ? ` (${[attrs.size, attrs.color].filter((v) => v && v !== '—').join(' · ')})`
          : '';
      return optFields.showItemSku
        ? [
            String(i + 1),
            it.sku,
            `${it.name}${spec}`,
            `${it.qty} ${it.unit}`,
            fmtMoney(it.unitPrice),
            fmtMoney(it.lineTotal),
          ]
        : [
            String(i + 1),
            `${it.name}${spec}`,
            `${it.qty} ${it.unit}`,
            fmtMoney(it.unitPrice),
            fmtMoney(it.lineTotal),
          ];
    }),
    styles: { fontSize: 8.5, cellPadding: 2.6, textColor: [15, 23, 42] },
    headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: optFields.showItemSku
      ? {
          0: { cellWidth: 10, halign: 'center' },
          1: { cellWidth: 26, font: 'courier' },
          3: { cellWidth: 24, halign: 'right' },
          4: { cellWidth: 28, halign: 'right' },
          5: { cellWidth: 30, halign: 'right', fontStyle: 'bold' },
        }
      : {
          0: { cellWidth: 10, halign: 'center' },
          2: { cellWidth: 24, halign: 'right' },
          3: { cellWidth: 28, halign: 'right' },
          4: { cellWidth: 30, halign: 'right', fontStyle: 'bold' },
        },
    margin: { left: 14, right: 14 },
  });

  let afterTableY = getLastY(doc, cursorY + 30) + 6;
  if (afterTableY > 245) {
    doc.addPage();
    afterTableY = 20;
  }

  const boxX = pageWidth - 88;
  const balanceDue = Math.max(0, invoice.netTotal - invoice.amountPaid);

  const summaryRows: Array<[string, string, boolean]> = [
    ['Subtotal', fmtMoney(invoice.subtotal), false],
    ...(optFields.showDiscountLine && invoice.discount > 0
      ? ([['Discount', `-${fmtMoney(invoice.discount)}`, false]] as Array<[string, string, boolean]>)
      : []),
    ['Net Total', fmtMoney(invoice.netTotal), true],
    [`Paid (${invoice.paymentMethod})`, fmtMoney(invoice.amountPaid), false],
    ...(optFields.showKhataBalance
      ? ([['Balance Added to Khata', fmtMoney(balanceDue), true]] as Array<[string, string, boolean]>)
      : []),
  ];

  let sy = afterTableY;
  for (const [label, val, isBold] of summaryRows) {
    doc.setFont('helvetica', isBold ? 'bold' : 'normal');
    doc.setFontSize(isBold ? 9.5 : 8.5);
    doc.setTextColor(15, 23, 42);
    doc.text(label, boxX, sy);
    doc.text(val, pageWidth - 14, sy, { align: 'right' });
    sy += 5.5;
  }

  if (optFields.showNotes && invoice.notes) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    const wrapped = doc.splitTextToSize(`Remarks: ${invoice.notes}`, 100);
    doc.text(wrapped, 14, afterTableY + 2);
  }

  if (optFields.showSignatureFooter) {
    const signY = Math.max(sy + 14, 258);
    if (signY < 275) {
      doc.setDrawColor(148, 163, 184);
      doc.line(14, signY, 64, signY);
      doc.line(pageWidth - 64, signY, pageWidth - 14, signY);
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      doc.text('Receiver Signature', 14, signY + 4);
      doc.text(`Authorized Signatory · ${invCfg.businessName}`, pageWidth - 14, signY + 4, {
        align: 'right',
      });
    }
  }

  const totalPages = doc.getNumberOfPages();
  const pageHeight = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.25);
    doc.line(14, pageHeight - 13, pageWidth - 14, pageHeight - 13);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(footerMessage, 14, pageHeight - 8.5);
    doc.text(`Page ${i} of ${totalPages}`, pageWidth - 14, pageHeight - 8.5, { align: 'right' });
  }
  return doc;
}

export function createInventoryReportPdf(
  report: InventoryStockReport,
  isOwner: boolean,
  filterSubtitle: string
): jsPDF {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const startY = drawA4BrandHeader(
    doc,
    'INVENTORY STOCK REPORT',
    filterSubtitle || 'Complete Hardware & Kitchen Accessories Stock Valuation',
    `Date: ${todayISO()}`,
    `SKUs: ${report.totalSkus} · Total Qty: ${report.totalUnits}`
  );

  const head = isOwner
    ? [['Code', 'Item Name', 'Size', 'Color / Finish', 'Category', 'Qty', 'Avg Cost', 'Sale Price', 'Stock Value (Cost)']]
    : [['Code', 'Item Name', 'Size', 'Color / Finish', 'Category', 'Qty', 'Sale Price', 'Retail Value']];

  const body = report.rows.map((r) => {
    const costMissing = Boolean(r.isCostMissing) || r.unitCost === null;
    return isOwner
      ? [
          r.sku,
          r.name,
          r.size,
          r.color,
          r.category,
          `${r.stockQty} ${r.unit}${r.isLowStock ? ' (LOW)' : ''}`,
          costMissing ? 'Missing Cost' : formatPKR(r.unitCost ?? 0),
          formatPKR(r.salePrice),
          costMissing || r.costValue === null ? 'Missing Cost' : formatPKR(r.costValue),
        ]
      : [
          r.sku,
          r.name,
          r.size,
          r.color,
          r.category,
          `${r.stockQty} ${r.unit}${r.isLowStock ? ' (LOW)' : ''}`,
          formatPKR(r.salePrice),
          formatPKR(r.retailValue),
        ];
  });

  const missingNote =
    isOwner && (report.missingCostCount ?? 0) > 0
      ? ` · ${report.missingCostCount} missing cost`
      : '';

  const foot = isOwner
    ? [
        [
          'TOTAL',
          `${report.totalSkus} SKUs (${report.lowStockCount} Low Stock${missingNote})`,
          '',
          '',
          '',
          String(report.totalUnits),
          '',
          `Retail: ${formatPKR(report.totalRetailValue)}`,
          formatPKR(report.totalCostValue ?? 0),
        ],
      ]
    : [
        [
          'TOTAL',
          `${report.totalSkus} SKUs (${report.lowStockCount} Low Stock)`,
          '',
          '',
          '',
          String(report.totalUnits),
          '',
          formatPKR(report.totalRetailValue),
        ],
      ];

  autoTable(doc, {
    startY,
    head,
    body,
    foot,
    showFoot: 'lastPage',
    styles: { fontSize: 8, cellPadding: 2.3, textColor: [15, 23, 42] },
    headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontStyle: 'bold' },
    footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    columnStyles: isOwner
      ? {
          0: { font: 'courier', cellWidth: 24 },
          5: { halign: 'right' },
          6: { halign: 'right' },
          7: { halign: 'right' },
          8: { halign: 'right', fontStyle: 'bold' },
        }
      : {
          0: { font: 'courier', cellWidth: 24 },
          5: { halign: 'right' },
          6: { halign: 'right' },
          7: { halign: 'right', fontStyle: 'bold' },
        },
    margin: { left: 14, right: 14 },
  });

  finalizeA4Footers(doc);
  return doc;
}

export function createPartyLedgerPdf(
  report: PartyLedgerReport,
  filterSubtitle: string
): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const kindLabel = report.partyKind === 'vendor' ? 'VENDOR' : 'CUSTOMER';

  if (report.mode === 'SINGLE' && report.selectedParty) {
    const p = report.selectedParty;
    const startY = drawA4BrandHeader(
      doc,
      `${kindLabel} LEDGER STATEMENT — ${p.name}`,
      `${filterSubtitle}${p.phone ? ` · Phone: ${p.phone}` : ''}${p.city ? ` · ${p.city}` : ''}`,
      `Opening: ${formatPKR(report.openingBalanceBeforePeriod)}`,
      `Closing: ${formatPKR(report.totals.closingBalance)}`
    );

    autoTable(doc, {
      startY,
      head: [['Date', 'Ref / Invoice', 'Particulars', 'Debit (Dr)', 'Credit (Cr)', 'Balance']],
      body: [
        [
          '—',
          'OPEN',
          'Opening Balance Carried Forward',
          '—',
          '—',
          formatPKR(report.openingBalanceBeforePeriod),
        ],
        ...report.statementLines.map((row) => [
          row.date,
          row.invoiceNo || row.entryType.replace('_', ' '),
          `${row.notes} (${row.paymentMethod})`,
          row.debit > 0 ? formatPKR(row.debit) : '—',
          row.credit > 0 ? formatPKR(row.credit) : '—',
          formatPKR(row.runningBalance),
        ]),
      ],
      foot: [
        [
          'TOTAL',
          `${report.statementLines.length} entries`,
          report.partyKind === 'vendor'
            ? `Purchases: ${formatPKR(report.totals.totalInvoiced)} · Paid: ${formatPKR(report.totals.totalPayments)}`
            : `Sales: ${formatPKR(report.totals.totalInvoiced)} · Recv: ${formatPKR(report.totals.totalPayments)}`,
          formatPKR(report.totals.totalDebit),
          formatPKR(report.totals.totalCredit),
          formatPKR(report.totals.closingBalance),
        ],
      ],
      showFoot: 'lastPage',
      styles: { fontSize: 8, cellPadding: 2.3, textColor: [15, 23, 42] },
      headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontStyle: 'bold' },
      footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
      columnStyles: {
        0: { cellWidth: 22, font: 'courier' },
        1: { cellWidth: 26, font: 'courier' },
        3: { cellWidth: 24, halign: 'right' },
        4: { cellWidth: 24, halign: 'right' },
        5: { cellWidth: 26, halign: 'right', fontStyle: 'bold' },
      },
      margin: { left: 14, right: 14 },
    });
  } else {
    const startY = drawA4BrandHeader(
      doc,
      `CONSOLIDATED ${kindLabel} LEDGER SUMMARY`,
      filterSubtitle,
      `Accounts: ${report.summaryRows.length}`,
      `Outstanding: ${formatPKR(report.totals.outstandingBalance)}`
    );

    const invCol = report.partyKind === 'vendor' ? 'Purchases' : 'Sales';
    const payCol = report.partyKind === 'vendor' ? 'Payments Made' : 'Receipts';

    autoTable(doc, {
      startY,
      head: [['Party Name', 'City / Phone', 'Opening', invCol, payCol, 'Closing Balance', 'Status']],
      body: report.summaryRows.map((r) => [
        r.name,
        [r.city, r.phone].filter(Boolean).join(' · ') || '—',
        formatPKR(r.openingBeforePeriod),
        formatPKR(r.periodInvoiced),
        formatPKR(r.periodPayments),
        formatPKR(Math.abs(r.closingBalance)),
        r.statusLabel,
      ]),
      foot: [
        [
          'TOTAL',
          `${report.summaryRows.length} accounts`,
          formatPKR(report.totals.openingBalance),
          formatPKR(report.totals.totalInvoiced),
          formatPKR(report.totals.totalPayments),
          formatPKR(report.totals.outstandingBalance),
          report.partyKind === 'vendor' ? 'Net Payable' : 'Net Receivable',
        ],
      ],
      showFoot: 'lastPage',
      styles: { fontSize: 8, cellPadding: 2.3, textColor: [15, 23, 42] },
      headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontStyle: 'bold' },
      footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
      columnStyles: {
        2: { halign: 'right' },
        3: { halign: 'right' },
        4: { halign: 'right' },
        5: { halign: 'right', fontStyle: 'bold' },
      },
      margin: { left: 14, right: 14 },
    });
  }

  finalizeA4Footers(doc);
  return doc;
}

export function createPurchaseReportPdf(
  report: PurchaseReport,
  filterSubtitle: string
): jsPDF {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const startY = drawA4BrandHeader(
    doc,
    'PURCHASE BILLS REPORT',
    filterSubtitle,
    `Bills: ${report.billCount} · Units: ${report.totalUnits}`,
    `Net Purchases: ${formatPKR(report.netTotal)}`
  );

  autoTable(doc, {
    startY,
    head: [['Bill No', 'Date', 'Vendor', 'Items Purchased', 'Qty', 'Method', 'Net Total', 'Paid', 'Payable']],
    body: report.rows.map((r) => [
      `${r.invoiceNo}${r.status === 'voided' ? ' (VOID)' : ''}`,
      r.date,
      r.vendorName,
      r.itemSummary,
      String(r.totalQty),
      r.paymentMethod,
      formatPKR(r.netTotal),
      formatPKR(r.amountPaid),
      formatPKR(r.balancePayable),
    ]),
    foot: [
      [
        'TOTAL',
        `${report.billCount} bills`,
        '',
        '',
        String(report.totalUnits),
        '',
        formatPKR(report.netTotal),
        formatPKR(report.amountPaid),
        formatPKR(report.balancePayable),
      ],
    ],
    showFoot: 'lastPage',
    styles: { fontSize: 8, cellPadding: 2.3, textColor: [15, 23, 42] },
    headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontStyle: 'bold' },
    footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    columnStyles: {
      0: { font: 'courier', cellWidth: 28 },
      1: { font: 'courier', cellWidth: 22 },
      4: { halign: 'right' },
      6: { halign: 'right', fontStyle: 'bold' },
      7: { halign: 'right' },
      8: { halign: 'right' },
    },
    margin: { left: 14, right: 14 },
  });

  finalizeA4Footers(doc);
  return doc;
}

export function createManufacturingReportPdf(
  report: ManufacturingReport,
  isOwner: boolean,
  filterSubtitle: string
): jsPDF {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const startY = drawA4BrandHeader(
    doc,
    'MANUFACTURING & PRODUCTION REPORT',
    filterSubtitle,
    `SKUs: ${report.totals.skuCount} · In-House: ${report.totals.inHouseSkuCount}`,
    `Batches: ${report.totals.totalBatchProduced} units · Sold: ${report.totals.totalSoldQty}`
  );

  const head = isOwner
    ? [['SKU', 'Item & Specs', 'Source', 'Batches', 'Purchased', 'Sold', 'Stock', 'To Produce', 'Stock Value']]
    : [['SKU', 'Item & Specs', 'Source', 'Batches', 'Purchased', 'Sold', 'Stock', 'To Produce']];

  const body = report.skuRows.map((r) => {
    const spec = [r.size, r.color].filter((v) => v && v !== '—').join(' · ');
    const base = [
      r.sku,
      `${r.name}${spec ? ` (${spec})` : ''}`,
      r.sourceLabel,
      `${r.batchProducedQty} ${r.unit}`,
      `${r.purchasedQty} ${r.unit}`,
      `${r.soldQty} ${r.unit}`,
      `${r.currentStock} ${r.unit}`,
      r.suggestedToProduce > 0 ? `${r.suggestedToProduce} ${r.unit}` : 'OK',
    ];
    const valText =
      r.isCostMissing || r.stockValue === null ? 'Missing Cost' : formatPKR(r.stockValue);
    return isOwner ? [...base, valText] : base;
  });

  autoTable(doc, {
    startY,
    head,
    body,
    styles: { fontSize: 8, cellPadding: 2.2, textColor: [15, 23, 42] },
    headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: {
      0: { font: 'courier', cellWidth: 22 },
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right' },
      6: { halign: 'right' },
      7: { halign: 'right' },
      ...(isOwner ? { 8: { halign: 'right', fontStyle: 'bold' } } : {}),
    },
    margin: { left: 14, right: 14 },
  });

  let y = getLastY(doc, startY + 20) + 6;
  if (report.batches.length > 0) {
    autoTable(doc, {
      startY: y,
      head: [['Date', 'SKU', 'Product', 'Qty Produced', 'Shift / Operator', 'Raw Material / Notes']],
      body: report.batches.map((b) => [
        b.date,
        b.sku,
        b.productName,
        `${b.qtyProduced} ${b.unit}`,
        b.operatorOrShift || '—',
        b.rawMaterialNotes || '—',
      ]),
      styles: { fontSize: 8, cellPadding: 2.2 },
      headStyles: { fillColor: [51, 65, 85], textColor: [255, 255, 255] },
      margin: { left: 14, right: 14 },
    });
    y = getLastY(doc, y + 20) + 6;
  }

  if (isOwner && report.workshopExpenses.length > 0) {
    autoTable(doc, {
      startY: y,
      head: [['Date', 'Overhead Category', 'Paid Via', 'Workshop Notes', 'Amount']],
      body: report.workshopExpenses.map((e) => [
        e.date,
        e.category,
        e.paymentMethod,
        e.notes || '—',
        formatPKR(e.amount),
      ]),
      foot: [
        [
          'TOTAL WORKSHOP OVERHEAD',
          '',
          '',
          `Overhead / Sold Unit: ${formatPKR(report.totals.overheadPerSoldUnit ?? 0)}`,
          formatPKR(report.totals.totalWorkshopExpense ?? 0),
        ],
      ],
      showFoot: 'lastPage',
      styles: { fontSize: 8, cellPadding: 2.2 },
      headStyles: { fillColor: [180, 83, 9], textColor: [255, 255, 255] },
      footStyles: { fillColor: [254, 243, 199], textColor: [15, 23, 42], fontStyle: 'bold' },
      columnStyles: { 4: { halign: 'right', fontStyle: 'bold' } },
      margin: { left: 14, right: 14 },
    });
  }

  finalizeA4Footers(doc);
  return doc;
}

export function createProfitLossPdf(
  pnl: {
    grossSales: number;
    discounts: number;
    salesReturns: number;
    netRevenue: number;
    cogs: number;
    grossProfit: number;
    grossMarginPct: number;
    totalExpenses: number;
    netProfit: number;
    netMarginPct: number;
    byCategory: Array<{ category: ExpenseCategory; amount: number }>;
  },
  fromDate: string,
  toDate: string
): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const startY = drawA4BrandHeader(
    doc,
    'PROFIT & LOSS STATEMENT',
    `Period: ${fromDate} to ${toDate} · Calculated using historical cost-at-sale COGS`,
    `Net Margin: ${pnl.netMarginPct.toFixed(1)}%`,
    `Net Profit: ${formatPKR(pnl.netProfit)}`
  );

  autoTable(doc, {
    startY,
    head: [['Line Item', 'Amount (PKR)']],
    body: [
      ['Gross Sales Revenue', formatPKR(pnl.grossSales)],
      ['Less: Discounts & Sales Returns', `-${formatPKR(pnl.discounts + pnl.salesReturns)}`],
      ['Net Sales Revenue', formatPKR(pnl.netRevenue)],
      ['Less: Cost of Goods Sold (COGS)', `-${formatPKR(pnl.cogs)}`],
      [
        `Gross Profit (${pnl.grossMarginPct.toFixed(1)}%)`,
        formatPKR(pnl.grossProfit),
      ],
      ...pnl.byCategory.map((c) => [`Operating Expense · ${c.category}`, `-${formatPKR(c.amount)}`]),
      ['Total Operating Expenses', `-${formatPKR(pnl.totalExpenses)}`],
    ],
    foot: [['NET OPERATING PROFIT / (LOSS)', formatPKR(pnl.netProfit)]],
    showFoot: 'lastPage',
    styles: { fontSize: 9, cellPadding: 3, textColor: [15, 23, 42] },
    headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255] },
    footStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: { 1: { halign: 'right', fontStyle: 'bold' } },
    margin: { left: 14, right: 14 },
  });

  finalizeA4Footers(doc);
  return doc;
}

export function createCashBookPdf(
  report: CashBookReport,
  filterSubtitle: string
): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const startY = drawA4BrandHeader(
    doc,
    'CASH & BANK BOOK',
    filterSubtitle,
    `Opening: ${formatPKR(report.openingTotal)}`,
    `Closing: ${formatPKR(report.closingTotal)}`
  );

  autoTable(doc, {
    startY,
    head: [['Date', 'Ref', 'Particulars', 'Method', 'Inflow (+)', 'Outflow (-)', 'Balance']],
    body: [
      [
        '—',
        'OPEN',
        `Opening Cash (${formatPKR(report.openingCash)}) + Bank (${formatPKR(report.openingBank)})`,
        'All',
        '—',
        '—',
        formatPKR(report.openingTotal),
      ],
      ...report.rows.map((r) => [
        r.date,
        r.refNo,
        `${r.partyName} — ${r.particulars}`,
        r.paymentMethod,
        r.inflow > 0 ? formatPKR(r.inflow) : '—',
        r.outflow > 0 ? formatPKR(r.outflow) : '—',
        formatPKR(r.runningBalance),
      ]),
    ],
    foot: [
      [
        'CLOSING',
        `${report.rows.length} txns`,
        `Cash: ${formatPKR(report.closingCash)} · Bank/JazzCash: ${formatPKR(report.closingBank)}`,
        '',
        formatPKR(report.totalInflow),
        formatPKR(report.totalOutflow),
        formatPKR(report.closingTotal),
      ],
    ],
    showFoot: 'lastPage',
    styles: { fontSize: 7.8, cellPadding: 2.2, textColor: [15, 23, 42] },
    headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255] },
    footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    columnStyles: {
      0: { cellWidth: 21, font: 'courier' },
      1: { cellWidth: 18, font: 'courier' },
      3: { cellWidth: 22 },
      4: { cellWidth: 22, halign: 'right' },
      5: { cellWidth: 22, halign: 'right' },
      6: { cellWidth: 24, halign: 'right', fontStyle: 'bold' },
    },
    margin: { left: 14, right: 14 },
  });

  finalizeA4Footers(doc);
  return doc;
}

export function createBalanceSheetPdf(report: BalanceSheetReport): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const startY = drawA4BrandHeader(
    doc,
    'BALANCE SHEET',
    `Statement of Financial Position As of ${report.asOfDate}`,
    `Total Assets: ${formatPKR(report.assets.totalAssets)}`,
    `Net Equity: ${formatPKR(report.equity.totalEquity)}`
  );

  autoTable(doc, {
    startY,
    head: [['Assets', 'Amount (PKR)']],
    body: [
      ['Cash in Hand', formatPKR(report.assets.cashInHand)],
      ['Bank / JazzCash Balance', formatPKR(report.assets.bankJazzCash)],
      ['Accounts Receivable (Customer Khata)', formatPKR(report.assets.accountsReceivable)],
      ...(report.assets.vendorAdvances > 0
        ? [['Vendor Advances (Prepaid)', formatPKR(report.assets.vendorAdvances)]]
        : []),
      [
        (report.missingCostCount ?? 0) > 0
          ? `Closing Inventory Stock (Excl. ${report.missingCostCount} SKU missing cost)`
          : 'Closing Inventory Stock (Weighted Avg Cost)',
        formatPKR(report.assets.inventoryValuation),
      ],
    ],
    foot: [['TOTAL ASSETS', formatPKR(report.assets.totalAssets)]],
    showFoot: 'lastPage',
    styles: { fontSize: 9, cellPadding: 3 },
    headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255] },
    footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    columnStyles: { 1: { halign: 'right', fontStyle: 'bold' } },
    margin: { left: 14, right: 14 },
  });

  const nextY = getLastY(doc, startY + 50) + 8;

  autoTable(doc, {
    startY: nextY,
    head: [['Liabilities & Owner Equity', 'Amount (PKR)']],
    body: [
      ['Accounts Payable (Vendor Khata)', formatPKR(report.liabilities.accountsPayable)],
      ...(report.liabilities.customerCredits > 0
        ? [['Customer Return / Advance Credits', formatPKR(report.liabilities.customerCredits)]]
        : []),
      ...(report.liabilities.cashOverdraft > 0
        ? [['Cash / Bank Overdraft', formatPKR(report.liabilities.cashOverdraft)]]
        : []),
      ['Total Liabilities', formatPKR(report.liabilities.totalLiabilities)],
      ['Opening Capital & Stock Reserves', formatPKR(report.equity.openingCapitalAndReserves)],
      ['Cumulative Net Profit / (Loss) to Date', formatPKR(report.equity.netProfitToDate)],
      ['Total Owner Equity', formatPKR(report.equity.totalEquity)],
    ],
    foot: [['TOTAL LIABILITIES & OWNER EQUITY', formatPKR(report.totalLiabilitiesAndEquity)]],
    showFoot: 'lastPage',
    styles: { fontSize: 9, cellPadding: 3 },
    headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255] },
    footStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: { 1: { halign: 'right', fontStyle: 'bold' } },
    margin: { left: 14, right: 14 },
  });

  finalizeA4Footers(doc);
  return doc;
}

export function downloadPdfDocument(doc: jsPDF, filename: string): void {
  doc.save(filename);
}

export async function sharePdfDocument(
  doc: jsPDF,
  filename: string,
  title: string,
  text: string
): Promise<{ status: 'shared' | 'cancelled' | 'downloaded'; message: string }> {
  const blob = doc.output('blob');
  const file = new File([blob], filename, { type: 'application/pdf' });

  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  if (nav?.share && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ title, text, files: [file] });
      return { status: 'shared', message: 'PDF shared.' };
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return { status: 'cancelled', message: 'Share cancelled.' };
      }
    }
  }

  // Fallback for desktop browsers / iframes that block file Web Share
  doc.save(filename);
  if (nav?.clipboard?.writeText) {
    try {
      await nav.clipboard.writeText(`${title}\n${text}`);
    } catch {
      // ignore clipboard denial
    }
  }
  return {
    status: 'downloaded',
    message: `PDF downloaded (${filename}). Direct file share is unavailable in this browser—attach the saved PDF in WhatsApp or Email.`,
  };
}

export function formatInvoiceShareSummary(
  invoice: Invoice,
  party?: Party,
  settings?: AppSettings
): { title: string; text: string } {
  const invCfg = settings?.invoice || DEFAULT_APP_SETTINGS.invoice;
  const optFields = invCfg.optionalFields || DEFAULT_APP_SETTINGS.invoice.optionalFields;
  const brandTitle = invCfg.businessName || BRAND_NAME;
  const fmtMoney = (amt: number) =>
    settings ? formatDisplayCurrency(amt, settings) : formatPKR(amt);
  const fmtDate = (iso: string) =>
    settings ? formatDisplayDate(iso, settings) : iso;

  const typeLabel =
    invoice.type === 'SALE'
      ? 'Sales Invoice'
      : invoice.type === 'PURCHASE'
      ? 'Purchase Bill'
      : 'Sales Return';

  const balanceDue = Math.max(0, invoice.netTotal - invoice.amountPaid);
  const lines: string[] = [
    `*${brandTitle}*`,
    `${typeLabel}: *${invoice.invoiceNo}*`,
    `Date: ${fmtDate(invoice.date)}`,
    `Party: ${invoice.partyName}${
      optFields.showPartyPhone && party?.phone ? ` (${party.phone})` : ''
    }${optFields.showPartyCity && party?.city ? ` · ${party.city}` : ''}`,
  ];

  if (invoice.status === 'voided') {
    lines.push('Status: VOIDED (Reversed)');
  }

  lines.push('');
  lines.push('Items:');
  for (const item of invoice.items) {
    lines.push(
      `• ${item.name} — ${item.qty} ${item.unit} × ${fmtMoney(item.unitPrice)} = ${fmtMoney(item.lineTotal)}`
    );
  }

  lines.push('');
  lines.push(`Subtotal: ${fmtMoney(invoice.subtotal)}`);
  if (optFields.showDiscountLine && invoice.discount > 0) {
    lines.push(`Discount: -${fmtMoney(invoice.discount)}`);
  }
  lines.push(`*Net Total: ${fmtMoney(invoice.netTotal)}*`);
  lines.push(`Paid (${invoice.paymentMethod}): ${fmtMoney(invoice.amountPaid)}`);
  if (optFields.showKhataBalance) {
    lines.push(`Balance to Khata: ${fmtMoney(balanceDue)}`);
  }
  if (optFields.showNotes && invoice.notes) {
    lines.push(`Note: ${invoice.notes}`);
  }
  if (invCfg.footerMessage) {
    lines.push('');
    lines.push(invCfg.footerMessage);
  }

  return {
    title: `${brandTitle} — ${invoice.invoiceNo}`,
    text: lines.join('\n'),
  };
}

async function renderInvoiceSummaryImageBlob(
  invoice: Invoice,
  party?: Party,
  settings?: AppSettings
): Promise<Blob | null> {
  if (typeof document === 'undefined') return null;

  const invCfg = settings?.invoice || DEFAULT_APP_SETTINGS.invoice;
  const optFields = invCfg.optionalFields || DEFAULT_APP_SETTINGS.invoice.optionalFields;
  const brandTitle = (invCfg.businessName || BRAND_NAME).toUpperCase();
  const fmtMoney = (amt: number) =>
    settings ? formatDisplayCurrency(amt, settings) : formatPKR(amt);
  const fmtDate = (iso: string) =>
    settings ? formatDisplayDate(iso, settings) : iso;

  const maxItems = Math.min(invoice.items.length, 14);
  const extraItemsCount = Math.max(0, invoice.items.length - maxItems);
  const showDiscount = optFields.showDiscountLine && invoice.discount > 0;
  const totalLines =
    3 + (showDiscount ? 1 : 0) + (optFields.showKhataBalance ? 1 : 0);
  const voidBannerOffset = invoice.status === 'voided' ? 38 : 0;
  const width = 760;
  const height =
    260 +
    voidBannerOffset +
    maxItems * 38 +
    (extraItemsCount > 0 ? 26 : 0) +
    totalLines * 28 +
    36;

  const canvas = document.createElement('canvas');
  const scale = 2;
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.scale(scale, scale);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  // Header band
  ctx.fillStyle = '#0F172A';
  ctx.fillRect(0, 0, width, 86);
  ctx.fillStyle = '#D97706';
  ctx.fillRect(0, 86, width, 5);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 22px system-ui, -apple-system, sans-serif';
  ctx.fillText(brandTitle.slice(0, 42), 28, 38);

  ctx.fillStyle = '#CBD5E1';
  ctx.font = '14px system-ui, -apple-system, sans-serif';
  const subShop = [invCfg.shopAddress, invCfg.businessPhone].filter(Boolean).join(' · ');
  ctx.fillText((subShop || BRAND_TAGLINE).slice(0, 64), 28, 64);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 18px monospace';
  ctx.fillText(invoice.invoiceNo, width - 28, 38);
  ctx.fillStyle = '#FCD34D';
  ctx.font = '14px monospace';
  ctx.fillText(`${fmtDate(invoice.date)} · ${invoice.paymentMethod}`, width - 28, 64);
  ctx.textAlign = 'left';

  let y = 120;
  if (invoice.status === 'voided') {
    ctx.fillStyle = '#FEE2E2';
    ctx.fillRect(28, y - 18, width - 56, 28);
    ctx.fillStyle = '#B91C1C';
    ctx.font = 'bold 13px system-ui, -apple-system, sans-serif';
    ctx.fillText('VOIDED — Stock and ledger entries for this invoice were reversed.', 38, y);
    y += 34;
  }

  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 16px system-ui, -apple-system, sans-serif';
  ctx.fillText(`Party: ${invoice.partyName}`, 28, y);

  if (optFields.showPartyPhone && party?.phone) {
    ctx.fillStyle = '#475569';
    ctx.font = '14px monospace';
    ctx.textAlign = 'right';
    ctx.fillText(party.phone, width - 28, y);
    ctx.textAlign = 'left';
  }

  y += 18;
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(28, y);
  ctx.lineTo(width - 28, y);
  ctx.stroke();

  y += 28;
  ctx.fillStyle = '#64748B';
  ctx.font = 'bold 12px system-ui, -apple-system, sans-serif';
  ctx.fillText('ITEM', 28, y);
  ctx.textAlign = 'right';
  ctx.fillText('QTY × RATE', width - 170, y);
  ctx.fillText('TOTAL', width - 28, y);
  ctx.textAlign = 'left';

  y += 14;
  for (let i = 0; i < maxItems; i++) {
    const it = invoice.items[i];
    y += 26;
    ctx.fillStyle = '#0F172A';
    ctx.font = '600 14px system-ui, -apple-system, sans-serif';
    ctx.fillText(it.name.slice(0, 38), 28, y);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#475569';
    ctx.font = '13px monospace';
    ctx.fillText(`${it.qty} ${it.unit} × ${fmtMoney(it.unitPrice)}`, width - 170, y);
    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 14px monospace';
    ctx.fillText(fmtMoney(it.lineTotal), width - 28, y);
    ctx.textAlign = 'left';
    y += 12;
  }

  if (extraItemsCount > 0) {
    y += 22;
    ctx.fillStyle = '#64748B';
    ctx.font = 'italic 13px system-ui, -apple-system, sans-serif';
    ctx.fillText(`+ ${extraItemsCount} more item(s)`, 28, y);
  }

  y += 20;
  ctx.strokeStyle = '#CBD5E1';
  ctx.beginPath();
  ctx.moveTo(28, y);
  ctx.lineTo(width - 28, y);
  ctx.stroke();

  const drawTotal = (label: string, value: string, bold = false, color = '#0F172A') => {
    y += 28;
    ctx.fillStyle = color;
    ctx.font = `${bold ? 'bold 17px' : '14px'} system-ui, -apple-system, sans-serif`;
    ctx.fillText(label, 28, y);
    ctx.textAlign = 'right';
    ctx.font = `${bold ? 'bold 17px' : '14px'} monospace`;
    ctx.fillText(value, width - 28, y);
    ctx.textAlign = 'left';
  };

  drawTotal('Subtotal', fmtMoney(invoice.subtotal), false, '#475569');
  if (showDiscount) {
    drawTotal('Discount', `-${fmtMoney(invoice.discount)}`, false, '#475569');
  }
  drawTotal('Net Total', fmtMoney(invoice.netTotal), true, '#0F172A');
  drawTotal(`Amount Paid (${invoice.paymentMethod})`, fmtMoney(invoice.amountPaid), false, '#047857');
  if (optFields.showKhataBalance) {
    drawTotal(
      'Balance Added to Khata',
      fmtMoney(Math.max(0, invoice.netTotal - invoice.amountPaid)),
      true,
      '#B45309'
    );
  }

  return new Promise<Blob | null>((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/png');
  });
}

export async function shareInvoiceSummary(
  invoice: Invoice,
  party?: Party,
  settings?: AppSettings
): Promise<{ status: 'shared_image' | 'shared_text' | 'cancelled' | 'copied'; message: string }> {
  const { title, text } = formatInvoiceShareSummary(invoice, party, settings);
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;

  if (nav?.share) {
    try {
      const imageBlob = await renderInvoiceSummaryImageBlob(invoice, party, settings);
      if (imageBlob && typeof File !== 'undefined') {
        const filename = `${invoice.invoiceNo.replace(/[^a-zA-Z0-9_-]/g, '_')}-summary.png`;
        const imageFile = new File([imageBlob], filename, { type: 'image/png' });
        if (nav.canShare?.({ files: [imageFile] })) {
          await nav.share({ title, text, files: [imageFile] });
          return {
            status: 'shared_image',
            message: 'Invoice summary image and details shared.',
          };
        }
      }
      await nav.share({ title, text });
      return {
        status: 'shared_text',
        message: 'Invoice summary shared.',
      };
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return { status: 'cancelled', message: 'Share cancelled.' };
      }
    }
  }

  if (nav?.clipboard?.writeText) {
    try {
      await nav.clipboard.writeText(text);
      return {
        status: 'copied',
        message: 'Invoice summary copied to clipboard for WhatsApp or Email.',
      };
    } catch {
      // ignore clipboard permission errors
    }
  }

  return {
    status: 'copied',
    message: 'Web Share is unavailable in this browser—use Share PDF or Download PDF to send.',
  };
}
