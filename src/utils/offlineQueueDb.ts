/**
 * Persistent IndexedDB Offline Queue & Read-Only Catalog Cache for Mizan clients.
 * Survives page reloads and app restarts.
 *
 * Guarantees:
 * - FIFO ordered delivery by monotonic seq
 * - Unique idempotency operationId generated once before enqueue
 * - Client-scoped temporary document number (TMP-XXXX-YYYYMMDD-SEQ)
 * - Item is ONLY marked 'sent' after server confirms DB commit ('committed' | 'duplicate')
 * - Conflicts/stock shortages move to 'rejected' with exact reason (never silently dropped)
 * - Online-only operations (users, settings, backup/restore) are strictly refused offline
 */

export type ConnectivityState = 'online' | 'offline' | 'syncing';

export type OfflineQueueStatus = 'pending' | 'syncing' | 'sent' | 'rejected';

export type QueueableOpType =
  | 'invoice_create'
  | 'invoice_update'
  | 'invoice_void'
  | 'product_upsert'
  | 'contact_upsert';

export const ONLINE_ONLY_OPERATIONS = new Set<string>([
  'user_manage',
  'settings_update',
  'backup_restore',
]);

export const OFFLINE_PENDING_PRINT_LABEL = 'در انتظار ارسال';

export interface OfflineQueueItem {
  operationId: string;
  clientId: string;
  seq: number;
  opType: QueueableOpType;
  tempNumber: string;
  officialNumber?: string;
  entityId?: string;
  status: OfflineQueueStatus;
  payload: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  sentAt?: string;
  lastAttemptAt?: string;
  attempts: number;
  error?: string;
  errorCode?: string;
  isDuplicateReceipt?: boolean;
}

export interface CachedProductRow {
  id: string;
  sku: string;
  barcode?: string;
  alternateBarcodes?: string[];
  pluCode?: string;
  isWeighted?: boolean;
  name: string;
  category: string;
  unit: string;
  purchasePrice: number;
  salePrice: number;
  stock: number;
  minStock: number;
  rowVersionHex: string;
}

export interface CachedContactRow {
  id: string;
  code: string;
  fullName: string;
  contactType: string;
  phone?: string;
  mobile?: string;
  rowVersionHex: string;
}

export interface SyncHealthStatus {
  serverUp: boolean;
  dbConnected: boolean;
  connectivity: ConnectivityState;
  checkedAt: string;
}

export interface ServerOperationReceipt {
  operationId: string;
  status: 'committed' | 'duplicate' | 'rejected';
  tempNumber?: string;
  officialNumber?: string;
  entityType?: string;
  entityId?: string;
  committedAt: string;
  error?: string;
  errorCode?: string;
}

export interface SyncSuccessNotification {
  operationId: string;
  tempNumber: string;
  officialNumber: string;
  committedAt: string;
  duplicate: boolean;
  message: string;
}

export interface OfflineQueueStorageBackend {
  getAllQueue(): Promise<OfflineQueueItem[]>;
  putQueueItem(item: OfflineQueueItem): Promise<void>;
  deleteQueueItem(operationId: string): Promise<void>;
  getMeta<T = unknown>(key: string): Promise<T | undefined>;
  setMeta<T = unknown>(key: string, value: T): Promise<void>;
  replaceCatalog(products: CachedProductRow[], contacts: CachedContactRow[], syncedAt: string): Promise<void>;
  getCachedProducts(): Promise<CachedProductRow[]>;
  getCachedContacts(): Promise<CachedContactRow[]>;
}

// ==================== IndexedDB Backend (Browser) ====================

const DB_NAME = 'mizan_offline_db_v1';
const DB_VERSION = 1;
const STORE_QUEUE = 'queue';
const STORE_META = 'meta';
const STORE_PRODUCTS = 'catalog_products';
const STORE_CONTACTS = 'catalog_contacts';

function openOfflineIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB در این محیط در دسترس نیست.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_QUEUE)) {
        const q = db.createObjectStore(STORE_QUEUE, { keyPath: 'operationId' });
        q.createIndex('by_seq', 'seq', { unique: false });
        q.createIndex('by_status', 'status', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_PRODUCTS)) {
        db.createObjectStore(STORE_PRODUCTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_CONTACTS)) {
        db.createObjectStore(STORE_CONTACTS, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('خطا در باز کردن IndexedDB.'));
  });
}

function idbTx<T>(
  storeName: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  return openOfflineIdb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const req = fn(store);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error('خطای IndexedDB.'));
        tx.oncomplete = () => db.close();
        tx.onerror = () => {
          db.close();
          reject(tx.error || new Error('خطای تراکنش IndexedDB.'));
        };
      })
  );
}

export class IndexedDbQueueBackend implements OfflineQueueStorageBackend {
  async getAllQueue(): Promise<OfflineQueueItem[]> {
    const rows = await idbTx<OfflineQueueItem[]>(STORE_QUEUE, 'readonly', (s) => s.getAll());
    return (rows || []).sort((a, b) => a.seq - b.seq);
  }

  async putQueueItem(item: OfflineQueueItem): Promise<void> {
    await idbTx(STORE_QUEUE, 'readwrite', (s) => s.put(item));
  }

  async deleteQueueItem(operationId: string): Promise<void> {
    await idbTx(STORE_QUEUE, 'readwrite', (s) => s.delete(operationId));
  }

  async getMeta<T = unknown>(key: string): Promise<T | undefined> {
    const row = await idbTx<{ key: string; value: T } | undefined>(STORE_META, 'readonly', (s) =>
      s.get(key)
    );
    return row?.value;
  }

  async setMeta<T = unknown>(key: string, value: T): Promise<void> {
    await idbTx(STORE_META, 'readwrite', (s) => s.put({ key, value }));
  }

  async replaceCatalog(
    products: CachedProductRow[],
    contacts: CachedContactRow[],
    syncedAt: string
  ): Promise<void> {
    const db = await openOfflineIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_PRODUCTS, STORE_CONTACTS, STORE_META], 'readwrite');
      const pStore = tx.objectStore(STORE_PRODUCTS);
      const cStore = tx.objectStore(STORE_CONTACTS);
      const mStore = tx.objectStore(STORE_META);
      pStore.clear();
      cStore.clear();
      for (const p of products) pStore.put(p);
      for (const c of contacts) cStore.put(c);
      mStore.put({ key: 'lastCatalogSyncAt', value: syncedAt });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error || new Error('خطا در ذخیره کش کاتالوگ آفلاین.'));
      };
    });
  }

  async getCachedProducts(): Promise<CachedProductRow[]> {
    return (await idbTx<CachedProductRow[]>(STORE_PRODUCTS, 'readonly', (s) => s.getAll())) || [];
  }

  async getCachedContacts(): Promise<CachedContactRow[]> {
    return (await idbTx<CachedContactRow[]>(STORE_CONTACTS, 'readonly', (s) => s.getAll())) || [];
  }
}

// ==================== Helpers ====================

export function isOnlineOnlyOperation(opType: string): boolean {
  return ONLINE_ONLY_OPERATIONS.has(opType);
}

export function generateTempDocumentNumber(clientId: string, seq: number, date = new Date()): string {
  const shortClient = clientId.replace(/[^A-Za-z0-9]/g, '').slice(-4).toUpperCase() || 'CLNT';
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const padded = String(seq).padStart(4, '0');
  return `TMP-${shortClient}-${y}${m}${d}-${padded}`;
}

export function generateOperationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `op-${crypto.randomUUID()}`;
  }
  return `op-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function formatSyncSuccessMessage(receipt: ServerOperationReceipt): SyncSuccessNotification {
  const official = receipt.officialNumber || '—';
  const temp = receipt.tempNumber || '—';
  const timeText = receipt.committedAt;
  return {
    operationId: receipt.operationId,
    tempNumber: temp,
    officialNumber: official,
    committedAt: timeText,
    duplicate: receipt.status === 'duplicate',
    message:
      receipt.status === 'duplicate'
        ? `ارسال شد (تأیید تکراری بدون ثبت مجدد): موقت ${temp} ← اصلی ${official} (${timeText})`
        : `ارسال شد: شماره موقت ${temp} ← شماره اصلی ${official} (${timeText})`,
  };
}

// ==================== Transport Interface & Coordinator ====================

export interface OfflineSyncTransport {
  checkHealth(): Promise<{ serverUp: boolean; dbConnected: boolean }>;
  sendOperation(item: OfflineQueueItem): Promise<ServerOperationReceipt>;
  deleteRejectedOnServer(item: OfflineQueueItem): Promise<{ ok: boolean; error?: string }>;
  fetchCatalog(): Promise<{ products: CachedProductRow[]; contacts: CachedContactRow[]; fetchedAt: string }>;
}

export class OfflineSyncCoordinator {
  private backend: OfflineQueueStorageBackend;
  private transport: OfflineSyncTransport;
  private clientId: string;
  private flushing = false;
  private onSynced?: (notification: SyncSuccessNotification) => void;

  constructor(params: {
    backend: OfflineQueueStorageBackend;
    transport: OfflineSyncTransport;
    clientId: string;
    onSynced?: (notification: SyncSuccessNotification) => void;
  }) {
    this.backend = params.backend;
    this.transport = params.transport;
    this.clientId = params.clientId;
    this.onSynced = params.onSynced;
  }

  async checkHealth(): Promise<SyncHealthStatus> {
    try {
      const h = await this.transport.checkHealth();
      const online = h.serverUp && h.dbConnected;
      return {
        serverUp: h.serverUp,
        dbConnected: h.dbConnected,
        connectivity: this.flushing && online ? 'syncing' : online ? 'online' : 'offline',
        checkedAt: new Date().toISOString(),
      };
    } catch {
      return {
        serverUp: false,
        dbConnected: false,
        connectivity: 'offline',
        checkedAt: new Date().toISOString(),
      };
    }
  }

  async enqueue(
    opType: string,
    payload: Record<string, unknown>,
    options?: { tempNumberOverride?: string; existingOperationId?: string }
  ): Promise<OfflineQueueItem> {
    if (isOnlineOnlyOperation(opType)) {
      throw new Error(
        'این عملیات (مدیریت کاربران، تنظیمات یا پشتیبان‌گیری) فقط در حالت آنلاین قابل انجام است.'
      );
    }
    const prevSeq = Number((await this.backend.getMeta<number>('lastSeq')) ?? 0);
    const nextSeq = prevSeq + 1;
    await this.backend.setMeta('lastSeq', nextSeq);

    const now = new Date().toISOString();
    const item: OfflineQueueItem = {
      operationId: options?.existingOperationId || generateOperationId(),
      clientId: this.clientId,
      seq: nextSeq,
      opType: opType as QueueableOpType,
      tempNumber:
        options?.tempNumberOverride || generateTempDocumentNumber(this.clientId, nextSeq),
      status: 'pending',
      payload,
      createdAt: now,
      updatedAt: now,
      attempts: 0,
    };
    await this.backend.putQueueItem(item);
    return item;
  }

  async listAll(): Promise<OfflineQueueItem[]> {
    return this.backend.getAllQueue();
  }

  async getCounts(): Promise<{ pending: number; sent: number; rejected: number; syncing: number }> {
    const all = await this.backend.getAllQueue();
    return {
      pending: all.filter((i) => i.status === 'pending').length,
      syncing: all.filter((i) => i.status === 'syncing').length,
      sent: all.filter((i) => i.status === 'sent').length,
      rejected: all.filter((i) => i.status === 'rejected').length,
    };
  }

  async hasUnsentOperations(): Promise<boolean> {
    const counts = await this.getCounts();
    return counts.pending + counts.syncing + counts.rejected > 0;
  }

  /**
   * Flushes pending queue strictly in FIFO seq order.
   * Stops cleanly if server or SQL drops mid-flight, reverting the interrupted item to 'pending'
   * WITH the exact same operationId and tempNumber so the retry is idempotent.
   */
  async flushPending(): Promise<{
    sent: SyncSuccessNotification[];
    rejected: OfflineQueueItem[];
    stoppedOffline: boolean;
  }> {
    if (this.flushing) {
      return { sent: [], rejected: [], stoppedOffline: false };
    }
    this.flushing = true;
    const sent: SyncSuccessNotification[] = [];
    const rejected: OfflineQueueItem[] = [];
    let stoppedOffline = false;

    try {
      const health = await this.checkHealth();
      if (!health.serverUp || !health.dbConnected) {
        return { sent, rejected, stoppedOffline: true };
      }

      const all = await this.backend.getAllQueue();
      // Recover any stale 'syncing' items left over after a crash/restart
      const queue = all
        .filter((item) => item.status === 'pending' || item.status === 'syncing')
        .sort((a, b) => a.seq - b.seq);

      for (const item of queue) {
        const sending: OfflineQueueItem = {
          ...item,
          status: 'syncing',
          attempts: item.attempts + 1,
          lastAttemptAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        await this.backend.putQueueItem(sending);

        let receipt: ServerOperationReceipt;
        try {
          receipt = await this.transport.sendOperation(sending);
        } catch {
          // Network or server dropped mid-send -> revert to pending with SAME operationId!
          await this.backend.putQueueItem({
            ...sending,
            status: 'pending',
            error: 'ارتباط حین ارسال قطع شد؛ در اتصال بعدی بدون ثبت تکراری دوباره ارسال می‌شود.',
            errorCode: 'NETWORK_INTERRUPTED',
            updatedAt: new Date().toISOString(),
          });
          stoppedOffline = true;
          break;
        }

        if (receipt.status === 'committed' || receipt.status === 'duplicate') {
          const doneItem: OfflineQueueItem = {
            ...sending,
            status: 'sent',
            officialNumber: receipt.officialNumber,
            entityId: receipt.entityId,
            sentAt: receipt.committedAt,
            isDuplicateReceipt: receipt.status === 'duplicate',
            error: undefined,
            errorCode: undefined,
            updatedAt: new Date().toISOString(),
          };
          await this.backend.putQueueItem(doneItem);
          const note = formatSyncSuccessMessage({
            ...receipt,
            tempNumber: receipt.tempNumber || item.tempNumber,
          });
          sent.push(note);
          this.onSynced?.(note);
        } else {
          // If DB went down mid-batch, keep pending instead of rejecting business data
          if (receipt.errorCode === 'DB_ERROR') {
            await this.backend.putQueueItem({
              ...sending,
              status: 'pending',
              error: 'دیتابیس سرور موقتاً در دسترس نیست؛ صف حفظ شد.',
              errorCode: 'DB_UNAVAILABLE',
              updatedAt: new Date().toISOString(),
            });
            stoppedOffline = true;
            break;
          }
          const rejItem: OfflineQueueItem = {
            ...sending,
            status: 'rejected',
            error: receipt.error || 'عملیات توسط سرور رد شد.',
            errorCode: receipt.errorCode,
            updatedAt: new Date().toISOString(),
          };
          await this.backend.putQueueItem(rejItem);
          rejected.push(rejItem);
        }
      }
    } finally {
      this.flushing = false;
    }

    return { sent, rejected, stoppedOffline };
  }

  async editAndRetryRejected(
    operationId: string,
    updatedPayload: Record<string, unknown>
  ): Promise<OfflineQueueItem> {
    const all = await this.backend.getAllQueue();
    const target = all.find((i) => i.operationId === operationId);
    if (!target || target.status !== 'rejected') {
      throw new Error('مورد ردشده در صف یافت نشد.');
    }
    const prevSeq = Number((await this.backend.getMeta<number>('lastSeq')) ?? target.seq);
    const nextSeq = prevSeq + 1;
    await this.backend.setMeta('lastSeq', nextSeq);

    const requeued: OfflineQueueItem = {
      ...target,
      seq: nextSeq,
      payload: updatedPayload,
      status: 'pending',
      error: undefined,
      errorCode: undefined,
      updatedAt: new Date().toISOString(),
    };
    await this.backend.putQueueItem(requeued);
    return requeued;
  }

  async deleteRejectedWithAdminAudit(
    operationId: string
  ): Promise<{ ok: boolean; error?: string }> {
    const all = await this.backend.getAllQueue();
    const target = all.find((i) => i.operationId === operationId);
    if (!target || target.status !== 'rejected') {
      return { ok: false, error: 'فقط موارد ردشده قابل حذف هستند.' };
    }
    const auditRes = await this.transport.deleteRejectedOnServer(target);
    if (!auditRes.ok) {
      return { ok: false, error: auditRes.error || 'حذف نیاز به تأیید مدیر سیستم و ثبت گزارش در سرور دارد.' };
    }
    await this.backend.deleteQueueItem(operationId);
    return { ok: true };
  }

  async refreshCatalogCache(): Promise<{
    productsCount: number;
    contactsCount: number;
    syncedAt: string;
  }> {
    const snap = await this.transport.fetchCatalog();
    await this.backend.replaceCatalog(snap.products, snap.contacts, snap.fetchedAt);
    return {
      productsCount: snap.products.length,
      contactsCount: snap.contacts.length,
      syncedAt: snap.fetchedAt,
    };
  }

  async saveCatalogCache(
    products: CachedProductRow[],
    contacts: CachedContactRow[],
    syncedAt: string = new Date().toISOString()
  ): Promise<void> {
    await this.backend.replaceCatalog(products, contacts, syncedAt);
  }

  async getMeta<T = unknown>(key: string): Promise<T | undefined> {
    return this.backend.getMeta<T>(key);
  }

  async setMeta<T = unknown>(key: string, value: T): Promise<void> {
    await this.backend.setMeta<T>(key, value);
  }

  async getOfflineCatalog(): Promise<{
    products: CachedProductRow[];
    contacts: CachedContactRow[];
    lastSyncedAt: string | null;
  }> {
    const [products, contacts, lastSyncedAt] = await Promise.all([
      this.backend.getCachedProducts(),
      this.backend.getCachedContacts(),
      this.backend.getMeta<string>('lastCatalogSyncAt'),
    ]);
    return { products, contacts, lastSyncedAt: lastSyncedAt ?? null };
  }
}

export function createBrowserOfflineTransport(
  clientId: string,
  getHeaders: () => HeadersInit
): OfflineSyncTransport {
  return {
    async checkHealth() {
      const resp = await fetch('/api/health', { cache: 'no-store' });
      if (!resp.ok) return { serverUp: false, dbConnected: false };
      const data = (await resp.json()) as { serverUp?: boolean; dbConnected?: boolean };
      return {
        serverUp: Boolean(data.serverUp),
        dbConnected: Boolean(data.dbConnected),
      };
    },
    async sendOperation(item) {
      const resp = await fetch('/api/sync/operation', {
        method: 'POST',
        credentials: 'include',
        headers: {
          ...getHeaders(),
          'x-mizan-client-id': clientId,
        },
        body: JSON.stringify({
          operationId: item.operationId,
          clientId: item.clientId,
          opType: item.opType,
          tempNumber: item.tempNumber,
          payload: item.payload,
          clientCreatedAt: item.createdAt,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as { receipt?: ServerOperationReceipt; error?: string };
      if (!data.receipt) {
        if (resp.status >= 500) {
          throw new Error(data.error || 'خطای موقت سرور');
        }
        return {
          operationId: item.operationId,
          status: 'rejected',
          tempNumber: item.tempNumber,
          committedAt: new Date().toISOString(),
          error: data.error || `خطای سرور (${resp.status})`,
          errorCode: `HTTP_${resp.status}`,
        };
      }
      return data.receipt;
    },
    async deleteRejectedOnServer(item) {
      const resp = await fetch('/api/sync/rejected/delete-audit', {
        method: 'POST',
        credentials: 'include',
        headers: getHeaders(),
        body: JSON.stringify({
          operationId: item.operationId,
          clientId: item.clientId,
          tempNumber: item.tempNumber,
          opType: item.opType,
          rejectionReason: item.error,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      return { ok: Boolean(resp.ok && data.ok), error: data.error };
    },
    async fetchCatalog() {
      const resp = await fetch(`/api/sync/catalog?clientId=${encodeURIComponent(clientId)}`, {
        method: 'GET',
        credentials: 'include',
        headers: {
          ...getHeaders(),
          'x-mizan-client-id': clientId,
        },
      });
      if (!resp.ok) throw new Error('دریافت کش کاتالوگ از سرور ناموفق بود.');
      const data = (await resp.json()) as {
        products: CachedProductRow[];
        contacts: CachedContactRow[];
        fetchedAt: string;
      };
      return {
        products: data.products || [],
        contacts: data.contacts || [],
        fetchedAt: data.fetchedAt || new Date().toISOString(),
      };
    },
  };
}
