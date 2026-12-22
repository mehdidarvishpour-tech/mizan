import * as XLSX from 'xlsx';
import type { JournalVoucher, PaymentMethod, Transaction, TransactionType } from '../types/store';
import { formatJalaliDate, getPaymentMethodLabel, todayISODate } from './format';

const PERSIAN_TO_EN: Record<string, string> = {
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
};

function normalizeDigits(val: unknown): string {
  return String(val ?? '')
    .trim()
    .replace(/[۰-۹٠-٩]/g, (ch) => PERSIAN_TO_EN[ch] ?? ch);
}

function normalizeHeader(h: string): string {
  return String(h ?? '')
    .trim()
    .toLowerCase()
    .replace(/[‌\s_\-()\/]/g, '')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک');
}

function pickField(row: Record<string, unknown>, aliases: string[]): unknown {
  const keys = Object.keys(row);
  for (const alias of aliases) {
    const norm = normalizeHeader(alias);
    const match = keys.find((k) => normalizeHeader(k) === norm);
    if (match !== undefined) return row[match];
  }
  return undefined;
}

function parseAmount(val: unknown): number {
  const cleaned = normalizeDigits(val).replace(/[٬,\s_تومانریال]/g, '');
  if (!cleaned) return 0;
  const num = Number(cleaned);
  return Number.isFinite(num) ? Math.max(0, Math.round(num)) : 0;
}

function jalaliToGregorian(jy: number, jm: number, jd: number): string {
  let gy: number;
  if (jy > 979) {
    gy = 1600;
    jy -= 979;
  } else {
    gy = 621;
  }
  const days =
    365 * jy +
    Math.floor(jy / 33) * 8 +
    Math.floor(((jy % 33) + 3) / 4) +
    78 +
    jd +
    (jm < 7 ? (jm - 1) * 31 : (jm - 7) * 30 + 186);
  gy += 400 * Math.floor(days / 146097);
  let rem = days % 146097;
  if (rem > 36524) {
    gy += 100 * Math.floor(--rem / 36524);
    rem %= 36524;
    if (rem >= 365) rem++;
  }
  gy += 4 * Math.floor(rem / 1461);
  rem %= 1461;
  gy += Math.floor((rem - 1) / 365);
  if (rem > 365) rem = (rem - 1) % 365;
  let gd = rem + 1;
  const salA = [
    0,
    31,
    (gy % 4 === 0 && gy % 100 !== 0) || gy % 400 === 0 ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];
  let gm = 0;
  for (gm = 1; gm <= 12 && gd > salA[gm]; gm++) {
    gd -= salA[gm];
  }
  return `${String(gy).padStart(4, '0')}-${String(gm).padStart(2, '0')}-${String(gd).padStart(2, '0')}`;
}

function parseDateValue(raw: unknown): string {
  if (typeof raw === 'number' && raw > 25000 && raw < 65000) {
    // Excel serial date
    const utc = (raw - 25569) * 86400 * 1000;
    const d = new Date(utc);
    if (!Number.isNaN(d.getTime())) {
      return d.toISOString().slice(0, 10);
    }
  }
  const str = normalizeDigits(raw).replace(/\./g, '/').replace(/-/g, '/');
  const m = str.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const day = Number(m[3]);
    if (y >= 1300 && y <= 1500 && mo >= 1 && mo <= 12 && day >= 1 && day <= 31) {
      return jalaliToGregorian(y, mo, day);
    }
    if (y >= 1900 && y <= 2100 && mo >= 1 && mo <= 12 && day >= 1 && day <= 31) {
      return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  return todayISODate();
}

function parseTxType(raw: unknown, fallback: TransactionType): TransactionType {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک');
  if (s.includes('پرداخت') || s.includes('خروج') || s.includes('payment') || s.includes('out')) {
    return 'payment';
  }
  if (s.includes('دریافت') || s.includes('ورود') || s.includes('receipt') || s.includes('in')) {
    return 'receipt';
  }
  return fallback;
}

function parsePaymentMethod(raw: unknown): PaymentMethod {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک');
  if (s.includes('نقد') || s.includes('صندوق') || s.includes('cash')) return 'cash';
  if (s.includes('پوز') || s.includes('کارتخوان') || s.includes('کارت خوان') || s.includes('pos'))
    return 'pos';
  if (s.includes('کارت به کارت') || s.includes('کارت‌به‌کارت') || s.includes('card'))
    return 'card_to_card';
  if (s.includes('چک') || s.includes('check') || s.includes('cheque')) return 'check';
  if (s.includes('تهاتر') || s.includes('پایاپای') || s.includes('barter')) return 'barter';
  if (s.includes('شبا') || s.includes('واریز') || s.includes('حواله') || s.includes('bank'))
    return 'bank_transfer';
  return 'bank_transfer';
}

export interface ParsedTransactionRow {
  rowIndex: number;
  type: TransactionType;
  date: string;
  contactName: string;
  contactPhone?: string;
  amount: number;
  method: PaymentMethod;
  financialAccountName?: string;
  referenceNumber?: string;
  dueDate?: string;
  bankName?: string;
  sayadId?: string;
  linkedInvoiceNumber?: string;
  description: string;
  voucherNumber?: string;
  error?: string;
}

export async function parseTransactionsExcel(
  file: File,
  defaultType: TransactionType = 'receipt'
): Promise<ParsedTransactionRow[]> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) return [];
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[sheetName], {
    defval: '',
  });

  return rawRows
    .map((row, idx): ParsedTransactionRow | null => {
      const contactName = String(
        pickField(row, ['طرف حساب', 'نام طرف حساب', 'مشتری', 'فروشنده', 'نام', 'contact', 'name']) ??
          ''
      ).trim();
      const amount = parseAmount(
        pickField(row, ['مبلغ', 'مبلغ تومان', 'مبلغ (تومان)', 'amount', 'value'])
      );
      if (!contactName && amount === 0) return null;

      const type = parseTxType(
        pickField(row, ['نوع', 'نوع سند', 'عملیات', 'type', 'direction']),
        defaultType
      );
      const date = parseDateValue(
        pickField(row, ['تاریخ', 'تاریخ سند', 'تاریخ تراکنش', 'date'])
      );
      const method = parsePaymentMethod(
        pickField(row, ['روش', 'روش پرداخت', 'روش تسویه', 'نحوه تسویه', 'method'])
      );
      const contactPhone = String(
        pickField(row, ['تلفن', 'موبایل', 'شماره تماس', 'phone', 'mobile']) ?? ''
      ).trim();
      const financialAccountName = String(
        pickField(row, ['حساب مالی', 'حساب', 'بانک مقصد', 'صندوق', 'نام حساب', 'account']) ?? ''
      ).trim();
      const referenceNumber = String(
        pickField(row, [
          'شماره پیگیری',
          'پیگیری',
          'کد پیگیری',
          'شماره فیش',
          'شماره چک',
          'reference',
          'ref',
        ]) ?? ''
      ).trim();
      const dueRaw = pickField(row, ['سررسید', 'تاریخ سررسید', 'سررسید چک', 'duedate']);
      const dueDate = dueRaw ? parseDateValue(dueRaw) : undefined;
      const bankName = String(pickField(row, ['نام بانک', 'بانک', 'bank']) ?? '').trim();
      const sayadId = normalizeDigits(
        pickField(row, ['شناسه صیادی', 'صیادی', 'sayad']) ?? ''
      ).trim();
      const linkedInvoiceNumber = String(
        pickField(row, ['شماره فاکتور', 'فاکتور مرتبط', 'فاکتور', 'invoice']) ?? ''
      ).trim();
      const description = String(
        pickField(row, ['شرح', 'توضیحات', 'بابت', 'description', 'note']) ?? ''
      ).trim();
      const voucherNumber = String(
        pickField(row, ['شماره سند', 'کد سند', 'voucher']) ?? ''
      ).trim();

      const error = !contactName
        ? 'نام طرف‌حساب خالی است'
        : amount <= 0
          ? 'مبلغ باید بزرگتر از صفر باشد'
          : undefined;

      return {
        rowIndex: idx + 2,
        type,
        date,
        contactName,
        contactPhone: contactPhone || undefined,
        amount,
        method,
        financialAccountName: financialAccountName || undefined,
        referenceNumber: referenceNumber || undefined,
        dueDate,
        bankName: bankName || undefined,
        sayadId: sayadId || undefined,
        linkedInvoiceNumber: linkedInvoiceNumber || undefined,
        description,
        voucherNumber: voucherNumber || undefined,
        error,
      };
    })
    .filter((r): r is ParsedTransactionRow => r !== null);
}

export function downloadTransactionsTemplate() {
  const sample = [
    {
      'نوع سند': 'دریافت',
      'تاریخ': '1405/10/01',
      'طرف حساب': 'فروشگاه زنجیره‌ای افق نو',
      'تلفن': '09121234567',
      'مبلغ': 5000000,
      'روش پرداخت': 'کارت به کارت',
      'حساب مالی': 'بانک ملت',
      'شماره پیگیری': '99887766',
      'شماره فاکتور': '',
      'نام بانک': 'بانک ملت',
      'شناسه صیادی': '',
      'سررسید چک': '',
      'شرح': 'تسویه علی‌الحساب از طریق اکسل',
    },
    {
      'نوع سند': 'پرداخت',
      'تاریخ': '1405/10/01',
      'طرف حساب': 'پخش مواد غذایی آریا',
      'تلفن': '02155667788',
      'مبلغ': 8500000,
      'روش پرداخت': 'چک',
      'حساب مالی': '',
      'شماره پیگیری': '774411',
      'شماره فاکتور': '',
      'نام بانک': 'بانک ملی',
      'شناسه صیادی': '1234567890123456',
      'سررسید چک': '1405/11/15',
      'شرح': 'پرداخت با چک بابت خرید عمده',
    },
  ];
  const ws = XLSX.utils.json_to_sheet(sample);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'دریافت و پرداخت');
  XLSX.writeFile(wb, 'mizan-treasury-template.xlsx');
}

export function exportTransactionsToExcel(transactions: Transaction[]) {
  const rows = transactions.map((tx) => ({
    'شماره سند': tx.voucherNumber,
    'نوع': tx.type === 'receipt' ? 'دریافت' : 'پرداخت',
    'تاریخ شمسی': formatJalaliDate(tx.date),
    'طرف حساب': tx.contactName,
    'روش پرداخت': getPaymentMethodLabel(tx.method),
    'حساب مالی': tx.financialAccountName ?? '',
    'مبلغ (تومان)': tx.amount,
    'شماره پیگیری': tx.referenceNumber ?? '',
    'فاکتور مرتبط': tx.linkedInvoiceNumber ?? '',
    'سند حسابداری': tx.journalVoucherNumber ?? '',
    'بانک': tx.bankName ?? '',
    'شناسه صیادی': tx.sayadId ?? '',
    'سررسید چک': tx.dueDate ? formatJalaliDate(tx.dueDate) : '',
    'شرح': tx.description,
  }));
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'دریافت و پرداخت');
  XLSX.writeFile(wb, `mizan-treasury-${todayISODate()}.xlsx`);
}

export function exportJournalVouchersToExcel(vouchers: JournalVoucher[]) {
  const summaryRows = vouchers.map((v) => ({
    'شماره سند': v.voucherNumber,
    'تاریخ شمسی': formatJalaliDate(v.date),
    'مبدأ': v.source,
    'طرف حساب': v.contactName ?? '',
    'فاکتور مرتبط': v.linkedInvoiceNumber ?? '',
    'تراکنش مرتبط': v.linkedTransactionNumber ?? '',
    'چک مرتبط': v.linkedCheckSerial ?? '',
    'شرح سند': v.description,
    'جمع بدهکار': v.totalDebit,
    'جمع بستانکار': v.totalCredit,
    'تراز': v.isBalanced ? 'تراز' : 'نامتراز',
  }));

  const detailRows: Record<string, string | number>[] = [];
  for (const v of vouchers) {
    for (const line of v.lines) {
      detailRows.push({
        'شماره سند': v.voucherNumber,
        'تاریخ شمسی': formatJalaliDate(v.date),
        'کد حساب': line.accountCode,
        'عنوان حساب': line.accountName,
        'شرح سطر': line.description,
        'بدهکار (تومان)': line.debit,
        'بستانکار (تومان)': line.credit,
      });
    }
  }

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'خلاصه اسناد');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detailRows), 'ریز آرتیکل‌ها');
  XLSX.writeFile(wb, `mizan-journal-vouchers-${todayISODate()}.xlsx`);
}
