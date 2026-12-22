import type {
  Contact,
  Invoice,
  InvoiceActionMode,
  InvoicePrintSettings,
  InvoicePrintTemplate,
  InvoiceSharingSettings,
  JournalVoucher,
  MessengerChannelConfig,
  MessengerChannelId,
  StoreSettings,
} from '../types/store';
import {
  formatJalaliDate,
  formatToman,
  getInvoiceSettlementStatus,
  toPersianDigits,
} from './format';

function toEnglishDigits(input: string): string {
  return input
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

export const PRINT_TEMPLATE_META: Record<
  InvoicePrintTemplate,
  { id: InvoicePrintTemplate; label: string; shortLabel: string; dimensions: string; description: string }
> = {
  roll_80mm: {
    id: 'roll_80mm',
    label: 'رولی ۸ سانتی (حرارتی)',
    shortLabel: 'رولی ۸ سانتی',
    dimensions: '۸۰ میلی‌متر × پیوسته',
    description: 'چاپ فشرده مناسب پرینترهای حرارتی صندوق فروشگاهی',
  },
  a5: {
    id: 'a5',
    label: 'سایز A5 (نیم‌برگ)',
    shortLabel: 'سایز A5',
    dimensions: '۱۴۸ × ۲۱۰ میلی‌متر',
    description: 'فرم رسمی جمع‌وجور مناسب فاکتورهای روزمره فروشگاه',
  },
  a4: {
    id: 'a4',
    label: 'سایز A4 (کامل)',
    shortLabel: 'سایز A4',
    dimensions: '۲۱۰ × ۲۹۷ میلی‌متر',
    description: 'صورتحساب تجاری کامل با جزئیات تسویه، سند حسابداری و امضاء',
  },
};

export const ACTION_MODE_META: Record<
  InvoiceActionMode,
  { id: InvoiceActionMode; label: string; description: string }
> = {
  print_only: {
    id: 'print_only',
    label: 'فقط چاپ',
    description: 'نمایش و چاپ فاکتور با قالب انتخابی',
  },
  send_only: {
    id: 'send_only',
    label: 'فقط ارسال لینک',
    description: 'اشتراک‌گذاری لینک و متن فاکتور در پیام‌رسان‌ها',
  },
  print_and_send: {
    id: 'print_and_send',
    label: 'چاپ و ارسال فاکتور',
    description: 'چاپ فاکتور همزمان با آماده‌سازی لینک و ارسال به مشتری',
  },
};

export const DEFAULT_MESSENGER_CHANNELS: MessengerChannelConfig[] = [
  {
    id: 'bale',
    label: 'بله',
    enabled: true,
    allowSalesUsers: true,
    senderHandle: '',
    customGatewayUrl: '',
    notes: 'پیام‌رسان بله — باز شدن همراه با کپی خودکار متن و لینک فاکتور',
  },
  {
    id: 'telegram',
    label: 'تلگرام',
    enabled: true,
    allowSalesUsers: true,
    senderHandle: '',
    customGatewayUrl: '',
    notes: 'پشتیبانی از باز شدن مستقیم با متن و لینک آماده فاکتور',
  },
  {
    id: 'eitaa',
    label: 'ایتا',
    enabled: true,
    allowSalesUsers: true,
    senderHandle: '',
    customGatewayUrl: '',
    notes: 'پیام‌رسان ایتا — باز شدن همراه با کپی خودکار متن و لینک فاکتور',
  },
  {
    id: 'rubika',
    label: 'روبیکا',
    enabled: true,
    allowSalesUsers: true,
    senderHandle: '',
    customGatewayUrl: '',
    notes: 'پیام‌رسان روبیکا — کپی خودکار متن و لینک جهت ارسال سریع',
  },
  {
    id: 'soroush',
    label: 'سروش‌پلاس',
    enabled: true,
    allowSalesUsers: true,
    senderHandle: '',
    customGatewayUrl: '',
    notes: 'پیام‌رسان سروش‌پلاس — کپی خودکار متن و لینک جهت ارسال سریع',
  },
  {
    id: 'whatsapp',
    label: 'واتساپ',
    enabled: true,
    allowSalesUsers: true,
    senderHandle: '',
    customGatewayUrl: '',
    notes: 'پشتیبانی از باز شدن مستقیم در گفت‌وگو با شماره مشتری',
  },
  {
    id: 'sms',
    label: 'پیامک (SMS)',
    enabled: true,
    allowSalesUsers: true,
    senderHandle: '',
    customGatewayUrl: '',
    notes: 'باز کردن برنامه پیامک گوشی یا استفاده از وب‌سرویس اختصاصی',
  },
];

export const DEFAULT_PRINT_SETTINGS: InvoicePrintSettings = {
  defaultTemplate: 'a4',
  defaultActionMode: 'print_and_send',
  rollWidthMm: 80,
  fontScale: 'md',
  showStoreAddress: true,
  showStorePhone: true,
  showTaxInfo: true,
  showCustomerInfo: true,
  showSkuColumn: true,
  showDiscountColumn: true,
  showSettlementDetails: true,
  showVoucherRef: true,
  showSignatures: true,
  showShareLinkBox: true,
  showFooterNote: true,
  headerSubtitle: '',
  customFooterText: '',
};

export const DEFAULT_SHARING_SETTINGS: InvoiceSharingSettings = {
  enabled: true,
  baseUrl: '',
  allowForAllUsers: true,
  includeItemsSummary: false,
  messageTemplate:
    '{storeName}\n{customerName} عزیز، فاکتور شماره {invoiceNumber} مورخ {date} به مبلغ {totalAmount} صادر شد.\nمشاهده فاکتور:\n{link}',
  channels: DEFAULT_MESSENGER_CHANNELS,
};

export function resolvePrintSettings(settings: StoreSettings): InvoicePrintSettings {
  return {
    ...DEFAULT_PRINT_SETTINGS,
    ...(settings.printSettings ?? {}),
  };
}

export function resolveSharingSettings(settings: StoreSettings): InvoiceSharingSettings {
  const incoming = settings.sharingSettings;
  const incomingMap = new Map<MessengerChannelId, MessengerChannelConfig>(
    (incoming?.channels ?? []).map((c) => [c.id, c])
  );
  const mergedChannels = DEFAULT_MESSENGER_CHANNELS.map((def) => {
    const existing = incomingMap.get(def.id);
    return existing ? { ...def, ...existing } : { ...def };
  });
  return {
    ...DEFAULT_SHARING_SETTINGS,
    ...(incoming ?? {}),
    channels: mergedChannels,
  };
}

export function normalizeIranPhone(raw?: string): { local: string; international: string } {
  const digits = toEnglishDigits(raw ?? '').replace(/\D/g, '');
  if (!digits) return { local: '', international: '' };
  if (digits.startsWith('0098')) {
    const rest = digits.slice(4);
    return { local: `0${rest}`, international: `98${rest}` };
  }
  if (digits.startsWith('98') && digits.length >= 11) {
    const rest = digits.slice(2);
    return { local: `0${rest}`, international: `98${rest}` };
  }
  if (digits.startsWith('0')) {
    return { local: digits, international: `98${digits.slice(1)}` };
  }
  if (digits.startsWith('9') && digits.length === 10) {
    return { local: `0${digits}`, international: `98${digits}` };
  }
  return { local: digits, international: digits };
}

export function buildInvoiceShareLink(invoice: Invoice, settings: StoreSettings): string {
  const sharing = resolveSharingSettings(settings);
  const configured = sharing.baseUrl?.trim().replace(/\/+$/, '');
  const base =
    configured ||
    (typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : 'https://mizan.local/');
  const separator = base.includes('#') ? '&' : '#';
  return `${base}${separator}invoice=${encodeURIComponent(invoice.id)}`;
}

export function buildInvoiceShareMessage(params: {
  invoice: Invoice;
  settings: StoreSettings;
  contact?: Contact;
  linkedVoucher?: JournalVoucher | null;
  link: string;
}): string {
  const { invoice, settings, contact, linkedVoucher, link } = params;
  const sharing = resolveSharingSettings(settings);
  const settlement = getInvoiceSettlementStatus(invoice);

  const itemsText = invoice.items
    .map(
      (item, idx) =>
        `${toPersianDigits(idx + 1)}. ${item.productName} (${toPersianDigits(item.quantity)} ${item.unit}) — ${formatToman(item.lineTotal)}`
    )
    .join('\n');

  const vars: Record<string, string> = {
    '{storeName}': settings.storeName,
    '{customerName}': contact?.name || invoice.contactName,
    '{invoiceNumber}': invoice.invoiceNumber,
    '{date}': formatJalaliDate(invoice.date),
    '{totalAmount}': formatToman(invoice.totalAmount),
    '{paidAmount}': formatToman(invoice.paidAmount),
    '{remaining}': formatToman(settlement.remaining),
    '{voucherNumber}': linkedVoucher?.voucherNumber ?? invoice.journalVoucherNumber ?? '—',
    '{link}': link,
    '{items}': itemsText,
  };

  let text = sharing.messageTemplate || DEFAULT_SHARING_SETTINGS.messageTemplate;
  Object.entries(vars).forEach(([token, value]) => {
    text = text.split(token).join(value);
  });

  if (sharing.includeItemsSummary && !sharing.messageTemplate.includes('{items}') && itemsText) {
    text = `${text}\n\nاقلام فاکتور:\n${itemsText}`;
  }

  return text;
}

export function buildMessengerActionLink(params: {
  channel: MessengerChannelConfig;
  message: string;
  link: string;
  phone?: string;
}): { href: string; copyFirst: boolean; supportsPrefill: boolean; external: boolean } {
  const { channel, message, link, phone } = params;
  const encodedText = encodeURIComponent(message);
  const encodedLink = encodeURIComponent(link);
  const normalizedPhone = normalizeIranPhone(phone);

  if (channel.customGatewayUrl?.trim()) {
    const customUrl = channel.customGatewayUrl
      .trim()
      .split('{link}')
      .join(encodedLink)
      .split('{text}')
      .join(encodedText)
      .split('{phone}')
      .join(encodeURIComponent(normalizedPhone.local || normalizedPhone.international));
    return { href: customUrl, copyFirst: true, supportsPrefill: true, external: true };
  }

  switch (channel.id) {
    case 'telegram':
      return {
        href: `https://t.me/share/url?url=${encodedLink}&text=${encodedText}`,
        copyFirst: false,
        supportsPrefill: true,
        external: true,
      };
    case 'whatsapp':
      return {
        href: normalizedPhone.international
          ? `https://wa.me/${normalizedPhone.international}?text=${encodedText}`
          : `https://wa.me/?text=${encodedText}`,
        copyFirst: false,
        supportsPrefill: true,
        external: true,
      };
    case 'sms':
      return {
        href: normalizedPhone.local
          ? `sms:${normalizedPhone.local}?body=${encodedText}`
          : `sms:?body=${encodedText}`,
        copyFirst: false,
        supportsPrefill: true,
        external: false,
      };
    case 'bale':
      return {
        href: channel.senderHandle?.trim()
          ? `https://ble.ir/${encodeURIComponent(channel.senderHandle.trim().replace(/^@/, ''))}`
          : `https://ble.ir/share/url?url=${encodedLink}&text=${encodedText}`,
        copyFirst: true,
        supportsPrefill: false,
        external: true,
      };
    case 'eitaa':
      return {
        href: channel.senderHandle?.trim()
          ? `https://eitaa.com/${encodeURIComponent(channel.senderHandle.trim().replace(/^@/, ''))}`
          : `https://eitaa.com/share/url?url=${encodedLink}&text=${encodedText}`,
        copyFirst: true,
        supportsPrefill: false,
        external: true,
      };
    case 'rubika':
      return {
        href: 'https://web.rubika.ir/',
        copyFirst: true,
        supportsPrefill: false,
        external: true,
      };
    case 'soroush':
      return {
        href: 'https://splus.ir/',
        copyFirst: true,
        supportsPrefill: false,
        external: true,
      };
  }
}

export async function copyTextSafely(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.className = 'fixed -top-full -left-full opacity-0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

const DYNAMIC_STYLE_ID = 'dynamic-invoice-print-page-style';

export function printInvoiceWithTemplate(template: InvoicePrintTemplate, rollWidthMm = 80): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  const safeRollWidth = Math.max(52, Math.min(90, Math.round(rollWidthMm || 80)));

  let pageCss = '@page { size: A4 portrait; margin: 10mm; }';
  let bodyWidthCss = 'width: 100%; max-width: 100%; padding: 12px !important;';

  if (template === 'roll_80mm') {
    pageCss = `@page { size: ${safeRollWidth}mm auto; margin: 2mm; }`;
    bodyWidthCss = `width: ${safeRollWidth - 4}mm !important; max-width: ${safeRollWidth - 4}mm !important; margin: 0 auto !important; padding: 3mm 2mm !important;`;
  } else if (template === 'a5') {
    pageCss = '@page { size: A5 portrait; margin: 7mm; }';
    bodyWidthCss = 'width: 100% !important; max-width: 136mm !important; margin: 0 auto !important; padding: 8px !important;';
  }

  let styleEl = document.getElementById(DYNAMIC_STYLE_ID) as HTMLStyleElement | null;
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = DYNAMIC_STYLE_ID;
    document.head.appendChild(styleEl);
  }
  styleEl.textContent = `@media print { ${pageCss} #printable-invoice { ${bodyWidthCss} } }`;

  // Give browser a frame to apply the updated @page rule before invoking print preview
  window.setTimeout(() => {
    window.print();
  }, 60);
}
