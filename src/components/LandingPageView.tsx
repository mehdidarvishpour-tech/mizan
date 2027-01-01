import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import {
  DEFAULT_GITHUB_UPDATE_BRANCH,
  DEFAULT_GITHUB_UPDATE_REPO,
  type UpdateStatusResponse,
  checkGithubUpdateSmart,
  emitUpdateCheckResult,
} from '../utils/githubUpdateClient';
import { toPersianDigits } from '../utils/format';
import landingHeroImg from '../assets/images/mizan_landing_hero_1798828898752.jpg';

export interface LandingPageViewProps {
  storeName: string;
  currentVersion: string;
  lastInstalledTag: string;
  repo?: string;
  branch?: string;
  initialUpdateCheck?: UpdateStatusResponse | null;
  onEnterLogin: () => void;
  onConfirmUpdate: (result: UpdateStatusResponse) => void;
}

const CAPABILITIES = [
  {
    index: '۰۱.',
    title: 'موتور حسابداری، شبیه‌ساز و نسخه‌بندی قوانین',
    description:
      'ثبت متوازن اسناد در هر دو روش ادواری و دائمی، شبیه‌سازی قبل از ثبت قطعی، مدیریت نسخه‌های قوانین حسابداری و تاریخچه تغییرات قابل حسابرسی.',
    meta: 'دفاتر قانونی · شبیه‌ساز پیش از ثبت · کنترل تراز بدهکار و بستانکار',
    wide: true,
  },
  {
    index: '۰۲.',
    title: 'انبار و کالای چندقیمتی',
    description:
      'شناسایی موجودی با قیمت مصرف‌کننده و فروش قدیم و جدید، هشدار هوشمند هنگام صدور فاکتور و تفکیک خودکار بر اساس FIFO.',
    meta: 'چندقیمتی · سریال و تاریخ انقضا',
    wide: false,
  },
  {
    index: '۰۳.',
    title: 'خرید، فروش و صندوق آفلاین',
    description:
      'صدور سریع فاکتور ساده، فروشگاهی و رستورانی، بارکدخوان، کارت‌خوان، برگشت از فروش و صف ارسال ایمن در زمان قطع شبکه.',
    meta: 'فروش ترکیبی · صف آفلاین مطمئن',
    wide: false,
  },
  {
    index: '۰۴.',
    title: 'خزانه‌داری، چک و مغایرت‌گیری پیشرفته',
    description:
      'مدیریت کامل دریافت، پرداخت، چک‌های دریافتنی و پرداختنی، تطبیق حساب‌های کنترلی با تفصیلی مشتریان، تأمین‌کنندگان، صندوق، بانک و انبار.',
    meta: 'گزارش ۶ وضعیتی مغایرت · کنترل چک و صندوق',
    wide: true,
  },
  {
    index: '۰۵.',
    title: 'موتور مرکزی گزارش‌گیری',
    description:
      'تراز آزمایشی، دفتر روزنامه، دفتر کل، سود و زیان و گزارش‌های عملیاتی از یک موتور مشترک با صفحه‌بندی و کنترل دسترسی سمت سرور.',
    meta: 'گزارش‌های قطعی · Drill Down',
    wide: false,
  },
  {
    index: '۰۶.',
    title: 'اتصال SQL Server و راه‌اندازی انعطاف‌پذیر',
    description:
      'راه‌اندازی سریع تک‌سیستمی یا تحت شبکه روی SQL Server با اجرای خودکار روی پورت آزاد و پشتیبان‌گیری تأییدشده پیش از هر به‌روزرسانی.',
    meta: 'پشتیبانی شبکه · Migration خودکار · Checksum',
    wide: true,
  },
];

const STARTUP_STEPS = [
  {
    index: '۰۱.',
    title: 'انتخاب خودکار پورت آزاد',
    body: 'برنامه در ابتدا روی پورت ۳۰۰۰ اجرا می‌شود و در صورت اشغال بودن، به‌صورت خودکار اولین پورت آزاد بعدی را انتخاب می‌کند.',
  },
  {
    index: '۰۲.',
    title: 'صفحه بارگذاری و بررسی نسخه',
    body: 'در لحظه شروع، نسخه نصب‌شده با آخرین انتشار مخزن گیت‌هاب مقایسه می‌شود و وضعیت به‌روزرسانی به‌صورت شفاف نمایش داده می‌شود.',
  },
  {
    index: '۰۳.',
    title: 'به‌روزرسانی فقط با تأیید شما',
    body: 'هیچ تغییری بدون تأیید کاربر اعمال نمی‌شود؛ قبل از هر ارتقا، نسخه پشتیبان کامل تهیه و سلامت آن با Checksum بررسی می‌گردد.',
  },
];

export const LandingPageView: React.FC<LandingPageViewProps> = ({
  storeName,
  currentVersion,
  lastInstalledTag,
  repo,
  branch,
  initialUpdateCheck,
  onEnterLogin,
  onConfirmUpdate,
}) => {
  const effectiveRepo = repo?.trim() || DEFAULT_GITHUB_UPDATE_REPO;
  const effectiveBranch = branch?.trim() || DEFAULT_GITHUB_UPDATE_BRANCH;
  const effectiveCurrent = currentVersion.trim() || '1.0.0';
  const effectiveTag = lastInstalledTag.trim() || effectiveCurrent;

  const [heroError, setHeroError] = useState(false);
  const [updateCheck, setUpdateCheck] = useState<UpdateStatusResponse | null>(
    initialUpdateCheck ?? null
  );
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    try {
      const data = await checkGithubUpdateSmart({
        repo: effectiveRepo,
        branch: effectiveBranch,
        currentVersion: effectiveCurrent,
        lastInstalledTag: effectiveTag,
      });
      setUpdateCheck(data);
      emitUpdateCheckResult(data);
    } finally {
      setCheckingUpdate(false);
    }
  };

  const scrollToVersionSection = () => {
    document.getElementById('version-control')?.scrollIntoView({ behavior: 'smooth' });
    if (!updateCheck && !checkingUpdate) {
      void handleCheckUpdate();
    }
  };

  return (
    <div dir="rtl" className="min-h-screen bg-[#f8fafc] text-slate-900 flex flex-col">
      {/* Top Bar Contract: strictly 3 zones — Wordmark | 4 nav links | 1 primary CTA */}
      <header className="sticky top-0 z-40 bg-[#f8fafc]/95 backdrop-blur-sm border-b border-slate-200/80">
        <div className="max-w-7xl mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="text-xl font-extrabold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            میزان
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600">
            <a
              href="#capabilities"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              قابلیت‌ها
            </a>
            <a
              href="#architecture"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              موتور حسابداری
            </a>
            <a
              href="#version-control"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              نسخه و آپدیت
            </a>
            <a
              href="#startup-flow"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              اجرای هوشمند
            </a>
          </nav>

          <button
            type="button"
            onClick={onEnterLogin}
            className="px-5 py-2.5 text-xs font-bold text-white bg-teal-800 hover:bg-teal-900 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            ورود به برنامه
          </button>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* Hero Section */}
        <section className="relative bg-[#0b1818] text-white overflow-hidden">
          {!heroError ? (
            <img
              src={landingHeroImg}
              alt="میز کار حسابداری میزان با ترازوی دقیق برنجی و دفاتر مالی"
              referrerPolicy="no-referrer"
              onError={() => setHeroError(true)}
              className="absolute inset-0 w-full h-full object-cover object-left"
            />
          ) : (
            <div className="absolute inset-0 bg-gradient-to-br from-[#0e2625] via-[#0b1818] to-slate-950" />
          )}
          <div className="absolute inset-0 bg-gradient-to-l from-[#071111]/95 via-[#071111]/82 to-[#071111]/35" />

          <div className="relative z-10 max-w-7xl mx-auto px-5 sm:px-8 py-20 sm:py-28 lg:py-32">
            <div className="max-w-2xl space-y-7">
              <div className="text-xs font-medium text-amber-200/90 flex flex-wrap items-center gap-2">
                <span>{storeName || 'سامانه جامع میزان'}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">نسخه نصب‌شده {toPersianDigits(effectiveCurrent)}</span>
                <span aria-hidden="true">·</span>
                <span>مناسب دسکتاپ و موبایل</span>
              </div>

              <h1
                className="font-extrabold text-white leading-[1.28] tracking-tight text-balance"
                style={{ fontSize: 'clamp(2.1rem, 4vw, 3.35rem)' }}
              >
                حسابداری دقیق، انبارداری چندقیمتی و کنترل مالی بدون وقفه
              </h1>

              <p className="text-base sm:text-[17px] text-slate-200/90 leading-[1.85] max-w-xl">
                میزان تمام فرآیندهای خرید، فروش، خزانه‌داری، چک، انبار و صدور اسناد حسابداری را
                در یک موتور واحد با پشتیبانی کامل از روش‌های ادواری و دائمی، اتصال SQL Server و
                کار در شرایط قطعی شبکه یکپارچه می‌کند.
              </p>

              <div className="flex flex-wrap items-center gap-4 pt-2">
                <button
                  type="button"
                  onClick={onEnterLogin}
                  className="inline-flex items-center gap-2.5 px-6 py-3.5 text-sm font-bold text-[#091515] bg-amber-300 hover:bg-amber-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <span>ورود به پنل حسابداری</span>
                  <ArrowLeft className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={scrollToVersionSection}
                  className="inline-flex items-center gap-2 px-4 py-3 text-sm font-medium text-slate-100 hover:text-amber-200 underline underline-offset-8 decoration-white/25 hover:decoration-amber-200/70 transition-colors whitespace-nowrap shrink-0"
                >
                  <span>بررسی نسخه و به‌روزرسانی</span>
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Full-Width 4-Column Proof Strip */}
        <section className="bg-white border-b border-slate-200">
          <div className="max-w-7xl mx-auto px-5 sm:px-8 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-200">
            <div className="py-6 sm:px-6 first:sm:pr-0 last:sm:pl-0">
              <div className="text-lg font-extrabold text-slate-900 tabular-nums">۲ روش موجودی</div>
              <div className="text-xs text-slate-500 mt-1">ادواری و دائمی با الگوی ثبت مجزا</div>
            </div>
            <div className="py-6 sm:px-6">
              <div className="text-lg font-extrabold text-slate-900 tabular-nums">کالای چندقیمتی</div>
              <div className="text-xs text-slate-500 mt-1">تفکیک مصرف‌کننده و فروش قدیم و جدید</div>
            </div>
            <div className="py-6 sm:px-6">
              <div className="text-lg font-extrabold text-slate-900 tabular-nums">پورت ۳۰۰۰ + آزاد</div>
              <div className="text-xs text-slate-500 mt-1">انتخاب خودکار پورت جایگزین در اجرا</div>
            </div>
            <div className="py-6 sm:px-6 first:sm:pr-0 last:sm:pl-0">
              <div className="text-lg font-extrabold text-slate-900 tabular-nums">SQL + صف آفلاین</div>
              <div className="text-xs text-slate-500 mt-1">همگام‌سازی لحظه‌ای بدون از دست دادن سند</div>
            </div>
          </div>
        </section>

        {/* Core Capabilities Asymmetric Bento Grid */}
        <section id="capabilities" className="max-w-7xl mx-auto px-5 sm:px-8 py-20 sm:py-24">
          <div className="max-w-2xl space-y-3 mb-12">
            <div className="text-xs font-semibold text-teal-800">امکانات عملیاتی</div>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight text-balance">
              ساختار یکپارچه برای فروشگاه‌ها، عمده‌فروشان و تیم‌های مالی
            </h2>
            <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
              هر ماژول مستقیماً به موتور مرکزی حسابداری و گزارش‌گیری متصل است تا میان عملیات روزمره
              و دفاتر مالی هیچ اختلافی ایجاد نشود.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {CAPABILITIES.map((item) => (
              <article
                key={item.index}
                className={`${
                  item.wide ? 'md:col-span-2' : 'md:col-span-1'
                } bg-white border border-slate-200 rounded-xl p-7 flex flex-col justify-between gap-6`}
              >
                <div className="space-y-3">
                  <h3 className="text-lg font-bold text-slate-900 leading-snug">
                    <span className="text-teal-800 tabular-nums ml-2">{item.index}</span>
                    {item.title}
                  </h3>
                  <p className="text-sm text-slate-600 leading-[1.85] max-w-2xl">
                    {item.description}
                  </p>
                </div>
                <div className="text-xs text-slate-500 pt-4 border-t border-slate-100">
                  {item.meta}
                </div>
              </article>
            ))}
          </div>
        </section>

        {/* Architecture & Control Highlight */}
        <section id="architecture" className="bg-slate-900 text-slate-100 py-20">
          <div className="max-w-7xl mx-auto px-5 sm:px-8 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
            <div className="lg:col-span-5 space-y-4">
              <div className="text-xs font-semibold text-amber-200">کنترل و حسابرسی</div>
              <h2 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight leading-snug text-balance">
                هر تغییر در قوانین مالی قبل از اجرا آزمایش و ثبت می‌شود
              </h2>
              <p className="text-sm sm:text-[15px] text-slate-300 leading-[1.85]">
                از شبیه‌سازی اسناد و مقایسه روش‌های ادواری و دائمی تا کنترل مانده حساب‌های کنترلی
                با تفصیلی‌ها، میزان ابزارهای حسابرسی داخلی را در همان محیط روزمره در اختیار مدیر
                مالی قرار می‌دهد.
              </p>
            </div>

            <div className="lg:col-span-7 divide-y divide-white/10 border-y border-white/10">
              <div className="py-5 flex flex-col sm:flex-row sm:items-baseline justify-between gap-2">
                <div className="text-sm font-bold text-white">تراز قطعی بدهکار و بستانکار</div>
                <div className="text-xs text-slate-300">
                  جلوگیری از ثبت هر سند نامتوازن در تمامی ماژول‌های متصل
                </div>
              </div>
              <div className="py-5 flex flex-col sm:flex-row sm:items-baseline justify-between gap-2">
                <div className="text-sm font-bold text-white">کنترل بچ و قیمت مصرف‌کننده</div>
                <div className="text-xs text-slate-300">
                  هشدار هوشمند چندقیمتی در فاکتور فروش و مقایسه با قیمت مصرف‌کننده
                </div>
              </div>
              <div className="py-5 flex flex-col sm:flex-row sm:items-baseline justify-between gap-2">
                <div className="text-sm font-bold text-white">پشتیبان‌گیری اجباری پیش از ارتقا</div>
                <div className="text-xs text-slate-300">
                  تولید Checksum و بررسی سلامت اطلاعات پیش و پس از هر به‌روزرسانی
                </div>
              </div>
              <div className="py-5 flex flex-col sm:flex-row sm:items-baseline justify-between gap-2">
                <div className="text-sm font-bold text-white">دسترسی نقش‌محور سمت سرور</div>
                <div className="text-xs text-slate-300">
                  کنترل مجوز مشاهده، تأیید و بازگردانی نسخه‌ها برای مدیر و حسابرس
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Live GitHub Version Check & Update Confirmation */}
        <section id="version-control" className="max-w-7xl mx-auto px-5 sm:px-8 py-20">
          <div className="bg-white border border-slate-200 rounded-2xl p-7 sm:p-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-5 space-y-4">
              <div className="text-xs font-semibold text-teal-800">کنترل نسخه و به‌روزرسانی</div>
              <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight text-balance">
                بررسی مستقیم نسخه نصب‌شده در برابر مخزن گیت‌هاب
              </h2>
              <p className="text-sm text-slate-600 leading-[1.85]">
                می‌توانید همین‌جا آخرین نسخه منتشرشده در مخزن{' '}
                <span dir="ltr" className="font-mono text-slate-900 text-xs">
                  {effectiveRepo}
                </span>{' '}
                را بررسی کنید. در صورت وجود نسخه جدید، فرآیند به‌روزرسانی تنها پس از تأیید شما آغاز
                می‌شود.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => void handleCheckUpdate()}
                  disabled={checkingUpdate}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-bold text-white bg-teal-800 hover:bg-teal-900 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  {checkingUpdate ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  <span>{checkingUpdate ? 'در حال بررسی...' : 'بررسی نسخه از گیت‌هاب'}</span>
                </button>

                <a
                  href={`https://github.com/${effectiveRepo}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 underline underline-offset-4 whitespace-nowrap shrink-0"
                >
                  <span>مشاهده مخزن</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>

            <div className="lg:col-span-7 space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="border border-slate-200 rounded-xl p-5 bg-slate-50/70">
                  <div className="text-xs text-slate-500">نسخه نصب‌شده فعلی</div>
                  <div
                    dir="ltr"
                    className="mt-1.5 text-xl font-extrabold text-slate-900 tabular-nums text-right"
                  >
                    {effectiveTag}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                    نسخه پایه برنامه: {toPersianDigits(effectiveCurrent)}
                  </div>
                </div>

                <div className="border border-slate-200 rounded-xl p-5 bg-slate-50/70">
                  <div className="text-xs text-slate-500">آخرین نسخه گیت‌هاب</div>
                  <div
                    dir="ltr"
                    className="mt-1.5 text-xl font-extrabold text-teal-800 tabular-nums text-right truncate"
                  >
                    {checkingUpdate
                      ? 'در حال بررسی...'
                      : updateCheck?.latestVersion
                        ? updateCheck.latestVersion
                        : updateCheck?.ok
                          ? effectiveTag
                          : 'هنوز بررسی نشده'}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1" dir="ltr">
                    {effectiveRepo} · {effectiveBranch}
                  </div>
                </div>
              </div>

              {updateCheck && (
                <div
                  className={`border rounded-xl p-4 space-y-3 text-xs ${
                    updateCheck.ok && updateCheck.hasUpdate
                      ? 'border-amber-300 bg-amber-50/70 text-amber-950'
                      : updateCheck.ok
                        ? 'border-emerald-200 bg-emerald-50/60 text-emerald-950'
                        : 'border-rose-200 bg-rose-50/60 text-rose-950'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    {updateCheck.ok && updateCheck.hasUpdate ? (
                      <Download className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                    ) : updateCheck.ok ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
                    )}
                    <div className="space-y-1 flex-1 min-w-0">
                      <div className="font-bold">
                        {updateCheck.ok && updateCheck.hasUpdate
                          ? `نسخه جدید (${updateCheck.latestVersion}) آماده به‌روزرسانی است`
                          : updateCheck.ok
                            ? 'برنامه روی آخرین نسخه منتشرشده قرار دارد.'
                            : 'امکان دریافت اطلاعات از گیت‌هاب وجود نداشت'}
                      </div>
                      {!updateCheck.ok && (
                        <div className="opacity-90 leading-relaxed">{updateCheck.error}</div>
                      )}
                      {updateCheck.ok &&
                        updateCheck.hasUpdate &&
                        updateCheck.changelog.length > 0 && (
                          <ul className="list-disc pr-4 space-y-1 pt-1 leading-relaxed">
                            {updateCheck.changelog.slice(0, 4).map((note, idx) => (
                              <li key={`${idx}-${note.slice(0, 12)}`}>{note}</li>
                            ))}
                          </ul>
                        )}
                    </div>
                  </div>

                  {updateCheck.ok && updateCheck.hasUpdate && (
                    <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-amber-200/80">
                      {updateCheck.htmlUrl && (
                        <a
                          href={updateCheck.htmlUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-amber-900 hover:underline whitespace-nowrap shrink-0"
                        >
                          <span>جزئیات انتشار</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => onConfirmUpdate(updateCheck)}
                        className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-teal-800 hover:bg-teal-900 rounded-lg transition-colors whitespace-nowrap shrink-0"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>تأیید و ورود به به‌روزرسانی ایمن</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Startup & Port Fallback Flow */}
        <section id="startup-flow" className="bg-white border-t border-slate-200 py-20">
          <div className="max-w-7xl mx-auto px-5 sm:px-8 space-y-10">
            <div className="max-w-2xl space-y-2">
              <div className="text-xs font-semibold text-teal-800">روند اجرا</div>
              <h2 className="text-2xl font-extrabold text-slate-900 tracking-tight">
                شروع پایدار و به‌روزرسانی کنترل‌شده
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-8 pt-2 border-t border-slate-200">
              {STARTUP_STEPS.map((step) => (
                <div key={step.index} className="space-y-2.5 pt-4">
                  <div className="text-sm font-bold text-teal-800 tabular-nums">{step.index}</div>
                  <h3 className="text-base font-bold text-slate-900">{step.title}</h3>
                  <p className="text-sm text-slate-600 leading-relaxed">{step.body}</p>
                </div>
              ))}
            </div>

            <div className="pt-8 border-t border-slate-200 flex flex-wrap items-center justify-between gap-4">
              <p className="text-sm text-slate-600">
                برای دسترسی به پیشخوان مالی، صدور فاکتور و گزارش‌های مدیریتی وارد حساب کاربری خود
                شوید.
              </p>
              <button
                type="button"
                onClick={onEnterLogin}
                className="inline-flex items-center gap-2 px-6 py-3 text-sm font-bold text-white bg-teal-800 hover:bg-teal-900 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <span>ورود به برنامه</span>
                <ArrowLeft className="w-4 h-4" />
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 bg-[#f8fafc] py-8">
        <div className="max-w-7xl mx-auto px-5 sm:px-8 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
          <div className="flex items-center gap-3">
            <span className="font-bold text-slate-900">میزان</span>
            <span aria-hidden="true">·</span>
            <span>سامانه حسابداری، انبارداری و کنترل مالی</span>
          </div>
          <div className="flex items-center gap-4">
            <span dir="ltr" className="font-mono text-slate-400">
              {effectiveRepo}
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">نسخه {toPersianDigits(effectiveCurrent)}</span>
          </div>
        </div>
      </footer>
    </div>
  );
};
