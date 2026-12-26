import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  generateLocalTlsCertificate,
  loadNetworkModeConfig,
  loadTlsCredentialsIfAvailable,
  saveNetworkModeConfig,
} from '../server/networkModeConfig.ts';
import {
  type ClientApprovalStatus,
  type ClientRegistryRepository,
  ClientRegistryService,
  type RegisteredClientRecord,
} from '../server/clientRegistryService.ts';
import {
  type SyncCatalogSnapshot,
  type SyncDataStore,
  type SyncOperationInput,
  type SyncOperationReceipt,
  SyncQueueProcessor,
  formatOfficialDocNumber,
} from '../server/syncQueueProcessor.ts';
import type { PublicUserDto } from '../server/authService.ts';
import {
  type CachedContactRow,
  type CachedProductRow,
  OFFLINE_PENDING_PRINT_LABEL,
  type OfflineQueueItem,
  type OfflineQueueStorageBackend,
  OfflineSyncCoordinator,
  type OfflineSyncTransport,
} from '../src/utils/offlineQueueDb.ts';

const tempDirs: string[] = [];
after(() => {
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const ADMIN_USER: PublicUserDto = {
  id: 'usr-admin',
  username: 'admin',
  fullName: 'مدیر سیستم',
  groupId: 'grp-admin',
  groupName: 'مدیر سیستم',
  deviceMode: 'desktop',
  permissionMode: 'group',
  isAdmin: true,
  isActive: true,
  mustChangePassword: false,
  lastLoginAt: null,
  rowVersionHex: '0000000000000001',
  permissions: {},
};

const CASHIER_USER: PublicUserDto = {
  ...ADMIN_USER,
  id: 'usr-cashier',
  username: 'cashier1',
  fullName: 'صندوق‌دار ۱',
  groupId: 'grp-cashier',
  groupName: 'صندوق‌دار',
  isAdmin: false,
  permissions: { sales_view: true, sales_create: true },
};

// ==================== In-Memory Test Doubles ====================

class InMemoryClientRegistryRepo implements ClientRegistryRepository {
  clients = new Map<string, RegisteredClientRecord>();
  private rv = 1;
  private nextRv(): string {
    return (this.rv++).toString(16).padStart(16, '0');
  }
  async getById(clientId: string): Promise<RegisteredClientRecord | null> {
    const c = this.clients.get(clientId);
    return c ? { ...c } : null;
  }
  async listAll(): Promise<RegisteredClientRecord[]> {
    return Array.from(this.clients.values()).map((c) => ({ ...c }));
  }
  async upsertRegistration(input: {
    clientId: string;
    stationName: string;
    deviceMode: 'desktop' | 'mobile';
    appVersion?: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<RegisteredClientRecord> {
    const existing = this.clients.get(input.clientId);
    const now = new Date().toISOString();
    if (existing) {
      const updated: RegisteredClientRecord = {
        ...existing,
        stationName: input.stationName,
        deviceMode: input.deviceMode,
        appVersion: input.appVersion ?? existing.appVersion,
        ipAddress: input.ipAddress ?? existing.ipAddress,
        userAgent: input.userAgent ?? existing.userAgent,
        lastSeenAt: now,
        rowVersionHex: this.nextRv(),
      };
      this.clients.set(input.clientId, updated);
      return { ...updated };
    }
    const created: RegisteredClientRecord = {
      clientId: input.clientId,
      stationName: input.stationName,
      deviceMode: input.deviceMode,
      appVersion: input.appVersion,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
      approvalStatus: 'pending',
      approvedAt: null,
      lastSeenAt: now,
      createdAt: now,
      rowVersionHex: this.nextRv(),
    };
    this.clients.set(input.clientId, created);
    return { ...created };
  }
  async updateApprovalStatus(input: {
    clientId: string;
    expectedRowVersionHex?: string;
    approvalStatus: ClientApprovalStatus;
    approvedBy: string;
    rejectionReason?: string;
  }): Promise<{ ok: true; client: RegisteredClientRecord } | { ok: false; code: 'NOT_FOUND' | 'CONFLICT' }> {
    const existing = this.clients.get(input.clientId);
    if (!existing) return { ok: false, code: 'NOT_FOUND' };
    if (input.expectedRowVersionHex && existing.rowVersionHex !== input.expectedRowVersionHex) {
      return { ok: false, code: 'CONFLICT' };
    }
    const updated: RegisteredClientRecord = {
      ...existing,
      approvalStatus: input.approvalStatus,
      approvedBy: input.approvedBy,
      approvedAt: input.approvalStatus === 'approved' ? new Date().toISOString() : existing.approvedAt,
      rejectionReason: input.approvalStatus === 'approved' ? undefined : input.rejectionReason,
      rowVersionHex: this.nextRv(),
    };
    this.clients.set(input.clientId, updated);
    return { ok: true, client: { ...updated } };
  }
}

class InMemorySyncDataStore implements SyncDataStore {
  products = new Map<string, { id: string; sku: string; name: string; stock: number; salePrice: number; purchasePrice: number }>();
  contacts = new Map<string, { id: string; code: string; fullName: string }>();
  receipts = new Map<string, SyncOperationReceipt>();
  invoices: Array<{ id: string; officialNumber: string; productId: string; qty: number }> = [];
  rejectedDeletions: Array<{ operationId: string; clientId: string; deletedByUserId: string; rejectionReason?: string }> = [];
  allowNegativeStock = false;
  saleSeq = 2001;

  constructor() {
    this.products.set('prd-1', {
      id: 'prd-1',
      sku: 'SKU-1',
      name: 'برنج طارم',
      stock: 10,
      salePrice: 1200000,
      purchasePrice: 950000,
    });
    this.contacts.set('cnt-1', {
      id: 'cnt-1',
      code: 'C-101',
      fullName: 'مشتری نمونه',
    });
  }

  async processOperationTransactional(
    _actor: PublicUserDto,
    input: SyncOperationInput
  ): Promise<SyncOperationReceipt> {
    const existing = this.receipts.get(input.operationId);
    if (existing) {
      return {
        ...existing,
        status: existing.status === 'committed' ? 'duplicate' : 'rejected',
      };
    }

    if (input.opType === 'invoice_create') {
      const items = (input.payload.items as Array<{ productId: string; quantity: number }>) || [];
      for (const it of items) {
        const prod = this.products.get(it.productId);
        if (!prod) {
          return {
            operationId: input.operationId,
            status: 'rejected',
            tempNumber: input.tempNumber,
            committedAt: new Date().toISOString(),
            errorCode: 'PRODUCT_NOT_FOUND',
            error: 'کالا یافت نشد.',
          };
        }
        if (!this.allowNegativeStock && prod.stock < it.quantity) {
          return {
            operationId: input.operationId,
            status: 'rejected',
            tempNumber: input.tempNumber,
            committedAt: new Date().toISOString(),
            errorCode: 'INSUFFICIENT_STOCK',
            error: `موجودی کالای «${prod.name}» کافی نیست (موجودی: ${prod.stock}، درخواست: ${it.quantity}).`,
          };
        }
      }
      const officialNumber = formatOfficialDocNumber('ف', this.saleSeq++);
      const invoiceId = `inv-${this.invoices.length + 1}`;
      for (const it of items) {
        const prod = this.products.get(it.productId)!;
        prod.stock -= it.quantity;
        this.invoices.push({ id: invoiceId, officialNumber, productId: prod.id, qty: it.quantity });
      }
      const receipt: SyncOperationReceipt = {
        operationId: input.operationId,
        status: 'committed',
        tempNumber: input.tempNumber,
        officialNumber,
        entityType: 'invoice',
        entityId: invoiceId,
        committedAt: new Date().toISOString(),
      };
      this.receipts.set(input.operationId, receipt);
      return receipt;
    }

    return {
      operationId: input.operationId,
      status: 'rejected',
      tempNumber: input.tempNumber,
      committedAt: new Date().toISOString(),
      errorCode: 'UNSUPPORTED_OP_TYPE',
      error: 'پشتیبانی نشده',
    };
  }

  async logRejectedDeletion(input: {
    operationId: string;
    clientId: string;
    tempNumber?: string;
    opType: string;
    rejectionReason?: string;
    deletedByUserId: string;
  }): Promise<void> {
    this.rejectedDeletions.push({
      operationId: input.operationId,
      clientId: input.clientId,
      deletedByUserId: input.deletedByUserId,
      rejectionReason: input.rejectionReason,
    });
  }

  async loadCatalogSnapshot(): Promise<SyncCatalogSnapshot> {
    return {
      products: Array.from(this.products.values()).map((p) => ({
        ...p,
        category: 'مواد غذایی',
        unit: 'کیسه',
        minStock: 2,
        rowVersionHex: '0000000000000001',
      })),
      contacts: Array.from(this.contacts.values()).map((c) => ({
        ...c,
        contactType: 'customer',
        rowVersionHex: '0000000000000001',
      })),
      fetchedAt: new Date().toISOString(),
    };
  }
}

class InMemoryQueueBackend implements OfflineQueueStorageBackend {
  queue = new Map<string, OfflineQueueItem>();
  meta = new Map<string, unknown>();
  products: CachedProductRow[] = [];
  contacts: CachedContactRow[] = [];

  async getAllQueue(): Promise<OfflineQueueItem[]> {
    return Array.from(this.queue.values()).map((i) => ({ ...i, payload: structuredClone(i.payload) }));
  }
  async putQueueItem(item: OfflineQueueItem): Promise<void> {
    this.queue.set(item.operationId, { ...item, payload: structuredClone(item.payload) });
  }
  async deleteQueueItem(operationId: string): Promise<void> {
    this.queue.delete(operationId);
  }
  async getMeta<T = unknown>(key: string): Promise<T | undefined> {
    return this.meta.get(key) as T | undefined;
  }
  async setMeta<T = unknown>(key: string, value: T): Promise<void> {
    this.meta.set(key, value);
  }
  async replaceCatalog(products: CachedProductRow[], contacts: CachedContactRow[], syncedAt: string): Promise<void> {
    this.products = structuredClone(products);
    this.contacts = structuredClone(contacts);
    this.meta.set('lastCatalogSyncAt', syncedAt);
  }
  async getCachedProducts(): Promise<CachedProductRow[]> {
    return structuredClone(this.products);
  }
  async getCachedContacts(): Promise<CachedContactRow[]> {
    return structuredClone(this.contacts);
  }
}

function makeSimulatedTransport(params: {
  processor: SyncQueueProcessor;
  actor: PublicUserDto;
  getHealth: () => { serverUp: boolean; dbConnected: boolean };
  onBeforeSend?: (item: OfflineQueueItem) => void;
  onAfterServerCommitBeforeResponse?: (item: OfflineQueueItem) => void;
}): OfflineSyncTransport {
  return {
    async checkHealth() {
      return params.getHealth();
    },
    async sendOperation(item) {
      params.onBeforeSend?.(item);
      const receipt = await params.processor.processOne(params.actor, {
        operationId: item.operationId,
        clientId: item.clientId,
        opType: item.opType,
        tempNumber: item.tempNumber,
        payload: item.payload,
        clientCreatedAt: item.createdAt,
      });
      params.onAfterServerCommitBeforeResponse?.(item);
      return receipt;
    },
    async deleteRejectedOnServer(item) {
      const res = await params.processor.deleteRejectedWithAudit(params.actor, {
        operationId: item.operationId,
        clientId: item.clientId,
        tempNumber: item.tempNumber,
        opType: item.opType,
        rejectionReason: item.error,
      });
      return res.ok ? { ok: true } : { ok: false, error: res.error };
    },
    async fetchCatalog() {
      return params.processor.getCatalogSnapshot();
    },
  };
}

// ==================== Tests ====================

describe('نسخه سرور/کلاینت، گواهی محلی HTTPS و تأیید کلاینت‌ها', () => {
  it('تنظیمات حالت سرور/کلاینت و تولید گواهی محلی TLS با OpenSSL معتبر است', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mizan-net-'));
    tempDirs.push(dir);

    const savedServer = saveNetworkModeConfig(
      { edition: 'server', networkEnabled: true, port: 3443 },
      dir
    );
    assert.equal(savedServer.edition, 'server');
    assert.equal(savedServer.listenHost, '0.0.0.0');

    const certInfo = await generateLocalTlsCertificate({
      customDir: dir,
      commonName: 'mizan-test.local',
      extraSanIps: ['192.168.1.20'],
    });
    assert.equal(fs.existsSync(certInfo.certPath), true);
    assert.equal(fs.existsSync(certInfo.keyPath), true);

    const reloaded = loadNetworkModeConfig(dir);
    assert.equal(reloaded.httpsEnabled, true);
    const creds = loadTlsCredentialsIfAvailable(reloaded, dir);
    assert.ok(creds);
    assert.match(creds.cert.toString('utf8'), /BEGIN CERTIFICATE/);
    assert.match(creds.key.toString('utf8'), /BEGIN (RSA )?PRIVATE KEY/);

    // Client edition never listens on LAN
    const savedClient = saveNetworkModeConfig({ edition: 'client', networkEnabled: true }, dir);
    assert.equal(savedClient.listenHost, '127.0.0.1');
  });

  it('کلاینت جدید در وضعیت pending است و فقط با تأیید مدیر و rowversion صحیح مجاز به همگام‌سازی می‌شود', async () => {
    const repo = new InMemoryClientRegistryRepo();
    const registry = new ClientRegistryService(repo);

    const reg = await registry.registerClient({
      clientId: 'client-pos-01',
      stationName: 'صندوق شماره ۱',
      deviceMode: 'desktop',
    });
    assert.equal(reg.approvalStatus, 'pending');
    assert.equal((await registry.isClientApproved('client-pos-01')).approved, false);

    // غیرمدیر اجازه تأیید ندارد
    const denied = await registry.setClientStatus(CASHIER_USER, 'client-pos-01', 'approved');
    assert.equal(denied.ok, false);
    if (!denied.ok) assert.equal(denied.status, 403);

    // rowversion قدیمی -> 409
    const stale = await registry.setClientStatus(ADMIN_USER, 'client-pos-01', 'approved', {
      expectedRowVersionHex: 'deadbeefdeadbeef',
    });
    assert.equal(stale.ok, false);
    if (!stale.ok) assert.equal(stale.status, 409);

    // تأیید موفق مدیر
    const approved = await registry.setClientStatus(ADMIN_USER, 'client-pos-01', 'approved', {
      expectedRowVersionHex: reg.rowVersionHex,
    });
    assert.equal(approved.ok, true);
    assert.equal((await registry.isClientApproved('client-pos-01')).approved, true);

    // مسدودسازی -> دسترسی قطع می‌شود
    const blocked = await registry.setClientStatus(ADMIN_USER, 'client-pos-01', 'blocked');
    assert.equal(blocked.ok, true);
    assert.equal((await registry.isClientApproved('client-pos-01')).approved, false);
  });

  it('عملیات فقط-آنلاین (کاربران، تنظیمات، پشتیبان‌گیری) در صف آفلاین و سرور رد می‌شوند', async () => {
    const store = new InMemorySyncDataStore();
    const processor = new SyncQueueProcessor(store);
    const backend = new InMemoryQueueBackend();
    const coordinator = new OfflineSyncCoordinator({
      backend,
      transport: makeSimulatedTransport({
        processor,
        actor: ADMIN_USER,
        getHealth: () => ({ serverUp: true, dbConnected: true }),
      }),
      clientId: 'client-pos-01',
    });

    for (const opType of ['user_manage', 'settings_update', 'backup_restore']) {
      await assert.rejects(() => coordinator.enqueue(opType, {}));
      const receipt = await processor.processOne(ADMIN_USER, {
        operationId: `op-online-only-${opType}`,
        clientId: 'client-pos-01',
        opType,
        payload: {},
      });
      assert.equal(receipt.status, 'rejected');
      assert.equal(receipt.errorCode, 'ONLINE_ONLY_OPERATION');
    }
  });
});

describe('سناریوهای ۶گانه صف آفلاین و همگام‌سازی', () => {
  it('سناریو ۱ (قطع شبکه): شماره موقت می‌گیرد و پس از اتصال به‌ترتیب با پیام «ارسال شد» شماره اصلی دریافت می‌کند', async () => {
    const store = new InMemorySyncDataStore();
    const processor = new SyncQueueProcessor(store);
    const backend = new InMemoryQueueBackend();
    let online = false;

    const syncedNotes: string[] = [];
    const coordinator = new OfflineSyncCoordinator({
      backend,
      transport: makeSimulatedTransport({
        processor,
        actor: CASHIER_USER,
        getHealth: () => ({ serverUp: online, dbConnected: online }),
      }),
      clientId: 'pos-alpha-01',
      onSynced: (note) => syncedNotes.push(note.message),
    });

    assert.equal(OFFLINE_PENDING_PRINT_LABEL, 'در انتظار ارسال');
    const q1 = await coordinator.enqueue('invoice_create', {
      type: 'sale',
      contactId: 'cnt-1',
      items: [{ productId: 'prd-1', quantity: 2 }],
    });
    const q2 = await coordinator.enqueue('invoice_create', {
      type: 'sale',
      contactId: 'cnt-1',
      items: [{ productId: 'prd-1', quantity: 1 }],
    });

    assert.match(q1.tempNumber, /^TMP-/);
    assert.notEqual(q1.tempNumber, q2.tempNumber);

    // هنگام قطع شبکه هیچ ارسالی انجام نمی‌شود و اقلام در صف می‌مانند
    const offRes = await coordinator.flushPending();
    assert.equal(offRes.stoppedOffline, true);
    assert.equal(offRes.sent.length, 0);
    assert.equal((await coordinator.getCounts()).pending, 2);

    // اتصال مجدد -> ارسال FIFO و صدور شماره رسمی
    online = true;
    const onRes = await coordinator.flushPending();
    assert.equal(onRes.stoppedOffline, false);
    assert.equal(onRes.sent.length, 2);
    assert.equal(onRes.sent[0].officialNumber, 'ف-۲۰۰۱');
    assert.equal(onRes.sent[1].officialNumber, 'ف-۲۰۰۲');
    assert.equal(onRes.sent[0].tempNumber, q1.tempNumber);
    assert.match(syncedNotes[0], /ارسال شد/);
    assert.match(syncedNotes[0], /ف-۲۰۰۱/);
    assert.equal(store.products.get('prd-1')!.stock, 7);
    assert.equal((await coordinator.getCounts()).sent, 2);
  });

  it('سناریو ۲ (قطع فقط SQL): سرور بالا است ولی SQL قطع است؛ صف متوقف و حفظ می‌شود تا وصل شدن SQL', async () => {
    const store = new InMemorySyncDataStore();
    const processor = new SyncQueueProcessor(store);
    const backend = new InMemoryQueueBackend();
    let dbConnected = false;

    const coordinator = new OfflineSyncCoordinator({
      backend,
      transport: makeSimulatedTransport({
        processor,
        actor: CASHIER_USER,
        getHealth: () => ({ serverUp: true, dbConnected }),
      }),
      clientId: 'pos-sql-down',
    });

    await coordinator.enqueue('invoice_create', {
      type: 'sale',
      contactId: 'cnt-1',
      items: [{ productId: 'prd-1', quantity: 2 }],
    });

    const health = await coordinator.checkHealth();
    assert.equal(health.serverUp, true);
    assert.equal(health.dbConnected, false);
    assert.equal(health.connectivity, 'offline');

    const stopped = await coordinator.flushPending();
    assert.equal(stopped.stoppedOffline, true);
    assert.equal(stopped.rejected.length, 0);
    assert.equal((await coordinator.getCounts()).pending, 1);

    dbConnected = true;
    const resumed = await coordinator.flushPending();
    assert.equal(resumed.stoppedOffline, false);
    assert.equal(resumed.sent.length, 1);
    assert.equal(store.products.get('prd-1')!.stock, 8);
  });

  it('سناریو ۳ (قطع وسط ارسال): پس از commit در سرور اگر پاسخ قطع شود، با همان operationId بدون دوباره‌ثبت تکمیل می‌شود', async () => {
    const store = new InMemorySyncDataStore();
    const processor = new SyncQueueProcessor(store);
    const backend = new InMemoryQueueBackend();
    let dropResponseOnce = true;

    const coordinator = new OfflineSyncCoordinator({
      backend,
      transport: makeSimulatedTransport({
        processor,
        actor: CASHIER_USER,
        getHealth: () => ({ serverUp: true, dbConnected: true }),
        onAfterServerCommitBeforeResponse: () => {
          if (dropResponseOnce) {
            dropResponseOnce = false;
            throw new Error('ECONNRESET mid-response');
          }
        },
      }),
      clientId: 'pos-mid-drop',
    });

    const queued = await coordinator.enqueue('invoice_create', {
      type: 'sale',
      contactId: 'cnt-1',
      items: [{ productId: 'prd-1', quantity: 3 }],
    });

    const firstAttempt = await coordinator.flushPending();
    assert.equal(firstAttempt.stoppedOffline, true);
    const afterDrop = (await coordinator.listAll())[0];
    assert.equal(afterDrop.status, 'pending');
    assert.equal(afterDrop.operationId, queued.operationId);
    assert.equal(afterDrop.tempNumber, queued.tempNumber);

    // تلاش مجدد -> سرور duplicate برمی‌گرداند و موجودی فقط یک‌بار کم می‌شود
    const secondAttempt = await coordinator.flushPending();
    assert.equal(secondAttempt.sent.length, 1);
    assert.equal(secondAttempt.sent[0].duplicate, true);
    assert.equal(secondAttempt.sent[0].officialNumber, 'ف-۲۰۰۱');
    assert.equal(store.invoices.length, 1);
    assert.equal(store.products.get('prd-1')!.stock, 7);
  });

  it('سناریو ۴ (ارسال تکراری): ارسال مستقیم یک operationId تکراری فقط یک فاکتور ثبت می‌کند', async () => {
    const store = new InMemorySyncDataStore();
    const processor = new SyncQueueProcessor(store);

    const payload = {
      operationId: 'op-idempotent-12345',
      clientId: 'pos-dup-01',
      opType: 'invoice_create',
      tempNumber: 'TMP-DUP1-20261225-001',
      payload: {
        type: 'sale',
        contactId: 'cnt-1',
        items: [{ productId: 'prd-1', quantity: 4 }],
      },
    };

    const r1 = await processor.processOne(CASHIER_USER, payload);
    const r2 = await processor.processOne(CASHIER_USER, payload);
    assert.equal(r1.status, 'committed');
    assert.equal(r2.status, 'duplicate');
    assert.equal(r1.officialNumber, r2.officialNumber);
    assert.equal(store.invoices.length, 1);
    assert.equal(store.products.get('prd-1')!.stock, 6);
  });

  it('سناریو ۵ (کمبود موجودی): رد با دلیل، نگهداری در تب ردشده، اصلاح و ارسال دوباره، و حذف فقط توسط مدیر با ثبت ممیزی', async () => {
    const store = new InMemorySyncDataStore();
    const processor = new SyncQueueProcessor(store);
    const backend = new InMemoryQueueBackend();

    const cashierCoord = new OfflineSyncCoordinator({
      backend,
      transport: makeSimulatedTransport({
        processor,
        actor: CASHIER_USER,
        getHealth: () => ({ serverUp: true, dbConnected: true }),
      }),
      clientId: 'pos-stock-01',
    });

    const item = await cashierCoord.enqueue('invoice_create', {
      type: 'sale',
      contactId: 'cnt-1',
      items: [{ productId: 'prd-1', quantity: 25 }],
    });

    const res = await cashierCoord.flushPending();
    assert.equal(res.rejected.length, 1);
    assert.equal(res.rejected[0].errorCode, 'INSUFFICIENT_STOCK');
    assert.match(res.rejected[0].error || '', /موجودی/);

    // صندوق‌دار عادی حق حذف مورد ردشده ندارد
    const cashierDel = await cashierCoord.deleteRejectedWithAdminAudit(item.operationId);
    assert.equal(cashierDel.ok, false);
    assert.equal((await cashierCoord.getCounts()).rejected, 1);

    // اصلاح و ارسال دوباره با تعداد مجاز
    await cashierCoord.editAndRetryRejected(item.operationId, {
      type: 'sale',
      contactId: 'cnt-1',
      items: [{ productId: 'prd-1', quantity: 5 }],
    });
    const retryRes = await cashierCoord.flushPending();
    assert.equal(retryRes.sent.length, 1);
    assert.equal(store.products.get('prd-1')!.stock, 5);

    // ساخت یک مورد ردشده دیگر و حذف آن با حساب مدیر -> در audit ثبت می‌شود
    const item2 = await cashierCoord.enqueue('invoice_create', {
      type: 'sale',
      contactId: 'cnt-1',
      items: [{ productId: 'prd-1', quantity: 99 }],
    });
    await cashierCoord.flushPending();

    const adminCoord = new OfflineSyncCoordinator({
      backend,
      transport: makeSimulatedTransport({
        processor,
        actor: ADMIN_USER,
        getHealth: () => ({ serverUp: true, dbConnected: true }),
      }),
      clientId: 'pos-stock-01',
    });
    const adminDel = await adminCoord.deleteRejectedWithAdminAudit(item2.operationId);
    assert.equal(adminDel.ok, true);
    assert.equal(store.rejectedDeletions.length, 1);
    assert.equal(store.rejectedDeletions[0].operationId, item2.operationId);
    assert.equal(store.rejectedDeletions[0].deletedByUserId, ADMIN_USER.id);
  });

  it('سناریو ۶ (ری‌استارت کلاینت): صف ماندگار، شمارنده tempNumber، کش کالا و موارد نیمه‌ارسال syncing بازیابی می‌شوند', async () => {
    const store = new InMemorySyncDataStore();
    const processor = new SyncQueueProcessor(store);
    const persistedBackend = new InMemoryQueueBackend();

    const session1 = new OfflineSyncCoordinator({
      backend: persistedBackend,
      transport: makeSimulatedTransport({
        processor,
        actor: CASHIER_USER,
        getHealth: () => ({ serverUp: true, dbConnected: true }),
      }),
      clientId: 'pos-restart-01',
    });

    await session1.refreshCatalogCache();
    const q1 = await session1.enqueue('invoice_create', {
      type: 'sale',
      contactId: 'cnt-1',
      items: [{ productId: 'prd-1', quantity: 2 }],
    });
    // شبیه‌سازی کرش برنامه وسط ارسال (وضعیت syncing مانده در IndexedDB)
    await persistedBackend.putQueueItem({ ...q1, status: 'syncing' });

    // ری‌استارت کامل: نمونه جدید Coordinator روی همان ذخیره‌ساز
    const session2 = new OfflineSyncCoordinator({
      backend: persistedBackend,
      transport: makeSimulatedTransport({
        processor,
        actor: CASHIER_USER,
        getHealth: () => ({ serverUp: true, dbConnected: true }),
      }),
      clientId: 'pos-restart-01',
    });

    const cached = await session2.getOfflineCatalog();
    assert.equal(cached.products.length, 1);
    assert.equal(cached.contacts.length, 1);
    assert.equal(await session2.hasUnsentOperations(), true);

    const q2 = await session2.enqueue('invoice_create', {
      type: 'sale',
      contactId: 'cnt-1',
      items: [{ productId: 'prd-1', quantity: 1 }],
    });
    // شمارنده tempNumber عقب نرفته است
    assert.notEqual(q1.tempNumber, q2.tempNumber);
    assert.equal(q2.seq, q1.seq + 1);

    const flushRes = await session2.flushPending();
    assert.equal(flushRes.sent.length, 2);
    assert.equal(store.products.get('prd-1')!.stock, 7);
    assert.equal(await session2.hasUnsentOperations(), false);
  });
});
