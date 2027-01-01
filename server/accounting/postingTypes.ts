import type { DecimalInput } from '../../shared/decimal.ts';
import type { FiscalPeriodStatus } from '../../shared/accountingInvariants.ts';

export type InventoryAccountingMethod = 'perpetual' | 'periodic';

export type SourceModule =
  | 'purchases'
  | 'sales'
  | 'receipts'
  | 'payments'
  | 'contacts'
  | 'inventory';

export type PostingStatus =
  | 'unposted'
  | 'pending_posting'
  | 'posted'
  | 'failed'
  | 'reversed';

export const POSTING_STATUS_LABELS: Record<PostingStatus, string> = {
  unposted: 'ثبت‌نشده',
  pending_posting: 'در انتظار ثبت حسابداری',
  posted: 'ثبت قطعی',
  failed: 'دارای خطا',
  reversed: 'برگشت‌شده',
};

export const ACCOUNTING_RULE_VERSION = '2027.01-v1';

export type PurchaseOperationType =
  | 'purchase_cash'
  | 'purchase_credit'
  | 'purchase_check'
  | 'purchase_bank_card'
  | 'purchase_return'
  | 'purchase_discount'
  | 'purchase_freight'
  | 'purchase_incidental'
  | 'purchase_vat'
  | 'purchase_no_vat';

export type SaleOperationType =
  | 'sale_cash'
  | 'sale_credit'
  | 'sale_pos'
  | 'sale_check'
  | 'sale_mixed'
  | 'sale_return'
  | 'sale_discount'
  | 'sale_post_discount'
  | 'sale_vat';

export type ReceiptOperationType =
  | 'receipt_customer'
  | 'receipt_cash'
  | 'receipt_bank'
  | 'receipt_pos'
  | 'receipt_check'
  | 'check_cleared'
  | 'check_bounced'
  | 'receipt_contact'
  | 'receipt_advance';

export type PaymentOperationType =
  | 'payment_supplier'
  | 'payment_cash'
  | 'payment_bank'
  | 'check_issued'
  | 'payment_expense'
  | 'payment_prepayment'
  | 'payment_payroll'
  | 'payment_installment'
  | 'debt_settlement'
  | 'fund_transfer';

export type ContactOperationType =
  | 'contact_opening_balance'
  | 'contact_advance_applied'
  | 'contact_prepayment_applied'
  | 'contact_settlement';

export type InventoryOperationType =
  | 'inv_receipt'
  | 'inv_issue'
  | 'inv_transfer'
  | 'inv_return_in'
  | 'inv_return_out'
  | 'inv_shortage'
  | 'inv_surplus'
  | 'inv_waste'
  | 'inv_adjustment'
  | 'inv_stocktaking';

export type AccountingOperationType =
  | PurchaseOperationType
  | SaleOperationType
  | ReceiptOperationType
  | PaymentOperationType
  | ContactOperationType
  | InventoryOperationType;

export type PaymentChannel = 'cash' | 'bank' | 'pos' | 'check' | 'credit';

export interface SettlementSplit {
  channel: PaymentChannel;
  amount: DecimalInput;
  accountCode?: string;
  accountName?: string;
}

export interface AccountingChartAccounts {
  cash: { code: string; name: string };
  bank: { code: string; name: string };
  posBank: { code: string; name: string };
  accountsReceivable: { code: string; name: string };
  notesReceivable: { code: string; name: string };
  notesReceivableInTransit: { code: string; name: string };
  inventory: { code: string; name: string };
  supplierPrepayments: { code: string; name: string };
  vatInput: { code: string; name: string };
  accountsPayable: { code: string; name: string };
  notesPayable: { code: string; name: string };
  customerAdvances: { code: string; name: string };
  vatOutput: { code: string; name: string };
  loansPayable: { code: string; name: string };
  payrollPayable: { code: string; name: string };
  openingEquity: { code: string; name: string };
  salesRevenue: { code: string; name: string };
  salesReturnsAndDiscounts: { code: string; name: string };
  inventorySurplusGain: { code: string; name: string };
  cogs: { code: string; name: string };
  purchases: { code: string; name: string };
  purchaseReturns: { code: string; name: string };
  purchaseDiscounts: { code: string; name: string };
  purchaseFreight: { code: string; name: string };
  purchaseIncidental: { code: string; name: string };
  operatingExpense: { code: string; name: string };
  payrollExpense: { code: string; name: string };
  interestExpense: { code: string; name: string };
  inventoryShortageLoss: { code: string; name: string };
  inventoryWasteLoss: { code: string; name: string };
  interWarehouseClearing: { code: string; name: string };
}

export const DEFAULT_CHART_ACCOUNTS: AccountingChartAccounts = {
  cash: { code: '111101', name: 'صندوق نقدی' },
  bank: { code: '111102', name: 'بانک و حساب جاری' },
  posBank: { code: '111103', name: 'بانک کارت‌خوان (پوز)' },
  accountsReceivable: { code: '112101', name: 'حساب‌های دریافتنی تجاری' },
  notesReceivable: { code: '112102', name: 'اسناد دریافتنی (چک‌های دریافتی)' },
  notesReceivableInTransit: { code: '112103', name: 'اسناد دریافتنی در جریان وصول' },
  inventory: { code: '113001', name: 'موجودی کالای انبار' },
  supplierPrepayments: { code: '114101', name: 'پیش‌پرداخت‌ها به تأمین‌کنندگان' },
  vatInput: { code: '115101', name: 'مالیات بر ارزش افزوده خرید (اعتباری)' },
  accountsPayable: { code: '211101', name: 'حساب‌های پرداختنی تجاری' },
  notesPayable: { code: '211202', name: 'اسناد پرداختنی (چک‌های پرداختی)' },
  customerAdvances: { code: '211301', name: 'پیش‌دریافت از مشتریان' },
  vatOutput: { code: '212101', name: 'مالیات بر ارزش افزوده فروش (پرداختنی)' },
  loansPayable: { code: '213101', name: 'تسهیلات و اقساط پرداختنی' },
  payrollPayable: { code: '214101', name: 'حقوق و دستمزد پرداختنی' },
  openingEquity: { code: '311101', name: 'تراز افتتاحیه / سرمایه' },
  salesRevenue: { code: '411101', name: 'درآمد فروش کالا' },
  salesReturnsAndDiscounts: { code: '412101', name: 'برگشت از فروش و تخفیفات' },
  inventorySurplusGain: { code: '419101', name: 'درآمد اضافات انبار و انبارگردانی' },
  cogs: { code: '511101', name: 'بهای تمام‌شده کالای فروش‌رفته' },
  purchases: { code: '512101', name: 'خرید کالا (روش ادواری)' },
  purchaseReturns: { code: '512201', name: 'برگشت از خرید' },
  purchaseDiscounts: { code: '512301', name: 'تخفیفات خرید' },
  purchaseFreight: { code: '512401', name: 'هزینه حمل کالا (خرید)' },
  purchaseIncidental: { code: '512501', name: 'هزینه‌های جانبی خرید' },
  operatingExpense: { code: '611101', name: 'هزینه‌های عملیاتی و عمومی' },
  payrollExpense: { code: '612101', name: 'هزینه حقوق و دستمزد' },
  interestExpense: { code: '613101', name: 'هزینه مالی و کارمزد تسهیلات' },
  inventoryShortageLoss: { code: '614101', name: 'هزینه کسری انبار و انبارگردانی' },
  inventoryWasteLoss: { code: '614201', name: 'هزینه ضایعات انبار' },
  interWarehouseClearing: { code: '113901', name: 'حساب واسط انتقال بین انبارها' },
};

export interface AccountingPostingLine {
  accountCode: string;
  accountName: string;
  debit: string;
  credit: string;
  description: string;
  contactId?: string | null;
  branchId?: string | null;
  warehouseId?: string | null;
}

export interface BaseAccountingPostingInput {
  sourceModule: SourceModule;
  sourceDocumentId: string;
  documentNumber?: string;
  postingDate: string; // YYYY-MM-DD
  companyId?: string | null;
  branchId?: string | null;
  fiscalPeriodId?: string | null;
  contactId?: string | null;
  contactName?: string;
  warehouseId?: string | null;
  description?: string;
  inventoryMethod?: InventoryAccountingMethod;
  ruleVersion?: string;
  actorUserId?: string | null;
  actorName?: string;
  customAccounts?: Partial<AccountingChartAccounts>;
  periodStatus?: FiscalPeriodStatus;
  hasAuthorizedPeriodOverride?: boolean;
  overrideAuditId?: string;
  inactiveAccountCodes?: string[];
}

export interface PurchasePostingInput extends BaseAccountingPostingInput {
  sourceModule: 'purchases';
  operation: PurchaseOperationType;
  goodsAmount: DecimalInput;
  discountAmount?: DecimalInput;
  freightAmount?: DecimalInput;
  incidentalAmount?: DecimalInput;
  vatAmount?: DecimalInput;
  settlements?: SettlementSplit[];
  channelAccountCode?: string;
  channelAccountName?: string;
}

export interface SalePostingInput extends BaseAccountingPostingInput {
  sourceModule: 'sales';
  operation: SaleOperationType;
  goodsAmount: DecimalInput;
  discountAmount?: DecimalInput;
  vatAmount?: DecimalInput;
  costOfGoodsSold?: DecimalInput;
  settlements?: SettlementSplit[];
  channelAccountCode?: string;
  channelAccountName?: string;
}

export interface ReceiptPostingInput extends BaseAccountingPostingInput {
  sourceModule: 'receipts';
  operation: ReceiptOperationType;
  amount: DecimalInput;
  /** True when collecting an existing receivable (NEVER credits revenue!) */
  isPriorReceivableSettlement?: boolean;
  channelAccountCode?: string;
  channelAccountName?: string;
  targetAccountCode?: string;
  targetAccountName?: string;
}

export interface PaymentPostingInput extends BaseAccountingPostingInput {
  sourceModule: 'payments';
  operation: PaymentOperationType;
  amount: DecimalInput;
  interestAmount?: DecimalInput;
  /** True when settling an existing payable/liability (NEVER debits expense!) */
  isPriorPayableSettlement?: boolean;
  channelAccountCode?: string;
  channelAccountName?: string;
  expenseAccountCode?: string;
  expenseAccountName?: string;
  fromAccountCode?: string;
  fromAccountName?: string;
  toAccountCode?: string;
  toAccountName?: string;
}

export interface ContactPostingInput extends BaseAccountingPostingInput {
  sourceModule: 'contacts';
  operation: ContactOperationType;
  amount: DecimalInput;
  direction?: 'debit' | 'credit';
  counterAccountCode?: string;
  counterAccountName?: string;
}

export interface InventoryPostingInput extends BaseAccountingPostingInput {
  sourceModule: 'inventory';
  operation: InventoryOperationType;
  amount: DecimalInput;
  /** For stocktaking positive = surplus, negative = shortage */
  varianceAmount?: DecimalInput;
  fromWarehouseId?: string | null;
  toWarehouseId?: string | null;
  counterAccountCode?: string;
  counterAccountName?: string;
}

export type AccountingPostingInput =
  | PurchasePostingInput
  | SalePostingInput
  | ReceiptPostingInput
  | PaymentPostingInput
  | ContactPostingInput
  | InventoryPostingInput;

export interface BuiltAccountingEntry {
  sourceModule: SourceModule;
  sourceDocumentId: string;
  operation: AccountingOperationType;
  ruleVersion: string;
  inventoryMethod: InventoryAccountingMethod;
  summary: string;
  lines: AccountingPostingLine[];
  totalDebit: string;
  totalCredit: string;
  cogsLines?: AccountingPostingLine[];
  deferredCogsForPeriodEnd: boolean;
}

export interface AccountingSourceReferenceRecord {
  id: string;
  SourceModule: SourceModule;
  SourceDocumentID: string;
  AccountingDocumentID: string | null;
  CompanyID: string | null;
  BranchID: string | null;
  PostingStatus: PostingStatus;
  PostingDate: string | null;
  RuleVersion: string;
  RetryCount: number;
  ErrorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AccountingPostingResult {
  ok: boolean;
  status: PostingStatus;
  statusLabel: string;
  idempotentReplay?: boolean;
  accountingDocumentId?: string | null;
  accountingVoucherNumber?: string | null;
  entry?: BuiltAccountingEntry;
  sourceReference: AccountingSourceReferenceRecord;
  errorCode?: string;
  error?: string;
}

export interface ContactControlSummary {
  contactId: string;
  contactName: string;
  detailAccountCode: string;
  openingBalance: string;
  totalReceivables: string;
  totalPayables: string;
  notesReceivable: string;
  notesPayable: string;
  advancesReceived: string;
  prepaymentsPaid: string;
  netBalance: string;
  ledgerBalance: string;
  reconciliationDiff: string;
  isReconciled: boolean;
  side: 'بدهکار' | 'بستانکار' | 'تسویه';
}
