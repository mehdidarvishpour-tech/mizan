import type {
  AccountingCodingRule,
  AccountingCodingSettings,
  AccountingOperationKey,
  AccountNode,
  StoreSettings,
} from '../types/store';

export const DEFAULT_ACCOUNTING_CODING_RULES: AccountingCodingRule[] = [
  // فروش و خرید
  {
    operation: 'sale',
    label: 'فاکتور فروش (اصلی)',
    category: 'sales_purchase',
    autoCreateVoucher: true,
    autoCreateInventoryVoucher: true,
    debitAccountCode: '112',
    creditAccountCode: '411',
    descriptionTemplate: 'فروش کالا طبق فاکتور {ref} به {contact}',
  },
  {
    operation: 'sale_return',
    label: 'برگشت از فروش',
    category: 'sales_purchase',
    autoCreateVoucher: true,
    autoCreateInventoryVoucher: true,
    debitAccountCode: '412',
    creditAccountCode: '112',
    descriptionTemplate: 'برگشت از فروش فاکتور {ref} - {contact}',
  },
  {
    operation: 'sale_discount',
    label: 'تخفیفات نقدی و فاکتوری فروش',
    category: 'sales_purchase',
    autoCreateVoucher: true,
    debitAccountCode: '412',
    creditAccountCode: '112',
    descriptionTemplate: 'تخفیف فاکتور فروش {ref}',
  },
  {
    operation: 'sale_tax',
    label: 'مالیات بر ارزش افزوده فروش',
    category: 'sales_purchase',
    autoCreateVoucher: true,
    debitAccountCode: '112',
    creditAccountCode: '212',
    descriptionTemplate: 'مالیات ارزش افزوده فاکتور {ref}',
  },
  {
    operation: 'purchase',
    label: 'فاکتور خرید کالا',
    category: 'sales_purchase',
    autoCreateVoucher: true,
    autoCreateInventoryVoucher: true,
    debitAccountCode: '113',
    creditAccountCode: '211',
    descriptionTemplate: 'خرید کالا طبق فاکتور {ref} از {contact}',
  },
  {
    operation: 'purchase_return',
    label: 'برگشت از خرید',
    category: 'sales_purchase',
    autoCreateVoucher: true,
    autoCreateInventoryVoucher: true,
    debitAccountCode: '211',
    creditAccountCode: '113',
    descriptionTemplate: 'برگشت از خرید فاکتور {ref} - {contact}',
  },

  // خزانه‌داری و چک
  {
    operation: 'receipt_cash',
    label: 'دریافت نقدی (صندوق)',
    category: 'treasury',
    autoCreateVoucher: true,
    debitAccountCode: '111',
    creditAccountCode: '112',
    descriptionTemplate: 'دریافت نقدی سند {ref} از {contact}',
  },
  {
    operation: 'receipt_bank',
    label: 'دریافت بانکی (پوز / کارت / حواله)',
    category: 'treasury',
    autoCreateVoucher: true,
    debitAccountCode: '111',
    creditAccountCode: '112',
    descriptionTemplate: 'دریافت بانکی سند {ref} از {contact}',
  },
  {
    operation: 'payment_cash',
    label: 'پرداخت نقدی (صندوق)',
    category: 'treasury',
    autoCreateVoucher: true,
    debitAccountCode: '211',
    creditAccountCode: '111',
    descriptionTemplate: 'پرداخت نقدی سند {ref} به {contact}',
  },
  {
    operation: 'payment_bank',
    label: 'پرداخت بانکی / کارت‌به‌کارت',
    category: 'treasury',
    autoCreateVoucher: true,
    debitAccountCode: '211',
    creditAccountCode: '111',
    descriptionTemplate: 'پرداخت بانکی سند {ref} به {contact}',
  },
  {
    operation: 'check_received',
    label: 'دریافت چک (اسناد دریافتنی)',
    category: 'treasury',
    autoCreateVoucher: true,
    debitAccountCode: '112',
    creditAccountCode: '112',
    descriptionTemplate: 'دریافت چک شماره {ref} از {contact}',
  },
  {
    operation: 'check_paid',
    label: 'صدور چک (اسناد پرداختنی)',
    category: 'treasury',
    autoCreateVoucher: true,
    debitAccountCode: '211',
    creditAccountCode: '211',
    descriptionTemplate: 'صدور چک شماره {ref} برای {contact}',
  },

  // انبار و انبارگردانی
  {
    operation: 'inventory_in',
    label: 'حواله ورود کالا به انبار',
    category: 'inventory',
    autoCreateVoucher: true,
    autoCreateInventoryVoucher: true,
    debitAccountCode: '113',
    creditAccountCode: '211',
    descriptionTemplate: 'حواله ورود کالا {ref} — انبار {warehouse}',
  },
  {
    operation: 'inventory_out',
    label: 'حواله خروج کالا از انبار',
    category: 'inventory',
    autoCreateVoucher: true,
    autoCreateInventoryVoucher: true,
    debitAccountCode: '511',
    creditAccountCode: '113',
    descriptionTemplate: 'حواله خروج کالا {ref} — انبار {warehouse}',
  },
  {
    operation: 'inventory_waste',
    label: 'حواله ضایعات و خرابی کالا',
    category: 'inventory',
    autoCreateVoucher: true,
    autoCreateInventoryVoucher: true,
    debitAccountCode: '512',
    creditAccountCode: '113',
    descriptionTemplate: 'ثبت ضایعات انبار {ref} — انبار {warehouse}',
  },
  {
    operation: 'stocktake_surplus',
    label: 'اضافی انبارگردانی',
    category: 'inventory',
    autoCreateVoucher: true,
    autoCreateInventoryVoucher: true,
    debitAccountCode: '113',
    creditAccountCode: '411',
    descriptionTemplate: 'تعدیل اضافی انبارگردانی {ref} — {warehouse}',
  },
  {
    operation: 'stocktake_shortage',
    label: 'کسری انبارگردانی',
    category: 'inventory',
    autoCreateVoucher: true,
    autoCreateInventoryVoucher: true,
    debitAccountCode: '512',
    creditAccountCode: '113',
    descriptionTemplate: 'تعدیل کسری انبارگردانی {ref} — {warehouse}',
  },

  // تولیدی و صنعتی
  {
    operation: 'production_consume',
    label: 'مصرف مواد اولیه (دستور تولید)',
    category: 'production',
    autoCreateVoucher: true,
    autoCreateInventoryVoucher: true,
    debitAccountCode: '511',
    creditAccountCode: '113',
    descriptionTemplate: 'مصرف مواد اولیه دستور تولید {ref}',
  },
  {
    operation: 'production_output',
    label: 'دریافت محصول ساخته شده',
    category: 'production',
    autoCreateVoucher: true,
    autoCreateInventoryVoucher: true,
    debitAccountCode: '113',
    creditAccountCode: '511',
    descriptionTemplate: 'ورود محصول ساخته شده دستور تولید {ref}',
  },
];

export const CODING_CATEGORY_LABELS: Record<AccountingCodingRule['category'], string> = {
  sales_purchase: 'خرید و فروش',
  treasury: 'خزانه‌داری و چک‌ها',
  inventory: 'انبار، حواله و انبارگردانی',
  production: 'تولیدی و صنعتی',
};

export function resolveAccountingCodingSettings(
  settings?: StoreSettings
): AccountingCodingSettings {
  const saved = settings?.accountingCodingConfig;
  const savedByOp = new Map((saved?.rules ?? []).map((r) => [r.operation, r]));
  const mergedRules = DEFAULT_ACCOUNTING_CODING_RULES.map((def) => {
    const ov = savedByOp.get(def.operation);
    return ov ? { ...def, ...ov } : def;
  });
  return {
    autoPostInvoices: saved?.autoPostInvoices ?? true,
    autoPostTreasury: saved?.autoPostTreasury ?? true,
    autoPostInventory: saved?.autoPostInventory ?? true,
    autoPostProduction: saved?.autoPostProduction ?? true,
    rules: mergedRules,
  };
}

export function resolveRuleAccounts(
  operation: AccountingOperationKey,
  settings: StoreSettings | undefined,
  accounts: AccountNode[]
): {
  rule: AccountingCodingRule;
  debitCode: string;
  debitName: string;
  creditCode: string;
  creditName: string;
} {
  const cfg = resolveAccountingCodingSettings(settings);
  const rule =
    cfg.rules.find((r) => r.operation === operation) ?? DEFAULT_ACCOUNTING_CODING_RULES[0];
  const debitAcc = accounts.find((a) => a.code === rule.debitAccountCode);
  const creditAcc = accounts.find((a) => a.code === rule.creditAccountCode);
  return {
    rule,
    debitCode: debitAcc?.code ?? rule.debitAccountCode,
    debitName: debitAcc?.name ?? `حساب کد ${rule.debitAccountCode}`,
    creditCode: creditAcc?.code ?? rule.creditAccountCode,
    creditName: creditAcc?.name ?? `حساب کد ${rule.creditAccountCode}`,
  };
}

export function renderCodingDescription(
  template: string,
  tokens: { ref?: string; contact?: string; warehouse?: string }
): string {
  return template
    .replace(/\{ref\}/g, tokens.ref ?? '')
    .replace(/\{contact\}/g, tokens.contact ?? '')
    .replace(/\{warehouse\}/g, tokens.warehouse ?? '')
    .trim();
}
