import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Loader2,
  Lock,
  ShieldCheck,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import {
  type ServerUserDto,
  type SqlSetupStatusDto,
  bootstrapFirstAdminApi,
  createServerUserApi,
} from '../utils/sqlApiClient';
import { UnifiedSqlConnectionForm } from './UnifiedSqlConnectionForm';

interface SqlFirstRunWizardProps {
  onStatusChange?: (status: SqlSetupStatusDto) => void;
  onAdminCreated?: (user: ServerUserDto, token: string) => void;
}

export const SqlFirstRunWizard: React.FC<SqlFirstRunWizardProps> = ({
  onStatusChange,
  onAdminCreated,
}) => {
  const [status, setStatus] = useState<SqlSetupStatusDto | null>(null);
  const [creatingAdmin, setCreatingAdmin] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // First-run admin bootstrap state
  const [adminUsername, setAdminUsername] = useState('admin');
  const [adminFullName, setAdminFullName] = useState('مدیر سیستم');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminPasswordConfirm, setAdminPasswordConfirm] = useState('');

  // Optional Step 3: Create additional users right after admin bootstrap
  const [adminReadyUser, setAdminReadyUser] = useState<ServerUserDto | null>(null);
  const [adminReadyToken, setAdminReadyToken] = useState<string | null>(null);
  const [newUsername, setNewUsername] = useState('');
  const [newFullName, setNewFullName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newRole, setNewRole] = useState<'grp-cashier' | 'grp-accountant' | 'grp-admin'>('grp-cashier');
  const [newDeviceMode, setNewDeviceMode] = useState<'desktop' | 'mobile'>('desktop');
  const [newPassword, setNewPassword] = useState('');
  const [creatingUser, setCreatingUser] = useState(false);
  const [createdUsers, setCreatedUsers] = useState<Array<{ username: string; fullName: string; role: string }>>([]);

  const handleStatusChange = (next: SqlSetupStatusDto) => {
    setStatus(next);
    onStatusChange?.(next);
  };

  const handleCreateAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    if (adminPassword.length < 8) {
      setError('رمز عبور مدیر باید حداقل ۸ کاراکتر باشد.');
      return;
    }
    if (adminPassword !== adminPasswordConfirm) {
      setError('رمز عبور مدیر و تکرار آن یکسان نیستند.');
      return;
    }
    setCreatingAdmin(true);
    try {
      const res = await bootstrapFirstAdminApi({
        username: adminUsername.trim(),
        fullName: adminFullName.trim(),
        password: adminPassword,
      });
      window.dispatchEvent(new CustomEvent('mizan:auth-changed'));
      setSuccessMsg(`حساب مدیر «${res.user.username}» با رمزنگاری scrypt ایجاد و فعال شد. در صورت نیاز می‌توانید کاربر جدید دیگری نیز بسازید.`);
      setAdminPassword('');
      setAdminPasswordConfirm('');
      setAdminReadyUser(res.user);
      setAdminReadyToken(res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در ایجاد حساب مدیر اصلی.');
    } finally {
      setCreatingAdmin(false);
    }
  };

  const handleCreateAdditionalUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    if (!newUsername.trim() || newFullName.trim().length < 2) {
      setError('نام کاربری و نام کامل کاربر جدید الزامی است.');
      return;
    }
    if (newPassword.length < 8) {
      setError('رمز عبور کاربر جدید باید حداقل ۸ کاراکتر باشد.');
      return;
    }
    setCreatingUser(true);
    try {
      const res = await createServerUserApi({
        username: newUsername.trim(),
        fullName: newFullName.trim(),
        password: newPassword,
        phone: newPhone.trim() || undefined,
        groupId: newRole,
        deviceMode: newDeviceMode,
        isAdmin: newRole === 'grp-admin',
      });
      const roleLabel =
        newRole === 'grp-admin' ? 'مدیر سیستم' : newRole === 'grp-accountant' ? 'حسابدار' : 'صندوقدار / فروشنده';
      setCreatedUsers((prev) => [
        ...prev,
        { username: res.user.username, fullName: res.user.fullName, role: roleLabel },
      ]);
      setSuccessMsg(`کاربر جدید «${res.user.fullName} (${res.user.username})» در SQL Server ایجاد شد.`);
      setNewUsername('');
      setNewFullName('');
      setNewPhone('');
      setNewPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ایجاد کاربر جدید ناموفق بود.');
    } finally {
      setCreatingUser(false);
    }
  };

  const needsAdminBootstrap = Boolean(status?.connected && !status.hasAdmin && !adminReadyUser);

  return (
    <div className="space-y-5 text-slate-900">
      <UnifiedSqlConnectionForm
        heading="۱. مشخصات اتصال به SQL Server و شناسایی دیتابیس"
        onStatusChange={handleStatusChange}
      />

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
          <span>{error}</span>
        </div>
      )}
      {successMsg && (
        <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Step 2: One-time Admin Account Bootstrap when SQL is connected and empty */}
      {needsAdminBootstrap && (
        <form onSubmit={handleCreateAdmin} className="space-y-3 border border-teal-200 rounded-xl p-4 bg-teal-50/50">
          <div className="flex items-center gap-2 text-xs font-bold text-teal-950">
            <UserCheck className="w-4 h-4 text-teal-800" />
            <span>۲. تعریف اولیه حساب مدیر اصلی (رمزنگاری scrypt در SQL Server)</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-slate-700">نام کاربری مدیر</label>
              <input
                type="text"
                dir="ltr"
                value={adminUsername}
                onChange={(e) => setAdminUsername(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-left focus:outline-none focus:border-teal-700"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-slate-700">نام کامل</label>
              <input
                type="text"
                value={adminFullName}
                onChange={(e) => setAdminFullName(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-slate-700">رمز عبور (حداقل ۸ کاراکتر)</label>
              <div className="relative">
                <Lock className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  dir="ltr"
                  autoComplete="new-password"
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  className="w-full pr-8 pl-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-left focus:outline-none focus:border-teal-700"
                />
              </div>
            </div>
            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-slate-700">تکرار رمز عبور</label>
              <div className="relative">
                <KeyRound className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  dir="ltr"
                  autoComplete="new-password"
                  value={adminPasswordConfirm}
                  onChange={(e) => setAdminPasswordConfirm(e.target.value)}
                  className="w-full pr-8 pl-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-left focus:outline-none focus:border-teal-700"
                />
              </div>
            </div>
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={creatingAdmin}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-lg bg-slate-900 text-white hover:bg-teal-900 disabled:opacity-50"
            >
              {creatingAdmin ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
              <span>ایجاد مدیر اصلی و ادامه</span>
            </button>
          </div>
        </form>
      )}

      {/* Step 3: Optional Additional Users Creation in Initial Setup */}
      {adminReadyUser && adminReadyToken && (
        <div className="space-y-4 border border-emerald-200 rounded-xl p-4 bg-emerald-50/40">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-emerald-950">
              <UserPlus className="w-4 h-4 text-emerald-800" />
              <span>۳. ایجاد کاربران جدید در راه‌اندازی اولیه (اختیاری)</span>
            </div>
            <button
              type="button"
              onClick={() => onAdminCreated?.(adminReadyUser, adminReadyToken)}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-1.5 text-xs font-bold rounded-lg bg-teal-700 text-white hover:bg-teal-800"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>پایان راه‌اندازی و ورود به برنامه</span>
            </button>
          </div>

          <form onSubmit={handleCreateAdditionalUser} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <input
              type="text"
              dir="ltr"
              placeholder="نام کاربری (انگلیسی)"
              value={newUsername}
              onChange={(e) => setNewUsername(e.target.value)}
              className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-left focus:outline-none focus:border-teal-700"
            />
            <input
              type="text"
              placeholder="نام و نام خانوادگی"
              value={newFullName}
              onChange={(e) => setNewFullName(e.target.value)}
              className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
            />
            <input
              type="password"
              dir="ltr"
              autoComplete="new-password"
              placeholder="رمز عبور (حداقل ۸ کاراکتر)"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-left focus:outline-none focus:border-teal-700"
            />
            <select
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as 'grp-cashier' | 'grp-accountant' | 'grp-admin')}
              className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
            >
              <option value="grp-cashier">صندوقدار / فروشنده</option>
              <option value="grp-accountant">حسابدار</option>
              <option value="grp-admin">مدیر سیستم</option>
            </select>
            <select
              value={newDeviceMode}
              onChange={(e) => setNewDeviceMode(e.target.value as 'desktop' | 'mobile')}
              className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-teal-700"
            >
              <option value="desktop">نمای سیستم (دسکتاپ)</option>
              <option value="mobile">نمای موبایل</option>
            </select>
            <input
              type="text"
              dir="ltr"
              placeholder="تلفن (اختیاری)"
              value={newPhone}
              onChange={(e) => setNewPhone(e.target.value)}
              className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-left focus:outline-none focus:border-teal-700"
            />
            <div className="sm:col-span-2 lg:col-span-3 flex justify-end">
              <button
                type="submit"
                disabled={creatingUser}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-lg bg-slate-900 text-white hover:bg-teal-900 disabled:opacity-50"
              >
                {creatingUser ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserPlus className="w-3.5 h-3.5" />}
                <span>ثبت کاربر جدید</span>
              </button>
            </div>
          </form>

          {createdUsers.length > 0 && (
            <div className="pt-2 border-t border-emerald-200/70 space-y-1 text-xs">
              <div className="font-semibold text-emerald-900">کاربران ایجادشده در این مرحله:</div>
              <ul className="space-y-1">
                {createdUsers.map((u) => (
                  <li key={u.username} className="flex items-center justify-between bg-white px-3 py-1.5 rounded-lg border border-emerald-100">
                    <span className="font-medium text-slate-800">{u.fullName}</span>
                    <span className="text-[11px] text-slate-500">
                      {u.username} · {u.role}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
