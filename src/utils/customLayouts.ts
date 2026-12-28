import * as XLSX from 'xlsx';
import type {
  Contact,
  CustomPrintLayout,
  Invoice,
  JournalVoucher,
  PrintAccentColor,
  PrintLayoutModule,
  PrintLayoutSectionId,
  StoreSettings,
} from '../types/store';
import {
  formatJalaliDate,
  formatTimeFa,
  getInvoiceSettlementStatus,
  getPaymentMethodLabel,
  todayISODate,
} from './format';

export const PRINT_LAYOUT_MODULE_META: Record<
  PrintLayoutModule,
  { label: string; shortLabel: string; description: string; defaultTitle: string; defaultColumns: { key: string; label: string }[] }
> = {
  invoice_sale: {
    label: 'فاکتور فروش',
    shortLabel: 'فروش',
    description: 'قالب چاپ و خروجی اکسل صورتحساب فروش کالا و خدمات',
    defaultTitle: 'صورتحساب فروش کالا و خدمات',
    defaultColumns: [
      { key: 'index', label: 'ردیف' },
      { key: 'sku', label: 'کد کالا' },
      { key: 'productName', label: 'شرح کالا' },
      { key: 'quantity', label: 'تعداد' },
      { key: 'unit', label: 'واحد' },
      { key: 'unitPrice', label: 'فی واحد' },
      { key: 'lineDiscount', label: 'تخفیف' },
      { key: 'lineTotal', label: 'مبلغ کل' },
    ],
  },
  invoice_purchase: {
    label: 'فاکتور خرید',
    shortLabel: 'خرید',
    description: 'قالب چاپ و خروجی اکسل فاکتور خرید از تأمین‌کنندگان',
    defaultTitle: 'صورتحساب خرید کالا',
    defaultColumns: [
      { key: 'index', label: 'ردیف' },
      { key: 'sku', label: 'کد کالا' },
      { key: 'productName', label: 'شرح کالا' },
      { key: 'quantity', label: 'تعداد' },
      { key: 'unit', label: 'واحد' },
      { key: 'unitPrice', label: 'فی خرید' },
      { key: 'lineDiscount', label: 'تخفیف' },
      { key: 'lineTotal', label: 'مبلغ کل' },
    ],
  },
  journal_voucher: {
    label: 'اسناد حسابداری',
    shortLabel: 'سند',
    description: 'قالب چاپ و خروجی اکسل سند حسابداری دوبل',
    defaultTitle: 'سند حسابداری',
    defaultColumns: [
      { key: 'index', label: 'ردیف' },
      { key: 'accountCode', label: 'کد حساب' },
      { key: 'accountName', label: 'عنوان حساب' },
      { key: 'description', label: 'شرح آرتیکل' },
      { key: 'debit', label: 'بدهکار' },
      { key: 'credit', label: 'بستانکار' },
    ],
  },
  report: {
    label: 'گزارشات',
    shortLabel: 'گزارش',
    description: 'سربرگ، لوگو، پاورقی و ظاهر چاپی/اکسل تمام گزارش‌ها',
    defaultTitle: 'گزارش مدیریتی',
    defaultColumns: [
      { key: 'title', label: 'عنوان گزارش' },
      { key: 'date', label: 'تاریخ' },
      { key: 'time', label: 'ساعت' },
      { key: 'totals', label: 'جمع کل' },
    ],
  },
  treasury: {
    label: 'رسید دریافت و پرداخت',
    shortLabel: 'خزانه',
    description: 'قالب چاپ رسید خزانه‌داری و تراکنش‌های بانکی/نقدی',
    defaultTitle: 'رسید دریافت / پرداخت وجه',
    defaultColumns: [
      { key: 'voucherNumber', label: 'شماره رسید' },
      { key: 'date', label: 'تاریخ' },
      { key: 'contactName', label: 'طرف‌حساب' },
      { key: 'method', label: 'روش پرداخت' },
      { key: 'amount', label: 'مبلغ' },
      { key: 'description', label: 'شرح' },
    ],
  },
  check: {
    label: 'برگ چک و رسید چک',
    shortLabel: 'چک',
    description: 'قالب چاپ رسید تحویل یا دریافت چک و اطلاعات صیادی',
    defaultTitle: 'رسید چک‌های دریافتی و پرداختی',
    defaultColumns: [
      { key: 'serialNumber', label: 'سریال چک' },
      { key: 'sayadId', label: 'شناسه صیادی' },
      { key: 'dueDate', label: 'سررسید' },
      { key: 'bankName', label: 'بانک' },
      { key: 'amount', label: 'مبلغ' },
    ],
  },
  label: {
    label: 'لیبل، تگ و اتیکت',
    shortLabel: 'لیبل',
    description: 'چیدمان و نمایش لوگو/نام فروشگاه روی لیبل و اتیکت قیمت',
    defaultTitle: 'اتیکت قیمت و مشخصات کالا',
    defaultColumns: [
      { key: 'name', label: 'نام کالا' },
      { key: 'sku', label: 'کد' },
      { key: 'barcode', label: 'بارکد' },
      { key: 'price', label: 'قیمت' },
    ],
  },
};

export const PRINT_SECTION_META: Record<PrintLayoutSectionId, string> = {
  logo_header: 'لوگو و سربرگ فروشگاه',
  document_meta: 'شماره، تاریخ و ساعت سند',
  party_info: 'مشخصات مشتری / طرف‌حساب',
  items_table: 'جدول اقلام / ردیف‌ها',
  totals_summary: 'جمع کل، تخفیف و مالیات',
  settlement_info: 'جزئیات تسویه و پرداخت',
  notes: 'توضیحات و یادداشت سند',
  signatures: 'بخش مهر و امضاها',
  share_link: 'لینک اشتراک‌گذاری / پیگیری',
  footer: 'متن پاورقی و سپاسگزاری',
};

export const ALL_PRINT_SECTIONS: PrintLayoutSectionId[] = [
  'logo_header',
  'document_meta',
  'party_info',
  'items_table',
  'totals_summary',
  'settlement_info',
  'notes',
  'signatures',
  'share_link',
  'footer',
];

export const ACCENT_STYLE_MAP: Record<
  PrintAccentColor,
  { label: string; border: string; text: string; bgSoft: string; swatch: string; headerBg: string }
> = {
  teal: {
    label: 'سبزآبی (میزان)',
    border: 'border-teal-700',
    text: 'text-teal-800',
    bgSoft: 'bg-teal-50',
    swatch: 'bg-teal-700',
    headerBg: 'bg-teal-700 text-white',
  },
  slate: {
    label: 'ذغالی کلاسیک',
    border: 'border-slate-800',
    text: 'text-slate-900',
    bgSoft: 'bg-slate-100',
    swatch: 'bg-slate-800',
    headerBg: 'bg-slate-800 text-white',
  },
  indigo: {
    label: 'نیلی اداری',
    border: 'border-indigo-700',
    text: 'text-indigo-800',
    bgSoft: 'bg-indigo-50',
    swatch: 'bg-indigo-700',
    headerBg: 'bg-indigo-700 text-white',
  },
  emerald: {
    label: 'زمردی',
    border: 'border-emerald-700',
    text: 'text-emerald-800',
    bgSoft: 'bg-emerald-50',
    swatch: 'bg-emerald-700',
    headerBg: 'bg-emerald-700 text-white',
  },
  amber: {
    label: 'کهربایی',
    border: 'border-amber-600',
    text: 'text-amber-800',
    bgSoft: 'bg-amber-50',
    swatch: 'bg-amber-600',
    headerBg: 'bg-amber-600 text-white',
  },
  rose: {
    label: 'زرشکی',
    border: 'border-rose-700',
    text: 'text-rose-800',
    bgSoft: 'bg-rose-50',
    swatch: 'bg-rose-700',
    headerBg: 'bg-rose-700 text-white',
  },
};

export function createDefaultLayoutForModule(module: PrintLayoutModule): CustomPrintLayout {
  const meta = PRINT_LAYOUT_MODULE_META[module];
  const now = new Date().toISOString();
  return {
    id: `layout_default_${module}`,
    name: `قالب پیش‌فرض ${meta.label}`,
    module,
    paperSize: module === 'report' ? 'a4_landscape' : module === 'label' ? 'custom' : 'a4',
    accentColor: 'teal',
    fontScale: 'md',
    showLogo: true,
    logoPosition: 'right',
    logoSize: 'md',
    headerTitle: meta.defaultTitle,
    headerSubtitle: '',
    footerText: 'با سپاس از اعتماد و همکاری شما',
    showStoreAddress: true,
    showStorePhone: true,
    showTaxInfo: true,
    showDateTime: true,
    showSignatures: module !== 'report' && module !== 'label',
    signatureRightLabel:
      module === 'journal_voucher'
        ? 'تنظیم‌کننده / حسابدار'
        : module === 'invoice_purchase'
          ? 'مهر و امضاء فروشنده'
          : 'مهر و امضاء فروشنده',
    signatureCenterLabel: module === 'journal_voucher' ? 'مدیر مالی' : '',
    signatureLeftLabel:
      module === 'journal_voucher' ? 'تأیید مدیریت' : 'امضاء خریدار / تحویل‌گیرنده',
    showBorders: true,
    stripedRows: true,
    compactPadding: false,
    visibleColumns: meta.defaultColumns.map((c) => c.key),
    sectionOrder: [...ALL_PRINT_SECTIONS],
    enabledSections: ALL_PRINT_SECTIONS.filter((s) =>
      module === 'report' ? s !== 'party_info' && s !== 'settlement_info' && s !== 'share_link' : true
    ),
    createdAt: now,
    updatedAt: now,
    isDefault: true,
  };
}

export function resolveCustomLayouts(settings: StoreSettings): CustomPrintLayout[] {
  const saved = Array.isArray(settings.customLayouts) ? settings.customLayouts : [];
  const modules = Object.keys(PRINT_LAYOUT_MODULE_META) as PrintLayoutModule[];
  const result = [...saved];
  for (const mod of modules) {
    if (!result.some((l) => l.module === mod)) {
      result.push(createDefaultLayoutForModule(mod));
    }
  }
  return result;
}

export function getActiveLayoutForModule(
  settings: StoreSettings,
  module: PrintLayoutModule
): CustomPrintLayout {
  const all = resolveCustomLayouts(settings);
  const moduleLayouts = all.filter((l) => l.module === module);
  const activeId = settings.activeLayoutIds?.[module];
  return (
    (activeId ? moduleLayouts.find((l) => l.id === activeId) : undefined) ??
    moduleLayouts.find((l) => l.isDefault) ??
    moduleLayouts[0] ??
    createDefaultLayoutForModule(module)
  );
}

export function getLogoSizeClass(size: 'sm' | 'md' | 'lg' = 'md'): string {
  if (size === 'sm') return 'h-8 max-w-[110px]';
  if (size === 'lg') return 'h-16 max-w-[200px]';
  return 'h-12 max-w-[155px]';
}

/**
 * Compresses & resizes an uploaded image logo for safe localStorage / SQL persistence.
 */
export async function compressLogoFile(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('فقط فایل‌های تصویری (PNG, JPG, WebP, SVG) مجاز هستند.');
  }
  if (file.size > 4 * 1024 * 1024) {
    throw new Error('حجم فایل لوگو نباید بیشتر از ۴ مگابایت باشد.');
  }
  if (file.type === 'image/svg+xml') {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('خواندن فایل SVG ناموفق بود.'));
      reader.readAsDataURL(file);
    });
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 360;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result || ''));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const outType = file.type === 'image/png' ? 'image/png' : 'image/webp';
        resolve(canvas.toDataURL(outType, 0.88));
      };
      img.onerror = () => reject(new Error('تصویر لوگو معتبر نیست.'));
      img.src = String(reader.result || '');
    };
    reader.onerror = () => reject(new Error('خواندن فایل تصویر ناموفق بود.'));
    reader.readAsDataURL(file);
  });
}

/* ───────────── Excel Exports with Custom Layout Metadata ───────────── */

function makeRtlWorkbook(sheetRows: (string | number)[][], sheetName: string, colWidths?: number[]) {
  const ws = XLSX.utils.aoa_to_sheet(sheetRows);
  ws['!dir'] = 'rtl';
  if (colWidths && colWidths.length > 0) {
    ws['!cols'] = colWidths.map((wch) => ({ wch }));
  }
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(wb, ws, sheetName.replace(/[\\/?*[\]:]/g, ' ').slice(0, 30) || 'گزارش');
  return wb;
}

export function exportInvoiceToExcel(
  invoice: Invoice,
  settings: StoreSettings,
  contact?: Contact,
  layout?: CustomPrintLayout
) {
  const activeLayout =
    layout ?? getActiveLayoutForModule(settings, invoice.type === 'sale' ? 'invoice_sale' : 'invoice_purchase');
  const settlement = getInvoiceSettlementStatus(invoice);
  const colsDef = PRINT_LAYOUT_MODULE_META[activeLayout.module].defaultColumns;
  const visibleKeys = activeLayout.visibleColumns?.length
    ? activeLayout.visibleColumns
    : colsDef.map((c) => c.key);
  const activeCols = colsDef.filter((c) => visibleKeys.includes(c.key));
  const finalCols = activeCols.length > 0 ? activeCols : colsDef;

  const rows: (string | number)[][] = [
    [settings.storeName, activeLayout.headerTitle || (invoice.type === 'sale' ? 'صورتحساب فروش' : 'صورتحساب خرید')],
  ];
  if (activeLayout.headerSubtitle) rows.push([activeLayout.headerSubtitle]);
  if (activeLayout.showStoreAddress && settings.storeAddress) rows.push(['نشانی:', settings.storeAddress]);
  if (activeLayout.showStorePhone && settings.storePhone) rows.push(['تلفن:', settings.storePhone]);
  rows.push([]);
  rows.push(['شماره فاکتور:', invoice.invoiceNumber, 'تاریخ:', formatJalaliDate(invoice.date), 'ساعت:', formatTimeFa(invoice.createdAt, true)]);
  rows.push([invoice.type === 'sale' ? 'خریدار:' : 'فروشنده:', invoice.contactName, 'تلفن:', contact?.phone || '—']);
  rows.push([]);
  rows.push(finalCols.map((c) => c.label));

  invoice.items.forEach((item, idx) => {
    rows.push(
      finalCols.map((c) => {
        switch (c.key) {
          case 'index':
            return idx + 1;
          case 'sku':
            return item.sku || '';
          case 'productName':
            return item.productName;
          case 'quantity':
            return item.quantity;
          case 'unit':
            return item.unit;
          case 'unitPrice':
            return item.unitPrice;
          case 'lineDiscount':
            return item.lineDiscount;
          case 'lineTotal':
            return item.lineTotal;
          default:
            return '';
        }
      })
    );
  });

  rows.push([]);
  rows.push(['جمع ناخالص:', invoice.subtotal]);
  if (invoice.discount > 0) rows.push(['تخفیف فاکتور:', invoice.discount]);
  if (invoice.taxAmount > 0) rows.push([`مالیات (${invoice.taxPercent}٪):`, invoice.taxAmount]);
  rows.push(['مبلغ قابل پرداخت:', invoice.totalAmount]);
  rows.push(['دریافت/پرداخت‌شده:', invoice.paidAmount]);
  rows.push(['مانده:', settlement.remaining]);
  rows.push(['روش تسویه:', invoice.paymentMethod ? getPaymentMethodLabel(invoice.paymentMethod) : 'نسیه']);
  if (activeLayout.footerText) {
    rows.push([]);
    rows.push([activeLayout.footerText]);
  }

  const wb = makeRtlWorkbook(
    rows,
    `فاکتور ${invoice.invoiceNumber}`,
    finalCols.map((c) => (c.key === 'productName' ? 28 : 16))
  );
  XLSX.writeFile(wb, `invoice-${invoice.invoiceNumber}.xlsx`);
}

export function exportSingleVoucherToExcel(
  voucher: JournalVoucher,
  settings: StoreSettings,
  layout?: CustomPrintLayout
) {
  const activeLayout = layout ?? getActiveLayoutForModule(settings, 'journal_voucher');
  const rows: (string | number)[][] = [
    [settings.storeName, activeLayout.headerTitle || 'سند حسابداری'],
  ];
  if (activeLayout.headerSubtitle) rows.push([activeLayout.headerSubtitle]);
  rows.push(['شماره سند:', voucher.voucherNumber, 'تاریخ:', formatJalaliDate(voucher.date), 'ساعت:', formatTimeFa(voucher.createdAt, true)]);
  rows.push(['شرح سند:', voucher.description]);
  if (voucher.contactName) rows.push(['طرف‌حساب:', voucher.contactName]);
  rows.push([]);
  rows.push(['ردیف', 'کد حساب', 'عنوان حساب', 'شرح آرتیکل', 'بدهکار', 'بستانکار']);
  voucher.lines.forEach((line, idx) => {
    rows.push([idx + 1, line.accountCode, line.accountName, line.description, line.debit, line.credit]);
  });
  rows.push(['', '', '', 'جمع کل', voucher.totalDebit, voucher.totalCredit]);
  if (activeLayout.footerText) {
    rows.push([]);
    rows.push([activeLayout.footerText]);
  }
  const wb = makeRtlWorkbook(rows, `سند ${voucher.voucherNumber}`, [8, 16, 24, 30, 16, 16]);
  XLSX.writeFile(wb, `voucher-${voucher.voucherNumber}.xlsx`);
}

export function exportCustomLayoutsToExcel(layouts: CustomPrintLayout[], settings: StoreSettings) {
  const rows: (string | number)[][] = [
    [settings.storeName, 'فهرست قالب‌ها و لایوت‌های چاپی سفارشی'],
    ['تاریخ خروجی:', formatJalaliDate(todayISODate()), 'ساعت:', formatTimeFa(new Date(), true)],
    [],
    ['نام لایوت', 'بخش', 'اندازه کاغذ', 'رنگ شاخص', 'اندازه فونت', 'نمایش لوگو', 'موقعیت لوگو', 'اندازه لوگو', 'عنوان سربرگ', 'زیرعنوان', 'متن پاورقی', 'بخش‌های فعال'],
  ];
  for (const l of layouts) {
    rows.push([
      l.name,
      PRINT_LAYOUT_MODULE_META[l.module]?.label || l.module,
      l.paperSize,
      ACCENT_STYLE_MAP[l.accentColor]?.label || l.accentColor,
      l.fontScale,
      l.showLogo ? 'بله' : 'خیر',
      l.logoPosition === 'right' ? 'راست' : l.logoPosition === 'left' ? 'چپ' : 'وسط',
      l.logoSize === 'sm' ? 'کوچک' : l.logoSize === 'lg' ? 'بزرگ' : 'متوسط',
      l.headerTitle || '',
      l.headerSubtitle || '',
      l.footerText || '',
      l.enabledSections.map((s) => PRINT_SECTION_META[s] || s).join('، '),
    ]);
  }
  const wb = makeRtlWorkbook(
    rows,
    'قالب‌ها و لایوت‌ها',
    [24, 18, 14, 16, 12, 12, 12, 12, 22, 22, 26, 40]
  );
  XLSX.writeFile(wb, `mizan-print-layouts-${todayISODate()}.xlsx`);
}
