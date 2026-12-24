import type {
  Invoice,
  InvoiceChangeLogEntry,
  InvoiceFieldDiff,
  InvoiceItem,
} from '../types/store';
import {
  formatJalaliDate,
  formatNumber,
  formatToman,
  getPaymentMethodLabel,
} from './format';

function summarizeItems(items: InvoiceItem[]): string {
  if (items.length === 0) return 'بدون قلم کالا';
  return items
    .map((it) => {
      const variants = [
        it.size ? `سایز ${it.size}` : '',
        it.color ? `رنگ ${it.color}` : '',
        it.serialNumbers?.length ? `سریال ${it.serialNumbers.join('،')}` : '',
      ]
        .filter(Boolean)
        .join(' / ');
      return `${it.productName} ×${formatNumber(it.quantity)} (${formatToman(it.unitPrice)})${
        variants ? ` [${variants}]` : ''
      }`;
    })
    .join('؛ ');
}

export function buildInvoiceCreatedLog(
  invoice: Invoice,
  operatorName: string
): InvoiceChangeLogEntry {
  return {
    id: `ialog-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    invoiceId: invoice.id,
    invoiceNumber: invoice.invoiceNumber,
    invoiceType: invoice.type,
    action: 'created',
    changedAt: new Date().toISOString(),
    changedBy: operatorName || 'کاربر سیستم',
    summary: `صدور ${invoice.type === 'sale' ? 'فاکتور فروش' : 'فاکتور خرید'} ${invoice.invoiceNumber} به مبلغ ${formatToman(invoice.totalAmount)}`,
    diffs: [
      { field: 'contactName', label: 'طرف حساب', before: '—', after: invoice.contactName },
      { field: 'totalAmount', label: 'مبلغ کل', before: '—', after: formatToman(invoice.totalAmount) },
      { field: 'paidAmount', label: 'مبلغ پرداختی', before: '—', after: formatToman(invoice.paidAmount) },
      { field: 'items', label: 'اقلام فاکتور', before: '—', after: summarizeItems(invoice.items) },
    ],
  };
}

export function computeInvoiceDiffs(before: Invoice, after: Invoice): InvoiceFieldDiff[] {
  const diffs: InvoiceFieldDiff[] = [];

  if (before.date !== after.date) {
    diffs.push({
      field: 'date',
      label: 'تاریخ فاکتور',
      before: formatJalaliDate(before.date),
      after: formatJalaliDate(after.date),
    });
  }
  if (before.contactName !== after.contactName) {
    diffs.push({
      field: 'contactName',
      label: 'طرف حساب',
      before: before.contactName,
      after: after.contactName,
    });
  }
  if (before.subtotal !== after.subtotal) {
    diffs.push({
      field: 'subtotal',
      label: 'جمع اقلام',
      before: formatToman(before.subtotal),
      after: formatToman(after.subtotal),
    });
  }
  if (before.discount !== after.discount) {
    diffs.push({
      field: 'discount',
      label: 'تخفیف کل',
      before: formatToman(before.discount),
      after: formatToman(after.discount),
    });
  }
  if (before.taxPercent !== after.taxPercent || before.taxAmount !== after.taxAmount) {
    diffs.push({
      field: 'tax',
      label: 'مالیات ارزش افزوده',
      before: `${formatNumber(before.taxPercent)}٪ (${formatToman(before.taxAmount)})`,
      after: `${formatNumber(after.taxPercent)}٪ (${formatToman(after.taxAmount)})`,
    });
  }
  if (before.totalAmount !== after.totalAmount) {
    diffs.push({
      field: 'totalAmount',
      label: 'مبلغ کل نهایی',
      before: formatToman(before.totalAmount),
      after: formatToman(after.totalAmount),
    });
  }
  if (before.paidAmount !== after.paidAmount) {
    diffs.push({
      field: 'paidAmount',
      label: 'مبلغ پرداختی',
      before: formatToman(before.paidAmount),
      after: formatToman(after.paidAmount),
    });
  }
  if (before.paymentMethod !== after.paymentMethod) {
    diffs.push({
      field: 'paymentMethod',
      label: 'روش تسویه',
      before: before.paymentMethod ? getPaymentMethodLabel(before.paymentMethod) : 'نسیه',
      after: after.paymentMethod ? getPaymentMethodLabel(after.paymentMethod) : 'نسیه',
    });
  }
  if ((before.notes || '').trim() !== (after.notes || '').trim()) {
    diffs.push({
      field: 'notes',
      label: 'توضیحات',
      before: before.notes?.trim() || '—',
      after: after.notes?.trim() || '—',
    });
  }
  const beforeItemsStr = summarizeItems(before.items);
  const afterItemsStr = summarizeItems(after.items);
  if (beforeItemsStr !== afterItemsStr) {
    diffs.push({
      field: 'items',
      label: 'اقلام فاکتور (تعداد/قیمت/ویژگی)',
      before: beforeItemsStr,
      after: afterItemsStr,
    });
  }
  const beforeAtt = before.attachments?.length ?? 0;
  const afterAtt = after.attachments?.length ?? 0;
  if (beforeAtt !== afterAtt) {
    diffs.push({
      field: 'attachments',
      label: 'تعداد فایل‌ها و تصاویر پیوست',
      before: `${formatNumber(beforeAtt)} فایل`,
      after: `${formatNumber(afterAtt)} فایل`,
    });
  }
  return diffs;
}

export function buildInvoiceUpdatedLog(
  before: Invoice,
  after: Invoice,
  operatorName: string
): InvoiceChangeLogEntry | null {
  const diffs = computeInvoiceDiffs(before, after);
  if (diffs.length === 0) return null;
  return {
    id: `ialog-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    invoiceId: after.id,
    invoiceNumber: after.invoiceNumber,
    invoiceType: after.type,
    action: 'updated',
    changedAt: new Date().toISOString(),
    changedBy: operatorName || 'کاربر سیستم',
    summary: `ویرایش ${formatNumber(diffs.length)} فیلد در فاکتور ${after.invoiceNumber}`,
    diffs,
  };
}

export function buildInvoiceDeletedLog(
  invoice: Invoice,
  operatorName: string
): InvoiceChangeLogEntry {
  return {
    id: `ialog-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    invoiceId: invoice.id,
    invoiceNumber: invoice.invoiceNumber,
    invoiceType: invoice.type,
    action: 'deleted',
    changedAt: new Date().toISOString(),
    changedBy: operatorName || 'کاربر سیستم',
    summary: `ابطال / حذف فاکتور ${invoice.invoiceNumber} به مبلغ ${formatToman(invoice.totalAmount)}`,
    diffs: [
      { field: 'contactName', label: 'طرف حساب', before: invoice.contactName, after: 'حذف‌شده' },
      { field: 'totalAmount', label: 'مبلغ کل', before: formatToman(invoice.totalAmount), after: '۰ تومان' },
      { field: 'items', label: 'اقلام فاکتور', before: summarizeItems(invoice.items), after: 'برگشت به انبار' },
    ],
  };
}
