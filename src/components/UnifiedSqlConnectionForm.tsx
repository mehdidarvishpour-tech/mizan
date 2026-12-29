import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Database,
  Eye,
  EyeOff,
  HardDrive,
  KeyRound,
  Loader2,
  Plus,
  Radar,
  RefreshCw,
  Server,
  Trash2,
} from 'lucide-react';
import {
  type DatabaseStorageInfoDto,
  type DiscoveredSqlDatabaseDto,
  type DiscoveredSqlServerInstanceDto,
  type MigrationRecordDto,
  type SqlSetupStatusDto,
  clearSavedSqlPasswordApi,
  createSqlDatabaseApi,
  discoverSqlDatabasesApi,
  discoverSqlServersApi,
  fetchSqlSetupStatus,
  initializeSqlDatabaseApi,
  testSqlConnectionApi,
} from '../utils/sqlApiClient';
import {
  buildFiscalDatabaseName,
  getCurrentJalaliYear,
  getSuggestedFiscalYears,
  normalizeCompanyCode,
  parseFiscalYear,
  parseMizanDatabaseName,
} from '../../shared/dbNamingStandard';
import { toPersianDigits } from '../utils/format';
import { emitSqlStatusChanged } from '../utils/sqlAutoSync';

export interface UnifiedSqlConnectionFormProps {
  initialStatus?: SqlSetupStatusDto | null;
  onStatusChange?: (status: SqlSetupStatusDto) => void;
  onInitialized?: (result: {
    status: SqlSetupStatusDto;
    createdDatabase: boolean;
    appliedMigrations: MigrationRecordDto[];
  }) => void;
  heading?: string;
}

const CREATE_NEW_OPTION = '__MIZAN_CREATE_NEW__';

interface ConnectionCheckSummary {
  ok: boolean;
  serverVersion?: string;
  edition?: string;
  databaseExists?: boolean;
  canCreateDatabase?: boolean;
  databaseCount?: number;
  latencyMs?: number;
}

export const UnifiedSqlConnectionForm: React.FC<UnifiedSqlConnectionFormProps> = ({
  initialStatus,
  onStatusChange,
  onInitialized,
}) => {
  const defaultFiscalYear = useMemo(() => getCurrentJalaliYear(), []);
  const fiscalYearChoices = useMemo(
    () => getSuggestedFiscalYears(defaultFiscalYear),
    [defaultFiscalYear]
  );

  const [status, setStatus] = useState<SqlSetupStatusDto | null>(initialStatus ?? null);
  const [server, setServer] = useState('.\\SQLEXPRESS');
  const [username, setUsername] = useState('sa');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [savePassword, setSavePassword] = useState(true);

  // Discovered servers & databases
  const [discoveredServers, setDiscoveredServers] = useState<DiscoveredSqlServerInstanceDto[]>([]);
  const [serverScanNote, setServerScanNote] = useState<string | null>(null);
  const [discoveredDbs, setDiscoveredDbs] = useState<DiscoveredSqlDatabaseDto[]>([]);
  const [checkSummary, setCheckSummary] = useState<ConnectionCheckSummary | null>(null);

  // Advanced options (collapsed by default)
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [instanceName, setInstanceName] = useState('');
  const [port, setPort] = useState('1433');
  const [encrypt, setEncrypt] = useState(false);
  const [trustServerCertificate, setTrustServerCertificate] = useState(true);
  const [companyCode, setCompanyCode] = useState('MAIN');
  const [fiscalYearInput, setFiscalYearInput] = useState(String(defaultFiscalYear));
  const [isSandboxDb, setIsSandboxDb] = useState(false);
  const [database, setDatabase] = useState(`Mizan_Co_MAIN_FY${defaultFiscalYear}`);
  const [dataDirectory, setDataDirectory] = useState('');
  const [dbSelectMode, setDbSelectMode] = useState<'auto' | 'list' | 'builder'>('auto');

  // Action states
  const [busy, setBusy] = useState<
    'scan_servers' | 'check_conn' | 'find_db' | 'create_db' | 'quick_connect' | 'clear_pwd' | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [storageInfo, setStorageInfo] = useState<DatabaseStorageInfoDto | null>(null);

  useEffect(() => {
    let active = true;
    fetchSqlSetupStatus()
      .then((res) => {
        if (!active) return;
        setStatus(res);
        if (res.config) {
          setServer(res.config.server);
          setInstanceName(res.config.instanceName || '');
          setPort(String(res.config.port || 1433));
          setUsername(res.config.username || 'sa');
          setDatabase(res.config.database || `Mizan_Co_MAIN_FY${defaultFiscalYear}`);
          const parsed = parseMizanDatabaseName(res.config.database || '');
          if (parsed.companyCode) setCompanyCode(parsed.companyCode);
          if (parsed.fiscalYear) setFiscalYearInput(String(parsed.fiscalYear));
          setIsSandboxDb(parsed.isSandbox);
          setEncrypt(Boolean(res.config.encrypt));
          setTrustServerCertificate(res.config.trustServerCertificate !== false);
        }
        emitSqlStatusChanged({
          connected: Boolean(res.connected),
          engine: 'mssql',
          serverName: res.config?.server,
          port: res.config?.port,
          databaseName: res.config?.database,
          username: res.config?.username,
        });
        onStatusChange?.(res);
      })
      .catch(() => {
        // Ignore offline probe error
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

  const hasSavedPassword = useMemo(() => {
    const cfg = status?.config;
    if (!cfg?.hasSavedPassword) return false;
    return (
      normalizedIncomingServer !== '' &&
      normalizedIncomingServer === normalizedSavedServer &&
      username.trim().toLowerCase() === cfg.username.trim().toLowerCase()
    );
  }, [status?.config, normalizedIncomingServer, normalizedSavedServer, username]);

  const builderResult = useMemo(
    () =>
      buildFiscalDatabaseName({
        companyCode,
        fiscalYear: fiscalYearInput,
        isSandbox: isSandboxDb,
      }),
    [companyCode, fiscalYearInput, isSandboxDb]
  );

  const activeDbName = useMemo(() => {
    if (dbSelectMode === 'builder' && builderResult.ok) return builderResult.databaseName;
    return database.trim() || `Mizan_Co_MAIN_FY${defaultFiscalYear}`;
  }, [dbSelectMode, builderResult, database, defaultFiscalYear]);

  const groupedDbs = useMemo(() => {
    const standard: DiscoveredSqlDatabaseDto[] = [];
    const legacy: DiscoveredSqlDatabaseDto[] = [];
    const other: DiscoveredSqlDatabaseDto[] = [];
    for (const db of discoveredDbs) {
      const kind = db.kind ?? parseMizanDatabaseName(db.name).kind;
      if (kind === 'standard_fiscal') standard.push(db);
      else if (kind === 'legacy_mizan' || kind === 'master' || db.isMizanDb) legacy.push(db);
      else other.push(db);
    }
    return { standard, legacy, other };
  }, [discoveredDbs]);

  const buildPayload = (targetDbOverride?: string) => {
    const resolvedDb = targetDbOverride || activeDbName;
    const parsedTarget = parseMizanDatabaseName(resolvedDb);
    return {
      server: server.trim(),
      instanceName: instanceName.trim() || undefined,
      port: Number(port) || 1433,
      database: resolvedDb,
      username: username.trim(),
      password,
      encrypt,
      trustServerCertificate,
      savePassword,
      useSavedPassword: hasSavedPassword && password.length === 0,
      companyCode:
        dbSelectMode === 'builder' && builderResult.ok
          ? builderResult.companyCode
          : parsedTarget.companyCode ?? undefined,
      fiscalYear:
        dbSelectMode === 'builder' && builderResult.ok
          ? builderResult.fiscalYear
          : parsedTarget.fiscalYear ?? undefined,
      isSandbox:
        dbSelectMode === 'builder' && builderResult.ok
          ? builderResult.isSandbox
          : parsedTarget.isSandbox,
      dataDirectory: dataDirectory.trim() || undefined,
    };
  };

  const ensureBasicInputs = (): boolean => {
    if (!server.trim()) {
      setError('نام سرور SQL را وارد کنید.');
      return false;
    }
    if (!username.trim()) {
      setError('نام کاربری SQL را وارد کنید.');
      return false;
    }
    return true;
  };

  // 1. Discover SQL Servers on local network
  const handleDiscoverServers = async () => {
    setError(null);
    setSuccessMsg(null);
    setServerScanNote(null);
    setBusy('scan_servers');
    try {
      const res = await discoverSqlServersApi();
      setDiscoveredServers(res.servers || []);
      setServerScanNote(res.note);
      if (res.servers.length === 1) {
        const only = res.servers[0]!;
        setServer(only.serverAddress);
        setInstanceName(only.instanceName || '');
        if (only.port) setPort(String(only.port));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در شناسایی سرورهای SQL.');
    } finally {
      setBusy(null);
    }
  };

  // 2. Check / Test Connection
  const handleCheckConnection = async () => {
    setError(null);
    setSuccessMsg(null);
    setCheckSummary(null);
    if (!ensureBasicInputs()) return;
    setBusy('check_conn');
    try {
      const res = await testSqlConnectionApi(buildPayload());
      if (!res.ok) {
        setError(res.error || 'برقراری اتصال ناموفق بود.');
        return;
      }
      const list = Array.isArray(res.databases) ? res.databases : [];
      if (list.length > 0) setDiscoveredDbs(list);
      setCheckSummary({
        ok: true,
        serverVersion: res.serverVersion,
        edition: res.edition,
        databaseExists: res.databaseExists,
        canCreateDatabase: res.canCreateDatabase,
        databaseCount: list.length,
        latencyMs: res.latencyMs,
      });
      setSuccessMsg(
        `اتصال سالم است (${toPersianDigits(res.latencyMs ?? 1)} میلی‌ثانیه).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در کنترل اتصال.');
    } finally {
      setBusy(null);
    }
  };

  // 3. Find Databases on Server
  const handleFindDatabases = async () => {
    setError(null);
    setSuccessMsg(null);
    if (!ensureBasicInputs()) return;
    setBusy('find_db');
    try {
      const res = await discoverSqlDatabasesApi(buildPayload());
      if (!res.ok) {
        setError(res.error || 'پیدا کردن دیتابیس‌ها ناموفق بود.');
        return;
      }
      const list = Array.isArray(res.databases) ? res.databases : [];
      setDiscoveredDbs(list);
      if (res.detectedMizanDatabase) {
        setDatabase(res.detectedMizanDatabase);
        setDbSelectMode('list');
        setSuccessMsg(
          `${toPersianDigits(list.length)} دیتابیس پیدا شد و دیتابیس میزان «${res.detectedMizanDatabase}» انتخاب گردید.`
        );
      } else if (list.length > 0) {
        setDbSelectMode('list');
        setSuccessMsg(`${toPersianDigits(list.length)} دیتابیس روی سرور پیدا شد.`);
      } else {
        setDbSelectMode('builder');
        setSuccessMsg(
          `هنوز دیتابیس کاربری روی سرور وجود ندارد. برای ساخت دیتابیس جدید روی «ایجاد دیتابیس» بزنید.`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در پیدا کردن دیتابیس‌ها.');
    } finally {
      setBusy(null);
    }
  };

  // 4. Create Database (explicit)
  const handleCreateDatabase = async () => {
    setError(null);
    setSuccessMsg(null);
    setStorageInfo(null);
    if (!ensureBasicInputs()) return;
    if (!builderResult.ok) {
      setError(builderResult.error);
      setAdvancedOpen(true);
      return;
    }
    const targetName =
      dbSelectMode === 'list' && database.trim() && !discoveredDbs.some((d) => d.name === database)
        ? database.trim()
        : builderResult.databaseName;

    setBusy('create_db');
    try {
      const payload = buildPayload(targetName);
      const res = await createSqlDatabaseApi(payload);
      if (!res.ok) {
        setError(res.error || 'ایجاد دیتابیس ناموفق بود.');
        return;
      }
      setDatabase(payload.database);
      setStatus(res.status);
      setPassword('');
      setDbSelectMode('list');
      setStorageInfo(res.storageInfo ?? null);
      emitSqlStatusChanged({
        connected: Boolean(res.status.connected),
        engine: 'mssql',
        serverName: res.status.config?.server,
        port: res.status.config?.port,
        databaseName: res.status.config?.database,
        username: res.status.config?.username,
      });
      onStatusChange?.(res.status);
      onInitialized?.({
        status: res.status,
        createdDatabase: res.createdDatabase,
        appliedMigrations: res.appliedMigrations,
      });
      setDiscoveredDbs((prev) =>
        prev.some((d) => d.name.toLowerCase() === payload.database.toLowerCase())
          ? prev
          : [
              {
                name: payload.database,
                state: 'ONLINE',
                isMizanDb: true,
                kind: 'standard_fiscal',
                companyCode: payload.companyCode ?? null,
                fiscalYear: payload.fiscalYear ?? null,
                isSandbox: Boolean(payload.isSandbox),
                followsStandard: true,
                schemaVersion: res.status.schemaVersion,
                displayTitle: null,
              },
              ...prev,
            ]
      );
      setSuccessMsg(
        res.createdDatabase
          ? `دیتابیس «${payload.database}» با جداول و اطلاعات اولیه ایجاد و ذخیره شد.`
          : `دیتابیس «${payload.database}» از قبل موجود بود؛ جداول بررسی، اطلاعات اولیه تکمیل و اتصال ذخیره شد.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در ایجاد دیتابیس.');
    } finally {
      setBusy(null);
    }
  };

  // Primary 1-click flow: discover existing Mizan DB or create standard DB + tables + seed + save
  const handleQuickConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setStorageInfo(null);
    if (!ensureBasicInputs()) return;
    if (dbSelectMode === 'builder' && !builderResult.ok) {
      setError(builderResult.error);
      return;
    }

    setBusy('quick_connect');
    try {
      let targetDb = activeDbName;
      if (dbSelectMode === 'auto') {
        const probe = await discoverSqlDatabasesApi(buildPayload(targetDb));
        if (!probe.ok) {
          setError(probe.error || 'برقراری اتصال به SQL Server ناموفق بود.');
          return;
        }
        const list = Array.isArray(probe.databases) ? probe.databases : [];
        setDiscoveredDbs(list);
        targetDb = probe.detectedMizanDatabase
          ? probe.detectedMizanDatabase
          : builderResult.ok
            ? builderResult.databaseName
            : `Mizan_Co_MAIN_FY${defaultFiscalYear}`;
      }

      const payload = buildPayload(targetDb);
      const res = await initializeSqlDatabaseApi(payload);
      if (!res.ok) {
        setError(res.error || 'اتصال و راه‌اندازی دیتابیس ناموفق بود.');
        return;
      }

      setDatabase(payload.database);
      setStatus(res.status);
      setPassword('');
      setStorageInfo(res.storageInfo ?? null);
      emitSqlStatusChanged({
        connected: Boolean(res.status.connected),
        engine: 'mssql',
        serverName: res.status.config?.server,
        port: res.status.config?.port,
        databaseName: res.status.config?.database,
        username: res.status.config?.username,
      });
      onStatusChange?.(res.status);
      onInitialized?.({
        status: res.status,
        createdDatabase: res.createdDatabase,
        appliedMigrations: res.appliedMigrations,
      });

      setSuccessMsg(
        res.createdDatabase
          ? `دیتابیس «${payload.database}» ساخته شد، جداول و اطلاعات اولیه ثبت و تنظیمات ذخیره گردید.`
          : `اتصال به دیتابیس «${payload.database}» برقرار و تنظیمات ذخیره شد.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در اتصال و راه‌اندازی دیتابیس.');
    } finally {
      setBusy(null);
    }
  };

  const handleClearSavedPassword = async () => {
    setError(null);
    setSuccessMsg(null);
    setBusy('clear_pwd');
    try {
      const res = await clearSavedSqlPasswordApi();
      setStatus(res.status);
      onStatusChange?.(res.status);
      setSuccessMsg('کلمه عبور ذخیره‌شده حذف شد.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در حذف کلمه عبور.');
    } finally {
      setBusy(null);
    }
  };

  const isBusy = busy !== null;
  const canUseServer = Boolean(server.trim() && username.trim() && !isBusy);

  return (
    <form onSubmit={handleQuickConnect} className="space-y-4 text-slate-900">
      {/* Compact 1-line status */}
      <div
        className={`flex items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-xs ${
          status?.connected
            ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
            : 'bg-slate-50 border-slate-200 text-slate-700'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          {status?.connected ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
          ) : (
            <Database className="w-4 h-4 text-teal-700 shrink-0" />
          )}
          <span className="font-bold truncate">
            {status?.connected
              ? `متصل به ${status.config?.database} (${status.config?.server})`
              : 'اتصال سریع به SQL Server'}
          </span>
        </div>
        {hasSavedPassword && (
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 shrink-0">
            <KeyRound className="w-3 h-3" />
            رمز ذخیره شده
          </span>
        )}
      </div>

      {/* Essential 3 fields + Discover SQL Servers */}
      <div className="space-y-3">
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <label className="block text-xs font-semibold text-slate-800" htmlFor="unified-sql-server">
              نام سرور SQL
            </label>
            <button
              type="button"
              onClick={() => void handleDiscoverServers()}
              disabled={isBusy}
              className="inline-flex items-center gap-1 text-[11px] font-bold text-teal-800 hover:text-teal-950 disabled:opacity-50"
            >
              {busy === 'scan_servers' ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Radar className="w-3 h-3" />
              )}
              <span>شناسایی سرورهای SQL</span>
            </button>
          </div>
          <div className="relative">
            <Server className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id="unified-sql-server"
              type="text"
              dir="ltr"
              value={server}
              onChange={(e) => setServer(e.target.value)}
              placeholder=".\SQLEXPRESS یا 192.168.1.10"
              autoFocus
              className="w-full pr-9 pl-3 py-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg text-left focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
            />
          </div>

          {/* Discovered SQL Servers quick list */}
          {(discoveredServers.length > 0 || serverScanNote) && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 space-y-1.5 text-[11px]">
              {serverScanNote && <p className="text-slate-600 leading-relaxed">{serverScanNote}</p>}
              {discoveredServers.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {discoveredServers.map((srv) => (
                    <button
                      key={`${srv.serverAddress}-${srv.port ?? ''}`}
                      type="button"
                      onClick={() => {
                        setServer(srv.serverAddress);
                        setInstanceName(srv.instanceName || '');
                        if (srv.port) setPort(String(srv.port));
                        setError(null);
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-teal-300 bg-white hover:bg-teal-50 font-mono text-teal-900"
                      dir="ltr"
                    >
                      <span>{srv.serverAddress}</span>
                      {srv.port && <span className="text-slate-400">:{srv.port}</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label className="block text-xs font-semibold text-slate-800" htmlFor="unified-sql-user">
              نام کاربری
            </label>
            <input
              id="unified-sql-user"
              type="text"
              dir="ltr"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="sa"
              className="w-full px-3 py-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg text-left focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-semibold text-slate-800" htmlFor="unified-sql-pass">
              کلمه عبور
            </label>
            <div className="relative">
              <input
                id="unified-sql-pass"
                type={showPassword ? 'text' : 'password'}
                dir="ltr"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={hasSavedPassword ? '•••••••• (ذخیره‌شده)' : 'کلمه عبور'}
                className="w-full pr-3 pl-9 py-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg text-left focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'مخفی کردن رمز' : 'نمایش رمز'}
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={savePassword}
              onChange={(e) => setSavePassword(e.target.checked)}
              className="rounded border-slate-300 text-teal-700 focus:ring-teal-700"
            />
            <span>ذخیره کلمه عبور اتصال (رمزنگاری‌شده روی سرور)</span>
          </label>
          <span className="text-[11px] text-slate-500">
            دیتابیس: <code dir="ltr" className="font-mono text-slate-700">{activeDbName}</code>
          </span>
        </div>
      </div>

      {/* Explicit Action Bar: Check Connection, Find DB, Create DB + Primary Auto Setup */}
      <div className="space-y-2 pt-1">
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => void handleCheckConnection()}
            disabled={!canUseServer}
            className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
          >
            {busy === 'check_conn' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Activity className="w-3.5 h-3.5 text-teal-700" />
            )}
            <span>کنترل اتصال</span>
          </button>

          <button
            type="button"
            onClick={() => void handleFindDatabases()}
            disabled={!canUseServer}
            className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
          >
            {busy === 'find_db' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5 text-teal-700" />
            )}
            <span>پیدا کردن دیتابیس</span>
          </button>

          <button
            type="button"
            onClick={() => void handleCreateDatabase()}
            disabled={!canUseServer}
            className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-semibold rounded-lg border border-teal-300 bg-teal-50 text-teal-900 hover:bg-teal-100 disabled:opacity-50 whitespace-nowrap"
          >
            {busy === 'create_db' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Plus className="w-3.5 h-3.5 text-teal-800" />
            )}
            <span>ایجاد دیتابیس</span>
          </button>
        </div>

        <button
          type="submit"
          disabled={!canUseServer}
          className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-bold rounded-lg bg-teal-800 text-white hover:bg-teal-900 disabled:opacity-50 transition-colors"
        >
          {busy === 'quick_connect' ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Database className="w-4 h-4" />
          )}
          <span>اتصال و راه‌اندازی خودکار</span>
        </button>
      </div>

      {/* Quick database selector when databases are found */}
      {discoveredDbs.length > 0 && (
        <div className="space-y-1">
          <label className="block text-[11px] font-semibold text-slate-600" htmlFor="quick-db-select">
            دیتابیس‌های پیدا‌شده ({toPersianDigits(discoveredDbs.length)})
          </label>
          <select
            id="quick-db-select"
            dir="ltr"
            value={discoveredDbs.some((d) => d.name === database) ? database : CREATE_NEW_OPTION}
            onChange={(e) => {
              if (e.target.value === CREATE_NEW_OPTION) {
                setDbSelectMode('builder');
                setAdvancedOpen(true);
                if (builderResult.ok) setDatabase(builderResult.databaseName);
              } else {
                setDatabase(e.target.value);
                setDbSelectMode('list');
              }
            }}
            className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-emerald-400 rounded-lg text-left focus:outline-none focus:border-teal-700"
          >
            {groupedDbs.standard.length > 0 && (
              <optgroup label="استاندارد سال مالی میزان">
                {groupedDbs.standard.map((db) => (
                  <option key={db.name} value={db.name}>
                    {db.name} — سال مالی {db.fiscalYear ? toPersianDigits(db.fiscalYear) : ''}
                  </option>
                ))}
              </optgroup>
            )}
            {groupedDbs.legacy.length > 0 && (
              <optgroup label="دیتابیس‌های قبلی میزان">
                {groupedDbs.legacy.map((db) => (
                  <option key={db.name} value={db.name}>
                    {db.name}
                  </option>
                ))}
              </optgroup>
            )}
            {groupedDbs.other.length > 0 && (
              <optgroup label="سایر دیتابیس‌ها">
                {groupedDbs.other.map((db) => (
                  <option key={db.name} value={db.name}>
                    {db.name}
                  </option>
                ))}
              </optgroup>
            )}
            <option value={CREATE_NEW_OPTION}>+ ساخت دیتابیس جدید (سال مالی)...</option>
          </select>
        </div>
      )}

      {/* Connection Health Summary */}
      {checkSummary?.ok && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-emerald-950">
          <span>
            نسخه: <strong className="tabular-nums">{checkSummary.serverVersion || 'SQL Server'}</strong>
          </span>
          <span>
            زمان پاسخ: <strong className="tabular-nums">{toPersianDigits(checkSummary.latencyMs ?? 1)} ms</strong>
          </span>
          <span>
            مجوز ایجاد دیتابیس: <strong>{checkSummary.canCreateDatabase ? 'دارد' : 'ندارد'}</strong>
          </span>
          <span>
            وضعیت دیتابیس هدف: <strong>{checkSummary.databaseExists ? 'موجود است' : 'آماده ایجاد'}</strong>
          </span>
          {typeof checkSummary.databaseCount === 'number' && (
            <span>
              تعداد دیتابیس: <strong className="tabular-nums">{toPersianDigits(checkSummary.databaseCount)}</strong>
            </span>
          )}
        </div>
      )}

      {/* Inline Feedback */}
      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800 leading-relaxed"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
          <span>{error}</span>
        </div>
      )}
      {successMsg && (
        <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
          <span>{successMsg}</span>
        </div>
      )}

      {storageInfo && (
        <div
          role="status"
          className={`rounded-lg border px-3.5 py-2.5 text-xs space-y-1.5 ${
            storageInfo.isNonSystemDrive
              ? 'border-emerald-300 bg-emerald-50/80 text-emerald-950'
              : storageInfo.driveLetter === 'C'
                ? 'border-amber-300 bg-amber-50 text-amber-950'
                : 'border-slate-200 bg-slate-50 text-slate-800'
          }`}
        >
          <div className="flex items-center gap-2 font-bold">
            <HardDrive
              className={`w-4 h-4 shrink-0 ${
                storageInfo.isNonSystemDrive
                  ? 'text-emerald-700'
                  : storageInfo.driveLetter === 'C'
                    ? 'text-amber-700'
                    : 'text-slate-600'
              }`}
            />
            <span>
              {storageInfo.isNonSystemDrive
                ? `محل ذخیره دیتابیس (درایو غیر از ویندوز ${storageInfo.driveLetter}:)`
                : storageInfo.driveLetter === 'C'
                  ? 'هشدار محل ذخیره دیتابیس (درایو ویندوز C:)'
                  : 'محل ذخیره فایل‌های دیتابیس'}
            </span>
          </div>
          <p className="leading-relaxed">{storageInfo.message}</p>
          {(storageInfo.dataFilePath || storageInfo.logFilePath) && (
            <div className="space-y-1 pt-1 border-t border-current/10 text-[11px]">
              {storageInfo.dataFilePath && (
                <div className="flex items-start justify-between gap-2">
                  <span className="font-semibold shrink-0">فایل داده (MDF):</span>
                  <code dir="ltr" className="font-mono break-all text-left">
                    {storageInfo.dataFilePath}
                  </code>
                </div>
              )}
              {storageInfo.logFilePath && (
                <div className="flex items-start justify-between gap-2">
                  <span className="font-semibold shrink-0">فایل لاگ (LDF):</span>
                  <code dir="ltr" className="font-mono break-all text-left">
                    {storageInfo.logFilePath}
                  </code>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Collapsed Advanced Settings */}
      <div className="border-t border-slate-200 pt-2">
        <button
          type="button"
          onClick={() => setAdvancedOpen((v) => !v)}
          className="w-full py-1.5 flex items-center justify-between text-xs font-semibold text-slate-600 hover:text-slate-900"
        >
          <span>تنظیمات پیشرفته (مسیر ذخیره، سال مالی، کد شرکت، پورت و امنیت)</span>
          <ChevronDown
            className={`w-4 h-4 text-slate-400 transition-transform ${
              advancedOpen ? 'rotate-180' : ''
            }`}
          />
        </button>

        {advancedOpen && (
          <div className="mt-3 space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-slate-700" htmlFor="adv-company-code">
                  کد شرکت (انگلیسی)
                </label>
                <input
                  id="adv-company-code"
                  type="text"
                  dir="ltr"
                  value={companyCode}
                  onChange={(e) => {
                    const next = normalizeCompanyCode(e.target.value);
                    setCompanyCode(next);
                    setDbSelectMode('builder');
                    const built = buildFiscalDatabaseName({
                      companyCode: next,
                      fiscalYear: fiscalYearInput,
                      isSandbox: isSandboxDb,
                    });
                    if (built.ok) setDatabase(built.databaseName);
                  }}
                  placeholder="MAIN"
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg text-left"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-slate-700" htmlFor="adv-fiscal-year">
                  سال مالی
                </label>
                <input
                  id="adv-fiscal-year"
                  type="text"
                  dir="ltr"
                  list="mizan-adv-fy-list"
                  value={fiscalYearInput}
                  onChange={(e) => {
                    const raw = e.target.value.slice(0, 4);
                    setFiscalYearInput(raw);
                    setDbSelectMode('builder');
                    const fy = parseFiscalYear(raw);
                    if (fy !== null) {
                      const built = buildFiscalDatabaseName({
                        companyCode,
                        fiscalYear: fy,
                        isSandbox: isSandboxDb,
                      });
                      if (built.ok) setDatabase(built.databaseName);
                    }
                  }}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg text-left tabular-nums"
                />
                <datalist id="mizan-adv-fy-list">
                  {fiscalYearChoices.map((yr) => (
                    <option key={yr} value={String(yr)} />
                  ))}
                </datalist>
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-slate-700" htmlFor="adv-db-env">
                  محیط
                </label>
                <select
                  id="adv-db-env"
                  value={isSandboxDb ? 'sandbox' : 'co'}
                  onChange={(e) => {
                    const sb = e.target.value === 'sandbox';
                    setIsSandboxDb(sb);
                    setDbSelectMode('builder');
                    const built = buildFiscalDatabaseName({
                      companyCode,
                      fiscalYear: fiscalYearInput,
                      isSandbox: sb,
                    });
                    if (built.ok) setDatabase(built.databaseName);
                  }}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  <option value="co">اصلی (Co)</option>
                  <option value="sandbox">آزمایشی (Sandbox)</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-slate-700" htmlFor="adv-db-name">
                  نام نهایی دیتابیس
                </label>
                <input
                  id="adv-db-name"
                  type="text"
                  dir="ltr"
                  value={database}
                  onChange={(e) => {
                    setDatabase(e.target.value);
                    setDbSelectMode('list');
                  }}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg text-left"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-slate-700" htmlFor="adv-instance">
                  Instance (اختیاری)
                </label>
                <input
                  id="adv-instance"
                  type="text"
                  dir="ltr"
                  value={instanceName}
                  onChange={(e) => setInstanceName(e.target.value)}
                  placeholder="SQLEXPRESS"
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg text-left"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-slate-700" htmlFor="adv-port">
                  پورت TCP
                </label>
                <input
                  id="adv-port"
                  type="number"
                  dir="ltr"
                  min={1}
                  max={65535}
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg text-left tabular-nums"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-slate-700" htmlFor="adv-data-dir">
                مسیر ذخیره فایل‌های دیتابیس (الزاماً غیر از درایو C: — اولویت با درایو نرم‌افزار)
              </label>
              <input
                id="adv-data-dir"
                type="text"
                dir="ltr"
                value={dataDirectory}
                onChange={(e) => setDataDirectory(e.target.value)}
                placeholder="D:\MizanData"
                className={`w-full px-2.5 py-1.5 text-xs font-mono bg-white border rounded-lg text-left ${
                  /^[cC]:[\\/]/.test(dataDirectory.trim())
                    ? 'border-rose-400 bg-rose-50/40 text-rose-900'
                    : 'border-slate-300'
                }`}
              />
              {/^[cC]:[\\/]/.test(dataDirectory.trim()) ? (
                <p className="text-[11px] font-semibold text-rose-700">
                  ذخیره بانک اطلاعاتی در درایو ویندوز (C:) مجاز نیست. لطفاً درایو نصب نرم‌افزار یا درایو دیگری مانند D:\MizanData وارد کنید.
                </p>
              ) : (
                <p className="text-[11px] text-slate-500">
                  در صورت خالی بودن، برنامه به‌صورت خودکار درایو محل نصب نرم‌افزار (در صورت غیر از C: بودن) و در غیر این صورت اولین درایو غیر از C: با بیشترین فضای آزاد را انتخاب می‌کند.
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-700">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={encrypt}
                    onChange={(e) => setEncrypt(e.target.checked)}
                    className="rounded border-slate-300 text-teal-700"
                  />
                  <span>رمزنگاری TLS</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={trustServerCertificate}
                    onChange={(e) => setTrustServerCertificate(e.target.checked)}
                    className="rounded border-slate-300 text-teal-700"
                  />
                  <span>اعتماد به گواهی سرور</span>
                </label>
              </div>

              {hasSavedPassword && (
                <button
                  type="button"
                  onClick={() => void handleClearSavedPassword()}
                  disabled={busy === 'clear_pwd'}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-700 hover:text-rose-900 disabled:opacity-50"
                >
                  {busy === 'clear_pwd' ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Trash2 className="w-3 h-3" />
                  )}
                  <span>حذف رمز ذخیره‌شده</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </form>
  );
};
