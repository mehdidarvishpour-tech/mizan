import React, { useRef, useState } from 'react';
import { ImagePlus, Trash2, Upload } from 'lucide-react';
import { compressLogoFile } from '../utils/customLayouts';

interface StoreLogoControlProps {
  logoUrl?: string;
  showInSystem: boolean;
  onChangeLogo: (dataUrl: string | undefined) => void;
  onChangeShowInSystem: (show: boolean) => void;
  onNotify?: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const StoreLogoControl: React.FC<StoreLogoControlProps> = ({
  logoUrl,
  showInSystem,
  onChangeLogo,
  onChangeShowInSystem,
  onNotify,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handlePickFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setBusy(true);
    try {
      const dataUrl = await compressLogoFile(file);
      onChangeLogo(dataUrl);
      onNotify?.('لوگوی فروشگاه با موفقیت بارگذاری شد. برای ذخیره نهایی دکمه «ذخیره تنظیمات» را بزنید.', 'success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'بارگذاری لوگو ناموفق بود.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-20 h-16 rounded-lg border border-dashed border-slate-300 bg-white flex items-center justify-center overflow-hidden shrink-0">
            {logoUrl ? (
              <img
                src={logoUrl}
                alt="لوگوی فروشگاه"
                className="max-h-14 max-w-[74px] object-contain"
              />
            ) : (
              <ImagePlus className="w-6 h-6 text-slate-300" />
            )}
          </div>
          <div className="space-y-1">
            <div className="text-sm font-bold text-slate-900">لوگوی رسمی فروشگاه / شرکت</div>
            <p className="text-xs text-slate-500">
              این لوگو در سایدبار، صفحه ورود و روی تمام قالب‌های چاپی (فاکتور، سند، گزارش، رسید) قابل نمایش است.
            </p>
            <p className="text-[11px] text-slate-400">فرمت مجاز: PNG، JPG، WebP یا SVG (بهینه‌سازی خودکار)</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <input
            ref={inputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/svg+xml"
            onChange={(e) => void handlePickFile(e)}
            className="hidden"
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{logoUrl ? 'تعویض لوگو' : 'آپلود لوگو'}</span>
          </button>
          {logoUrl && (
            <button
              type="button"
              onClick={() => onChangeLogo(undefined)}
              className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold text-rose-700 bg-white border border-rose-200 hover:bg-rose-50 rounded-lg"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>حذف</span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="p-2 rounded-md bg-rose-50 border border-rose-200 text-rose-700 text-xs">
          {error}
        </div>
      )}

      <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer pt-1">
        <input
          type="checkbox"
          checked={showInSystem}
          onChange={(e) => onChangeShowInSystem(e.target.checked)}
          className="w-4 h-4 accent-teal-700 rounded"
        />
        <span>نمایش لوگو در محیط برنامه (منوی اصلی و صفحه ورود)</span>
      </label>
    </div>
  );
};
