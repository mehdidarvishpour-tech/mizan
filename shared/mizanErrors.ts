export type MizanErrorCode =
  | 'NETWORK_DISCONNECTED'
  | 'SQL_DISCONNECTED'
  | 'SQL_AUTH_FAILED'
  | 'REQUEST_TIMEOUT'
  | 'INSUFFICIENT_STOCK'
  | 'DUPLICATE_NUMBER'
  | 'UNBALANCED_JOURNAL'
  | 'MISSING_DEFAULT_ACCOUNT'
  | 'CLOSED_FISCAL_PERIOD'
  | 'PERMISSION_DENIED'
  | 'CONCURRENCY_CONFLICT'
  | 'DISK_OR_DB_FULL'
  | 'PRODUCT_NOT_FOUND'
  | 'UNKNOWN_ERROR';

export interface MizanErrorCatalogEntry {
  code: MizanErrorCode;
  displayCode: string;
  title: string;
  defaultStage: string;
  cause: string;
  steps: string[];
  retryable: boolean;
  editable: boolean;
}

export interface MizanErrorContext {
  stage?: string;
  userId?: string;
  userName?: string;
  clientId?: string;
  documentId?: string;
  operationId?: string;
  httpStatus?: number;
  errorCodeHint?: string;
  rawDetail?: string;
}

export interface MizanStructuredError {
  id: string;
  code: MizanErrorCode;
  displayCode: string;
  title: string;
  stage: string;
  cause: string;
  steps: string[];
  technicalDetail: string;
  occurredAt: string;
  retryable: boolean;
  editable: boolean;
  userId?: string;
  userName?: string;
  clientId?: string;
  documentId?: string;
  operationId?: string;
}

export const MIZAN_ERROR_CATALOG: Record<MizanErrorCode, MizanErrorCatalogEntry> = {
  NETWORK_DISCONNECTED: {
    code: 'NETWORK_DISCONNECTED',
    displayCode: 'MZN-NET-001',
    title: 'قطع ارتباط شبکه با سرور',
    defaultStage: 'ارسال به سرور',
    cause: 'دستگاه شما به شبکه یا سرور اصلی «میزان» دسترسی ندارد.',
    steps: [
      'کابل شبکه یا اتصال Wi-Fi سیستم را بررسی کنید.',
      'اطمینان حاصل کنید سرور اصلی «میزان» روشن و برنامه در حال اجرا است.',
      'اگر هنوز ارتباط برقرار نمی‌شود، سند با برچسب «در صف ارسال» ذخیره می‌شود و پس از اتصال ارسال خواهد شد.',
    ],
    retryable: true,
    editable: true,
  },
  SQL_DISCONNECTED: {
    code: 'SQL_DISCONNECTED',
    displayCode: 'MZN-SQL-001',
    title: 'قطع ارتباط با SQL Server',
    defaultStage: 'اتصال به SQL Server',
    cause: 'سرور «میزان» در دسترس است اما ارتباط آن با دیتابیس SQL Server قطع شده است.',
    steps: [
      'در رایانه سرور، سرویس SQL Server (و در نسخه Express سرویس SQL Server Browser) را بررسی و در صورت توقف Start کنید.',
      'اتصال TCP/IP و پورت تنظیم‌شده در فایروال سرور را کنترل کنید.',
      'پس از برقراری ارتباط دیتابیس، دکمه «تلاش دوباره» را بزنید.',
    ],
    retryable: true,
    editable: true,
  },
  SQL_AUTH_FAILED: {
    code: 'SQL_AUTH_FAILED',
    displayCode: 'MZN-SQL-002',
    title: 'خطای ورود به دیتابیس SQL Server',
    defaultStage: 'احراز هویت دیتابیس',
    cause: 'نام کاربری یا رمز عبور اتصال به SQL Server نادرست است یا دسترسی ورود این کاربر بسته شده است.',
    steps: [
      'با حساب مدیر وارد بخش تنظیمات اتصال SQL Server شوید.',
      'از فعال بودن کاربر اختصاصی برنامه (غیر از sa) و مجوز db_owner روی دیتابیس میزان مطمئن شوید.',
      'رمز عبور صحیح را مجدداً وارد، تست اتصال را اجرا و ذخیره کنید.',
    ],
    retryable: false,
    editable: false,
  },
  REQUEST_TIMEOUT: {
    code: 'REQUEST_TIMEOUT',
    displayCode: 'MZN-TMO-001',
    title: 'پایان زمان انتظار پاسخ سرور',
    defaultStage: 'دریافت پاسخ از سرور',
    cause: 'زمان انتظار برای دریافت پاسخ سرور یا SQL Server به پایان رسید؛ ممکن است سند قبلاً ثبت شده باشد.',
    steps: [
      'ابتدا از طریق دکمه «تلاش دوباره» وضعیت همان شناسه سند را بررسی کنید تا سند تکراری ساخته نشود.',
      'سرعت شبکه محلی و بار پردازشی سرور SQL را بررسی کنید.',
      'در صورت تکرار خطا، زمان انتظار یا شاخص‌های دیتابیس توسط مدیر بررسی شود.',
    ],
    retryable: true,
    editable: true,
  },
  INSUFFICIENT_STOCK: {
    code: 'INSUFFICIENT_STOCK',
    displayCode: 'MZN-INV-001',
    title: 'کمبود موجودی کالا',
    defaultStage: 'صدور حواله یا رسید انبار',
    cause: 'موجودی فعلی یک یا چند کالای فاکتور در انبار از تعداد درخواستی کمتر است و فروش منفی غیرفعال است.',
    steps: [
      'دکمه «اصلاح سند» را بزنید و تعداد کالای دارای کسری را کاهش دهید.',
      'یا ابتدا فاکتور خرید / رسید انبار مربوط به کالا را ثبت کنید تا موجودی افزایش یابد.',
      'اطلاعات فرم فاکتور شما حفظ شده است؛ پس از اصلاح دوباره ثبت کنید.',
    ],
    retryable: false,
    editable: true,
  },
  DUPLICATE_NUMBER: {
    code: 'DUPLICATE_NUMBER',
    displayCode: 'MZN-DOC-001',
    title: 'شماره سند تکراری است',
    defaultStage: 'دریافت شماره سند',
    cause: 'شماره اختصاص‌یافته یا شناسه تکراری در دیتابیس وجود دارد و برای حفظ صحت دفاتر رد شد.',
    steps: [
      'بررسی کنید آیا این سند قبلاً توسط شما یا کاربر دیگری ثبت شده است.',
      'در صورت نیاز به ثبت سند جدید، دکمه «تلاش دوباره» را بزنید تا شمارنده سرور شماره بعدی معتبر را صادر کند.',
      'اگر شماره به‌صورت دستی وارد شده، آن را در بخش «اصلاح سند» تغییر دهید.',
    ],
    retryable: true,
    editable: true,
  },
  UNBALANCED_JOURNAL: {
    code: 'UNBALANCED_JOURNAL',
    displayCode: 'MZN-ACC-001',
    title: 'تراز نبودن سند حسابداری',
    defaultStage: 'صدور سند حسابداری',
    cause: 'جمع ستون بدهکار با جمع ستون بستانکار برابر نیست و ثبت سند نامتراز مجاز نیست.',
    steps: [
      'دکمه «اصلاح سند» را بزنید و ردیف‌های بدهکار و بستانکار را بازبینی کنید.',
      'اختلاف نمایش‌داده‌شده در پایین فرم را صفر کنید (یا ردیف تکمیلی اضافه نمایید).',
      'پس از تراز شدن سند، مجدداً اقدام به ثبت کنید.',
    ],
    retryable: false,
    editable: true,
  },
  MISSING_DEFAULT_ACCOUNT: {
    code: 'MISSING_DEFAULT_ACCOUNT',
    displayCode: 'MZN-ACC-002',
    title: 'نبود حساب پیش‌فرض در کدینگ',
    defaultStage: 'صدور سند حسابداری',
    cause: 'حساب معین یا تفصیلی پیش‌فرض لازم برای صدور خودکار سند این عملیات تعریف یا متصل نشده است.',
    steps: [
      'به بخش «تنظیمات ← کدینگ و صدور خودکار سند حسابداری» بروید.',
      'حساب‌های پیش‌فرض فروش، خرید، صندوق/بانک و موجودی کالا را انتخاب و ذخیره کنید.',
      'به این فرم برگردید (اطلاعات شما محفوظ است) و «تلاش دوباره» را بزنید.',
    ],
    retryable: true,
    editable: true,
  },
  CLOSED_FISCAL_PERIOD: {
    code: 'CLOSED_FISCAL_PERIOD',
    displayCode: 'MZN-ACC-003',
    title: 'دوره مالی بسته است',
    defaultStage: 'اعتبارسنجی تاریخ سند',
    cause: 'تاریخ انتخاب‌شده برای این سند در یک دوره مالی بسته‌شده یا قفل‌شده قرار دارد.',
    steps: [
      'دکمه «اصلاح سند» را بزنید و تاریخ سند را به دوره مالی جاری تغییر دهید.',
      'اگر واقعاً نیاز به اصلاح دوره قبل دارید، با مدیر سیستم برای بازگشایی موقت دوره هماهنگ کنید.',
      'پس از تغییر تاریخ یا بازگشایی دوره، دوباره ثبت کنید.',
    ],
    retryable: false,
    editable: true,
  },
  PERMISSION_DENIED: {
    code: 'PERMISSION_DENIED',
    displayCode: 'MZN-SEC-001',
    title: 'نداشتن مجوز دسترسی',
    defaultStage: 'بررسی سطح دسترسی',
    cause: 'حساب کاربری یا کلاینت شما مجوز لازم برای انجام این عملیات یا تأیید مدیر را ندارد.',
    steps: [
      'اطمینان حاصل کنید این کلاینت در پنل مدیریت شبکه سرور تأیید شده است.',
      'از مدیر سیستم بخواهید مجوز لازم را در گروه کاربری شما فعال کند.',
      'پس از اعمال مجوز، دکمه «تلاش دوباره» را بزنید.',
    ],
    retryable: true,
    editable: false,
  },
  CONCURRENCY_CONFLICT: {
    code: 'CONCURRENCY_CONFLICT',
    displayCode: 'MZN-CON-001',
    title: 'تغییر هم‌زمان توسط کاربر دیگر',
    defaultStage: 'کنترل نسخه (rowversion)',
    cause: 'این رکورد هم‌زمان در سیستم یا کاربر دیگری ویرایش شده است و برای جلوگیری از بازنویسی بی‌صدا متوقف شد.',
    steps: [
      'اطلاعات آخرین نسخه ذخیره‌شده در سرور را بازآوری و بررسی کنید.',
      'دکمه «اصلاح سند» را بزنید و تغییرات خود را بر اساس نسخه جدید اعمال کنید.',
      'سپس مجدداً ثبت را انجام دهید.',
    ],
    retryable: true,
    editable: true,
  },
  DISK_OR_DB_FULL: {
    code: 'DISK_OR_DB_FULL',
    displayCode: 'MZN-SYS-001',
    title: 'پر شدن فضای دیسک یا دیتابیس',
    defaultStage: 'ذخیره در SQL Server',
    cause: 'فضای خالی دیسک سرور یا حداکثر حجم مجاز دیتابیس (مانند محدودیت ۱۰ گیگابایت SQL Express) پر شده است.',
    steps: [
      'فضای خالی درایو محل ذخیره فایل‌های MDF/LDF در سرور را بررسی و فایل‌های اضافی را آزاد کنید.',
      'در نسخه SQL Express حجم فایل دیتابیس و لاگ (Transaction Log) را کنترل یا پشتیبان‌گیری/فشرده‌سازی کنید.',
      'پس از آزادسازی فضا، «تلاش دوباره» را بزنید.',
    ],
    retryable: true,
    editable: false,
  },
  PRODUCT_NOT_FOUND: {
    code: 'PRODUCT_NOT_FOUND',
    displayCode: 'MZN-PRD-404',
    title: 'کالای فاکتور در دیتابیس SQL یافت نشد',
    defaultStage: 'ثبت فاکتور و اقلام',
    cause: 'یکی از کالاهای انتخاب‌شده در فاکتور هنوز در جدول کالاهای SQL Server همگام‌سازی نشده یا حذف شده است.',
    steps: [
      'چند لحظه صبر کنید تا همگام‌سازی خودکار با SQL Server کامل شود و سپس «تلاش دوباره» را بزنید.',
      'در صورت تکرار، کالا را از بخش «انبار و کالاها» باز کنید و یک‌بار ذخیره نمایید.',
      'داده‌های فرم فاکتور شما محفوظ است؛ پس از همگام‌سازی دوباره ثبت کنید.',
    ],
    retryable: true,
    editable: true,
  },
  UNKNOWN_ERROR: {
    code: 'UNKNOWN_ERROR',
    displayCode: 'MZN-UNK-999',
    title: 'خطای پیش‌بینی‌نشده سیستم',
    defaultStage: 'اجرای عملیات',
    cause: 'خطای ناشناخته‌ای در حین پردازش رخ داد. داده‌های فرم شما محفوظ است و سند به‌صورت ناقص ثبت نشده است.',
    steps: [
      'ابتدا دکمه «تلاش دوباره» را بزنید.',
      'اگر خطا تکرار شد، بخش «جزئیات فنی» را باز کرده و با دکمه کپی برای پشتیبانی ارسال کنید.',
      'کد خطا و زمان ثبت‌شده در گزارش خطاهای سیستم قابل پیگیری است.',
    ],
    retryable: true,
    editable: true,
  },
};

export const ALL_MIZAN_ERROR_CODES: MizanErrorCode[] = Object.keys(
  MIZAN_ERROR_CATALOG
) as MizanErrorCode[];

/**
 * Strictly removes passwords, connection strings, tokens, and secrets before
 * any error message or technical detail is shown in UI or persisted to logs/files.
 */
export function redactSensitiveText(input: unknown): string {
  const raw =
    input instanceof Error
      ? `${input.name}: ${input.message}`
      : typeof input === 'string'
        ? input
        : String(input ?? '');

  return raw
    // Redact SQL / ADO.NET connection strings (key=value pairs)
    .replace(
      /\b(password|pwd|pass|secret|token|apikey|api_key|access_token|refresh_token|client_secret|connectionstring|connection\s*string)\s*([=:])\s*(?:"[^"]*"|'[^']*'|[^;\s,&"']+)/gi,
      '$1$2[REDACTED]'
    )
    // Redact JSON password/secret/token fields
    .replace(
      /"(password|pwd|encryptedPassword|secret|token|accessToken|apiKey|clientSecret|connectionString|bearer)"\s*:\s*"[^"]*"/gi,
      '"$1":"[REDACTED]"'
    )
    // Redact Server=...;Database=... connection strings even without password label
    .replace(
      /\b(server|data\s*source)\s*=\s*[^;]+;\s*(initial\s*catalog|database)\s*=\s*[^;]+/gi,
      'Server=[REDACTED];Database=[REDACTED]'
    )
    // Redact Bearer / Basic authorization headers
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9\-._~+/]+=*/gi, '$1 [REDACTED]')
    // Redact credentials inside URLs (scheme://user:pass@host)
    .replace(/([a-z][a-z0-9+.-]*:\/\/)([^:@/\s]+):([^@/\s]+)@/gi, '$1[REDACTED]:[REDACTED]@')
    .replace(/[\r\n]+/g, ' | ')
    .trim()
    .slice(0, 800);
}

export function detectErrorCode(
  raw: unknown,
  context?: Pick<MizanErrorContext, 'httpStatus' | 'errorCodeHint'>
): MizanErrorCode {
  const hint = String(context?.errorCodeHint || '').trim().toUpperCase();
  const status = context?.httpStatus;

  // Direct semantic code matches first
  if (hint && hint in MIZAN_ERROR_CATALOG) {
    return hint as MizanErrorCode;
  }
  if (hint === 'SQL_UNAVAILABLE' || hint === 'DB_UNAVAILABLE') return 'SQL_DISCONNECTED';
  if (hint === 'RESPONSE_LOST' || hint === 'NETWORK_INTERRUPTED' || hint === 'ECONNRESET') {
    return 'NETWORK_DISCONNECTED';
  }
  if (hint === 'INVALID_JOURNAL' || hint === 'UNBALANCED_JOURNAL') return 'UNBALANCED_JOURNAL';
  if (hint === 'CLIENT_PENDING_APPROVAL' || hint === 'CLIENT_NOT_APPROVED') return 'PERMISSION_DENIED';
  if (hint === 'FORBIDDEN_SA_USER' || hint === 'ELOGIN' || hint === '18456') return 'SQL_AUTH_FAILED';
  if (hint === 'ETIMEDOUT' || hint === 'TIMEOUT') return 'REQUEST_TIMEOUT';
  if (hint === 'ENOSPC' || hint === '1105' || hint === '9002' || hint === '40544') return 'DISK_OR_DB_FULL';

  if (hint === 'PRODUCT_NOT_FOUND') return 'PRODUCT_NOT_FOUND';

  const msg = (
    raw instanceof Error
      ? `${raw.name} ${raw.message}`
      : typeof raw === 'string'
        ? raw
        : JSON.stringify(raw ?? '')
  ).toLowerCase();

  // Specific business & SQL Server message classification
  if (
    msg.includes('product_not_found') ||
    (msg.includes('کالا با شناسه') && msg.includes('یافت نشد'))
  ) {
    return 'PRODUCT_NOT_FOUND';
  }
  if (
    msg.includes('insufficient_stock') ||
    msg.includes('موجودی') && (msg.includes('کافی نیست') || msg.includes('منفی') || msg.includes('کمبود'))
  ) {
    return 'INSUFFICIENT_STOCK';
  }
  if (
    msg.includes('unbalanced') ||
    msg.includes('تراز نیست') ||
    msg.includes('نامتراز') ||
    (msg.includes('بدهکار') && msg.includes('بستانکار'))
  ) {
    return 'UNBALANCED_JOURNAL';
  }
  if (
    msg.includes('closed_fiscal') ||
    msg.includes('fiscal period') ||
    msg.includes('دوره مالی بسته') ||
    msg.includes('دوره مالی قفل')
  ) {
    return 'CLOSED_FISCAL_PERIOD';
  }
  if (
    msg.includes('missing_default_account') ||
    msg.includes('default account') ||
    msg.includes('حساب پیش‌فرض') ||
    msg.includes('کدینگ') && msg.includes('تعریف نشده')
  ) {
    return 'MISSING_DEFAULT_ACCOUNT';
  }
  if (
    msg.includes('duplicate') ||
    msg.includes('unique key') ||
    msg.includes('unique constraint') ||
    msg.includes('2627') ||
    msg.includes('2601') ||
    msg.includes('شماره تکراری')
  ) {
    return 'DUPLICATE_NUMBER';
  }
  if (
    msg.includes('rowversion') ||
    msg.includes('concurrency') ||
    msg.includes('هم‌زمان') ||
    msg.includes('تغییر کرده است') ||
    status === 409 && msg.includes('conflict')
  ) {
    return 'CONCURRENCY_CONFLICT';
  }
  if (
    msg.includes('18456') ||
    msg.includes('elogin') ||
    msg.includes('login failed') ||
    msg.includes('رمز عبور sql') ||
    msg.includes('نام کاربری یا رمز عبور sql')
  ) {
    return 'SQL_AUTH_FAILED';
  }
  if (
    msg.includes('1105') ||
    msg.includes('9002') ||
    msg.includes('40544') ||
    msg.includes('enospc') ||
    msg.includes('disk full') ||
    msg.includes('database is full') ||
    msg.includes('transaction log for database') ||
    msg.includes('فضای دیسک') ||
    msg.includes('دیتابیس پر')
  ) {
    return 'DISK_OR_DB_FULL';
  }
  if (
    msg.includes('etimedout') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('مهلت اتصال') ||
    msg.includes('پایان زمان') ||
    status === 504 ||
    status === 408
  ) {
    return 'REQUEST_TIMEOUT';
  }
  if (
    status === 403 ||
    status === 401 ||
    msg.includes('permission') ||
    msg.includes('مجوز') ||
    msg.includes('غیرمجاز') ||
    msg.includes('تأیید نشده')
  ) {
    return 'PERMISSION_DENIED';
  }
  if (
    status === 503 ||
    msg.includes('sql server برقرار نیست') ||
    msg.includes('دیتابیس در دسترس نیست') ||
    msg.includes('econnrefused') && msg.includes('sql') ||
    msg.includes('einstlookup') ||
    msg.includes('4060')
  ) {
    return 'SQL_DISCONNECTED';
  }
  if (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('econnrefused') ||
    msg.includes('econnreset') ||
    msg.includes('enotfound') ||
    msg.includes('قطع ارتباط') ||
    msg.includes('client is offline')
  ) {
    return 'NETWORK_DISCONNECTED';
  }

  return 'UNKNOWN_ERROR';
}

export function classifyAndBuildMizanError(
  raw: unknown,
  context?: MizanErrorContext
): MizanStructuredError {
  const code = detectErrorCode(raw, context);
  const entry = MIZAN_ERROR_CATALOG[code];
  const rawMessage =
    context?.rawDetail ??
    (raw instanceof Error
      ? raw.message
      : typeof raw === 'string'
        ? raw
        : JSON.stringify(raw ?? ''));

  const technicalDetail = redactSensitiveText(rawMessage || entry.title);
  const id = `err-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  return {
    id,
    code: entry.code,
    displayCode: entry.displayCode,
    title: entry.title,
    stage: context?.stage || entry.defaultStage,
    cause: entry.cause,
    steps: [...entry.steps],
    technicalDetail,
    occurredAt: new Date().toISOString(),
    retryable: entry.retryable,
    editable: entry.editable,
    userId: context?.userId,
    userName: context?.userName,
    clientId: context?.clientId,
    documentId: context?.documentId,
    operationId: context?.operationId,
  };
}
