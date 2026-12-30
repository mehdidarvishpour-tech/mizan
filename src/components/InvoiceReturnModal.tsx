import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, RotateCcw, X } from 'lucide-react';
import type { FinancialAccount, Invoice, InvoiceReturn, PaymentMethod } from '../types/store';
import { formatToman, todayISODate, toPersianDigits } from '../utils/format';
import { useFormCrashDraft } from '../context/CrashRecoveryContext';

interface InvoiceReturnModalProps {
  open: boolean;
  invoice: Invoice | null;
  priorReturns: InvoiceReturn[];
  financialAccounts: FinancialAccount[];
  onClose: () => void;
  onSubmit: (input: {
    sourceInvoiceId: string;
    date: string;
    mode: 'full' | 'partial';
    items: Array<{ productId: string; quantity: number }>;
    settlementMode: 'credit_account' | 'immediate_refund';
    refundMethod?: PaymentMethod;
    financialAccountId?: string;
    reason?: string;
  }) => { ok: boolean; error?: string };
}

export const InvoiceReturnModal: React.FC<InvoiceReturnModalProps> = ({
  open,
  invoice,
  priorReturns,
  financialAccounts,
  onClose,
  onSubmit,
}) => {
  const [mode, setMode] = useState<'partial' | 'full'>('partial');
  const [date, setDate] = useState(todayISODate());
  const [qtyMap, setQtyMap] = useState<Record<string, string>>({});
  const [settlementMode, setSettlementMode] = useState<'credit_account' | 'immediate_refund'>('credit_account');
  const [refundMethod, setRefundMethod] = useState<PaymentMethod>('bank_transfer');
  const [financialAccountId, setFinancialAccountId] = useState('');
  const [reason, setReason] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const availableRows = useMemo(() => {
    if (!invoice) return [];
    const alreadyReturned = new Map<string, number>();
    for (const r of priorReturns) {
      if (r.sourceInvoiceId !== invoice.id) continue;
      for (const it of r.items) {
        alreadyReturned.set(it.productId, (alreadyReturned.get(it.productId) ?? 0) + it.quantity);
      }
    }
    const grouped = new Map<
      string,
      {
        productId: string;
        productName: string;
        sku: string;
        unit: string;
        unitPrice: number;
        soldQty: number;
        lineDiscTotal: number;
      }
    >();
    for (const it of invoice.items) {
      const prev = grouped.get(it.productId);
      if (prev) {
        prev.soldQty += it.quantity;
        prev.lineDiscTotal += it.lineDiscount ?? 0;
      } else {
        grouped.set(it.productId, {
          productId: it.productId,
          productName: it.productName,
          sku: it.sku,
          unit: it.unit,
          unitPrice: it.unitPrice,
          soldQty: it.quantity,
          lineDiscTotal: it.lineDiscount ?? 0,
        });
      }
    }
    return Array.from(grouped.values()).map((row) => {
      const returned = alreadyReturned.get(row.productId) ?? 0;
      const returnable = Math.max(0, Number((row.soldQty - returned).toFixed(3)));
      return { ...row, returned, returnable };
    });
  }, [invoice, priorReturns]);

  useEffect(() => {
    if (!open || !invoice) return;
    setMode('partial');
    setDate(todayISODate());
    setSettlementMode('credit_account');
    setRefundMethod(invoice.type === 'sale' ? 'cash' : 'bank_transfer');
    setFinancialAccountId(financialAccounts[0]?.id ?? '');
    setReason('');
    setErrorMsg('');
    const init: Record<string, string> = {};
    for (const row of availableRows) {
      init[row.productId] = '0';
    }
    setQtyMap(init);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, invoice?.id]);

  const returnDraftPayload = useMemo(
    () => ({
      invoiceId: invoice?.id ?? null,
      mode,
      date,
      qtyMap,
      settlementMode,
      refundMethod,
      financialAccountId,
      reason,
    }),
    [invoice?.id, mode, date, qtyMap, settlementMode, refundMethod, financialAccountId, reason]
  );

  const hasReturnInput =
    open &&
    Boolean(invoice) &&
    (reason.trim().length > 0 ||
      mode === 'full' ||
      Object.values(qtyMap).some((v) => Number(v) > 0));

  useFormCrashDraft<typeof returnDraftPayload>({
    formId: 'invoice_return_form',
    view: invoice?.type === 'purchase' ? 'purchases' : 'sales',
    label: invoice ? `فرم برگشت فاکتور ${invoice.invoiceNumber}` : 'فرم برگشت فاکتور',
    summary: reason.trim().slice(0, 30) || undefined,
    isDirty: hasReturnInput,
    data: returnDraftPayload,
    onRestore: (d) => {
      if (!d) return;
      if (d.mode) setMode(d.mode);
      if (typeof d.date === 'string') setDate(d.date);
      if (d.qtyMap && typeof d.qtyMap === 'object') setQtyMap(d.qtyMap);
      if (d.settlementMode) setSettlementMode(d.settlementMode);
      if (d.refundMethod) setRefundMethod(d.refundMethod);
      if (typeof d.financialAccountId === 'string') setFinancialAccountId(d.financialAccountId);
      if (typeof d.reason === 'string') setReason(d.reason);
    },
  });

  const previewTotals = useMemo(() => {
    if (!invoice) return { subtotal: 0, discount: 0, tax: 0, total: 0, count: 0 };
    let subtotal = 0;
    let lineDisc = 0;
    let count = 0;
    for (const row of availableRows) {
      const q =
        mode === 'full'
          ? row.returnable
          : Math.min(row.returnable, Math.max(0, Number(qtyMap[row.productId] || 0) || 0));
      if (q <= 0) continue;
      count += 1;
      subtotal += Math.round(q * row.unitPrice);
      lineDisc += row.soldQty > 0 ? Math.round((row.lineDiscTotal * q) / row.soldQty) : 0;
    }
    const ratio = invoice.subtotal > 0 ? Math.min(1, subtotal / invoice.subtotal) : 0;
    const headerDisc = Math.round(invoice.discount * ratio);
    const discount = Math.min(subtotal, Math.max(lineDisc, headerDisc));
    const base = Math.max(0, subtotal - discount);
    const tax = Math.round((base * (invoice.taxPercent || 0)) / 100);
    return { subtotal, discount, tax, total: base + tax, count };
  }, [invoice, availableRows, mode, qtyMap]);

  if (!open || !invoice) return null;

  const isSale = invoice.type === 'sale';
  const title = isSale ? 'ثبت برگشت از فروش' : 'ثبت برگشت از خرید';

  const handleConfirm = () => {
    setErrorMsg('');
    const items =
      mode === 'full'
        ? availableRows.map((r) => ({ productId: r.productId, quantity: r.returnable }))
        : availableRows
            .map((r) => ({
              productId: r.productId,
              quantity: Math.max(0, Number(qtyMap[r.productId] || 0) || 0),
            }))
            .filter((x) => x.quantity > 0);
    if (items.length === 0 || items.every((i) => i.quantity <= 0)) {
      setErrorMsg('حداقل یک قلم با تعداد برگشتی مثبت وارد کنید.');
      return;
    }
    const res = onSubmit({
      sourceInvoiceId: invoice.id,
      date,
      mode,
      items,
      settlementMode,
      refundMethod: settlementMode === 'immediate_refund' ? refundMethod : undefined,
      financialAccountId: settlementMode === 'immediate_refund' ? financialAccountId : undefined,
      reason,
    });
    if (!res.ok) {
      setErrorMsg(res.error || 'ثبت برگشت با خطا مواجه شد.');
      return;
    }
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-slate-900/55 backdrop-blur-[2px] p-3 sm:p-5"
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="bg-white border border-slate-200 rounded-2xl shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-600 text-white flex items-center justify-center">
              <RotateCcw className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                {title} — فاکتور {invoice.invoiceNumber}
              </h2>
              <p className="text-[11px] text-slate-500">
                طرف‌حساب: {invoice.contactName} · مالیات مرجع: {toPersianDigits(invoice.taxPercent)}٪
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:bg-slate-200/70 rounded-lg"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {errorMsg && (
            <div className="flex items-start gap-2 p-3 rounded-xl border border-rose-200 bg-rose-50 text-xs text-rose-800">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Mode selector */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setMode('partial')}
              className={`p-3 rounded-xl border text-right transition-colors ${
                mode === 'partial'
                  ? 'border-teal-700 bg-teal-50/70'
                  : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="text-xs font-bold text-slate-900">برگشت انتخابی (کالا به کالا)</div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                انتخاب دقیق اقلام و تعداد برگشتی از همین فاکتور
              </div>
            </button>
            <button
              type="button"
              onClick={() => setMode('full')}
              className={`p-3 rounded-xl border text-right transition-colors ${
                mode === 'full'
                  ? 'border-teal-700 bg-teal-50/70'
                  : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="text-xs font-bold text-slate-900">برگشت کامل کل فاکتور</div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                برگشت تمام مانده اقلام فاکتور با اصلاح کامل سند و مالیات
              </div>
            </button>
          </div>

          {/* Items table */}
          <div className="border border-slate-200 rounded-xl overflow-x-auto">
            <table className="w-full text-right border-collapse text-xs min-w-[540px]">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                  <th className="p-2.5">کالا</th>
                  <th className="p-2.5 w-20">مقدار فاکتور</th>
                  <th className="p-2.5 w-20">برگشت‌خورده</th>
                  <th className="p-2.5 w-20">قابل برگشت</th>
                  <th className="p-2.5 w-28">تعداد برگشتی</th>
                  <th className="p-2.5 w-28">مبلغ برگشتی</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {availableRows.map((row) => {
                  const chosen =
                    mode === 'full'
                      ? row.returnable
                      : Math.min(row.returnable, Math.max(0, Number(qtyMap[row.productId] || 0) || 0));
                  return (
                    <tr key={row.productId}>
                      <td className="p-2.5">
                        <div className="font-semibold text-slate-900">{row.productName}</div>
                        <div className="text-[10px] text-slate-400 font-mono">{row.sku}</div>
                      </td>
                      <td className="p-2.5 tabular-nums">
                        {toPersianDigits(row.soldQty)} {row.unit}
                      </td>
                      <td className="p-2.5 tabular-nums text-amber-700">
                        {toPersianDigits(row.returned)}
                      </td>
                      <td className="p-2.5 tabular-nums font-semibold text-emerald-700">
                        {toPersianDigits(row.returnable)}
                      </td>
                      <td className="p-2.5">
                        <input
                          type="number"
                          min={0}
                          max={row.returnable}
                          step="any"
                          disabled={mode === 'full' || row.returnable <= 0}
                          value={mode === 'full' ? row.returnable : qtyMap[row.productId] ?? '0'}
                          onChange={(e) =>
                            setQtyMap((prev) => ({ ...prev, [row.productId]: e.target.value }))
                          }
                          className="w-full px-2 py-1 border border-slate-300 rounded-lg tabular-nums disabled:bg-slate-100"
                        />
                      </td>
                      <td className="p-2.5 tabular-nums font-semibold text-slate-900">
                        {formatToman(Math.round(chosen * row.unitPrice))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Financial settlement & reason */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-4 rounded-xl border border-slate-200 bg-slate-50/50">
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-700">تاریخ سند برگشتی</label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-700">نحوه تسویه مالی برگشت</label>
              <select
                value={settlementMode}
                onChange={(e) =>
                  setSettlementMode(e.target.value as 'credit_account' | 'immediate_refund')
                }
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
              >
                <option value="credit_account">
                  {isSale ? 'کسر از بدهی مشتری (حساب بدهکاران)' : 'کسر از بدهی به تأمین‌کننده (بستانکاران)'}
                </option>
                <option value="immediate_refund">
                  {isSale ? 'استرداد فوری وجه به مشتری' : 'دریافت فوری وجه از تأمین‌کننده'}
                </option>
              </select>
            </div>

            {settlementMode === 'immediate_refund' && (
              <>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-700">روش پرداخت/دریافت</label>
                  <select
                    value={refundMethod}
                    onChange={(e) => setRefundMethod(e.target.value as PaymentMethod)}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="cash">نقدی (صندوق)</option>
                    <option value="bank_transfer">حواله بانکی</option>
                    <option value="card_to_card">کارت‌به‌کارت</option>
                    <option value="pos">کارت‌خوان (پوز)</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-700">حساب مالی / صندوق</label>
                  <select
                    value={financialAccountId}
                    onChange={(e) => setFinancialAccountId(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                  >
                    {financialAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            )}

            <div className="md:col-span-2 space-y-1">
              <label className="text-[11px] font-semibold text-slate-700">علت / توضیح برگشت</label>
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="مثلاً: ایراد بسته‌بندی، انصراف مشتری، مغایرت با سفارش..."
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          {/* Summary preview */}
          <div className="p-4 rounded-xl border border-amber-200 bg-amber-50/60 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div>
              <div className="text-[10px] text-amber-800">جمع اقلام برگشتی</div>
              <div className="font-bold text-slate-900 tabular-nums mt-0.5">
                {formatToman(previewTotals.subtotal)}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-amber-800">سهم تخفیف</div>
              <div className="font-bold text-slate-900 tabular-nums mt-0.5">
                {formatToman(previewTotals.discount)}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-amber-800">
                برگشت مالیات ({toPersianDigits(invoice.taxPercent)}٪)
              </div>
              <div className="font-bold text-slate-900 tabular-nums mt-0.5">
                {formatToman(previewTotals.tax)}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-amber-800">جمع کل سند اصلاحی</div>
              <div className="font-bold text-amber-950 tabular-nums mt-0.5">
                {formatToman(previewTotals.total)}
              </div>
            </div>
          </div>
          <p className="text-[11px] text-slate-500">
            با تأیید، به صورت هم‌زمان: موجودی انبار اصلاح، {isSale ? 'رسید برگشت از فروش' : 'حواله برگشت از خرید'} صادر، سند حسابداری برگشتی (همراه با ردیف برگشت مالیات در زیرین سند) ثبت و سابقه در تاریخچه فاکتور ذخیره می‌شود.
          </p>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg"
          >
            انصراف
          </button>
          <button
            type="button"
            disabled={previewTotals.count === 0}
            onClick={handleConfirm}
            className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-lg disabled:opacity-50"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>ثبت قطعی برگشت و صدور سند</span>
          </button>
        </div>
      </div>
    </div>
  );
};
