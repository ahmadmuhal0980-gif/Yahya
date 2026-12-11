import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  DatabaseBackup,
  Download,
  FileSpreadsheet,
  FileText,
  History,
  Info,
  Layers,
  Lock,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { auth } from '../firebase';
import {
  isOwnerRole,
  type Expense,
  type Invoice,
  type LedgerEntry,
  type Party,
  type Product,
  type ProductCost,
  type StockAdjustment,
  type UserProfile,
  type UserRole,
} from '../types';
import {
  buildFailedRecordsCsv,
  buildQbSummaryReportText,
  buildQuickBooksDryRunPlan,
  normalizeMatrixToSourceTable,
  parseQuickBooksSourceFile,
  WINDOWS_QBSDK_BRIDGE_TEMPLATES,
  type ExistingProductQtyPolicy,
  type QbColumnField,
  type QuickBooksDatasetKind,
  type QuickBooksDateFormatPref,
  type QuickBooksDryRunPlan,
  type QuickBooksFileFormat,
  type StagedQuickBooksFile,
  type VendorBalanceSignConvention,
} from '../services/quickbooksImportEngine';
import {
  createAndDownloadPreImportBackup,
  executeQuickBooksImportPlan,
  getPreviouslyImportedFileHashes,
  listQuickBooksCheckpoints,
  type PreImportBackupReceipt,
  type QuickBooksCheckpointRecord,
  type QuickBooksCommitProgress,
} from '../services/quickbooksImportService';
import { triggerBlobDownload } from '../services/ownerExportService';

interface QuickBooksImportViewProps {
  uid: string;
  email: string;
  userName: string;
  role: UserRole;
  isOnline: boolean;
  parties: Party[];
  products: Product[];
  productCosts: Record<string, ProductCost>;
  invoices: Invoice[];
  ledgerEntries: LedgerEntry[];
  expenses: Expense[];
  stockAdjustments: StockAdjustment[];
  staffUsers: UserProfile[];
}

const COLUMN_FIELD_OPTIONS: Array<{ value: QbColumnField; label: string }> = [
  { value: 'ignore', label: '— Ignore Column —' },
  { value: 'vendor_name', label: 'Vendor Name' },
  { value: 'vendor_id', label: 'Vendor QB ID / ListID' },
  { value: 'vendor_code', label: 'Vendor Code / Acct #' },
  { value: 'phone', label: 'Phone / Mobile' },
  { value: 'city', label: 'City' },
  { value: 'address', label: 'Address' },
  { value: 'opening_balance', label: 'Opening Balance' },
  { value: 'current_balance', label: 'Current / Ending Balance' },
  { value: 'notes', label: 'Notes' },
  { value: 'sku', label: 'SKU / Part Number' },
  { value: 'item_name', label: 'Item Name' },
  { value: 'description', label: 'Item Description' },
  { value: 'category', label: 'Category' },
  { value: 'size', label: 'Size' },
  { value: 'color', label: 'Color / Finish' },
  { value: 'unit', label: 'Unit (UOM)' },
  { value: 'qty', label: 'Qty On Hand / Qty' },
  { value: 'purchase_rate', label: 'Purchase Rate / Avg Cost' },
  { value: 'sale_price', label: 'Sale Price' },
  { value: 'valuation', label: 'Asset Valuation' },
  { value: 'reorder_level', label: 'Reorder Point' },
  { value: 'primary_vendor', label: 'Preferred Vendor' },
  { value: 'tx_date', label: 'Transaction Date' },
  { value: 'tx_type', label: 'Transaction Type' },
  { value: 'tx_ref', label: 'Bill / Voucher Ref #' },
  { value: 'debit', label: 'Debit / Paid Amount' },
  { value: 'credit', label: 'Credit / Billed Amount' },
  { value: 'amount', label: 'Amount (Signed/Net)' },
  { value: 'payment_method', label: 'Payment Method' },
  { value: 'account', label: 'QuickBooks Account' },
  { value: 'memo', label: 'Memo / Narration' },
  { value: 'party_type', label: 'Party Type (Filter)' },
  { value: 'old_qty', label: 'Old Stock Qty' },
  { value: 'new_qty', label: 'New / Counted Stock Qty' },
  { value: 'adjustment_reason', label: 'Adjustment Reason' },
];

const KIND_OPTIONS: Array<{ value: QuickBooksDatasetKind; label: string }> = [
  { value: 'vendors', label: 'Vendors & Opening Balances' },
  { value: 'vendor_transactions', label: 'Vendor Ledger / Bills & Payments' },
  { value: 'inventory', label: 'Inventory Items & Valuation' },
  { value: 'stock_adjustments', label: 'Stock Count Adjustments' },
];

function formatMoney(n: number): string {
  const abs = Math.abs(n).toLocaleString('en-PK', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
  return n < 0 ? `-Rs. ${abs}` : `Rs. ${abs}`;
}

export const QuickBooksImportView: React.FC<QuickBooksImportViewProps> = ({
  uid,
  email,
  userName,
  role,
  isOnline,
  parties,
  products,
  productCosts,
  invoices,
  ledgerEntries,
  expenses,
  stockAdjustments,
  staffUsers,
}) => {
  const [activeSubView, setActiveSubView] = useState<'wizard' | 'bridge' | 'history'>('wizard');
  const [stagedFiles, setStagedFiles] = useState<StagedQuickBooksFile[]>([]);
  const [selectedFileId, setSelectedFileId] = useState<string>('');
  const [manualFormat, setManualFormat] = useState<QuickBooksFileFormat>('auto');
  const [dateFormatPref, setDateFormatPref] = useState<QuickBooksDateFormatPref>('auto');
  const [vendorSignConvention, setVendorSignConvention] =
    useState<VendorBalanceSignConvention>('qb_positive_is_payable');
  const [existingQtyPolicy, setExistingQtyPolicy] = useState<ExistingProductQtyPolicy>(
    'do_not_overwrite_existing'
  );
  const [manualVendorMappings, setManualVendorMappings] = useState<Record<string, string>>({});
  const [manualProductMappings, setManualProductMappings] = useState<Record<string, string>>({});
  const [previouslyImportedHashes, setPreviouslyImportedHashes] = useState<string[]>([]);
  const [checkpoints, setCheckpoints] = useState<QuickBooksCheckpointRecord[]>([]);

  const [dryRunPlan, setDryRunPlan] = useState<QuickBooksDryRunPlan | null>(null);
  const [backupReceipt, setBackupReceipt] = useState<PreImportBackupReceipt | null>(null);
  const [isCreatingBackup, setIsCreatingBackup] = useState(false);
  const [ownerConfirmedDryRun, setOwnerConfirmedDryRun] = useState(false);
  const [isExtractingPdf, setIsExtractingPdf] = useState(false);
  const [isCommitting, setIsCommitting] = useState(false);
  const [commitProgress, setCommitProgress] = useState<QuickBooksCommitProgress | null>(null);
  const [statusBanner, setStatusBanner] = useState<{
    tone: 'info' | 'success' | 'error';
    text: string;
  } | null>(null);

  const refreshHistory = useCallback(async () => {
    const [hashes, hist] = await Promise.all([
      getPreviouslyImportedFileHashes(),
      listQuickBooksCheckpoints(),
    ]);
    setPreviouslyImportedHashes(hashes);
    setCheckpoints(hist);
  }, []);

  useEffect(() => {
    void refreshHistory();
  }, [refreshHistory]);

  if (!isOwnerRole(role)) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 max-w-xl mx-auto">
        <div className="flex items-center gap-2.5 text-red-700 dark:text-red-400 mb-2">
          <Lock className="w-5 h-5" />
          <h2 className="text-base font-bold">Owner-Only Migration Center</h2>
        </div>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          QuickBooks Desktop 2011 migration, backup verification, and batch ledger imports are strictly restricted to the Owner account.
        </p>
      </div>
    );
  }

  const vendorParties = useMemo(
    () => parties.filter((p) => p.type !== 'customer'),
    [parties]
  );

  const selectedFile = useMemo(
    () => stagedFiles.find((f) => f.sourceId === selectedFileId) || stagedFiles[0] || null,
    [stagedFiles, selectedFileId]
  );

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setStatusBanner(null);
    setDryRunPlan(null);
    setOwnerConfirmedDryRun(false);

    const newlyParsed: StagedQuickBooksFile[] = [];

    for (const file of Array.from(fileList)) {
      const sourceId = `qb_src_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);

      const isPdf =
        manualFormat === 'pdf' ||
        (manualFormat === 'auto' && file.name.toLowerCase().endsWith('.pdf'));

      if (isPdf) {
        if (bytes.length > 4 * 1024 * 1024) {
          newlyParsed.push({
            sourceId,
            fileName: file.name,
            fileSizeBytes: file.size,
            contentHash: `${file.name}_${file.size}`,
            selectedFormat: manualFormat,
            detectedFormat: 'pdf',
            detectedKind: 'pdf_unverified',
            isDirectImportSupported: false,
            compatibilityNotice:
              'PDF exceeds 4 MB assisted extraction limit. Export Excel (.XLS/.XLSX) or CSV directly from QuickBooks 2011 instead.',
            requiresOcrVerification: true,
            ocrVerifiedByOwner: false,
            detectedDateFormat: 'MDY',
            tables: [],
            activeTableIndex: 0,
            columnMapping: {},
            warnings: [],
            errors: ['PDF file exceeds 4 MB server extraction limit.'],
            excludedCustomerRecords: 0,
            excludedSamples: [],
          });
          continue;
        }

        try {
          setIsExtractingPdf(true);
          const idToken = await auth.currentUser?.getIdToken();
          if (!idToken) {
            throw new Error('Authentication token required for assisted PDF extraction.');
          }
          // Convert Uint8Array safely to base64
          let binary = '';
          const chunk = 8192;
          for (let i = 0; i < bytes.length; i += chunk) {
            binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
          }
          const pdfBase64 = btoa(binary);

          const resp = await fetch('/api/quickbooks/extract-pdf', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`,
            },
            body: JSON.stringify({
              pdfBase64,
              fileName: file.name,
              reportHint: 'vendor_or_inventory',
            }),
          });
          const data = (await resp.json()) as {
            error?: string;
            reportTitle?: string;
            headers?: string[];
            rows?: string[][];
            excludedCustomerRowsCount?: number;
            warnings?: string[];
          };
          if (!resp.ok) {
            throw new Error(data.error || 'Assisted PDF extraction failed.');
          }

          const matrix = [data.headers || [], ...(data.rows || [])];
          const table = normalizeMatrixToSourceTable(
            data.reportTitle || file.name,
            matrix
          );
          table.excludedCustomerRows += Number(data.excludedCustomerRowsCount || 0);

          const parsedPdf = parseQuickBooksSourceFile({
            sourceId,
            fileName: file.name,
            fileSizeBytes: file.size,
            bytes,
            forcedFormat: 'pdf',
            datePref: dateFormatPref,
            preExtractedPdfTables: [table],
          });
          parsedPdf.warnings = [
            ...parsedPdf.warnings,
            ...(data.warnings || []),
          ];
          newlyParsed.push(parsedPdf);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'PDF extraction error.';
          newlyParsed.push({
            sourceId,
            fileName: file.name,
            fileSizeBytes: file.size,
            contentHash: `${file.name}_${file.size}`,
            selectedFormat: manualFormat,
            detectedFormat: 'pdf',
            detectedKind: 'pdf_unverified',
            isDirectImportSupported: false,
            requiresOcrVerification: true,
            ocrVerifiedByOwner: false,
            detectedDateFormat: 'MDY',
            tables: [],
            activeTableIndex: 0,
            columnMapping: {},
            warnings: [],
            errors: [msg],
            excludedCustomerRecords: 0,
            excludedSamples: [],
          });
        } finally {
          setIsExtractingPdf(false);
        }
        continue;
      }

      const parsed = parseQuickBooksSourceFile({
        sourceId,
        fileName: file.name,
        fileSizeBytes: file.size,
        bytes,
        forcedFormat: manualFormat,
        datePref: dateFormatPref,
      });
      newlyParsed.push(parsed);
    }

    setStagedFiles((prev) => {
      const next = [...prev, ...newlyParsed];
      if (!selectedFileId && next[0]) {
        setSelectedFileId(next[0].sourceId);
      }
      return next;
    });
  };

  const handleUpdateFileMeta = (
    sourceId: string,
    updater: (file: StagedQuickBooksFile) => StagedQuickBooksFile
  ) => {
    setDryRunPlan(null);
    setOwnerConfirmedDryRun(false);
    setStagedFiles((prev) => prev.map((f) => (f.sourceId === sourceId ? updater(f) : f)));
  };

  const handleRemoveFile = (sourceId: string) => {
    setDryRunPlan(null);
    setOwnerConfirmedDryRun(false);
    setStagedFiles((prev) => {
      const next = prev.filter((f) => f.sourceId !== sourceId);
      if (selectedFileId === sourceId) {
        setSelectedFileId(next[0]?.sourceId || '');
      }
      return next;
    });
  };

  const handleRunDryRun = () => {
    setStatusBanner(null);
    setOwnerConfirmedDryRun(false);
    const plan = buildQuickBooksDryRunPlan({
      userId: uid,
      userName,
      stagedFiles,
      existingParties: parties,
      existingProducts: products,
      existingProductCosts: productCosts,
      existingInvoices: invoices,
      existingLedgerEntries: ledgerEntries,
      existingStockAdjustments: stockAdjustments,
      previouslyImportedHashes,
      dateFormatPreference: dateFormatPref,
      vendorBalanceSignConvention: vendorSignConvention,
      existingProductQtyPolicy: existingQtyPolicy,
      manualVendorMappings,
      manualProductMappings,
    });
    setDryRunPlan(plan);
    if (plan.blockingErrors.length > 0) {
      setStatusBanner({
        tone: 'error',
        text: `Dry-run detected ${plan.blockingErrors.length} blocking issue(s). Resolve them before committing.`,
      });
    } else if (plan.totals.totalOperations === 0) {
      setStatusBanner({
        tone: 'info',
        text: 'Dry-run completed with 0 net changes (all staged rows already imported or excluded).',
      });
    } else {
      setStatusBanner({
        tone: 'success',
        text: `Dry-run ready: ${plan.totals.totalOperations} Firestore writes across ${plan.totals.estimatedBatches} batch(es). Review reconciliation & create mandatory backup below.`,
      });
    }
  };

  const handleCreateBackup = async () => {
    setIsCreatingBackup(true);
    setStatusBanner(null);
    try {
      const receipt = await createAndDownloadPreImportBackup({
        role,
        uid,
        email,
        isOnline,
        offlineFallback: {
          parties,
          products,
          productCosts,
          invoices,
          ledgerEntries,
          expenses,
          staffUsers,
        },
      });
      setBackupReceipt(receipt);
      setStatusBanner({
        tone: 'success',
        text: `Pre-import full backup saved (${receipt.filename}, ${receipt.totalRecords} records, SHA-256 verified).`,
      });
    } catch (err) {
      setStatusBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to create pre-import backup.',
      });
    } finally {
      setIsCreatingBackup(false);
    }
  };

  const handleCommitMigration = async (resumeCheckpoint?: QuickBooksCheckpointRecord) => {
    const planToRun = resumeCheckpoint?.planSnapshot || dryRunPlan;
    const backupToUse = resumeCheckpoint?.backupReceipt || backupReceipt;

    if (!planToRun) {
      setStatusBanner({ tone: 'error', text: 'Run Dry-Run Preview before committing.' });
      return;
    }
    if (!backupToUse) {
      setStatusBanner({
        tone: 'error',
        text: 'Create & verify the mandatory pre-import backup before committing.',
      });
      return;
    }
    if (!resumeCheckpoint && !ownerConfirmedDryRun) {
      setStatusBanner({
        tone: 'error',
        text: 'Tick the owner confirmation checkbox after reviewing reconciliation.',
      });
      return;
    }

    setIsCommitting(true);
    setCommitProgress(null);
    setStatusBanner(null);

    try {
      const completed = await executeQuickBooksImportPlan({
        role,
        ownerUid: uid,
        ownerEmail: email,
        plan: planToRun,
        backupReceipt: backupToUse,
        resumeFromCheckpoint: resumeCheckpoint,
        onProgress: (prog) => setCommitProgress(prog),
      });

      await refreshHistory();
      setStatusBanner({
        tone: 'success',
        text: `Migration completed (${completed.committedOpsCount} records committed cleanly, ${completed.excludedCustomerCount} customer/AR rows excluded).`,
      });
    } catch (err) {
      await refreshHistory();
      setStatusBanner({
        tone: 'error',
        text: `${err instanceof Error ? err.message : 'Import interrupted.'} Progress was checkpointed — you can safely resume from Import History.`,
      });
    } finally {
      setIsCommitting(false);
    }
  };

  const activeTable =
    selectedFile && selectedFile.tables.length > 0
      ? selectedFile.tables[selectedFile.activeTableIndex] || selectedFile.tables[0]
      : null;

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-700 dark:text-amber-400">
            <ShieldCheck className="w-4 h-4" />
            <span>Owner-Only · Strict Customer Isolation Active</span>
          </div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white mt-1">
            QuickBooks Desktop 2011 Data Import
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 max-w-2xl">
            Migrate Vendors, Complete Vendor Khata History (Bills, Payments, Advances, Credits), and Inventory Valuation/SKUs with mandatory pre-import backups and dry-run accounting reconciliation. Customer lists and sales invoices are automatically excluded.
          </p>
        </div>

        <div className="flex flex-wrap gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setActiveSubView('wizard')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors ${
              activeSubView === 'wizard'
                ? 'bg-slate-900 text-white border-slate-900 dark:bg-blue-600 dark:border-blue-600'
                : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
            }`}
          >
            Migration Workspace
          </button>
          <button
            type="button"
            onClick={() => setActiveSubView('bridge')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors ${
              activeSubView === 'bridge'
                ? 'bg-slate-900 text-white border-slate-900 dark:bg-blue-600 dark:border-blue-600'
                : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
            }`}
          >
            .QBB / .QBW &amp; Windows Bridge
          </button>
          <button
            type="button"
            onClick={() => setActiveSubView('history')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors ${
              activeSubView === 'history'
                ? 'bg-slate-900 text-white border-slate-900 dark:bg-blue-600 dark:border-blue-600'
                : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            Import History ({checkpoints.length})
          </button>
        </div>
      </div>

      {statusBanner && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs font-medium flex items-start gap-2.5 ${
            statusBanner.tone === 'error'
              ? 'bg-red-50 border-red-200 text-red-900 dark:bg-red-950/50 dark:border-red-800 dark:text-red-200'
              : statusBanner.tone === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900 dark:bg-emerald-950/50 dark:border-emerald-800 dark:text-emerald-200'
                : 'bg-blue-50 border-blue-200 text-blue-900 dark:bg-blue-950/50 dark:border-blue-800 dark:text-blue-200'
          }`}
        >
          {statusBanner.tone === 'error' ? (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          ) : statusBanner.tone === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <Info className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span>{statusBanner.text}</span>
        </div>
      )}

      {/* SUBVIEW 2: Windows QODBC/SDK Bridge & Proprietary QBB/QBM/QBW Guide */}
      {activeSubView === 'bridge' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex items-center gap-2 text-amber-700 dark:text-amber-400">
              <ShieldAlert className="w-5 h-5" />
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Why .QBB, .QBM &amp; .QBW Require QuickBooks Desktop Export
              </h2>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              QuickBooks 2011 company databases (.QBW), backups (.QBB), and portable files (.QBM) are encrypted binary Sybase/Jet containers. Browsers cannot safely read or decrypt them directly without a licensed QuickBooks Desktop installation. To protect accounting integrity, follow these steps inside QuickBooks 2011:
            </p>
            <ol className="list-decimal list-inside space-y-2 text-xs text-slate-700 dark:text-slate-300">
              <li>
                <strong>Export Vendor &amp; Item Lists (.IIF):</strong>{' '}
                <code className="bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">
                  File → Utilities → Export → Lists to IIF Files
                </code>{' '}
                (choose Vendor List &amp; Item List — omit Customer List).
              </li>
              <li>
                <strong>Export Vendor Ledger History (.XLSX/.CSV):</strong>{' '}
                <code className="bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">
                  Reports → Vendors &amp; Payables → Vendor Balance Detail
                </code>{' '}
                (Date: All) → click Excel → Create New Worksheet or CSV.
              </li>
              <li>
                <strong>Export Inventory Valuation (.XLSX/.CSV):</strong>{' '}
                <code className="bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">
                  Reports → Inventory → Inventory Valuation Summary
                </code>{' '}
                → export to Excel/CSV.
              </li>
              <li>
                Upload the exported files individually or together in the <strong>Migration Workspace</strong>.
              </li>
            </ol>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Optional Windows QBSDK / QODBC Connector Bridge
              </h2>
              <button
                type="button"
                onClick={() =>
                  triggerBlobDownload(
                    [WINDOWS_QBSDK_BRIDGE_TEMPLATES.qbsdkJsonContractExample],
                    'yahya-qbsdk-bridge-template.json',
                    'application/json'
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800"
              >
                <Download className="w-3.5 h-3.5" />
                Download JSON Template
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              If your Windows PC has QuickBooks 2011 + QODBC or Intuit QBSDK installed locally, run these read-only queries and save the output as a <code className="px-1 bg-slate-100 dark:bg-slate-800 rounded">.json</code> bridge file or CSV, then drop it into the Migration Workspace:
            </p>
            <pre className="text-[11px] font-mono bg-slate-950 text-slate-100 p-3 rounded-lg overflow-x-auto leading-relaxed">
              {WINDOWS_QBSDK_BRIDGE_TEMPLATES.qodbcSqlQueries}
            </pre>
          </div>
        </div>
      )}

      {/* SUBVIEW 3: Import History & Interrupted Session Checkpoints */}
      {activeSubView === 'history' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              QuickBooks Migration Audit Log &amp; Checkpoints
            </h2>
            <button
              type="button"
              onClick={() => void refreshHistory()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
          </div>

          {checkpoints.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">
              No QuickBooks migrations have been executed yet.
            </p>
          ) : (
            <div className="space-y-3">
              {checkpoints.map((cp) => (
                <div
                  key={cp.sessionId}
                  className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 flex flex-col md:flex-row md:items-center md:justify-between gap-3"
                >
                  <div className="space-y-1 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-slate-900 dark:text-white">
                        {cp.sessionId}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded font-semibold uppercase text-[10px] ${
                          cp.status === 'completed'
                            ? 'bg-emerald-100 text-emerald-800'
                            : cp.status === 'interrupted'
                              ? 'bg-amber-100 text-amber-900'
                              : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {cp.status}
                      </span>
                      <span className="text-slate-500">
                        {cp.committedOpsCount}/{cp.totalOpsCount} ops · {cp.completedChunkIds.length}/{cp.totalChunks} chunks
                      </span>
                    </div>
                    <div className="text-slate-600 dark:text-slate-400">
                      Files: {cp.sourceFileNames.join(', ')} · Backup SHA-256:{' '}
                      <code className="font-mono">{cp.backupReceipt.sha256.slice(0, 12)}…</code>
                    </div>
                    <div className="text-slate-500">
                      Excluded Customer Records: {cp.excludedCustomerCount} · Duplicates Skipped:{' '}
                      {cp.skippedDuplicateCount} · Failed Rows: {cp.failedRecordsCount}
                    </div>
                    {cp.lastError && (
                      <div className="text-red-600 font-medium">Error: {cp.lastError}</div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {cp.status === 'interrupted' && cp.planSnapshot && (
                      <button
                        type="button"
                        disabled={isCommitting}
                        onClick={() => void handleCommitMigration(cp)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-amber-600 text-white rounded-lg hover:bg-amber-700 disabled:opacity-50"
                      >
                        <Play className="w-3.5 h-3.5" />
                        Resume Remaining
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        triggerBlobDownload(
                          [cp.summaryText],
                          `${cp.sessionId}-summary.txt`,
                          'text/plain'
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Summary
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SUBVIEW 1: Staged Migration Wizard */}
      {activeSubView === 'wizard' && (
        <div className="space-y-6">
          {/* Step 1: Upload & Format Options */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Step 1 · Stage QuickBooks 2011 Exports (Multi-File Supported)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Supports .IIF, .XLS, .XLSX, .CSV, .TSV, .TXT, .JSON (QBSDK/QODBC bridge), and assisted .PDF extraction.
                </p>
              </div>
              <label className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-blue-600 rounded-lg cursor-pointer hover:opacity-95 shrink-0">
                <Upload className="w-4 h-4" />
                <span>{isExtractingPdf ? 'Extracting PDF…' : 'Upload QuickBooks Files'}</span>
                <input
                  type="file"
                  multiple
                  accept=".iif,.xls,.xlsx,.xlsm,.csv,.tsv,.txt,.pdf,.json,.qbb,.qbm,.qbw"
                  className="hidden"
                  onChange={(e) => {
                    void handleFilesSelected(e.target.files);
                    e.currentTarget.value = '';
                  }}
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  Format Detection Mode
                </label>
                <select
                  value={manualFormat}
                  onChange={(e) => setManualFormat(e.target.value as QuickBooksFileFormat)}
                  className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  <option value="auto">Auto-Detect File Format</option>
                  <option value="iif">Intuit .IIF</option>
                  <option value="xlsx">Excel .XLSX</option>
                  <option value="xls">Excel 97-2003 .XLS</option>
                  <option value="csv">Comma-Separated (.CSV)</option>
                  <option value="tsv">Tab-Separated (.TSV)</option>
                  <option value="txt">Delimited Text (.TXT)</option>
                  <option value="qbsdk_json">QBSDK / QODBC Bridge (.JSON)</option>
                  <option value="pdf">PDF Report (Assisted OCR)</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  Date Format Preference
                </label>
                <select
                  value={dateFormatPref}
                  onChange={(e) => {
                    setDryRunPlan(null);
                    setDateFormatPref(e.target.value as QuickBooksDateFormatPref);
                  }}
                  className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  <option value="auto">Auto-Detect (QB US Default)</option>
                  <option value="MDY">MM/DD/YYYY (QuickBooks US)</option>
                  <option value="DMY">DD/MM/YYYY (Pakistan / UK)</option>
                  <option value="YMD">YYYY-MM-DD (ISO)</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  Vendor Balance Sign Convention
                </label>
                <select
                  value={vendorSignConvention}
                  onChange={(e) => {
                    setDryRunPlan(null);
                    setVendorSignConvention(e.target.value as VendorBalanceSignConvention);
                  }}
                  className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  <option value="qb_positive_is_payable">
                    QB Standard (+ = Payable owed to vendor)
                  </option>
                  <option value="signed_as_is">
                    Signed As-Is (- = Payable, + = Advance)
                  </option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  Existing SKU Quantity Policy
                </label>
                <select
                  value={existingQtyPolicy}
                  onChange={(e) => {
                    setDryRunPlan(null);
                    setExistingQtyPolicy(e.target.value as ExistingProductQtyPolicy);
                  }}
                  className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                >
                  <option value="do_not_overwrite_existing">
                    Protect Existing Stock (Do Not Overwrite)
                  </option>
                  <option value="create_stock_adjustment_to_match_qb">
                    Create Stock Adjustment to Match QB Qty
                  </option>
                </select>
              </div>
            </div>

            {/* Staged Files List */}
            {stagedFiles.length > 0 && (
              <div className="space-y-2 pt-2">
                {stagedFiles.map((sf) => (
                  <div
                    key={sf.sourceId}
                    onClick={() => setSelectedFileId(sf.sourceId)}
                    className={`border rounded-lg p-3 cursor-pointer transition-colors ${
                      selectedFile?.sourceId === sf.sourceId
                        ? 'border-blue-500 bg-blue-50/40 dark:bg-blue-950/20'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <FileSpreadsheet className="w-4 h-4 text-slate-500 shrink-0" />
                        <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {sf.fileName}
                        </span>
                        <span className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 uppercase">
                          {sf.detectedFormat}
                        </span>
                        {sf.requiresOcrVerification && (
                          <span
                            className={`px-1.5 py-0.5 text-[10px] font-semibold rounded ${
                              sf.ocrVerifiedByOwner
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-amber-100 text-amber-900'
                            }`}
                          >
                            {sf.ocrVerifiedByOwner ? 'PDF Verified' : 'UNVERIFIED OCR'}
                          </span>
                        )}
                        {sf.excludedCustomerRecords > 0 && (
                          <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-purple-100 text-purple-800">
                            {sf.excludedCustomerRecords} Customer/AR Excluded
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        {sf.isDirectImportSupported && sf.tables.length > 0 && (
                          <select
                            value={sf.detectedKind}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => {
                              const nextKind = e.target.value as QuickBooksDatasetKind;
                              handleUpdateFileMeta(sf.sourceId, (cur) => ({
                                ...cur,
                                detectedKind: nextKind,
                              }));
                            }}
                            className="px-2 py-1 text-[11px] bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded"
                          >
                            {KIND_OPTIONS.map((k) => (
                              <option key={k.value} value={k.value}>
                                {k.label}
                              </option>
                            ))}
                          </select>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRemoveFile(sf.sourceId);
                          }}
                          className="p-1 text-slate-400 hover:text-red-600"
                          title="Remove staged file"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {sf.compatibilityNotice && (
                      <pre className="mt-2 whitespace-pre-wrap text-[11px] bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 p-3 rounded-lg font-sans">
                        {sf.compatibilityNotice}
                      </pre>
                    )}

                    {sf.requiresOcrVerification && sf.isDirectImportSupported && (
                      <label
                        onClick={(e) => e.stopPropagation()}
                        className="mt-2 flex items-center gap-2 text-xs text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-lg px-3 py-2 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={sf.ocrVerifiedByOwner}
                          onChange={(e) =>
                            handleUpdateFileMeta(sf.sourceId, (cur) => ({
                              ...cur,
                              ocrVerifiedByOwner: e.target.checked,
                            }))
                          }
                        />
                        <span>
                          I have inspected the OCR-extracted PDF rows below and verified all numbers match QuickBooks.
                        </span>
                      </label>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Step 2: Column Mapping & Raw Preview for Selected Tabular File */}
          {selectedFile && activeTable && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Step 2 · Column Mapping &amp; Row Preview ({selectedFile.fileName})
                  </h2>
                  <p className="text-xs text-slate-500">
                    Sheet: {activeTable.sheetName} · {activeTable.rows.length} rows ready ·{' '}
                    {activeTable.excludedCustomerRows} customer/AR rows stripped
                  </p>
                </div>

                {selectedFile.tables.length > 1 && (
                  <select
                    value={selectedFile.activeTableIndex}
                    onChange={(e) => {
                      const idx = Number(e.target.value);
                      const tbl = selectedFile.tables[idx];
                      handleUpdateFileMeta(selectedFile.sourceId, (cur) => ({
                        ...cur,
                        activeTableIndex: idx,
                        detectedKind: tbl ? tbl.detectedKind : cur.detectedKind,
                        columnMapping: tbl ? { ...tbl.suggestedMapping } : cur.columnMapping,
                      }));
                    }}
                    className="px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg"
                  >
                    {selectedFile.tables.map((t, i) => (
                      <option key={t.sheetName} value={i}>
                        Sheet: {t.sheetName} ({t.rows.length} rows)
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {activeTable.headers.map((header) => (
                  <div
                    key={header}
                    className="flex items-center justify-between gap-2 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-1.5 text-xs"
                  >
                    <span className="font-medium text-slate-700 dark:text-slate-200 truncate">
                      {header}
                    </span>
                    <select
                      value={selectedFile.columnMapping[header] || 'ignore'}
                      onChange={(e) => {
                        const field = e.target.value as QbColumnField;
                        handleUpdateFileMeta(selectedFile.sourceId, (cur) => ({
                          ...cur,
                          columnMapping: { ...cur.columnMapping, [header]: field },
                        }));
                      }}
                      className="px-2 py-1 text-[11px] bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded max-w-[170px]"
                    >
                      {COLUMN_FIELD_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>

              {activeTable.rows.length > 0 && (
                <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                  <table className="w-full text-left text-[11px]">
                    <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300">
                      <tr>
                        {activeTable.headers.map((h) => (
                          <th key={h} className="px-2.5 py-2 font-semibold whitespace-nowrap">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {activeTable.rows.slice(0, 6).map((row, rIdx) => (
                        <tr key={rIdx}>
                          {activeTable.headers.map((h) => (
                            <td key={h} className="px-2.5 py-1.5 whitespace-nowrap text-slate-700 dark:text-slate-300">
                              {row[h] || '—'}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Selected IIF Summary Preview */}
          {selectedFile && selectedFile.iifData && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white mb-2">
                Parsed Intuit IIF / Bridge Summary ({selectedFile.fileName})
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800">
                  <div className="text-slate-500">Vendors (!VEND)</div>
                  <div className="text-base font-bold">{selectedFile.iifData.vendors.length}</div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800">
                  <div className="text-slate-500">Items (!INVITEM)</div>
                  <div className="text-base font-bold">{selectedFile.iifData.items.length}</div>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800">
                  <div className="text-slate-500">Vendor Ledger Txs</div>
                  <div className="text-base font-bold">
                    {selectedFile.iifData.vendorTransactions.length}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-purple-50 dark:bg-purple-950/30">
                  <div className="text-purple-700 dark:text-purple-300">Excluded Customers</div>
                  <div className="text-base font-bold text-purple-900 dark:text-purple-100">
                    {selectedFile.iifData.excludedCustomerCount}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Action Bar: Run Dry-Run Preview */}
          {stagedFiles.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-600 dark:text-slate-300">
                Ready to validate vendor matches, inventory valuation, duplicate prevention, and customer isolation?
              </div>
              <button
                type="button"
                onClick={handleRunDryRun}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700"
              >
                <Layers className="w-4 h-4" />
                Run Dry-Run &amp; Reconciliation Preview
              </button>
            </div>
          )}

          {/* Step 3: Dry-Run Reconciliation, Mappings, Backup & Commit */}
          {dryRunPlan && (
            <div className="space-y-6">
              {/* KPI Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
                  <div className="text-[11px] text-slate-500">Vendors (New / Link)</div>
                  <div className="text-lg font-bold mt-1">
                    {dryRunPlan.totals.totalVendorsCreated} / {dryRunPlan.totals.totalVendorsLinked}
                  </div>
                </div>
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
                  <div className="text-[11px] text-slate-500">New SKUs / Adj</div>
                  <div className="text-lg font-bold mt-1">
                    {dryRunPlan.totals.totalProductsCreated} / {dryRunPlan.totals.totalStockAdjustments}
                  </div>
                </div>
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
                  <div className="text-[11px] text-slate-500">Purchase Bills</div>
                  <div className="text-lg font-bold mt-1">
                    {dryRunPlan.totals.totalPurchaseInvoices}
                  </div>
                </div>
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
                  <div className="text-[11px] text-slate-500">Ledger Entries</div>
                  <div className="text-lg font-bold mt-1">{dryRunPlan.totals.totalLedgerEntries}</div>
                </div>
                <div className="bg-white dark:bg-slate-900 border border-purple-200 dark:border-purple-800 rounded-xl p-3.5">
                  <div className="text-[11px] text-purple-700 dark:text-purple-300">
                    Customers Excluded
                  </div>
                  <div className="text-lg font-bold text-purple-900 dark:text-purple-100 mt-1">
                    {dryRunPlan.excludedCustomerCount}
                  </div>
                </div>
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5">
                  <div className="text-[11px] text-slate-500">Duplicates Skipped</div>
                  <div className="text-lg font-bold mt-1">{dryRunPlan.duplicates.length}</div>
                </div>
              </div>

              {/* Blocking Errors & Warnings */}
              {(dryRunPlan.blockingErrors.length > 0 || dryRunPlan.warnings.length > 0) && (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2 text-xs">
                  {dryRunPlan.blockingErrors.map((err, i) => (
                    <div key={i} className="text-red-700 dark:text-red-300 font-medium">
                      • Blocking Error: {err}
                    </div>
                  ))}
                  {dryRunPlan.warnings.map((w, i) => (
                    <div key={i} className="text-amber-700 dark:text-amber-300">
                      • Warning: {w}
                    </div>
                  ))}
                </div>
              )}

              {/* Vendor & Product Mapping Overrides */}
              {(dryRunPlan.vendorMatchCandidates.length > 0 ||
                dryRunPlan.productMatchCandidates.length > 0) && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {dryRunPlan.vendorMatchCandidates.length > 0 && (
                    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
                      <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
                        Vendor Entity Mapping ({dryRunPlan.vendorMatchCandidates.length})
                      </h3>
                      <div className="max-h-56 overflow-y-auto space-y-2">
                        {dryRunPlan.vendorMatchCandidates.map((vm) => (
                          <div
                            key={vm.qbVendorName}
                            className="flex items-center justify-between gap-2 text-xs border-b border-slate-100 dark:border-slate-800 pb-1.5"
                          >
                            <div className="min-w-0">
                              <div className="font-medium truncate">{vm.qbVendorName}</div>
                              <div className="text-[10px] text-slate-500">{vm.matchReason}</div>
                            </div>
                            <select
                              value={
                                manualVendorMappings[vm.qbVendorName] ||
                                vm.suggestedPartyId ||
                                '__new__'
                              }
                              onChange={(e) => {
                                setManualVendorMappings((prev) => ({
                                  ...prev,
                                  [vm.qbVendorName]: e.target.value,
                                }));
                                setDryRunPlan(null);
                              }}
                              className="px-2 py-1 text-[11px] bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded max-w-[180px]"
                            >
                              <option value="__new__">+ Create New Vendor</option>
                              {vendorParties.map((vp) => (
                                <option key={vp.partyId} value={vp.partyId}>
                                  Link: {vp.name}
                                </option>
                              ))}
                            </select>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {dryRunPlan.productMatchCandidates.length > 0 && (
                    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
                      <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
                        Inventory SKU Mapping ({dryRunPlan.productMatchCandidates.length})
                      </h3>
                      <div className="max-h-56 overflow-y-auto space-y-2">
                        {dryRunPlan.productMatchCandidates.map((pm) => (
                          <div
                            key={pm.qbSkuOrName}
                            className="flex items-center justify-between gap-2 text-xs border-b border-slate-100 dark:border-slate-800 pb-1.5"
                          >
                            <div className="min-w-0">
                              <div className="font-medium truncate">
                                {pm.qbSkuOrName} · {pm.qbName}
                              </div>
                              <div className="text-[10px] text-slate-500">{pm.matchReason}</div>
                            </div>
                            <select
                              value={
                                manualProductMappings[pm.qbSkuOrName] ||
                                pm.suggestedProductId ||
                                '__new__'
                              }
                              onChange={(e) => {
                                setManualProductMappings((prev) => ({
                                  ...prev,
                                  [pm.qbSkuOrName]: e.target.value,
                                }));
                                setDryRunPlan(null);
                              }}
                              className="px-2 py-1 text-[11px] bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded max-w-[180px]"
                            >
                              <option value="__new__">+ Create New SKU</option>
                              {products.map((pr) => (
                                <option key={pr.productId} value={pr.productId}>
                                  Link: {pr.sku} ({pr.name})
                                </option>
                              ))}
                            </select>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Vendor Balance Reconciliation Table */}
              {dryRunPlan.vendorReconciliations.length > 0 && (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Vendor Ledger vs QuickBooks Balance Reconciliation
                    </h3>
                    <div className="flex gap-2">
                      {(dryRunPlan.failedRecords.length > 0 ||
                        dryRunPlan.duplicates.length > 0) && (
                        <button
                          type="button"
                          onClick={() =>
                            triggerBlobDownload(
                              [buildFailedRecordsCsv(dryRunPlan)],
                              'quickbooks-skipped-failed-records.csv',
                              'text/csv'
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Skipped/Failed CSV
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          triggerBlobDownload(
                            [buildQbSummaryReportText(dryRunPlan)],
                            'quickbooks-dryrun-summary.txt',
                            'text/plain'
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        Download Preview Report
                      </button>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-500">
                        <tr>
                          <th className="px-3 py-2">Vendor</th>
                          <th className="px-3 py-2">Mode</th>
                          <th className="px-3 py-2 text-right">Opening</th>
                          <th className="px-3 py-2 text-right">Purchases</th>
                          <th className="px-3 py-2 text-right">Payments</th>
                          <th className="px-3 py-2 text-right">Calculated Closing</th>
                          <th className="px-3 py-2 text-right">QB Reported</th>
                          <th className="px-3 py-2 text-right">Variance</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {dryRunPlan.vendorReconciliations.map((vr) => (
                          <tr key={vr.vendorKey}>
                            <td className="px-3 py-2 font-medium">{vr.partyName}</td>
                            <td className="px-3 py-2 text-slate-500">
                              {vr.action === 'create' ? 'New' : 'Existing'} ({vr.transactionCount} tx)
                            </td>
                            <td className="px-3 py-2 text-right font-mono">
                              {formatMoney(vr.qbOpeningBalanceSigned)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono">
                              {formatMoney(vr.importedPurchases)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono">
                              {formatMoney(vr.importedPayments)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono font-semibold">
                              {formatMoney(vr.importedClosingBalance)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono">
                              {vr.qbReportedClosingBalance !== null
                                ? formatMoney(vr.qbReportedClosingBalance)
                                : '—'}
                            </td>
                            <td
                              className={`px-3 py-2 text-right font-mono font-semibold ${
                                vr.isBalanced ? 'text-emerald-600' : 'text-amber-600'
                              }`}
                            >
                              {vr.variance !== null ? formatMoney(vr.variance) : 'OK'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Inventory Reconciliation Box */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-3">
                  Inventory Quantity &amp; Valuation Reconciliation
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800">
                    <div className="text-slate-500">New SKUs Stock Qty</div>
                    <div className="font-bold text-sm mt-0.5">
                      {dryRunPlan.inventoryReconciliation.newStockQty} units
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800">
                    <div className="text-slate-500">Adjustment Qty Delta</div>
                    <div className="font-bold text-sm mt-0.5">
                      {dryRunPlan.inventoryReconciliation.existingMatchedQtyDelta} units
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800">
                    <div className="text-slate-500">New Stock Cost Valuation</div>
                    <div className="font-bold text-sm mt-0.5">
                      {formatMoney(dryRunPlan.inventoryReconciliation.importedTotalCostValue)}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800">
                    <div className="text-slate-500">QB Reported Valuation</div>
                    <div className="font-bold text-sm mt-0.5">
                      {dryRunPlan.inventoryReconciliation.qbReportedTotalValuation !== null
                        ? formatMoney(
                            dryRunPlan.inventoryReconciliation.qbReportedTotalValuation
                          )
                        : '—'}
                    </div>
                  </div>
                </div>
              </div>

              {/* Step 4: Mandatory Pre-Import Backup & Commit Gate */}
              <div className="bg-white dark:bg-slate-900 border-2 border-slate-900 dark:border-blue-700 rounded-xl p-5 space-y-4">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Step 4 · Mandatory Pre-Import Backup &amp; Verified Batch Commit
                </h3>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50 dark:bg-slate-800/70 rounded-lg p-3.5">
                  <div className="text-xs">
                    <div className="font-semibold text-slate-900 dark:text-white">
                      1. Create Full Application Backup Before Writing
                    </div>
                    {backupReceipt ? (
                      <div className="text-emerald-700 dark:text-emerald-300 mt-0.5 font-mono text-[11px]">
                        Verified: {backupReceipt.filename} · {backupReceipt.totalRecords} records · SHA-256:{' '}
                        {backupReceipt.sha256.slice(0, 16)}…
                      </div>
                    ) : (
                      <div className="text-slate-500 mt-0.5">
                        Required before enabling Firestore batch execution.
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={isCreatingBackup}
                    onClick={() => void handleCreateBackup()}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50 shrink-0"
                  >
                    <DatabaseBackup className="w-4 h-4" />
                    {isCreatingBackup
                      ? 'Creating Backup…'
                      : backupReceipt
                        ? 'Re-Download Full Backup'
                        : 'Create & Download Full Backup'}
                  </button>
                </div>

                <label className="flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ownerConfirmedDryRun}
                    onChange={(e) => setOwnerConfirmedDryRun(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    I confirm I have reviewed the Dry-Run Reconciliation preview, saved the pre-import backup, verified zero customer/sales data will be modified, and authorize committing {dryRunPlan.totals.totalOperations} operation(s) in {dryRunPlan.totals.estimatedBatches} checkpointed batch(es).
                  </span>
                </label>

                {commitProgress && (
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs font-medium">
                      <span>
                        Phase: {commitProgress.phase} (Batch {commitProgress.chunkIndex}/
                        {commitProgress.totalChunks})
                      </span>
                      <span>{commitProgress.percent}%</span>
                    </div>
                    <div className="w-full h-2 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-emerald-600 transition-all"
                        style={{ width: `${commitProgress.percent}%` }}
                      />
                    </div>
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={
                      !dryRunPlan.canCommit ||
                      !backupReceipt ||
                      !ownerConfirmedDryRun ||
                      isCommitting
                    }
                    onClick={() => void handleCommitMigration()}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-40"
                  >
                    <Play className="w-4 h-4" />
                    {isCommitting
                      ? 'Committing Batches…'
                      : `Execute QuickBooks Import (${dryRunPlan.totals.totalOperations} Ops)`}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
