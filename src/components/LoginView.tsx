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
  Monitor,
  Scale,
  ShieldCheck,
  Smartphone,
  User as UserIcon,
  UserPlus,
} from 'lucide-react';
import type { AppUser, UserGroup } from '../types/store';
import {
  type ActiveAuthSession,
  hasUserPassword,
  setUserPassword,
  verifyUserPassword,
} from '../utils/authSession';
import {
  type SqlSetupStatusDto,
  fetchSqlSetupStatus,
  loginServerApi,
} from '../utils/sqlApiClient';
import { getUserGroupName } from '../utils/accessControl';
import { formatJalaliDate, todayISODate } from '../utils/format';
import { Modal } from './Modal';
import { SqlFirstRunWizard } from './SqlFirstRunWizard';
import loginShowcaseImg from '../assets/images/mizan_login_showcase_1798122485399.jpg';

interface LoginViewProps {
  storeName: string;
  logoUrl?: string;
  users: AppUser[];
  userGroups: UserGroup[];
  onAuthenticated: (session: ActiveAuthSession) => void;
  onCreateInitialUser?: (input: {
    username: string;
    fullName: string;
    password: string;
    phone?: string;
    deviceMode: 'desktop' | 'mobile';
    isFirstSetup: boolean;
  }) => Promise<{ ok: boolean; error?: string; userId?: string }>;
  onBackToLanding?: () => void;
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
    return { level: 1, label: 'ضعیف', barClass: 'bg-rose-500', textClass: 'text-rose-700' };
  }
  if (score === 2) {
    return { level: 2, label: 'متوسط', barClass: 'bg-amber-500', textClass: 'text-amber-700' };
  }
  return { level: 3, label: 'قوی', barClass: 'bg-teal-600', textClass: 'text-teal-800' };
}

export const LoginView: React.FC<LoginViewProps> = ({
  storeName,
  logoUrl,
  users,
  userGroups,
  onAuthenticated,
  onCreateInitialUser,
  onBackToLanding,
}) => {
  const activeUsers = useMemo(() => users.filter((u) => u.isActive), [users]);
  const hasAnyLocalPassword = useMemo(
    () => activeUsers.some((u) => hasUserPassword(u.id)),
    [activeUsers]
  );
  const [authMode, setAuthMode] = useState<'login' | 'create_user'>('login');
  const [newFullName, setNewFullName] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newDeviceMode, setNewDeviceMode] = useState<'desktop' | 'mobile'>('desktop');
  const [newPassword, setNewPassword] = useState('');
  const [newConfirmPassword, setNewConfirmPassword] = useState('');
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
  const [sqlSetupStatus, setSqlSetupStatus] = useState<SqlSetupStatusDto | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchSqlSetupStatus()
      .then((data) => {
        if (!cancelled) setSqlSetupStatus(data);
      })
      .catch(() => {
        // Ignore offline status probe on login screen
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

  const sqlAuthActive = Boolean(sqlSetupStatus?.connected && sqlSetupStatus.hasAdmin);

  const needsInitialPassword = useMemo(
    () => (sqlAuthActive ? false : matchedUser ? !hasUserPassword(matchedUser.id) : false),
    [sqlAuthActive, matchedUser]
  );

  const strength = useMemo(() => getPasswordStrength(password), [password]);

  const matchedRoleLabel = useMemo(
    () => (matchedUser ? getUserGroupName(matchedUser, userGroups) : ''),
    [matchedUser, userGroups]
  );

  const todayFa = useMemo(() => formatJalaliDate(todayISODate()), []);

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

    if (sqlAuthActive) {
      if (password.length < 6) {
        setError('رمز عبور باید حداقل ۶ کاراکتر باشد.');
        return;
      }
      setBusy(true);
      try {
        await loginServerApi({
          username: username.trim(),
          password,
        });
        window.dispatchEvent(new CustomEvent('mizan:auth-changed'));
        onAuthenticated({
          userId: matchedUser?.id ?? activeUsers[0]?.id ?? 'usr-sql-admin',
          authMethod: 'local',
          signedInAt: new Date().toISOString(),
        });
      } catch (err) {
        setError(
          err instanceof Error && err.message
            ? err.message
            : 'نام کاربری یا رمز عبور اشتباه است.'
        );
      } finally {
        setBusy(false);
      }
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
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'خطایی در بررسی اطلاعات ورود رخ داد. لطفاً دوباره تلاش کنید.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleCreateInitialUserSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!onCreateInitialUser) return;
    const cleanFullName = newFullName.trim();
    const cleanUsername = newUsername.trim().toLowerCase();
    if (cleanFullName.length < 2) {
      setError('نام و نام خانوادگی کاربر الزامی است.');
      return;
    }
    if (!/^[a-z0-9_.-]{3,32}$/.test(cleanUsername)) {
      setError('نام کاربری باید ۳ تا ۳۲ کاراکتر انگلیسی، عدد، نقطه یا خط زیر باشد.');
      return;
    }
    if (newPassword.length < 6) {
      setError('رمز عبور باید حداقل ۶ کاراکتر باشد.');
      return;
    }
    if (newPassword !== newConfirmPassword) {
      setError('رمز عبور و تکرار آن یکسان نیستند.');
      return;
    }
    setBusy(true);
    try {
      const res = await onCreateInitialUser({
        username: cleanUsername,
        fullName: cleanFullName,
        password: newPassword,
        phone: newPhone.trim() || undefined,
        deviceMode: newDeviceMode,
        isFirstSetup: !hasAnyLocalPassword,
      });
      if (!res.ok || !res.userId) {
        setError(res.error || 'ایجاد کاربر جدید ناموفق بود.');
        return;
      }
      onAuthenticated({
        userId: res.userId,
        authMethod: 'local',
        signedInAt: new Date().toISOString(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در ایجاد کاربر جدید.');
    } finally {
      setBusy(false);
    }
  };

  const initialLetter = matchedUser?.fullName?.trim()?.charAt(0) || '';
  const newStrength = useMemo(() => getPasswordStrength(newPassword), [newPassword]);

  return (
    <div className="min-h-screen w-full grid lg:grid-cols-12 items-stretch bg-[#f4f6f5] text-slate-900">
      {/* Right Column (RTL Start): Elevated Private Login Surface */}
      <section className="lg:col-span-6 xl:col-span-5 relative flex flex-col justify-between bg-white px-6 sm:px-12 xl:px-16 py-7 sm:py-9 lg:border-l border-slate-200/80">
        {/* Top Wordmark & Date */}
        <header className="flex items-center justify-between gap-4 pb-5 border-b border-slate-100">
          <div className="flex items-center gap-3 min-w-0">
            {logoUrl ? (
              <div className="w-11 h-11 rounded-xl border border-slate-200 bg-white flex items-center justify-center shrink-0 overflow-hidden shadow-xs">
                <img src={logoUrl} alt={storeName} className="max-h-9 max-w-[40px] object-contain" />
              </div>
            ) : (
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-teal-800 via-teal-900 to-slate-950 text-amber-200 flex items-center justify-center shrink-0 shadow-sm">
                <Scale className="w-5 h-5" />
              </div>
            )}
            <div className="min-w-0">
              <div className="text-lg font-extrabold tracking-tight text-slate-950 leading-none">
                میزان
              </div>
              <div className="text-[11px] text-slate-500 mt-1 truncate max-w-[190px]">
                {storeName}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <span className="text-[11px] text-slate-500 tabular-nums whitespace-nowrap">
              {todayFa}
            </span>
            {onBackToLanding && (
              <button
                type="button"
                onClick={onBackToLanding}
                className="text-xs font-medium text-teal-800 hover:text-teal-950 underline underline-offset-4 whitespace-nowrap shrink-0"
              >
                صفحه معرفی
              </button>
            )}
          </div>
        </header>

        {/* Centered Auth Card Content */}
        <main className="w-full max-w-[408px] mx-auto py-8 sm:py-10">
          <div className="space-y-2.5 mb-7">
            <div className="text-xs font-semibold text-teal-800 tracking-wide">
              ورود اختصاصی مدیر و پرسنل
            </div>
            <h1 className="text-2xl sm:text-[30px] font-extrabold text-slate-950 leading-[1.3] text-balance">
              {authMode === 'create_user' ? 'ایجاد کاربر جدید' : 'خوش آمدید'}
            </h1>
            <p className="text-[13px] text-slate-500 leading-relaxed">
              {authMode === 'create_user'
                ? !hasAnyLocalPassword
                  ? 'در راه‌اندازی اولیه، نخستین حساب مدیر سیستم را با نام کاربری و رمز عبور دلخواه ایجاد کنید.'
                  : 'حساب کاربر جدید با دسترسی پایه ایجاد می‌شود و مدیر سیستم می‌تواند سطح دسترسی آن را تنظیم نماید.'
                : 'نام کاربری و رمز عبور خود را برای ورود به فضای کاری اختصاصی وارد نمایید.'}
            </p>
          </div>

          {!sqlAuthActive && onCreateInitialUser && (
            <div className="mb-5 grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl border border-slate-200/80">
              <button
                type="button"
                onClick={() => {
                  setAuthMode('login');
                  setError(null);
                }}
                className={`py-2 text-xs font-bold rounded-lg transition-all ${
                  authMode === 'login'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                ورود با حساب قبلی
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMode('create_user');
                  setError(null);
                }}
                className={`inline-flex items-center justify-center gap-1.5 py-2 text-xs font-bold rounded-lg transition-all ${
                  authMode === 'create_user'
                    ? 'bg-white text-teal-800 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>ایجاد کاربر جدید</span>
              </button>
            </div>
          )}

          {/* Live Recognized User Preview */}
          {authMode === 'login' && matchedUser && (
            <div className="mb-5 px-3.5 py-2.5 rounded-xl bg-teal-50/70 border border-teal-200/70 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-teal-800 text-white text-xs font-bold flex items-center justify-center shrink-0">
                  {initialLetter}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 truncate">
                    {matchedUser.fullName}
                  </div>
                  <div className="text-[11px] text-teal-800 flex items-center gap-1.5">
                    <span>{matchedRoleLabel}</span>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1">
                      {matchedUser.deviceMode === 'mobile' ? (
                        <>
                          <Smartphone className="w-3 h-3" />
                          <span>نمای موبایل</span>
                        </>
                      ) : (
                        <>
                          <Monitor className="w-3 h-3" />
                          <span>نمای سیستم</span>
                        </>
                      )}
                    </span>
                  </div>
                </div>
              </div>
              <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0" />
            </div>
          )}

          {authMode === 'create_user' && !sqlAuthActive && onCreateInitialUser ? (
            <form onSubmit={handleCreateInitialUserSubmit} className="space-y-3.5" noValidate>
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-800">
                  نام و نام خانوادگی
                </label>
                <input
                  type="text"
                  value={newFullName}
                  onChange={(e) => {
                    setNewFullName(e.target.value);
                    setError(null);
                  }}
                  placeholder="مثلاً: علی محمدی"
                  className="w-full px-3.5 py-2.5 text-sm bg-slate-50/80 border border-slate-300/80 rounded-xl focus:outline-none focus:bg-white focus:ring-4 focus:ring-teal-700/10 focus:border-teal-700"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-800">
                    نام کاربری (انگلیسی)
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={newUsername}
                    onChange={(e) => {
                      setNewUsername(e.target.value);
                      setError(null);
                    }}
                    placeholder="manager"
                    className="w-full px-3.5 py-2.5 text-sm text-left bg-slate-50/80 border border-slate-300/80 rounded-xl focus:outline-none focus:bg-white focus:ring-4 focus:ring-teal-700/10 focus:border-teal-700"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-800">
                    شماره موبایل (اختیاری)
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={newPhone}
                    onChange={(e) => setNewPhone(e.target.value)}
                    placeholder="0912..."
                    className="w-full px-3.5 py-2.5 text-sm text-left bg-slate-50/80 border border-slate-300/80 rounded-xl focus:outline-none focus:bg-white focus:ring-4 focus:ring-teal-700/10 focus:border-teal-700"
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-800">نمای پیش‌فرض</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setNewDeviceMode('desktop')}
                    className={`flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded-xl border ${
                      newDeviceMode === 'desktop'
                        ? 'bg-teal-50 border-teal-700 text-teal-900'
                        : 'bg-white border-slate-200 text-slate-600'
                    }`}
                  >
                    <Monitor className="w-3.5 h-3.5" />
                    <span>نمای سیستم</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewDeviceMode('mobile')}
                    className={`flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded-xl border ${
                      newDeviceMode === 'mobile'
                        ? 'bg-teal-50 border-teal-700 text-teal-900'
                        : 'bg-white border-slate-200 text-slate-600'
                    }`}
                  >
                    <Smartphone className="w-3.5 h-3.5" />
                    <span>نمای موبایل</span>
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-800">
                    رمز عبور (حداقل ۶ کاراکتر)
                  </label>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    dir="ltr"
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => {
                      setNewPassword(e.target.value);
                      setError(null);
                    }}
                    placeholder="••••••••"
                    className="w-full px-3.5 py-2.5 text-sm text-left bg-slate-50/80 border border-slate-300/80 rounded-xl focus:outline-none focus:bg-white focus:ring-4 focus:ring-teal-700/10 focus:border-teal-700"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-800">تکرار رمز عبور</label>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    dir="ltr"
                    autoComplete="new-password"
                    value={newConfirmPassword}
                    onChange={(e) => {
                      setNewConfirmPassword(e.target.value);
                      setError(null);
                    }}
                    placeholder="تکرار رمز"
                    className="w-full px-3.5 py-2.5 text-sm text-left bg-slate-50/80 border border-slate-300/80 rounded-xl focus:outline-none focus:bg-white focus:ring-4 focus:ring-teal-700/10 focus:border-teal-700"
                  />
                </div>
              </div>

              {newPassword.length > 0 && (
                <div className="flex items-center gap-3">
                  <div className="flex-1 grid grid-cols-3 gap-1.5">
                    {[1, 2, 3].map((step) => (
                      <div
                        key={step}
                        className={`h-1 rounded-full transition-colors ${
                          newStrength.level >= step ? newStrength.barClass : 'bg-slate-200'
                        }`}
                      />
                    ))}
                  </div>
                  <span className={`text-[11px] font-medium shrink-0 ${newStrength.textClass}`}>
                    امنیت رمز: {newStrength.label}
                  </span>
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-xl px-3.5 py-2.5 leading-relaxed"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full inline-flex items-center justify-center gap-2 px-5 py-3.5 text-sm font-bold text-white bg-gradient-to-l from-teal-800 to-slate-900 hover:from-teal-700 hover:to-teal-900 rounded-xl shadow-sm transition-all disabled:opacity-60"
              >
                {busy ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <>
                    <UserPlus className="w-4 h-4" />
                    <span>
                      {!hasAnyLocalPassword
                        ? 'ایجاد کاربر مدیر و ورود به برنامه'
                        : 'ثبت کاربر جدید و ورود'}
                    </span>
                  </>
                )}
              </button>
            </form>
          ) : (
          <form onSubmit={handleSubmit} className="space-y-4.5" noValidate>
            {/* Username */}
            <div className="space-y-1.5">
              <label
                htmlFor="login-username"
                className="block text-xs font-semibold text-slate-800"
              >
                نام کاربری
              </label>
              <div className="relative group">
                <UserIcon className="w-4 h-4 text-slate-400 group-focus-within:text-teal-700 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none transition-colors" />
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
                  className="w-full pr-10 pl-4 py-3 text-sm text-left bg-slate-50/80 border border-slate-300/80 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:ring-4 focus:ring-teal-700/10 focus:border-teal-700 transition-all"
                />
              </div>
            </div>

            {/* Password */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="login-password"
                  className="block text-xs font-semibold text-slate-800"
                >
                  {needsInitialPassword ? 'تعیین رمز عبور اولیه' : 'رمز عبور'}
                </label>
                {needsInitialPassword ? (
                  <span className="text-[11px] font-medium text-teal-800">اولین ورود حساب</span>
                ) : (
                  capsLockOn && (
                    <span className="text-[11px] font-medium text-amber-700">
                      Caps Lock روشن است
                    </span>
                  )
                )}
              </div>
              <div className="relative group">
                <Lock className="w-4 h-4 text-slate-400 group-focus-within:text-teal-700 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none transition-colors" />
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
                  className="w-full pr-10 pl-11 py-3 text-sm text-left bg-slate-50/80 border border-slate-300/80 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:ring-4 focus:ring-teal-700/10 focus:border-teal-700 transition-all"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute left-3 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700/30"
                  aria-label={showPassword ? 'مخفی کردن رمز عبور' : 'نمایش رمز عبور'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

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

            {needsInitialPassword && (
              <div className="space-y-1.5">
                <label
                  htmlFor="login-password-confirm"
                  className="block text-xs font-semibold text-slate-800"
                >
                  تکرار رمز عبور
                </label>
                <div className="relative group">
                  <KeyRound className="w-4 h-4 text-slate-400 group-focus-within:text-teal-700 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none transition-colors" />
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
                    className="w-full pr-10 pl-4 py-3 text-sm text-left bg-slate-50/80 border border-slate-300/80 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:ring-4 focus:ring-teal-700/10 focus:border-teal-700 transition-all"
                  />
                </div>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2.5 text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-xl px-3.5 py-2.5 leading-relaxed"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full inline-flex items-center justify-center gap-2.5 px-5 py-3.5 text-sm font-bold text-white bg-gradient-to-l from-teal-800 to-slate-900 hover:from-teal-700 hover:to-teal-900 active:scale-[0.99] rounded-xl shadow-sm transition-all duration-150 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-teal-700/25"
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
          )}

          {/* Pre-login SQL Connection & Setup Action */}
          <div className="mt-6 pt-5 border-t border-slate-100 space-y-3">
            <button
              type="button"
              onClick={() => setSqlModalOpen(true)}
              className={`w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-xs transition-all ${
                sqlSetupStatus?.connected
                  ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950 hover:bg-emerald-50'
                  : 'bg-slate-50/90 border-slate-200 text-slate-700 hover:bg-slate-100 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                    sqlSetupStatus?.connected
                      ? 'bg-emerald-100 text-emerald-700'
                      : 'bg-white border border-slate-200 text-teal-700'
                  }`}
                >
                  {sqlSetupStatus?.connected ? (
                    <CheckCircle2 className="w-4 h-4" />
                  ) : (
                    <Database className="w-4 h-4" />
                  )}
                </div>
                <div className="text-right min-w-0">
                  <div className="font-bold truncate">
                    {sqlSetupStatus?.connected
                      ? `متصل به SQL Server (${sqlSetupStatus.config?.database || ''})`
                      : 'راهنمای اولین اجرا و اتصال SQL Server'}
                  </div>
                  <div className="text-[11px] opacity-80 truncate mt-0.5">
                    {sqlSetupStatus?.connected
                      ? `سرور: ${sqlSetupStatus.config?.server || ''} · ساختار نسخه ${sqlSetupStatus.schemaVersion}`
                      : 'تست اتصال، ساخت دیتابیس، Migration و تنظیم کاربر مدیر'}
                  </div>
                </div>
              </div>
              <ArrowLeft className="w-4 h-4 shrink-0 opacity-60" />
            </button>

            <button
              type="button"
              onClick={() => setHelpOpen((v) => !v)}
              aria-expanded={helpOpen}
              className="w-full flex items-center justify-between gap-2 text-xs font-medium text-slate-500 hover:text-slate-900 px-1 pt-1 transition-colors"
            >
              <span>راهنمای ورود و بازیابی رمز عبور</span>
              <ChevronDown
                className={`w-4 h-4 text-slate-400 transition-transform duration-200 ${
                  helpOpen ? 'rotate-180' : 'rotate-0'
                }`}
              />
            </button>
            {helpOpen && (
              <div className="text-xs text-slate-600 leading-relaxed bg-slate-50 border border-slate-200/80 rounded-xl p-3.5 space-y-1.5">
                <p>
                  حساب‌های کاربری توسط مدیر سیستم ایجاد می‌شوند. در صورت فراموشی رمز عبور با مدیر
                  هماهنگ کنید تا بازنشانی شود.
                </p>
                <p className="text-slate-500">
                  در اولین ورود با حساب جدید، فرم تعیین رمز عبور اختصاصی به‌صورت خودکار باز می‌شود.
                </p>
              </div>
            )}
          </div>
        </main>

        <footer className="pt-5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-[11px] text-slate-500">
          <div className="inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-teal-700 shrink-0" />
            <span>احراز هویت داخلی · رمزگذاری امن</span>
          </div>
          <span className="text-slate-400">سامانه جامع حسابداری میزان</span>
        </footer>
      </section>

      {/* Left Column (RTL End): Editorial Architectural Visual Showcase */}
      <aside className="hidden lg:flex lg:col-span-6 xl:col-span-7 relative overflow-hidden bg-[#0c1a1a] flex-col justify-between p-12 xl:p-16">
        {!heroError ? (
          <img
            src={loginShowcaseImg}
            alt="ترازوی دقیق برنجی و سنگ مرمر سبز سامانه حسابداری میزان"
            referrerPolicy="no-referrer"
            onError={() => setHeroError(true)}
            className="absolute inset-0 w-full h-full object-cover scale-[1.01]"
          />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-[#0e2625] via-[#0c1a1a] to-slate-950" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#071111]/95 via-[#071111]/35 to-[#071111]/30" />

        {/* Quiet Top Institutional Line */}
        <div className="relative z-10 flex items-center justify-between text-xs text-slate-200/85 border-b border-white/15 pb-5">
          <span>مدیریت یکپارچه حسابداری، فروش و انبارداری</span>
          <span className="text-amber-200/90 font-medium">دسکتاپ و موبایل</span>
        </div>

        {/* Bottom Editorial Statement */}
        <div className="relative z-10 space-y-8 max-w-2xl">
          <div className="space-y-4">
            <div className="text-xs font-semibold text-amber-200/90 tracking-wide">
              دقت مالی، نظم عملیاتی، دسترسی هوشمند
            </div>
            <h2 className="text-3xl xl:text-[40px] font-extrabold text-white leading-[1.3] text-balance tracking-tight">
              تراز دقیق حساب‌ها و کنترل هوشمند فروش در یک نگاه
            </h2>
            <p className="text-sm xl:text-[15px] text-slate-200/85 leading-relaxed max-w-xl">
              صدور فاکتور با پشتیبانی از سریال، سایز و رنگ، همگام‌سازی خودکار با دیتابیس SQL، کار
              بدون وقفه در زمان قطعی شبکه و رابط اختصاصی برای کاربران سیستم و موبایل.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-6 pt-6 border-t border-white/15">
            <div className="space-y-1.5">
              <div className="text-sm font-bold text-amber-200">رابط دوگانه</div>
              <div className="text-xs text-slate-200/75 leading-relaxed">
                باز شدن خودکار نمای ویندوز یا موبایل بر اساس نوع کاربر
              </div>
            </div>
            <div className="space-y-1.5">
              <div className="text-sm font-bold text-amber-200">اتصال مستقیم SQL</div>
              <div className="text-xs text-slate-200/75 leading-relaxed">
                ایجاد خودکار جداول، ذخیره لحظه‌ای و ثبت زمان دقیق هر جدول
              </div>
            </div>
            <div className="space-y-1.5">
              <div className="text-sm font-bold text-amber-200">پیشخوان منعطف</div>
              <div className="text-xs text-slate-200/75 leading-relaxed">
                چیدمان دستی، جابه‌جایی و شخصی‌سازی بخش‌های صفحه اول
              </div>
            </div>
          </div>
        </div>
      </aside>

      <Modal
        open={sqlModalOpen}
        onClose={() => setSqlModalOpen(false)}
        title="اتصال و راه‌اندازی SQL Server / Express"
        subtitle="اتصال با کاربر sa یا هر کاربر مجاز، شناسایی خودکار دیتابیس و ذخیره تنظیمات رمزشده در سرور"
        size="xl"
      >
        <SqlFirstRunWizard
          onStatusChange={setSqlSetupStatus}
          onAdminCreated={() => {
            setSqlModalOpen(false);
            onAuthenticated({
              userId: matchedUser?.id ?? activeUsers[0]?.id ?? 'usr-sql-admin',
              authMethod: 'local',
              signedInAt: new Date().toISOString(),
            });
          }}
        />
      </Modal>
    </div>
  );
};
