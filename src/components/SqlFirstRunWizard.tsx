import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Database,
  KeyRound,
  Loader2,
  Lock,
  Server,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import {
  type MigrationRecordDto,
  type ServerUserDto,
  type SqlSetupStatusDto,
  bootstrapFirstAdminApi,
  fetchSqlSetupStatus,
  initializeSqlDatabaseApi,
  testSqlConnectionApi,
} from '../utils/sqlApiClient';

interface SqlFirstRunWizardProps {
  onStatusChange?: (status: SqlSetupStatusDto) => void;
  onAdminCreated?: (user: ServerUserDto, token: string) => void;
}

export const SqlFirstRunWizard: React.FC<SqlFirstRunWizardProps> = ({
  onStatusChange,
  onAdminCreated,
}) => {
  const [status, setStatus] = useState<SqlSetupStatusDto | null>(null);
  const [server, setServer] = useState('.\\SQLEXPRESS');
  const [instanceName, setInstanceName] = useState('');
  const [port, setPort] = useState('1433');
  const [database, setDatabase] = useState('MizanDB');
  const [username, setUsername] = useState('mizan_app');
  const [password, setPassword] = useState('');
  const [encrypt, setEncrypt] = useState(false);
  const [trustServerCertificate, setTrustServerCertificate] = useState(true);

  const [testing, setTesting] = useState(false);
  const [initializing, setInitializing] = useState(false);
  const [creatingAdmin, setCreatingAdmin] = useState(false);

  const [testInfo, setTestInfo] = useState<{
    serverVersion?: string;
    edition?: string;
    databaseExists?: boolean;
    canCreateDatabase?: boolean;
  } | null>(null);
  const [appliedMigrations, setAppliedMigrations] = useState<MigrationRecordDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // First-run admin bootstrap state
  const [adminUsername, setAdminUsername] = useState('admin');
  const [adminFullName, setAdminFullName] = useState('مدیر سیستم');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminPasswordConfirm, setAdminPasswordConfirm] = useState('');

  useEffect(() => {
    let active = true;
    fetchSqlSetupStatus()
      .then((res) => {
        if (!active) return;
        setStatus(res);
        setAppliedMigrations(res.migrations || []);
        if (res.config) {
          setServer(res.config.server);
          setInstanceName(res.config.instanceName || '');
          setPort(String(res.config.port || 1433));
          setDatabase(res.config.database);
          setUsername(res.config.username);
          setEncrypt(res.config.encrypt);
          setTrustServerCertificate(res.config.trustServerCertificate);
        }
        onStatusChange?.(res);
      })
      .catch(() => {
        // Ignore probe errors
      });
    return () => {
      active = false;
    };
  }, []);

  const isSaUser = username.trim().toLowerCase() === 'sa';

  const buildPayload = () => ({
    server: server.trim(),
    instanceName: instanceName.trim() || undefined,
    port: Number(port) || 1433,
    database: database.trim() || 'MizanDB',
    username: username.trim(),
    password,
    encrypt,
    trustServerCertificate,
  });

  const handleTest = async () => {
    setError(null);
    setSuccessMsg(null);
    setTestInfo(null);
    if (isSaUser) {
      setError('استفاده از کاربر مدیر کل «sa» مجاز نیست. از یک کاربر اختصاصی مانند mizan_app استفاده کنید.');
      return;
    }
    setTesting(true);
    try {
      const res = await testSqlConnectionApi(buildPayload());
      if (!res.ok) {
        setError(res.error || 'برقراری اتصال با SQL Server ناموفق بود.');
        return;
      }
      setTestInfo({
        serverVersion: res.serverVersion,
        edition: res.edition,
        databaseExists: res.databaseExists,
        canCreateDatabase: res.canCreateDatabase,
      });
      setSuccessMsg(
        res.databaseExists
          ? `اتصال برقرار شد (${res.serverVersion}). دیتابیس «${database}» از قبل موجود است.`
          : `اتصال برقرار شد (${res.serverVersion}). دیتابیس «${database}» آماده ایجاد و Migration است.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در تست اتصال به SQL Server.');
    } finally {
      setTesting(false);
    }
  };

  const handleInitialize = async () => {
    setError(null);
    setSuccessMsg(null);
    if (isSaUser) {
      setError('استفاده از کاربر مدیر کل «sa» مجاز نیست.');
      return;
    }
    setInitializing(true);
    try {
      const res = await initializeSqlDatabaseApi(buildPayload());
      if (!res.ok) {
        setError(res.error || 'ایجاد دیتابیس و اجرای migration ناموفق بود.');
        return;
      }
      setStatus(res.status);
      setAppliedMigrations(res.status.migrations || []);
      onStatusChange?.(res.status);
      setPassword('');
      setSuccessMsg(
        `${res.createdDatabase ? 'دیتابیس ایجاد شد و' : 'دیتابیس تأیید شد و'} ${
          res.status.schemaVersion
        } نسخه ساختار رابطه‌ای اجرا شد. تنظیمات به‌صورت رمزشده روی سرور ذخیره گردید.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در ساخت دیتابیس و اجرای ساختار.');
    } finally {
      setInitializing(false);
    }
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
      {/* Status header */}
      <div
        className={`rounded-xl border px-4 py-3 flex items-center justify-between gap-3 text-xs ${
          status?.connected
            ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
            : 'bg-slate-50 border-slate-200 text-slate-700'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          {status?.connected ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
          ) : (
            <Database className="w-4 h-4 text-teal-700 shrink-0" />
          )}
          <div className="min-w-0">
            <div className="font-bold truncate">
              {status?.connected
                ? `متصل به SQL Server — ${status.config?.database} (نسخه ساختار ${status.schemaVersion})`
                : 'راهنمای اولین اجرا: اتصال انحصاری به SQL Server / Express'}
            </div>
            <div className="text-[11px] opacity-80 mt-0.5 truncate">
              {status?.config
                ? `ذخیره‌شده در سرور (${status.config.encryptionMode.startsWith('dpapi') ? 'DPAPI' : 'Encrypted Server Store'}) · ${status.config.server}`
                : 'تنظیمات فقط در سرور (%PROGRAMDATA%\\Mizan) و با رمزنگاری DPAPI ذخیره می‌شوند.'}
            </div>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-800 shrink-0">
          <ShieldCheck className="w-3.5 h-3.5" />
          mssql
        </span>
      </div>

      {/* Step 1: SQL Server Connection Form */}
      <div className="space-y-3.5 border border-slate-200 rounded-xl p-4 bg-white">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
          <Server className="w-4 h-4 text-teal-700" />
          <span>۱. مشخصات سرور، Instance و کاربر اختصاصی SQL Server</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sm:col-span-2 space-y-1">
            <label className="block text-[11px] font-semibold text-slate-700">
              نام سرور یا آدرس IP (پشتیبانی از Instance)
            </label>
            <input
              type="text"
              dir="ltr"
              value={server}
              onChange={(e) => setServer(e.target.value)}
              placeholder=".\SQLEXPRESS یا 192.168.1.10,1433"
              className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg text-left focus:outline-none focus:bg-white focus:border-teal-700"
            />
          </div>
          <div className="space-y-1">
            <label className="block text-[11px] font-semibold text-slate-700">
              نام Instance (اختیاری)
            </label>
            <input
              type="text"
              dir="ltr"
              value={instanceName}
              onChange={(e) => setInstanceName(e.target.value)}
              placeholder="SQLEXPRESS"
              className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg text-left focus:outline-none focus:bg-white focus:border-teal-700"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="space-y-1">
            <label className="block text-[11px] font-semibold text-slate-700">نام دیتابیس</label>
            <input
              type="text"
              dir="ltr"
              value={database}
              onChange={(e) => setDatabase(e.target.value)}
              placeholder="MizanDB"
              className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg text-left focus:outline-none focus:bg-white focus:border-teal-700"
            />
          </div>
          <div className="space-y-1">
            <label className="block text-[11px] font-semibold text-slate-700">
              پورت TCP (در صورت نبود Instance)
            </label>
            <input
              type="number"
              dir="ltr"
              value={port}
              onChange={(e) => setPort(e.target.value)}
              placeholder="1433"
              className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg text-left tabular-nums focus:outline-none focus:bg-white focus:border-teal-700"
            />
          </div>
          <div className="flex items-end pb-1">
            <label className="inline-flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={trustServerCertificate}
                onChange={(e) => setTrustServerCertificate(e.target.checked)}
                className="rounded border-slate-300 text-teal-700 focus:ring-teal-700"
              />
              <span>اعتماد به گواهی داخلی سرور</span>
            </label>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label className="block text-[11px] font-semibold text-slate-700">
              نام کاربری SQL (غیر از sa)
            </label>
            <input
              type="text"
              dir="ltr"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="mizan_app"
              className={`w-full px-3 py-2 text-xs bg-slate-50 border rounded-lg text-left focus:outline-none focus:bg-white ${
                isSaUser ? 'border-rose-400 focus:border-rose-600' : 'border-slate-300 focus:border-teal-700'
              }`}
            />
            {isSaUser && (
              <p className="text-[11px] text-rose-700">
                استفاده از کاربر «sa» مجاز نیست؛ لطفاً یک کاربر اختصاصی با دسترسی فقط به دیتابیس میزان تعریف کنید.
              </p>
            )}
          </div>
          <div className="space-y-1">
            <label className="block text-[11px] font-semibold text-slate-700">
              رمز عبور کاربر SQL
            </label>
            <input
              type="password"
              dir="ltr"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg text-left focus:outline-none focus:bg-white focus:border-teal-700"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <label className="inline-flex items-center gap-2 text-[11px] text-slate-600 cursor-pointer">
            <input
              type="checkbox"
              checked={encrypt}
              onChange={(e) => setEncrypt(e.target.checked)}
              className="rounded border-slate-300 text-teal-700 focus:ring-teal-700"
            />
            <span>رمزنگاری ارتباط TLS (Encrypt)</span>
          </label>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleTest}
              disabled={testing || initializing || isSaUser}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Server className="w-3.5 h-3.5" />}
              <span>تست اتصال</span>
            </button>
            <button
              type="button"
              onClick={handleInitialize}
              disabled={initializing || testing || isSaUser}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-lg bg-teal-800 text-white hover:bg-teal-900 disabled:opacity-50"
            >
              {initializing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Database className="w-3.5 h-3.5" />}
              <span>ساخت دیتابیس و اجرای Migration</span>
            </button>
          </div>
        </div>
      </div>

      {/* Feedback messages */}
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

      {/* Connection info / migrations summary */}
      {(testInfo || appliedMigrations.length > 0) && (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2 text-[11px] text-slate-700">
          {testInfo && (
            <div className="flex flex-wrap gap-4">
              <span>نسخه: <strong className="tabular-nums">{testInfo.serverVersion}</strong></span>
              {testInfo.edition && <span>ویرایش: <strong>{testInfo.edition}</strong></span>}
              <span>وضعیت دیتابیس: <strong>{testInfo.databaseExists ? 'موجود' : 'ایجاد خواهد شد'}</strong></span>
            </div>
          )}
          {appliedMigrations.length > 0 && (
            <div className="space-y-1 pt-1 border-t border-slate-200/80">
              <div className="font-bold text-slate-800">نسخه‌های ساختاری اعمال‌شده (Migration):</div>
              <ul className="space-y-0.5">
                {appliedMigrations.map((m) => (
                  <li key={m.version} className="flex items-center justify-between gap-2 tabular-nums">
                    <span className="truncate">v{m.version} — {m.name}</span>
                    <span className="text-emerald-700 font-semibold shrink-0">اعمال شده</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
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
