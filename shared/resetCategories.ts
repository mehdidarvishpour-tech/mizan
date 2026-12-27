export type ResetCategoryId =
  | 'invoices'
  | 'journalVouchers'
  | 'transactions'
  | 'checks'
  | 'inventoryVouchers'
  | 'warehouseTransfers'
  | 'stockMovements'
  | 'stocktakingSessions'
  | 'cashierShifts'
  | 'productionOrders'
  | 'productionBoms'
  | 'wordpressOrders'
  | 'invoiceAuditLogs'
  | 'networkEvents'
  | 'contacts'
  | 'products'
  | 'financialAccounts'
  | 'warehouses'
  | 'accounts'
  | 'documentCounters';

export type ResetCategoryGroup = 'documents' | 'operations' | 'master' | 'logs';

export interface ResetCategoryDef {
  id: ResetCategoryId;
  label: string;
  description: string;
  group: ResetCategoryGroup;
  sqlTables: readonly string[];
  /** Categories that depend on this one (deleting this safely also suggests or clears children) */
  requiresChildIds?: readonly ResetCategoryId[];
}

export const RESET_GROUP_LABELS: Record<ResetCategoryGroup, string> = {
  documents: 'اسناد مالی، فاکتورها و خزانه‌داری',
  operations: 'عملیات انبار، صندوق و تولید',
  master: 'اطلاعات پایه (اشخاص، کالاها و حساب‌ها)',
  logs: 'رویدادها، خطاها و شمارنده‌ها',
};

export const RESET_CATEGORIES: readonly ResetCategoryDef[] = [
  {
    id: 'invoices',
    label: 'فاکتورهای فروش و خرید',
    description: 'حذف کلیه فاکتورها و اقلام فاکتور (sales/purchase)',
    group: 'documents',
    sqlTables: ['invoice_items', 'invoices'],
  },
  {
    id: 'journalVouchers',
    label: 'اسناد حسابداری',
    description: 'حذف کلیه اسناد حسابداری و آرتیکل‌های بدهکار/بستانکار',
    group: 'documents',
    sqlTables: ['journal_voucher_lines', 'journal_vouchers'],
  },
  {
    id: 'transactions',
    label: 'تراکنش‌های خزانه‌داری (دریافت و پرداخت)',
    description: 'حذف کلیه دریافت‌ها، پرداخت‌ها، هزینه‌ها و درآمدها',
    group: 'documents',
    sqlTables: ['treasury_transactions'],
  },
  {
    id: 'checks',
    label: 'چک‌های دریافتی و پرداختی',
    description: 'حذف کلیه سوابق چک‌ها و وضعیت سررسیدها',
    group: 'documents',
    sqlTables: ['checks'],
  },
  {
    id: 'inventoryVouchers',
    label: 'اسناد و حواله‌های انبار',
    description: 'حذف رسیدها، حواله‌ها، ضایعات و تعدیلات کالا',
    group: 'operations',
    sqlTables: ['inventory_voucher_items', 'inventory_vouchers'],
  },
  {
    id: 'warehouseTransfers',
    label: 'انتقال بین انبارها',
    description: 'حذف کلیه اسناد جابه‌جایی کالا بین انبارها',
    group: 'operations',
    sqlTables: ['warehouse_transfer_items', 'warehouse_transfers'],
  },
  {
    id: 'stockMovements',
    label: 'کاردکس و گردش موجودی کالا',
    description: 'حذف تمام ردیف‌های گردش انبار و تاریخچه ورود و خروج',
    group: 'operations',
    sqlTables: ['stock_movements'],
  },
  {
    id: 'stocktakingSessions',
    label: 'جلسات انبارگردانی',
    description: 'حذف سوابق شمارش و تطبیق انبارگردانی',
    group: 'operations',
    sqlTables: [],
  },
  {
    id: 'cashierShifts',
    label: 'شیفت‌های صندوقدار',
    description: 'حذف سوابق باز و بسته شدن شیفت‌های صندوق',
    group: 'operations',
    sqlTables: [],
  },
  {
    id: 'productionOrders',
    label: 'دستورهای تولید',
    description: 'حذف سفارش‌ها و اسناد تولید',
    group: 'operations',
    sqlTables: [],
  },
  {
    id: 'productionBoms',
    label: 'فرمول‌های ساخت (BOM)',
    description: 'حذف فرمول‌های مصرف مواد اولیه',
    group: 'operations',
    sqlTables: [],
  },
  {
    id: 'wordpressOrders',
    label: 'سفارشات فروشگاه آنلاین / وردپرس',
    description: 'حذف سفارشات دریافت‌شده از فروشگاه اینترنتی',
    group: 'operations',
    sqlTables: [],
  },
  {
    id: 'contacts',
    label: 'اشخاص (مشتریان و تأمین‌کنندگان)',
    description: 'حذف لیست اشخاص و مانده اول دوره آن‌ها',
    group: 'master',
    sqlTables: ['contacts'],
    requiresChildIds: ['invoices', 'transactions', 'checks'],
  },
  {
    id: 'products',
    label: 'کالاها، خدمات و موجودی انبار',
    description: 'حذف لیست کالاها و موجودی تفکیکی انبارها',
    group: 'master',
    sqlTables: ['warehouse_stock', 'products'],
    requiresChildIds: ['invoices', 'inventoryVouchers', 'warehouseTransfers', 'stockMovements'],
  },
  {
    id: 'financialAccounts',
    label: 'صندوق‌ها و حساب‌های بانکی (بازنشانی)',
    description: 'بازنشانی به یک صندوق اصلی خالی با موجودی صفر',
    group: 'master',
    sqlTables: [],
    requiresChildIds: ['transactions', 'checks'],
  },
  {
    id: 'warehouses',
    label: 'انبارهای اضافی (حفظ انبار اصلی)',
    description: 'بازنشانی لیست انبارها به انبار اصلی فروشگاه',
    group: 'master',
    sqlTables: [],
    requiresChildIds: ['invoices', 'inventoryVouchers', 'warehouseTransfers', 'stockMovements'],
  },
  {
    id: 'accounts',
    label: 'کدینگ حساب‌های سفارشی (بازنشانی پایه)',
    description: 'بازنشانی درخت کدینگ به ساختار استاندارد خام اولیه',
    group: 'master',
    sqlTables: [],
  },
  {
    id: 'invoiceAuditLogs',
    label: 'لاگ تغییرات فاکتورها و ممیزی',
    description: 'پاک‌سازی تاریخچه تغییرات ثبت‌شده روی فاکتورها',
    group: 'logs',
    sqlTables: [],
  },
  {
    id: 'networkEvents',
    label: 'رویدادهای شبکه و لاگ خطاها',
    description: 'پاک‌سازی تاریخچه رویدادهای شبکه و گزارش خطاها',
    group: 'logs',
    sqlTables: ['error_logs'],
  },
  {
    id: 'documentCounters',
    label: 'صفر کردن شمارنده اسناد و فاکتورها',
    description: 'شروع مجدد شماره فاکتورها و اسناد از شماره ۱',
    group: 'logs',
    sqlTables: ['document_counters'],
  },
] as const;

export const ALL_RESET_CATEGORY_IDS: readonly ResetCategoryId[] = RESET_CATEGORIES.map((c) => c.id);

export const DOCUMENTS_ONLY_RESET_IDS: readonly ResetCategoryId[] = [
  'invoices',
  'journalVouchers',
  'transactions',
  'checks',
  'inventoryVouchers',
  'warehouseTransfers',
  'stockMovements',
  'stocktakingSessions',
  'cashierShifts',
  'productionOrders',
  'wordpressOrders',
  'invoiceAuditLogs',
  'networkEvents',
  'documentCounters',
];

const VALID_ID_SET = new Set<string>(ALL_RESET_CATEGORY_IDS);

/**
 * Validates and expands selected category IDs to keep FK dependencies consistent.
 */
export function normalizeResetCategorySelection(rawIds: unknown): ResetCategoryId[] {
  if (!Array.isArray(rawIds)) return [];
  const chosen = new Set<ResetCategoryId>();
  for (const item of rawIds) {
    if (typeof item === 'string' && VALID_ID_SET.has(item)) {
      chosen.add(item as ResetCategoryId);
    }
  }
  // Ensure dependent child categories are also included when a parent master category is selected
  let changed = true;
  while (changed) {
    changed = false;
    for (const def of RESET_CATEGORIES) {
      if (!chosen.has(def.id) || !def.requiresChildIds) continue;
      for (const childId of def.requiresChildIds) {
        if (!chosen.has(childId)) {
          chosen.add(childId);
          changed = true;
        }
      }
    }
  }
  return ALL_RESET_CATEGORY_IDS.filter((id) => chosen.has(id));
}
