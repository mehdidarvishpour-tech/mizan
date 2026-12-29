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
  Zap,
} from 'lucide-react';
import { toPersianDigits } from '../utils/format';

type AiProviderId = 'gemini' | 'openai' | 'anthropic' | 'openrouter' | 'custom';

interface AiProviderStatusDto {
  id: AiProviderId;
  label: string;
  envVarName: string;
  secondaryEnvVar?: string;
  configured: boolean;
  maskedPreview: string;
  model: string;
  supportsMultimodalInvoices: boolean;
  baseUrlHost?: string;
  notes: string;
}

interface AiStatusDto {
  configured: boolean;
  provider: string;
  envVarName: string;
  model: string;
  maxFileMb: number;
  supportedModes: Array<'voice' | 'photo' | 'pdf' | 'text'>;
  providers?: AiProviderStatusDto[];
}

interface ProviderTestResult {
  ok: boolean;
  provider: AiProviderId;
  providerLabel?: string;
  model?: string;
  httpStatus?: number;
  latencyMs?: number;
  message: string;
  cause?: string;
  solution?: string;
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

const MULTI_ENV_TEMPLATE = [
  'GEMINI_API_KEY="کلید_گوگل_جمینی"',
  'OPENAI_API_KEY="کلید_اوپن‌ای‌آی"',
  'ANTHROPIC_API_KEY="کلید_کلود"',
  'OPENROUTER_API_KEY="کلید_اوپن‌روتر"',
  'CUSTOM_AI_BASE_URL="https://api.example.com/v1"',
  'CUSTOM_AI_API_KEY="کلید_سرویس_سفارشی"',
].join('\n');

const FALLBACK_PROVIDERS: AiProviderStatusDto[] = [
  {
    id: 'gemini',
    label: 'Google Gemini (اصلی برنامه)',
    envVarName: 'GEMINI_API_KEY',
    configured: false,
    maskedPreview: '',
    model: 'gemini-helium',
    supportsMultimodalInvoices: true,
    notes: 'موتور فعال استخراج عکس، PDF، ویس فاکتورها و پردازش پیام‌های ربات بله.',
  },
  {
    id: 'openai',
    label: 'OpenAI (GPT)',
    envVarName: 'OPENAI_API_KEY',
    configured: false,
    maskedPreview: '',
    model: 'gpt-4o-mini',
    supportsMultimodalInvoices: true,
    notes: 'سرویس پشتیبان / جایگزین برای تحلیل متن و بررسی اتصال سازمانی.',
  },
  {
    id: 'anthropic',
    label: 'Anthropic (Claude)',
    envVarName: 'ANTHROPIC_API_KEY',
    configured: false,
    maskedPreview: '',
    model: 'claude-3-5-sonnet-latest',
    supportsMultimodalInvoices: true,
    notes: 'اتصال مستقیم سمت سرور جهت پایش کلید و آمادگی سناریوهای تحلیلی.',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter (چندمدلی)',
    envVarName: 'OPENROUTER_API_KEY',
    configured: false,
    maskedPreview: '',
    model: 'auto',
    supportsMultimodalInvoices: true,
    notes: 'درگاه یکپارچه برای دسترسی به چندین مدل زبانی و تصویری با یک کلید.',
  },
  {
    id: 'custom',
    label: 'سرویس‌دهنده سفارشی (OpenAI-Compatible)',
    envVarName: 'CUSTOM_AI_API_KEY',
    secondaryEnvVar: 'CUSTOM_AI_BASE_URL',
    configured: false,
    maskedPreview: '',
    model: 'custom-model',
    supportsMultimodalInvoices: false,
    notes: 'مناسب درگاه‌های ایرانی یا سرورهای اختصاصی سازگار با مسیر /models.',
  },
];

export const AiServicesGuidePanel: React.FC<AiServicesGuidePanelProps> = ({ onNavigate }) => {
  const [status, setStatus] = useState<AiStatusDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [testingProvider, setTestingProvider] = useState<AiProviderId | null>(null);
  const [testingAll, setTestingAll] = useState(false);
  const [resultsByProvider, setResultsByProvider] = useState<
    Partial<Record<AiProviderId, ProviderTestResult>>
  >({});

  const [copiedId, setCopiedId] = useState<string | null>(null);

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
        setStatusError(json.error || 'بررسی وضعیت سرویس‌های هوش مصنوعی ناموفق بود.');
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

  const runProviderTest = async (provider: AiProviderId): Promise<void> => {
    setTestingProvider(provider);
    try {
      const resp = await fetch('/api/ai/test', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        provider?: AiProviderId;
        providerLabel?: string;
        model?: string;
        httpStatus?: number;
        latencyMs?: number;
        message?: string;
        error?: string;
        cause?: string;
        solution?: string;
      };
      if (!resp.ok || !json.ok) {
        setResultsByProvider((prev) => ({
          ...prev,
          [provider]: {
            ok: false,
            provider,
            providerLabel: json.providerLabel,
            httpStatus: json.httpStatus ?? resp.status,
            latencyMs: json.latencyMs,
            message: json.error || 'تست اتصال به سرویس ناموفق بود.',
            cause: json.cause,
            solution: json.solution,
          },
        }));
        return;
      }
      setResultsByProvider((prev) => ({
        ...prev,
        [provider]: {
          ok: true,
          provider,
          providerLabel: json.providerLabel,
          model: json.model,
          httpStatus: json.httpStatus ?? 200,
          latencyMs: json.latencyMs,
          message: json.message || 'اتصال با موفقیت برقرار شد.',
        },
      }));
    } catch {
      setResultsByProvider((prev) => ({
        ...prev,
        [provider]: {
          ok: false,
          provider,
          message: 'ارتباط با سرور هنگام اجرای تست اتصال قطع شد.',
          cause: 'عدم پاسخ‌گویی سرور محلی یا قطع شبکه.',
          solution: 'از در دسترس بودن سرور برنامه اطمینان حاصل کرده و دوباره تست کنید.',
        },
      }));
    } finally {
      setTestingProvider(null);
    }
  };

  const handleTestAllConfigured = async () => {
    const list = status?.providers ?? FALLBACK_PROVIDERS;
    const configuredIds = list.filter((p) => p.configured).map((p) => p.id);
    const targets: AiProviderId[] = configuredIds.length > 0 ? configuredIds : ['gemini'];
    setTestingAll(true);
    try {
      for (const id of targets) {
        await runProviderTest(id);
      }
    } finally {
      setTestingAll(false);
    }
  };

  const copyText = async (value: string, id: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
    } catch {
      // Clipboard may be blocked in restricted contexts
    }
  };

  const providers = status?.providers ?? FALLBACK_PROVIDERS;
  const configuredCount = providers.filter((p) => p.configured).length;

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
              مرکز اتصال چندسرویسه APIهای هوش مصنوعی و تست حرفه‌ای
            </h2>
          </div>
          <p className="text-xs text-slate-500 leading-relaxed max-w-2xl">
            پشتیبانی از چندین سرویس‌دهنده (Google Gemini، OpenAI، Anthropic، OpenRouter و سرویس
            سفارشی). کلیدهای تنظیم‌شده در سرور فقط به‌صورت کاملاً مخفی و ستاره‌دار (
            <span className="font-mono font-semibold text-slate-700">••••••••••••</span>) نمایش
            داده می‌شوند و می‌توانید ارتباط هر سرویس را با گزارش زمان پاسخ، کد وضعیت، علت و راه‌حل
            تست کنید.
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
            onClick={() => void handleTestAllConfigured()}
            disabled={testingAll || testingProvider !== null}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors disabled:opacity-60"
          >
            {testingAll ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Zap className="w-3.5 h-3.5" />
            )}
            <span>{testingAll ? 'در حال تست سرویس‌ها...' : 'تست هم‌زمان سرویس‌های فعال'}</span>
          </button>
        </div>
      </div>

      {/* Live Status Summary */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/60 space-y-1.5">
          <div className="text-[11px] font-medium text-slate-500">سرویس‌های دارای کلید روی سرور</div>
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
          ) : (
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <CheckCircle2
                className={`w-4 h-4 shrink-0 ${configuredCount > 0 ? 'text-emerald-700' : 'text-amber-600'}`}
              />
              <span>
                {toPersianDigits(configuredCount)} از {toPersianDigits(providers.length)} سرویس
                فعال است
              </span>
            </div>
          )}
        </div>

        <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/60 space-y-1.5">
          <div className="text-[11px] font-medium text-slate-500">موتور اصلی پردازش فاکتورها</div>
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

      {/* Security Notice explaining server-side key placement */}
      <div className="rounded-xl border border-teal-200 bg-teal-50/60 p-4 flex items-start gap-3">
        <ShieldCheck className="w-5 h-5 text-teal-800 shrink-0 mt-0.5" />
        <div className="space-y-1 text-xs text-teal-950 leading-relaxed">
          <div className="font-bold">حفاظت از کلیدهای API (بدون ذخیره کلید در مرورگر)</div>
          <p>
            برای جلوگیری از سرقت یا افشای کلیدها در مرورگر، لاگ‌ها و پشتیبان‌های SQL، ورود خام کلید
            API داخل صفحه وب عمداً غیرفعال است. کلیدها فقط در{' '}
            <span className="font-mono font-semibold">Settings &gt; Secrets</span> یا فایل امن{' '}
            <span className="font-mono font-semibold">.env</span> سرور قرار می‌گیرند. پس از تنظیم،
            برنامه هرگز حتی یک کاراکتر از کلید واقعی را به مرورگر برنمی‌گرداند و فقط نشانه ثابت
            ستاره‌دار (<span className="font-mono font-semibold">••••••••••••</span>) نمایش
            می‌دهد.
          </p>
        </div>
      </div>

      {/* Section 1: Multi-Provider Cards with Masked Status & Professional Diagnostics */}
      <section className="border border-slate-200 rounded-xl overflow-hidden bg-white">
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-teal-700" />
            <h3 className="text-sm font-bold text-slate-900">
              ۱. وضعیت سرویس‌دهندگان هوش مصنوعی و تست ارتباط حرفه‌ای
            </h3>
          </div>
          <span className="text-[11px] text-slate-500">
            دارای محافظ SSRF برای آدرس‌های سفارشی
          </span>
        </div>

        <div className="divide-y divide-slate-200">
          {providers.map((p) => {
            const result = resultsByProvider[p.id];
            const isTesting = testingProvider === p.id;
            return (
              <div key={p.id} className="p-4 sm:p-5 space-y-3">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-sm font-bold text-slate-900">{p.label}</h4>
                      <span
                        className={`px-2 py-0.5 text-[11px] font-semibold rounded-md border ${
                          p.configured
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : 'bg-slate-50 text-slate-600 border-slate-200'
                        }`}
                      >
                        {p.configured ? 'تنظیم‌شده روی سرور' : 'تنظیم‌نشده'}
                      </span>
                      <span className="text-[11px] font-mono text-slate-500 bg-slate-50 border border-slate-200 px-2 py-0.5 rounded-md">
                        {p.model}
                      </span>
                      {p.baseUrlHost && (
                        <span
                          className="text-[11px] font-mono text-slate-600 bg-white border border-slate-200 px-2 py-0.5 rounded-md"
                          dir="ltr"
                        >
                          {p.baseUrlHost}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-600">{p.notes}</p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {/* Masked secret display (read-only, never reveals real characters) */}
                    <div
                      className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs"
                      dir="ltr"
                    >
                      <span className="font-mono font-semibold text-slate-700">
                        {p.envVarName}
                      </span>
                      <span className="text-slate-300">|</span>
                      {p.configured ? (
                        <span className="font-mono tracking-widest text-emerald-800 font-bold select-none">
                          {p.maskedPreview || '••••••••••••'}
                        </span>
                      ) : (
                        <span className="font-sans text-[11px] text-slate-400">خالی</span>
                      )}
                      <button
                        type="button"
                        onClick={() => void copyText(p.envVarName, `env-${p.id}`)}
                        title="کپی نام متغیر"
                        className="text-teal-700 hover:text-teal-900"
                      >
                        {copiedId === `env-${p.id}` ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>

                    {p.secondaryEnvVar && (
                      <button
                        type="button"
                        onClick={() => void copyText(p.secondaryEnvVar!, `sec-${p.id}`)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-mono font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg"
                        dir="ltr"
                      >
                        {copiedId === `sec-${p.id}` ? (
                          <Check className="w-3 h-3 text-emerald-700" />
                        ) : (
                          <Copy className="w-3 h-3 text-slate-500" />
                        )}
                        <span>{p.secondaryEnvVar}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => void runProviderTest(p.id)}
                      disabled={isTesting || testingAll}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg transition-colors disabled:opacity-60"
                    >
                      {isTesting ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Zap className="w-3.5 h-3.5" />
                      )}
                      <span>{isTesting ? 'در حال تست...' : 'تست ارتباط'}</span>
                    </button>
                  </div>
                </div>

                {/* Diagnostic Result Card */}
                {result && (
                  <div
                    className={`p-3.5 rounded-xl border text-xs space-y-1.5 ${
                      result.ok
                        ? 'border-emerald-200 bg-emerald-50/70 text-emerald-950'
                        : 'border-rose-200 bg-rose-50/70 text-rose-950'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-bold">
                        {result.ok ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                        ) : (
                          <AlertCircle className="w-4 h-4 text-rose-700 shrink-0" />
                        )}
                        <span>{result.message}</span>
                      </div>
                      <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums opacity-85">
                        {typeof result.httpStatus === 'number' && (
                          <span className="px-1.5 py-0.5 rounded bg-white/80 border border-current/15">
                            HTTP {result.httpStatus}
                          </span>
                        )}
                        {typeof result.latencyMs === 'number' && result.latencyMs > 0 && (
                          <span className="px-1.5 py-0.5 rounded bg-white/80 border border-current/15 font-sans">
                            {toPersianDigits(result.latencyMs)} میلی‌ثانیه
                          </span>
                        )}
                      </div>
                    </div>
                    {!result.ok && result.cause && (
                      <div className="text-[11px]">
                        <span className="font-semibold">علت:</span> {result.cause}
                      </div>
                    )}
                    {!result.ok && result.solution && (
                      <div className="text-[11px]">
                        <span className="font-semibold">راه‌حل پیشنهادی:</span> {result.solution}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Section 2: Where to place AI API keys */}
      <section className="border border-slate-200 rounded-xl overflow-hidden bg-white">
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center gap-2">
          <Server className="w-4 h-4 text-teal-700" />
          <h3 className="text-sm font-bold text-slate-900">
            ۲. روش ثبت امن کلیدها روی سرور (محیط ابری و نصب محلی)
          </h3>
        </div>

        <div className="p-5 grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-2.5">
            <div className="text-xs font-bold text-slate-900">
              حالت اول: اجرا در محیط ابری / پنل مدیریت Secrets
            </div>
            <ol className="space-y-1.5 text-xs text-slate-700 list-decimal list-inside leading-relaxed">
              <li>
                وارد پنل <span className="font-semibold">Settings &gt; Secrets</span> یا بخش
                Environment Variables سرور شوید.
              </li>
              <li>
                نام متغیر سرویس موردنظر را از لیست بالا کپی کنید (مثلاً{' '}
                <span className="font-mono font-semibold">GEMINI_API_KEY</span> یا{' '}
                <span className="font-mono font-semibold">OPENAI_API_KEY</span>).
              </li>
              <li>کلید دریافتی را در مقدار متغیر ذخیره کنید.</li>
              <li>
                به همین صفحه برگردید، «بررسی مجدد وضعیت» را بزنید تا مقدار به‌صورت{' '}
                <span className="font-mono font-semibold">••••••••••••</span> نمایش داده شود و سپس
                «تست ارتباط» را اجرا نمایید.
              </li>
            </ol>
          </div>

          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-900">
                حالت دوم: نصب اختصاصی روی سرور یا ویندوز (.env)
              </span>
              <button
                type="button"
                onClick={() => void copyText(MULTI_ENV_TEMPLATE, 'template')}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 hover:text-teal-900"
              >
                {copiedId === 'template' ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedId === 'template' ? 'کپی شد' : 'کپی الگو'}</span>
              </button>
            </div>
            <pre
              className="p-3 bg-slate-900 text-slate-100 rounded-lg font-mono text-[11px] overflow-x-auto leading-relaxed"
              dir="ltr"
            >
              {MULTI_ENV_TEMPLATE}
            </pre>
            <p className="text-[11px] text-slate-500">
              فایل <span className="font-mono font-semibold">.env</span> را کنار پروژه روی سرور قرار
              دهید، هرگز در گیت‌هاب منتشر نکنید و پس از ذخیره، سرویس را یک‌بار ری‌استارت نمایید.
            </p>
          </div>
        </div>
      </section>

      {/* Section 3: Step-by-step usage guide */}
      <section className="border border-slate-200 rounded-xl overflow-hidden bg-white">
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center gap-2">
          <BookOpen className="w-4 h-4 text-teal-700" />
          <h3 className="text-sm font-bold text-slate-900">
            ۳. آموزش کامل استفاده از قابلیت‌های هوش مصنوعی در برنامه
          </h3>
        </div>

        <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-4">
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
                <li>تأمین‌کننده، شماره فاکتور، مالیات، تخفیف و اقلام را تطبیق و تأیید کنید.</li>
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

          <div className="p-4 rounded-xl border border-slate-200 flex flex-col justify-between gap-3">
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-slate-900">
                <Bot className="w-4 h-4 text-teal-700" />
                <h4 className="text-xs font-bold">دریافت فاکتور از ربات بله و استخراج خودکار</h4>
              </div>
              <ol className="text-xs text-slate-600 space-y-1 list-decimal list-inside leading-relaxed">
                <li>ابتدا در بخش «ربات بله و تلگرام» توکن ربات بله را متصل و کاربر را لینک کنید.</li>
                <li>عکس یا فایل PDF فاکتور را مستقیم در چت ربات بله ارسال کنید.</li>
                <li>در صفحه «فاکتور خرید»، تب «دریافت از ربات بله» را باز کنید.</li>
                <li>روی «دریافت پیام‌های جدید بله» و سپس «استخراج و بررسی» بزنید.</li>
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

          <div className="p-4 rounded-xl border border-slate-200 flex flex-col justify-between gap-3">
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-slate-900">
                <Mic className="w-4 h-4 text-indigo-700" />
                <ImagePlus className="w-4 h-4 text-amber-700" />
                <h4 className="text-xs font-bold">ورود هوشمند با ویس (صدا) و عکس در فاکتور</h4>
              </div>
              <ol className="text-xs text-slate-600 space-y-1 list-decimal list-inside leading-relaxed">
                <li>داخل فرم صدور فاکتور فروش یا خرید، روی «ورود با ویس» یا «ورود با عکس» کلیک کنید.</li>
                <li>نام کالاها، تعداد، واحد و قیمت (در صورت نیاز) را به فارسی بیان یا تصویر آن را ارسال کنید.</li>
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

          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-2">
            <div className="flex items-center gap-2 text-slate-900">
              <Wrench className="w-4 h-4 text-slate-700" />
              <h4 className="text-xs font-bold">نکات عیب‌یابی تست اتصال</h4>
            </div>
            <ul className="text-xs text-slate-600 space-y-1.5 list-disc list-inside leading-relaxed">
              <li>
                <span className="font-semibold text-slate-800">HTTP 401 / 403:</span> کلید نامعتبر یا
                منقضی است؛ کلید جدید را در Secrets سرور ذخیره کنید.
              </li>
              <li>
                <span className="font-semibold text-slate-800">HTTP 429:</span> محدودیت سهمیه یا
                تعداد درخواست موقتی پر شده است.
              </li>
              <li>
                <span className="font-semibold text-slate-800">HTTP 503:</span> متغیر محیطی مربوط
                به آن سرویس هنوز روی سرور تعریف نشده است.
              </li>
              <li>
                <span className="font-semibold text-slate-800">سرویس سفارشی:</span> فقط دامنه‌های
                عمومی معتبر (ترجیحاً HTTPS) پذیرفته می‌شوند و آدرس‌های محلی مسدودند.
              </li>
            </ul>
          </div>
        </div>
      </section>
    </div>
  );
};
