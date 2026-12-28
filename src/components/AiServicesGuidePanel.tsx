import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  FileText,
  ImagePlus,
  KeyRound,
  Loader2,
  Mic,
  RefreshCw,
  Server,
  ShieldCheck,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { toPersianDigits } from '../utils/format';

interface AiStatusDto {
  configured: boolean;
  provider: string;
  envVarName: string;
  model: string;
  maxFileMb: number;
  supportedModes: Array<'voice' | 'photo' | 'pdf' | 'text'>;
}

interface AiServicesGuidePanelProps {
  onNavigate?: (tab: 'purchases' | 'sales' | 'bot_integration') => void;
}

const MODE_LABELS: Record<'voice' | 'photo' | 'pdf' | 'text', string> = {
  voice: 'صدا (ویس)',
  photo: 'تصویر (عکس)',
  pdf: 'فایل PDF',
  text: 'متن آزاد',
};

const ENV_TEMPLATE = 'GEMINI_API_KEY="کلید_شما_اینجا"';

export const AiServicesGuidePanel: React.FC<AiServicesGuidePanelProps> = ({ onNavigate }) => {
  const [status, setStatus] = useState<AiStatusDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
    latencyMs?: number;
  } | null>(null);

  const [copiedKey, setCopiedKey] = useState<'name' | 'line' | null>(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setStatusError(null);
    try {
      const resp = await fetch('/api/ai/status', { credentials: 'include' });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        status?: AiStatusDto;
        error?: string;
      };
      if (!resp.ok || !json.ok || !json.status) {
        setStatusError(json.error || 'بررسی وضعیت سرویس هوش مصنوعی ناموفق بود.');
        setStatus(null);
        return;
      }
      setStatus(json.status);
    } catch {
      setStatusError('ارتباط با سرور برای دریافت وضعیت هوش مصنوعی برقرار نشد.');
      setStatus(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const resp = await fetch('/api/ai/test', {
        method: 'POST',
        credentials: 'include',
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        latencyMs?: number;
        error?: string;
      };
      if (!resp.ok || !json.ok) {
        setTestResult({
          ok: false,
          message: json.error || 'تست اتصال به سرویس هوش مصنوعی ناموفق بود.',
        });
        return;
      }
      setTestResult({
        ok: true,
        message: 'اتصال به سرویس هوش مصنوعی با موفقیت برقرار شد و آماده استفاده است.',
        latencyMs: json.latencyMs,
      });
    } catch {
      setTestResult({
        ok: false,
        message: 'ارتباط با سرور هنگام اجرای تست اتصال قطع شد.',
      });
    } finally {
      setTesting(false);
    }
  };

  const copyText = async (value: string, kind: 'name' | 'line') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(kind);
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Clipboard may be blocked in restricted contexts
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-200 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-teal-700 text-white flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
            <h2 className="text-base font-bold text-slate-900">
              مرکز اتصال APIهای هوش مصنوعی و راهنمای استفاده
            </h2>
          </div>
          <p className="text-xs text-slate-500 leading-relaxed max-w-2xl">
            در این بخش وضعیت اتصال سرویس هوش مصنوعی روی سرور را بررسی کنید، محل امن تنظیم متغیر{' '}
            <span className="font-mono font-semibold text-slate-700">GEMINI_API_KEY</span> را
            ببینید و آموزش گام‌به‌گام کار با ابزارهای هوشمند برنامه را مرور نمایید.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadStatus()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>بررسی مجدد وضعیت</span>
          </button>
          <button
            type="button"
            onClick={() => void handleTestConnection()}
            disabled={testing}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors disabled:opacity-60"
          >
            {testing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5" />
            )}
            <span>{testing ? 'در حال تست اتصال...' : 'تست اتصال از سمت سرور'}</span>
          </button>
        </div>
      </div>

      {/* Live Status Summary */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/60 space-y-1.5">
          <div className="text-[11px] font-medium text-slate-500">وضعیت کلید روی سرور</div>
          {loading ? (
            <div className="flex items-center gap-2 text-xs text-slate-500 pt-1">
              <Loader2 className="w-4 h-4 animate-spin text-teal-700" />
              <span>در حال بررسی...</span>
            </div>
          ) : statusError ? (
            <div className="flex items-start gap-1.5 text-xs font-medium text-amber-800">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{statusError}</span>
            </div>
          ) : status?.configured ? (
            <div className="flex items-center gap-2 text-sm font-bold text-emerald-700">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>فعال و آماده استفاده</span>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-sm font-bold text-amber-700">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>نیازمند تنظیم کلید روی سرور</span>
            </div>
          )}
        </div>

        <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/60 space-y-1.5">
          <div className="text-[11px] font-medium text-slate-500">مدل فعال و سقف فایل</div>
          <div className="text-sm font-bold text-slate-900 font-mono">
            {status?.model || 'gemini-helium'}
          </div>
          <div className="text-[11px] text-slate-500">
            حداکثر حجم فایل ارسالی: {toPersianDigits(status?.maxFileMb ?? 10)} مگابایت
          </div>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/60 space-y-1.5">
          <div className="text-[11px] font-medium text-slate-500">ورودی‌های پشتیبانی‌شده</div>
          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {(status?.supportedModes ?? ['voice', 'photo', 'pdf', 'text']).map((mode) => (
              <span
                key={mode}
                className="px-2 py-0.5 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded-md"
              >
                {MODE_LABELS[mode]}
              </span>
            ))}
          </div>
        </div>
      </div>

      {testResult && (
        <div
          className={`flex items-start gap-2.5 px-4 py-3 rounded-xl border text-xs ${
            testResult.ok
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-rose-900'
          }`}
        >
          {testResult.ok ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-700" />
          )}
          <div className="space-y-0.5">
            <div className="font-semibold">{testResult.message}</div>
            {testResult.ok && typeof testResult.latencyMs === 'number' && (
              <div className="text-[11px] opacity-80 tabular-nums">
                زمان پاسخ‌گویی سرور: {toPersianDigits(testResult.latencyMs)} میلی‌ثانیه
              </div>
            )}
          </div>
        </div>
      )}

      {/* Security Notice explaining server-side key placement */}
      <div className="rounded-xl border border-teal-200 bg-teal-50/60 p-4 flex items-start gap-3">
        <ShieldCheck className="w-5 h-5 text-teal-800 shrink-0 mt-0.5" />
        <div className="space-y-1 text-xs text-teal-950 leading-relaxed">
          <div className="font-bold">چرا کادر ورود مستقیم کلید API داخل این صفحه قرار ندارد؟</div>
          <p>
            برای امنیت حساب و جلوگیری از افشای کلیدها در مرورگر یا فایل‌های پشتیبان SQL، هیچ کلید
            هوش مصنوعی در داخل رابط کاربری یا مرورگر ذخیره نمی‌شود. کلیدها فقط در محیط امن سرور (
            <span className="font-mono font-semibold">Settings &gt; Secrets</span> یا فایل{' '}
            <span className="font-mono font-semibold">.env</span>) قرار می‌گیرند و تمام پردازش‌ها از
            طریق مسیرهای امن سمت سرور انجام می‌شوند.
          </p>
        </div>
      </div>

      {/* Section 1: Where to place AI API keys */}
      <section className="border border-slate-200 rounded-xl overflow-hidden bg-white">
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-teal-700" />
          <h3 className="text-sm font-bold text-slate-900">
            ۱. محل قرارگیری کلید API و روش فعال‌سازی روی سرور
          </h3>
        </div>

        <div className="p-5 space-y-5">
          {/* Variable card */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-900">
                  حالت اول: اجرا در محیط ابری / پنل مدیریت
                </span>
                <Server className="w-4 h-4 text-slate-500" />
              </div>
              <ol className="space-y-1.5 text-xs text-slate-700 list-decimal list-inside leading-relaxed">
                <li>
                  وارد پنل <span className="font-semibold">Settings &gt; Secrets</span> (یا بخش
                  Environment Variables هاست/سرور) شوید.
                </li>
                <li>
                  یک متغیر جدید با نام دقیق زیر ایجاد کنید:
                  <div className="mt-1.5 flex items-center justify-between gap-2 px-3 py-2 bg-white border border-slate-200 rounded-lg font-mono text-xs text-slate-900" dir="ltr">
                    <span>GEMINI_API_KEY</span>
                    <button
                      type="button"
                      onClick={() => void copyText('GEMINI_API_KEY', 'name')}
                      className="inline-flex items-center gap-1 text-[11px] font-sans font-medium text-teal-700 hover:text-teal-900"
                    >
                      {copiedKey === 'name' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedKey === 'name' ? 'کپی شد' : 'کپی'}</span>
                    </button>
                  </div>
                </li>
                <li>کلید دریافتی از Google AI Studio را در مقدار آن قرار داده و ذخیره کنید.</li>
                <li>
                  به همین صفحه برگردید و دکمه <span className="font-semibold">«تست اتصال از سمت سرور»</span> را بزنید.
                </li>
              </ol>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-900">
                  حالت دوم: نصب اختصاصی روی سرور یا ویندوز
                </span>
                <Server className="w-4 h-4 text-slate-500" />
              </div>
              <ol className="space-y-1.5 text-xs text-slate-700 list-decimal list-inside leading-relaxed">
                <li>
                  در پوشه اصلی برنامه روی سرور، فایل <span className="font-mono font-semibold">.env.example</span> را با نام{' '}
                  <span className="font-mono font-semibold">.env</span> کپی کنید.
                </li>
                <li>
                  خط زیر را در فایل <span className="font-mono font-semibold">.env</span> تکمیل کنید (فایل را هرگز در گیت‌هاب منتشر نکنید):
                  <div className="mt-1.5 flex items-center justify-between gap-2 px-3 py-2 bg-slate-900 text-slate-100 rounded-lg font-mono text-[11px]" dir="ltr">
                    <span className="truncate">{ENV_TEMPLATE}</span>
                    <button
                      type="button"
                      onClick={() => void copyText(ENV_TEMPLATE, 'line')}
                      className="inline-flex items-center gap-1 text-[11px] font-sans font-medium text-teal-300 hover:text-teal-200 shrink-0"
                    >
                      {copiedKey === 'line' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedKey === 'line' ? 'کپی شد' : 'کپی'}</span>
                    </button>
                  </div>
                </li>
                <li>سرویس سرور برنامه را یک‌بار ری‌استارت کنید تا متغیر جدید بارگذاری شود.</li>
                <li>دکمه «بررسی مجدد وضعیت» را بزنید تا حالت «فعال و آماده استفاده» نمایش داده شود.</li>
              </ol>
            </div>
          </div>

          {/* Env reference table */}
          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-right border-collapse min-w-[600px] text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                  <th className="p-3">نام متغیر سرور</th>
                  <th className="p-3">کاربرد در برنامه</th>
                  <th className="p-3">وضعیت فعلی</th>
                  <th className="p-3">الزامی؟</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                <tr>
                  <td className="p-3 font-mono font-semibold text-slate-900" dir="ltr">
                    GEMINI_API_KEY
                  </td>
                  <td className="p-3 text-slate-700">
                    خواندن عکس و PDF فاکتور تأمین‌کننده، پردازش پیام‌های تصویری/PDF ربات بله، ورود با ویس و عکس در فاکتور فروش و خرید
                  </td>
                  <td className="p-3">
                    {status?.configured ? (
                      <span className="text-emerald-700 font-semibold">تنظیم‌شده</span>
                    ) : (
                      <span className="text-amber-700 font-semibold">تنظیم‌نشده</span>
                    )}
                  </td>
                  <td className="p-3 text-slate-600">برای ابزارهای هوشمند</td>
                </tr>
                <tr>
                  <td className="p-3 font-mono font-semibold text-slate-900" dir="ltr">
                    APP_URL
                  </td>
                  <td className="p-3 text-slate-700">
                    آدرس پایه سرور جهت لینک‌ها، ارتباطات داخلی و بازگشت‌های احراز هویت (در محیط ابری خودکار تنظیم می‌شود)
                  </td>
                  <td className="p-3 text-slate-500">مدیریت‌شده توسط سرور</td>
                  <td className="p-3 text-slate-600">بله</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Section 2: Step-by-step usage guide */}
      <section className="border border-slate-200 rounded-xl overflow-hidden bg-white">
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center gap-2">
          <BookOpen className="w-4 h-4 text-teal-700" />
          <h3 className="text-sm font-bold text-slate-900">
            ۲. آموزش کامل استفاده از قابلیت‌های هوش مصنوعی در برنامه
          </h3>
        </div>

        <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Card 1 */}
          <div className="p-4 rounded-xl border border-slate-200 flex flex-col justify-between gap-3">
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-slate-900">
                <FileText className="w-4 h-4 text-teal-700" />
                <h4 className="text-xs font-bold">فاکتور خرید از عکس یا PDF تأمین‌کننده</h4>
              </div>
              <ol className="text-xs text-slate-600 space-y-1 list-decimal list-inside leading-relaxed">
                <li>به بخش «فاکتور خرید» بروید و دکمه «ثبت از عکس / PDF / بله» را بزنید.</li>
                <li>عکس واضح فاکتور کاغذی یا فایل PDF تأمین‌کننده را انتخاب کنید (حداکثر ۱۰ مگابایت).</li>
                <li>روی «استخراج اطلاعات فاکتور» بزنید و منتظر تحلیل هوشمند بمانید.</li>
                <li>تأمین‌کننده، شماره فاکتور، مالیات، تخفیف و اقلام را در کنار تصویر اصلی بررسی و تطبیق کنید.</li>
                <li>در صورت وجود کالای جدید یا فروشنده جدید، با دکمه همان ردیف بسازید و سپس «تأیید و درج در فاکتور خرید» را بزنید.</li>
              </ol>
            </div>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('purchases')}
                className="self-start inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-900"
              >
                <span>رفتن به فاکتورهای خرید</span>
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Card 2 */}
          <div className="p-4 rounded-xl border border-slate-200 flex flex-col justify-between gap-3">
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-slate-900">
                <Bot className="w-4 h-4 text-teal-700" />
                <h4 className="text-xs font-bold">دریافت فاکتور از ربات بله و استخراج خودکار</h4>
              </div>
              <ol className="text-xs text-slate-600 space-y-1 list-decimal list-inside leading-relaxed">
                <li>ابتدا در بخش «ربات بله و تلگرام» توکن ربات بله را متصل و کاربر را لینک کنید.</li>
                <li>عکس یا فایل PDF فاکتور را مستقیم در چت ربات بله ارسال کنید (در صورت نیاز توضیح کوتاه بنویسید).</li>
                <li>در صفحه «فاکتور خرید»، دکمه «ثبت از عکس / PDF / بله» و سپس تب «دریافت از ربات بله» را باز کنید.</li>
                <li>روی «دریافت پیام‌های جدید بله» و سپس «استخراج و بررسی» بزنید تا اقلام خوانده و آماده ثبت شوند.</li>
              </ol>
            </div>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('bot_integration')}
                className="self-start inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-900"
              >
                <span>رفتن به ربات بله و تلگرام</span>
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Card 3 */}
          <div className="p-4 rounded-xl border border-slate-200 flex flex-col justify-between gap-3">
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-slate-900">
                <Mic className="w-4 h-4 text-indigo-700" />
                <ImagePlus className="w-4 h-4 text-amber-700" />
                <h4 className="text-xs font-bold">ورود هوشمند با ویس (صدا) و عکس در فاکتور</h4>
              </div>
              <ol className="text-xs text-slate-600 space-y-1 list-decimal list-inside leading-relaxed">
                <li>داخل فرم صدور فاکتور فروش یا خرید، روی «ورود با ویس» یا «ورود با عکس» کلیک کنید.</li>
                <li>در حالت صوتی، نام کالاها، تعداد، واحد و قیمت (در صورت نیاز) را به فارسی بیان کنید (مثلاً: «دو کارتن نوشابه خانواده و سه تا برنج هاشمی»).</li>
                <li>در حالت تصویری، می‌توانید عکس لیست دست‌نویس، برچسب قیمت، بارکد یا خود کالا را ارسال کنید.</li>
                <li>اقلام پیشنهادی را بررسی کرده و با یک کلیک به فاکتور اضافه نمایید.</li>
              </ol>
            </div>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('sales')}
                className="self-start inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:text-teal-900"
              >
                <span>رفتن به فاکتورهای فروش</span>
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Card 4 */}
          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-2">
            <div className="flex items-center gap-2 text-slate-900">
              <Wrench className="w-4 h-4 text-slate-700" />
              <h4 className="text-xs font-bold">نکات مهم و عیب‌یابی سریع</h4>
            </div>
            <ul className="text-xs text-slate-600 space-y-1.5 list-disc list-inside leading-relaxed">
              <li>
                <span className="font-semibold text-slate-800">تبدیل ریال به تومان:</span> اگر مبالغ
                روی فاکتور صریحاً به ریال چاپ شده باشند، سیستم آن‌ها را خودکار بر ۱۰ تقسیم می‌کند؛ با
                این حال همیشه کادر «تطبیق جمع کل» را پیش از تأیید چک کنید.
              </li>
              <li>
                <span className="font-semibold text-slate-800">خطای کلید تنظیم‌نشده (۵۰۳):</span> نام
                دقیق متغیر <span className="font-mono">GEMINI_API_KEY</span> را در Secrets سرور بررسی
                و سرویس را مجدداً اجرا کنید.
              </li>
              <li>
                <span className="font-semibold text-slate-800">خطای سهمیه موقت (۴۲۹):</span> چند لحظه
                صبر کرده و دوباره تلاش کنید یا سقف مصرف کلید را در پنل ارائه‌دهنده بررسی نمایید.
              </li>
              <li>
                <span className="font-semibold text-slate-800">دقت بهتر در اسکن:</span> از نور کافی و
                تصویر مستقیم (بدون زاویه شدید) استفاده کنید و حجم فایل را زیر ۱۰ مگابایت نگه دارید.
              </li>
            </ul>
          </div>
        </div>
      </section>
    </div>
  );
};
