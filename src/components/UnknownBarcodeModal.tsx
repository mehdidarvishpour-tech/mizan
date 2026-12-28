import React, { useEffect, useMemo, useState } from 'react';
import { Barcode, Link2, PackagePlus, Search } from 'lucide-react';
import type { Product } from '../types/store';
import { formatToman, toPersianDigits } from '../utils/format';
import { Modal } from './Modal';

function normalizeDigitsForSearch(val?: string | null): string {
  return String(val ?? '')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .trim()
    .toLowerCase();
}

interface UnknownBarcodeModalProps {
  open: boolean;
  barcode: string;
  products: Product[];
  onClose: () => void;
  onCreateNew: (barcode: string) => void;
  onAssignToProduct: (product: Product, barcode: string) => void;
}

export const UnknownBarcodeModal: React.FC<UnknownBarcodeModalProps> = ({
  open,
  barcode,
  products,
  onClose,
  onCreateNew,
  onAssignToProduct,
}) => {
  const [mode, setMode] = useState<'choice' | 'link'>('choice');
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (open) {
      setMode('choice');
      setQuery('');
    }
  }, [open, barcode]);

  const filteredProducts = useMemo(() => {
    const q = normalizeDigitsForSearch(query);
    const list = products.filter((p) => p.isActive !== false);
    if (!q) return list.slice(0, 20);
    return list
      .filter((p) => {
        const hay = [
          p.name,
          p.sku,
          p.barcode,
          p.category,
          ...(p.alternateBarcodes ?? []),
        ]
          .map((x) => normalizeDigitsForSearch(x))
          .join(' ');
        return hay.includes(q);
      })
      .slice(0, 30);
  }, [products, query]);

  const cleanBarcode = barcode.trim();

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="بارکد شناسایی نشد"
      subtitle="می‌توانید برای این بارکد کالای جدید بسازید یا آن را به بارکدهای مشابه یک کالای موجود اضافه کنید."
      size="md"
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3 px-4 py-3 bg-amber-50 border border-amber-200 rounded-xl">
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
            <Barcode className="w-4 h-4 text-amber-700 shrink-0" />
            <span>بارکد وارد / اسکن‌شده:</span>
          </div>
          <span
            dir="ltr"
            className="font-mono text-sm font-bold text-slate-900 bg-white px-2.5 py-1 rounded-md border border-amber-200 tabular-nums"
          >
            {cleanBarcode}
          </span>
        </div>

        {mode === 'choice' ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => onCreateNew(cleanBarcode)}
              className="flex flex-col items-center justify-center gap-2 p-5 text-center bg-teal-50/70 hover:bg-teal-100 border border-teal-200 hover:border-teal-400 rounded-xl transition-colors"
            >
              <div className="w-10 h-10 rounded-full bg-teal-700 text-white flex items-center justify-center">
                <PackagePlus className="w-5 h-5" />
              </div>
              <div className="text-sm font-bold text-teal-900">
                ایجاد کالای جدید
              </div>
              <div className="text-[11px] text-teal-800/80 leading-5">
                باز کردن فرم تعریف کالا با این بارکد و افزودن خودکار به فاکتور
              </div>
            </button>

            <button
              type="button"
              onClick={() => setMode('link')}
              disabled={products.length === 0}
              className="flex flex-col items-center justify-center gap-2 p-5 text-center bg-slate-50 hover:bg-slate-100 border border-slate-200 hover:border-slate-400 rounded-xl transition-colors disabled:opacity-45"
            >
              <div className="w-10 h-10 rounded-full bg-slate-800 text-white flex items-center justify-center">
                <Link2 className="w-5 h-5" />
              </div>
              <div className="text-sm font-bold text-slate-900">
                قرارگیری در بارکد کالای مشابه
              </div>
              <div className="text-[11px] text-slate-600 leading-5">
                اتصال این بارکد به یکی از کالاهای موجود و درج آن در فاکتور
              </div>
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-800">
                کالای موجود را برای افزودن این بارکد انتخاب کنید:
              </div>
              <button
                type="button"
                onClick={() => setMode('choice')}
                className="text-[11px] font-medium text-teal-700 hover:underline"
              >
                بازگشت
              </button>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="جستجوی نام، کد کالا یا گروه..."
                className="w-full pr-9 pl-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
            </div>

            <div className="max-h-64 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100 bg-white">
              {filteredProducts.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-400">
                  کالایی با این جستجو یافت نشد.
                </div>
              ) : (
                filteredProducts.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onAssignToProduct(p, cleanBarcode)}
                    className="w-full px-3 py-2.5 text-right hover:bg-teal-50/70 transition-colors flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 truncate">
                        {p.name}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums flex flex-wrap gap-x-2">
                        <span>کد: {toPersianDigits(p.sku)}</span>
                        {p.barcode && <span>· بارکد: {p.barcode}</span>}
                        <span>· موجودی: {toPersianDigits(p.stock)} {p.unit}</span>
                      </div>
                    </div>
                    <div className="text-xs font-bold text-teal-800 whitespace-nowrap tabular-nums shrink-0">
                      {formatToman(p.salePrice)}
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        )}

        <div className="flex justify-end pt-2 border-t border-slate-200">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
          >
            بستن
          </button>
        </div>
      </div>
    </Modal>
  );
};
