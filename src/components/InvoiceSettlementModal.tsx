import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Plus,
  Trash2,
} from 'lucide-react';
import type {
  InvoiceSettlementLine,
  InvoiceType,
  PaymentMethod,
} from '../types/store';
import { useStore } from '../context/StoreContext';
import {
  formatJalaliDate,
  formatToman,
  getPaymentMethodLabel,
  todayISODate,
  toPersianDigits,
} from '../utils/format';
import {
  buildInvoiceJournalLines,
  getAccountsForPaymentMethod,
  getDefaultAccountForMethod,
} from '../utils/journal';
import { Modal } from './Modal';
import { JalaliDatePicker } from './JalaliDatePicker';

export interface PendingInvoiceDraft {
  invoiceType: InvoiceType;
  date: string;
  contactId: string;
  contactName: string;
  itemCount: number;
  subtotal: number;
  discount: number;
  taxPercent: number;
  taxAmount: number;
  serviceFee?: number;
  hourlyFee?: number;
  packagingFee?: number;
  deliveryFee?: number;
  totalAmount: number;
  initialSettlementMode: 'full' | 'partial' | 'credit';
  initialPaymentMethod: PaymentMethod;
  initialPaidAmount: number;
}

interface InvoiceSettlementModalProps {
  open: boolean;
  draft: PendingInvoiceDraft | null;
  onClose: () => void;
  onConfirm: (result: {
    settlementLines: InvoiceSettlementLine[];
    primaryPaymentMethod: PaymentMethod;
    totalPaid: number;
  }) => void;
  error?: string;
}

const PRESET_METHODS: { key: PaymentMethod | 'credit'; label: string }[] = [
  { key: 'cash', label: 'نقدی' },
  { key: 'pos', label: 'کارتی (پوز)' },
  { key: 'card_to_card', label: 'کارت به کارت' },
  { key: 'credit', label: 'نسیه' },
  { key: 'barter', label: 'تهاتر' },
  { key: 'bank_transfer', label: 'واریز شبا' },
  { key: 'check', label: 'چک' },
];

export const InvoiceSettlementModal: React.FC<InvoiceSettlementModalProps> = ({
  open,
  draft,
  onClose,
  onConfirm,
  error,
}) => {
  const { state } = useStore();
  const [lines, setLines] = useState<InvoiceSettlementLine[]>([]);
  const [isCreditMode, setIsCreditMode] = useState(false);

  useEffect(() => {
    if (!open || !draft) return;
    if (draft.initialSettlementMode === 'credit' || draft.initialPaidAmount <= 0) {
      setIsCreditMode(true);
      setLines([]);
    } else {
      setIsCreditMode(false);
      const defAcct = getDefaultAccountForMethod(
        draft.initialPaymentMethod,
        state.financialAccounts
      );
      setLines([
        {
          id: `sl-${Date.now()}`,
          method: draft.initialPaymentMethod,
          amount: draft.initialPaidAmount,
          financialAccountId: defAcct?.id,
          financialAccountName: defAcct?.name,
          dueDate: draft.initialPaymentMethod === 'check' ? todayISODate() : undefined,
        },
      ]);
    }
  }, [open, draft, state.financialAccounts]);

  const totalAmount = draft?.totalAmount ?? 0;
  const totalPaid = useMemo(
    () =>
      isCreditMode
        ? 0
        : Math.min(
            totalAmount,
            lines.reduce((sum, l) => sum + Math.max(0, Math.round(l.amount || 0)), 0)
          ),
    [isCreditMode, lines, totalAmount]
  );
  const remainingCredit = Math.max(0, totalAmount - totalPaid);

  const journalPreview = useMemo(() => {
    if (!draft) return null;
    return buildInvoiceJournalLines({
      invoiceType: draft.invoiceType,
      invoiceNumber: 'جدید',
      contactName: draft.contactName,
      subtotal: draft.subtotal,
      discount: draft.discount,
      taxAmount: draft.taxAmount,
      serviceFee: draft.serviceFee,
      hourlyFee: draft.hourlyFee,
      packagingFee: draft.packagingFee,
      deliveryFee: draft.deliveryFee,
      settlementLines: isCreditMode ? [] : lines,
      financialAccounts: state.financialAccounts,
    });
  }, [draft, isCreditMode, lines, state.financialAccounts]);

  if (!draft) return null;

  const isSale = draft.invoiceType === 'sale';

  const handleApplyPreset = (key: PaymentMethod | 'credit') => {
    if (key === 'credit') {
      setIsCreditMode(true);
      setLines([]);
      return;
    }
    setIsCreditMode(false);
    const defAcct = getDefaultAccountForMethod(key, state.financialAccounts);
    setLines([
      {
        id: `sl-${Date.now()}`,
        method: key,
        amount: draft.totalAmount,
        financialAccountId: defAcct?.id,
        financialAccountName: defAcct?.name,
        dueDate: key === 'check' ? todayISODate() : undefined,
      },
    ]);
  };

  const handleAddSplitLine = () => {
    const method: PaymentMethod = 'cash';
    const defAcct = getDefaultAccountForMethod(method, state.financialAccounts);
    setIsCreditMode(false);
    setLines((prev) => [
      ...prev,
      {
        id: `sl-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        method,
        amount: remainingCredit > 0 ? remainingCredit : 0,
        financialAccountId: defAcct?.id,
        financialAccountName: defAcct?.name,
      },
    ]);
  };

  const handleChangeLineMethod = (id: string, method: PaymentMethod) => {
    const defAcct = getDefaultAccountForMethod(method, state.financialAccounts);
    setLines((prev) =>
      prev.map((l) =>
        l.id === id
          ? {
              ...l,
              method,
              financialAccountId: defAcct?.id,
              financialAccountName: defAcct?.name,
              dueDate: method === 'check' ? l.dueDate ?? todayISODate() : undefined,
            }
          : l
      )
    );
  };

  const handleChangeLineAccount = (id: string, accountId: string) => {
    const acct = state.financialAccounts.find((a) => a.id === accountId);
    setLines((prev) =>
      prev.map((l) =>
        l.id === id
          ? {
              ...l,
              financialAccountId: acct?.id,
              financialAccountName: acct?.name,
            }
          : l
      )
    );
  };

  const handleSubmit = () => {
    const validLines = isCreditMode
      ? []
      : lines
          .filter((l) => l.amount > 0)
          .map((l) => ({
            ...l,
            amount: Math.round(l.amount),
          }));

    const paidSum = validLines.reduce((sum, l) => sum + l.amount, 0);
    onConfirm({
      settlementLines: validLines,
      primaryPaymentMethod: validLines[0]?.method ?? draft.initialPaymentMethod ?? 'cash',
      totalPaid: Math.min(totalAmount, paidSum),
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isSale ? 'تأیید نحوه تسویه و صدور سند حسابداری فروش' : 'تأیید نحوه تسویه و صدور سند حسابداری خرید'}
      subtitle="حساب‌های صندوق/بانک تسویه را مشخص کنید؛ سند حسابداری دوطرفه همزمان با ذخیره فاکتور صادر می‌شود."
      size="xl"
    >
      <div className="space-y-5">
        {error && (
          <div className="p-3 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg">
            {error}
          </div>
        )}

        {/* Invoice Snapshot Strip */}
        <div className="bg-slate-50 border border-slate-200 rounded-xl grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-200">
          <div className="p-3.5">
            <div className="text-[11px] text-slate-500">{isSale ? 'خریدار' : 'فروشنده'}</div>
            <div className="mt-1 text-xs font-bold text-slate-900 truncate">{draft.contactName}</div>
          </div>
          <div className="p-3.5">
            <div className="text-[11px] text-slate-500">تاریخ فاکتور (شمسی)</div>
            <div className="mt-1 text-xs font-bold text-slate-900 tabular-nums">
              {formatJalaliDate(draft.date)}
            </div>
          </div>
          <div className="p-3.5">
            <div className="text-[11px] text-slate-500">تعداد اقلام</div>
            <div className="mt-1 text-xs font-bold text-slate-900 tabular-nums">
              {toPersianDigits(draft.itemCount)} ردیف کالا
            </div>
          </div>
          <div className="p-3.5">
            <div className="text-[11px] text-slate-500">مبلغ قابل پرداخت</div>
            <div className="mt-1 text-sm font-extrabold text-teal-800 tabular-nums">
              {formatToman(draft.totalAmount)}
            </div>
          </div>
        </div>

        {/* Quick Preset Selection */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-xs font-semibold text-slate-700">
              انتخاب سریع روش تسویه کل فاکتور:
            </span>
            <button
              type="button"
              onClick={handleAddSplitLine}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 rounded-md transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>افزودن ردیف تسویه ترکیبی</span>
            </button>
          </div>
          <div className="grid grid-cols-3 sm:grid-cols-7 gap-1.5">
            {PRESET_METHODS.map((pm) => {
              const isSelected =
                pm.key === 'credit'
                  ? isCreditMode
                  : !isCreditMode &&
                    lines.length === 1 &&
                    lines[0].method === pm.key &&
                    Math.round(lines[0].amount) === Math.round(draft.totalAmount);
              return (
                <button
                  key={pm.key}
                  type="button"
                  onClick={() => handleApplyPreset(pm.key)}
                  className={`py-2 px-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                    isSelected
                      ? 'bg-teal-700 text-white border-teal-700'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {pm.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Settlement Lines with Explicit Account Pickers */}
        {isCreditMode ? (
          <div className="p-4 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg">
            کل مبلغ فاکتور ({formatToman(draft.totalAmount)}) به‌صورت <strong>نسیه</strong> در حساب{' '}
            {isSale ? 'بدهکاران تجاری مشتری' : 'بستانکاران تجاری فروشنده'} ثبت می‌شود و هیچ وجهی
            از صندوق یا بانک جابجا نمی‌گردد.
          </div>
        ) : (
          <div className="space-y-2.5">
            {lines.map((line, idx) => {
              const eligibleAccounts = getAccountsForPaymentMethod(
                line.method,
                state.financialAccounts
              );
              const needsAccount = eligibleAccounts.length > 0;
              return (
                <div
                  key={line.id}
                  className="p-3 bg-slate-50 border border-slate-200 rounded-lg grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
                >
                  <div className="md:col-span-2">
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      روش {toPersianDigits(idx + 1)}
                    </label>
                    <select
                      value={line.method}
                      onChange={(e) =>
                        handleChangeLineMethod(line.id, e.target.value as PaymentMethod)
                      }
                      className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                    >
                      <option value="cash">نقدی</option>
                      <option value="pos">کارتی (پوز)</option>
                      <option value="card_to_card">کارت به کارت</option>
                      <option value="bank_transfer">واریز شبا</option>
                      <option value="barter">تهاتر</option>
                      <option value="check">چک</option>
                    </select>
                  </div>

                  <div className="md:col-span-4">
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      {line.method === 'cash'
                        ? 'حساب صندوق نقدی'
                        : line.method === 'pos'
                          ? 'بانک کارت‌خوان (پوز)'
                          : line.method === 'card_to_card'
                            ? 'بانک کارت‌به‌کارت'
                            : line.method === 'bank_transfer'
                              ? 'حساب بانکی'
                              : line.method === 'check'
                                ? 'شماره چک / صیادی'
                                : 'توضیح تهاتر'}
                    </label>
                    {needsAccount ? (
                      <select
                        value={line.financialAccountId ?? ''}
                        onChange={(e) => handleChangeLineAccount(line.id, e.target.value)}
                        className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                      >
                        {eligibleAccounts.map((acc) => (
                          <option key={acc.id} value={acc.id}>
                            {acc.code} — {acc.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={line.referenceNumber ?? ''}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((l) =>
                              l.id === line.id ? { ...l, referenceNumber: e.target.value } : l
                            )
                          )
                        }
                        placeholder={
                          line.method === 'check'
                            ? 'شماره سریال / صیادی...'
                            : 'شرح کالا یا حساب تهاتر...'
                        }
                        className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg tabular-nums"
                      />
                    )}
                  </div>

                  <div className="md:col-span-3">
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      مبلغ تسویه (تومان)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={draft.totalAmount}
                      value={line.amount}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((l) =>
                            l.id === line.id
                              ? { ...l, amount: Math.max(0, Number(e.target.value) || 0) }
                              : l
                          )
                        )
                      }
                      className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg tabular-nums font-semibold"
                    />
                  </div>

                  <div className="md:col-span-2">
                    {line.method === 'check' ? (
                      <>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          سررسید چک (شمسی)
                        </label>
                        <JalaliDatePicker
                          value={line.dueDate ?? todayISODate()}
                          onChange={(iso) =>
                            setLines((prev) =>
                              prev.map((l) => (l.id === line.id ? { ...l, dueDate: iso } : l))
                            )
                          }
                          compact
                          align="left"
                        />
                      </>
                    ) : (
                      <>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          شماره پیگیری
                        </label>
                        <input
                          type="text"
                          value={line.referenceNumber ?? ''}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((l) =>
                                l.id === line.id ? { ...l, referenceNumber: e.target.value } : l
                              )
                            )
                          }
                          placeholder="اختیاری"
                          className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg tabular-nums"
                        />
                      </>
                    )}
                  </div>

                  <div className="md:col-span-1 flex justify-end pb-1">
                    <button
                      type="button"
                      onClick={() => {
                        const next = lines.filter((l) => l.id !== line.id);
                        if (next.length === 0) {
                          setIsCreditMode(true);
                          setLines([]);
                        } else {
                          setLines(next);
                        }
                      }}
                      className="p-2 text-slate-400 hover:text-red-700 rounded-md hover:bg-red-50 transition-colors"
                      title="حذف ردیف تسویه"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Settlement Totals Bar */}
        <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3 bg-white border border-slate-200 rounded-lg text-xs">
          <div>
            جمع تسویه‌شده ({isCreditMode ? 'نسیه' : lines.map((l) => getPaymentMethodLabel(l.method)).join(' + ')}):{' '}
            <strong className="text-emerald-700 tabular-nums">{formatToman(totalPaid)}</strong>
          </div>
          <div>
            مانده در حساب {isSale ? 'مشتری (نسیه)' : 'فروشنده (بستانکاری)'}:{' '}
            <strong
              className={`tabular-nums ${remainingCredit > 0 ? 'text-amber-700' : 'text-slate-900'}`}
            >
              {formatToman(remainingCredit)}
            </strong>
          </div>
        </div>

        {/* Live Double-Entry Accounting Voucher Preview */}
        {journalPreview && (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-bold text-slate-800">
                پیش‌نمایش سند حسابداری دوطرفه (صدور همزمان)
              </h3>
              <span
                className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                  journalPreview.isBalanced ? 'text-emerald-700' : 'text-red-600'
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{journalPreview.isBalanced ? 'سند تراز است' : 'عدم تراز'}</span>
              </span>
            </div>

            <div className="border border-slate-200 rounded-lg overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="py-2 px-3 whitespace-nowrap">کد حساب</th>
                    <th className="py-2 px-3 whitespace-nowrap">عنوان حساب</th>
                    <th className="py-2 px-3">شرح ردیف</th>
                    <th className="py-2 px-3 text-left whitespace-nowrap">بدهکار</th>
                    <th className="py-2 px-3 text-left whitespace-nowrap">بستانکار</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {journalPreview.lines.map((row) => (
                    <tr key={row.id}>
                      <td className="py-2 px-3 text-slate-500 tabular-nums whitespace-nowrap">
                        {row.accountCode}
                      </td>
                      <td className="py-2 px-3 font-semibold text-slate-900 whitespace-nowrap">
                        {row.accountName}
                      </td>
                      <td className="py-2 px-3 text-slate-600">{row.description}</td>
                      <td className="py-2 px-3 text-left tabular-nums font-medium text-slate-900 whitespace-nowrap">
                        {row.debit > 0 ? formatToman(row.debit) : '—'}
                      </td>
                      <td className="py-2 px-3 text-left tabular-nums font-medium text-slate-900 whitespace-nowrap">
                        {row.credit > 0 ? formatToman(row.credit) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900">
                    <td colSpan={3} className="py-2 px-3">
                      جمع کل سند حسابداری
                    </td>
                    <td className="py-2 px-3 text-left tabular-nums whitespace-nowrap">
                      {formatToman(journalPreview.totalDebit)}
                    </td>
                    <td className="py-2 px-3 text-left tabular-nums whitespace-nowrap">
                      {formatToman(journalPreview.totalCredit)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )}

        {/* Actions */}
        <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
          >
            بازگشت به فاکتور
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            className="px-5 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
          >
            تأیید، ذخیره فاکتور و صدور سند حسابداری
          </button>
        </div>
      </div>
    </Modal>
  );
};
