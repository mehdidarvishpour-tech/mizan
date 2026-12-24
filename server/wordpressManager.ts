import crypto from 'node:crypto';
import { isBlockedMetadataHost, isPrivateOrLocalHost } from '../shared/sqlSchema.ts';

export const WP_SESSION_COOKIE_NAME = 'mizan_wp_sid';

export interface WordPressConnectionInput {
  siteUrl: string;
  consumerKey?: string;
  consumerSecret?: string;
  useEnvDefaults?: boolean;
}

interface StoredWpSession {
  siteUrl: string;
  consumerKey: string;
  consumerSecret: string;
  connectedAt: string;
  storeName?: string;
}

const wpSessions = new Map<string, StoredWpSession>();

function validatePublicHttpUrl(rawUrl: string): { ok: true; normalized: string } | { ok: false; error: string } {
  const trimmed = (rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) {
    return { ok: false, error: 'آدرس سایت وردپرس وارد نشده است.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed.startsWith('http://') || trimmed.startsWith('https://') ? trimmed : `https://${trimmed}`);
  } catch {
    return { ok: false, error: 'ساختار آدرس سایت وردپرس معتبر نیست. مثال: https://shop.example.ir' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'تنها پروتکل‌های http و https برای اتصال به وردپرس مجاز هستند.' };
  }
  const hostname = parsed.hostname.toLowerCase();
  if (isBlockedMetadataHost(hostname) || isPrivateOrLocalHost(hostname)) {
    return {
      ok: false,
      error:
        'اتصال از سرور ابری به آدرس‌های محلی یا داخلی (localhost / IP شبکه داخلی) مجاز نیست. از دامنه عمومی دارای HTTPS فروشگاه وردپرسی استفاده کنید.',
    };
  }
  return { ok: true, normalized: `${parsed.protocol}//${parsed.host}${parsed.pathname.replace(/\/+$/, '')}` };
}

function getEffectiveCredentials(
  sid: string | undefined,
  inline?: WordPressConnectionInput
): { ok: true; siteUrl: string; consumerKey: string; consumerSecret: string } | { ok: false; error: string } {
  const session = sid ? wpSessions.get(sid) : undefined;
  const envUrl = process.env['WORDPRESS_SITE_URL'] || '';
  const envKey = process.env['WORDPRESS_CONSUMER_KEY'] || '';
  const envSecret = process.env['WORDPRESS_CONSUMER_SECRET'] || '';

  const siteUrlRaw = inline?.siteUrl?.trim() || session?.siteUrl || envUrl;
  const consumerKey = inline?.consumerKey?.trim() || session?.consumerKey || envKey;
  const consumerSecret = inline?.consumerSecret?.trim() || session?.consumerSecret || envSecret;

  const urlCheck = validatePublicHttpUrl(siteUrlRaw);
  if (!urlCheck.ok) return urlCheck;

  if (!consumerKey || !consumerSecret) {
    return {
      ok: false,
      error:
        'کلیدهای اتصال WooCommerce (Consumer Key و Consumer Secret) وارد نشده‌اند. آن‌ها را از بخش «ووکامرس ← پیکربندی ← پیشرفته ← REST API» دریافت کنید.',
    };
  }

  return {
    ok: true,
    siteUrl: urlCheck.normalized,
    consumerKey,
    consumerSecret,
  };
}

function buildAuthHeader(consumerKey: string, consumerSecret: string): string {
  return `Basic ${Buffer.from(`${consumerKey}:${consumerSecret}`, 'utf8').toString('base64')}`;
}

async function fetchWoo(
  creds: { siteUrl: string; consumerKey: string; consumerSecret: string },
  endpoint: string,
  options: { method?: 'GET' | 'POST' | 'PUT'; body?: unknown } = {}
): Promise<{ ok: boolean; status: number; data: unknown; error?: string }> {
  const url = `${creds.siteUrl}/wp-json/wc/v3${endpoint}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const resp = await fetch(url, {
      method: options.method || 'GET',
      headers: {
        Authorization: buildAuthHeader(creds.consumerKey, creds.consumerSecret),
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'User-Agent': 'MizanAccounting-WooSync/1.0',
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
    const text = await resp.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = { rawText: text.slice(0, 300) };
    }
    if (!resp.ok) {
      const msgObj = parsed as { message?: string; code?: string } | null;
      return {
        ok: false,
        status: resp.status,
        data: parsed,
        error: msgObj?.message || `پاسخ ناموفق از وردپرس (کد ${resp.status})`,
      };
    }
    return { ok: true, status: resp.status, data: parsed };
  } catch (err) {
    const message =
      err instanceof Error && err.name === 'AbortError'
        ? 'زمان پاسخ‌گویی سایت وردپرس به پایان رسید (Timeout).'
        : 'امکان برقراری ارتباط شبکه با سایت وردپرس وجود ندارد.';
    return { ok: false, status: 502, data: null, error: message };
  } finally {
    clearTimeout(timeout);
  }
}

export function getWordPressSessionStatus(sid: string | undefined) {
  const session = sid ? wpSessions.get(sid) : undefined;
  const envConfigured = Boolean(
    process.env['WORDPRESS_SITE_URL'] &&
      process.env['WORDPRESS_CONSUMER_KEY'] &&
      process.env['WORDPRESS_CONSUMER_SECRET']
  );
  if (session) {
    return {
      connected: true,
      siteUrl: session.siteUrl,
      storeName: session.storeName,
      connectedAt: session.connectedAt,
      source: 'session' as const,
      envConfigured,
    };
  }
  if (envConfigured) {
    return {
      connected: true,
      siteUrl: process.env['WORDPRESS_SITE_URL'],
      source: 'env' as const,
      envConfigured: true,
    };
  }
  return {
    connected: false,
    envConfigured: false,
  };
}

export function disconnectWordPressSession(sid: string | undefined): void {
  if (sid) wpSessions.delete(sid);
}

export async function testAndSaveWordPressConnection(
  input: WordPressConnectionInput,
  existingSid?: string
): Promise<{
  ok: boolean;
  sessionId?: string;
  siteUrl?: string;
  wcVersion?: string;
  wpVersion?: string;
  storeCurrency?: string;
  error?: string;
  solutions?: string[];
}> {
  const creds = getEffectiveCredentials(existingSid, input);
  if (!creds.ok) {
    return {
      ok: false,
      error: creds.error,
      solutions: [
        'آدرس سایت را با HTTPS وارد کنید (مثال: https://myshop.ir).',
        'کلید Consumer Key (شروع با ck_) و Consumer Secret (شروع با cs_) را با دسترسی Read/Write ایجاد کنید.',
      ],
    };
  }

  const res = await fetchWoo(creds, '/system_status');
  if (!res.ok) {
    // Fallback check against /products?per_page=1 in case system_status is restricted
    const fallback = await fetchWoo(creds, '/products?per_page=1');
    if (!fallback.ok) {
      return {
        ok: false,
        error: fallback.error || res.error || 'اتصال به ووکامرس ناموفق بود.',
        solutions: [
          'مطمئن شوید افزونه WooCommerce نصب و فعال است.',
          'ساختار پیوند یکتا (Permalink) وردپرس را روی «نام نوشته» قرار دهید تا مسیر /wp-json/ فعال شود.',
          'دسترسی کلید API در ووکامرس باید روی «خواندن/نوشتن (Read/Write)» باشد.',
          'در صورت استفاده از فایروال یا Cloudflare، اجازه عبور درخواست‌های REST API را بدهید.',
        ],
      };
    }
  }

  const statusData = res.ok && res.data && typeof res.data === 'object'
    ? (res.data as {
        environment?: { version?: string; wp_version?: string };
        settings?: { currency?: string };
      })
    : undefined;

  const sid = existingSid && wpSessions.has(existingSid) ? existingSid : crypto.randomBytes(24).toString('hex');
  wpSessions.set(sid, {
    siteUrl: creds.siteUrl,
    consumerKey: creds.consumerKey,
    consumerSecret: creds.consumerSecret,
    connectedAt: new Date().toISOString(),
    storeName: creds.siteUrl,
  });

  return {
    ok: true,
    sessionId: sid,
    siteUrl: creds.siteUrl,
    wcVersion: statusData?.environment?.version,
    wpVersion: statusData?.environment?.wp_version,
    storeCurrency: statusData?.settings?.currency,
  };
}

export interface WpProductSyncItem {
  localProductId: string;
  sku: string;
  name: string;
  description?: string;
  category?: string;
  regularPrice: number;
  stockQuantity: number;
  manageStock: boolean;
  wpProductId?: number;
  status?: 'publish' | 'draft';
}

export async function syncProductsToWordPress(
  sid: string | undefined,
  items: WpProductSyncItem[],
  inline?: WordPressConnectionInput
): Promise<{
  ok: boolean;
  created: Array<{ localProductId: string; wpProductId: number; permalink?: string }>;
  updated: Array<{ localProductId: string; wpProductId: number; permalink?: string }>;
  errors: Array<{ localProductId: string; sku: string; message: string }>;
  error?: string;
}> {
  const creds = getEffectiveCredentials(sid, inline);
  if (!creds.ok) {
    return { ok: false, created: [], updated: [], errors: [], error: creds.error };
  }

  const safeItems = items.slice(0, 100);
  const created: Array<{ localProductId: string; wpProductId: number; permalink?: string }> = [];
  const updated: Array<{ localProductId: string; wpProductId: number; permalink?: string }> = [];
  const errors: Array<{ localProductId: string; sku: string; message: string }> = [];

  for (const item of safeItems) {
    const cleanSku = String(item.sku || '').trim().slice(0, 80);
    const cleanName = String(item.name || '').trim().slice(0, 160);
    if (!cleanName) {
      errors.push({ localProductId: item.localProductId, sku: cleanSku, message: 'نام کالا خالی است.' });
      continue;
    }

    const payload = {
      name: cleanName,
      type: 'simple',
      sku: cleanSku || undefined,
      status: item.status === 'draft' ? 'draft' : 'publish',
      regular_price: String(Math.max(0, Math.round(Number(item.regularPrice) || 0))),
      manage_stock: Boolean(item.manageStock),
      stock_quantity: Math.max(0, Math.round(Number(item.stockQuantity) || 0)),
      short_description: item.description ? String(item.description).slice(0, 500) : undefined,
    };

    let targetWpId = item.wpProductId && Number.isInteger(item.wpProductId) && item.wpProductId > 0 ? item.wpProductId : undefined;
    if (!targetWpId && cleanSku) {
      const lookup = await fetchWoo(creds, `/products?sku=${encodeURIComponent(cleanSku)}&per_page=1`);
      if (lookup.ok && Array.isArray(lookup.data) && lookup.data[0] && typeof lookup.data[0].id === 'number') {
        targetWpId = lookup.data[0].id;
      }
    }

    if (targetWpId) {
      const upd = await fetchWoo(creds, `/products/${targetWpId}`, { method: 'PUT', body: payload });
      if (upd.ok && upd.data && typeof upd.data === 'object') {
        const d = upd.data as { id?: number; permalink?: string };
        updated.push({
          localProductId: item.localProductId,
          wpProductId: d.id ?? targetWpId,
          permalink: d.permalink,
        });
      } else {
        errors.push({
          localProductId: item.localProductId,
          sku: cleanSku,
          message: upd.error || 'خطا در به‌روزرسانی محصول',
        });
      }
    } else {
      const crt = await fetchWoo(creds, '/products', { method: 'POST', body: payload });
      if (crt.ok && crt.data && typeof crt.data === 'object') {
        const d = crt.data as { id?: number; permalink?: string };
        if (typeof d.id === 'number') {
          created.push({
            localProductId: item.localProductId,
            wpProductId: d.id,
            permalink: d.permalink,
          });
        }
      } else {
        errors.push({
          localProductId: item.localProductId,
          sku: cleanSku,
          message: crt.error || 'خطا در ایجاد محصول جدید در وردپرس',
        });
      }
    }
  }

  return { ok: true, created, updated, errors };
}

export async function fetchOrdersFromWordPress(
  sid: string | undefined,
  opts: { perPage?: number; status?: string },
  inline?: WordPressConnectionInput
): Promise<{ ok: boolean; orders: Array<Record<string, unknown>>; error?: string }> {
  const creds = getEffectiveCredentials(sid, inline);
  if (!creds.ok) return { ok: false, orders: [], error: creds.error };

  const perPage = Math.max(1, Math.min(100, Number(opts.perPage) || 40));
  const allowedStatus = new Set(['any', 'pending', 'processing', 'on-hold', 'completed', 'cancelled', 'refunded', 'failed']);
  const status = opts.status && allowedStatus.has(opts.status) ? opts.status : 'any';

  const res = await fetchWoo(creds, `/orders?per_page=${perPage}&orderby=date&order=desc&status=${encodeURIComponent(status)}`);
  if (!res.ok) return { ok: false, orders: [], error: res.error || 'خطا در دریافت سفارش‌ها از وردپرس.' };

  const rawList = Array.isArray(res.data) ? res.data : [];
  const orders = rawList.map((o: Record<string, unknown>) => {
    const billing = (o.billing || {}) as Record<string, unknown>;
    const lineItems = Array.isArray(o.line_items) ? (o.line_items as Array<Record<string, unknown>>) : [];
    const customerName = `${String(billing.first_name || '')} ${String(billing.last_name || '')}`.trim() || 'مشتری سایت وردپرس';
    return {
      wpOrderId: Number(o.id) || 0,
      orderNumber: String(o.number || o.id || ''),
      status: String(o.status || 'pending'),
      currency: String(o.currency || 'IRT'),
      totalAmount: Number(o.total) || 0,
      discountTotal: Number(o.discount_total) || 0,
      shippingTotal: Number(o.shipping_total) || 0,
      paymentMethodTitle: String(o.payment_method_title || ''),
      customerName,
      customerPhone: String(billing.phone || ''),
      customerEmail: String(billing.email || ''),
      customerAddress: [billing.state, billing.city, billing.address_1, billing.address_2]
        .filter(Boolean)
        .map(String)
        .join(' - '),
      customerNote: String(o.customer_note || ''),
      dateCreated: String(o.date_created || new Date().toISOString()),
      items: lineItems.map((li) => ({
        wpProductId: Number(li.product_id) || undefined,
        sku: String(li.sku || ''),
        name: String(li.name || ''),
        quantity: Number(li.quantity) || 1,
        unitPrice: Number(li.price) || 0,
        total: Number(li.total) || 0,
      })),
    };
  });

  return { ok: true, orders };
}

export async function updateWordPressOrderStatus(
  sid: string | undefined,
  wpOrderId: number,
  status: string,
  inline?: WordPressConnectionInput
): Promise<{ ok: boolean; error?: string }> {
  const creds = getEffectiveCredentials(sid, inline);
  if (!creds.ok) return { ok: false, error: creds.error };
  if (!Number.isInteger(wpOrderId) || wpOrderId <= 0) {
    return { ok: false, error: 'شناسه سفارش نامعتبر است.' };
  }
  const allowed = new Set(['pending', 'processing', 'on-hold', 'completed', 'cancelled', 'refunded']);
  if (!allowed.has(status)) {
    return { ok: false, error: 'وضعیت سفارش مجاز نیست.' };
  }
  const res = await fetchWoo(creds, `/orders/${wpOrderId}`, {
    method: 'PUT',
    body: { status },
  });
  return { ok: res.ok, error: res.error };
}

export function generateWordPressHelperPluginPhp(storeName: string): string {
  const safeName = (storeName || 'میزان').replace(/[<>'"\\]/g, '').slice(0, 60);
  return `<?php
/**
 * Plugin Name: Mizan Accounting & WooCommerce Connector
 * Description: افزونه سبک اتصال فروشگاه ووکامرس به سامانه حسابداری ${safeName} (ارسال قیمت، موجودی و پیگیری سفارشات).
 * Version: 1.0.0
 * Author: ${safeName}
 */

if (!defined('ABSPATH')) {
    exit;
}

add_action('rest_api_init', function () {
    register_rest_route('mizan/v1', '/health', array(
        'methods'  => 'GET',
        'permission_callback' => function () {
            return current_user_can('manage_woocommerce');
        },
        'callback' => function () {
            return array(
                'ok' => true,
                'store' => get_bloginfo('name'),
                'wp_version' => get_bloginfo('version'),
                'wc_active' => class_exists('WooCommerce'),
                'wc_version' => defined('WC_VERSION') ? WC_VERSION : null,
                'currency' => function_exists('get_woocommerce_currency') ? get_woocommerce_currency() : 'IRT',
                'timestamp' => current_time('c'),
            );
        },
    ));
});

add_action('admin_menu', function () {
    add_submenu_page(
        'woocommerce',
        'اتصال حسابداری میزان',
        'اتصال میزان',
        'manage_woocommerce',
        'mizan-woo-sync',
        function () {
            echo '<div class="wrap" dir="rtl"><h1>اتصال فروشگاه ووکامرس به حسابداری میزان</h1>';
            echo '<p>برای اتصال امن، از مسیر <strong>ووکامرس ← پیکربندی ← پیشرفته ← REST API</strong> یک کلید با دسترسی <strong>خواندن/نوشتن</strong> بسازید و در بخش «فروشگاه اینترنتی وردپرس» برنامه میزان وارد کنید.</p>';
            echo '<p>آدرس سایت: <code>' . esc_url(home_url()) . '</code></p>';
            echo '<p>مسیر API فعال: <code>' . esc_url(rest_url('wc/v3/')) . '</code></p>';
            echo '</div>';
        }
    );
});
`;
}
