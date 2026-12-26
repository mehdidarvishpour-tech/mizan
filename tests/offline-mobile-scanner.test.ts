import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  type CachedContactRow,
  type CachedProductRow,
  type OfflineQueueItem,
  type OfflineQueueStorageBackend,
  OfflineSyncCoordinator,
  type OfflineSyncTransport,
  type ServerOperationReceipt,
} from '../src/utils/offlineQueueDb.ts';
import {
  MOBILE_OFFLINE_DRAFT_KEY,
  type MobileOfflineInvoiceDraft,
  addOrIncrementOfflineCartItem,
  cachedRowToCatalogProduct,
  isDraftMeaningful,
  matchBarcodeInCachedProducts,
} from '../src/utils/offlineMobileBarcode.ts';
import type { OfflineSaleItem } from '../src/utils/offlineSales.ts';

class InMemoryOfflineBackend implements OfflineQueueStorageBackend {
  queue = new Map<string, OfflineQueueItem>();
  meta = new Map<string, unknown>();
  products: CachedProductRow[] = [];
  contacts: CachedContactRow[] = [];

  async getAllQueue(): Promise<OfflineQueueItem[]> {
    return Array.from(this.queue.values())
      .map((i) => ({ ...i }))
      .sort((a, b) => a.seq - b.seq);
  }
  async putQueueItem(item: OfflineQueueItem): Promise<void> {
    this.queue.set(item.operationId, { ...item });
  }
  async deleteQueueItem(operationId: string): Promise<void> {
    this.queue.delete(operationId);
  }
  async getMeta<T = unknown>(key: string): Promise<T | undefined> {
    return this.meta.get(key) as T | undefined;
  }
  async setMeta<T = unknown>(key: string, value: T): Promise<void> {
    this.meta.set(key, structuredClone(value));
  }
  async replaceCatalog(
    products: CachedProductRow[],
    contacts: CachedContactRow[],
    syncedAt: string
  ): Promise<void> {
    this.products = products.map((p) => ({ ...p }));
    this.contacts = contacts.map((c) => ({ ...c }));
    this.meta.set('lastCatalogSyncAt', syncedAt);
  }
  async getCachedProducts(): Promise<CachedProductRow[]> {
    return this.products.map((p) => ({ ...p }));
  }
  async getCachedContacts(): Promise<CachedContactRow[]> {
    return this.contacts.map((c) => ({ ...c }));
  }
}

function makeSampleProducts(): CachedProductRow[] {
  return [
    {
      id: 'p-1',
      sku: 'SKU-101',
      barcode: '6260101010011',
      alternateBarcodes: ['6260101019999'],
      name: 'شیر کم‌چرب ۱ لیتری',
      category: 'لبنیات',
      unit: 'عدد',
      purchasePrice: 32000,
      salePrice: 40000,
      stock: 80,
      minStock: 10,
      rowVersionHex: '01',
    },
    {
      id: 'p-2',
      sku: 'SKU-102',
      barcode: '6260101010028',
      name: 'نان تست سبوس‌دار',
      category: 'نان',
      unit: 'بسته',
      purchasePrice: 28000,
      salePrice: 35000,
      stock: 50,
      minStock: 5,
      rowVersionHex: '01',
    },
    {
      id: 'p-3',
      sku: 'SKU-103',
      barcode: '6260101010035',
      name: 'پنیر سفید ۴۰۰ گرمی',
      category: 'لبنیات',
      unit: 'عدد',
      purchasePrice: 70000,
      salePrice: 85000,
      stock: 40,
      minStock: 5,
      rowVersionHex: '01',
    },
    {
      id: 'p-4',
      sku: 'SKU-104',
      barcode: '6260101010042',
      name: 'روغن سرخ‌کردنی ۹۰۰ میلی',
      category: 'خواربار',
      unit: 'بطری',
      purchasePrice: 90000,
      salePrice: 110000,
      stock: 30,
      minStock: 5,
      rowVersionHex: '01',
    },
    {
      id: 'p-5',
      sku: 'SKU-105',
      pluCode: '405',
      isWeighted: true,
      name: 'سیب قرمز درجه یک',
      category: 'میوه',
      unit: 'کیلوگرم',
      purchasePrice: 45000,
      salePrice: 60000,
      stock: 100,
      minStock: 10,
      rowVersionHex: '01',
    },
  ];
}

const SAMPLE_CONTACTS: CachedContactRow[] = [
  {
    id: 'c-1',
    code: 'C001',
    fullName: 'مشتری رهگذر موبایل',
    contactType: 'customer',
    phone: '09120000000',
    rowVersionHex: '01',
  },
];

function createSimulatedServerTransport() {
  let online = false;
  let dropNextAckOnce = false;
  let officialSeq = 100;
  const committedByOpId = new Map<string, ServerOperationReceipt>();
  const committedInvoiceCount = { value: 0 };

  const transport: OfflineSyncTransport = {
    async checkHealth() {
      return { serverUp: online, dbConnected: online };
    },
    async sendOperation(item) {
      if (!online) {
        throw new Error('offline');
      }
      const existing = committedByOpId.get(item.operationId);
      if (existing) {
        return {
          ...existing,
          status: 'duplicate',
        };
      }
      officialSeq += 1;
      committedInvoiceCount.value += 1;
      const receipt: ServerOperationReceipt = {
        operationId: item.operationId,
        status: 'committed',
        tempNumber: item.tempNumber,
        officialNumber: `INV-1405-${String(officialSeq).padStart(4, '0')}`,
        entityType: 'invoice',
        entityId: `srv-inv-${officialSeq}`,
        committedAt: '2026-12-26T08:00:00.000Z',
      };
      committedByOpId.set(item.operationId, receipt);

      if (dropNextAckOnce) {
        dropNextAckOnce = false;
        throw new Error('Connection dropped after commit before ACK reached client');
      }
      return receipt;
    },
    async deleteRejectedOnServer() {
      return { ok: online };
    },
    async fetchCatalog() {
      if (!online) throw new Error('offline');
      return {
        products: makeSampleProducts(),
        contacts: SAMPLE_CONTACTS,
        fetchedAt: '2026-12-26T07:55:00.000Z',
      };
    },
  };

  return {
    transport,
    setOnline(v: boolean) {
      online = v;
    },
    dropNextAckAfterCommit() {
      dropNextAckOnce = true;
    },
    getCommittedCount() {
      return committedInvoiceCount.value;
    },
  };
}

describe('Offline Mobile Barcode Scanner', () => {
  it('reads catalog strictly from IndexedDB with lastSyncedAt timestamp in airplane mode', async () => {
    const backend = new InMemoryOfflineBackend();
    const sim = createSimulatedServerTransport();
    const coordinator = new OfflineSyncCoordinator({
      backend,
      transport: sim.transport,
      clientId: 'mob-01',
    });

    await coordinator.saveCatalogCache(
      makeSampleProducts(),
      SAMPLE_CONTACTS,
      '2026-12-26T07:30:00.000Z'
    );

    // Airplane mode: server unreachable
    sim.setOnline(false);
    const health = await coordinator.checkHealth();
    assert.equal(health.connectivity, 'offline');

    const localCatalog = await coordinator.getOfflineCatalog();
    assert.equal(localCatalog.products.length, 5);
    assert.equal(localCatalog.contacts.length, 1);
    assert.equal(localCatalog.lastSyncedAt, '2026-12-26T07:30:00.000Z');
  });

  it('handles 50 sequential barcode scans offline with accurate merging and totals', () => {
    const products = makeSampleProducts();
    const sequence = [
      '6260101010011',
      '6260101010028',
      '6260101010035',
      '6260101010042',
      '6260101010011',
    ];
    let cart: OfflineSaleItem[] = [];
    for (let i = 0; i < 50; i += 1) {
      const code = sequence[i % sequence.length];
      const match = matchBarcodeInCachedProducts(code, products);
      assert.ok(match, `scan #${i + 1} should match ${code}`);
      cart = addOrIncrementOfflineCartItem(
        cart,
        cachedRowToCatalogProduct(match.product),
        match.quantity,
        match.unitPriceOverride
      );
    }

    assert.equal(cart.length, 4);
    const totalQty = cart.reduce((sum, item) => sum + item.quantity, 0);
    assert.equal(totalQty, 50);

    const p1 = cart.find((item) => item.productId === 'p-1');
    const p2 = cart.find((item) => item.productId === 'p-2');
    const p3 = cart.find((item) => item.productId === 'p-3');
    const p4 = cart.find((item) => item.productId === 'p-4');
    assert.equal(p1?.quantity, 20);
    assert.equal(p2?.quantity, 10);
    assert.equal(p3?.quantity, 10);
    assert.equal(p4?.quantity, 10);

    const grandTotal = cart.reduce((sum, item) => sum + item.lineTotal, 0);
    assert.equal(
      grandTotal,
      20 * 40000 + 10 * 35000 + 10 * 85000 + 10 * 110000
    );
  });

  it('matches alternate barcodes, SKU, PLU, Persian digits, and weighted scale barcodes; rejects unknown', () => {
    const products = makeSampleProducts();

    const alt = matchBarcodeInCachedProducts('6260101019999', products);
    assert.equal(alt?.product.id, 'p-1');

    const persian = matchBarcodeInCachedProducts('۶۲۶۰۱۰۱۰۱۰۰۲۸', products);
    assert.equal(persian?.product.id, 'p-2');

    const sku = matchBarcodeInCachedProducts('sku-103', products);
    assert.equal(sku?.product.id, 'p-3');

    const plu = matchBarcodeInCachedProducts('405', products);
    assert.equal(plu?.product.id, 'p-5');

    // Scale barcode: prefix 20 + PLU 0405 + weight 01250 (1.250 kg) + check digit 9
    const weighted = matchBarcodeInCachedProducts('200405012509', products, {
      scaleEnabled: true,
      scalePrefix: '20',
      scaleWeightDigits: 5,
      scaleMode: 'weight',
    });
    assert.equal(weighted?.product.id, 'p-5');
    assert.equal(weighted?.quantity, 1.25);

    const unknown = matchBarcodeInCachedProducts('9999999999999', products);
    assert.equal(unknown, null);
  });

  it('persists unfinished draft mid-invoice and restores it across simulated app close/reopen', async () => {
    const backend = new InMemoryOfflineBackend();
    const sim = createSimulatedServerTransport();
    const session1 = new OfflineSyncCoordinator({
      backend,
      transport: sim.transport,
      clientId: 'mob-01',
    });

    const products = makeSampleProducts();
    let cart: OfflineSaleItem[] = [];
    cart = addOrIncrementOfflineCartItem(cart, cachedRowToCatalogProduct(products[0]), 3);
    cart = addOrIncrementOfflineCartItem(cart, cachedRowToCatalogProduct(products[1]), 2);

    const draft: MobileOfflineInvoiceDraft = {
      editingOfflineId: null,
      date: '1405/10/05',
      cart,
      orderDiscount: '5000',
      payOption: 'pos',
      notes: 'در حین تماس تلفنی ذخیره شد',
      selectedContactId: 'c-1',
      customContactName: '',
      customContactPhone: '',
      updatedAt: '2026-12-26T07:45:00.000Z',
    };
    assert.equal(isDraftMeaningful(draft), true);
    await session1.setMeta(MOBILE_OFFLINE_DRAFT_KEY, draft);

    // Simulate closing and reopening the app with a fresh coordinator on the same IndexedDB backend
    const session2 = new OfflineSyncCoordinator({
      backend,
      transport: sim.transport,
      clientId: 'mob-01',
    });
    const restored = await session2.getMeta<MobileOfflineInvoiceDraft>(MOBILE_OFFLINE_DRAFT_KEY);
    assert.ok(restored);
    assert.equal(restored.cart.length, 2);
    assert.equal(restored.orderDiscount, '5000');
    assert.equal(restored.notes, 'در حین تماس تلفنی ذخیره شد');
    assert.equal(restored.payOption, 'pos');

    await session2.setMeta(MOBILE_OFFLINE_DRAFT_KEY, null);
    const cleared = await session2.getMeta<MobileOfflineInvoiceDraft | null>(MOBILE_OFFLINE_DRAFT_KEY);
    assert.equal(cleared, null);
  });

  it('queues offline invoice in airplane mode, survives dropped ACK on reconnect, and syncs once with official number', async () => {
    const backend = new InMemoryOfflineBackend();
    const sim = createSimulatedServerTransport();
    const coordinator1 = new OfflineSyncCoordinator({
      backend,
      transport: sim.transport,
      clientId: 'mob-09',
    });

    // Airplane mode enqueue
    sim.setOnline(false);
    const queued = await coordinator1.enqueue('invoice_create', {
      source: 'offline_mobile_pos',
      items: [{ productId: 'p-1', quantity: 2, unitPrice: 40000 }],
      totalAmount: 80000,
    });
    assert.equal(queued.status, 'pending');
    assert.match(queued.tempNumber, /^TMP-/);

    // Reconnect, but server commits and ACK drops mid-flight
    sim.setOnline(true);
    sim.dropNextAckAfterCommit();
    const firstAttempt = await coordinator1.flushPending();
    assert.equal(firstAttempt.stoppedOffline, true);
    assert.equal(firstAttempt.sent.length, 0);
    assert.equal(sim.getCommittedCount(), 1);

    const afterDrop = await coordinator1.listAll();
    assert.equal(afterDrop[0].status, 'pending');
    assert.equal(afterDrop[0].operationId, queued.operationId);

    // App restarts and retries — must NOT create a duplicate invoice
    const coordinator2 = new OfflineSyncCoordinator({
      backend,
      transport: sim.transport,
      clientId: 'mob-09',
    });
    const retryAttempt = await coordinator2.flushPending();
    assert.equal(retryAttempt.stoppedOffline, false);
    assert.equal(retryAttempt.sent.length, 1);
    assert.equal(retryAttempt.sent[0].duplicate, true);
    assert.equal(retryAttempt.sent[0].officialNumber, 'INV-1405-0101');
    assert.match(retryAttempt.sent[0].message, /ارسال شد/);
    assert.equal(sim.getCommittedCount(), 1);

    const finalQueue = await coordinator2.listAll();
    assert.equal(finalQueue[0].status, 'sent');
    assert.equal(finalQueue[0].officialNumber, 'INV-1405-0101');
    assert.equal(finalQueue[0].isDuplicateReceipt, true);
  });
});
