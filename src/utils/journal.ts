import type {
  CheckRecord,
  CheckStatus,
  FinancialAccount,
  Invoice,
  InvoiceSettlementLine,
  InvoiceType,
  JournalEntryLine,
  JournalVoucher,
  PaymentMethod,
  StockMovement,
  Transaction,
  TransactionType,
} from '../types/store';
import { getPaymentMethodLabel, toPersianDigits } from './format';

/**
 * Computes next sequential Persian voucher number (س-۱۰۰۱, س-۱۰۰۲, ...)
 */
export function getNextJournalVoucherNumber(existing: JournalVoucher[], offset = 0): string {
  let maxNum = 1000;
  for (const v of existing) {
    const en = String(v.voucherNumber ?? '').replace(/[۰-۹]/g, (d) =>
      String(d.charCodeAt(0) - 1776)
    );
    const match = en.match(/(\d+)/);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return `س-${toPersianDigits(maxNum + 1 + offset)}`;
}

/**
 * Returns active financial accounts eligible for a given payment method.
 */
export function getAccountsForPaymentMethod(
  method: PaymentMethod,
  financialAccounts: FinancialAccount[]
): FinancialAccount[] {
  const active = financialAccounts.filter((a) => a.isActive);
  switch (method) {
    case 'cash':
      return active.filter((a) => a.type === 'cash');
    case 'pos':
      return active.filter((a) => a.type === 'pos_bank');
    case 'card_to_card':
      return active.filter((a) => a.type === 'card_to_card_bank');
    case 'bank_transfer':
      return active.filter((a) => a.type === 'pos_bank' || a.type === 'card_to_card_bank');
    default:
      return [];
  }
}

export function getDefaultAccountForMethod(
  method: PaymentMethod,
  financialAccounts: FinancialAccount[]
): FinancialAccount | undefined {
  const eligible = getAccountsForPaymentMethod(method, financialAccounts);
  return eligible.find((a) => a.isDefault) ?? eligible[0];
}

export function resolveTreasuryAccountCodeName(
  method: PaymentMethod,
  direction: TransactionType,
  contactName: string,
  financialAccounts: FinancialAccount[],
  financialAccountId?: string,
  financialAccountName?: string
): { accountCode: string; accountName: string } {
  if (financialAccountId) {
    const matched = financialAccounts.find((a) => a.id === financialAccountId);
    if (matched) {
      return { accountCode: matched.code, accountName: matched.name };
    }
  }
  if (financialAccountName && method !== 'check' && method !== 'barter') {
    const matchedByName = financialAccounts.find((a) => a.name === financialAccountName);
    if (matchedByName) {
      return { accountCode: matchedByName.code, accountName: matchedByName.name };
    }
  }
  switch (method) {
    case 'cash':
      return { accountCode: '۱۱۱۱۰۱', accountName: financialAccountName || 'صندوق فروشگاه (نقدی)' };
    case 'pos':
      return { accountCode: '۱۱۱۱۰۲', accountName: financialAccountName || 'بانک کارت‌خوان (پوز)' };
    case 'card_to_card':
      return { accountCode: '۱۱۱۱۰۲', accountName: financialAccountName || 'بانک کارت‌به‌کارت' };
    case 'bank_transfer':
      return { accountCode: '۱۱۱۱۰۲', accountName: financialAccountName || 'حساب بانکی / شبا' };
    case 'check':
      return direction === 'receipt'
        ? { accountCode: '۱۱۲۱۰۲', accountName: 'چک‌های دریافتنی نزد صندوق' }
        : { accountCode: '۲۱۱۲۰۲', accountName: 'چک‌های پرداختنی' };
    case 'barter':
      return direction === 'receipt'
        ? { accountCode: '۱۱۲۹۰۱', accountName: `حساب تهاتر و پایاپای — ${contactName}` }
        : { accountCode: '۲۱۱۹۰۱', accountName: `حساب تهاتر و پایاپای — ${contactName}` };
  }
}

function resolveSettlementAccountCodeName(
  line: InvoiceSettlementLine,
  invoiceType: InvoiceType,
  contactName: string,
  financialAccounts: FinancialAccount[]
): { accountCode: string; accountName: string } {
  return resolveTreasuryAccountCodeName(
    line.method,
    invoiceType === 'sale' ? 'receipt' : 'payment',
    contactName,
    financialAccounts,
    line.financialAccountId,
    line.financialAccountName
  );
}

export interface BuildInvoiceJournalParams {
  invoiceType: InvoiceType;
  invoiceNumber: string;
  contactName: string;
  subtotal: number;
  discount: number;
  taxPercent?: number;
  taxAmount: number;
  serviceFee?: number;
  hourlyFee?: number;
  packagingFee?: number;
  deliveryFee?: number;
  settlementLines: InvoiceSettlementLine[];
  financialAccounts: FinancialAccount[];
}

/**
 * Generates guaranteed-balanced double-entry journal lines for a sale or purchase invoice.
 */
export function buildInvoiceJournalLines(params: BuildInvoiceJournalParams): {
  lines: JournalEntryLine[];
  totalDebit: number;
  totalCredit: number;
  isBalanced: boolean;
} {
  const {
    invoiceType,
    invoiceNumber,
    contactName,
    subtotal,
    discount,
    taxPercent = 0,
    taxAmount,
    serviceFee = 0,
    hourlyFee = 0,
    packagingFee = 0,
    deliveryFee = 0,
    settlementLines,
    financialAccounts,
  } = params;

  const safeSubtotal = Math.max(0, Math.round(subtotal));
  const safeDiscount = Math.min(Math.max(0, Math.round(discount)), safeSubtotal);
  const safeTax = Math.max(0, Math.round(taxAmount));
  const extras =
    Math.max(0, Math.round(serviceFee)) +
    Math.max(0, Math.round(hourlyFee)) +
    Math.max(0, Math.round(packagingFee)) +
    Math.max(0, Math.round(deliveryFee));
  const totalAmount = safeSubtotal - safeDiscount + safeTax + extras;

  const validSettlements = settlementLines.filter((s) => s.amount > 0);
  const paidSum = Math.min(
    totalAmount,
    validSettlements.reduce((sum, s) => sum + Math.round(s.amount), 0)
  );
  const remainingCredit = Math.max(0, totalAmount - paidSum);

  const lines: JournalEntryLine[] = [];
  let seq = 1;
  const pushLine = (
    accountCode: string,
    accountName: string,
    description: string,
    debit: number,
    credit: number
  ) => {
    const d = Math.round(debit);
    const c = Math.round(credit);
    if (d === 0 && c === 0) return;
    lines.push({
      id: `jel-${seq++}`,
      accountCode,
      accountName,
      description,
      debit: d,
      credit: c,
    });
  };

  if (invoiceType === 'sale') {
    if (safeDiscount > 0) {
      pushLine(
        '۴۱۲',
        'برگشت از فروش و تخفیفات',
        `تخفیف فاکتور فروش ${invoiceNumber}`,
        safeDiscount,
        0
      );
    }

    let remainingCap = totalAmount;
    for (const st of validSettlements) {
      const capped = Math.min(Math.round(st.amount), remainingCap);
      if (capped <= 0) continue;
      remainingCap -= capped;
      const acct = resolveSettlementAccountCodeName(st, 'sale', contactName, financialAccounts);
      const refSuffix = st.referenceNumber ? ` — پیگیری: ${st.referenceNumber}` : '';
      pushLine(
        acct.accountCode,
        acct.accountName,
        `دریافت ${getPaymentMethodLabel(st.method)} بابت فاکتور ${invoiceNumber}${refSuffix}`,
        capped,
        0
      );
    }

    if (remainingCredit > 0) {
      pushLine(
        '۱۱۲۱۰۱',
        `بدهکاران تجاری — ${contactName}`,
        `مانده نسیه فاکتور فروش ${invoiceNumber}`,
        remainingCredit,
        0
      );
    }

    pushLine(
      '۴۱۱',
      'فروش نقدی و نسیه فروشگاه',
      `فروش کالا طبق فاکتور ${invoiceNumber} به ${contactName}`,
      0,
      safeSubtotal + extras
    );
    // ردیف زیرین مالیات بر ارزش افزوده بر اساس نرخ تعریف‌شده
    if (safeTax > 0) {
      const rateText = taxPercent > 0 ? ` (${taxPercent}٪)` : '';
      pushLine(
        '۲۱۲۰۱',
        `مالیات بر ارزش افزوده فروش (پرداختنی)${rateText}`,
        `مالیات بر ارزش افزوده${rateText} فاکتور فروش ${invoiceNumber}`,
        0,
        safeTax
      );
    }
  } else {
    pushLine(
      '۱۱۳۱۰۱',
      'موجودی کالا / خرید کالا',
      `خرید کالا طبق فاکتور ${invoiceNumber} از ${contactName}`,
      safeSubtotal - safeDiscount + extras,
      0
    );

    let remainingCap = totalAmount;
    for (const st of validSettlements) {
      const capped = Math.min(Math.round(st.amount), remainingCap);
      if (capped <= 0) continue;
      remainingCap -= capped;
      const acct = resolveSettlementAccountCodeName(
        st,
        'purchase',
        contactName,
        financialAccounts
      );
      const refSuffix = st.referenceNumber ? ` — پیگیری: ${st.referenceNumber}` : '';
      pushLine(
        acct.accountCode,
        acct.accountName,
        `پرداخت ${getPaymentMethodLabel(st.method)} بابت فاکتور خرید ${invoiceNumber}${refSuffix}`,
        0,
        capped
      );
    }

    if (remainingCredit > 0) {
      pushLine(
        '۲۱۱۲۰۱',
        `بستانکاران تجاری — ${contactName}`,
        `مانده نسیه فاکتور خرید ${invoiceNumber}`,
        0,
        remainingCredit
      );
    }

    // ردیف زیرین مالیات بر ارزش افزوده خرید (اعتبار مالیاتی) بر اساس نرخ تعریف‌شده
    if (safeTax > 0) {
      const rateText = taxPercent > 0 ? ` (${taxPercent}٪)` : '';
      pushLine(
        '۲۱۲۰۲',
        `مالیات بر ارزش افزوده خرید (اعتبار دریافتنی)${rateText}`,
        `مالیات بر ارزش افزوده${rateText} فاکتور خرید ${invoiceNumber}`,
        safeTax,
        0
      );
    }
  }

  const totalDebit = lines.reduce((sum, l) => sum + l.debit, 0);
  const totalCredit = lines.reduce((sum, l) => sum + l.credit, 0);

  return {
    lines,
    totalDebit,
    totalCredit,
    isBalanced: totalDebit === totalCredit && totalDebit > 0,
  };
}

export interface BuildReturnJournalParams {
  returnType: 'sale_return' | 'purchase_return';
  returnNumber: string;
  sourceInvoiceNumber: string;
  contactName: string;
  subtotal: number;
  discount: number;
  taxPercent?: number;
  taxAmount: number;
  settlementMode: 'credit_account' | 'immediate_refund';
  refundMethod?: PaymentMethod;
  financialAccountId?: string;
  financialAccounts: FinancialAccount[];
}

/**
 * Generates guaranteed-balanced double-entry journal lines for a Sales Return or Purchase Return,
 * including explicit VAT reversal rows at the bottom matching the source invoice tax rate.
 */
export function buildInvoiceReturnJournalLines(params: BuildReturnJournalParams): {
  lines: JournalEntryLine[];
  totalDebit: number;
  totalCredit: number;
  isBalanced: boolean;
} {
  const safeSubtotal = Math.max(0, Math.round(params.subtotal));
  const safeDiscount = Math.min(Math.max(0, Math.round(params.discount)), safeSubtotal);
  const safeTax = Math.max(0, Math.round(params.taxAmount));
  const netBase = safeSubtotal - safeDiscount;
  const totalAmount = netBase + safeTax;
  const rateText = params.taxPercent && params.taxPercent > 0 ? ` (${params.taxPercent}٪)` : '';

  const lines: JournalEntryLine[] = [];
  let seq = 1;
  const push = (
    accountCode: string,
    accountName: string,
    description: string,
    debit: number,
    credit: number
  ) => {
    const d = Math.round(debit);
    const c = Math.round(credit);
    if (d === 0 && c === 0) return;
    lines.push({
      id: `jel-ret-${seq++}`,
      accountCode,
      accountName,
      description,
      debit: d,
      credit: c,
    });
  };

  if (params.returnType === 'sale_return') {
    push(
      '۴۱۲',
      'برگشت از فروش و تخفیفات',
      `برگشت از فروش ${params.returnNumber} (بابت فاکتور ${params.sourceInvoiceNumber}) — ${params.contactName}`,
      netBase,
      0
    );
    if (params.settlementMode === 'immediate_refund' && params.refundMethod) {
      const acct = resolveSettlementAccountCodeName(
        {
          id: 'ret',
          method: params.refundMethod,
          amount: totalAmount,
          financialAccountId: params.financialAccountId,
        },
        'purchase',
        params.contactName,
        params.financialAccounts
      );
      push(
        acct.accountCode,
        acct.accountName,
        `استرداد وجه برگشت از فروش ${params.returnNumber} (فاکتور ${params.sourceInvoiceNumber})`,
        0,
        totalAmount
      );
    } else {
      push(
        '۱۱۲۱۰۱',
        `بدهکاران تجاری — ${params.contactName}`,
        `کسر از بدهی مشتری بابت برگشت از فروش ${params.returnNumber} (فاکتور ${params.sourceInvoiceNumber})`,
        0,
        totalAmount
      );
    }
    if (safeTax > 0) {
      push(
        '۲۱۲۰۱',
        `مالیات بر ارزش افزوده فروش (پرداختنی)${rateText}`,
        `اصلاح/برگشت مالیات بر ارزش افزوده${rateText} بابت برگشت ${params.returnNumber} (فاکتور ${params.sourceInvoiceNumber})`,
        safeTax,
        0
      );
    }
  } else {
    if (params.settlementMode === 'immediate_refund' && params.refundMethod) {
      const acct = resolveSettlementAccountCodeName(
        {
          id: 'ret',
          method: params.refundMethod,
          amount: totalAmount,
          financialAccountId: params.financialAccountId,
        },
        'sale',
        params.contactName,
        params.financialAccounts
      );
      push(
        acct.accountCode,
        acct.accountName,
        `دریافت وجه برگشت از خرید ${params.returnNumber} (فاکتور ${params.sourceInvoiceNumber})`,
        totalAmount,
        0
      );
    } else {
      push(
        '۲۱۱۲۰۱',
        `بستانکاران تجاری — ${params.contactName}`,
        `کسر از بدهی به تأمین‌کننده بابت برگشت از خرید ${params.returnNumber} (فاکتور ${params.sourceInvoiceNumber})`,
        totalAmount,
        0
      );
    }
    push(
      '۱۱۳۱۰۱',
      'موجودی کالا / برگشت از خرید',
      `برگشت از خرید ${params.returnNumber} (بابت فاکتور ${params.sourceInvoiceNumber}) — ${params.contactName}`,
      0,
      netBase
    );
    if (safeTax > 0) {
      push(
        '۲۱۲۰۲',
        `مالیات بر ارزش افزوده خرید (اعتبار دریافتنی)${rateText}`,
        `اصلاح/برگشت اعتبار مالیات بر ارزش افزوده${rateText} بابت برگشت ${params.returnNumber} (فاکتور ${params.sourceInvoiceNumber})`,
        0,
        safeTax
      );
    }
  }

  const totalDebit = lines.reduce((sum, l) => sum + l.debit, 0);
  const totalCredit = lines.reduce((sum, l) => sum + l.credit, 0);

  return {
    lines,
    totalDebit,
    totalCredit,
    isBalanced: totalDebit === totalCredit && totalDebit > 0,
  };
}

/**
 * Generates a balanced double-entry journal voucher for a standalone Receipt or Payment transaction.
 */
export function buildTransactionJournalLines(params: {
  txType: TransactionType;
  voucherNumber: string;
  contactName: string;
  amount: number;
  method: PaymentMethod;
  financialAccounts: FinancialAccount[];
  financialAccountId?: string;
  financialAccountName?: string;
  referenceNumber?: string;
  linkedInvoiceNumber?: string;
  description?: string;
}): {
  lines: JournalEntryLine[];
  totalDebit: number;
  totalCredit: number;
  isBalanced: boolean;
} {
  const amt = Math.max(0, Math.round(params.amount));
  const treasuryAcc = resolveTreasuryAccountCodeName(
    params.method,
    params.txType,
    params.contactName,
    params.financialAccounts,
    params.financialAccountId,
    params.financialAccountName
  );
  const refSuffix = params.referenceNumber ? ` (پیگیری: ${params.referenceNumber})` : '';
  const invSuffix = params.linkedInvoiceNumber ? ` — بابت فاکتور ${params.linkedInvoiceNumber}` : '';
  const detailText =
    params.description?.trim() ||
    `${params.txType === 'receipt' ? 'دریافت' : 'پرداخت'} ${getPaymentMethodLabel(params.method)}${invSuffix}${refSuffix}`;

  const lines: JournalEntryLine[] = [];
  if (amt > 0) {
    if (params.txType === 'receipt') {
      // Receipt: Debit Cash/Bank/Checks Received, Credit Accounts Receivable (Customer)
      lines.push({
        id: 'jel-tx-1',
        accountCode: treasuryAcc.accountCode,
        accountName: treasuryAcc.accountName,
        description: `دریافت ${getPaymentMethodLabel(params.method)} — سند ${params.voucherNumber}${refSuffix}`,
        debit: amt,
        credit: 0,
      });
      lines.push({
        id: 'jel-tx-2',
        accountCode: '۱۱۲۱۰۱',
        accountName: `بدهکاران تجاری — ${params.contactName}`,
        description: detailText,
        debit: 0,
        credit: amt,
      });
    } else {
      // Payment: Debit Accounts Payable (Supplier), Credit Cash/Bank/Checks Payable
      lines.push({
        id: 'jel-tx-1',
        accountCode: '۲۱۱۲۰۱',
        accountName: `بستانکاران تجاری — ${params.contactName}`,
        description: detailText,
        debit: amt,
        credit: 0,
      });
      lines.push({
        id: 'jel-tx-2',
        accountCode: treasuryAcc.accountCode,
        accountName: treasuryAcc.accountName,
        description: `پرداخت ${getPaymentMethodLabel(params.method)} — سند ${params.voucherNumber}${refSuffix}`,
        debit: 0,
        credit: amt,
      });
    }
  }

  const totalDebit = lines.reduce((sum, l) => sum + l.debit, 0);
  const totalCredit = lines.reduce((sum, l) => sum + l.credit, 0);
  return {
    lines,
    totalDebit,
    totalCredit,
    isBalanced: totalDebit === totalCredit && totalDebit > 0,
  };
}

/**
 * Generates a balanced double-entry journal voucher for check lifecycle events.
 */
export function buildCheckEventJournalLines(params: {
  check: CheckRecord;
  event: 'register' | CheckStatus;
  financialAccounts: FinancialAccount[];
}): {
  lines: JournalEntryLine[];
  totalDebit: number;
  totalCredit: number;
  isBalanced: boolean;
  description: string;
} | null {
  const { check, event, financialAccounts } = params;
  const amt = Math.max(0, Math.round(check.amount));
  if (amt <= 0) return null;

  const defaultBank =
    financialAccounts.find((a) => a.isActive && a.type !== 'cash' && a.isDefault) ??
    financialAccounts.find((a) => a.isActive && a.type !== 'cash');
  const bankCode = defaultBank?.code ?? '۱۱۱۱۰۲';
  const bankName = defaultBank?.name ?? `حساب بانکی (${check.bankName})`;

  const lines: JournalEntryLine[] = [];
  let description = '';

  if (check.type === 'received') {
    if (event === 'register' || event === 'in_hand') {
      description = `ثبت چک دریافتی شماره ${check.serialNumber} از ${check.contactName}`;
      lines.push(
        {
          id: 'jel-chk-1',
          accountCode: '۱۱۲۱۰۲',
          accountName: 'چک‌های دریافتنی نزد صندوق',
          description,
          debit: amt,
          credit: 0,
        },
        {
          id: 'jel-chk-2',
          accountCode: '۱۱۲۱۰۱',
          accountName: `بدهکاران تجاری — ${check.contactName}`,
          description,
          debit: 0,
          credit: amt,
        }
      );
    } else if (event === 'in_transit') {
      description = `واگذاری چک دریافتی ${check.serialNumber} به بانک (در جریان وصول)`;
      lines.push(
        {
          id: 'jel-chk-1',
          accountCode: '۱۱۲۱۰۳',
          accountName: 'چک‌های در جریان وصول (بین راهی)',
          description,
          debit: amt,
          credit: 0,
        },
        {
          id: 'jel-chk-2',
          accountCode: '۱۱۲۱۰۲',
          accountName: 'چک‌های دریافتنی نزد صندوق',
          description,
          debit: 0,
          credit: amt,
        }
      );
    } else if (event === 'cleared') {
      description = `وصول چک دریافتی شماره ${check.serialNumber} (${check.bankName})`;
      lines.push(
        {
          id: 'jel-chk-1',
          accountCode: bankCode,
          accountName: bankName,
          description,
          debit: amt,
          credit: 0,
        },
        {
          id: 'jel-chk-2',
          accountCode: '۱۱۲۱۰۲',
          accountName: 'چک‌های دریافتنی نزد صندوق / بین راهی',
          description,
          debit: 0,
          credit: amt,
        }
      );
    } else if (event === 'bounced') {
      description = `برگشت چک دریافتی شماره ${check.serialNumber} — بازگشت به بدهکاری ${check.contactName}`;
      lines.push(
        {
          id: 'jel-chk-1',
          accountCode: '۱۱۲۱۰۱',
          accountName: `بدهکاران تجاری — ${check.contactName}`,
          description,
          debit: amt,
          credit: 0,
        },
        {
          id: 'jel-chk-2',
          accountCode: '۱۱۲۱۰۲',
          accountName: 'چک‌های دریافتنی نزد صندوق / برگشتی',
          description,
          debit: 0,
          credit: amt,
        }
      );
    } else if (event === 'endorsed') {
      const targetName = check.endorsedTo || 'طرف‌حساب دوم';
      description = `خرج و واگذاری چک ${check.serialNumber} به ${targetName}`;
      lines.push(
        {
          id: 'jel-chk-1',
          accountCode: '۲۱۱۲۰۱',
          accountName: `بستانکاران تجاری — ${targetName}`,
          description,
          debit: amt,
          credit: 0,
        },
        {
          id: 'jel-chk-2',
          accountCode: '۱۱۲۱۰۲',
          accountName: 'چک‌های دریافتنی نزد صندوق',
          description,
          debit: 0,
          credit: amt,
        }
      );
    } else {
      return null;
    }
  } else {
    // Paid check
    if (event === 'register' || event === 'in_hand') {
      description = `صدور چک پرداختی شماره ${check.serialNumber} در وجه ${check.contactName}`;
      lines.push(
        {
          id: 'jel-chk-1',
          accountCode: '۲۱۱۲۰۱',
          accountName: `بستانکاران تجاری — ${check.contactName}`,
          description,
          debit: amt,
          credit: 0,
        },
        {
          id: 'jel-chk-2',
          accountCode: '۲۱۱۲۰۲',
          accountName: 'چک‌های پرداختنی',
          description,
          debit: 0,
          credit: amt,
        }
      );
    } else if (event === 'cleared') {
      description = `پاس شدن چک پرداختی شماره ${check.serialNumber} (${check.bankName})`;
      lines.push(
        {
          id: 'jel-chk-1',
          accountCode: '۲۱۱۲۰۲',
          accountName: 'چک‌های پرداختنی',
          description,
          debit: amt,
          credit: 0,
        },
        {
          id: 'jel-chk-2',
          accountCode: bankCode,
          accountName: bankName,
          description,
          debit: 0,
          credit: amt,
        }
      );
    } else if (event === 'bounced' || event === 'cancelled') {
      description = `${event === 'bounced' ? 'برگشت' : 'ابطال'} چک پرداختی شماره ${check.serialNumber} — ${check.contactName}`;
      lines.push(
        {
          id: 'jel-chk-1',
          accountCode: '۲۱۱۲۰۲',
          accountName: 'چک‌های پرداختنی',
          description,
          debit: amt,
          credit: 0,
        },
        {
          id: 'jel-chk-2',
          accountCode: '۲۱۱۲۰۱',
          accountName: `بستانکاران تجاری — ${check.contactName}`,
          description,
          debit: 0,
          credit: amt,
        }
      );
    } else {
      return null;
    }
  }

  const totalDebit = lines.reduce((sum, l) => sum + l.debit, 0);
  const totalCredit = lines.reduce((sum, l) => sum + l.credit, 0);
  return {
    lines,
    totalDebit,
    totalCredit,
    isBalanced: totalDebit === totalCredit && totalDebit > 0,
    description,
  };
}

/**
 * Generates a balanced double-entry journal voucher for stock adjustments / inventory counts.
 */
export function buildStockAdjustmentJournalLines(params: {
  movement: StockMovement;
}): {
  lines: JournalEntryLine[];
  totalDebit: number;
  totalCredit: number;
  isBalanced: boolean;
  description: string;
} | null {
  const { movement } = params;
  const value = Math.max(0, Math.round(Math.abs(movement.quantityDelta) * movement.unitPrice));
  if (value <= 0) return null;

  const isIn = movement.quantityDelta > 0;
  const description = `${isIn ? 'افزایش انبارگردانی' : 'کسر/ضایعات انبار'} — ${movement.productName} (${toPersianDigits(Math.abs(movement.quantityDelta))} واحد)`;

  const lines: JournalEntryLine[] = isIn
    ? [
        {
          id: 'jel-stk-1',
          accountCode: '۱۱۳۱۰۱',
          accountName: 'موجودی کالا',
          description,
          debit: value,
          credit: 0,
        },
        {
          id: 'jel-stk-2',
          accountCode: '۵۲۱۰۱',
          accountName: 'مازاد و کسری انبارگردانی (سایر درآمدها)',
          description,
          debit: 0,
          credit: value,
        },
      ]
    : [
        {
          id: 'jel-stk-1',
          accountCode: '۵۲۱۰۱',
          accountName: 'هزینه کسری و ضایعات انبار',
          description,
          debit: value,
          credit: 0,
        },
        {
          id: 'jel-stk-2',
          accountCode: '۱۱۳۱۰۱',
          accountName: 'موجودی کالا',
          description,
          debit: 0,
          credit: value,
        },
      ];

  const totalDebit = lines.reduce((sum, l) => sum + l.debit, 0);
  const totalCredit = lines.reduce((sum, l) => sum + l.credit, 0);
  return {
    lines,
    totalDebit,
    totalCredit,
    isBalanced: totalDebit === totalCredit && totalDebit > 0,
    description,
  };
}

/**
 * Generates initial accounting vouchers for existing invoices that don't yet have one
 * (used for seed data and upgrading older localStorage snapshots).
 */
export function buildVouchersForExistingInvoices(
  invoices: Invoice[],
  financialAccounts: FinancialAccount[]
): JournalVoucher[] {
  const sorted = [...invoices].sort((a, b) => a.date.localeCompare(b.date));
  return sorted.map((inv, idx) => {
    const voucherNumber = `س-${toPersianDigits(1001 + idx)}`;
    const settlements: InvoiceSettlementLine[] =
      inv.settlementLines && inv.settlementLines.length > 0
        ? inv.settlementLines
        : inv.paidAmount > 0 && inv.paymentMethod
          ? [
              {
                id: `sl-init-${inv.id}`,
                method: inv.paymentMethod,
                amount: inv.paidAmount,
                financialAccountId:
                  inv.financialAccountId ??
                  getDefaultAccountForMethod(inv.paymentMethod, financialAccounts)?.id,
                financialAccountName:
                  inv.financialAccountName ??
                  getDefaultAccountForMethod(inv.paymentMethod, financialAccounts)?.name,
              },
            ]
          : [];

    const built = buildInvoiceJournalLines({
      invoiceType: inv.type,
      invoiceNumber: inv.invoiceNumber,
      contactName: inv.contactName,
      subtotal: inv.subtotal,
      discount: inv.discount,
      taxPercent: inv.taxPercent,
      taxAmount: inv.taxAmount,
      serviceFee: inv.serviceFee,
      hourlyFee: inv.hourlyFee,
      packagingFee: inv.packagingFee,
      deliveryFee: inv.deliveryFee,
      settlementLines: settlements,
      financialAccounts,
    });

    return {
      id: `jv-seed-${inv.id}`,
      voucherNumber,
      date: inv.date,
      source: inv.type === 'sale' ? 'sale_invoice' : 'purchase_invoice',
      linkedInvoiceId: inv.id,
      linkedInvoiceNumber: inv.invoiceNumber,
      contactId: inv.contactId,
      contactName: inv.contactName,
      description:
        inv.type === 'sale'
          ? `سند اتوماتیک فاکتور فروش ${inv.invoiceNumber} — ${inv.contactName}`
          : `سند اتوماتیک فاکتور خرید ${inv.invoiceNumber} — ${inv.contactName}`,
      lines: built.lines,
      totalDebit: built.totalDebit,
      totalCredit: built.totalCredit,
      isBalanced: built.isBalanced,
      createdAt: inv.createdAt,
    };
  });
}

/**
 * Generates accounting vouchers for standalone transactions that aren't linked to an invoice
 * and don't yet have a journal voucher.
 */
export function buildVouchersForUnlinkedTransactions(
  transactions: Transaction[],
  existingVouchers: JournalVoucher[],
  financialAccounts: FinancialAccount[]
): { newVouchers: JournalVoucher[]; txLinks: Map<string, { id: string; number: string }> } {
  const txLinks = new Map<string, { id: string; number: string }>();
  const newVouchers: JournalVoucher[] = [];
  let offset = 0;

  for (const tx of transactions) {
    // Transactions created inside an invoice are already covered by the invoice's journal voucher
    if (tx.linkedInvoiceId) continue;
    const already = existingVouchers.find((v) => v.linkedTransactionId === tx.id);
    if (already) {
      txLinks.set(tx.id, { id: already.id, number: already.voucherNumber });
      continue;
    }
    const voucherId = `jv-tx-${tx.id}`;
    const voucherNumber = getNextJournalVoucherNumber(existingVouchers, offset++);
    const built = buildTransactionJournalLines({
      txType: tx.type,
      voucherNumber: tx.voucherNumber,
      contactName: tx.contactName,
      amount: tx.amount,
      method: tx.method,
      financialAccounts,
      financialAccountId: tx.financialAccountId,
      financialAccountName: tx.financialAccountName,
      referenceNumber: tx.referenceNumber,
      linkedInvoiceNumber: tx.linkedInvoiceNumber,
      description: tx.description,
    });
    if (!built.isBalanced) continue;
    const voucher: JournalVoucher = {
      id: voucherId,
      voucherNumber,
      date: tx.date,
      source: tx.type === 'receipt' ? 'receipt' : 'payment',
      linkedTransactionId: tx.id,
      linkedTransactionNumber: tx.voucherNumber,
      linkedInvoiceId: tx.linkedInvoiceId,
      linkedInvoiceNumber: tx.linkedInvoiceNumber,
      contactId: tx.contactId,
      contactName: tx.contactName,
      description:
        tx.type === 'receipt'
          ? `سند اتوماتیک دریافت وجه ${tx.voucherNumber} — ${tx.contactName}`
          : `سند اتوماتیک پرداخت وجه ${tx.voucherNumber} — ${tx.contactName}`,
      lines: built.lines,
      totalDebit: built.totalDebit,
      totalCredit: built.totalCredit,
      isBalanced: built.isBalanced,
      createdAt: tx.createdAt,
    };
    newVouchers.push(voucher);
    txLinks.set(tx.id, { id: voucher.id, number: voucher.voucherNumber });
  }

  return { newVouchers, txLinks };
}

