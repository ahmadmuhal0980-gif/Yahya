import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  FileArchive,
  FileJson,
  FileSpreadsheet,
  Lock,
  RefreshCw,
  Share2,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { auth } from '../firebase';
import {
  CSV_DATASET_CATALOG,
  FIRESTORE_COLLECTION_INVENTORY,
  verifyExportBundle,
  type BundleVerificationResult,
  type CsvDatasetKey,
  type ExportProgressState,
  type OwnerExportBundle,
} from '../services/ownerExportEngine';
import {
  collectOwnerBusinessExport,
  downloadOwnerCsvExport,
  downloadOwnerJsonExport,
  triggerBlobDownload,
} from '../services/ownerExportService';
import {
  isOwnerRole,
  type Expense,
  type Invoice,
  type LedgerEntry,
  type Party,
  type Product,
  type ProductCost,
  type UserProfile,
  type UserRole,
} from '../types';

interface OwnerExportViewProps {
  uid: string;
  email: string;
  role: UserRole;
  isOnline: boolean;
  parties: Party[];
  products: Product[];
  productCosts: Record<string, ProductCost>;
  invoices: Invoice[];
  ledgerEntries: LedgerEntry[];
  expenses: Expense[];
  staffUsers: UserProfile[];
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const INITIAL_PROGRESS: ExportProgressState = {
  phase: 'idle',
  currentCollection: null,
  currentLabel: 'Ready for read-only export',
  completedSteps: 0,
  totalSteps: FIRESTORE_COLLECTION_INVENTORY.length + 1,
  processedDocs: 0,
  pagesFetched: 0,
  percent: 0,
};

export const OwnerExportView: React.FC<OwnerExportViewProps> = ({
  uid,
  email,
  role,
  isOnline,
  parties,
  products,
  productCosts,
  invoices,
  ledgerEntries,
  expenses,
  staffUsers,
}) => {
  const [pageSize, setPageSize] = useState<number>(250);
  const [preferCachedOnly, setPreferCachedOnly] = useState<boolean>(false);
  const [progress, setProgress] = useState<ExportProgressState>(INITIAL_PROGRESS);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [lastBundle, setLastBundle] = useState<OwnerExportBundle | null>(null);
  const [lastSummary, setLastSummary] = useState<{
    actionLabel: string;
    filenames: string[];
    totalBytes: number;
    totalDocs: number;
    durationMs: number;
    checksum: string;
    sourceMode: string;
    warnings: string[];
  } | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const [verifying, setVerifying] = useState<boolean>(false);
  const [verification, setVerification] = useState<BundleVerificationResult | null>(null);
  const [verifiedFilename, setVerifiedFilename] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [isExportingSourceZip, setIsExportingSourceZip] = useState<boolean>(false);
  const [sourceZipResult, setSourceZipResult] = useState<{
    filename: string;
    bytes: number;
    fileCount: number;
    shared?: boolean;
  } | null>(null);

  const liveCountsMap = useMemo<Record<string, number>>(
    () => ({
      parties: lastBundle ? lastBundle.counts.parties : parties.length,
      products: lastBundle ? lastBundle.counts.products : products.length,
      product_costs: lastBundle
        ? lastBundle.counts.product_costs
        : Object.keys(productCosts).length,
      invoices: lastBundle ? lastBundle.counts.invoices : invoices.length,
      ledger_entries: lastBundle ? lastBundle.counts.ledger_entries : ledgerEntries.length,
      expenses: lastBundle ? lastBundle.counts.expenses : expenses.length,
      users: lastBundle ? lastBundle.counts.users : staffUsers.length,
      production_batches: lastBundle ? lastBundle.counts.production_batches : 0,
      offline_outbox: lastBundle ? lastBundle.counts.offline_outbox : 0,
    }),
    [lastBundle, parties, products, productCosts, invoices, ledgerEntries, expenses, staffUsers]
  );

  // Strict UI-level Owner-only guard (paired with service & navigation guards)
  if (!isOwnerRole(role)) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-6 max-w-xl">
        <div className="flex items-center gap-2.5 text-amber-700 mb-2">
          <Lock className="w-5 h-5" />
          <h2 className="text-base font-bold text-slate-900">Owner Access Required</h2>
        </div>
        <p className="text-sm text-slate-600 leading-relaxed">
          Full database exports contain confidential wholesale purchase costs, Operating Expenses, Profit &amp; Loss data, and staff access records. Representatives cannot access owner-only exports.
        </p>
      </div>
    );
  }

  const ensureSnapshot = async (forceRefresh = false): Promise<{
    bundle: OwnerExportBundle;
    durationMs: number;
  }> => {
    if (lastBundle && !forceRefresh) {
      return { bundle: lastBundle, durationMs: 0 };
    }

    const res = await collectOwnerBusinessExport({
      role,
      uid,
      email,
      pageSize,
      preferCachedSnapshotOnly: preferCachedOnly || !isOnline,
      offlineFallback: {
        parties,
        products,
        productCosts,
        invoices,
        ledgerEntries,
        expenses,
        staffUsers,
      },
      onProgress: (state) => setProgress(state),
    });

    setLastBundle(res.bundle);
    return { bundle: res.bundle, durationMs: res.durationMs };
  };

  const handleFetchSnapshotOnly = async () => {
    setExportError(null);
    setIsExporting(true);
    try {
      const start = Date.now();
      const { bundle } = await ensureSnapshot(true);
      setLastSummary({
        actionLabel: 'Read-Only Snapshot Loaded',
        filenames: [],
        totalBytes: 0,
        totalDocs: bundle.counts.totalDocuments,
        durationMs: Date.now() - start,
        checksum: bundle.sha256Checksum,
        sourceMode: bundle.sourceMode,
        warnings: bundle.warnings,
      });
    } catch (err) {
      setProgress((prev) => ({
        ...prev,
        phase: 'error',
        currentLabel: 'Export snapshot failed',
      }));
      setExportError(err instanceof Error ? err.message : 'Unable to read database snapshot.');
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportJson = async () => {
    setExportError(null);
    setIsExporting(true);
    const start = Date.now();
    try {
      const { bundle } = await ensureSnapshot(false);
      const { filename, bytes } = await downloadOwnerJsonExport(bundle);
      setLastSummary({
        actionLabel: 'Complete JSON Backup Exported',
        filenames: [filename],
        totalBytes: bytes,
        totalDocs: bundle.counts.totalDocuments,
        durationMs: Date.now() - start,
        checksum: bundle.sha256Checksum,
        sourceMode: bundle.sourceMode,
        warnings: bundle.warnings,
      });
    } catch (err) {
      setProgress((prev) => ({ ...prev, phase: 'error', currentLabel: 'JSON export failed' }));
      setExportError(err instanceof Error ? err.message : 'Failed to export JSON backup.');
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportSingleCsv = async (dataset: CsvDatasetKey) => {
    setExportError(null);
    setIsExporting(true);
    const start = Date.now();
    try {
      const { bundle } = await ensureSnapshot(false);
      const { filename, bytes, rowCount } = await downloadOwnerCsvExport(dataset, bundle);
      setLastSummary({
        actionLabel: `CSV Export Completed (${dataset})`,
        filenames: [filename],
        totalBytes: bytes,
        totalDocs: rowCount,
        durationMs: Date.now() - start,
        checksum: bundle.sha256Checksum,
        sourceMode: bundle.sourceMode,
        warnings: bundle.warnings,
      });
    } catch (err) {
      setProgress((prev) => ({ ...prev, phase: 'error', currentLabel: 'CSV export failed' }));
      setExportError(err instanceof Error ? err.message : 'Failed to export CSV file.');
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportAllCsvs = async () => {
    setExportError(null);
    setIsExporting(true);
    const start = Date.now();
    try {
      const { bundle } = await ensureSnapshot(false);
      const filenames: string[] = [];
      let totalBytes = 0;

      for (let i = 0; i < CSV_DATASET_CATALOG.length; i++) {
        const entry = CSV_DATASET_CATALOG[i];
        setProgress({
          phase: 'assembling',
          currentCollection: 'finalizing',
          currentLabel: `Generating CSV ${i + 1}/${CSV_DATASET_CATALOG.length}: ${entry.label}`,
          completedSteps: i + 1,
          totalSteps: CSV_DATASET_CATALOG.length,
          processedDocs: bundle.counts.totalDocuments,
          pagesFetched: 1,
          percent: Math.round(((i + 1) / CSV_DATASET_CATALOG.length) * 100),
        });
        const res = await downloadOwnerCsvExport(entry.key, bundle);
        filenames.push(res.filename);
        totalBytes += res.bytes;
        // Brief pause helps browsers accept sequential file downloads cleanly
        if (i < CSV_DATASET_CATALOG.length - 1) {
          await new Promise((r) => setTimeout(r, 180));
        }
      }

      setProgress({
        phase: 'completed',
        currentCollection: 'finalizing',
        currentLabel: 'All 8 CSV files exported',
        completedSteps: CSV_DATASET_CATALOG.length,
        totalSteps: CSV_DATASET_CATALOG.length,
        processedDocs: bundle.counts.totalDocuments,
        pagesFetched: 1,
        percent: 100,
      });

      setLastSummary({
        actionLabel: 'All 8 CSV Datasets Exported',
        filenames,
        totalBytes,
        totalDocs: bundle.counts.totalDocuments,
        durationMs: Date.now() - start,
        checksum: bundle.sha256Checksum,
        sourceMode: bundle.sourceMode,
        warnings: bundle.warnings,
      });
    } catch (err) {
      setProgress((prev) => ({ ...prev, phase: 'error', currentLabel: 'Batch CSV export failed' }));
      setExportError(err instanceof Error ? err.message : 'Failed to export CSV batch.');
    } finally {
      setIsExporting(false);
    }
  };

  const handleVerifyFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setVerifying(true);
    setVerifiedFilename(file.name);
    try {
      const text = await file.text();
      const result = await verifyExportBundle(text);
      setVerification(result);
    } catch (err) {
      setVerification({
        valid: false,
        schemaVersion: null,
        exportedAt: null,
        checksumMatch: false,
        expectedChecksum: null,
        computedChecksum: '',
        counts: null,
        missingCollections: [],
        integrityWarnings: [],
        errors: [err instanceof Error ? err.message : 'Unable to read selected file.'],
      });
    } finally {
      setVerifying(false);
      e.target.value = '';
    }
  };

  const handleSourceCodeZip = async (mode: 'download' | 'share') => {
    setExportError(null);
    setSourceZipResult(null);
    setIsExportingSourceZip(true);
    try {
      const currentUser = auth.currentUser;
      if (!currentUser) {
        throw new Error('Please sign in with the Owner Google account to download source code.');
      }
      const idToken = await currentUser.getIdToken(true);
      const response = await fetch('/api/export/source-zip', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
      });
      if (!response.ok) {
        let errText = `Source export failed (HTTP ${response.status}).`;
        try {
          const errJson = (await response.json()) as { error?: string };
          if (errJson.error) errText = errJson.error;
        } catch {
          // ignore non-json body
        }
        throw new Error(errText);
      }

      const fileCount = Number(response.headers.get('X-Source-File-Count') || 0);
      const blob = await response.blob();
      const dateStr = new Date().toISOString().slice(0, 10);
      const filename = `yahya-business-hub-source-${dateStr}.zip`;

      if (mode === 'share' && typeof navigator !== 'undefined' && typeof File !== 'undefined') {
        const zipFile = new File([blob], filename, { type: 'application/zip' });
        const canShareFiles =
          typeof navigator.canShare === 'function' && navigator.canShare({ files: [zipFile] });
        if (canShareFiles) {
          await navigator.share({
            title: 'Yahya Business Hub Source Code',
            text: 'Clean application source code archive (no secrets or customer records).',
            files: [zipFile],
          });
          setSourceZipResult({
            filename,
            bytes: blob.size,
            fileCount,
            shared: true,
          });
          return;
        }
      }

      triggerBlobDownload([blob], filename, 'application/zip');
      setSourceZipResult({
        filename,
        bytes: blob.size,
        fileCount,
        shared: false,
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return;
      }
      setExportError(
        err instanceof Error ? err.message : 'Unable to export application source ZIP.'
      );
    } finally {
      setIsExportingSourceZip(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Read-Only Snapshot Controls */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Owner Data Export &amp; Portability Center
            </h2>
            <p className="text-xs text-slate-600 mt-1 max-w-2xl leading-relaxed">
              Strictly read-only paginated export across all 7 Firestore collections and local IndexedDB manufacturing/sync stores. Exports preserve document IDs, timestamps, nested invoice items, related records, and a SHA-256 integrity checksum for future import or restore.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              disabled={isExporting}
              onClick={() => void handleFetchSnapshotOnly()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isExporting ? 'animate-spin' : ''}`} />
              {lastBundle ? 'Refresh Snapshot' : 'Scan & Preview Counts'}
            </button>
          </div>
        </div>

        {/* Pagination & Source Options */}
        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-4 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-2 text-slate-700">
              <span className="font-medium">Pagination Page Size:</span>
              <select
                value={pageSize}
                disabled={isExporting}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setLastBundle(null);
                }}
                className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-900"
              >
                <option value={100}>100 docs / page (Low memory)</option>
                <option value={250}>250 docs / page (Recommended)</option>
                <option value={500}>500 docs / page (Fast)</option>
              </select>
            </label>

            <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={preferCachedOnly || !isOnline}
                disabled={!isOnline || isExporting}
                onChange={(e) => {
                  setPreferCachedOnly(e.target.checked);
                  setLastBundle(null);
                }}
                className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
              />
              <span>
                {isOnline
                  ? 'Use synced offline memory snapshot'
                  : 'Offline Mode active (exporting from local cache)'}
              </span>
            </label>
          </div>

          {lastBundle && (
            <div className="text-slate-500 font-mono tabular-nums">
              Snapshot ready: {lastBundle.counts.totalDocuments} docs ·{' '}
              {new Date(lastBundle.exportedAt).toLocaleTimeString()}
            </div>
          )}
        </div>
      </div>

      {/* Progress Bar */}
      {(isExporting || progress.phase !== 'idle') && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-900">{progress.currentLabel}</span>
            <span className="font-mono tabular-nums text-slate-600">
              {progress.percent}% · {progress.processedDocs} docs · {progress.pagesFetched} pages
            </span>
          </div>
          <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
            <div
              className={`h-full transition-all duration-150 ${
                progress.phase === 'error'
                  ? 'bg-red-600'
                  : progress.phase === 'completed'
                    ? 'bg-emerald-600'
                    : 'bg-amber-600'
              }`}
              style={{ width: `${progress.percent}%` }}
            />
          </div>
        </div>
      )}

      {/* Error Feedback */}
      {exportError && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-start gap-3 text-xs text-red-800">
          <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold text-red-900">Export Error</div>
            <p className="mt-0.5 leading-relaxed">{exportError}</p>
          </div>
        </div>
      )}

      {/* Completion Feedback */}
      {lastSummary && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 space-y-2 text-xs text-emerald-900">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>{lastSummary.actionLabel}</span>
            </div>
            <span className="font-mono tabular-nums text-emerald-800">
              {lastSummary.totalDocs} records
              {lastSummary.totalBytes > 0 ? ` · ${formatBytes(lastSummary.totalBytes)}` : ''} ·{' '}
              {lastSummary.durationMs} ms
            </span>
          </div>

          {lastSummary.filenames.length > 0 && (
            <div className="text-emerald-800">
              Downloaded: <span className="font-mono">{lastSummary.filenames.join(', ')}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 text-emerald-800 font-mono text-[11px]">
            <span>Source: {lastSummary.sourceMode}</span>
            <span>·</span>
            <span className="truncate max-w-full">SHA-256: {lastSummary.checksum}</span>
          </div>

          {lastSummary.warnings.length > 0 && (
            <ul className="mt-1 pt-2 border-t border-emerald-200 space-y-1 text-amber-900">
              {lastSummary.warnings.map((w, idx) => (
                <li key={idx}>Note: {w}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Separate JSON & CSV Export Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        {/* JSON Full Export */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                1. Full JSON Backup (Restore-Ready)
              </h3>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Complete machine-readable archive preserving document IDs, Firestore paths, ISO timestamps, nested invoice line items, relational summaries, manufacturing batches, and SHA-256 verification.
              </p>
            </div>
            <FileJson className="w-5 h-5 text-amber-600 shrink-0" />
          </div>

          <div className="pt-2 border-t border-slate-100 space-y-1.5 text-xs text-slate-600 tabular-nums">
            <div className="flex justify-between">
              <span>Firestore Collections</span>
              <span className="font-mono font-medium text-slate-900">7</span>
            </div>
            <div className="flex justify-between">
              <span>Local IndexedDB Stores</span>
              <span className="font-mono font-medium text-slate-900">2</span>
            </div>
            <div className="flex justify-between">
              <span>Nested Line Items</span>
              <span className="font-mono font-medium text-slate-900">Preserved</span>
            </div>
          </div>

          <button
            type="button"
            disabled={isExporting}
            onClick={() => void handleExportJson()}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            Export Complete JSON
          </button>
        </div>

        {/* CSV Exports Grid */}
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                2. Structured CSV Exports (Excel &amp; Google Sheets)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                UTF-8 BOM encoded CSV files with formula-injection protection and normalized invoice line items.
              </p>
            </div>
            <button
              type="button"
              disabled={isExporting}
              onClick={() => void handleExportAllCsvs()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-amber-600 rounded-lg hover:bg-amber-700 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Export All 8 CSVs
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {CSV_DATASET_CATALOG.map((ds) => (
              <div
                key={ds.key}
                className="p-3 border border-slate-200 rounded-lg flex items-center justify-between gap-3 hover:bg-slate-50"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900 truncate">
                    {ds.label}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate mt-0.5">
                    {ds.description}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isExporting}
                  onClick={() => void handleExportSingleCsv(ds.key)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-md hover:bg-slate-200 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  CSV
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Application Source Code ZIP Export */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              3. Application Source Code Archive (.zip)
            </h3>
            <p className="text-xs text-slate-600 mt-1 max-w-2xl leading-relaxed">
              Downloads the complete application source code (<span className="font-mono">src/</span>, <span className="font-mono">server/</span>, <span className="font-mono">tests/</span>, <span className="font-mono">public/</span>, <span className="font-mono">package.json</span>, Firestore rules &amp; blueprint, and <span className="font-mono">README.md</span>). Strictly excludes <span className="font-mono">.env</span>, API keys, <span className="font-mono">node_modules</span>, <span className="font-mono">dist</span>, and live customer/Firestore data.
            </p>
          </div>
          <FileArchive className="w-5 h-5 text-amber-600 shrink-0" />
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={isExportingSourceZip || !isOnline}
            onClick={() => void handleSourceCodeZip('download')}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            {isExportingSourceZip ? 'Packaging ZIP...' : 'Download Source Code ZIP'}
          </button>
          <button
            type="button"
            disabled={isExportingSourceZip || !isOnline}
            onClick={() => void handleSourceCodeZip('share')}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 disabled:opacity-50 whitespace-nowrap"
          >
            <Share2 className="w-4 h-4" />
            Share / Save ZIP on Mobile
          </button>
          {!isOnline && (
            <span className="text-xs text-amber-700">
              Internet connection required to package live workspace source files.
            </span>
          )}
        </div>

        {sourceZipResult && (
          <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium">
              {sourceZipResult.shared ? 'Shared' : 'Downloaded'}{' '}
              <span className="font-mono">{sourceZipResult.filename}</span>
            </span>
            <span className="font-mono tabular-nums">
              {sourceZipResult.fileCount} files · {formatBytes(sourceZipResult.bytes)}
            </span>
          </div>
        )}
      </div>

      {/* Inspected Database Structure Inventory */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Inspected Database &amp; Local Store Inventory
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Verified collections from Firestore rules and codebase (0 subcollections present).
            </p>
          </div>
          <Database className="w-4 h-4 text-slate-500 shrink-0" />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <th className="py-2.5 px-4 font-medium">Dataset</th>
                <th className="py-2.5 px-4 font-medium">Storage &amp; Path</th>
                <th className="py-2.5 px-4 font-medium">Nested / Linked Data</th>
                <th className="py-2.5 px-4 font-medium">Access</th>
                <th className="py-2.5 px-4 font-medium text-right">Records</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {FIRESTORE_COLLECTION_INVENTORY.map((item) => (
                <tr key={item.key} className="hover:bg-slate-50">
                  <td className="py-2.5 px-4 font-medium text-slate-900">{item.label}</td>
                  <td className="py-2.5 px-4 font-mono text-slate-600">
                    <div>{item.path}</div>
                    <div className="text-[11px] text-slate-400">
                      {item.storage} · Subcollections: None
                    </div>
                  </td>
                  <td className="py-2.5 px-4 text-slate-600">{item.includesNested}</td>
                  <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap">
                    {item.ownerOnly ? 'Owner Only' : 'Staff (Owner Export)'}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                    {item.key === 'production_batches' && !lastBundle
                      ? 'On Export'
                      : liveCountsMap[item.key] ?? 0}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Dry-Run Backup Integrity Verifier */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Verify Export Integrity (Read-Only Restore Readiness Check)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Select any previously exported JSON file to verify its SHA-256 checksum, schema completeness, and relational links without writing to Firestore.
            </p>
          </div>
          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={(e) => void handleVerifyFileChange(e)}
              className="hidden"
            />
            <button
              type="button"
              disabled={verifying}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 disabled:opacity-50 whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              {verifying ? 'Verifying...' : 'Select JSON Export to Verify'}
            </button>
          </div>
        </div>

        {verification && (
          <div
            className={`p-4 rounded-lg border text-xs space-y-2 ${
              verification.valid
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-red-50 border-red-200 text-red-900'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>
                  {verifiedFilename}:{' '}
                  {verification.valid
                    ? 'Verified Complete & Restore-Ready'
                    : 'Verification Failed'}
                </span>
              </div>
              <span className="font-mono">
                Schema v{verification.schemaVersion || '?'} · Checksum{' '}
                {verification.checksumMatch ? 'MATCH' : 'MISMATCH'}
              </span>
            </div>

            {verification.counts && (
              <div className="font-mono tabular-nums text-[11px] flex flex-wrap gap-x-4 gap-y-1">
                <span>Parties: {verification.counts.parties}</span>
                <span>Products: {verification.counts.products}</span>
                <span>Costs: {verification.counts.product_costs}</span>
                <span>Invoices: {verification.counts.invoices}</span>
                <span>Items: {verification.counts.invoice_items}</span>
                <span>Ledger: {verification.counts.ledger_entries}</span>
                <span>Expenses: {verification.counts.expenses}</span>
                <span>Manufacturing: {verification.counts.production_batches}</span>
                <span>Users: {verification.counts.users}</span>
              </div>
            )}

            {verification.errors.length > 0 && (
              <ul className="list-disc list-inside space-y-0.5 text-red-800">
                {verification.errors.map((err, i) => (
                  <li key={i}>{err}</li>
                ))}
              </ul>
            )}

            {verification.integrityWarnings.length > 0 && (
              <ul className="list-disc list-inside space-y-0.5 text-amber-900">
                {verification.integrityWarnings.map((warn, i) => (
                  <li key={i}>{warn}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
