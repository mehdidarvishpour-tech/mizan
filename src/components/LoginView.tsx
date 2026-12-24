import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  Database,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Scale,
  ShieldCheck,
  User as UserIcon,
} from 'lucide-react';
import type { AppUser, UserGroup } from '../types/store';
import type { SqlConnectionStatus } from '../../shared/sqlSchema';
import {
  type ActiveAuthSession,
  hasUserPassword,
  setUserPassword,
  verifyUserPassword,
} from '../utils/authSession';
import { getUserGroupName } from '../utils/accessControl';
import { Modal } from './Modal';
import { SqlSetupPanel } from './SqlSetupPanel';
import loginHeroImg from '../assets/images/mizan_login_hero_1797946707898.jpg';

interface LoginViewProps {
  storeName: string;
  users: AppUser[];
  userGroups: UserGroup[];
  onAuthenticated: (session: ActiveAuthSession) => void;
}

function getPasswordStrength(password: string): {
  level: 0 | 1 | 2 | 3;
  label: string;
  barClass: string;
  textClass: string;
} {
  if (!password) {
    return { level: 0, label: '', barClass: 'bg-slate-200', textClass: 'text-slate-400' };
  }
  let score = 0;
  if (password.length >= 6) score += 1;
  if (password.length >= 10 || (/[A-Za-z]/.test(password) && /\d/.test(password))) score += 1;
  if (/[^A-Za-z0-9]/.test(password) || (/[A-Z]/.test(password) && /[a-z]/.test(password))) {
    score += 1;
  }
  if (score <= 1) {
    return {
      level: 1,
      label: 'ضعیف',
      barClass: 'bg-red-500',
      textClass: 'text-red-700',
    };
  }
  if (score === 2) {
    return {
      level: 2,
      label: 'متوسط',
      barClass: 'bg-amber-500',
      textClass: 'text-amber-700',
    };
  }
  return {
    level: 3,
    label: 'قوی',
    barClass: 'bg-teal-700',
    textClass: 'text-teal-800',
  };
}

export const LoginView: React.FC<LoginViewProps> = ({
  storeName,
  users,
  userGroups,
  onAuthenticated,
}) => {
  const activeUsers = useMemo(() => users.filter((u) => u.isActive), [users]);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [heroError, setHeroError] = useState(false);
  const [sqlModalOpen, setSqlModalOpen] = useState(false);
  const [sqlStatus, setSqlStatus] = useState<SqlConnectionStatus>({ connected: false });

  useEffect(() => {
    let cancelled = false;
    fetch('/api/sql/status', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: SqlConnectionStatus | null) => {
        if (!cancelled && data) setSqlStatus(data);
      })
      .catch(() => {
        // Ignore offline status check on login screen
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const matchedUser = useMemo(() => {
    const clean = username.trim().toLowerCase();
    if (!clean) return null;
    return activeUsers.find((u) => u.username.toLowerCase() === clean) ?? null;
  }, [activeUsers, username]);

  const needsInitialPassword = useMemo(
    () => (matchedUser ? !hasUserPassword(matchedUser.id) : false),
    [matchedUser]
  );

  const strength = useMemo(() => getPasswordStrength(password), [password]);

  const matchedRoleLabel = useMemo(
    () => (matchedUser ? getUserGroupName(matchedUser, userGroups) : ''),
    [matchedUser, userGroups]
  );

  const handleKeyModifierCheck = (e: React.KeyboardEvent<HTMLInputElement>) => {
    setCapsLockOn(e.getModifierState('CapsLock'));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!username.trim()) {
      setError('لطفاً نام کاربری خود را وارد کنید.');
      return;
    }

    if (!matchedUser) {
      setError('نام کاربری یافت نشد یا حساب کاربری توسط مدیر غیرفعال شده است.');
      return;
    }

    if (password.length < 6) {
      setError('رمز عبور باید حداقل ۶ کاراکتر باشد.');
      return;
    }

    setBusy(true);
    try {
      if (needsInitialPassword) {
        if (password !== confirmPassword) {
          setError('رمز عبور و تکرار آن یکسان نیستند.');
          return;
        }
        await setUserPassword(matchedUser.id, password);
      } else {
        const ok = await verifyUserPassword(matchedUser.id, password);
        if (!ok) {
          setError('نام کاربری یا رمز عبور اشتباه است.');
          return;
        }
      }

      onAuthenticated({
        userId: matchedUser.id,
        authMethod: 'local',
        signedInAt: new Date().toISOString(),
      });
    } catch {
      setError('خطایی در بررسی اطلاعات ورود رخ داد. لطفاً دوباره تلاش کنید.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen w-full grid lg:grid-cols-12 items-stretch bg-slate-50 text-slate-900">
      {/* Right Column (RTL Start): Refined Private Accounting Login Form */}
      <section className="lg:col-span-6 xl:col-span-5 flex flex-col justify-between bg-white px-6 sm:px-12 xl:px-16 py-8 sm:py-10 lg:border-l border-slate-200/90">
        {/* Top Wordmark Header */}
        <header className="flex items-center justify-between gap-4 pb-6 border-b border-slate-100">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
              <Scale className="w-4 h-4" />
            </div>
            <span className="text-lg font-extrabold tracking-tight text-slate-900 whitespace-nowrap">
              میزان
            </span>
          </div>
          <span className="text-xs text-slate-500 truncate max-w-[180px]">{storeName}</span>
        </header>

        {/* Main Form Area */}
        <main className="w-full max-w-[400px] mx-auto py-10 sm:py-12">
          <div className="space-y-2.5 mb-8">
            <p className="text-xs font-semibold text-teal-800">
              ورود اختصاصی کارکنان و مدیر سیستم
            </p>
            <h1 className="text-2xl sm:text-[28px] font-extrabold text-slate-950 leading-snug text-balance">
              ورود به سامانه حسابداری میزان
            </h1>
            <p className="text-[13px] text-slate-500 leading-relaxed">
              حساب‌های کاربری در این سامانه خصوصی صرفاً توسط مدیر سیستم ایجاد و مدیریت می‌شوند.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-5" noValidate>
            {/* Username Input */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="login-username"
                  className="block text-xs font-semibold text-slate-800"
                >
                  نام کاربری
                </label>
                {matchedUser && (
                  <span className="text-[11px] text-teal-800 font-medium truncate">
                    {matchedUser.fullName}
                    {matchedRoleLabel ? ` · ${matchedRoleLabel}` : ''}
                  </span>
                )}
              </div>
              <div className="relative">
                <UserIcon className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="login-username"
                  type="text"
                  autoComplete="username"
                  autoFocus
                  dir="ltr"
                  value={username}
                  onChange={(e) => {
                    setUsername(e.target.value);
                    setError(null);
                  }}
                  placeholder="admin"
                  className="w-full pr-10 pl-4 py-3 text-sm text-left bg-slate-50/70 border border-slate-300/90 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700 transition-colors"
                />
              </div>
            </div>

            {/* Password Input */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="login-password"
                  className="block text-xs font-semibold text-slate-800"
                >
                  {needsInitialPassword ? 'تعیین رمز عبور اولیه' : 'رمز عبور'}
                </label>
                {needsInitialPassword ? (
                  <span className="text-[11px] font-medium text-teal-800">
                    اولین ورود حساب
                  </span>
                ) : (
                  capsLockOn && (
                    <span className="text-[11px] font-medium text-amber-700">
                      کلید Caps Lock روشن است
                    </span>
                  )
                )}
              </div>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  dir="ltr"
                  autoComplete={needsInitialPassword ? 'new-password' : 'current-password'}
                  value={password}
                  onKeyUp={handleKeyModifierCheck}
                  onKeyDown={handleKeyModifierCheck}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    setError(null);
                  }}
                  placeholder={needsInitialPassword ? 'حداقل ۶ کاراکتر' : '••••••••'}
                  className="w-full pr-10 pl-11 py-3 text-sm text-left bg-slate-50/70 border border-slate-300/90 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700 transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute left-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700/30"
                  aria-label={showPassword ? 'مخفی کردن رمز عبور' : 'نمایش رمز عبور'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              {/* Password Strength Meter (Initial Setup Only) */}
              {needsInitialPassword && password.length > 0 && (
                <div className="pt-1 flex items-center gap-3">
                  <div className="flex-1 grid grid-cols-3 gap-1.5">
                    {[1, 2, 3].map((step) => (
                      <div
                        key={step}
                        className={`h-1 rounded-full transition-colors ${
                          strength.level >= step ? strength.barClass : 'bg-slate-200'
                        }`}
                      />
                    ))}
                  </div>
                  <span className={`text-[11px] font-medium shrink-0 ${strength.textClass}`}>
                    امنیت رمز: {strength.label}
                  </span>
                </div>
              )}
            </div>

            {/* Confirm Password on Initial Claim */}
            {needsInitialPassword && (
              <div className="space-y-1.5">
                <label
                  htmlFor="login-password-confirm"
                  className="block text-xs font-semibold text-slate-800"
                >
                  تکرار رمز عبور
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="login-password-confirm"
                    type={showPassword ? 'text' : 'password'}
                    dir="ltr"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onKeyUp={handleKeyModifierCheck}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      setError(null);
                    }}
                    placeholder="تکرار همان رمز عبور"
                    className="w-full pr-10 pl-4 py-3 text-sm text-left bg-slate-50/70 border border-slate-300/90 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700 transition-colors"
                  />
                </div>
              </div>
            )}

            {/* Error Feedback */}
            {error && (
              <div
                role="alert"
                className="flex items-start gap-2.5 text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5 leading-relaxed"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                <span>{error}</span>
              </div>
            )}

            {/* Primary Submit Button */}
            <button
              type="submit"
              disabled={busy}
              className="w-full inline-flex items-center justify-center gap-2.5 px-5 py-3.5 text-sm font-semibold text-white bg-slate-900 hover:bg-teal-800 active:bg-teal-900 rounded-lg transition-colors duration-150 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700/40"
            >
              {busy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <>
                  <span>
                    {needsInitialPassword ? 'ثبت رمز عبور و ورود' : 'ورود به فضای کاری'}
                  </span>
                  <ArrowLeft className="w-4 h-4" />
                </>
              )}
            </button>
          </form>

          {/* Subtle Admin-Provisioned Help Disclosure */}
          <div className="mt-6 pt-5 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setHelpOpen((v) => !v)}
              aria-expanded={helpOpen}
              className="w-full flex items-center justify-between gap-2 text-xs font-medium text-slate-600 hover:text-slate-900 transition-colors"
            >
              <span>راهنمای ورود و بازیابی رمز عبور</span>
              <ChevronDown
                className={`w-4 h-4 text-slate-400 transition-transform duration-200 ${
                  helpOpen ? 'rotate-180' : 'rotate-0'
                }`}
              />
            </button>
            {helpOpen && (
              <div className="mt-3 text-xs text-slate-600 leading-relaxed space-y-2">
                <p>
                  امکان ثبت‌نام عمومی در این سیستم وجود ندارد. برای دریافت نام کاربری یا بازنشانی
                  رمز عبور فراموش‌شده، با مدیر سیستم هماهنگ کنید.
                </p>
                <p className="text-slate-500">
                  در اولین ورود با حساب کاربری جدید، فرم تعیین رمز عبور اختصاصی به‌صورت خودکار
                  نمایش داده می‌شود.
                </p>
              </div>
            )}
          </div>

          {/* Pre-login SQL Server Connection & Initial Script Setup */}
          <div className="mt-4 pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setSqlModalOpen(true)}
              className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg border text-xs transition-colors ${
                sqlStatus.connected
                  ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900 hover:bg-emerald-50'
                  : 'bg-slate-50/80 border-slate-200 text-slate-700 hover:bg-slate-100 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {sqlStatus.connected ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                ) : (
                  <Database className="w-4 h-4 text-teal-700 shrink-0" />
                )}
                <div className="text-right min-w-0">
                  <div className="font-semibold truncate">
                    {sqlStatus.connected
                      ? `متصل به سرور SQL (${sqlStatus.databaseName})`
                      : 'اتصال به سرور SQL و تنظیمات اولیه'}
                  </div>
                  <div className="text-[11px] opacity-80 truncate">
                    {sqlStatus.connected
                      ? `سرور: ${sqlStatus.serverName} · اجرای اسکریپت و دریافت اطلاعات`
                      : 'تنظیم سرور، اجرای اسکریپت ساخت دیتابیس و عیب‌یابی خطاها'}
                  </div>
                </div>
              </div>
              <ArrowLeft className="w-3.5 h-3.5 shrink-0 opacity-70" />
            </button>
          </div>
        </main>

        {/* Quiet Security Footer */}
        <footer className="pt-6 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-[11px] text-slate-500">
          <div className="inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-teal-700 shrink-0" />
            <span>احراز هویت داخلی · رمزگذاری هش نمک‌دار</span>
          </div>
          <span className="text-slate-400">سامانه حسابداری میزان</span>
        </footer>
      </section>

      {/* Left Column (RTL End): Architectural Visual Showcase */}
      <aside className="hidden lg:flex lg:col-span-6 xl:col-span-7 relative overflow-hidden bg-slate-950 flex-col justify-between p-12 xl:p-16">
        {!heroError ? (
          <img
            src={loginHeroImg}
            alt="ترازوی تعادل مالی سامانه حسابداری میزان"
            referrerPolicy="no-referrer"
            onError={() => setHeroError(true)}
            className="absolute inset-0 w-full h-full object-cover"
          />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-slate-900 via-teal-950 to-slate-950" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950/95 via-slate-950/45 to-slate-950/35" />

        {/* Quiet Top Institutional Line */}
        <div className="relative z-10 flex items-center justify-between text-xs text-slate-300/90 border-b border-white/15 pb-5">
          <span>سامانه خصوصی حسابداری، فروش و انبارداری</span>
          <span className="tabular-nums">دسترسی تحت کنترل مدیر</span>
        </div>

        {/* Bottom Editorial Statement & 3-Column Strip */}
        <div className="relative z-10 space-y-8 max-w-2xl">
          <div className="space-y-4">
            <h2 className="text-3xl xl:text-[38px] font-extrabold text-white leading-[1.3] text-balance tracking-tight">
              کنترل دقیق حساب‌ها و عملیات مالی در محیطی امن و اختصاصی
            </h2>
            <p className="text-sm xl:text-[15px] text-slate-200/85 leading-relaxed max-w-xl">
              تمامی حساب‌های کاربری، محدودیت‌های دسترسی به منوها و صندوق‌ها و گزارش‌های مدیریتی
              به‌طور متمرکز توسط مدیر فروشگاه تنظیم و نظارت می‌شوند.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-6 pt-6 border-t border-white/15">
            <div className="space-y-1">
              <div className="text-sm font-bold text-white">تعریف توسط مدیر</div>
              <div className="text-xs text-slate-300/80 leading-relaxed">
                مجوزهای مجزا برای مدیر، حسابدار و صندوقدار
              </div>
            </div>
            <div className="space-y-1">
              <div className="text-sm font-bold text-white">اسناد خودکار</div>
              <div className="text-xs text-slate-300/80 leading-relaxed">
                رهگیری دقیق فاکتور، خزانه و سند حسابداری
              </div>
            </div>
            <div className="space-y-1">
              <div className="text-sm font-bold text-white">پشتیبان‌گیری امن</div>
              <div className="text-xs text-slate-300/80 leading-relaxed">
                ذخیره روی سیستم، فلش مموری و فضای ابری اختیاری
              </div>
            </div>
          </div>
        </div>
      </aside>

      <Modal
        open={sqlModalOpen}
        onClose={() => setSqlModalOpen(false)}
        title="اتصال به سرور SQL و تنظیمات اولیه"
        subtitle="اتصال به SQL Server / PostgreSQL / MySQL، اجرای اسکریپت ساخت دیتابیس و جداول، و نمایش علت و راه‌حل خطاها"
        size="xl"
      >
        <SqlSetupPanel mode="login" onConnectionChange={setSqlStatus} />
      </Modal>
    </div>
  );
};
