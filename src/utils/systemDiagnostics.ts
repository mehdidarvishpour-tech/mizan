import { SQL_COLLECTION_TABLES } from '../../shared/sqlSchema';
import type { StoreState, ViewTab } from '../types/store';
import { loadBackupHistory } from './backupDestinations';
import { formatDecimal, formatNumber, toPersianDigits } from './format';
import { getPendingOfflineCount } from './offlineSales';

const DIAGNOSTIC_LOGS_KEY = 'mizan_diagnostic_logs_v1';
const SAVE_HISTORY_KEY = 'mizan_save_history_v1';
const TABLE_SAVE_LOGS_KEY = 'mizan_table_save_logs_v1';
const TABLE_LAST_SAVED_KEY = 'mizan_table_last_saved_v1';
const MAIN_STORAGE_KEY = 'mizan_store_accounting_v1';
const MAX_LOGS = 60;
const MAX_SAVE_HISTORY = 25;
const MAX_TABLE_SAVE_LOGS = 180;
/** Conservative browser localStorage limit (UTF-16 ~5MB) */
export const ESTIMATED_STORAGE_QUOTA_BYTES = 5 * 1024 * 1024;

export type DiagnosticSeverity = 'critical' | 'warning' | 'info' | 'ok';
export type DiagnosticCategory = 'storage' | 'performance' | 'errors' | 'integrity' | 'backup';

export interface DiagnosticLogEntry {
  id: string;
  timestamp: string;
  level: 'error' | 'warning' | 'info';
  source: 'runtime' | 'promise' | 'storage' | 'performance' | 'backup' | 'ui';
  message: string;
  detail?: string;
}

export interface SaveSample {
  timestamp: string;
  durationMs: number;
  bytes: number;
  ok: boolean;
  error?: string;
}

export type SaveDestination = 'localStorage' | 'sql' | 'firestore';

export interface TableSaveLogEntry {
  id: string;
  timestamp: string;
  collectionKey: string;
  tableName: string;
  labelFa: string;
  operation: 'upsert' | 'delete' | 'sync' | 'snapshot';
  destination: SaveDestination;
  changedCount: number;
  recordCount: number;
  bytes: number;
  operator?: string;
}

export interface TableLastSaveMeta {
  lastLocalAt?: string;
  lastSqlAt?: string;
  lastFirestoreAt?: string;
  lastOperation?: TableSaveLogEntry['operation'];
  lastOperator?: string;
  totalSaves: number;
}

export interface RuntimeTelemetrySnapshot {
  logs: DiagnosticLogEntry[];
  saveHistory: SaveSample[];
  lastSaveAt: string | null;
  lastSaveDurationMs: number;
  lastSaveBytes: number;
  lastSaveError: string | null;
  consecutiveSaveFailures: number;
  errorCount: number;
  slowSaveCount: number;
}

export interface StorageBreakdownItem {
  key: string;
  label: string;
  bytes: number;
  recordCount: number;
  percentOfState: number;
}

export interface DiagnosticIssue {
  id: string;
  severity: DiagnosticSeverity;
  category: DiagnosticCategory;
  title: string;
  cause: string;
  solution: string;
  metric?: string;
  action?: {
    label: string;
    kind: 'navigate' | 'sync_vouchers' | 'open_backup' | 'test_storage' | 'clear_logs' | 'export_report';
    targetTab?: ViewTab;
  };
}

export interface IntegrityStats {
  unbalancedVouchers: number;
  hiddenVouchers: number;
  invoicesMissingVoucher: number;
  transactionsMissingVoucher: number;
  danglingVoucherRefs: number;
  invoicesMissingContact: number;
  productsMissingWarehouse: number;
  negativeStockProducts: number;
  belowCostProducts: number;
  duplicateInvoiceNumbers: number;
  duplicateVoucherNumbers: number;
  duplicateInventoryVoucherNumbers: number;
  duplicateTransferNumbers: number;
  duplicateAccountCodes: number;
  largeBase64Items: number;
  totalIssues: number;
}

export interface SystemDiagnosticReport {
  generatedAt: string;
  score: number;
  statusLabel: string;
  statusTone: 'emerald' | 'amber' | 'rose';
  storage: {
    available: boolean;
    mainStateBytes: number;
    totalLocalStorageBytes: number;
    quotaBytes: number;
    usagePercent: number;
    otherKeysBytes: number;
    otherKeyCount: number;
    pendingOfflineCount: number;
    breakdown: StorageBreakdownItem[];
  };
  performance: {
    lastSaveDurationMs: number;
    avgSaveDurationMs: number;
    slowSaveCount: number;
    totalRecords: number;
    jsHeapUsedMB: number | null;
    jsHeapLimitMB: number | null;
    online: boolean;
    hardwareConcurrency: number | null;
    connectionType: string | null;
    serviceWorkerSupported: boolean;
    serviceWorkerControlled: boolean;
  };
  integrity: IntegrityStats;
  backup: {
    lastBackupAt: string | null;
    daysSinceBackup: number | null;
    googleDriveEnabled: boolean;
    dropboxEnabled: boolean;
    googleDriveReady: boolean;
    dropboxReady: boolean;
  };
  issues: DiagnosticIssue[];
  logs: DiagnosticLogEntry[];
  saveHistory: SaveSample[];
}

export interface BenchmarkResult {
  ranAt: string;
  storageWriteReadOk: boolean;
  storageWriteReadError?: string;
  serializeMs: number;
  storageRoundtripMs: number;
  integrityScanMs: number;
  payloadBytes: number;
}

// ---------- In-memory runtime store + localStorage ring buffer ----------

let listeners: Set<() => void> = new Set();
let initialized = false;
let lastSaveAt: string | null = null;
let lastSaveDurationMs = 0;
let lastSaveBytes = 0;
let lastSaveError: string | null = null;
let consecutiveSaveFailures = 0;

function readJsonArray<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeJsonSafe(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Do not recurse into save error tracking
  }
}

let logsCache: DiagnosticLogEntry[] = readJsonArray<DiagnosticLogEntry>(DIAGNOSTIC_LOGS_KEY);
let saveHistoryCache: SaveSample[] = readJsonArray<SaveSample>(SAVE_HISTORY_KEY);
let tableSaveLogsCache: TableSaveLogEntry[] = readJsonArray<TableSaveLogEntry>(TABLE_SAVE_LOGS_KEY);
let tableLastSavedCache: Record<string, TableLastSaveMeta> = (() => {
  try {
    const raw = localStorage.getItem(TABLE_LAST_SAVED_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, TableLastSaveMeta>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
})();

// Hydrate last save metrics from history
if (saveHistoryCache.length > 0) {
  const latest = saveHistoryCache[0];
  lastSaveAt = latest.ok ? latest.timestamp : null;
  lastSaveDurationMs = latest.durationMs;
  lastSaveBytes = latest.bytes;
  lastSaveError = latest.ok ? null : latest.error ?? 'خطا در ذخیره‌سازی';
}

function emit(): void {
  listeners.forEach((cb) => {
    try {
      cb();
    } catch {
      // ignore listener errors
    }
  });
}

export function subscribeDiagnostics(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function appendDiagnosticLog(entry: Omit<DiagnosticLogEntry, 'id' | 'timestamp'>): void {
  const next: DiagnosticLogEntry = {
    id: `dlg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    ...entry,
  };
  // Deduplicate identical consecutive messages within 4 seconds
  const head = logsCache[0];
  if (
    head &&
    head.message === next.message &&
    head.source === next.source &&
    Date.now() - new Date(head.timestamp).getTime() < 4000
  ) {
    return;
  }
  logsCache = [next, ...logsCache].slice(0, MAX_LOGS);
  writeJsonSafe(DIAGNOSTIC_LOGS_KEY, logsCache);
  emit();
}

export function recordSaveSuccess(durationMs: number, bytes: number): void {
  const roundedMs = Math.round(durationMs * 10) / 10;
  const now = new Date().toISOString();
  lastSaveAt = now;
  lastSaveDurationMs = roundedMs;
  lastSaveBytes = bytes;
  lastSaveError = null;
  consecutiveSaveFailures = 0;

  saveHistoryCache = [
    { timestamp: now, durationMs: roundedMs, bytes, ok: true },
    ...saveHistoryCache,
  ].slice(0, MAX_SAVE_HISTORY);
  writeJsonSafe(SAVE_HISTORY_KEY, saveHistoryCache);

  if (roundedMs >= 80) {
    appendDiagnosticLog({
      level: 'warning',
      source: 'performance',
      message: `ذخیره‌سازی اطلاعات کند انجام شد (${toPersianDigits(roundedMs)} میلی‌ثانیه)`,
      detail: `حجم داده ذخیره‌شده: ${formatBytesFa(bytes)}`,
    });
  } else {
    emit();
  }
}

export function recordSaveFailure(err: unknown, durationMs: number, bytes: number): void {
  const now = new Date().toISOString();
  const rawName = err instanceof Error ? err.name : 'Error';
  const rawMsg = err instanceof Error ? err.message : String(err);
  const friendly =
    rawName === 'QuotaExceededError' || rawMsg.toLowerCase().includes('quota')
      ? 'حافظه مرورگر (localStorage) پر شده است'
      : rawName === 'SecurityError'
        ? 'دسترسی به حافظه مرورگر مسدود شده است (حالت ناشناس یا تنظیمات حریم خصوصی)'
        : rawMsg || 'خطای نامشخص در ذخیره‌سازی';

  lastSaveDurationMs = Math.round(durationMs * 10) / 10;
  lastSaveBytes = bytes;
  lastSaveError = friendly;
  consecutiveSaveFailures += 1;

  saveHistoryCache = [
    { timestamp: now, durationMs: lastSaveDurationMs, bytes, ok: false, error: friendly },
    ...saveHistoryCache,
  ].slice(0, MAX_SAVE_HISTORY);
  writeJsonSafe(SAVE_HISTORY_KEY, saveHistoryCache);

  appendDiagnosticLog({
    level: 'error',
    source: 'storage',
    message: `عدم ذخیره اطلاعات: ${friendly}`,
    detail: `${rawName}: ${rawMsg} | حجم تلاش‌شده: ${formatBytesFa(bytes)}`,
  });
}

export function recordTableSavesBatch(
  entries: Array<{
    collectionKey: string;
    operation: TableSaveLogEntry['operation'];
    destination: SaveDestination;
    changedCount: number;
    recordCount: number;
    bytes: number;
    operator?: string;
  }>
): void {
  if (entries.length === 0) return;
  const now = new Date().toISOString();
  const defByKey = new Map(SQL_COLLECTION_TABLES.map((t) => [t.collectionKey as string, t]));
  const created: TableSaveLogEntry[] = [];

  for (const e of entries) {
    const def = defByKey.get(e.collectionKey);
    const tableName = def?.tableName ?? `mizan_${e.collectionKey}`;
    const labelFa = def?.labelFa ?? e.collectionKey;
    created.push({
      id: `tsl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: now,
      collectionKey: e.collectionKey,
      tableName,
      labelFa,
      operation: e.operation,
      destination: e.destination,
      changedCount: e.changedCount,
      recordCount: e.recordCount,
      bytes: e.bytes,
      operator: e.operator,
    });
    const prevMeta = tableLastSavedCache[e.collectionKey] ?? { totalSaves: 0 };
    tableLastSavedCache[e.collectionKey] = {
      ...prevMeta,
      lastLocalAt: e.destination === 'localStorage' ? now : prevMeta.lastLocalAt,
      lastSqlAt: e.destination === 'sql' ? now : prevMeta.lastSqlAt,
      lastFirestoreAt: e.destination === 'firestore' ? now : prevMeta.lastFirestoreAt,
      lastOperation: e.operation,
      lastOperator: e.operator || prevMeta.lastOperator,
      totalSaves: (prevMeta.totalSaves || 0) + 1,
    };
  }

  tableSaveLogsCache = [...created, ...tableSaveLogsCache].slice(0, MAX_TABLE_SAVE_LOGS);
  writeJsonSafe(TABLE_SAVE_LOGS_KEY, tableSaveLogsCache);
  writeJsonSafe(TABLE_LAST_SAVED_KEY, tableLastSavedCache);
  emit();
}

export function getTableSaveLogsSnapshot(): {
  logs: TableSaveLogEntry[];
  lastSavedByTable: Record<string, TableLastSaveMeta>;
} {
  return {
    logs: tableSaveLogsCache,
    lastSavedByTable: { ...tableLastSavedCache },
  };
}

export function clearTableSaveLogs(): void {
  tableSaveLogsCache = [];
  writeJsonSafe(TABLE_SAVE_LOGS_KEY, []);
  emit();
}

export function clearDiagnosticLogs(): void {
  logsCache = [];
  saveHistoryCache = [];
  lastSaveError = null;
  consecutiveSaveFailures = 0;
  writeJsonSafe(DIAGNOSTIC_LOGS_KEY, []);
  writeJsonSafe(SAVE_HISTORY_KEY, []);
  emit();
}

export function initGlobalErrorCapture(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  window.addEventListener('error', (event) => {
    const msg = event.message || 'خطای اجرایی نامشخص';
    // Ignore noisy benign ResizeObserver or Vite dev WebSocket warnings
    if (msg.includes('ResizeObserver loop')) return;
    if (msg.toLowerCase().includes('websocket closed without opened')) return;
    const loc = event.filename
      ? `${event.filename.split('/').pop()}:${event.lineno ?? 0}`
      : undefined;
    appendDiagnosticLog({
      level: 'error',
      source: 'runtime',
      message: msg,
      detail: [loc, event.error?.stack?.split('\n').slice(0, 3).join(' | ')].filter(Boolean).join(' — '),
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const msg =
      reason instanceof Error ? reason.message : typeof reason === 'string' ? reason : 'خطای Promise مدیریت‌نشده';
    if (msg.toLowerCase().includes('websocket closed without opened')) return;
    appendDiagnosticLog({
      level: 'error',
      source: 'promise',
      message: msg,
      detail: reason instanceof Error ? reason.stack?.split('\n').slice(0, 3).join(' | ') : undefined,
    });
  });
}

export function getRuntimeSnapshot(): RuntimeTelemetrySnapshot {
  const errorCount = logsCache.filter((l) => l.level === 'error').length;
  const slowSaveCount = saveHistoryCache.filter((s) => s.ok && s.durationMs >= 50).length;
  return {
    logs: logsCache,
    saveHistory: saveHistoryCache,
    lastSaveAt,
    lastSaveDurationMs,
    lastSaveBytes,
    lastSaveError,
    consecutiveSaveFailures,
    errorCount,
    slowSaveCount,
  };
}

// ---------- Formatting Helpers ----------

export function formatBytesFa(bytes: number): string {
  if (bytes < 1024) return `${formatNumber(bytes)} بایت`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${formatDecimal(kb, kb >= 100 ? 0 : 1)} کیلوبایت`;
  const mb = kb / 1024;
  return `${formatDecimal(mb, 2)} مگابایت`;
}

function estimateUtf16Bytes(str: string): number {
  return str.length * 2;
}

function checkStorageAvailable(): boolean {
  try {
    const probeKey = '__mizan_probe__';
    localStorage.setItem(probeKey, '1');
    localStorage.removeItem(probeKey);
    return true;
  } catch {
    return false;
  }
}

export function runDiagnosticsBenchmark(state: StoreState): BenchmarkResult {
  const ranAt = new Date().toISOString();
  const t0 = performance.now();
  const serialized = JSON.stringify(state);
  const t1 = performance.now();
  const payloadBytes = estimateUtf16Bytes(serialized);

  let storageWriteReadOk = false;
  let storageWriteReadError: string | undefined;
  const probeKey = '__mizan_diag_probe__';
  const t2 = performance.now();
  try {
    // Write a representative 64KB chunk or full small payload to test quota safely
    const testPayload = 'X'.repeat(Math.min(32768, Math.max(1024, Math.floor(serialized.length / 8))));
    localStorage.setItem(probeKey, testPayload);
    const readBack = localStorage.getItem(probeKey);
    localStorage.removeItem(probeKey);
    storageWriteReadOk = readBack === testPayload;
    if (!storageWriteReadOk) storageWriteReadError = 'مقدار خوانده‌شده با مقدار نوشته‌شده مطابقت ندارد.';
  } catch (err) {
    storageWriteReadOk = false;
    storageWriteReadError =
      err instanceof Error ? `${err.name}: ${err.message}` : 'امکان نوشتن در حافظه مرورگر وجود ندارد.';
    try {
      localStorage.removeItem(probeKey);
    } catch {
      // ignore
    }
  }
  const t3 = performance.now();
  computeIntegrityStats(state);
  const t4 = performance.now();

  if (!storageWriteReadOk) {
    appendDiagnosticLog({
      level: 'error',
      source: 'storage',
      message: 'تست زنده نوشتن و خواندن در حافظه مرورگر ناموفق بود',
      detail: storageWriteReadError,
    });
  }

  return {
    ranAt,
    storageWriteReadOk,
    storageWriteReadError,
    serializeMs: Math.round((t1 - t0) * 10) / 10,
    storageRoundtripMs: Math.round((t3 - t2) * 10) / 10,
    integrityScanMs: Math.round((t4 - t3) * 10) / 10,
    payloadBytes,
  };
}

function findDuplicateCount(values: string[]): number {
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const raw of values) {
    const k = raw.trim();
    if (!k) continue;
    if (seen.has(k)) dup.add(k);
    else seen.add(k);
  }
  return dup.size;
}

function computeIntegrityStats(state: StoreState): IntegrityStats {
  const voucherIds = new Set(state.journalVouchers.map((v) => v.id));
  const contactIds = new Set(state.contacts.map((c) => c.id));
  const warehouseIds = new Set(state.warehouses.map((w) => w.id));

  const unbalancedVouchers = state.journalVouchers.filter(
    (v) => !v.isHidden && (!v.isBalanced || v.totalDebit !== v.totalCredit)
  ).length;
  const hiddenVouchers = state.journalVouchers.filter((v) => v.isHidden).length;

  const invoicesMissingVoucher = state.invoices.filter(
    (inv) => !state.journalVouchers.some((v) => v.linkedInvoiceId === inv.id)
  ).length;

  const transactionsMissingVoucher = state.transactions.filter(
    (tx) =>
      !tx.linkedInvoiceId &&
      !state.journalVouchers.some((v) => v.linkedTransactionId === tx.id)
  ).length;

  const danglingVoucherRefs =
    state.invoices.filter((i) => i.journalVoucherId && !voucherIds.has(i.journalVoucherId)).length +
    state.transactions.filter((t) => t.journalVoucherId && !voucherIds.has(t.journalVoucherId)).length +
    state.checks.filter((c) => c.journalVoucherId && !voucherIds.has(c.journalVoucherId)).length;

  const invoicesMissingContact = state.invoices.filter(
    (i) => i.contactId && !contactIds.has(i.contactId)
  ).length;

  const warehouseRefs = new Set<string>();
  for (const w of state.warehouses) {
    warehouseRefs.add(w.id);
    if (w.code) warehouseRefs.add(w.code);
    if (w.name) warehouseRefs.add(w.name);
  }
  const productsMissingWarehouse = state.products.filter((p) => {
    if (p.warehouseNumber && !warehouseRefs.has(p.warehouseNumber.trim())) return true;
    if (p.locationStock) {
      for (const key of Object.keys(p.locationStock)) {
        const wId = key.split('::')[0];
        if (wId && !warehouseIds.has(wId)) return true;
      }
    }
    return false;
  }).length;

  const negativeStockProducts = state.products.filter((p) => p.stock < 0).length;
  const belowCostProducts = state.products.filter(
    (p) => p.salePrice > 0 && p.purchasePrice > 0 && p.salePrice < p.purchasePrice
  ).length;

  const duplicateInvoiceNumbers = findDuplicateCount(state.invoices.map((i) => i.invoiceNumber));
  const duplicateVoucherNumbers = findDuplicateCount(
    state.journalVouchers.filter((v) => !v.isHidden).map((v) => v.voucherNumber)
  );
  const duplicateInventoryVoucherNumbers = findDuplicateCount(
    (state.inventoryVouchers ?? []).map((v) => v.voucherNumber)
  );
  const duplicateTransferNumbers = findDuplicateCount(
    (state.warehouseTransfers ?? []).map((t) => t.transferNumber)
  );
  const duplicateAccountCodes = findDuplicateCount(state.accounts.map((a) => a.code));

  const largeBase64Items = state.products.filter(
    (p) => p.imageUrl && p.imageUrl.startsWith('data:') && p.imageUrl.length > 50_000
  ).length;

  const totalIssues =
    unbalancedVouchers +
    invoicesMissingVoucher +
    transactionsMissingVoucher +
    danglingVoucherRefs +
    invoicesMissingContact +
    productsMissingWarehouse +
    negativeStockProducts +
    belowCostProducts +
    duplicateInvoiceNumbers +
    duplicateVoucherNumbers +
    duplicateInventoryVoucherNumbers +
    duplicateTransferNumbers +
    duplicateAccountCodes +
    largeBase64Items;

  return {
    unbalancedVouchers,
    hiddenVouchers,
    invoicesMissingVoucher,
    transactionsMissingVoucher,
    danglingVoucherRefs,
    invoicesMissingContact,
    productsMissingWarehouse,
    negativeStockProducts,
    belowCostProducts,
    duplicateInvoiceNumbers,
    duplicateVoucherNumbers,
    duplicateInventoryVoucherNumbers,
    duplicateTransferNumbers,
    duplicateAccountCodes,
    largeBase64Items,
    totalIssues,
  };
}

export function runSystemDiagnostics(state: StoreState): SystemDiagnosticReport {
  const runtime = getRuntimeSnapshot();
  const storageAvailable = checkStorageAvailable();

  // Measure real localStorage footprint
  let totalLocalStorageBytes = 0;
  let mainStateBytes = 0;
  let otherKeyCount = 0;
  if (storageAvailable) {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      const val = localStorage.getItem(k) ?? '';
      const bytes = estimateUtf16Bytes(k + val);
      totalLocalStorageBytes += bytes;
      if (k === MAIN_STORAGE_KEY) {
        mainStateBytes = bytes;
      } else {
        otherKeyCount += 1;
      }
    }
  }
  const otherKeysBytes = Math.max(0, totalLocalStorageBytes - mainStateBytes);
  const usagePercent = Math.min(100, (totalLocalStorageBytes / ESTIMATED_STORAGE_QUOTA_BYTES) * 100);

  // Measure collection sizes
  const collectionSpecs: { key: keyof StoreState; label: string }[] = [
    { key: 'journalVouchers', label: 'اسناد حسابداری' },
    { key: 'invoices', label: 'فاکتورهای فروش و خرید' },
    { key: 'transactions', label: 'دریافت و پرداخت (خزانه)' },
    { key: 'products', label: 'کالاها و خدمات' },
    { key: 'stockMovements', label: 'کاردکس و گردش انبار' },
    { key: 'contacts', label: 'اشخاص و طرف‌حساب‌ها' },
    { key: 'checks', label: 'چک‌ها و اسناد' },
    { key: 'accounts', label: 'کدینگ حسابداری' },
    { key: 'cashierShifts', label: 'شیفت‌های صندوقدار' },
    { key: 'warehouseTransfers', label: 'انتقال بین انبارها' },
    { key: 'settings', label: 'تنظیمات و لوگو' },
  ];

  const rawBreakdown = collectionSpecs.map((spec) => {
    const val = state[spec.key];
    let bytes = 0;
    try {
      bytes = estimateUtf16Bytes(JSON.stringify(val ?? ''));
    } catch {
      bytes = 0;
    }
    const recordCount = Array.isArray(val) ? val.length : 1;
    return { key: String(spec.key), label: spec.label, bytes, recordCount };
  });
  const totalMeasured = rawBreakdown.reduce((s, r) => s + r.bytes, 0) || 1;
  const breakdown: StorageBreakdownItem[] = rawBreakdown
    .map((r) => ({
      ...r,
      percentOfState: (r.bytes / totalMeasured) * 100,
    }))
    .sort((a, b) => b.bytes - a.bytes);

  const pendingOfflineCount = getPendingOfflineCount();

  // Performance metrics
  const okSaves = runtime.saveHistory.filter((s) => s.ok);
  const avgSaveDurationMs =
    okSaves.length > 0
      ? Math.round((okSaves.reduce((s, x) => s + x.durationMs, 0) / okSaves.length) * 10) / 10
      : runtime.lastSaveDurationMs;

  const perfAny = performance as Performance & {
    memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number };
  };
  const jsHeapUsedMB = perfAny?.memory ? Math.round((perfAny.memory.usedJSHeapSize / 1048576) * 10) / 10 : null;
  const jsHeapLimitMB = perfAny?.memory ? Math.round(perfAny.memory.jsHeapSizeLimit / 1048576) : null;

  const navAny = navigator as Navigator & {
    connection?: { effectiveType?: string };
  };
  const totalRecords =
    state.invoices.length +
    state.journalVouchers.length +
    state.transactions.length +
    state.products.length +
    state.contacts.length +
    state.stockMovements.length +
    state.checks.length;

  // Integrity metrics
  const integrity = computeIntegrityStats(state);

  // Backup status (real history from backupDestinations)
  const backupHistory = loadBackupHistory();
  const lastBackupAt = backupHistory.length > 0 ? backupHistory[0].createdAt : null;
  const daysSinceBackup = lastBackupAt
    ? Math.max(0, Math.floor((Date.now() - new Date(lastBackupAt).getTime()) / 86_400_000))
    : null;
  const backupCfg = state.settings.backupSettings;
  const googleDriveEnabled = Boolean(backupCfg?.googleDriveEnabled);
  const dropboxEnabled = Boolean(backupCfg?.dropboxEnabled);
  const googleDriveReady =
    googleDriveEnabled && Boolean(backupCfg?.googleDriveFolderName?.trim());
  const dropboxReady =
    dropboxEnabled && Boolean(backupCfg?.dropboxFolderPath?.trim());

  // ==================== BUILD ROOT-CAUSE FINDINGS ====================
  const issues: DiagnosticIssue[] = [];
  let score = 100;

  if (!storageAvailable) {
    score -= 40;
    issues.push({
      id: 'storage-unavailable',
      severity: 'critical',
      category: 'storage',
      title: 'حافظه مرورگر برای ذخیره اطلاعات در دسترس نیست',
      cause: 'مرورگر در حالت ناشناس (Incognito) قرار دارد، ذخیره محلی مسدود شده یا افزونه‌ای دسترسی به localStorage را بسته است.',
      solution: 'حالت ناشناس را ببندید، تنظیمات کوکی و ذخیره سایت را مجاز کنید و پیش از بستن صفحه یک فایل پشتیبان دانلود کنید.',
      action: { label: 'دریافت فایل پشتیبان', kind: 'open_backup' },
    });
  }

  if (runtime.lastSaveError || runtime.consecutiveSaveFailures > 0) {
    score -= 35;
    issues.push({
      id: 'save-failed',
      severity: 'critical',
      category: 'storage',
      title: 'خطا در ذخیره خودکار اطلاعات ثبت شده است',
      cause: runtime.lastSaveError ?? 'نوشتن داده‌های جدید در حافظه مرورگر با خطا مواجه شده است.',
      solution: 'بلافاصله فایل پشتیبان JSON دانلود کنید، فایل‌های اضافی یا لوگوهای حجیم را سبک کرده و حافظه مرورگر را بررسی کنید.',
      metric: `${toPersianDigits(runtime.consecutiveSaveFailures)} خطای متوالی`,
      action: { label: 'پشتیبان‌گیری فوری', kind: 'open_backup' },
    });
  }

  if (usagePercent >= 85) {
    score -= 30;
    issues.push({
      id: 'storage-critical',
      severity: 'critical',
      category: 'storage',
      title: 'ظرفیت حافظه مرورگر تقریباً پر شده است (خطر عدم ذخیره)',
      cause: `مصرف فعلی ${formatBytesFa(totalLocalStorageBytes)} (${toPersianDigits(usagePercent.toFixed(1))}٪) نزدیک به سقف حدود ۵ مگابایت مرورگر است.`,
      solution: 'فایل پشتیبان بگیرید، تصاویر/لوگوی حجیم را حذف کنید یا اسناد قدیمی آرشیوشده را پس از بک‌آپ سبک‌سازی نمایید.',
      metric: `${toPersianDigits(usagePercent.toFixed(1))}٪`,
      action: { label: 'پشتیبان‌گیری', kind: 'open_backup' },
    });
  } else if (usagePercent >= 60) {
    score -= 12;
    issues.push({
      id: 'storage-warning',
      severity: 'warning',
      category: 'storage',
      title: 'مصرف حافظه مرورگر از ۶۰ درصد فراتر رفته است',
      cause: `حجم فعلی داده‌ها ${formatBytesFa(totalLocalStorageBytes)} است که در ادامه می‌تواند باعث کندی یا توقف ذخیره شود.`,
      solution: 'به‌صورت منظم پشتیبان بگیرید و رشد مجموعه «اسناد حسابداری» و «فاکتورها» را پایش کنید.',
      metric: `${toPersianDigits(usagePercent.toFixed(1))}٪`,
      action: { label: 'مدیریت پشتیبان', kind: 'open_backup' },
    });
  }

  if (runtime.errorCount > 0) {
    score -= Math.min(20, runtime.errorCount * 5);
    issues.push({
      id: 'runtime-errors',
      severity: runtime.errorCount >= 3 ? 'critical' : 'warning',
      category: 'errors',
      title: `${toPersianDigits(runtime.errorCount)} خطای اجرایی در سیستم ثبت شده است`,
      cause: 'ممکن است خطای جاوااسکریپت، اختلال شبکه در ارتباط ابری یا ورودی نامعتبر باعث بروز خطا شده باشد.',
      solution: 'در تب «گزارش خطاها» جزئیات فنی و زمان دقیق هر خطا را بررسی کرده و پس از رفع، لاگ را پاک‌سازی کنید.',
      metric: `${toPersianDigits(runtime.errorCount)} خطا`,
      action: { label: 'پاک‌سازی لاگ‌ها', kind: 'clear_logs' },
    });
  }

  if (avgSaveDurationMs >= 80 || runtime.slowSaveCount >= 3) {
    score -= 12;
    issues.push({
      id: 'slow-saves',
      severity: 'warning',
      category: 'performance',
      title: 'علت کندی احتمالی: زمان بالای ذخیره‌سازی داده‌ها',
      cause: `میانگین زمان تبدیل و ذخیره اطلاعات ${toPersianDigits(avgSaveDurationMs)} میلی‌ثانیه است که با افزایش حجم رکوردها یا لوگوی حجیم رخ می‌دهد.`,
      solution: 'در تب «ذخیره‌سازی و عملکرد» پرحجم‌ترین بخش را بررسی کنید، لوگوی باکیفیت پایین‌تر بارگذاری کنید و از باز نگه داشتن تب‌های سنگین بکاهید.',
      metric: `${toPersianDigits(avgSaveDurationMs)} ms`,
    });
  } else if (totalRecords > 5000) {
    score -= 6;
    issues.push({
      id: 'large-dataset',
      severity: 'info',
      category: 'performance',
      title: 'تعداد رکوردهای سیستم بالا رفته است',
      cause: `در حال حاضر ${toPersianDigits(totalRecords)} رکورد در مرورگر نگهداری می‌شود که ممکن است گزارش‌گیری و فیلترها را کندتر کند.`,
      solution: 'از فیلتر تاریخ کوتاه‌تر در گزارش‌ها استفاده کنید و به‌طور منظم پشتیبان دوره‌ای بگیرید.',
      metric: `${toPersianDigits(totalRecords)} رکورد`,
    });
  }

  if (integrity.largeBase64Items > 0) {
    score -= 8;
    issues.push({
      id: 'large-product-images',
      severity: 'warning',
      category: 'performance',
      title: `${toPersianDigits(integrity.largeBase64Items)} تصویر سنگین کالا درون حافظه مرورگر ذخیره شده است`,
      cause: 'ذخیره تصاویر حجیم به‌صورت Data URL درون کالاها، حجم هر بار ذخیره‌سازی را بالا برده و باعث کندی یا پر شدن حافظه می‌شود.',
      solution: 'در بخش کالاها تصاویر را با حجم کمتر از ۵۰ کیلوبایت فشرده یا با لینک سبک جایگزین کنید.',
      action: { label: 'رفتن به کالاها', kind: 'navigate', targetTab: 'inventory' },
    });
  }

  if (integrity.unbalancedVouchers > 0) {
    score -= 20;
    issues.push({
      id: 'unbalanced-vouchers',
      severity: 'critical',
      category: 'integrity',
      title: `${toPersianDigits(integrity.unbalancedVouchers)} سند حسابداری نامتراز است`,
      cause: 'جمع ستون بدهکار و بستانکار در این اسناد برابر نیست که تراز آزمایشی و دفاتر مالیاتی را دچار مغایرت می‌کند.',
      solution: 'در بخش دفتر اسناد حسابداری، اسناد نامتراز را ویرایش و تراز کنید.',
      action: { label: 'بررسی اسناد حسابداری', kind: 'navigate', targetTab: 'journal_vouchers' },
    });
  }

  if (integrity.invoicesMissingVoucher + integrity.transactionsMissingVoucher > 0) {
    score -= 10;
    issues.push({
      id: 'missing-vouchers',
      severity: 'warning',
      category: 'integrity',
      title: `${toPersianDigits(
        integrity.invoicesMissingVoucher + integrity.transactionsMissingVoucher
      )} عملیات فاقد سند حسابداری متصل است`,
      cause: 'ممکن است برخی فاکتورها یا تراکنش‌های خزانه پس از حذف دائم سند یا بازیابی ناقص بدون سند مانده باشند.',
      solution: 'با ابزار همگام‌سازی خودکار، اسناد حسابداری جامانده را یکجا تولید و متصل کنید.',
      action: { label: 'همگام‌سازی اسناد جامانده', kind: 'sync_vouchers' },
    });
  }

  if (integrity.danglingVoucherRefs > 0) {
    score -= 8;
    issues.push({
      id: 'dangling-refs',
      severity: 'warning',
      category: 'integrity',
      title: `${toPersianDigits(integrity.danglingVoucherRefs)} ارجاع شکسته به اسناد حذف‌شده شناسایی شد`,
      cause: 'برخی فاکتورها، چک‌ها یا سندهای خزانه به شناسه سندی اشاره دارند که دیگر وجود ندارد.',
      solution: 'همگام‌سازی اسناد جامانده را اجرا کنید تا پیوندها بازسازی شوند.',
      action: { label: 'بازسازی پیوندها', kind: 'sync_vouchers' },
    });
  }

  if (integrity.negativeStockProducts > 0) {
    score -= 6;
    issues.push({
      id: 'negative-stock',
      severity: 'warning',
      category: 'integrity',
      title: `${toPersianDigits(integrity.negativeStockProducts)} کالا دارای موجودی منفی هستند`,
      cause: 'فروش بیش از موجودی ثبت‌شده یا ثبت نشدن فاکتور خرید / موجودی اول دوره باعث منفی شدن کاردکس شده است.',
      solution: 'در بخش کالا یا انبارها، موجودی این اقلام را بررسی و تعدیل انبار ثبت نمایید.',
      action: { label: 'بررسی کالاها', kind: 'navigate', targetTab: 'inventory' },
    });
  }

  if (integrity.belowCostProducts > 0) {
    score -= 3;
    issues.push({
      id: 'below-cost',
      severity: 'info',
      category: 'integrity',
      title: `${toPersianDigits(integrity.belowCostProducts)} کالا قیمت فروش پایین‌تر از قیمت خرید دارند`,
      cause: 'ممکن است خطای تایپی در قیمت خرید یا فروش باعث سود منفی روی این کالاها شده باشد.',
      solution: 'لیست قیمت کالاها را بازبینی کنید تا گزارش سود و زیان دقیق بماند.',
      action: { label: 'بازبینی قیمت‌ها', kind: 'navigate', targetTab: 'inventory' },
    });
  }

  if (
    integrity.duplicateInvoiceNumbers +
      integrity.duplicateVoucherNumbers +
      integrity.duplicateInventoryVoucherNumbers +
      integrity.duplicateTransferNumbers +
      integrity.duplicateAccountCodes >
    0
  ) {
    score -= 8;
    issues.push({
      id: 'duplicates',
      severity: 'warning',
      category: 'integrity',
      title: 'شماره تکراری در فاکتورها، حواله‌ها، انتقال انبار، اسناد یا کدینگ شناسایی شد',
      cause: 'وجود شماره‌های تکراری قبلی گزارش می‌شود تا پیش از تغییر دستی بررسی شوند؛ سیستم این شماره‌ها را خودکار بازنویسی نمی‌کند.',
      solution: 'موارد تکراری را در بخش مربوطه بررسی کنید؛ اسناد جدید از این پس با شمارنده ماندگار و غیرتکراری صادر می‌شوند.',
      action: { label: 'مدیریت اسناد', kind: 'navigate', targetTab: 'journal_vouchers' },
    });
  }

  if (integrity.hiddenVouchers > 0) {
    issues.push({
      id: 'hidden-vouchers',
      severity: 'info',
      category: 'integrity',
      title: `${toPersianDigits(integrity.hiddenVouchers)} سند در حالت مخفی (حذف موقت) قرار دارند`,
      cause: 'این اسناد عمداً از گزارش‌های مالی و دفاتر الکترونیک مالیاتی کنار گذاشته شده‌اند.',
      solution: 'در صورت نیاز به نمایش مجدد در گزارش‌ها، از تب «اسناد حذف‌شده و مخفی» آن‌ها را فعال کنید.',
      action: { label: 'مشاهده اسناد مخفی', kind: 'navigate', targetTab: 'journal_vouchers' },
    });
  }

  if (pendingOfflineCount > 0) {
    score -= 4;
    issues.push({
      id: 'offline-pending',
      severity: 'warning',
      category: 'backup',
      title: `${toPersianDigits(pendingOfflineCount)} فاکتور فروش آفلاین منتظر انتقال به سیستم اصلی است`,
      cause: 'این فاکتورها روی صف آفلاین ذخیره شده‌اند و هنوز وارد دفتر فروش و اسناد حسابداری نشده‌اند.',
      solution: 'وارد بخش فروش آفلاین موبایل شوید و فاکتورها را همگام‌سازی کنید.',
      action: { label: 'رفتن به فروش آفلاین', kind: 'navigate', targetTab: 'offline_pos' },
    });
  }

  if (daysSinceBackup === null) {
    score -= 8;
    issues.push({
      id: 'no-backup-yet',
      severity: 'warning',
      category: 'backup',
      title: 'هنوز هیچ نسخه پشتیبان رسمی ثبت نشده است',
      cause: 'اطلاعات فعلاً فقط داخل حافظه محلی مرورگر قرار دارد؛ با پاک شدن کش مرورگر، خطر از دست رفتن اطلاعات وجود دارد.',
      solution: 'یک فایل پشتیبان محلی JSON دانلود کنید یا پشتیبان‌گیری ابری اختیاری (گوگل درایو / دراپ‌باکس) را فعال نمایید.',
      action: { label: 'پشتیبان‌گیری اکنون', kind: 'open_backup' },
    });
  } else if (daysSinceBackup >= 7) {
    score -= 6;
    issues.push({
      id: 'backup-old',
      severity: 'warning',
      category: 'backup',
      title: `از آخرین پشتیبان‌گیری ${toPersianDigits(daysSinceBackup)} روز گذشته است`,
      cause: 'وقفه طولانی بین پشتیبان‌گیری‌ها خطر از دست رفتن تغییرات جدید را افزایش می‌دهد.',
      solution: 'یک نسخه پشتیبان جدید ذخیره کنید.',
      action: { label: 'پشتیبان‌گیری جدید', kind: 'open_backup' },
    });
  }

  if (googleDriveEnabled && !googleDriveReady) {
    issues.push({
      id: 'gdrive-incomplete',
      severity: 'info',
      category: 'backup',
      title: 'پشتیبان گوگل درایو فعال است ولی نام پوشه مشخص نشده است',
      cause: 'فعال کردن گزینه بدون تکمیل نام پوشه می‌تواند باعث خطای ذخیره‌سازی ابری شود.',
      solution: 'در تنظیمات نرم‌افزار نام پوشه مقصد را وارد کنید یا گزینه را غیرفعال نمایید.',
      action: { label: 'تنظیمات پشتیبان', kind: 'navigate', targetTab: 'settings' },
    });
  }

  if (dropboxEnabled && !dropboxReady) {
    issues.push({
      id: 'dropbox-incomplete',
      severity: 'info',
      category: 'backup',
      title: 'پشتیبان دراپ‌باکس فعال است ولی اطلاعات اتصال ناقص است',
      cause: 'توکن یا مسیر پوشه دراپ‌باکس وارد نشده است.',
      solution: 'در تنظیمات نرم‌افزار اطلاعات دراپ‌باکس را تکمیل کنید یا این گزینه را غیرفعال کنید.',
      action: { label: 'تنظیمات پشتیبان', kind: 'navigate', targetTab: 'settings' },
    });
  }

  score = Math.max(0, Math.min(100, Math.round(score)));
  const statusLabel =
    score >= 85 ? 'سالم و پایدار' : score >= 60 ? 'نیازمند بررسی' : 'بحرانی — اقدام فوری';
  const statusTone: 'emerald' | 'amber' | 'rose' =
    score >= 85 ? 'emerald' : score >= 60 ? 'amber' : 'rose';

  if (issues.length === 0) {
    issues.push({
      id: 'all-healthy',
      severity: 'ok',
      category: 'integrity',
      title: 'همه بررسی‌های سیستم با موفقیت گذرانده شد',
      cause: 'هیچ خطای اجرایی، کمبود فضا، کندی ذخیره یا مغایرت حسابداری در لحظه اسکن شناسایی نشد.',
      solution: 'برای حفظ پایداری، به‌طور منظم فایل پشتیبان تهیه کرده و در صورت بروز مشکل، همین صفحه را دوباره اسکن کنید.',
    });
  }

  // Sort issues by severity
  const rank: Record<DiagnosticSeverity, number> = { critical: 0, warning: 1, info: 2, ok: 3 };
  issues.sort((a, b) => rank[a.severity] - rank[b.severity]);

  return {
    generatedAt: new Date().toISOString(),
    score,
    statusLabel,
    statusTone,
    storage: {
      available: storageAvailable,
      mainStateBytes,
      totalLocalStorageBytes,
      quotaBytes: ESTIMATED_STORAGE_QUOTA_BYTES,
      usagePercent,
      otherKeysBytes,
      otherKeyCount,
      pendingOfflineCount,
      breakdown,
    },
    performance: {
      lastSaveDurationMs: runtime.lastSaveDurationMs,
      avgSaveDurationMs,
      slowSaveCount: runtime.slowSaveCount,
      totalRecords,
      jsHeapUsedMB,
      jsHeapLimitMB,
      online: typeof navigator !== 'undefined' ? navigator.onLine : true,
      hardwareConcurrency:
        typeof navigator !== 'undefined' && navigator.hardwareConcurrency
          ? navigator.hardwareConcurrency
          : null,
      connectionType: navAny?.connection?.effectiveType ?? null,
      serviceWorkerSupported: typeof navigator !== 'undefined' && 'serviceWorker' in navigator,
      serviceWorkerControlled:
        typeof navigator !== 'undefined' && Boolean(navigator.serviceWorker?.controller),
    },
    integrity,
    backup: {
      lastBackupAt,
      daysSinceBackup,
      googleDriveEnabled,
      dropboxEnabled,
      googleDriveReady,
      dropboxReady,
    },
    issues,
    logs: runtime.logs,
    saveHistory: runtime.saveHistory,
  };
}

export function exportDiagnosticsJson(report: SystemDiagnosticReport): void {
  const safeExport = {
    app: 'سامانه حسابداری میزان',
    generatedAt: report.generatedAt,
    healthScore: report.score,
    status: report.statusLabel,
    storage: {
      ...report.storage,
    },
    performance: report.performance,
    integrity: report.integrity,
    backup: {
      lastBackupAt: report.backup.lastBackupAt,
      daysSinceBackup: report.backup.daysSinceBackup,
      googleDriveEnabled: report.backup.googleDriveEnabled,
      dropboxEnabled: report.backup.dropboxEnabled,
    },
    issues: report.issues.map(({ id, severity, category, title, cause, solution, metric }) => ({
      id,
      severity,
      category,
      title,
      cause,
      solution,
      metric,
    })),
    recentLogs: report.logs.slice(0, 40),
    recentSaves: report.saveHistory.slice(0, 20),
  };

  const blob = new Blob([JSON.stringify(safeExport, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `mizan-diagnostics-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}
