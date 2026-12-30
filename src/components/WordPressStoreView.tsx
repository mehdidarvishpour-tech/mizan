import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Globe,
  Link2,
  Loader2,
  Package,
  RefreshCw,
  ShoppingBag,
  Unlink,
  UploadCloud,
  AlertTriangle,
  ReceiptText,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useFormCrashDraft } from '../context/CrashRecoveryContext';
import type { WordPressOrderRecord, WordPressStoreConfig } from '../types/store';
import { formatJalaliDate, formatNumber, formatToman, todayISODate, toPersianDigits } from '../utils/format';

type WpTab = 'connection' | 'catalog' | 'orders' | 'plugin';

const ORDER_STATUS_LABELS: Record<string, string> = {
  pending: 'در انتظار پرداخت',
  processing: 'در حال پردازش',
  'on-hold': 'در انتظار بررسی',
  completed: 'تکمیل شده',
  cancelled: 'لغو شده',
  refunded: 'مسترد شده',
  failed: 'ناموفق',
};

const DEFAULT_WP_CONFIG: WordPressStoreConfig = {
  siteUrl: '',
  priceMarkupPercent: 0,
  roundToThousands: true,
  syncStock: true,
  defaultStatus: 'publish',
  autoImportOrders: false,
  currencyUnit: 'toman',
  productLinks: {},
};

function computeWebsitePrice(baseToman: number, cfg: WordPressStoreConfig): number {
  let price = baseToman * (1 + (cfg.priceMarkupPercent || 0) / 100);
  if (cfg.roundToThousands) {
    price = Math.round(price / 1000) * 1000;
  } else {
    price = Math.round(price);
  }
  if (cfg.currencyUnit === 'rial') {
    price *= 10;
  }
  return Math.max(0, price);
}

export const WordPressStoreView: React.FC = () => {
  const { state, updateSettings, createInvoice, addContact, notify } = useStore();
  const cfg = useMemo<WordPressStoreConfig>(
    () => ({ ...DEFAULT_WP_CONFIG, ...(state.settings.wordpressConfig ?? {}) }),
    [state.settings.wordpressConfig]
  );

  const [tab, setTab] = useState<WpTab>('connection');
  const [siteUrl, setSiteUrl] = useState(cfg.siteUrl ?? '');
  const [consumerKey, setConsumerKey] = useState('');
  const [consumerSecret, setConsumerSecret] = useState('');
  const [connStatus, setConnStatus] = useState<{
    connected: boolean;
    siteUrl?: string;
    wcVersion?: string;
    wpVersion?: string;
    source?: string;
    error?: string;
    solutions?: string[];
  }>({ connected: false });
  const [isConnecting, setIsConnecting] = useState(false);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [productSearch, setProductSearch] = useState('');
  const [isSyncingCatalog, setIsSyncingCatalog] = useState(false);
  const [syncResultMsg, setSyncResultMsg] = useState<string | null>(null);

  const [orders, setOrders] = useState<WordPressOrderRecord[]>(() => state.wordpressOrders ?? []);
  const [orderStatusFilter, setOrderStatusFilter] = useState('any');
  const [isFetchingOrders, setIsFetchingOrders] = useState(false);
  const [importingOrderId, setImportingOrderId] = useState<number | null>(null);

  // NOTE: Intentionally excludes consumerKey / consumerSecret so API credentials are NEVER persisted to localStorage.
  useFormCrashDraft<{ siteUrl: string }>({
    formId: 'wordpress_site_url_form',
    view: 'wordpress_store',
    label: 'آدرس فروشگاه ووکامرس',
    summary: siteUrl.trim() || undefined,
    isDirty: siteUrl.trim() !== (cfg.siteUrl ?? '').trim() && siteUrl.trim().length > 0,
    data: { siteUrl },
    onRestore: (d) => {
      if (d && typeof d.siteUrl === 'string') setSiteUrl(d.siteUrl);
    },
  });

  const saveConfig = (patch: Partial<WordPressStoreConfig>) => {
    updateSettings({
      wordpressConfig: {
        ...cfg,
        ...patch,
      },
    });
  };

  useEffect(() => {
    fetch('/api/wordpress/status', { credentials: 'include' })
      .then(async (r) => {
        if (!r.ok) return;
        const data = (await r.json()) as {
          connected?: boolean;
          siteUrl?: string;
          source?: string;
        };
        if (data.connected) {
          setConnStatus({
            connected: true,
            siteUrl: data.siteUrl,
            source: data.source,
          });
          if (data.siteUrl && !siteUrl) setSiteUrl(data.siteUrl);
        }
      })
      .catch(() => {
        // offline
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return state.products;
    return state.products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode || '').toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
    );
  }, [state.products, productSearch]);

  const linkedCount = Object.keys(cfg.productLinks ?? {}).length;

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsConnecting(true);
    setConnStatus((prev) => ({ ...prev, error: undefined, solutions: undefined }));
    try {
      const resp = await fetch('/api/wordpress/connect', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          siteUrl: siteUrl.trim(),
          consumerKey: consumerKey.trim() || undefined,
          consumerSecret: consumerSecret.trim() || undefined,
        }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        siteUrl?: string;
        wcVersion?: string;
        wpVersion?: string;
        error?: string;
        solutions?: string[];
      };
      if (!resp.ok || !data.ok) {
        setConnStatus({
          connected: false,
          error: data.error || 'خطا در اتصال به وردپرس.',
          solutions: data.solutions,
        });
        notify(data.error || 'اتصال به وردپرس برقرار نشد.', 'error');
        return;
      }
      saveConfig({ siteUrl: data.siteUrl || siteUrl.trim() });
      setConsumerKey('');
      setConsumerSecret('');
      setConnStatus({
        connected: true,
        siteUrl: data.siteUrl || siteUrl.trim(),
        wcVersion: data.wcVersion,
        wpVersion: data.wpVersion,
      });
      notify('اتصال امن به فروشگاه ووکامرس برقرار شد.', 'success');
    } catch {
      setConnStatus({
        connected: false,
        error: 'ارتباط با سرور برنامه برقرار نشد.',
        solutions: ['وضعیت اینترنت یا در دسترس بودن سرور برنامه را بررسی کنید.'],
      });
    } finally {
      setIsConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    await fetch('/api/wordpress/disconnect', { method: 'POST', credentials: 'include' }).catch(() => {});
    setConnStatus({ connected: false });
    notify('اتصال فروشگاه وردپرس قطع شد.', 'info');
  };

  const handleToggleSelectAll = () => {
    if (selectedIds.size === filteredProducts.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredProducts.map((p) => p.id)));
    }
  };

  const handleSyncCatalog = async () => {
    const targets =
      selectedIds.size > 0
        ? state.products.filter((p) => selectedIds.has(p.id))
        : state.products.slice(0, 50);

    if (targets.length === 0) {
      notify('کالایی برای ارسال انتخاب نشده است.', 'error');
      return;
    }

    setIsSyncingCatalog(true);
    setSyncResultMsg(null);
    try {
      const items = targets.map((p) => ({
        localProductId: p.id,
        sku: p.sku,
        name: p.name,
        description: `${p.category}${p.subCategory ? ` — ${p.subCategory}` : ''}`,
        category: p.category,
        regularPrice: computeWebsitePrice(p.salePrice, cfg),
        stockQuantity: Math.max(0, Math.round(p.stock)),
        manageStock: cfg.syncStock,
        wpProductId: cfg.productLinks?.[p.id]?.wpProductId,
        status: cfg.defaultStatus,
      }));

      const resp = await fetch('/api/wordpress/sync-products', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        created?: Array<{ localProductId: string; wpProductId: number; permalink?: string }>;
        updated?: Array<{ localProductId: string; wpProductId: number; permalink?: string }>;
        errors?: Array<{ localProductId: string; sku: string; message: string }>;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        notify(data.error || 'ارسال کالاها به وردپرس ناموفق بود.', 'error');
        return;
      }

      const nextLinks = { ...(cfg.productLinks ?? {}) };
      const now = new Date().toISOString();
      const applyLink = (row: { localProductId: string; wpProductId: number; permalink?: string }) => {
        const prod = state.products.find((p) => p.id === row.localProductId);
        if (!prod) return;
        nextLinks[row.localProductId] = {
          wpProductId: row.wpProductId,
          permalink: row.permalink,
          lastSyncedPrice: computeWebsitePrice(prod.salePrice, cfg),
          lastSyncedStock: prod.stock,
          lastSyncedAt: now,
        };
      };
      for (const r of data.created ?? []) applyLink(r);
      for (const r of data.updated ?? []) applyLink(r);
      for (const err of data.errors ?? []) {
        const prev = nextLinks[err.localProductId];
        if (prev) nextLinks[err.localProductId] = { ...prev, lastError: err.message };
      }

      saveConfig({ productLinks: nextLinks, lastCatalogSyncAt: now });
      const msg = `ایجاد شده: ${formatNumber((data.created ?? []).length)} | به‌روزرسانی‌شده: ${formatNumber((data.updated ?? []).length)} | خطا: ${formatNumber((data.errors ?? []).length)}`;
      setSyncResultMsg(msg);
      notify(`ارسال کالا و قیمت به وردپرس انجام شد (${msg}).`, (data.errors ?? []).length > 0 ? 'info' : 'success');
    } catch {
      notify('خطا در ارتباط با سرور هنگام ارسال کالاها به وردپرس.', 'error');
    } finally {
      setIsSyncingCatalog(false);
    }
  };

  const handleExportWooCsv = () => {
    const header = ['SKU', 'Name', 'Type', 'Published', 'Regular price', 'Manage stock?', 'Stock', 'Categories', 'Description'];
    const rows = state.products.map((p) => [
      p.sku,
      p.name,
      'simple',
      cfg.defaultStatus === 'publish' ? '1' : '0',
      String(computeWebsitePrice(p.salePrice, cfg)),
      cfg.syncStock ? '1' : '0',
      String(Math.max(0, Math.round(p.stock))),
      p.category,
      `${p.category}${p.subCategory ? ` — ${p.subCategory}` : ''}`.replace(/[\r\n]+/g, ' '),
    ]);
    const csv = '\uFEFF' + [header, ...rows].map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `woocommerce-products-${todayISODate()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    notify('فایل CSV استاندارد ووکامرس آماده و دانلود شد.', 'success');
  };

  const handleFetchOrders = async () => {
    setIsFetchingOrders(true);
    try {
      const resp = await fetch('/api/wordpress/orders', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: orderStatusFilter, perPage: 50 }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        orders?: Array<Omit<WordPressOrderRecord, 'id'>>;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        notify(data.error || 'خطا در دریافت سفارشات از وردپرس.', 'error');
        return;
      }
      const existingByWpId = new Map<number, WordPressOrderRecord>();
      for (const o of orders) existingByWpId.set(o.wpOrderId, o);

      const merged: WordPressOrderRecord[] = (data.orders ?? []).map((o) => {
        const prev = existingByWpId.get(o.wpOrderId);
        return {
          ...o,
          id: prev?.id ?? `wp-ord-${o.wpOrderId}`,
          importedInvoiceId: prev?.importedInvoiceId,
          importedInvoiceNumber: prev?.importedInvoiceNumber,
          importedAt: prev?.importedAt,
        };
      });
      setOrders(merged);
      saveConfig({ lastOrderSyncAt: new Date().toISOString() });
      notify(`${formatNumber(merged.length)} سفارش از فروشگاه وردپرس دریافت شد.`, 'success');
    } catch {
      notify('خطا در برقراری ارتباط با سرویس سفارشات وردپرس.', 'error');
    } finally {
      setIsFetchingOrders(false);
    }
  };

  const handleUpdateOrderStatus = async (wpOrderId: number, nextStatus: string) => {
    const resp = await fetch('/api/wordpress/orders/update-status', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ wpOrderId, status: nextStatus }),
    });
    const data = (await resp.json()) as { ok?: boolean; error?: string };
    if (!resp.ok || !data.ok) {
      notify(data.error || 'به‌روزرسانی وضعیت سفارش در وردپرس انجام نشد.', 'error');
      return;
    }
    setOrders((prev) => prev.map((o) => (o.wpOrderId === wpOrderId ? { ...o, status: nextStatus } : o)));
    notify('وضعیت سفارش در سایت وردپرس به‌روزرسانی شد.', 'success');
  };

  const handleImportOrderAsInvoice = (order: WordPressOrderRecord) => {
    if (order.importedInvoiceId) {
      notify(`این سفارش قبلاً با فاکتور ${order.importedInvoiceNumber} ثبت شده است.`, 'info');
      return;
    }
    setImportingOrderId(order.wpOrderId);
    try {
      let contact = state.contacts.find(
        (c) =>
          (order.customerPhone && c.phone === order.customerPhone) ||
          c.name.trim() === order.customerName.trim()
      );
      if (!contact) {
        contact = addContact({
          name: order.customerName || 'مشتری فروشگاه وردپرس',
          role: 'buyer',
          phone: order.customerPhone || '',
          address: order.customerAddress || '',
          notes: `ایجادشده از سفارش وردپرس #${order.orderNumber}`,
          openingBalance: 0,
        });
      }

      const invoiceItems = order.items
        .map((li) => {
          const prod =
            state.products.find((p) => li.sku && p.sku.toLowerCase() === li.sku.toLowerCase()) ??
            state.products.find((p) => p.name.trim() === li.name.trim());
          if (!prod) return null;
          const unitPriceToman =
            order.currency.toUpperCase() === 'IRR' ? Math.round(li.unitPrice / 10) : Math.round(li.unitPrice);
          return {
            productId: prod.id,
            quantity: Math.max(1, li.quantity),
            unitPrice: unitPriceToman > 0 ? unitPriceToman : prod.salePrice,
            lineDiscount: 0,
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      if (invoiceItems.length === 0) {
        notify('هیچ‌یک از اقلام این سفارش با کد یا نام کالاهای داخل میزان تطابق نداشت.', 'error');
        return;
      }

      const discountToman =
        order.currency.toUpperCase() === 'IRR'
          ? Math.round(order.discountTotal / 10)
          : Math.round(order.discountTotal);

      const totalToman = invoiceItems.reduce((s, it) => s + it.quantity * it.unitPrice, 0) - discountToman;
      const isPaidOnline = order.status === 'processing' || order.status === 'completed';

      const res = createInvoice({
        type: 'sale',
        date: order.dateCreated.slice(0, 10) || todayISODate(),
        contactId: contact.id,
        items: invoiceItems,
        discount: Math.max(0, discountToman),
        taxPercent: 0,
        paidAmount: isPaidOnline ? Math.max(0, totalToman) : 0,
        paymentMethod: 'bank_transfer',
        notes: `سفارش فروشگاه اینترنتی وردپرس #${order.orderNumber}${order.customerNote ? ` — ${order.customerNote}` : ''}`,
      });

      if (!res.ok || !res.invoice) {
        notify(res.error || 'خطا در تبدیل سفارش به فاکتور فروش.', 'error');
        return;
      }

      setOrders((prev) =>
        prev.map((o) =>
          o.wpOrderId === order.wpOrderId
            ? {
                ...o,
                importedInvoiceId: res.invoice!.id,
                importedInvoiceNumber: res.invoice!.invoiceNumber,
                importedAt: new Date().toISOString(),
              }
            : o
        )
      );
      notify(`سفارش #${order.orderNumber} با موفقیت به فاکتور فروش ${res.invoice.invoiceNumber} تبدیل شد.`, 'success');
    } finally {
      setImportingOrderId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Summary Strip */}
      <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-200">
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">وضعیت اتصال ووکامرس</div>
          <div className={`mt-2 text-lg font-bold ${connStatus.connected ? 'text-emerald-700' : 'text-slate-700'}`}>
            {connStatus.connected ? 'متصل و آماده همگام‌سازی' : 'متصل نشده'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 truncate" dir="ltr">
            {connStatus.siteUrl || cfg.siteUrl || 'آدرس سایت تنظیم نشده'}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">کالاهای متصل به سایت</div>
          <div className="mt-2 text-xl font-bold text-slate-900 tabular-nums">
            {formatNumber(linkedCount)} <span className="text-xs font-normal text-slate-500">از {formatNumber(state.products.length)} کالا</span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
            آخرین ارسال: {cfg.lastCatalogSyncAt ? formatJalaliDate(cfg.lastCatalogSyncAt.slice(0, 10)) : 'انجام نشده'}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">سفارشات دریافت‌شده</div>
          <div className="mt-2 text-xl font-bold text-teal-800 tabular-nums">
            {formatNumber(orders.length)} <span className="text-xs font-normal text-slate-500">سفارش</span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
            تبدیل‌شده به فاکتور: {formatNumber(orders.filter((o) => o.importedInvoiceId).length)}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">سیاست قیمت‌گذاری سایت</div>
          <div className="mt-2 text-xl font-bold text-slate-900 tabular-nums">
            {cfg.priceMarkupPercent >= 0 ? `+${formatNumber(cfg.priceMarkupPercent)}٪` : `${formatNumber(cfg.priceMarkupPercent)}٪`}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            واحد: {cfg.currencyUnit === 'rial' ? 'ریال' : 'تومان'} · {cfg.syncStock ? 'موجودی همگام' : 'بدون کنترل موجودی'}
          </div>
        </div>
      </div>

      {/* Main Tabbed Container */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="flex flex-wrap items-center gap-1 px-4 pt-3 border-b border-slate-200 bg-slate-50/70">
          {(
            [
              ['connection', 'اتصال و تنظیمات وردپرس', Globe],
              ['catalog', 'ارسال کالا، قیمت و موجودی', UploadCloud],
              ['orders', 'سفارشات دریافتی سایت', ShoppingBag],
              ['plugin', 'افزونه و راهنمای راه‌اندازی', Download],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-bold border-b-2 transition-colors whitespace-nowrap ${
                tab === id
                  ? 'border-teal-700 text-teal-800 bg-white rounded-t-lg'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        {/* 1. Connection & Settings */}
        {tab === 'connection' && (
          <div className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-6">
            <form onSubmit={handleConnect} className="lg:col-span-7 space-y-4">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                <h3 className="text-sm font-bold text-slate-900">اتصال مستقیم به فروشگاه WooCommerce</h3>
                {connStatus.connected && (
                  <button
                    type="button"
                    onClick={handleDisconnect}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-rose-700 hover:underline"
                  >
                    <Unlink className="w-3.5 h-3.5" />
                    <span>قطع اتصال</span>
                  </button>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  آدرس کامل فروشگاه وردپرسی (با HTTPS)
                </label>
                <input
                  type="url"
                  dir="ltr"
                  required
                  value={siteUrl}
                  onChange={(e) => setSiteUrl(e.target.value)}
                  placeholder="https://shop.yourdomain.ir"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg text-left"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Consumer Key (شروع با ck_)
                  </label>
                  <input
                    type="password"
                    dir="ltr"
                    value={consumerKey}
                    onChange={(e) => setConsumerKey(e.target.value)}
                    placeholder="ck_xxxxxxxxxxxxxxxx"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg text-left font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Consumer Secret (شروع با cs_)
                  </label>
                  <input
                    type="password"
                    dir="ltr"
                    value={consumerSecret}
                    onChange={(e) => setConsumerSecret(e.target.value)}
                    placeholder="cs_xxxxxxxxxxxxxxxx"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg text-left font-mono"
                  />
                </div>
              </div>

              <p className="text-[11px] text-slate-500 leading-5">
                کلیدهای API فقط در نشست امن سمت سرور نگهداری می‌شوند و در مرورگر یا حافظه محلی ذخیره نمی‌گردند.
              </p>

              {connStatus.error && (
                <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 space-y-1.5">
                  <div className="font-bold flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>{connStatus.error}</span>
                  </div>
                  {connStatus.solutions && (
                    <ul className="list-disc pr-5 space-y-0.5 text-[11px] text-rose-700">
                      {connStatus.solutions.map((s) => (
                        <li key={s}>{s}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {connStatus.connected && (
                <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    متصل به <strong dir="ltr">{connStatus.siteUrl}</strong>
                    {connStatus.wcVersion ? ` · WooCommerce ${connStatus.wcVersion}` : ''}
                    {connStatus.wpVersion ? ` · WordPress ${connStatus.wpVersion}` : ''}
                  </span>
                </div>
              )}

              <button
                type="submit"
                disabled={isConnecting}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg transition-colors"
              >
                {isConnecting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Link2 className="w-4 h-4" />}
                <span>تست اتصال و ذخیره امن</span>
              </button>
            </form>

            {/* Sync Rules */}
            <div className="lg:col-span-5 bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-4">
              <h3 className="text-sm font-bold text-slate-900 pb-2 border-b border-slate-200">
                قوانین ارسال قیمت و موجودی به سایت
              </h3>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">درصد افزایش/تخفیف قیمت</label>
                  <input
                    type="number"
                    value={cfg.priceMarkupPercent}
                    onChange={(e) => saveConfig({ priceMarkupPercent: Number(e.target.value) || 0 })}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">واحد پول فروشگاه سایت</label>
                  <select
                    value={cfg.currencyUnit}
                    onChange={(e) => saveConfig({ currencyUnit: e.target.value === 'rial' ? 'rial' : 'toman' })}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="toman">تومان</option>
                    <option value="rial">ریال (ضرب در ۱۰)</option>
                  </select>
                </div>
              </div>

              <div className="space-y-2.5 text-xs">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cfg.roundToThousands}
                    onChange={(e) => saveConfig({ roundToThousands: e.target.checked })}
                    className="rounded border-slate-300 text-teal-700"
                  />
                  <span>رُند کردن قیمت ارسالی به نزدیک‌ترین ۱٬۰۰۰ تومان</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cfg.syncStock}
                    onChange={(e) => saveConfig({ syncStock: e.target.checked })}
                    className="rounded border-slate-300 text-teal-700"
                  />
                  <span>ارسال و مدیریت خودکار موجودی انبار در سایت</span>
                </label>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="font-semibold text-slate-700">وضعیت انتشار محصولات جدید:</span>
                  <select
                    value={cfg.defaultStatus}
                    onChange={(e) => saveConfig({ defaultStatus: e.target.value === 'draft' ? 'draft' : 'publish' })}
                    className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="publish">منتشر شده (عمومی)</option>
                    <option value="draft">پیش‌نویس (بررسی مدیر)</option>
                  </select>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 2. Catalog & Price Sync */}
        {tab === 'catalog' && (
          <div className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <input
                type="text"
                value={productSearch}
                onChange={(e) => setProductSearch(e.target.value)}
                placeholder="جستجو در کالاها بر اساس نام، کد یا گروه..."
                className="flex-1 min-w-[220px] max-w-md px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportWooCsv}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>خروجی CSV ووکامرس</span>
                </button>
                <button
                  type="button"
                  disabled={isSyncingCatalog}
                  onClick={handleSyncCatalog}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg"
                >
                  {isSyncingCatalog ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UploadCloud className="w-3.5 h-3.5" />}
                  <span>
                    ارسال {selectedIds.size > 0 ? `${formatNumber(selectedIds.size)} کالای انتخابی` : 'کالاها'} به وردپرس
                  </span>
                </button>
              </div>
            </div>

            {syncResultMsg && (
              <div className="p-3 rounded-lg bg-teal-50 border border-teal-200 text-xs text-teal-900 font-medium tabular-nums">
                نتیجه آخرین همگام‌سازی: {syncResultMsg}
              </div>
            )}

            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-xs text-right">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="py-2.5 px-3 w-10 text-center">
                      <input
                        type="checkbox"
                        checked={filteredProducts.length > 0 && selectedIds.size === filteredProducts.length}
                        onChange={handleToggleSelectAll}
                      />
                    </th>
                    <th className="py-2.5 px-3">کد / کالا</th>
                    <th className="py-2.5 px-3 text-left">قیمت فروش میزان</th>
                    <th className="py-2.5 px-3 text-left">قیمت ارسالی سایت</th>
                    <th className="py-2.5 px-3 text-center">موجودی</th>
                    <th className="py-2.5 px-3">وضعیت اتصال</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredProducts.map((p) => {
                    const link = cfg.productLinks?.[p.id];
                    const webPrice = computeWebsitePrice(p.salePrice, cfg);
                    return (
                      <tr key={p.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-3 text-center">
                          <input
                            type="checkbox"
                            checked={selectedIds.has(p.id)}
                            onChange={() => {
                              const next = new Set(selectedIds);
                              if (next.has(p.id)) next.delete(p.id);
                              else next.add(p.id);
                              setSelectedIds(next);
                            }}
                          />
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-slate-900">{p.name}</div>
                          <div className="text-[11px] text-slate-400 tabular-nums">{p.sku} · {p.category}</div>
                        </td>
                        <td className="py-2.5 px-3 text-left tabular-nums text-slate-700">{formatToman(p.salePrice)}</td>
                        <td className="py-2.5 px-3 text-left tabular-nums font-bold text-teal-800">
                          {formatNumber(webPrice)} {cfg.currencyUnit === 'rial' ? 'ریال' : 'تومان'}
                        </td>
                        <td className="py-2.5 px-3 text-center tabular-nums font-semibold">{formatNumber(p.stock)}</td>
                        <td className="py-2.5 px-3">
                          {link ? (
                            <div className="flex items-center gap-2 text-[11px]">
                              <span className="text-emerald-700 font-semibold">
                                متصل (شناسه {toPersianDigits(link.wpProductId)})
                              </span>
                              {link.permalink && (
                                <a
                                  href={link.permalink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-teal-700 hover:underline inline-flex items-center gap-0.5"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  مشاهده
                                </a>
                              )}
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400">ارسال نشده</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 3. Orders Inbox & One-Click Invoice Conversion */}
        {tab === 'orders' && (
          <div className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-600">فیلتر وضعیت:</span>
                <select
                  value={orderStatusFilter}
                  onChange={(e) => setOrderStatusFilter(e.target.value)}
                  className="px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                >
                  <option value="any">همه سفارشات</option>
                  <option value="pending">در انتظار پرداخت</option>
                  <option value="processing">در حال پردازش</option>
                  <option value="on-hold">در انتظار بررسی</option>
                  <option value="completed">تکمیل شده</option>
                  <option value="cancelled">لغو شده</option>
                </select>
              </div>
              <button
                type="button"
                disabled={isFetchingOrders}
                onClick={handleFetchOrders}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg"
              >
                {isFetchingOrders ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                <span>دریافت سفارشات جدید از وردپرس</span>
              </button>
            </div>

            {orders.length === 0 ? (
              <div className="border border-dashed border-slate-200 rounded-xl p-10 text-center space-y-2">
                <Package className="w-8 h-8 text-slate-300 mx-auto" />
                <div className="text-sm font-semibold text-slate-700">هنوز سفارشی دریافت نشده است</div>
                <p className="text-xs text-slate-500">
                  پس از اتصال به سایت وردپرس، روی «دریافت سفارشات جدید از وردپرس» کلیک کنید تا سفارش‌ها اینجا نمایش داده و به فاکتور تبدیل شوند.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs text-right">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="py-2.5 px-3">شماره سفارش</th>
                      <th className="py-2.5 px-3">مشتری</th>
                      <th className="py-2.5 px-3">اقلام</th>
                      <th className="py-2.5 px-3 text-left">مبلغ کل</th>
                      <th className="py-2.5 px-3">وضعیت در سایت</th>
                      <th className="py-2.5 px-3 text-left">ثبت در حسابداری</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {orders.map((ord) => (
                      <tr key={ord.wpOrderId} className="hover:bg-slate-50/70">
                        <td className="py-3 px-3 font-bold text-slate-900 tabular-nums whitespace-nowrap">
                          #{toPersianDigits(ord.orderNumber)}
                          <div className="text-[11px] font-normal text-slate-400">
                            {formatJalaliDate(ord.dateCreated.slice(0, 10))}
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-semibold text-slate-900">{ord.customerName}</div>
                          <div className="text-[11px] text-slate-500 tabular-nums">{ord.customerPhone || ord.customerEmail || '—'}</div>
                        </td>
                        <td className="py-3 px-3 text-slate-600">
                          {ord.items.map((it) => `${it.name} (${formatNumber(it.quantity)})`).join('، ')}
                        </td>
                        <td className="py-3 px-3 text-left font-bold tabular-nums whitespace-nowrap">
                          {formatNumber(ord.totalAmount)} {ord.currency === 'IRR' ? 'ریال' : 'تومان'}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <select
                            value={ord.status}
                            onChange={(e) => void handleUpdateOrderStatus(ord.wpOrderId, e.target.value)}
                            className="px-2 py-1 text-[11px] bg-white border border-slate-300 rounded-md"
                          >
                            {Object.entries(ORDER_STATUS_LABELS).map(([val, label]) => (
                              <option key={val} value={val}>{label}</option>
                            ))}
                          </select>
                        </td>
                        <td className="py-3 px-3 text-left whitespace-nowrap">
                          {ord.importedInvoiceId ? (
                            <span className="text-xs font-semibold text-emerald-700 tabular-nums">
                              ثبت شده ({ord.importedInvoiceNumber})
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={importingOrderId === ord.wpOrderId}
                              onClick={() => handleImportOrderAsInvoice(ord)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-bold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg"
                            >
                              <ReceiptText className="w-3.5 h-3.5" />
                              <span>تبدیل به فاکتور فروش</span>
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* 4. Helper Plugin & Setup Steps */}
        {tab === 'plugin' && (
          <div className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-6 text-xs leading-6">
            <div className="lg:col-span-7 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">مراحل راه‌اندازی فروشگاه اینترنتی وردپرس و اتصال به میزان</h3>
              <ol className="list-decimal pr-5 space-y-2 text-slate-700">
                <li>در پیشخوان وردپرس خود، افزونه <strong>WooCommerce</strong> را نصب و فعال کنید.</li>
                <li>از مسیر <strong>تنظیمات ← پیوندهای یکتا</strong> گزینه «نام نوشته» را انتخاب و ذخیره کنید.</li>
                <li>از مسیر <strong>ووکامرس ← پیکربندی ← پیشرفته ← REST API</strong> یک کلید جدید با سطح دسترسی <strong>خواندن/نوشتن (Read/Write)</strong> ایجاد کنید.</li>
                <li>آدرس سایت (دارای HTTPS) و دو کلید Consumer Key و Consumer Secret را در تب «اتصال و تنظیمات وردپرس» وارد و تست کنید.</li>
                <li>از تب «ارسال کالا، قیمت و موجودی» اقلام را با قیمت محاسبه‌شده به سایت بفرستید و از تب «سفارشات دریافتی سایت» سفارش‌ها را به فاکتور فروش و سند حسابداری تبدیل کنید.</li>
              </ol>
            </div>

            <div className="lg:col-span-5 bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
              <h4 className="text-sm font-bold text-slate-900">افزونه کمکی آماده وردپرس</h4>
              <p className="text-slate-600">
                یک افزونه سبک تک‌فایلی PHP آماده شده است که می‌توانید در وردپرس بارگذاری کنید تا مسیر بررسی سلامت اتصال و راهنمای تنظیمات درون پنل ووکامرس اضافه شود.
              </p>
              <a
                href={`/api/wordpress/plugin.php?storeName=${encodeURIComponent(state.settings.storeName || 'میزان')}`}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
              >
                <Download className="w-4 h-4" />
                <span>دانلود افزونه mizan-woocommerce-sync.php</span>
              </a>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
