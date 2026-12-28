import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Loader2,
  Lock,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import {
  type ServerUserDto,
  type SqlSetupStatusDto,
  bootstrapFirstAdminApi,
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
      setSuccessMsg(`حساب مدیر «${res.user.username}» با رمزنگاری scrypt ایجاد و فعال شد.`);
      setAdminPassword('');
      setAdminPasswordConfirm('');
      onAdminCreated?.(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در ایجاد حساب مدیر اصلی.');
    } finally {
      setCreatingAdmin(false);
    }
  };

  const needsAdminBootstrap = Boolean(status?.connected && !status.hasAdmin);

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
              <span>ایجاد مدیر اصلی و ورود</span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
