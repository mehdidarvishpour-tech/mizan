import * as XLSX from 'xlsx';
import type {
  AccountCategory,
  AccountLevel,
  AccountNode,
  CheckRecord,
  CheckStatus,
  CheckType,
  Contact,
  ContactRole,
  Product,
  ProductUnit,
  Warehouse,
  WarehouseType,
} from '../types/store';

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

function parseNumber(val: unknown, fallback = 0): number {
  const cleaned = normalizeDigits(val).replace(/[٬,\s_تومانریال]/g, '');
  if (!cleaned) return fallback;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : fallback;
}

function normalizeHeader(h: string): string {
  return String(h ?? '')
    .trim()
    .toLowerCase()
    .replace(/[‌\s_\-()]/g, '')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک');
}

function pickField(row: Record<string, unknown>, aliases: string[]): unknown {
  const keys = Object.keys(row);
  for (const alias of aliases) {
    const normAlias = normalizeHeader(alias);
    const matchedKey = keys.find((k) => normalizeHeader(k) === normAlias);
    if (matchedKey !== undefined) return row[matchedKey];
  }
  return undefined;
}

function parseRole(raw: unknown): ContactRole {
  const str = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک');
  if (
    str.includes('هر دو') ||
    str.includes('هردو') ||
    str.includes('both') ||
    (str.includes('خریدار') && str.includes('فروشنده'))
  ) {
    return 'both';
  }
  if (str.includes('فروشنده') || str.includes('تامین') || str.includes('seller') || str.includes('supplier')) {
    return 'seller';
  }
  return 'buyer';
}

const VALID_UNITS: ProductUnit[] = ['عدد', 'دستگاه', 'بسته', 'کارتن', 'کیلوگرم', 'متر'];

function parseUnit(raw: unknown): ProductUnit {
  const str = String(raw ?? '')
    .trim()
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک');
  const found = VALID_UNITS.find((u) => str.includes(u));
  if (found) return found;
  if (str.toLowerCase().includes('kg') || str.includes('کیلو')) return 'کیلوگرم';
  if (str.toLowerCase().includes('box')) return 'کارتن';
  return 'عدد';
}

async function readSheetRows(file: File): Promise<Record<string, unknown>[]> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) return [];
  const sheet = workbook.Sheets[firstSheetName];
  return XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
}

export interface ParsedContactRow {
  rowNumber: number;
  data: Omit<Contact, 'id' | 'code' | 'createdAt'>;
  error?: string;
}

export interface ParsedProductRow {
  rowNumber: number;
  data: Omit<Product, 'id' | 'createdAt'>;
  error?: string;
}

export interface ParsedAccountRow {
  rowNumber: number;
  data: Omit<AccountNode, 'id'> & { parentCode?: string };
  error?: string;
}

export interface ParsedWarehouseRow {
  rowNumber: number;
  data: Omit<Warehouse, 'id' | 'createdAt'>;
  error?: string;
}

export interface ParsedCheckRow {
  rowNumber: number;
  data: Omit<CheckRecord, 'id' | 'createdAt'>;
  error?: string;
}

function parseAccountLevel(raw: unknown): AccountLevel {
  const s = String(raw ?? '').trim().replace(/ي/g, 'ی').replace(/ك/g, 'ک');
  if (s.includes('گروه') || s === 'group') return 'group';
  if (s.includes('کل') || s === 'general') return 'general';
  if (s.includes('معین') || s === 'subsidiary') return 'subsidiary';
  if (s.includes('۳') || s.includes('3') || s.includes('سوم')) return 'detail3';
  if (s.includes('۲') || s.includes('2') || s.includes('دوم')) return 'detail2';
  return 'detail1';
}

function parseAccountCategory(raw: unknown, code: string): AccountCategory {
  const s = String(raw ?? '').trim().toLowerCase().replace(/ي/g, 'ی').replace(/ك/g, 'ک');
  if (s.includes('دارایی') || s === 'asset') return 'asset';
  if (s.includes('بدهی') || s === 'liability') return 'liability';
  if (s.includes('سرمایه') || s === 'equity') return 'equity';
  if (s.includes('درآمد') || s.includes('فروش') || s === 'revenue') return 'revenue';
  if (s.includes('هزینه') || s.includes('بهای') || s === 'expense') return 'expense';
  const first = normalizeDigits(code)[0];
  if (first === '2') return 'liability';
  if (first === '3') return 'equity';
  if (first === '4') return 'revenue';
  if (first === '5') return 'expense';
  return 'asset';
}

function parseAccountNature(raw: unknown, category: AccountCategory): 'debit' | 'credit' | 'both' {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s.includes('بدهکار') || s === 'debit') return 'debit';
  if (s.includes('بستانکار') || s === 'credit') return 'credit';
  if (s.includes('دوگانه') || s.includes('هر دو') || s === 'both') return 'both';
  return category === 'asset' || category === 'expense' ? 'debit' : 'credit';
}

function parseWarehouseType(raw: unknown): WarehouseType {
  const s = String(raw ?? '').trim().toLowerCase().replace(/ي/g, 'ی').replace(/ك/g, 'ک');
  if (s.includes('اصلی') || s === 'main') return 'main';
  if (s.includes('فروشگاه') || s.includes('ویترین') || s === 'shop') return 'shop';
  if (s.includes('بین راه') || s.includes('راهی') || s === 'in_transit') return 'in_transit';
  if (s.includes('تأمین') || s.includes('تامین') || s.includes('برگشت به') || s === 'supplier_return') return 'supplier_return';
  if (s.includes('دزد') || s.includes('سرقت') || s.includes('مفقود') || s.includes('کسری') || s === 'theft_loss') return 'theft_loss';
  if (s.includes('قرنطینه') || s.includes('معیوب') || s === 'quarantine') return 'quarantine';
  if (s.includes('مرجوعی مشتری') || s === 'customer_return') return 'customer_return';
  if (s.includes('نمونه') || s.includes('امانی') || s === 'sample') return 'sample';
  if (s.includes('ضایعات') || s.includes('مرجوعی') || s === 'waste') return 'waste';
  if (s.includes('مجازی') || s === 'virtual') return 'virtual';
  return 'branch';
}

function parseBoolean(raw: unknown, fallback = true): boolean {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s) return fallback;
  if (['خیر', 'نه', 'غیرفعال', 'false', '0', 'no', 'n'].includes(s)) return false;
  if (['بله', 'آری', 'فعال', 'true', '1', 'yes', 'y'].includes(s)) return true;
  return fallback;
}

function parseCheckType(raw: unknown): CheckType {
  const s = String(raw ?? '').trim().toLowerCase().replace(/ي/g, 'ی').replace(/ك/g, 'ک');
  if (s.includes('پرداخت') || s === 'paid') return 'paid';
  return 'received';
}

function parseCheckStatus(raw: unknown): CheckStatus {
  const s = String(raw ?? '').trim().toLowerCase().replace(/ي/g, 'ی').replace(/ك/g, 'ک');
  if (s.includes('بین راه') || s.includes('جریان') || s === 'in_transit') return 'in_transit';
  if (s.includes('وصول') || s.includes('پاس') || s === 'cleared') return 'cleared';
  if (s.includes('برگشت') || s === 'bounced') return 'bounced';
  if (s.includes('خرج') || s.includes('واگذار') || s === 'endorsed') return 'endorsed';
  if (s.includes('باطل') || s.includes('ابطال') || s === 'cancelled') return 'cancelled';
  return 'in_hand';
}

function normalizeDateStr(raw: unknown): string {
  const s = normalizeDigits(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (/^\d{4}\/\d{2}\/\d{2}$/.test(s)) return s.replace(/\//g, '-');
  return new Date().toISOString().slice(0, 10);
}

export async function parseContactsExcel(file: File): Promise<ParsedContactRow[]> {
  const rawRows = await readSheetRows(file);
  return rawRows.map((row, idx) => {
    const name = String(
      pickField(row, ['نام', 'نام و نام خانوادگی', 'نام طرف حساب', 'عنوان', 'name', 'fullname']) ?? ''
    ).trim();

    const phone = normalizeDigits(
      pickField(row, ['تلفن', 'شماره تماس', 'موبایل', 'همراه', 'phone', 'mobile', 'tel']) ?? ''
    ).trim();

    const roleRaw = pickField(row, ['نقش', 'نوع', 'نوع طرف حساب', 'role', 'type']);
    const nationalId = normalizeDigits(
      pickField(row, ['کد ملی', 'شناسه ملی', 'شناسه اقتصادی', 'کد اقتصادی', 'nationalid']) ?? ''
    ).trim();
    const address = String(pickField(row, ['نشانی', 'آدرس', 'address']) ?? '').trim();
    const notes = String(pickField(row, ['توضیحات', 'یادداشت', 'notes', 'note']) ?? '').trim();

    const openingRaw = pickField(row, [
      'مانده اول دوره',
      'مانده',
      'بدهکاری',
      'openingbalance',
      'balance',
    ]);
    const openingBalance = Math.round(parseNumber(openingRaw, 0));

    return {
      rowNumber: idx + 2,
      data: {
        name,
        role: parseRole(roleRaw),
        phone: phone || '—',
        nationalId: nationalId || undefined,
        address: address || undefined,
        openingBalance,
        notes: notes || undefined,
      },
      error: !name ? 'نام طرف‌حساب خالی است' : undefined,
    };
  });
}

export async function parseProductsExcel(file: File): Promise<ParsedProductRow[]> {
  const rawRows = await readSheetRows(file);
  return rawRows.map((row, idx) => {
    const sku = normalizeDigits(
      pickField(row, ['کد کالا', 'کد', 'sku', 'code']) ?? ''
    ).trim();

    const barcode = normalizeDigits(
      pickField(row, ['بارکد', 'بارکد اصلی', 'barcode']) ?? ''
    ).trim();

    const name = String(
      pickField(row, ['نام کالا', 'شرح کالا', 'نام', 'عنوان', 'name', 'title', 'product']) ?? ''
    ).trim();

    const category =
      String(
        pickField(row, ['دسته بندی', 'گروه', 'گروه کالا', 'category', 'group']) ?? ''
      ).trim() || 'عمومی';

    const subCategory = String(
      pickField(row, ['زیرگروه', 'زیرگروه کالا', 'زیر دسته', 'subcategory']) ?? ''
    ).trim();

    const unit = parseUnit(pickField(row, ['واحد', 'واحد جز', 'واحد شمارش', 'unit']));
    const majorUnitRaw = pickField(row, ['واحد کل', 'majorunit']);
    const majorUnit = majorUnitRaw ? parseUnit(majorUnitRaw) : undefined;
    const unitConversionRatio = majorUnit
      ? Math.max(1, Math.floor(parseNumber(pickField(row, ['نسبت تبدیل', 'تعداد در کارتن', 'ratio']), 1)))
      : undefined;

    const warehouseNumber = String(
      pickField(row, ['انبار', 'شماره انبار', 'نام انبار', 'warehouse']) ?? ''
    ).trim();
    const aisleNumber = String(pickField(row, ['لاین', 'شماره لاین', 'aisle']) ?? '').trim();
    const shelfNumber = String(pickField(row, ['قفسه', 'شماره قفسه', 'shelf']) ?? '').trim();

    const purchasePrice = Math.max(
      0,
      Math.round(
        parseNumber(
          pickField(row, ['قیمت خرید', 'فی خرید', 'بهای خرید', 'purchaseprice', 'buyprice']),
          0
        )
      )
    );
    const salePrice = Math.max(
      0,
      Math.round(
        parseNumber(
          pickField(row, ['قیمت فروش', 'فی فروش', 'قیمت', 'saleprice', 'price']),
          0
        )
      )
    );
    const stock = Math.max(
      0,
      Math.floor(
        parseNumber(
          pickField(row, ['موجودی', 'موجودی اولیه', 'تعداد', 'stock', 'qty', 'quantity']),
          0
        )
      )
    );
    const minStock = Math.max(
      0,
      Math.floor(
        parseNumber(
          pickField(row, ['حداقل موجودی', 'نقطه سفارش', 'minstock']),
          5
        )
      )
    );
    const isActive = parseBoolean(pickField(row, ['فعال', 'وضعیت', 'isactive']), true);
    const isWeighted = parseBoolean(pickField(row, ['وزنی', 'کالای وزنی', 'isweighted']), false);
    const isTaxable = parseBoolean(pickField(row, ['مشمول مالیات', 'مالیات', 'istaxable']), true);
    const taxRate = isTaxable
      ? Math.max(0, parseNumber(pickField(row, ['نرخ مالیات', 'درصد مالیات', 'taxrate']), 10))
      : 0;
    const notes = String(pickField(row, ['توضیحات', 'یادداشت', 'notes']) ?? '').trim();

    let error: string | undefined;
    if (!name) error = 'نام کالا خالی است';
    else if (salePrice <= 0) error = 'قیمت فروش باید بیشتر از صفر باشد';

    return {
      rowNumber: idx + 2,
      data: {
        sku,
        barcode: barcode || undefined,
        name,
        category,
        subCategory: subCategory || undefined,
        unit,
        majorUnit,
        unitConversionRatio,
        isActive,
        isWeighted,
        isTaxable,
        taxRate,
        warehouseNumber: warehouseNumber || undefined,
        aisleNumber: aisleNumber || undefined,
        shelfNumber: shelfNumber || undefined,
        purchasePrice,
        salePrice,
        stock,
        minStock,
        notes: notes || undefined,
      },
      error,
    };
  });
}

export async function parseAccountsExcel(file: File): Promise<ParsedAccountRow[]> {
  const rawRows = await readSheetRows(file);
  return rawRows.map((row, idx) => {
    const code = normalizeDigits(
      pickField(row, ['کد حساب', 'کد', 'code']) ?? ''
    ).trim();
    const name = String(
      pickField(row, ['نام حساب', 'عنوان حساب', 'عنوان', 'نام', 'name', 'title']) ?? ''
    ).trim();
    const level = parseAccountLevel(pickField(row, ['سطح', 'سطح حساب', 'level']));
    const category = parseAccountCategory(
      pickField(row, ['گروه اصلی', 'نوع حساب', 'دسته', 'category']),
      code
    );
    const nature = parseAccountNature(pickField(row, ['ماهیت', 'nature']), category);
    const parentCode = normalizeDigits(
      pickField(row, ['کد والد', 'کد حساب بالاسری', 'والد', 'parentcode']) ?? ''
    ).trim();
    const description = String(pickField(row, ['توضیحات', 'شرح', 'description', 'notes']) ?? '').trim();

    let error: string | undefined;
    if (!code) error = 'کد حساب خالی است';
    else if (!name) error = 'عنوان حساب خالی است';

    return {
      rowNumber: idx + 2,
      data: {
        code,
        name,
        level,
        category,
        parentId: null,
        parentCode: parentCode || undefined,
        nature,
        description: description || undefined,
      },
      error,
    };
  });
}

export async function parseWarehousesExcel(file: File): Promise<ParsedWarehouseRow[]> {
  const rawRows = await readSheetRows(file);
  return rawRows.map((row, idx) => {
    const code = normalizeDigits(pickField(row, ['کد انبار', 'کد', 'code']) ?? '').trim();
    const name = String(pickField(row, ['نام انبار', 'نام', 'عنوان', 'name']) ?? '').trim();
    const type = parseWarehouseType(pickField(row, ['نوع انبار', 'نوع', 'type']));
    const manager = String(pickField(row, ['مسئول', 'انباردار', 'نام مسئول', 'manager']) ?? '').trim();
    const phone = normalizeDigits(pickField(row, ['تلفن', 'شماره تماس', 'phone']) ?? '').trim();
    const address = String(pickField(row, ['نشانی', 'آدرس', 'address']) ?? '').trim();
    const isActive = parseBoolean(pickField(row, ['وضعیت', 'فعال', 'isactive']), true);
    const isDefault = parseBoolean(pickField(row, ['پیش فرض', 'انبار پیش فرض', 'isdefault']), false);
    const notes = String(pickField(row, ['توضیحات', 'notes']) ?? '').trim();

    let error: string | undefined;
    if (!code) error = 'کد انبار خالی است';
    else if (!name) error = 'نام انبار خالی است';

    return {
      rowNumber: idx + 2,
      data: {
        code,
        name,
        type,
        manager: manager || undefined,
        phone: phone || undefined,
        address: address || undefined,
        isActive,
        isDefault,
        notes: notes || undefined,
      },
      error,
    };
  });
}

export async function parseChecksExcel(file: File): Promise<ParsedCheckRow[]> {
  const rawRows = await readSheetRows(file);
  return rawRows.map((row, idx) => {
    const serialNumber = normalizeDigits(
      pickField(row, ['شماره چک', 'سریال', 'شماره سریال', 'serial', 'serialnumber']) ?? ''
    ).trim();
    const sayadId = normalizeDigits(
      pickField(row, ['شناسه صیادی', 'صیادی', 'sayadid', 'sayad']) ?? ''
    ).trim();
    const type = parseCheckType(pickField(row, ['نوع چک', 'نوع', 'type']));
    const status = parseCheckStatus(pickField(row, ['وضعیت', 'وضعیت چک', 'status']));
    const bankName = String(pickField(row, ['نام بانک', 'بانک', 'bank', 'bankname']) ?? '').trim();
    const branchName = String(pickField(row, ['شعبه', 'نام شعبه', 'branch']) ?? '').trim();
    const accountNumber = normalizeDigits(
      pickField(row, ['شماره حساب', 'حساب', 'accountnumber']) ?? ''
    ).trim();
    const amount = Math.max(
      0,
      Math.round(parseNumber(pickField(row, ['مبلغ', 'مبلغ چک', 'amount']), 0))
    );
    const issueDate = normalizeDateStr(pickField(row, ['تاریخ صدور', 'issuedate']));
    const dueDate = normalizeDateStr(pickField(row, ['تاریخ سررسید', 'سررسید', 'duedate']));
    const contactName = String(
      pickField(row, ['طرف حساب', 'نام طرف حساب', 'صادرکننده', 'ذینفع', 'contact', 'contactname']) ?? ''
    ).trim();
    const endorsedTo = String(pickField(row, ['خرج شده به', 'endorsedto']) ?? '').trim();
    const isOpening = parseBoolean(pickField(row, ['اول دوره', 'isopening']), false);
    const description = String(pickField(row, ['توضیحات', 'شرح', 'description', 'notes']) ?? '').trim();

    let error: string | undefined;
    if (!serialNumber) error = 'شماره سریال چک خالی است';
    else if (!bankName) error = 'نام بانک خالی است';
    else if (!contactName) error = 'نام طرف‌حساب خالی است';
    else if (amount <= 0) error = 'مبلغ چک باید بیشتر از صفر باشد';

    return {
      rowNumber: idx + 2,
      data: {
        serialNumber,
        sayadId: sayadId || undefined,
        type,
        status,
        bankName,
        branchName: branchName || undefined,
        accountNumber: accountNumber || undefined,
        amount,
        issueDate,
        dueDate,
        contactName,
        endorsedTo: endorsedTo || undefined,
        isOpening,
        description: description || undefined,
      },
      error,
    };
  });
}

export function downloadContactsTemplate() {
  const sample = [
    {
      'نام': 'رضا حسینی',
      'نقش': 'خریدار',
      'شماره تماس': '09123456789',
      'کد ملی': '0071234567',
      'مانده اول دوره': 2500000,
      'نشانی': 'تهران، خیابان ولیعصر، پلاک ۴۵',
      'توضیحات': 'مشتری ثابت',
    },
    {
      'نام': 'پخش تجهیزات برقی تابان',
      'نقش': 'فروشنده',
      'شماره تماس': '02133445566',
      'کد ملی': '14002345678',
      'مانده اول دوره': -8000000,
      'نشانی': 'تهران، خیابان لاله‌زار',
      'توضیحات': 'تأمین‌کننده عمده (مبلغ منفی یعنی ما بدهکاریم)',
    },
  ];
  const ws = XLSX.utils.json_to_sheet(sample);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'اشخاص');
  XLSX.writeFile(wb, 'sample-contacts-template.xlsx');
}

export function downloadProductsTemplate() {
  const sample = [
    {
      'کد کالا': 'K-2010',
      'بارکد': '6260998877661',
      'نام کالا': 'ساندویچ‌ساز چهارخانه گوسونیک',
      'دسته بندی': 'لوازم برقی آشپزخانه',
      'زیرگروه': 'آماده‌سازی غذا',
      'واحد': 'دستگاه',
      'واحد کل': 'کارتن',
      'نسبت تبدیل': 6,
      'انبار': 'انبار ۱',
      'لاین': 'لاین A',
      'قفسه': 'قفسه ۳',
      'قیمت خرید': 2100000,
      'قیمت فروش': 2750000,
      'موجودی': 10,
      'حداقل موجودی': 3,
      'مشمول مالیات': 'بله',
      'نرخ مالیات': 10,
      'توضیحات': 'دارای ۱۸ ماه گارانتی',
    },
  ];
  const ws = XLSX.utils.json_to_sheet(sample);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'کالاها');
  XLSX.writeFile(wb, 'sample-products-template.xlsx');
}

export function downloadAccountsTemplate() {
  const sample = [
    {
      'کد حساب': '111103',
      'نام حساب': 'تنخواه‌گردان شعبه ۱',
      'سطح': 'تفصیل سطح ۱',
      'کد والد': '111',
      'ماهیت': 'بدهکار',
      'توضیحات': 'تنخواه هزینه‌های جاری فروشگاه',
    },
    {
      'کد حساب': '111103-01',
      'نام حساب': 'تنخواه آقای رضایی',
      'سطح': 'تفصیل سطح ۲',
      'کد والد': '111103',
      'ماهیت': 'بدهکار',
      'توضیحات': '',
    },
  ];
  const ws = XLSX.utils.json_to_sheet(sample);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'کدینگ حسابداری');
  XLSX.writeFile(wb, 'sample-accounts-template.xlsx');
}

export function downloadWarehousesTemplate() {
  const sample = [
    {
      'کد انبار': 'انبار ۴',
      'نام انبار': 'انبار غرب تهران',
      'نوع انبار': 'شعبه',
      'مسئول': 'کیوان شریفی',
      'تلفن': '02144556677',
      'نشانی': 'تهران، بلوار آیت‌الله کاشانی',
      'فعال': 'بله',
      'توضیحات': 'انبار پشتیبان',
    },
  ];
  const ws = XLSX.utils.json_to_sheet(sample);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'انبارها');
  XLSX.writeFile(wb, 'sample-warehouses-template.xlsx');
}

export function downloadChecksTemplate() {
  const sample = [
    {
      'شماره چک': '552109',
      'شناسه صیادی': '6219861045129988',
      'نوع چک': 'دریافتی',
      'وضعیت': 'بین راهی',
      'نام بانک': 'بانک ملت',
      'شعبه': 'شعبه ونک',
      'شماره حساب': '4501122334',
      'مبلغ': 15000000,
      'تاریخ صدور': '2026-12-20',
      'تاریخ سررسید': '2027-01-10',
      'طرف حساب': 'فروشگاه زنجیره‌ای افق نو',
      'اول دوره': 'خیر',
      'توضیحات': 'چک دریافتی بابت فروش عمده',
    },
  ];
  const ws = XLSX.utils.json_to_sheet(sample);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'چک‌ها');
  XLSX.writeFile(wb, 'sample-checks-template.xlsx');
}

export async function parseOpeningCashExcel(
  file: File
): Promise<{ openingCash: number | null; openingBank: number | null }> {
  const rows = await readSheetRows(file);
  if (rows.length === 0) return { openingCash: null, openingBank: null };

  // Support either wide format (columns: موجودی صندوق, موجودی بانک)
  // or row-based format (columns: نوع / عنوان, مبلغ)
  let openingCash: number | null = null;
  let openingBank: number | null = null;

  for (const row of rows) {
    const cashCol = pickField(row, [
      'موجودی نقد صندوق اول دوره',
      'موجودی نقد صندوق',
      'موجودی صندوق',
      'صندوق',
      'نقدی',
      'openingcash',
      'cash',
    ]);
    const bankCol = pickField(row, [
      'موجودی حساب بانکی اول دوره',
      'موجودی حساب بانکی',
      'موجودی بانک',
      'بانک',
      'openingbank',
      'bank',
    ]);

    if (cashCol !== undefined && String(cashCol).trim() !== '') {
      openingCash = Math.max(0, Math.round(parseNumber(cashCol, 0)));
    }
    if (bankCol !== undefined && String(bankCol).trim() !== '') {
      openingBank = Math.max(0, Math.round(parseNumber(bankCol, 0)));
    }

    const label = String(pickField(row, ['نوع', 'عنوان', 'حساب', 'شرح', 'title', 'type']) ?? '')
      .trim()
      .toLowerCase();
    const amountCol = pickField(row, ['مبلغ', 'مانده', 'مقدار', 'amount', 'balance']);
    if (label && amountCol !== undefined && String(amountCol).trim() !== '') {
      const val = Math.max(0, Math.round(parseNumber(amountCol, 0)));
      if (label.includes('صندوق') || label.includes('نقد') || label.includes('cash')) {
        openingCash = val;
      } else if (label.includes('بانک') || label.includes('bank')) {
        openingBank = val;
      }
    }
  }

  return { openingCash, openingBank };
}

export function downloadOpeningCashTemplate() {
  const sample = [
    {
      'موجودی صندوق': 18500000,
      'موجودی بانک': 64000000,
    },
  ];
  const ws = XLSX.utils.json_to_sheet(sample);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'نقد و بانک اول دوره');
  XLSX.writeFile(wb, 'sample-opening-cash-template.xlsx');
}

