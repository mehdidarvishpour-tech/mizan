import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, Layers } from 'lucide-react';
import type { Product, ProductPriceBatch } from '../types/store';
import { formatJalaliDate, formatToman, toPersianDigits } from '../utils/format';
import { buildFifoBatchSplitPlan, getActivePriceBatches } from '../utils/multiPriceBatches';
import { Modal } from './Modal';

export interface MultiPriceApplySelection {
  mode: 'single' | 'fifo_split';
  selections: Array<{
    batch: ProductPriceBatch;
    quantity: number;
    salePrice: number;
    consumerPrice: number;
  }>;
}

interface MultiPriceSelectorModalProps {
  open: boolean;
  product: Product | null;
  requestedQty: number;
  initialBatchId?: string;
  onClose: () => void;
  onApply: (selection: MultiPriceApplySelection) => void;
}

export const MultiPriceSelectorModal: React.FC<MultiPriceSelectorModalProps> = ({
  open,
  product,
  requestedQty,
  initialBatchId,
  onClose,
  onApply,
}) => {
  const activeBatches = useMemo(() => getActivePriceBatches(product), [product]);
  const [selectedBatchId, setSelectedBatchId] = useState<string>('');
  const [salePriceInput, setSalePriceInput] = useState<string>('');
  const [consumerPriceInput, setConsumerPriceInput] = useState<string>('');
  const [qtyInput, setQtyInput] = useState<string>('1');

  useEffect(() => {
    if (!open || !product) return;
    const initial =
      (initialBatchId && activeBatches.find((b) => b.id === initialBatchId)) ||
      activeBatches[0];
    if (initial) {
      setSelectedBatchId(initial.id);
      setSalePriceInput(String(initial.salePrice));
      setConsumerPriceInput(String(initial.consumerPrice || initial.salePrice));
    }
    setQtyInput(String(Math.max(1, requestedQty || 1)));
  }, [open, product, initialBatchId, requestedQty, activeBatches]);

  if (!open || !product) return null;

  const selectedBatch = activeBatches.find((b) => b.id === selectedBatchId) ?? activeBatches[0];
  const parsedQty = Math.max(1, Number(qtyInput) || 1);
  const parsedSale = Math.max(0, Number(salePriceInput) || 0);
  const parsedConsumer = Math.max(0, Number(consumerPriceInput) || 0);
  const exceedsBatchQty = selectedBatch ? parsedQty > selectedBatch.remainingQty : false;
  const exceedsConsumer = parsedConsumer > 0 && parsedSale > parsedConsumer;
  const splitPlan = buildFifoBatchSplitPlan(product, parsedQty);
  const totalAvailable = activeBatches.reduce((sum, b) => sum + b.remainingQty, 0);

  const handleSelectRow = (batch: ProductPriceBatch) => {
    setSelectedBatchId(batch.id);
    setSalePriceInput(String(batch.salePrice));
    setConsumerPriceInput(String(batch.consumerPrice || batch.salePrice));
  };

  const handleConfirmSingle = () => {
    if (!selectedBatch) return;
    onApply({
      mode: 'single',
      selections: [
        {
          batch: selectedBatch,
          quantity: parsedQty,
          salePrice: parsedSale,
          consumerPrice: parsedConsumer,
        },
      ],
    });
  };

  const handleConfirmFifoSplit = () => {
    if (splitPlan.length === 0) return;
    onApply({
      mode: 'fifo_split',
      selections: splitPlan.map((step) => ({
        batch: step.batch,
        quantity: step.quantity,
        salePrice: step.batch.salePrice,
        consumerPrice: step.batch.consumerPrice || step.batch.salePrice,
      })),
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="شناسایی کالای چندقیمتی — بررسی و انتخاب قیمت"
      subtitle={`${product.name} · کد: ${toPersianDigits(product.sku)} · کل موجودی سری‌ها: ${toPersianDigits(totalAvailable)} ${product.unit}`}
      size="xl"
    >
      <div className="space-y-4">
        <div className="flex items-start gap-2.5 p-3.5 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
          <div className="space-y-1">
            <div className="font-bold">این کالا دارای {toPersianDigits(activeBatches.length)} سری موجودی با قیمت‌های متفاوت است.</div>
            <div className="text-[11px] leading-relaxed">
              لطفاً پیش از ثبت فاکتور فروش، <strong>قیمت مصرف‌کننده</strong> و <strong>قیمت فروش</strong> روی کالا را با سری‌های موجود در انبار تطبیق داده و قیمت موردنظر را انتخاب کنید.
            </div>
          </div>
        </div>

        <div className="border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-2.5 px-3 w-10">انتخاب</th>
                  <th className="py-2.5 px-3">سری / برچسب</th>
                  <th className="py-2.5 px-3">مانده قابل فروش</th>
                  <th className="py-2.5 px-3">قیمت خرید</th>
                  <th className="py-2.5 px-3">قیمت مصرف‌کننده</th>
                  <th className="py-2.5 px-3">قیمت فروش</th>
                  <th className="py-2.5 px-3">تاریخ / فاکتور خرید</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {activeBatches.map((batch) => {
                  const isSelected = selectedBatch?.id === batch.id;
                  return (
                    <tr
                      key={batch.id}
                      onClick={() => handleSelectRow(batch)}
                      className={`cursor-pointer transition-colors ${
                        isSelected ? 'bg-teal-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="py-2.5 px-3 text-center">
                        <span
                          className={`inline-flex items-center justify-center w-4 h-4 rounded-full border ${
                            isSelected
                              ? 'bg-teal-700 border-teal-700 text-white'
                              : 'border-slate-300 bg-white'
                          }`}
                        >
                          {isSelected && <Check className="w-2.5 h-2.5" />}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-nowrap">
                        {batch.label || 'سری قیمتی'}
                      </td>
                      <td className="py-2.5 px-3 font-bold text-slate-900 whitespace-nowrap">
                        {toPersianDigits(batch.remainingQty)} {product.unit}
                      </td>
                      <td className="py-2.5 px-3 text-slate-500 whitespace-nowrap">
                        {formatToman(batch.purchasePrice)}
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-amber-800 whitespace-nowrap">
                        {formatToman(batch.consumerPrice || batch.salePrice)}
                      </td>
                      <td className="py-2.5 px-3 font-bold text-teal-800 whitespace-nowrap">
                        {formatToman(batch.salePrice)}
                      </td>
                      <td className="py-2.5 px-3 text-slate-500 whitespace-nowrap">
                        {batch.purchaseDate ? formatJalaliDate(batch.purchaseDate) : '—'}
                        {batch.purchaseInvoiceNumber ? ` · ${batch.purchaseInvoiceNumber}` : ''}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Verification inputs for Consumer & Sale price */}
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-3 gap-3.5 text-xs">
          <label className="space-y-1">
            <span className="font-semibold text-slate-700">تعداد فروش ({product.unit})</span>
            <input
              type="number"
              min={1}
              value={qtyInput}
              onChange={(e) => setQtyInput(e.target.value)}
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg tabular-nums font-semibold"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-slate-700">قیمت مصرف‌کننده تأییدشده (تومان)</span>
            <input
              type="number"
              min={0}
              value={consumerPriceInput}
              onChange={(e) => setConsumerPriceInput(e.target.value)}
              className="w-full px-3 py-2 bg-white border border-amber-300 rounded-lg tabular-nums font-semibold text-amber-900"
            />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-slate-700">قیمت فروش نهایی (تومان)</span>
            <input
              type="number"
              min={0}
              value={salePriceInput}
              onChange={(e) => setSalePriceInput(e.target.value)}
              className="w-full px-3 py-2 bg-white border border-teal-400 rounded-lg tabular-nums font-bold text-teal-900"
            />
          </label>
        </div>

        {exceedsConsumer && (
          <div className="text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-3.5 py-2.5">
            هشدار کنترل قیمت: قیمت فروش ({formatToman(parsedSale)}) از قیمت مصرف‌کننده درج‌شده ({formatToman(parsedConsumer)}) بیشتر است. لطفاً پیش از تأیید بررسی فرمایید.
          </div>
        )}

        {exceedsBatchQty && selectedBatch && (
          <div className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3.5 py-2.5 space-y-2">
            <div>
              تعداد درخواستی ({toPersianDigits(parsedQty)} {product.unit}) بیشتر از مانده «{selectedBatch.label || 'سری انتخاب‌شده'}» ({toPersianDigits(selectedBatch.remainingQty)} {product.unit}) است.
            </div>
            {splitPlan.length > 1 && (
              <div className="text-[11px] text-amber-800">
                پیشنهاد تقسیم خودکار (قدیم ← جدید):{' '}
                {splitPlan
                  .map((s) => `${toPersianDigits(s.quantity)} ${product.unit} از «${s.batch.label || 'سری'}» (${formatToman(s.batch.salePrice)})`)
                  .join(' + ')}
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
          >
            انصراف
          </button>
          {exceedsBatchQty && splitPlan.length > 1 && (
            <button
              type="button"
              onClick={handleConfirmFifoSplit}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-teal-900 bg-teal-50 border border-teal-300 hover:bg-teal-100 rounded-lg"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>تقسیم خودکار بین سری قدیم و جدید</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleConfirmSingle}
            disabled={!selectedBatch}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-50"
          >
            <Check className="w-3.5 h-3.5" />
            <span>تأیید و اعمال قیمت انتخاب‌شده</span>
          </button>
        </div>
      </div>
    </Modal>
  );
};
