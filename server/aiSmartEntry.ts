import { GoogleGenAI } from '@google/genai';

const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
]);

const ALLOWED_DOCUMENT_MIMES = new Set(['application/pdf']);

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/mp4',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/ogg',
  'audio/aac',
  'audio/m4a',
  'audio/x-m4a',
  'audio/flac',
]);

const MAX_MEDIA_BASE64_LENGTH = 14 * 1024 * 1024; // ~10.5 MB binary

export interface AiCatalogProduct {
  id: string;
  name: string;
  sku: string;
  barcode?: string;
  alternateBarcodes?: string[];
  pluCode?: string;
  unit: string;
  salePrice: number;
  purchasePrice: number;
}

export interface AiCatalogContact {
  id: string;
  name: string;
  phone?: string;
  code?: string;
}

export interface AiSmartEntryRequest {
  mode: 'voice' | 'photo' | 'pdf' | 'text';
  invoiceType: 'sale' | 'purchase';
  mimeType?: string;
  dataBase64?: string;
  textInput?: string;
  catalog: AiCatalogProduct[];
  contacts?: AiCatalogContact[];
}

export interface AiParsedInvoiceItem {
  productId: string | null;
  rawName: string;
  quantity: number;
  unit: string | null;
  unitPrice: number | null;
  lineDiscount: number | null;
  barcode: string | null;
  sku: string | null;
  confidence: 'high' | 'medium' | 'low';
  matchReason: string | null;
}

export interface AiSmartEntryResult {
  transcriptOrSummary: string;
  contactId: string | null;
  contactNameHint: string | null;
  supplierInvoiceNumber: string | null;
  rawInvoiceDate: string | null;
  discountAmount: number | null;
  taxAmount: number | null;
  totalAmount: number | null;
  notes: string | null;
  items: AiParsedInvoiceItem[];
}

let cachedAiClient: GoogleGenAI | null = null;
let cachedApiKey: string | undefined;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env['GEMINI_API_KEY']?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  if (!cachedAiClient || cachedApiKey !== apiKey) {
    cachedAiClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    cachedApiKey = apiKey;
  }
  return cachedAiClient;
}

export interface AiServiceStatus {
  configured: boolean;
  provider: string;
  envVarName: 'GEMINI_API_KEY';
  model: string;
  maxFileMb: number;
  supportedModes: Array<'voice' | 'photo' | 'pdf' | 'text'>;
}

export function getAiServiceStatus(): AiServiceStatus {
  const apiKey = process.env['GEMINI_API_KEY']?.trim();
  const configured = Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
  return {
    configured,
    provider: 'Google Gemini Interactions API',
    envVarName: 'GEMINI_API_KEY',
    model: 'gemini-helium',
    maxFileMb: 10,
    supportedModes: ['voice', 'photo', 'pdf', 'text'],
  };
}

export async function testAiServiceConnection(): Promise<
  { ok: true; model: string; latencyMs: number } | { ok: false; status: number; error: string }
> {
  const ai = getGeminiClient();
  if (!ai) {
    return {
      ok: false,
      status: 503,
      error:
        'کلید GEMINI_API_KEY روی سرور تنظیم نشده است. آن را در بخش Settings > Secrets یا فایل .env سرور اضافه کرده و سرور را مجدداً راه‌اندازی کنید.',
    };
  }
  const startedAt = Date.now();
  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: 'Reply with OK.',
      generation_config: { thinking_level: 'low' },
      store: false,
    });
    if (!interaction.output_text?.trim()) {
      return {
        ok: false,
        status: 502,
        error: 'پاسخ خالی از سرویس هوش مصنوعی دریافت شد.',
      };
    }
    return {
      ok: true,
      model: 'gemini-helium',
      latencyMs: Date.now() - startedAt,
    };
  } catch (err) {
    const mapped = mapGeminiError(err);
    return { ok: false, status: mapped.status, error: mapped.message };
  }
}

function normalizeMimeType(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.split(';')[0].trim().toLowerCase();
}

function cleanBase64(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  const commaIdx = trimmed.indexOf('base64,');
  return commaIdx >= 0 ? trimmed.slice(commaIdx + 7).replace(/\s+/g, '') : trimmed.replace(/\s+/g, '');
}

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    transcriptOrSummary: {
      type: 'string',
      description: 'متن پیاده‌سازی‌شده ویس یا خلاصه کوتاه تصویر/PDF فاکتور/رسید به فارسی.',
    },
    contactId: {
      type: ['string', 'null'],
      description: 'شناسه دقیق طرف‌حساب از فهرست ارائه‌شده در صورت تطابق، وگرنه null.',
    },
    contactNameHint: {
      type: ['string', 'null'],
      description: 'نام مشتری یا فروشنده/تأمین‌کننده خوانده‌شده اگر در فهرست نبود یا برای تأیید.',
    },
    supplierInvoiceNumber: {
      type: ['string', 'null'],
      description: 'شماره یا سریال فاکتور تأمین‌کننده چاپ‌شده روی سند، وگرنه null.',
    },
    rawInvoiceDate: {
      type: ['string', 'null'],
      description: 'تاریخ چاپ‌شده روی فاکتور (مثلاً ۱۴۰۵/۱۰/۰۸ یا 2026-12-28)، وگرنه null.',
    },
    discountAmount: {
      type: ['number', 'null'],
      description: 'مبلغ تخفیف کل فاکتور به تومان در صورت ذکر، وگرنه null.',
    },
    taxAmount: {
      type: ['number', 'null'],
      description: 'مبلغ مالیات و عوارض ارزش افزوده به تومان در صورت ذکر، وگرنه null.',
    },
    totalAmount: {
      type: ['number', 'null'],
      description: 'جمع کل قابل پرداخت چاپ‌شده روی فاکتور به تومان در صورت ذکر، وگرنه null.',
    },
    notes: {
      type: ['string', 'null'],
      description: 'توضیحات یا یادداشت احتمالی فاکتور به فارسی، وگرنه null.',
    },
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          productId: {
            type: ['string', 'null'],
            description: 'شناسه دقیق کالا از کاتالوگ ارائه‌شده در صورت تطابق، وگرنه null.',
          },
          rawName: {
            type: 'string',
            description: 'نام کالا یا شرح قلم همان‌طور که در صدا/تصویر/PDF بوده است.',
          },
          quantity: {
            type: 'number',
            description: 'تعداد یا مقدار عددی مثبت (اعشاری برای وزن مثل 1.5 مجاز است). پیش‌فرض 1.',
          },
          unit: {
            type: ['string', 'null'],
            description: 'واحد کالا مثل عدد، کیلوگرم، بسته، کارتن.',
          },
          unitPrice: {
            type: ['number', 'null'],
            description: 'قیمت واحد به تومان فقط اگر در صدا/تصویر/PDF صریحاً ذکر شده باشد، وگرنه null.',
          },
          lineDiscount: {
            type: ['number', 'null'],
            description: 'مبلغ تخفیف همین ردیف به تومان در صورت درج، وگرنه null.',
          },
          barcode: {
            type: ['string', 'null'],
            description: 'بارکد قلم در صورت درج روی فاکتور، وگرنه null.',
          },
          sku: {
            type: ['string', 'null'],
            description: 'کد کالا در فاکتور تأمین‌کننده در صورت درج، وگرنه null.',
          },
          confidence: {
            type: 'string',
            enum: ['high', 'medium', 'low'],
            description: 'میزان اطمینان از تطابق با کاتالوگ.',
          },
          matchReason: {
            type: ['string', 'null'],
            description: 'دلیل کوتاه تطابق مثلاً بارکد، نام دقیق یا شباهت نام.',
          },
        },
        required: [
          'productId',
          'rawName',
          'quantity',
          'unit',
          'unitPrice',
          'lineDiscount',
          'barcode',
          'sku',
          'confidence',
          'matchReason',
        ],
      },
    },
  },
  required: [
    'transcriptOrSummary',
    'contactId',
    'contactNameHint',
    'supplierInvoiceNumber',
    'rawInvoiceDate',
    'discountAmount',
    'taxAmount',
    'totalAmount',
    'notes',
    'items',
  ],
} as const;

function sanitizeCatalog(raw: unknown): AiCatalogProduct[] {
  if (!Array.isArray(raw)) return [];
  const out: AiCatalogProduct[] = [];
  for (const item of raw.slice(0, 300)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id = String(obj.id ?? '').trim();
    const name = String(obj.name ?? '').trim();
    if (!id || !name) continue;
    out.push({
      id: id.slice(0, 100),
      name: name.slice(0, 120),
      sku: String(obj.sku ?? '').trim().slice(0, 60),
      barcode: obj.barcode ? String(obj.barcode).trim().slice(0, 60) : undefined,
      alternateBarcodes: Array.isArray(obj.alternateBarcodes)
        ? obj.alternateBarcodes.slice(0, 5).map((b) => String(b).trim().slice(0, 60)).filter(Boolean)
        : undefined,
      pluCode: obj.pluCode ? String(obj.pluCode).trim().slice(0, 20) : undefined,
      unit: String(obj.unit ?? 'عدد').trim().slice(0, 30),
      salePrice: Math.max(0, Number(obj.salePrice) || 0),
      purchasePrice: Math.max(0, Number(obj.purchasePrice) || 0),
    });
  }
  return out;
}

function sanitizeContacts(raw: unknown): AiCatalogContact[] {
  if (!Array.isArray(raw)) return [];
  const out: AiCatalogContact[] = [];
  for (const item of raw.slice(0, 150)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id = String(obj.id ?? '').trim();
    const name = String(obj.name ?? '').trim();
    if (!id || !name) continue;
    out.push({
      id: id.slice(0, 100),
      name: name.slice(0, 100),
      phone: obj.phone ? String(obj.phone).trim().slice(0, 30) : undefined,
      code: obj.code ? String(obj.code).trim().slice(0, 30) : undefined,
    });
  }
  return out;
}

function buildSystemInstruction(invoiceType: 'sale' | 'purchase'): string {
  const modeLabel = invoiceType === 'sale' ? 'فروش' : 'خرید';
  return [
    `شما دستیار دقیق استخراج اطلاعات فاکتور ${modeLabel} برای نرم‌افزار حسابداری فروشگاهی «میزان» هستید.`,
    'ورودی ممکن است فایل صوتی فارسی، تصویر (فاکتور/رسید کاغذی، لیست خرید دست‌نویس، برچسب قیمت، بارکد)، فایل PDF فاکتور تأمین‌کننده، یا متن کوتاه باشد.',
    'وظایف شما:',
    '1. تمام اقلام جدول فاکتور را با نام/شرح دقیق، تعداد، واحد، فی واحد، تخفیف ردیف (lineDiscount)، بارکد و کد کالا (در صورت درج) استخراج کنید. اعداد فارسی/عربی را به عدد استاندارد تبدیل کنید.',
    '2. هر قلم را با فهرست کاتالوگ ارائه‌شده تطبیق دهید (بر اساس بارکد دقیق، کد کالا، کد PLU، نام دقیق یا نزدیک‌ترین نام واقعی). فقط در صورت تطابق منطقی productId را از کاتالوگ بردارید؛ اگر کالایی در کاتالوگ نیست، productId را null بگذارید تا کاربر انتخاب یا ایجاد کند.',
    '3. اگر فاکتور خرید از تأمین‌کننده است، شماره فاکتور (supplierInvoiceNumber)، تاریخ فاکتور (rawInvoiceDate)، تخفیف کل (discountAmount)، مالیات و عوارض ارزش افزوده (taxAmount) و جمع کل قابل پرداخت (totalAmount) را نیز دقیق استخراج کنید.',
    '4. برای عکس بارکد، اعداد بارکد را بخوانید و با فیلد barcode / alternateBarcodes / sku کاتالوگ تطبیق دهید.',
    '5. اگر مبلغ صریحاً به «ریال» ذکر/چاپ شده است، تمام مبالغ (قیمت واحد، تخفیف ردیف، تخفیف کل، مالیات و جمع کل) را بر 10 تقسیم کنید تا به «تومان» تبدیل شوند. اگر واحد ذکر نشده و با قیمت کاتالوگ هم‌مقیاس است، همان تومان را نگه دارید.',
    '6. نام مشتری/فروشنده/تأمین‌کننده را با فهرست طرف‌حساب‌ها تطبیق دهید (contactId) و نام خوانده‌شده را در contactNameHint قرار دهید.',
    '7. هیچ اطلاعات ساختگی یا خیالی اضافه نکنید. اگر فایل خالی یا ناخوانا است، آرایه items را خالی برگردانید و علت را در transcriptOrSummary بنویسید.',
    '8. فقط JSON معتبر مطابق schema برگردانید.',
  ].join('\n');
}

function mapGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();

  if (lower.includes('api_key_invalid') || lower.includes('permission_denied') || lower.includes('403')) {
    return {
      status: 403,
      message: 'کلید سرویس هوش مصنوعی معتبر نیست یا مجوز ندارد. تنظیمات را در بخش Settings > Secrets بررسی کنید.',
    };
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return {
      status: 429,
      message: 'سهمیه موقت پردازش صوت و تصویر تکمیل شده است. چند لحظه دیگر دوباره تلاش کنید.',
    };
  }
  if (lower.includes('timeout') || lower.includes('deadline')) {
    return {
      status: 504,
      message: 'زمان پردازش به پایان رسید. فایل کوتاه‌تر یا تصویر واضح‌تری انتخاب و دوباره امتحان کنید.',
    };
  }
  return {
    status: 502,
    message: 'پردازش صدا یا تصویر با خطا مواجه شد. کیفیت فایل را بررسی کرده و دوباره تلاش کنید.',
  };
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function parseSmartInvoiceInput(
  payload: Partial<AiSmartEntryRequest>
): Promise<{ ok: true; data: AiSmartEntryResult } | { ok: false; status: number; error: string }> {
  const ai = getGeminiClient();
  if (!ai) {
    return {
      ok: false,
      status: 503,
      error:
        'سرویس پردازش هوشمند صدا و تصویر فعال نیست (کلید GEMINI_API_KEY در بخش Settings > Secrets تنظیم نشده است).',
    };
  }

  const mode =
    payload.mode === 'voice' ||
    payload.mode === 'photo' ||
    payload.mode === 'pdf' ||
    payload.mode === 'text'
      ? payload.mode
      : null;
  if (!mode) {
    return { ok: false, status: 400, error: 'نوع ورودی نامعتبر است (voice، photo، pdf یا text).' };
  }

  const invoiceType: 'sale' | 'purchase' = payload.invoiceType === 'purchase' ? 'purchase' : 'sale';
  const catalog = sanitizeCatalog(payload.catalog);
  const contacts = sanitizeContacts(payload.contacts);
  const textInput = typeof payload.textInput === 'string' ? payload.textInput.trim().slice(0, 2000) : '';

  const mimeType = normalizeMimeType(payload.mimeType);
  const dataBase64 = cleanBase64(payload.dataBase64);

  if (mode === 'photo') {
    if (!dataBase64 || !ALLOWED_IMAGE_MIMES.has(mimeType)) {
      return {
        ok: false,
        status: 400,
        error: 'فایل تصویر ارسال‌نشده یا فرمت آن پشتیبانی نمی‌شود (JPG، PNG، WEBP مجاز است).',
      };
    }
    if (dataBase64.length > MAX_MEDIA_BASE64_LENGTH) {
      return {
        ok: false,
        status: 413,
        error: 'حجم تصویر بیش از حد مجاز است (حداکثر ۱۰ مگابایت).',
      };
    }
  } else if (mode === 'pdf') {
    if (!dataBase64 || !ALLOWED_DOCUMENT_MIMES.has(mimeType)) {
      return {
        ok: false,
        status: 400,
        error: 'فایل PDF ارسال‌نشده یا فرمت آن معتبر نیست.',
      };
    }
    if (dataBase64.length > MAX_MEDIA_BASE64_LENGTH) {
      return {
        ok: false,
        status: 413,
        error: 'حجم فایل PDF بیش از حد مجاز است (حداکثر ۱۰ مگابایت).',
      };
    }
  } else if (mode === 'voice') {
    if (!dataBase64 || !ALLOWED_AUDIO_MIMES.has(mimeType)) {
      return {
        ok: false,
        status: 400,
        error: 'فایل صوتی ارسال‌نشده یا فرمت آن پشتیبانی نمی‌شود (WEBM، MP4، MP3، WAV، OGG مجاز است).',
      };
    }
    if (dataBase64.length > MAX_MEDIA_BASE64_LENGTH) {
      return {
        ok: false,
        status: 413,
        error: 'حجم فایل صوتی بیش از حد مجاز است (حداکثر ۱۰ مگابایت).',
      };
    }
  } else if (!textInput) {
    return { ok: false, status: 400, error: 'متن سفارش خالی است.' };
  }

  const compactCatalog = catalog.map((p) => ({
    id: p.id,
    name: p.name,
    sku: p.sku,
    barcode: p.barcode,
    altBarcodes: p.alternateBarcodes,
    plu: p.pluCode,
    unit: p.unit,
    price: invoiceType === 'sale' ? p.salePrice : p.purchasePrice,
  }));

  const compactContacts = contacts.map((c) => ({
    id: c.id,
    name: c.name,
    code: c.code,
    phone: c.phone,
  }));

  const promptText = [
    `نوع فاکتور: ${invoiceType === 'sale' ? 'فروش' : 'خرید'}`,
    textInput ? `یادداشت/متن تکمیلی کاربر:\n${textInput}` : '',
    `کاتالوگ کالاهای فروشگاه (${compactCatalog.length} کالا):\n${JSON.stringify(compactCatalog)}`,
    compactContacts.length > 0
      ? `فهرست طرف‌حساب‌ها (${compactContacts.length} مورد):\n${JSON.stringify(compactContacts)}`
      : 'فهرست طرف‌حساب‌ها: خالی',
    mode === 'voice'
      ? 'لطفاً فایل صوتی پیوست را پیاده‌سازی کرده و اقلام فاکتور، تعداد، واحد، قیمت (در صورت بیان) و طرف‌حساب را استخراج کنید.'
      : mode === 'pdf'
        ? 'لطفاً فایل PDF فاکتور پیوست را با دقت بررسی کرده و تمام اقلام (نام، تعداد، واحد، قیمت واحد، تخفیف ردیف، بارکد/کد کالا)، تأمین‌کننده، شماره و تاریخ فاکتور، تخفیف کل، مالیات و جمع کل قابل پرداخت را استخراج کنید.'
        : mode === 'photo'
          ? 'لطفاً تصویر پیوست (فاکتور تأمین‌کننده، رسید، لیست خرید، برچسب قیمت، بارکد یا عکس کالا) را تحلیل کرده و تمام اقلام، قیمت‌ها، تخفیف‌ها، مالیات، شماره/تاریخ فاکتور، جمع کل و طرف‌حساب را استخراج کنید.'
          : 'لطفاً متن بالا را تحلیل کرده و اقلام فاکتور، تعداد، واحد، قیمت (در صورت ذکر) و طرف‌حساب را استخراج کنید.',
  ]
    .filter(Boolean)
    .join('\n\n');

  const inputBlocks: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; mime_type: string; data: string }
    | { type: 'document'; mime_type: string; data: string }
    | { type: 'audio'; mime_type: string; data: string }
  > = [];

  if (mode === 'photo') {
    inputBlocks.push({
      type: 'image',
      mime_type: mimeType === 'image/jpg' ? 'image/jpeg' : mimeType,
      data: dataBase64,
    });
  } else if (mode === 'pdf') {
    inputBlocks.push({
      type: 'document',
      mime_type: 'application/pdf',
      data: dataBase64,
    });
  } else if (mode === 'voice') {
    const normalizedAudioMime =
      mimeType === 'audio/m4a' || mimeType === 'audio/x-m4a'
        ? 'audio/mp4'
        : mimeType === 'audio/x-wav'
          ? 'audio/wav'
          : mimeType === 'audio/mp3'
            ? 'audio/mpeg'
            : mimeType;
    inputBlocks.push({
      type: 'audio',
      mime_type: normalizedAudioMime,
      data: dataBase64,
    });
  }

  inputBlocks.push({ type: 'text', text: promptText });

  const catalogIdSet = new Set(catalog.map((c) => c.id));
  const contactIdSet = new Set(contacts.map((c) => c.id));

  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: inputBlocks,
        system_instruction: buildSystemInstruction(invoiceType),
        generation_config: { thinking_level: 'low' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: RESPONSE_SCHEMA as unknown as Record<string, unknown>,
        },
        store: false,
      });

      const rawJson = interaction.output_text?.trim();
      if (!rawJson) {
        throw new Error('پاسخ خالی از سرویس پردازش دریافت شد.');
      }

      const parsed = JSON.parse(rawJson) as Record<string, unknown>;
      const rawItems = Array.isArray(parsed.items) ? parsed.items : [];

      const items: AiParsedInvoiceItem[] = rawItems
        .map((entry): AiParsedInvoiceItem | null => {
          if (!entry || typeof entry !== 'object') return null;
          const o = entry as Record<string, unknown>;
          const rawName = String(o.rawName ?? '').trim();
          if (!rawName) return null;
          const candidateId = typeof o.productId === 'string' ? o.productId.trim() : null;
          const validProductId = candidateId && catalogIdSet.has(candidateId) ? candidateId : null;
          const rawQty = Number(o.quantity);
          const quantity = Number.isFinite(rawQty) && rawQty > 0 ? Math.min(100000, Number(rawQty.toFixed(3))) : 1;
          const rawPrice = o.unitPrice === null || o.unitPrice === undefined ? null : Number(o.unitPrice);
          const unitPrice =
            rawPrice !== null && Number.isFinite(rawPrice) && rawPrice >= 0 ? Math.round(rawPrice) : null;
          const conf =
            o.confidence === 'high' || o.confidence === 'medium' || o.confidence === 'low'
              ? o.confidence
              : validProductId
                ? 'medium'
                : 'low';
          const rawLineDisc =
            o.lineDiscount === null || o.lineDiscount === undefined ? null : Number(o.lineDiscount);
          const lineDiscount =
            rawLineDisc !== null && Number.isFinite(rawLineDisc) && rawLineDisc > 0
              ? Math.round(rawLineDisc)
              : null;
          return {
            productId: validProductId,
            rawName,
            quantity,
            unit: typeof o.unit === 'string' && o.unit.trim() ? o.unit.trim() : null,
            unitPrice,
            lineDiscount,
            barcode:
              typeof o.barcode === 'string' && o.barcode.trim()
                ? o.barcode.trim().slice(0, 64)
                : null,
            sku: typeof o.sku === 'string' && o.sku.trim() ? o.sku.trim().slice(0, 64) : null,
            confidence: validProductId ? conf : 'low',
            matchReason:
              typeof o.matchReason === 'string' && o.matchReason.trim() ? o.matchReason.trim() : null,
          };
        })
        .filter((x): x is AiParsedInvoiceItem => x !== null);

      const candidateContactId = typeof parsed.contactId === 'string' ? parsed.contactId.trim() : null;
      const validContactId =
        candidateContactId && contactIdSet.has(candidateContactId) ? candidateContactId : null;
      const toOptPositiveInt = (val: unknown): number | null => {
        if (val === null || val === undefined || val === '') return null;
        const n = Number(val);
        return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
      };
      const discountAmount = toOptPositiveInt(parsed.discountAmount);
      const taxAmount = toOptPositiveInt(parsed.taxAmount);
      const totalAmount = toOptPositiveInt(parsed.totalAmount);

      return {
        ok: true,
        data: {
          transcriptOrSummary:
            typeof parsed.transcriptOrSummary === 'string' ? parsed.transcriptOrSummary.trim() : '',
          contactId: validContactId,
          contactNameHint:
            typeof parsed.contactNameHint === 'string' && parsed.contactNameHint.trim()
              ? parsed.contactNameHint.trim()
              : null,
          supplierInvoiceNumber:
            typeof parsed.supplierInvoiceNumber === 'string' && parsed.supplierInvoiceNumber.trim()
              ? parsed.supplierInvoiceNumber.trim().slice(0, 80)
              : null,
          rawInvoiceDate:
            typeof parsed.rawInvoiceDate === 'string' && parsed.rawInvoiceDate.trim()
              ? parsed.rawInvoiceDate.trim().slice(0, 40)
              : null,
          discountAmount,
          taxAmount,
          totalAmount,
          notes: typeof parsed.notes === 'string' && parsed.notes.trim() ? parsed.notes.trim() : null,
          items,
        },
      };
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message.toLowerCase() : '';
      const isTransient = msg.includes('429') || msg.includes('503') || msg.includes('500') || msg.includes('fetch');
      if (attempt === 0 && isTransient) {
        await sleep(600);
        continue;
      }
      break;
    }
  }

  const mapped = mapGeminiError(lastErr);
  return { ok: false, status: mapped.status, error: mapped.message };
}
