import * as XLSX from 'xlsx';
import type { BotExcelRowEntry, BotPaymentMethod } from '../shared/botTypes.ts';

const MAX_EXCEL_ROWS = 500;

function normalizeDigits(input: unknown): string {
  const s = String(input ?? '');
  return s
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[٬,،]/g, '')
    .trim();
}

function sanitizeCellText(input: unknown, maxLen = 200): string {
  const s = String(input ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, maxLen);
  // Neutralize spreadsheet formula prefixes if ever re-exported
  if (/^[=+\-@\t\r]/.test(s)) {
    return `'${s}`;
  }
  return s;
}

function parseRowType(raw: unknown): BotExcelRowEntry['type'] | null {
  const s = String(raw ?? '').trim().toLowerCase();
  if (['sale_invoice', 'sale', 'فروش', 'فاکتور فروش'].includes(s)) return 'sale_invoice';
  if (['purchase_invoice', 'purchase', 'خرید', 'فاکتور خرید'].includes(s)) return 'purchase_invoice';
  if (['receipt', 'دریافت', 'رسید دریافت'].includes(s)) return 'receipt';
  if (['payment', 'پرداخت', 'سند پرداخت'].includes(s)) return 'payment';
  return null;
}

function parsePaymentMethod(raw: unknown): BotPaymentMethod {
  const s = String(raw ?? '').trim().toLowerCase();
  if (['pos', 'کارتخوان', 'کارت‌خوان', 'پوز'].includes(s)) return 'pos';
  if (['card_to_card', 'کارت به کارت', 'کارت‌به‌کارت'].includes(s)) return 'card_to_card';
  if (['check', 'چک'].includes(s)) return 'check';
  if (['credit', 'نسیه'].includes(s)) return 'credit';
  return 'cash';
}

export function buildBotExcelTemplateBuffer(): Buffer {
  const headers = [
    'نوع_سند',
    'طرف_حساب',
    'کالا_یا_کد',
    'تعداد',
    'قیمت_واحد',
    'مبلغ',
    'روش_پرداخت',
    'تاریخ',
    'توضیحات',
  ];
  const sampleRows = [
    ['فاکتور فروش', 'مشتری نمونه', 'SKU-101', 2, 40000, '', 'نقدی', '1405/10/05', 'نمونه سطر فروش'],
    ['فاکتور خرید', 'تأمین‌کننده نمونه', 'SKU-102', 5, 28000, '', 'نسیه', '1405/10/05', 'نمونه سطر خرید'],
    ['دریافت', 'مشتری نمونه', '', '', '', 250000, 'کارت‌به‌کارت', '1405/10/05', 'تسویه بخشی از حساب'],
    ['پرداخت', 'تأمین‌کننده نمونه', '', '', '', 180000, 'چک', '1405/10/05', 'پرداخت بابت خرید'],
  ];

  const guideRows = [
    ['ستون', 'توضیح', 'مقادیر مجاز / مثال'],
    ['نوع_سند', 'الزامی', 'فاکتور فروش | فاکتور خرید | دریافت | پرداخت'],
    ['طرف_حساب', 'الزامی', 'نام مشتری یا تأمین‌کننده'],
    ['کالا_یا_کد', 'برای فاکتور الزامی', 'نام، بارکد یا کد کالا (SKU)'],
    ['تعداد', 'برای فاکتور الزامی', 'عدد مثبت (مثلاً 2 یا 1.5)'],
    ['قیمت_واحد', 'برای فاکتور الزامی', 'عدد مثبت به تومان'],
    ['مبلغ', 'برای دریافت/پرداخت الزامی', 'عدد مثبت به تومان'],
    ['روش_پرداخت', 'اختیاری (پیش‌فرض نقدی)', 'نقدی | کارت‌خوان | کارت‌به‌کارت | چک | نسیه'],
    ['تاریخ', 'اختیاری', 'مثال: 1405/10/05'],
    ['توضیحات', 'اختیاری', 'متن کوتاه'],
  ];

  const wb = XLSX.utils.book_new();
  const wsData = XLSX.utils.aoa_to_sheet([headers, ...sampleRows]);
  wsData['!cols'] = [
    { wch: 16 },
    { wch: 22 },
    { wch: 18 },
    { wch: 10 },
    { wch: 14 },
    { wch: 14 },
    { wch: 16 },
    { wch: 14 },
    { wch: 28 },
  ];
  XLSX.utils.book_append_sheet(wb, wsData, 'داده_های_ورودی');

  const wsGuide = XLSX.utils.aoa_to_sheet(guideRows);
  wsGuide['!cols'] = [{ wch: 18 }, { wch: 26 }, { wch: 44 }];
  XLSX.utils.book_append_sheet(wb, wsGuide, 'راهنما');

  return Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
}

function getRequiredPermForRowType(type: BotExcelRowEntry['type']): string {
  switch (type) {
    case 'sale_invoice':
      return 'sales_create';
    case 'purchase_invoice':
      return 'purchases_create';
    case 'receipt':
      return 'treasury_receipt';
    case 'payment':
      return 'treasury_payment';
  }
}

export function parseBotExcelBuffer(
  buffer: Buffer,
  userAccess: { isAdmin: boolean; permissions: Record<string, boolean> }
): {
  ok: true;
  validRows: BotExcelRowEntry[];
  invalidRows: Array<{ rowNumber: number; reason: string }>;
} | { ok: false; error: string } {
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(buffer, { type: 'buffer' });
  } catch {
    return { ok: false, error: 'فایل اکسل قابل خواندن نیست. لطفاً فایل با فرمت .xlsx مطابق قالب نمونه ارسال کنید.' };
  }
  const sheetName = wb.SheetNames[0];
  if (!sheetName) {
    return { ok: false, error: 'فایل اکسل فاقد شیت داده است.' };
  }
  const ws = wb.Sheets[sheetName];
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });
  if (rawRows.length === 0) {
    return { ok: false, error: 'هیچ سطری در فایل اکسل یافت نشد.' };
  }
  if (rawRows.length > MAX_EXCEL_ROWS) {
    return { ok: false, error: `حداکثر ${MAX_EXCEL_ROWS} سطر در هر فایل اکسل مجاز است.` };
  }

  const validRows: BotExcelRowEntry[] = [];
  const invalidRows: Array<{ rowNumber: number; reason: string }> = [];

  for (let i = 0; i < rawRows.length; i++) {
    const r = rawRows[i];
    const rowNumber = i + 2; // 1-based + header row
    const rawType = r['نوع_سند'] ?? r['نوع'] ?? r['type'] ?? '';
    const type = parseRowType(rawType);
    if (!type) {
      invalidRows.push({
        rowNumber,
        reason: `نوع سند «${sanitizeCellText(rawType, 40)}» نامعتبر است.`,
      });
      continue;
    }

    const reqPerm = getRequiredPermForRowType(type);
    if (!userAccess.isAdmin && !userAccess.permissions?.[reqPerm]) {
      invalidRows.push({
        rowNumber,
        reason: `عدم دسترسی برای ثبت این نوع سند (${reqPerm}).`,
      });
      continue;
    }

    const contactName = sanitizeCellText(r['طرف_حساب'] ?? r['شخص'] ?? r['contact'] ?? '', 120);
    if (!contactName) {
      invalidRows.push({ rowNumber, reason: 'نام طرف‌حساب خالی است.' });
      continue;
    }

    const paymentMethod = parsePaymentMethod(r['روش_پرداخت'] ?? r['method'] ?? 'cash');
    const date = sanitizeCellText(r['تاریخ'] ?? r['date'] ?? '', 20) || undefined;
    const notes = sanitizeCellText(r['توضیحات'] ?? r['notes'] ?? '', 240) || undefined;

    if (type === 'sale_invoice' || type === 'purchase_invoice') {
      const productNameOrSku = sanitizeCellText(
        r['کالا_یا_کد'] ?? r['کالا'] ?? r['sku'] ?? r['product'] ?? '',
        120
      );
      const quantity = Number(normalizeDigits(r['تعداد'] ?? r['quantity'] ?? 0));
      const unitPrice = Number(normalizeDigits(r['قیمت_واحد'] ?? r['قیمت'] ?? r['unitPrice'] ?? 0));
      if (!productNameOrSku) {
        invalidRows.push({ rowNumber, reason: 'نام یا کد کالا برای فاکتور الزامی است.' });
        continue;
      }
      if (!Number.isFinite(quantity) || quantity <= 0) {
        invalidRows.push({ rowNumber, reason: 'تعداد کالا باید عدد مثبت باشد.' });
        continue;
      }
      if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
        invalidRows.push({ rowNumber, reason: 'قیمت واحد باید عدد مثبت باشد.' });
        continue;
      }
      validRows.push({
        rowNumber,
        type,
        contactName,
        productNameOrSku,
        quantity: Number(quantity.toFixed(3)),
        unitPrice: Math.round(unitPrice),
        amount: Math.round(quantity * unitPrice),
        paymentMethod,
        date,
        notes,
      });
    } else {
      const amount = Number(normalizeDigits(r['مبلغ'] ?? r['amount'] ?? 0));
      if (!Number.isFinite(amount) || amount <= 0) {
        invalidRows.push({ rowNumber, reason: 'مبلغ باید عدد مثبت باشد.' });
        continue;
      }
      validRows.push({
        rowNumber,
        type,
        contactName,
        amount: Math.round(amount),
        paymentMethod,
        date,
        notes,
      });
    }
  }

  return { ok: true, validRows, invalidRows };
}
