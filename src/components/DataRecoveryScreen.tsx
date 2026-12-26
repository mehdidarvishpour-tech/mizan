import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  Download,
  RotateCcw,
  ShieldAlert,
  Upload,
} from 'lucide-react';

interface DataRecoveryScreenProps {
  rawData: string;
  reason: string;
  onRestoreBackup: (jsonText: string) => boolean;
  onResetFresh: () => void;
}

export const DataRecoveryScreen: React.FC<DataRecoveryScreenProps> = ({
  rawData,
  reason,
  onRestoreBackup,
  onResetFresh,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [resetStep, setResetStep] = useState<0 | 1 | 2>(0);
  const [confirmPhrase, setConfirmPhrase] = useState('');
  const [downloadedRaw, setDownloadedRaw] = useState(false);

  const handleDownloadRaw = () => {
    const content = rawData || '';
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const stamp = new Date().toISOString().slice(0, 10);
    a.download = `mizan-raw-data-${stamp}.txt`;
    a.click();
    URL.revokeObjectURL(url);
    setDownloadedRaw(true);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setRestoreError(null);
    try {
      const text = await file.text();
      const ok = onRestoreBackup(text);
      if (!ok) {
        setRestoreError('فایل انتخاب‌شده یک نسخه پشتیبان معتبر «میزان» نیست. اطلاعات فعلی دست‌نخورده باقی ماند.');
      }
    } catch {
      setRestoreError('خطا در خواندن فایل پشتیبان. اطلاعات فعلی دست‌نخورده باقی ماند.');
    }
  };

  return (
    <div
      dir="rtl"
      className="min-h-screen bg-slate-50 flex items-center justify-center p-4 sm:p-6"
    >
      <div className="max-w-xl w-full bg-white border border-rose-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="px-6 py-5 border-b border-rose-100 bg-rose-50/70 flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-rose-100 border border-rose-200 flex items-center justify-center shrink-0">
            <ShieldAlert className="w-5 h-5 text-rose-700" />
          </div>
          <div className="space-y-1 min-w-0">
            <h1 className="text-base font-extrabold text-slate-900">
              محافظت از اطلاعات — خطا در خواندن داده‌های ذخیره‌شده
            </h1>
            <p className="text-xs text-slate-700 leading-relaxed">
              برای جلوگیری از پاک شدن یا جایگزینی اطلاعات قبلی با داده نمونه، هیچ چیزی روی حافظه
              فعلی نوشته نشده است.
            </p>
          </div>
        </div>

        <div className="p-6 space-y-5 text-xs">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-1.5">
            <div className="font-bold text-slate-800">علت شناسایی‌شده:</div>
            <p className="text-slate-600 leading-relaxed break-words">{reason}</p>
            <div className="text-[11px] text-slate-500 pt-1 tabular-nums">
              حجم داده خام محفوظ: {rawData.length.toLocaleString('fa-IR')} نویسه
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={handleDownloadRaw}
              className="flex items-center justify-center gap-2 px-4 py-3 font-bold text-teal-900 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-xl transition-colors"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>دانلود داده خام</span>
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center justify-center gap-2 px-4 py-3 font-bold text-white bg-teal-700 hover:bg-teal-800 rounded-xl transition-colors"
            >
              <Upload className="w-4 h-4 shrink-0" />
              <span>بازیابی پشتیبان</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json,text/plain"
              className="hidden"
              onChange={(e) => void handleFileChange(e)}
            />
          </div>

          {restoreError && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-rose-800 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{restoreError}</span>
            </div>
          )}

          {downloadedRaw && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-emerald-800">
              نسخه خام فعلی دانلود شد و نزد شما محفوظ است.
            </div>
          )}

          {/* Double-confirmation Start Fresh section */}
          <div className="pt-4 border-t border-slate-200 space-y-3">
            {resetStep === 0 && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-slate-500">
                  اگر فایل پشتیبان ندارید، می‌توانید با تأیید دو مرحله‌ای از نو شروع کنید.
                </span>
                <button
                  type="button"
                  onClick={() => setResetStep(1)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 font-semibold text-rose-700 bg-white hover:bg-rose-50 border border-rose-200 rounded-lg whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>شروع از نو</span>
                </button>
              </div>
            )}

            {resetStep === 1 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 space-y-3">
                <div className="font-bold text-amber-950 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>تأیید اول: آیا از حذف داده خراب فعلی مطمئن هستید؟</span>
                </div>
                <p className="text-amber-900 leading-relaxed">
                  توصیه می‌شود پیش از ادامه حتماً دکمه «دانلود داده خام» را بزنید تا امکان بازیابی
                  دستی باقی بماند.
                </p>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setResetStep(0)}
                    className="px-3.5 py-1.5 font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg"
                  >
                    انصراف
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmPhrase('');
                      setResetStep(2);
                    }}
                    className="px-3.5 py-1.5 font-bold text-white bg-amber-700 hover:bg-amber-800 rounded-lg"
                  >
                    ادامه به تأیید نهایی
                  </button>
                </div>
              </div>
            )}

            {resetStep === 2 && (
              <div className="rounded-xl border border-rose-300 bg-rose-50 p-4 space-y-3">
                <div className="font-bold text-rose-900">
                  تأیید دوم (نهایی): برای پاک‌سازی و شروع از نو، عبارت «شروع از نو» را بنویسید
                </div>
                <input
                  type="text"
                  value={confirmPhrase}
                  onChange={(e) => setConfirmPhrase(e.target.value)}
                  placeholder="شروع از نو"
                  className="w-full px-3 py-2 text-xs border border-rose-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-rose-500/20"
                />
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setResetStep(0);
                      setConfirmPhrase('');
                    }}
                    className="px-3.5 py-1.5 font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg"
                  >
                    انصراف
                  </button>
                  <button
                    type="button"
                    disabled={confirmPhrase.trim() !== 'شروع از نو'}
                    onClick={onResetFresh}
                    className="px-4 py-1.5 font-bold text-white bg-rose-700 hover:bg-rose-800 rounded-lg disabled:opacity-40"
                  >
                    تأیید نهایی و شروع از نو
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
