import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Database,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  type DiscoveredSqlDatabaseDto,
  type MigrationRecordDto,
  type SqlSetupStatusDto,
  clearSavedSqlPasswordApi,
  discoverSqlDatabasesApi,
  fetchSqlSetupStatus,
  initializeSqlDatabaseApi,
} from '../utils/sqlApiClient';
import { toPersianDigits } from '../utils/format';

export interface UnifiedSqlConnectionFormProps {
  /** Optional external status if parent already loaded it; form still stays in sync with /api/setup/status */
  initialStatus?: SqlSetupStatusDto | null;
  onStatusChange?: (status: SqlSetupStatusDto) => void;
  onInitialized?: (result: {
    status: SqlSetupStatusDto;
    createdDatabase: boolean;
    appliedMigrations: MigrationRecordDto[];
  }) => void;
  /** Compact heading text customization while preserving 100% identical form fields & flow */
  heading?: string;
}

const CREATE_NEW_OPTION = '__MIZAN_CREATE_NEW__';

export const UnifiedSqlConnectionForm: React.FC<UnifiedSqlConnectionFormProps> = ({
  initialStatus,
  onStatusChange,
  onInitialized,
  heading = 'مشخصات اتصال به SQL Server و شناسایی دیتابیس',
}) => {
  const [status, setStatus] = useState<SqlSetupStatusDto | null>(initialStatus ?? null);
  const [server, setServer] = useState('.\\SQLEXPRESS');
  const [instanceName, setInstanceName] = useState('');
  const [port, setPort] = useState('1433');
  const [database, setDatabase] = useState('MizanDB');
  const [username, setUsername] = useState('sa');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [savePassword, setSavePassword] = useState(true);
  const [clearingPassword, setClearingPassword] = useState(false);
  const [encrypt, setEncrypt] = useState(false);
  const [trustServerCertificate, setTrustServerCertificate] = useState(true);

  const [discoveredDbs, setDiscoveredDbs] = useState<DiscoveredSqlDatabaseDto[]>([]);
  const [dbSelectMode, setDbSelectMode] = useState<'list' | 'custom'>('custom');
  const [hasDiscovered, setHasDiscovered] = useState(false);

  const [discovering, setDiscovering] = useState(false);
  const [initializing, setInitializing] = useState(false);

  const [testInfo, setTestInfo] = useState<{
    serverVersion?: string;
    edition?: string;
    canCreateDatabase?: boolean;
    detectedMizanDatabase?: string | null;
  } | null>(null);
  const [appliedMigrations, setAppliedMigrations] = useState<MigrationRecordDto[]>(
    initialStatus?.migrations ?? []
  );
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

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
          setDatabase(res.config.database || 'MizanDB');
          setUsername(res.config.username || 'sa');
          setEncrypt(Boolean(res.config.encrypt));
          setTrustServerCertificate(res.config.trustServerCertificate !== false);
        }
        onStatusChange?.(res);
      })
      .catch(() => {
        // Ignore transient offline probe error
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isSaUser = username.trim().toLowerCase() === 'sa';

  const normalizedIncomingServer = useMemo(() => {
    const s = server.trim().toLowerCase();
    const inst = instanceName.trim().toLowerCase();
    if (inst && !s.includes('\\') && !s.includes(',')) return `${s}\\${inst}`;
    return s;
  }, [server, instanceName]);

  const normalizedSavedServer = useMemo(() => {
    const cfg = status?.config;
    if (!cfg) return '';
    const s = cfg.server.trim().toLowerCase();
    const inst = (cfg.instanceName || '').trim().toLowerCase();
    if (inst && !s.includes('\\') && !s.includes(',')) return `${s}\\${inst}`;
    return s;
  }, [status?.config]);

  const hasSavedPasswordForCurrentTarget = useMemo(() => {
    const cfg = status?.config;
    if (!cfg || !cfg.hasSavedPassword) return false;
    return (
      normalizedIncomingServer !== '' &&
      normalizedIncomingServer === normalizedSavedServer &&
      username.trim().toLowerCase() === cfg.username.trim().toLowerCase()
    );
  }, [status?.config, normalizedIncomingServer, normalizedSavedServer, username]);

  const selectedDbExists = useMemo(() => {
    if (!hasDiscovered) return null;
    const target = database.trim().toLowerCase();
    if (!target) return null;
    return discoveredDbs.some((d) => d.name.toLowerCase() === target);
  }, [hasDiscovered, discoveredDbs, database]);

  const buildPayload = () => ({
    server: server.trim(),
    instanceName: instanceName.trim() || undefined,
    port: Number(port) || 1433,
    database: database.trim() || 'MizanDB',
    username: username.trim(),
    password,
    encrypt,
    trustServerCertificate,
    savePassword,
    useSavedPassword: hasSavedPasswordForCurrentTarget && password.length === 0,
  });

  const handleClearSavedPassword = async () => {
    setError(null);
    setSuccessMsg(null);
    setClearingPassword(true);
    try {
      const res = await clearSavedSqlPasswordApi();
      setStatus(res.status);
      onStatusChange?.(res.status);
      setSuccessMsg('کلمه عبور ذخیره‌شده از سرور حذف شد.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در حذف کلمه عبور ذخیره‌شده.');
    } finally {
      setClearingPassword(false);
    }
  };

  const handleDiscoverDatabases = async () => {
    setError(null);
    setSuccessMsg(null);
    setTestInfo(null);
    if (!server.trim()) {
      setError('لطفاً نام سرور یا آدرس IP را وارد کنید.');
      return;
    }
    if (!username.trim()) {
      setError('لطفاً نام کاربری SQL Server (مثلاً sa یا نام کاربری اختصاصی) را وارد کنید.');
      return;
    }
    setDiscovering(true);
    try {
      const res = await discoverSqlDatabasesApi(buildPayload());
      if (!res.ok) {
        setError(res.error || 'برقراری اتصال و شناسایی دیتابیس‌ها ناموفق بود.');
        return;
      }
      const list = Array.isArray(res.databases) ? res.databases : [];
      setDiscoveredDbs(list);
      setHasDiscovered(true);
      setTestInfo({
        serverVersion: res.serverVersion,
        edition: res.edition,
        canCreateDatabase: res.canCreateDatabase,
        detectedMizanDatabase: res.detectedMizanDatabase ?? null,
      });

      const currentLower = database.trim().toLowerCase();
      const matchedCurrent = list.find((d) => d.name.toLowerCase() === currentLower);

      if (res.detectedMizanDatabase) {
        setDatabase(res.detectedMizanDatabase);
        setDbSelectMode('list');
        setSuccessMsg(
          `اتصال برقرار شد (${res.serverVersion}). ${toPersianDigits(
            list.length
          )} دیتابیس شناسایی شد و دیتابیس میزان «${res.detectedMizanDatabase}» به‌صورت خودکار انتخاب گردید.`
        );
      } else if (matchedCurrent) {
        setDatabase(matchedCurrent.name);
        setDbSelectMode('list');
        setSuccessMsg(
          `اتصال برقرار شد (${res.serverVersion}). ${toPersianDigits(
            list.length
          )} دیتابیس روی سرور شناسایی شد و «${matchedCurrent.name}» انتخاب شده است.`
        );
      } else if (list.length > 0) {
        setDatabase(list[0]!.name);
        setDbSelectMode('list');
        setSuccessMsg(
          `اتصال برقرار شد (${res.serverVersion}). ${toPersianDigits(
            list.length
          )} دیتابیس روی سرور شناسایی شد. دیتابیس مورد نظر را انتخاب کنید یا نام دیتابیس جدیدی وارد نمایید.`
        );
      } else {
        setDbSelectMode('custom');
        if (!database.trim()) setDatabase('MizanDB');
        setSuccessMsg(
          `اتصال برقرار شد (${res.serverVersion}). هنوز دیتابیس کاربری روی سرور نیست؛ با زدن «ذخیره و اتصال دیتابیس»، دیتابیس «${
            database.trim() || 'MizanDB'
          }» ساخته و ذخیره می‌شود.`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در شناسایی دیتابیس‌ها از SQL Server.');
    } finally {
      setDiscovering(false);
    }
  };

  const handleInitializeAndSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);
    setSuccessMsg(null);
    if (!server.trim()) {
      setError('لطفاً نام سرور یا آدرس IP را وارد کنید.');
      return;
    }
    if (!username.trim()) {
      setError('لطفاً نام کاربری SQL Server را وارد کنید.');
      return;
    }
    setInitializing(true);
    try {
      const payload = buildPayload();
      const res = await initializeSqlDatabaseApi(payload);
      if (!res.ok) {
        setError(res.error || 'اتصال، شناسایی و ذخیره تنظیمات دیتابیس ناموفق بود.');
        return;
      }
      setStatus(res.status);
      setAppliedMigrations(res.status.migrations || []);
      onStatusChange?.(res.status);
      onInitialized?.({
        status: res.status,
        createdDatabase: res.createdDatabase,
        appliedMigrations: res.appliedMigrations,
      });
      setPassword('');
      setDiscoveredDbs((prev) => {
        const exists = prev.some((d) => d.name.toLowerCase() === payload.database.toLowerCase());
        if (exists) {
          return prev.map((d) =>
            d.name.toLowerCase() === payload.database.toLowerCase()
              ? { ...d, isMizanDb: true }
              : d
          );
        }
        return [...prev, { name: payload.database, state: 'ONLINE', isMizanDb: true }];
      });
      setHasDiscovered(true);
      setDbSelectMode('list');
      setSuccessMsg(
        `${res.createdDatabase ? 'دیتابیس ایجاد شد و' : 'دیتابیس شناسایی و تأیید شد و'} ${toPersianDigits(
          res.status.schemaVersion
        )} نسخه ساختار اجرا گردید. ${
          payload.savePassword
            ? 'مشخصات و کلمه عبور اتصال به‌صورت رمزنگاری‌شده روی سرور ذخیره شد.'
            : 'مشخصات اتصال بدون ذخیره کلمه عبور روی سرور ثبت شد.'
        }`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در اتصال و ذخیره تنظیمات دیتابیس.');
    } finally {
      setInitializing(false);
    }
  };

  const canSubmit = Boolean(server.trim() && username.trim() && !discovering && !initializing);

  return (
    <div className="space-y-4 text-slate-900">
      {/* Unified Server Connection Status Header */}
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
                ? `متصل به SQL Server — ${status.config?.database} (نسخه ساختار ${toPersianDigits(
                    status.schemaVersion
                  )})`
                : 'اتصال یکپارچه به SQL Server / Express'}
            </div>
            <div className="text-[11px] opacity-80 mt-0.5 truncate">
              {status?.config
                ? `ذخیره‌شده در سرور (${
                    status.config.encryptionMode.startsWith('dpapi')
                      ? 'DPAPI'
                      : 'Encrypted Server Store'
                  }) · ${status.config.server} · کاربر: ${status.config.username}`
                : 'نام سرور و نام کاربری (sa یا هر کاربر مجاز) را وارد کنید تا دیتابیس‌ها شناسایی و ذخیره شوند.'}
            </div>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-800 shrink-0">
          <ShieldCheck className="w-3.5 h-3.5" />
          mssql
        </span>
      </div>

      {/* Unified Form Card */}
      <form
        onSubmit={handleInitializeAndSave}
        className="space-y-3.5 border border-slate-200 rounded-xl p-4 bg-white"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
            <Server className="w-4 h-4 text-teal-700" />
            <span>{heading}</span>
          </div>
        </div>

        {/* Row 1: Server + Instance */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sm:col-span-2 space-y-1">
            <label className="block text-[11px] font-semibold text-slate-700" htmlFor="unified-sql-server">
              نام سرور یا آدرس IP (پشتیبانی از Instance) <span className="text-rose-600">*</span>
            </label>
            <input
              id="unified-sql-server"
              type="text"
              dir="ltr"
              value={server}
              onChange={(e) => {
                setServer(e.target.value);
                setHasDiscovered(false);
              }}
              placeholder=".\SQLEXPRESS یا 192.168.1.10,1433"
              className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg text-left focus:outline-none focus:bg-white focus:border-teal-700"
            />
          </div>
          <div className="space-y-1">
            <label className="block text-[11px] font-semibold text-slate-700" htmlFor="unified-sql-instance">
              نام Instance (اختیاری)
            </label>
            <input
              id="unified-sql-instance"
              type="text"
              dir="ltr"
              value={instanceName}
              onChange={(e) => {
                setInstanceName(e.target.value);
                setHasDiscovered(false);
              }}
              placeholder="SQLEXPRESS"
              className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg text-left focus:outline-none focus:bg-white focus:border-teal-700"
            />
          </div>
        </div>

        {/* Row 2: Username + Password */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label className="block text-[11px] font-semibold text-slate-700" htmlFor="unified-sql-user">
              نام کاربری SQL (sa یا هر نام کاربری دیگر) <span className="text-rose-600">*</span>
            </label>
            <input
              id="unified-sql-user"
              type="text"
              dir="ltr"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="sa یا mizan_app"
              className={`w-full px-3 py-2 text-xs font-mono bg-slate-50 border rounded-lg text-left focus:outline-none focus:bg-white ${
                isSaUser
                  ? 'border-amber-400 focus:border-amber-600'
                  : 'border-slate-300 focus:border-teal-700'
              }`}
            />
            {isSaUser && (
              <p className="flex items-start gap-1.5 text-[11px] text-amber-800 leading-relaxed pt-0.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600" />
                <span>
                  اتصال با کاربر «sa» مجاز است؛ دیتابیس‌ها شناسایی و تنظیمات ذخیره می‌شوند. برای امنیت بیشتر در محیط اصلی، توصیه می‌شود کاربر اختصاصی SQL تعریف کنید.
                </span>
              </p>
            )}
          </div>
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <label className="block text-[11px] font-semibold text-slate-700" htmlFor="unified-sql-pass">
                رمز عبور کاربر SQL {isSaUser ? '(sa)' : ''}
              </label>
              {hasSavedPasswordForCurrentTarget && (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                  <KeyRound className="w-3 h-3" />
                  ذخیره‌شده روی سرور
                </span>
              )}
            </div>
            <div className="relative">
              <input
                id="unified-sql-pass"
                type={showPassword ? 'text' : 'password'}
                dir="ltr"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={
                  hasSavedPasswordForCurrentTarget
                    ? '•••••••• (رمز ذخیره‌شده استفاده می‌شود)'
                    : 'رمز عبور اتصال به SQL Server'
                }
                className={`w-full pr-3 pl-9 py-2 text-xs font-mono bg-slate-50 border rounded-lg text-left focus:outline-none focus:bg-white ${
                  hasSavedPasswordForCurrentTarget && !password
                    ? 'border-emerald-400 focus:border-teal-700'
                    : 'border-slate-300 focus:border-teal-700'
                }`}
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'مخفی کردن رمز عبور' : 'نمایش رمز عبور'}
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
              >
                {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={savePassword}
                  onChange={(e) => setSavePassword(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-700"
                />
                <span>ذخیره کلمه عبور اتصال (رمزنگاری‌شده روی سرور)</span>
              </label>
              {hasSavedPasswordForCurrentTarget && (
                <button
                  type="button"
                  onClick={() => void handleClearSavedPassword()}
                  disabled={clearingPassword}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-700 hover:text-rose-900 disabled:opacity-50"
                >
                  {clearingPassword ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Trash2 className="w-3 h-3" />
                  )}
                  <span>حذف رمز ذخیره‌شده</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Row 3: Database Discovery / Selection + TCP Port */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sm:col-span-2 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <label className="block text-[11px] font-semibold text-slate-700" htmlFor="unified-sql-db">
                دیتابیس {hasDiscovered && discoveredDbs.length > 0 ? `(${toPersianDigits(discoveredDbs.length)} دیتابیس شناسایی‌شده)` : '(شناسایی خودکار یا نام جدید)'}
              </label>
              <button
                type="button"
                onClick={() => void handleDiscoverDatabases()}
                disabled={!canSubmit}
                className="inline-flex items-center gap-1 text-[11px] font-bold text-teal-800 hover:text-teal-950 disabled:opacity-50"
              >
                {discovering ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <RefreshCw className="w-3 h-3" />
                )}
                <span>شناسایی دیتابیس‌ها</span>
              </button>
            </div>

            {dbSelectMode === 'list' && discoveredDbs.length > 0 ? (
              <div className="flex gap-2">
                <select
                  id="unified-sql-db"
                  dir="ltr"
                  value={
                    discoveredDbs.some((d) => d.name === database)
                      ? database
                      : CREATE_NEW_OPTION
                  }
                  onChange={(e) => {
                    if (e.target.value === CREATE_NEW_OPTION) {
                      setDbSelectMode('custom');
                      setDatabase('MizanDB');
                    } else {
                      setDatabase(e.target.value);
                    }
                  }}
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-emerald-400 rounded-lg text-left focus:outline-none focus:bg-white focus:border-teal-700"
                >
                  {discoveredDbs.map((db) => (
                    <option key={db.name} value={db.name}>
                      {db.name}
                      {db.isMizanDb ? '  [دیتابیس میزان]' : ''}
                    </option>
                  ))}
                  <option value={CREATE_NEW_OPTION}>+ ایجاد دیتابیس جدید...</option>
                </select>
                <button
                  type="button"
                  onClick={() => setDbSelectMode('custom')}
                  className="px-2.5 py-2 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg shrink-0 whitespace-nowrap"
                >
                  نام جدید
                </button>
              </div>
            ) : (
              <div className="flex gap-2">
                <input
                  id="unified-sql-db"
                  type="text"
                  dir="ltr"
                  value={database}
                  onChange={(e) => setDatabase(e.target.value)}
                  placeholder="MizanDB"
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg text-left focus:outline-none focus:bg-white focus:border-teal-700"
                />
                {discoveredDbs.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setDbSelectMode('list')}
                    className="px-2.5 py-2 text-[11px] font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg shrink-0 whitespace-nowrap"
                  >
                    فهرست
                  </button>
                )}
              </div>
            )}

            {selectedDbExists !== null && (
              <p
                className={`text-[11px] ${
                  selectedDbExists ? 'text-emerald-700' : 'text-slate-600'
                }`}
              >
                {selectedDbExists
                  ? `دیتابیس «${database}» روی سرور موجود است و مستقیماً متصل و ذخیره می‌شود.`
                  : `دیتابیس «${database}» هنوز روی سرور وجود ندارد؛ هنگام ذخیره، به‌صورت خودکار ایجاد و راه‌اندازی می‌شود.`}
              </p>
            )}
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-semibold text-slate-700" htmlFor="unified-sql-port">
              پورت TCP
            </label>
            <input
              id="unified-sql-port"
              type="number"
              dir="ltr"
              min={1}
              max={65535}
              value={port}
              onChange={(e) => setPort(e.target.value)}
              placeholder="1433"
              className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg text-left tabular-nums focus:outline-none focus:bg-white focus:border-teal-700"
            />
          </div>
        </div>

        {/* Row 4: TLS Options + Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-700">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={encrypt}
                onChange={(e) => setEncrypt(e.target.checked)}
                className="rounded border-slate-300 text-teal-700 focus:ring-teal-700"
              />
              <span>رمزنگاری TLS</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={trustServerCertificate}
                onChange={(e) => setTrustServerCertificate(e.target.checked)}
                className="rounded border-slate-300 text-teal-700 focus:ring-teal-700"
              />
              <span>اعتماد به گواهی داخلی سرور</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleDiscoverDatabases()}
              disabled={!canSubmit}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
            >
              {discovering ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Search className="w-3.5 h-3.5" />
              )}
              <span>شناسایی دیتابیس‌ها و تست اتصال</span>
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-lg bg-teal-800 text-white hover:bg-teal-900 disabled:opacity-50 whitespace-nowrap"
            >
              {initializing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Database className="w-3.5 h-3.5" />
              )}
              <span>ذخیره و اتصال دیتابیس</span>
            </button>
          </div>
        </div>
      </form>

      {/* Feedback Messages */}
      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800"
        >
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

      {/* Server Discovery Info & Applied Migrations */}
      {(testInfo || appliedMigrations.length > 0) && (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2 text-[11px] text-slate-700">
          {testInfo && (
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              <span>
                نسخه سرور: <strong className="tabular-nums">{testInfo.serverVersion}</strong>
              </span>
              {testInfo.edition && (
                <span>
                  ویرایش: <strong>{testInfo.edition}</strong>
                </span>
              )}
              <span>
                دیتابیس‌های شناسایی‌شده:{' '}
                <strong className="tabular-nums">{toPersianDigits(discoveredDbs.length)}</strong>
              </span>
              {testInfo.detectedMizanDatabase && (
                <span className="text-emerald-800">
                  دیتابیس میزان شناسایی‌شده: <strong>{testInfo.detectedMizanDatabase}</strong>
                </span>
              )}
            </div>
          )}
          {appliedMigrations.length > 0 && (
            <div className="space-y-1 pt-1.5 border-t border-slate-200/80">
              <div className="font-bold text-slate-800">نسخه‌های ساختاری اعمال‌شده:</div>
              <ul className="space-y-0.5">
                {appliedMigrations.map((m) => (
                  <li key={m.version} className="flex items-center justify-between gap-2 tabular-nums">
                    <span className="truncate">
                      v{m.version} — {m.name}
                    </span>
                    <span className="text-emerald-700 font-semibold shrink-0">اعمال شده</span>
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
