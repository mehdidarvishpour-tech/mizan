export type BotPlatform = 'bale' | 'telegram';

export const BOT_PLATFORMS: readonly BotPlatform[] = ['bale', 'telegram'] as const;

export const DEFAULT_BOT_BASE_URLS: Record<BotPlatform, string> = {
  bale: 'https://tapi.bale.ai',
  telegram: 'https://api.telegram.org',
};

export const BOT_PLATFORM_LABELS: Record<BotPlatform, string> = {
  bale: 'ربات بله',
  telegram: 'ربات تلگرام',
};

export type BotDraftType =
  | 'sale_invoice'
  | 'purchase_invoice'
  | 'receipt'
  | 'payment'
  | 'receipt_image'
  | 'excel_batch';

export type BotDraftStatus = 'draft' | 'approved' | 'rejected';

export const BOT_DRAFT_TYPE_LABELS: Record<BotDraftType, string> = {
  sale_invoice: 'فاکتور فروش',
  purchase_invoice: 'فاکتور خرید',
  receipt: 'دریافت وجه',
  payment: 'پرداخت وجه',
  receipt_image: 'تصویر رسید',
  excel_batch: 'ورودی گروهی اکسل',
};

export const BOT_DRAFT_STATUS_LABELS: Record<BotDraftStatus, string> = {
  draft: 'پیش‌نویس',
  approved: 'تأییدشده',
  rejected: 'ردشده',
};

export type BotPaymentMethod = 'cash' | 'pos' | 'card_to_card' | 'check' | 'credit';

export const BOT_PAYMENT_METHOD_LABELS: Record<BotPaymentMethod, string> = {
  cash: 'نقدی',
  pos: 'کارت‌خوان',
  card_to_card: 'کارت‌به‌کارت',
  check: 'چک',
  credit: 'نسیه',
};

export interface BotInvoiceDraftItem {
  productId?: string;
  productName: string;
  sku?: string;
  barcode?: string;
  unit?: string;
  quantity: number;
  unitPrice: number;
  discount?: number;
  lineTotal: number;
}

export interface BotExcelRowEntry {
  rowNumber: number;
  type: 'sale_invoice' | 'purchase_invoice' | 'receipt' | 'payment';
  contactName: string;
  productNameOrSku?: string;
  quantity?: number;
  unitPrice?: number;
  amount?: number;
  paymentMethod?: BotPaymentMethod;
  date?: string;
  notes?: string;
}

export interface BotDraftPayload {
  // For sale_invoice / purchase_invoice
  contactId?: string;
  contactName?: string;
  items?: BotInvoiceDraftItem[];
  totalAmount?: number;
  discount?: number;
  // For receipt / payment
  amount?: number;
  paymentMethod?: BotPaymentMethod;
  referenceNumber?: string;
  // For receipt_image
  attachmentFileName?: string;
  attachmentMimeType?: string;
  attachmentSize?: number;
  caption?: string;
  // For excel_batch
  excelFileName?: string;
  rows?: BotExcelRowEntry[];
  invalidRows?: Array<{ rowNumber: number; reason: string }>;
  // Shared
  date?: string;
  notes?: string;
}

export interface BotDraftRecord {
  id: string;
  draftCode: string;
  type: BotDraftType;
  status: BotDraftStatus;
  platform: BotPlatform;
  chatId: string;
  senderExternalUserId: string;
  senderExternalName: string;
  mizanUserId: string;
  mizanUsername: string;
  mizanFullName: string;
  summary: string;
  payload: BotDraftPayload;
  hasAttachment: boolean;
  officialDocumentNumber?: string;
  rejectionReason?: string;
  reviewedByUserId?: string;
  reviewedByName?: string;
  reviewedAt?: string;
  createdAt: string;
  updatedAt: string;
  notificationSentAt?: string;
  notificationError?: string;
}

export interface PublicBotPlatformConfig {
  platform: BotPlatform;
  enabled: boolean;
  baseUrl: string;
  proxyUrl: string;
  pollTimeoutSec: number;
  hasToken: boolean;
  tokenMask: string;
  encryptionMode: 'dpapi-localmachine' | 'dpapi-currentuser' | 'aes-256-gcm-dev';
  botUsername?: string;
  botDisplayName?: string;
  lastUpdateId: number;
  lastPollAt?: string;
  lastSuccessAt?: string;
  connected: boolean;
  polling: boolean;
  lastError?: string;
  lastErrorCause?: string;
  lastErrorSolution?: string;
  consecutiveFailures: number;
  updatedAt: string;
}

export interface BotLinkedUserRecord {
  id: string;
  platform: BotPlatform;
  chatId: string;
  externalUserId: string;
  externalUsername?: string;
  externalFullName: string;
  mizanUserId: string;
  mizanUsername: string;
  mizanFullName: string;
  isAdmin: boolean;
  permissions: Record<string, boolean>;
  active: boolean;
  linkedByUserId: string;
  linkedByName: string;
  linkedAt: string;
  lastSeenAt: string;
}

export interface PublicBotPairingCode {
  id: string;
  targetUserId: string;
  targetUsername: string;
  targetFullName: string;
  platformScope: BotPlatform | 'any';
  expiresAt: string;
  usedAt?: string;
  usedPlatform?: BotPlatform;
  createdByName: string;
  createdAt: string;
  active: boolean;
}

export interface BotAuditLogEntry {
  id: string;
  platform: BotPlatform;
  updateId?: number;
  chatId: string;
  senderExternalName: string;
  mizanUsername?: string;
  mizanFullName?: string;
  text: string;
  action: string;
  result: string;
  ok: boolean;
  draftCode?: string;
  createdAt: string;
}

export interface BotErrorRecord {
  id: string;
  platform: BotPlatform;
  code: string;
  title: string;
  cause: string;
  solution: string;
  technicalDetail: string;
  occurredAt: string;
}

export interface BotCatalogProductSnapshot {
  id: string;
  sku: string;
  barcode?: string;
  name: string;
  unit: string;
  salePrice: number;
  purchasePrice: number;
  stock: number;
}

export interface BotCatalogContactSnapshot {
  id: string;
  code: string;
  name: string;
  role: string;
  phone?: string;
}

export interface BotCatalogSnapshot {
  products: BotCatalogProductSnapshot[];
  contacts: BotCatalogContactSnapshot[];
  updatedAt: string;
}

/**
 * Maps a draft type to the required Mizan permission key(s).
 * Any listed permission satisfies the check (OR logic), or isAdmin always passes.
 */
export function getRequiredPermissionsForDraftType(type: BotDraftType): string[] {
  switch (type) {
    case 'sale_invoice':
      return ['sales_create'];
    case 'purchase_invoice':
      return ['purchases_create'];
    case 'receipt':
      return ['treasury_receipt'];
    case 'payment':
      return ['treasury_payment'];
    case 'receipt_image':
      return ['treasury_receipt', 'treasury_payment', 'sales_create', 'purchases_create'];
    case 'excel_batch':
      return ['sales_create', 'purchases_create', 'treasury_receipt', 'treasury_payment'];
  }
}

export function canUserAccessDraftType(
  user: { isAdmin: boolean; permissions: Record<string, boolean> },
  type: BotDraftType
): boolean {
  if (user.isAdmin) return true;
  const required = getRequiredPermissionsForDraftType(type);
  return required.some((perm) => Boolean(user.permissions?.[perm]));
}

export function canUserInquireStock(user: {
  isAdmin: boolean;
  permissions: Record<string, boolean>;
}): boolean {
  if (user.isAdmin) return true;
  return Boolean(
    user.permissions?.['inventory_view'] ||
      user.permissions?.['sales_create'] ||
      user.permissions?.['sales_view'] ||
      user.permissions?.['purchases_create']
  );
}

export function maskBotToken(token: string): string {
  const trimmed = token.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '****';
  return `${trimmed.slice(0, 4)}***${trimmed.slice(-4)}`;
}

export function redactBotToken(input: string, token?: string): string {
  let out = input || '';
  if (token && token.trim().length > 4) {
    out = out.split(token.trim()).join('[REDACTED_TOKEN]');
  }
  out = out.replace(/\/bot[^/\s]+\//gi, '/bot[REDACTED_TOKEN]/');
  out = out.replace(/\d{6,12}:[A-Za-z0-9_-]{20,}/g, '[REDACTED_TOKEN]');
  return out;
}

export interface ClassifiedBotError {
  code: string;
  title: string;
  cause: string;
  solution: string;
}

export function classifyBotError(
  platform: BotPlatform,
  err: unknown,
  httpStatus?: number
): ClassifiedBotError {
  const name = BOT_PLATFORM_LABELS[platform];
  const msg = String(err instanceof Error ? err.message : err || '').toLowerCase();

  if (httpStatus === 401 || msg.includes('unauthorized') || msg.includes('invalid token')) {
    return {
      code: 'BOT_INVALID_TOKEN',
      title: `توکن ${name} نامعتبر است`,
      cause: 'توکن واردشده اشتباه، منقضی یا توسط BotFather ابطال شده است.',
      solution:
        '۱) توکن جدید را از BotFather دریافت کنید. ۲) در تنظیمات ربات میزان ذخیره کنید. ۳) دکمه «تست اتصال» را بزنید.',
    };
  }
  if (httpStatus === 409 || msg.includes('conflict') || msg.includes('webhook')) {
    return {
      code: 'BOT_POLLING_CONFLICT',
      title: `تداخل دریافت پیام در ${name}`,
      cause: 'همزمان یک نمونه دیگر با getUpdates یا Webhook روی همین توکن فعال است.',
      solution:
        '۱) Webhook قبلی ربات را حذف کنید یا نمونه دیگر سرور میزان را متوقف کنید. ۲) پس از چند ثانیه دوباره دریافت را فعال کنید.',
    };
  }
  if (msg.includes('proxy') || msg.includes('econnrefused') && msg.includes('proxy')) {
    return {
      code: 'BOT_PROXY_ERROR',
      title: `خطای اتصال از طریق پروکسی در ${name}`,
      cause: 'آدرس یا پورت پروکسی نادرست است یا سرویس پروکسی در سرور در دسترس نیست.',
      solution:
        '۱) فعال بودن سرویس پروکسی HTTP/HTTPS روی سرور را بررسی کنید. ۲) فرمت آدرس را به شکل http://host:port اصلاح کنید. ۳) تست اتصال را اجرا کنید.',
    };
  }
  if (msg.includes('timeout') || msg.includes('aborted') || msg.includes('etimedout')) {
    return {
      code: 'BOT_TIMEOUT',
      title: `پایان زمان انتظار ارتباط با ${name}`,
      cause: 'اینترنت سرور کند است، فایروال دسترسی را محدود کرده یا آدرس API/پروکسی پاسخ نمی‌دهد.',
      solution:
        '۱) اتصال اینترنت سرور را بررسی کنید. ۲) برای تلگرام از پروکسی معتبر یا آدرس پایه جایگزین استفاده کنید. ۳) برنامه اصلی میزان بدون اختلال به کار خود ادامه می‌دهد.',
    };
  }
  if (msg.includes('enotfound') || msg.includes('econnreset') || msg.includes('econnrefused') || msg.includes('fetch failed')) {
    return {
      code: 'BOT_NETWORK_UNREACHABLE',
      title: `عدم دسترسی شبکه به سرور ${name}`,
      cause: 'سرور به دامنه API ربات دسترسی ندارد (قطعی اینترنت، خطای DNS یا فیلترینگ).',
      solution:
        '۱) دسترسی DNS و اینترنت سرور را بررسی کنید. ۲) در صورت نیاز برای تلگرام پروکسی HTTP/HTTPS تنظیم کنید. ۳) پس از برقراری ارتباط، پیام‌ها بدون تکرار دریافت می‌شوند.',
    };
  }
  if (httpStatus === 429 || msg.includes('too many requests')) {
    return {
      code: 'BOT_RATE_LIMITED',
      title: `محدودیت نرخ ارسال در ${name}`,
      cause: 'تعداد درخواست‌های ارسالی در بازه کوتاه بیش از حد مجاز بوده است.',
      solution: 'سیستم به‌صورت خودکار با تأخیر بیشتر دوباره تلاش می‌کند؛ نیازی به اقدام فوری نیست.',
    };
  }
  if (msg.includes('file') && (msg.includes('too big') || msg.includes('size'))) {
    return {
      code: 'BOT_FILE_TOO_LARGE',
      title: 'حجم فایل ارسالی بیش از حد مجاز است',
      cause: 'فایل اکسل یا تصویر رسید از سقف مجاز ۱۰ مگابایت بزرگ‌تر است.',
      solution: 'فایل را فشرده یا تقسیم کنید و دوباره ارسال نمایید.',
    };
  }
  return {
    code: 'BOT_UNKNOWN_ERROR',
    title: `خطای ارتباط با ${name}`,
    cause: 'پاسخ غیرمنتظره‌ای از سرویس پیام‌رسان دریافت شد.',
    solution:
      '۱) جزئیات فنی خطا را بررسی کنید. ۲) آدرس پایه API، توکن و اتصال اینترنت سرور را کنترل نمایید. ۳) برنامه میزان بدون اختلال به کار خود ادامه می‌دهد.',
  };
}
