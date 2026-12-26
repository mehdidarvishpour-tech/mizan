import type { Contact, PaymentMethod, Product, StoreSettings } from '../types/store';
import { todayISODate, toPersianDigits } from './format';

export const OFFLINE_QUEUE_KEY = 'mizan_offline_sales_queue_v1';
export const OFFLINE_CATALOG_KEY = 'mizan_offline_catalog_v1';
export const OFFLINE_SYNCED_IDS_KEY = 'mizan_offline_synced_ids_v1';
export const OFFLINE_DEVICE_LABEL_KEY = 'mizan_offline_device_label_v1';
export const OFFLINE_SYNC_URL_KEY = 'mizan_offline_sync_url_v1';
export const OFFLINE_QUEUE_EVENT = 'mizan:offline-queue-updated';

export const TRANSFER_CODE_PREFIX = 'MIZAN-OFF1:';
export const CATALOG_CODE_PREFIX = 'MIZAN-CAT1:';

export type OfflineInvoiceStatus = 'pending' | 'synced' | 'error';

export interface OfflineSaleItem {
  productId: string;
  productName: string;
  sku: string;
  barcode?: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  lineDiscount: number;
  lineTotal: number;
}

export interface OfflineSaleInvoice {
  offlineId: string;
  localNumber: string;
  date: string; // ISO YYYY-MM-DD
  createdAt: string; // ISO timestamp
  deviceLabel: string;
  contactId: string; // existing Contact.id or '' for walk-in/new
  contactName: string;
  contactPhone?: string;
  items: OfflineSaleItem[];
  subtotal: number;
  discount: number;
  taxPercent: number;
  taxAmount: number;
  totalAmount: number;
  paidAmount: number;
  paymentMethod: PaymentMethod;
  notes?: string;
  status: OfflineInvoiceStatus;
  syncedInvoiceId?: string;
  syncedInvoiceNumber?: string;
  syncedVoucherNumber?: string;
  syncedAt?: string;
  errorMessage?: string;
}

export interface OfflineCatalogSnapshot {
  version: 1;
  exportedAt: string;
  storeName: string;
  taxEnabled: boolean;
  defaultTaxPercent: number;
  products: Array<{
    id: string;
    sku: string;
    barcode?: string;
    name: string;
    category: string;
    unit: Product['unit'];
    salePrice: number;
    stock: number;
  }>;
  contacts: Array<{
    id: string;
    code: string;
    name: string;
    phone: string;
    role: Contact['role'];
  }>;
}

export type OfflineCatalogProduct = OfflineCatalogSnapshot['products'][number];

export interface OfflineTransferPackage {
  kind: 'mizan_offline_sales';
  version: 1;
  exportedAt: string;
  deviceLabel: string;
  invoices: OfflineSaleInvoice[];
}

function emitQueueUpdated() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OFFLINE_QUEUE_EVENT));
  }
}

function safeParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function loadOfflineQueue(): OfflineSaleInvoice[] {
  if (typeof localStorage === 'undefined') return [];
  const data = safeParse<OfflineSaleInvoice[]>(localStorage.getItem(OFFLINE_QUEUE_KEY), []);
  return Array.isArray(data) ? data : [];
}

export function saveOfflineQueue(queue: OfflineSaleInvoice[]): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(queue));
  emitQueueUpdated();
}

export function getPendingOfflineCount(): number {
  return loadOfflineQueue().filter((inv) => inv.status === 'pending' || inv.status === 'error').length;
}

export function loadSyncedOfflineIds(): Set<string> {
  if (typeof localStorage === 'undefined') return new Set();
  const arr = safeParse<string[]>(localStorage.getItem(OFFLINE_SYNCED_IDS_KEY), []);
  return new Set(Array.isArray(arr) ? arr : []);
}

export function markOfflineIdSynced(offlineId: string): void {
  if (typeof localStorage === 'undefined') return;
  const set = loadSyncedOfflineIds();
  set.add(offlineId);
  localStorage.setItem(OFFLINE_SYNCED_IDS_KEY, JSON.stringify(Array.from(set)));
}

export function loadDeviceLabel(): string {
  if (typeof localStorage === 'undefined') return 'موبایل فروش';
  const stored = localStorage.getItem(OFFLINE_DEVICE_LABEL_KEY);
  return stored && stored.trim() ? stored.trim() : 'موبایل فروش';
}

export function saveDeviceLabel(label: string): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(OFFLINE_DEVICE_LABEL_KEY, label.trim() || 'موبایل فروش');
}

export function loadSyncWebhookUrl(): string {
  if (typeof localStorage === 'undefined') return '';
  return localStorage.getItem(OFFLINE_SYNC_URL_KEY) ?? '';
}

export function saveSyncWebhookUrl(url: string): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(OFFLINE_SYNC_URL_KEY, url.trim());
}

export function buildCatalogSnapshot(
  products: Product[],
  contacts: Contact[],
  settings: StoreSettings
): OfflineCatalogSnapshot {
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    storeName: settings.storeName,
    taxEnabled: Boolean(settings.taxEnabled),
    defaultTaxPercent: settings.taxEnabled ? Number(settings.defaultTaxPercent ?? 0) : 0,
    products: products
      .filter((p) => p.isActive !== false)
      .map((p) => ({
        id: p.id,
        sku: p.sku,
        barcode: p.barcode,
        name: p.name,
        category: p.category,
        unit: p.unit,
        salePrice: p.salePrice,
        stock: p.stock,
      })),
    contacts: contacts
      .filter((c) => c.role === 'buyer' || c.role === 'both')
      .map((c) => ({
        id: c.id,
        code: c.code,
        name: c.name,
        phone: c.phone,
        role: c.role,
      })),
  };
}

export function saveCatalogSnapshot(snapshot: OfflineCatalogSnapshot): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(OFFLINE_CATALOG_KEY, JSON.stringify(snapshot));
}

export function loadCatalogSnapshot(): OfflineCatalogSnapshot | null {
  if (typeof localStorage === 'undefined') return null;
  const parsed = safeParse<OfflineCatalogSnapshot | null>(
    localStorage.getItem(OFFLINE_CATALOG_KEY),
    null
  );
  if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.products)) return null;
  return parsed;
}

export function generateOfflineLocalNumber(existing: OfflineSaleInvoice[]): string {
  const datePart = todayISODate().replace(/-/g, '').slice(2); // YYMMDD
  const seq = existing.length + 1;
  return `آف-${toPersianDigits(datePart)}-${toPersianDigits(String(seq).padStart(3, '0'))}`;
}

export function createOfflineId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `off-${crypto.randomUUID()}`;
  }
  return `off-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

// UTF-8 safe base64 encoding/decoding for Persian text transfer codes
function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToUtf8(b64: string): string {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function buildTransferPackage(
  invoices: OfflineSaleInvoice[],
  deviceLabel: string
): OfflineTransferPackage {
  return {
    kind: 'mizan_offline_sales',
    version: 1,
    exportedAt: new Date().toISOString(),
    deviceLabel: deviceLabel.trim() || 'موبایل فروش',
    invoices: invoices.map((inv) => ({
      ...inv,
      status: 'pending',
    })),
  };
}

export function encodeTransferCode(pkg: OfflineTransferPackage): string {
  return `${TRANSFER_CODE_PREFIX}${utf8ToBase64(JSON.stringify(pkg))}`;
}

export function encodeCatalogCode(snapshot: OfflineCatalogSnapshot): string {
  return `${CATALOG_CODE_PREFIX}${utf8ToBase64(JSON.stringify(snapshot))}`;
}

export function downloadJsonFile(data: unknown, filename: string): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function isValidOfflineInvoice(raw: unknown): raw is OfflineSaleInvoice {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Partial<OfflineSaleInvoice>;
  return (
    typeof obj.offlineId === 'string' &&
    obj.offlineId.length > 0 &&
    typeof obj.date === 'string' &&
    Array.isArray(obj.items) &&
    obj.items.length > 0 &&
    typeof obj.totalAmount === 'number'
  );
}

export function parseTransferInput(
  input: string
): { ok: true; pkg: OfflineTransferPackage } | { ok: false; error: string } {
  const trimmed = input.trim();
  if (!trimmed) {
    return { ok: false, error: 'متن یا فایل انتقال خالی است.' };
  }

  let jsonText = trimmed;
  if (trimmed.startsWith(TRANSFER_CODE_PREFIX)) {
    try {
      jsonText = base64ToUtf8(trimmed.slice(TRANSFER_CODE_PREFIX.length).trim());
    } catch {
      return { ok: false, error: 'کد انتقال معتبر نیست یا ناقص کپی شده است.' };
    }
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return { ok: false, error: 'ساختار فایل یا کد انتقال نامعتبر است (JSON خوانده نشد).' };
  }

  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Partial<OfflineTransferPackage> & { invoices?: unknown };
    if (Array.isArray(obj.invoices)) {
      const valid = obj.invoices.filter(isValidOfflineInvoice);
      if (valid.length === 0) {
        return { ok: false, error: 'هیچ فاکتور معتبری در بسته انتقال یافت نشد.' };
      }
      return {
        ok: true,
        pkg: {
          kind: 'mizan_offline_sales',
          version: 1,
          exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : new Date().toISOString(),
          deviceLabel: typeof obj.deviceLabel === 'string' ? obj.deviceLabel : 'دستگاه موبایل',
          invoices: valid,
        },
      };
    }
  }

  return { ok: false, error: 'این فایل مربوط به بسته انتقال فاکتورهای آفلاین میزان نیست.' };
}

export function parseCatalogInput(
  input: string
): { ok: true; snapshot: OfflineCatalogSnapshot } | { ok: false; error: string } {
  const trimmed = input.trim();
  if (!trimmed) return { ok: false, error: 'متن یا فایل کاتالوگ خالی است.' };

  let jsonText = trimmed;
  if (trimmed.startsWith(CATALOG_CODE_PREFIX)) {
    try {
      jsonText = base64ToUtf8(trimmed.slice(CATALOG_CODE_PREFIX.length).trim());
    } catch {
      return { ok: false, error: 'کد کاتالوگ معتبر نیست یا ناقص کپی شده است.' };
    }
  }

  try {
    const parsed = JSON.parse(jsonText) as Partial<OfflineCatalogSnapshot>;
    if (
      parsed &&
      Array.isArray(parsed.products) &&
      Array.isArray(parsed.contacts) &&
      typeof parsed.storeName === 'string'
    ) {
      return {
        ok: true,
        snapshot: {
          version: 1,
          exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : new Date().toISOString(),
          storeName: parsed.storeName,
          taxEnabled: Boolean(parsed.taxEnabled),
          defaultTaxPercent: Number(parsed.defaultTaxPercent ?? 0),
          products: parsed.products,
          contacts: parsed.contacts,
        },
      };
    }
  } catch {
    return { ok: false, error: 'فایل یا کد کاتالوگ قابل خواندن نیست.' };
  }

  return { ok: false, error: 'ساختار کاتالوگ آفلاین میزان معتبر نیست.' };
}

export async function postTransferPackageToUrl(
  url: string,
  pkg: OfflineTransferPackage
): Promise<{ ok: true; status: number } | { ok: false; error: string }> {
  const trimmed = url.trim();
  if (!trimmed) {
    return { ok: false, error: 'آدرس سرور همگام‌سازی وارد نشده است.' };
  }
  try {
    const parsedUrl = new URL(trimmed);
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      return { ok: false, error: 'آدرس سرور باید با https:// یا http:// شروع شود.' };
    }
  } catch {
    return { ok: false, error: 'فرمت آدرس سرور معتبر نیست.' };
  }

  try {
    const response = await fetch(trimmed, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(pkg),
    });
    if (!response.ok) {
      return {
        ok: false,
        error: `پاسخ ناموفق از سرور (کد ${toPersianDigits(response.status)}). می‌توانید از فایل یا کد انتقال استفاده کنید.`,
      };
    }
    return { ok: true, status: response.status };
  } catch {
    return {
      ok: false,
      error: 'اتصال به آدرس سرور برقرار نشد (احتمالاً آفلاین هستید یا محدودیت CORS وجود دارد).',
    };
  }
}

export function formatOfflineTimestamp(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(d);
  } catch {
    return iso;
  }
}
