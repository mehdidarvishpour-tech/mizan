import type {
  AppUser,
  FinancialAccountType,
  PermissionMap,
  UserGroup,
  UserPermissionKey,
} from '../types/store';

export interface PermissionDefinition {
  key: UserPermissionKey;
  label: string;
}

export interface PermissionModuleDefinition {
  id: string;
  title: string;
  permissions: PermissionDefinition[];
}

export const FINANCIAL_ACCOUNT_TYPE_LABELS: Record<FinancialAccountType, string> = {
  cash: 'صندوق نقدی',
  pos_bank: 'بانک کارت‌خوان (پوز)',
  card_to_card_bank: 'بانک کارت‌به‌کارت',
};

export const PERMISSION_MODULES: PermissionModuleDefinition[] = [
  {
    id: 'dashboard',
    title: 'پیشخوان و گزارش‌ها',
    permissions: [
      { key: 'dashboard_view', label: 'مشاهده پیشخوان و آمار روزانه' },
      { key: 'reports_profit', label: 'مشاهده سود ناخالص و گزارش‌های مالی' },
    ],
  },
  {
    id: 'sales',
    title: 'فروش و فاکتورها',
    permissions: [
      { key: 'sales_view', label: 'مشاهده فاکتورهای فروش' },
      { key: 'sales_create', label: 'صدور فاکتور فروش جدید' },
      { key: 'sales_discount', label: 'اعمال تخفیف روی فاکتور و اقلام' },
      { key: 'sales_credit', label: 'ثبت فروش نسیه و تهاتر' },
      { key: 'sales_edit_price', label: 'تغییر قیمت واحد در فاکتور فروش' },
      { key: 'sales_delete', label: 'ابطال و حذف فاکتور فروش' },
    ],
  },
  {
    id: 'purchases',
    title: 'خرید و تأمین',
    permissions: [
      { key: 'purchases_view', label: 'مشاهده فاکتورهای خرید' },
      { key: 'purchases_create', label: 'ثبت فاکتور خرید جدید' },
      { key: 'purchases_delete', label: 'حذف فاکتور خرید' },
    ],
  },
  {
    id: 'inventory',
    title: 'کالا و انبارداری',
    permissions: [
      { key: 'inventory_view', label: 'مشاهده موجودی و کاردکس کالا' },
      { key: 'inventory_edit_product', label: 'تعریف و ویرایش کالاها و قیمت‌ها' },
      { key: 'inventory_adjust_stock', label: 'انبارگردانی و اصلاح موجودی' },
      { key: 'inventory_import', label: 'ورود اطلاعات کالا از اکسل' },
    ],
  },
  {
    id: 'treasury',
    title: 'مالی، دریافت/پرداخت و چک',
    permissions: [
      { key: 'treasury_view', label: 'مشاهده اسناد دریافت و پرداخت' },
      { key: 'treasury_receipt', label: 'ثبت دریافت وجه از مشتری' },
      { key: 'treasury_payment', label: 'ثبت پرداخت وجه به فروشنده' },
      { key: 'treasury_delete', label: 'حذف اسناد دریافت و پرداخت' },
      { key: 'checks_view', label: 'مشاهده چک‌های دریافتی، پرداختی و بین راهی' },
      { key: 'checks_manage', label: 'ثبت، ویرایش و تغییر وضعیت چک‌ها' },
    ],
  },
  {
    id: 'contacts',
    title: 'اشخاص و طرف‌حساب‌ها',
    permissions: [
      { key: 'contacts_view', label: 'مشاهده لیست اشخاص' },
      { key: 'contacts_manage', label: 'تعریف، ویرایش و حذف اشخاص' },
      { key: 'contacts_ledger', label: 'مشاهده ریز گردش حساب اشخاص' },
    ],
  },
  {
    id: 'master',
    title: 'اطلاعات پایه و مدیریت سیستم',
    permissions: [
      { key: 'master_overview', label: 'مشاهده نمای جامع اطلاعات اولیه' },
      { key: 'settings_manage', label: 'تغییر تنظیمات نرم‌افزار' },
      { key: 'accounting_coding', label: 'مدیریت کدینگ حسابداری' },
      { key: 'warehouses_manage', label: 'تعریف و مدیریت انبارها' },
      { key: 'opening_balances', label: 'تغییر اطلاعات اول دوره' },
      { key: 'users_manage', label: 'مدیریت کاربران، گروه‌ها و دسترسی‌ها' },
    ],
  },
];

export const ALL_PERMISSION_KEYS: UserPermissionKey[] = PERMISSION_MODULES.flatMap((m) =>
  m.permissions.map((p) => p.key)
);

export const TOTAL_PERMISSION_COUNT = ALL_PERMISSION_KEYS.length;

export function buildAllPermissions(value: boolean): PermissionMap {
  const result = {} as PermissionMap;
  for (const key of ALL_PERMISSION_KEYS) {
    result[key] = value;
  }
  return result;
}

export function buildPermissionMap(enabledKeys: UserPermissionKey[]): PermissionMap {
  const set = new Set<UserPermissionKey>(enabledKeys);
  const result = {} as PermissionMap;
  for (const key of ALL_PERMISSION_KEYS) {
    result[key] = set.has(key);
  }
  return result;
}

export function getEffectivePermissions(user: AppUser, groups: UserGroup[]): PermissionMap {
  if (user.permissionMode === 'custom') {
    return user.customPermissions;
  }
  const group = groups.find((g) => g.id === user.groupId);
  return group ? group.permissions : buildAllPermissions(false);
}

export function countEnabledPermissions(map: PermissionMap): number {
  let count = 0;
  for (const key of ALL_PERMISSION_KEYS) {
    if (map[key]) count += 1;
  }
  return count;
}
