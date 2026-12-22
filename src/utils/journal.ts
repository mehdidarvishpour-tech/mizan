import type {
  FinancialAccount,
  Invoice,
  InvoiceSettlementLine,
  InvoiceType,
  JournalEntryLine,
  JournalVoucher,
  PaymentMethod,
} from '../types/store';
import { getPaymentMethodLabel, toPersianDigits } from './format';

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

function resolveSettlementAccountCodeName(
  line: InvoiceSettlementLine,
  invoiceType: InvoiceType,
  contactName: string,
  financialAccounts: FinancialAccount[]
): { accountCode: string; accountName: string } {
  if (line.financialAccountId) {
    const matched = financialAccounts.find((a) => a.id === line.financialAccountId);
    if (matched) {
      return { accountCode: matched.code, accountName: matched.name };
    }
  }
  switch (line.method) {
    case 'cash':
      return { accountCode: '۱۱۱۱۰۱', accountName: 'صندوق فروشگاه (نقدی)' };
    case 'pos':
      return { accountCode: '۱۱۱۱۰۲', accountName: 'بانک کارت‌خوان (پوز)' };
    case 'card_to_card':
      return { accountCode: '۱۱۱۱۰۲', accountName: 'بانک کارت‌به‌کارت' };
    case 'bank_transfer':
      return { accountCode: '۱۱۱۱۰۲', accountName: 'حساب بانکی / شبا' };
    case 'check':
      return invoiceType === 'sale'
        ? { accountCode: '۱۱۲۱۰۲', accountName: 'چک‌های دریافتنی نزد صندوق' }
        : { accountCode: '۲۱۱۲۰۲', accountName: 'چک‌های پرداختنی' };
    case 'barter':
      return invoiceType === 'sale'
        ? { accountCode: '۱۱۲۹۰۱', accountName: `حساب تهاتر و پایاپای — ${contactName}` }
        : { accountCode: '۲۱۱۹۰۱', accountName: `حساب تهاتر و پایاپای — ${contactName}` };
  }
}

export interface BuildInvoiceJournalParams {
  invoiceType: InvoiceType;
  invoiceNumber: string;
  contactName: string;
  subtotal: number;
  discount: number;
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
    // Debit side: discount + settlements + remaining receivable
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

    // Credit side: gross sales revenue + VAT
    pushLine(
      '۴۱۱',
      'فروش نقدی و نسیه فروشگاه',
      `فروش کالا طبق فاکتور ${invoiceNumber} به ${contactName}`,
      0,
      safeSubtotal + extras
    );
    if (safeTax > 0) {
      pushLine(
        '۲۱۲',
        'مالیات بر ارزش افزوده پرداختنی',
        `مالیات ارزش افزوده فاکتور فروش ${invoiceNumber}`,
        0,
        safeTax
      );
    }
  } else {
    // Purchase invoice: Debit Inventory + VAT
    pushLine(
      '۱۱۳۱۰۱',
      'موجودی کالا / خرید کالا',
      `خرید کالا طبق فاکتور ${invoiceNumber} از ${contactName}`,
      safeSubtotal - safeDiscount + extras,
      0
    );
    if (safeTax > 0) {
      pushLine(
        '۲۱۲',
        'مالیات بر ارزش افزوده خرید (اعتبار)',
        `مالیات ارزش افزوده فاکتور خرید ${invoiceNumber}`,
        safeTax,
        0
      );
    }

    // Credit side: settlements + remaining payable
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
