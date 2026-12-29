import type { StoreState } from '../types/store';

export const PRE_UPDATE_MANIFEST_KEY = 'mizan_pre_update_manifest_v1';
export const PRE_UPDATE_BACKUP_LOCAL_KEY = 'mizan_pre_update_backup_latest';
const IDB_NAME = 'mizan_pre_update_backups_db';
const IDB_VERSION = 1;
const IDB_STORE = 'snapshots';

export const MONITORED_COLLECTIONS: ReadonlyArray<{
  key: keyof StoreState;
  label: string;
}> = [
  { key: 'invoices', label: 'فاکتورهای خرید و فروش' },
  { key: 'invoiceReturns', label: 'فاکتورهای برگشت از خرید و فروش' },
  { key: 'products', label: 'کالاها و موجودی' },
  { key: 'contacts', label: 'اشخاص (مشتریان و فروشندگان)' },
  { key: 'transactions', label: 'تراکنش‌های دریافت و پرداخت' },
  { key: 'checks', label: 'چک‌های دریافتی و پرداختی' },
  { key: 'journalVouchers', label: 'اسناد حسابداری' },
  { key: 'accounts', label: 'کدینگ حسابداری' },
  { key: 'financialAccounts', label: 'حساب‌های صندوق و بانک' },
  { key: 'branches', label: 'شعبه‌ها' },
  { key: 'warehouses', label: 'انبارها' },
  { key: 'warehouseTransfers', label: 'انتقالات بین انبار' },
  { key: 'stockMovements', label: 'گردش کاردکس کالا' },
  { key: 'inventoryVouchers', label: 'رسیدها و حواله‌های انبار' },
  { key: 'stocktakingSessions', label: 'جلسات انبارگردانی' },
  { key: 'users', label: 'کاربران سامانه' },
  { key: 'userGroups', label: 'گروه‌های کاربری و دسترسی‌ها' },
  { key: 'cashierShifts', label: 'شیفت‌های صندوقدار' },
  { key: 'reminders', label: 'یادآوری‌ها و یادداشت‌ها' },
  { key: 'invoiceAuditLogs', label: 'تاریخچه تغییرات فاکتور' },
  { key: 'userActivityLogs', label: 'گزارش مانیتورینگ کاربران' },
  { key: 'pendingDeletions', label: 'صف تأیید حذف دو‌مرحله‌ای' },
  { key: 'wordpressOrders', label: 'سفارش‌های فروشگاه وردپرس' },
  { key: 'productionBoms', label: 'فرمول‌های تولید (BOM)' },
  { key: 'productionOrders', label: 'دستورات تولید' },
];

export type BackupSnapshotStorage =
  | 'indexeddb_and_local'
  | 'indexeddb'
  | 'local'
  | 'download_only';

export interface StoreIntegrityManifest {
  capturedAt: string;
  targetVersion: string;
  backupFilename: string;
  backupSizeBytes: number;
  checksum: string;
  totalRecords: number;
  counts: Record<string, number>;
  storedIn: BackupSnapshotStorage;
}

export interface CollectionDiffRow {
  key: string;
  label: string;
  before: number;
  after: number;
  delta: number;
}

export interface IntegrityVerificationReport {
  intact: boolean;
  checkedAt: string;
  totalBefore: number;
  totalAfter: number;
  missingCollections: CollectionDiffRow[];
  preservedCollections: CollectionDiffRow[];
}

export function collectRecordCounts(state: StoreState): {
  counts: Record<string, number>;
  totalRecords: number;
} {
  const counts: Record<string, number> = {};
  let totalRecords = 0;
  for (const col of MONITORED_COLLECTIONS) {
    const val = state[col.key];
    const len = Array.isArray(val) ? val.length : 0;
    counts[col.key] = len;
    totalRecords += len;
  }
  return { counts, totalRecords };
}

/**
 * Deterministic SHA-256 hex digest when Web Crypto is available, with a
 * fast 64-bit dual FNV-1a fallback for non-secure HTTP contexts.
 */
export async function computePayloadChecksum(text: string): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
      const data = new TextEncoder().encode(text);
      const hashBuffer = await crypto.subtle.digest('SHA-256', data);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
    }
  } catch {
    // Fallback below
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (
    'fnv64-' +
    (h1 >>> 0).toString(16).padStart(8, '0') +
    (h2 >>> 0).toString(16).padStart(8, '0')
  );
}

export function buildStoreIntegrityManifest(
  state: StoreState,
  meta: {
    targetVersion: string;
    backupFilename: string;
    backupSizeBytes: number;
    checksum: string;
    storedIn: BackupSnapshotStorage;
  }
): StoreIntegrityManifest {
  const { counts, totalRecords } = collectRecordCounts(state);
  return {
    capturedAt: new Date().toISOString(),
    targetVersion: meta.targetVersion,
    backupFilename: meta.backupFilename,
    backupSizeBytes: meta.backupSizeBytes,
    checksum: meta.checksum,
    totalRecords,
    counts,
    storedIn: meta.storedIn,
  };
}

function openBackupDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
  });
}

export async function savePreUpdateBackupSnapshot(
  manifest: Omit<StoreIntegrityManifest, 'storedIn'>,
  jsonStateText: string
): Promise<StoreIntegrityManifest> {
  let savedIdb = false;
  let savedLocal = false;

  try {
    const db = await openBackupDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put({
        id: 'latest',
        capturedAt: manifest.capturedAt,
        targetVersion: manifest.targetVersion,
        backupFilename: manifest.backupFilename,
        checksum: manifest.checksum,
        jsonText: jsonStateText,
      });
      store.put({
        id: `ver-${manifest.targetVersion}`,
        capturedAt: manifest.capturedAt,
        targetVersion: manifest.targetVersion,
        backupFilename: manifest.backupFilename,
        checksum: manifest.checksum,
        jsonText: jsonStateText,
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IDB write failed'));
    });
    db.close();
    savedIdb = true;
  } catch {
    savedIdb = false;
  }

  try {
    localStorage.setItem(PRE_UPDATE_BACKUP_LOCAL_KEY, jsonStateText);
    savedLocal = true;
  } catch {
    savedLocal = false;
  }

  const storedIn: BackupSnapshotStorage =
    savedIdb && savedLocal
      ? 'indexeddb_and_local'
      : savedIdb
        ? 'indexeddb'
        : savedLocal
          ? 'local'
          : 'download_only';

  const fullManifest: StoreIntegrityManifest = {
    ...manifest,
    storedIn,
  };

  try {
    localStorage.setItem(PRE_UPDATE_MANIFEST_KEY, JSON.stringify(fullManifest));
  } catch {
    // Ignore storage quota errors
  }

  return fullManifest;
}

export function loadPreUpdateManifest(): StoreIntegrityManifest | null {
  try {
    const raw = localStorage.getItem(PRE_UPDATE_MANIFEST_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoreIntegrityManifest;
    if (!parsed || !parsed.counts || !parsed.checksum) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function loadPreUpdateBackupSnapshotJson(): Promise<string | null> {
  try {
    const db = await openBackupDb();
    const record = await new Promise<{ jsonText?: string } | undefined>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get('latest');
      req.onsuccess = () => resolve(req.result as { jsonText?: string } | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (record && typeof record.jsonText === 'string' && record.jsonText.trim().length > 0) {
      return record.jsonText;
    }
  } catch {
    // Fallback to localStorage below
  }

  try {
    const raw = localStorage.getItem(PRE_UPDATE_BACKUP_LOCAL_KEY);
    if (raw && raw.trim().length > 0) return raw;
  } catch {
    // ignore
  }
  return null;
}

export function verifyStoreIntegrityAgainstManifest(
  manifest: StoreIntegrityManifest,
  currentState: StoreState
): IntegrityVerificationReport {
  const { counts: currentCounts, totalRecords: totalAfter } = collectRecordCounts(currentState);
  const missingCollections: CollectionDiffRow[] = [];
  const preservedCollections: CollectionDiffRow[] = [];

  for (const col of MONITORED_COLLECTIONS) {
    const before = manifest.counts[col.key] ?? 0;
    const after = currentCounts[col.key] ?? 0;
    const delta = after - before;
    const row: CollectionDiffRow = {
      key: col.key,
      label: col.label,
      before,
      after,
      delta,
    };
    if (delta < 0) {
      missingCollections.push(row);
    } else if (before > 0 || after > 0) {
      preservedCollections.push(row);
    }
  }

  return {
    intact: missingCollections.length === 0,
    checkedAt: new Date().toISOString(),
    totalBefore: manifest.totalRecords,
    totalAfter,
    missingCollections,
    preservedCollections,
  };
}

export function formatBytesFa(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '۰ بایت';
  if (bytes < 1024) return `${bytes.toLocaleString('fa-IR')} بایت`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1).replace('.', '/')} کیلوبایت`;
  return `${(bytes / (1024 * 1024)).toFixed(2).replace('.', '/')} مگابایت`;
}
