import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Code2,
  Copy,
  Database,
  Download,
  Loader2,
  Play,
  RefreshCw,
  Server,
  ShieldCheck,
  Unplug,
  UploadCloud,
  XCircle,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import {
  SQL_COLLECTION_TABLES,
  SQL_ENGINE_DEFAULTS,
  type SqlBatchChange,
  type SqlConnectionStatus,
  type SqlDiagnosticError,
  type SqlEngine,
  type SqlProvisionResponse,
  type SqlProvisionStep,
  generateFullSqlScript,
} from '../../shared/sqlSchema';
import { formatJalaliDate, formatNumber, toPersianDigits } from '../utils/format';
import { emitSqlStatusChanged } from '../utils/sqlAutoSync';
import { UnifiedSqlConnectionForm } from './UnifiedSqlConnectionForm';

const PREFS_STORAGE_KEY = 'mizan_sql_prefs_v1';

interface SavedSqlPrefs {
  engine: SqlEngine;
  serverName: string;
  port: number;
  databaseName: string;
  username: string;
  encrypt: boolean;
  trustServerCertificate: boolean;
}

function loadSavedPrefs(): SavedSqlPrefs {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<SavedSqlPrefs>;
      const engine: SqlEngine =
        p.engine === 'postgresql' || p.engine === 'mysql' ? p.engine : 'mssql';
      const def = SQL_ENGINE_DEFAULTS[engine];
      return {
        engine,
        serverName: typeof p.serverName === 'string' ? p.serverName : '',
        port: Number.isInteger(p.port) ? Number(p.port) : def.defaultPort,
        databaseName: typeof p.databaseName === 'string' && p.databaseName ? p.databaseName : def.defaultDb,
        username: typeof p.username === 'string' && p.username ? p.username : def.defaultUser,
        encrypt: Boolean(p.encrypt),
        trustServerCertificate: p.trustServerCertificate !== false,
      };
    }
  } catch {
    // ignore corrupted prefs
  }
  const def = SQL_ENGINE_DEFAULTS.mssql;
  return {
    engine: 'mssql',
    serverName: '',
    port: def.defaultPort,
    databaseName: def.defaultDb,
    username: def.defaultUser,
    encrypt: false,
    trustServerCertificate: true,
  };
}

function saveNonSecretPrefs(prefs: SavedSqlPrefs): void {
  try {
    // Never persist password in browser storage
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore
  }
}

const STEP_LABELS: Record<SqlProvisionStep['id'], string> = {
  validate: 'اعتبارسنجی نام سرور',
  connect_server: 'اتصال به سرور SQL',
  create_database: 'ایجاد خودکار دیتابیس',
  create_tables: 'اجرای اسکریپت ساخت جداول',
  seed_data: 'انتقال اطلاعات',
  verify_schema: 'بررسی نهایی جداول',
};

function formatDateTimeFa(iso?: string): string {
  if (!iso) return 'ثبت نشده';
  try {
    const d = new Date(iso);
    const datePart = formatJalaliDate(iso.slice(0, 10));
    const timePart = d.toLocaleTimeString('fa-IR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    return `${datePart} — ${timePart}`;
  } catch {
    return iso;
  }
}

function buildSnapshotFromState(state: Record<string, unknown>): Partial<Record<string, unknown>> {
  const out: Partial<Record<string, unknown>> = {};
  for (const def of SQL_COLLECTION_TABLES) {
    out[def.collectionKey] = state[def.collectionKey];
  }
  return out;
}

interface SqlSetupPanelProps {
  mode?: 'default' | 'login';
  onConnectionChange?: (status: SqlConnectionStatus) => void;
}

export const SqlSetupPanel: React.FC<SqlSetupPanelProps> = ({
  mode = 'default',
  onConnectionChange,
}) => {
  const { state, importBackup, notify, sqlSync, pushAllToSqlNow, flushSqlOutboxNow } = useStore();
  const initialPrefs = useMemo(() => loadSavedPrefs(), []);
  const isLoginMode = mode === 'login';

  const [engine, setEngine] = useState<SqlEngine>(initialPrefs.engine);
  const [serverName, setServerName] = useState<string>(initialPrefs.serverName);
  const [port, setPort] = useState<number>(initialPrefs.port);
  const [databaseName, setDatabaseName] = useState<string>(initialPrefs.databaseName);
  const [username, setUsername] = useState<string>(initialPrefs.username);
  const [password, setPassword] = useState<string>('');
  const [encrypt, setEncrypt] = useState<boolean>(initialPrefs.encrypt);
  const [trustServerCertificate, setTrustServerCertificate] = useState<boolean>(
    initialPrefs.trustServerCertificate
  );
  const [seedCurrentData, setSeedCurrentData] = useState<boolean>(!isLoginMode);
  const [advancedOpen, setAdvancedOpen] = useState<boolean>(isLoginMode);
  const [scriptOpen, setScriptOpen] = useState<boolean>(false);
  const [scriptTab, setScriptTab] = useState<'standard' | 'custom'>('standard');
  const [customScript, setCustomScript] = useState<string>('');
  const [includeDataInScript, setIncludeDataInScript] = useState<boolean>(true);
  const [copiedScript, setCopiedScript] = useState<boolean>(false);
  const [showRawError, setShowRawError] = useState<boolean>(false);
  const [otherEnginesOpen, setOtherEnginesOpen] = useState<boolean>(false);

  const [status, setStatus] = useState<SqlConnectionStatus>({ connected: false });
  const [databaseExists, setDatabaseExists] = useState<boolean | null>(null);
  const [serverVersion, setServerVersion] = useState<string>('');
  const [loadingStatus, setLoadingStatus] = useState<boolean>(true);
  const [busy, setBusy] = useState<'connect' | 'provision' | 'execute_script' | 'push' | 'pull' | 'disconnect' | null>(null);
  const [steps, setSteps] = useState<SqlProvisionStep[]>([]);
  const [diagnosis, setDiagnosis] = useState<SqlDiagnosticError | null>(null);

  const applyStatus = useCallback(
    (next: SqlConnectionStatus, broadcast = true) => {
      setStatus(next);
      if (broadcast) emitSqlStatusChanged(next);
      onConnectionChange?.(next);
    },
    [onConnectionChange]
  );

  const refreshStatus = useCallback(async () => {
    try {
      const resp = await fetch('/api/sql/status', { credentials: 'include' });
      if (resp.ok) {
        const data = (await resp.json()) as SqlConnectionStatus;
        applyStatus(data, false);
      }
    } catch {
      // ignore offline status probe
    } finally {
      setLoadingStatus(false);
    }
  }, [applyStatus]);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  const handleEngineChange = (next: SqlEngine) => {
    const def = SQL_ENGINE_DEFAULTS[next];
    setEngine(next);
    setPort(def.defaultPort);
    setDatabaseName(def.defaultDb);
    setUsername(def.defaultUser);
    setDiagnosis(null);
  };

  const generatedScript = useMemo(() => {
    return generateFullSqlScript(engine, databaseName, {
      includeData: includeDataInScript,
      dataSnapshot: includeDataInScript
        ? buildSnapshotFromState(state as unknown as Record<string, unknown>)
        : undefined,
    });
  }, [engine, databaseName, includeDataInScript, state]);

  const handleCopyScript = async () => {
    try {
      await navigator.clipboard.writeText(generatedScript);
      setCopiedScript(true);
      notify('اسکریپت SQL در حافظه کپی شد.');
      setTimeout(() => setCopiedScript(false), 2000);
    } catch {
      notify('کپی اسکریپت انجام نشد؛ از دکمه دانلود فایل .sql استفاده کنید.', 'error');
    }
  };

  const handleDownloadScript = () => {
    const blob = new Blob(['\uFEFF' + generatedScript], { type: 'application/sql;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mizan-${engine}-${(databaseName || 'db').replace(/[^a-zA-Z0-9_]/g, '_')}${
      includeDataInScript ? '-full' : '-schema'
    }.sql`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    notify('فایل اسکریپت SQL با موفقیت دانلود شد.');
  };

  const buildConnectionPrefs = (): SavedSqlPrefs => ({
    engine,
    serverName: serverName.trim(),
    port,
    databaseName: databaseName.trim() || SQL_ENGINE_DEFAULTS[engine].defaultDb,
    username: username.trim() || SQL_ENGINE_DEFAULTS[engine].defaultUser,
    encrypt,
    trustServerCertificate,
  });

  const handleConnectOnly = async () => {
    setDiagnosis(null);
    setShowRawError(false);

    const prefs = buildConnectionPrefs();
    saveNonSecretPrefs(prefs);

    setSteps([
      { id: 'validate', title: 'اعتبارسنجی نام سرور و پارامترها', status: 'running' },
      { id: 'connect_server', title: 'آزمایش و برقراری اتصال به سرور SQL', status: 'pending' },
      { id: 'verify_schema', title: 'بررسی وجود دیتابیس و جداول فعلی', status: 'pending' },
    ]);

    setBusy('connect');
    try {
      const resp = await fetch('/api/sql/connect', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          connection: { ...prefs, password },
        }),
      });
      const data = (await resp.json()) as SqlProvisionResponse & {
        databaseExists?: boolean;
        serverVersion?: string;
      };
      if (Array.isArray(data.steps) && data.steps.length > 0) {
        setSteps(data.steps);
      }
      if (data.ok && data.status) {
        applyStatus(data.status);
        setDatabaseExists(typeof data.databaseExists === 'boolean' ? data.databaseExists : null);
        setServerVersion(data.serverVersion || '');
        setScriptOpen(true);
        const existingRows = Object.values(data.status.rowCounts ?? {}).reduce(
          (sum, n) => sum + (Number(n) || 0),
          0
        );
        if (data.databaseExists === true && existingRows === 0) {
          await pushAllToSqlNow();
          await refreshStatus();
          notify(
            `اتصال برقرار شد و تمام اطلاعات فعلی برنامه به‌صورت خودکار در دیتابیس «${data.status.databaseName}» ذخیره گردید.`
          );
        } else {
          notify(
            data.databaseExists
              ? `اتصال به سرور برقرار شد. از این پس تمام تغییرات به‌صورت خودکار در دیتابیس «${data.status.databaseName}» ذخیره می‌شوند.`
              : `اتصال برقرار شد. اکنون می‌توانید اسکریپت SQL را برای ساخت دیتابیس و جداول اجرا کنید.`
          );
        }
      } else if (data.diagnosis) {
        setDiagnosis(data.diagnosis);
        notify(data.diagnosis.title, 'error');
      } else {
        setDiagnosis({
          code: 'HTTP_' + resp.status,
          title: 'پاسخ نامعتبر از سرور برنامه',
          step: 'connect_server',
          cause: 'بررسی اتصال در سمت سرور تکمیل نشد.',
          solutions: [
            'اتصال شبکه را بررسی کنید و دوباره تلاش کنید.',
            'در صورت تکرار، نام سرور، پورت و مشخصات ورود SQL را کنترل نمایید.',
          ],
        });
      }
    } catch (err) {
      setSteps((prev) =>
        prev.map((s) =>
          s.status === 'running' ? { ...s, status: 'error', detail: 'قطع ارتباط با سرور برنامه' } : s
        )
      );
      setDiagnosis({
        code: 'NETWORK_ERROR',
        title: 'ارتباط با سرویس‌دهنده برنامه برقرار نشد',
        step: 'connect_server',
        cause: 'اینترنت قطع است یا سرور داخلی برنامه در حال پاسخ‌گویی نیست.',
        solutions: [
          'اتصال اینترنت یا شبکه محلی را بررسی کنید.',
          'صفحه را بازآوری کرده و دوباره تلاش نمایید.',
        ],
        rawMessage: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(null);
    }
  };

  const handleExecuteScript = async (execMode: 'schema' | 'custom') => {
    setDiagnosis(null);
    setShowRawError(false);

    if (execMode === 'schema') {
      setSteps([
        { id: 'validate', title: 'اعتبارسنجی نشست و آماده‌سازی اسکریپت', status: 'running' },
        { id: 'connect_server', title: 'اتصال به سرور SQL', status: 'pending' },
        { id: 'create_database', title: 'ایجاد خودکار دیتابیس (در صورت نبود)', status: 'pending' },
        { id: 'create_tables', title: 'اجرای اسکریپت ساخت جداول و ایندکس‌ها', status: 'pending' },
        { id: 'seed_data', title: 'انتقال و ثبت اطلاعات اولیه', status: 'pending' },
        { id: 'verify_schema', title: 'بررسی نهایی و تأیید سلامت جداول', status: 'pending' },
      ]);
    } else {
      setSteps([
        { id: 'validate', title: 'بررسی اسکریپت SQL', status: 'running' },
        { id: 'connect_server', title: 'اتصال به سرور SQL', status: 'pending' },
        { id: 'create_tables', title: 'اجرای دستورات اسکریپت روی سرور', status: 'pending' },
        { id: 'verify_schema', title: 'بررسی نهایی وضعیت جداول', status: 'pending' },
      ]);
    }

    setBusy('execute_script');
    try {
      const scriptToSend = execMode === 'custom' ? customScript || generatedScript : undefined;
      const resp = await fetch('/api/sql/execute-script', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: execMode,
          script: scriptToSend,
          snapshot:
            execMode === 'schema' && seedCurrentData
              ? buildSnapshotFromState(state as unknown as Record<string, unknown>)
              : undefined,
        }),
      });
      const data = (await resp.json()) as SqlProvisionResponse & { executedBatches?: number };
      if (Array.isArray(data.steps) && data.steps.length > 0) {
        setSteps(data.steps);
      }
      if (data.ok && data.status) {
        applyStatus(data.status);
        setDatabaseExists(true);
        if (execMode === 'schema') {
          await pushAllToSqlNow();
          await refreshStatus();
        }
        notify(
          execMode === 'schema'
            ? `اسکریپت ساخت دیتابیس «${data.status.databaseName}» و جداول اجرا شد و تمام اطلاعات در دیتابیس ذخیره گردید.`
            : `${toPersianDigits(data.executedBatches ?? 1)} بخش از اسکریپت SQL با موفقیت اجرا شد.`
        );
      } else if (data.diagnosis) {
        setDiagnosis(data.diagnosis);
        notify(data.diagnosis.title, 'error');
      } else {
        setDiagnosis({
          code: 'HTTP_' + resp.status,
          title: 'خطا در اجرای اسکریپت SQL',
          step: 'create_tables',
          cause: 'سرور پاسخ معتبری برای اجرای اسکریپت برنگرداند.',
          solutions: [
            'ابتدا دکمه «اتصال به سرور SQL» را دوباره بزنید.',
            'می‌توانید فایل .sql را دانلود کرده و مستقیم روی سرور اجرا کنید.',
          ],
        });
      }
    } catch (err) {
      setSteps((prev) =>
        prev.map((s) =>
          s.status === 'running' ? { ...s, status: 'error', detail: 'قطع ارتباط حین اجرا' } : s
        )
      );
      setDiagnosis({
        code: 'NETWORK_ERROR',
        title: 'ارتباط با سرور برنامه هنگام اجرای اسکریپت قطع شد',
        step: 'create_tables',
        cause: 'ممکن است شبکه دچار قطعی لحظه‌ای شده یا زمان اجرای اسکریپت طولانی شده باشد.',
        solutions: [
          'وضعیت اتصال اینترنت/شبکه را بررسی کرده و دوباره تلاش کنید.',
          'در صورت داشتن داده حجیم، تیک «انتقال خودکار داده‌های فعلی» را بردارید تا جداول سریع‌تر ساخته شوند.',
        ],
        rawMessage: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(null);
    }
  };

  const handleProvision = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setDiagnosis(null);
    setShowRawError(false);

    const prefs = buildConnectionPrefs();
    saveNonSecretPrefs(prefs);

    setSteps([
      { id: 'validate', title: 'اعتبارسنجی نام سرور و پارامترها', status: 'running' },
      { id: 'connect_server', title: 'اتصال به سرور SQL', status: 'pending' },
      { id: 'create_database', title: 'ایجاد خودکار دیتابیس (در صورت نبود)', status: 'pending' },
      { id: 'create_tables', title: 'اجرای اسکریپت ساخت جداول و ایندکس‌ها', status: 'pending' },
      { id: 'seed_data', title: 'انتقال و ثبت اطلاعات اولیه', status: 'pending' },
      { id: 'verify_schema', title: 'بررسی نهایی و تأیید سلامت جداول', status: 'pending' },
    ]);

    setBusy('provision');
    try {
      const resp = await fetch('/api/sql/provision', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          connection: {
            ...prefs,
            password,
          },
          snapshot: seedCurrentData
            ? buildSnapshotFromState(state as unknown as Record<string, unknown>)
            : undefined,
        }),
      });
      const data = (await resp.json()) as SqlProvisionResponse;
      if (Array.isArray(data.steps) && data.steps.length > 0) {
        setSteps(data.steps);
      }
      if (data.ok && data.status) {
        applyStatus(data.status);
        setDatabaseExists(true);
        await pushAllToSqlNow();
        await refreshStatus();
        notify(
          `دیتابیس «${data.status.databaseName}» و ${toPersianDigits(
            data.status.tableCount ?? SQL_COLLECTION_TABLES.length + 1
          )} جدول آماده شدند و تمام اطلاعات برنامه به‌صورت خودکار در SQL ذخیره گردید.`
        );
      } else if (data.diagnosis) {
        setDiagnosis(data.diagnosis);
        notify(data.diagnosis.title, 'error');
      } else {
        setDiagnosis({
          code: 'HTTP_' + resp.status,
          title: 'پاسخ نامعتبر از سرور برنامه',
          step: 'connect_server',
          cause: 'اجرای اسکریپت SQL در سمت سرور تکمیل نشد.',
          solutions: [
            'اتصال شبکه را بررسی کنید و دوباره تلاش کنید.',
            'در صورت تکرار، فایل اسکریپت .sql را دانلود کرده و مستقیم روی سرور اجرا نمایید.',
          ],
        });
      }
    } catch (err) {
      setSteps((prev) =>
        prev.map((s) =>
          s.status === 'running' ? { ...s, status: 'error', detail: 'قطع ارتباط با سرور برنامه' } : s
        )
      );
      setDiagnosis({
        code: 'NETWORK_ERROR',
        title: 'ارتباط با سرویس‌دهنده برنامه برقرار نشد',
        step: 'connect_server',
        cause: 'اینترنت قطع است یا سرور داخلی برنامه در حال پاسخ‌گویی نیست.',
        solutions: [
          'اتصال اینترنت یا شبکه محلی را بررسی کنید.',
          'صفحه را بازآوری کرده و دوباره تلاش نمایید.',
        ],
        rawMessage: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(null);
    }
  };

  const handlePushAll = async () => {
    setDiagnosis(null);
    setBusy('push');
    try {
      const changes: SqlBatchChange[] = [];
      const rawState = state as unknown as Record<string, unknown>;
      for (const def of SQL_COLLECTION_TABLES) {
        const val = rawState[def.collectionKey];
        if (def.collectionKey === 'settings' && val && typeof val === 'object' && !Array.isArray(val)) {
          changes.push({
            collectionKey: def.collectionKey,
            recordId: 'main',
            op: 'upsert',
            payload: val as Record<string, unknown>,
            updatedBy: 'manual_sync',
          });
        } else if (Array.isArray(val)) {
          for (const row of val) {
            if (row && typeof row === 'object' && 'id' in row && typeof row.id === 'string') {
              changes.push({
                collectionKey: def.collectionKey,
                recordId: row.id,
                op: 'upsert',
                payload: row as Record<string, unknown>,
                updatedBy: 'manual_sync',
              });
            }
          }
        }
      }

      const chunkSize = 250;
      let totalApplied = 0;
      for (let i = 0; i < changes.length; i += chunkSize) {
        const chunk = changes.slice(i, i + chunkSize);
        const resp = await fetch('/api/sql/sync', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ changes: chunk }),
        });
        const data = (await resp.json()) as {
          ok: boolean;
          applied: number;
          diagnosis?: SqlDiagnosticError;
        };
        if (!data.ok) {
          if (data.diagnosis) {
            setDiagnosis(data.diagnosis);
            notify(data.diagnosis.title, 'error');
          }
          return;
        }
        totalApplied += data.applied;
      }
      await refreshStatus();
      notify(`${toPersianDigits(totalApplied)} رکورد به سرور SQL ارسال و به‌روزرسانی شد.`);
    } catch {
      notify('خطا در ارسال اطلاعات به سرور SQL.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const handlePullAll = async () => {
    setDiagnosis(null);
    setBusy('pull');
    try {
      const resp = await fetch('/api/sql/pull', {
        method: 'POST',
        credentials: 'include',
      });
      const data = (await resp.json()) as {
        ok: boolean;
        data?: Record<string, unknown>;
        rowCounts?: Record<string, number>;
        diagnosis?: SqlDiagnosticError;
      };
      if (!data.ok || !data.data) {
        if (data.diagnosis) {
          setDiagnosis(data.diagnosis);
          notify(data.diagnosis.title, 'error');
        }
        return;
      }
      const merged = { ...state, ...data.data };
      const ok = importBackup(JSON.stringify(merged));
      if (ok) {
        await refreshStatus();
        notify('آخرین اطلاعات از دیتابیس SQL دریافت و اعمال شد.');
      }
    } catch {
      notify('خطا در دریافت اطلاعات از سرور SQL.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const handleDisconnect = async () => {
    setBusy('disconnect');
    try {
      await fetch('/api/sql/disconnect', { method: 'POST', credentials: 'include' });
      applyStatus({ connected: false });
      setDatabaseExists(null);
      setServerVersion('');
      setSteps([]);
      setDiagnosis(null);
      notify('اتصال فعال به سرور SQL قطع شد.', 'info');
    } finally {
      setBusy(null);
    }
  };

  const totalSqlRows = useMemo(() => {
    if (!status.rowCounts) return 0;
    return Object.values(status.rowCounts).reduce((sum, n) => sum + (Number(n) || 0), 0);
  }, [status.rowCounts]);

  const engineDefaults = SQL_ENGINE_DEFAULTS[engine];

  return (
    <div className="space-y-5 text-xs">
      {/* Active Connection Summary */}
      {!loadingStatus && status.connected && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
              <div className="space-y-0.5 min-w-0">
                <div className="text-sm font-bold text-emerald-900">
                  متصل به دیتابیس SQL ({SQL_ENGINE_DEFAULTS[status.engine || 'mssql'].shortLabel})
                </div>
                <div className="text-emerald-800 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span>
                    سرور:{' '}
                    <strong dir="ltr" className="font-mono">
                      {status.serverName}
                    </strong>
                  </span>
                  <span>
                    دیتابیس:{' '}
                    <strong dir="ltr" className="font-mono">
                      {status.databaseName}
                    </strong>
                  </span>
                  <span className="tabular-nums">
                    {formatNumber(status.tableCount ?? SQL_COLLECTION_TABLES.length + 1)} جدول
                  </span>
                  <span className="tabular-nums">{formatNumber(totalSqlRows)} رکورد</span>
                </div>
                <div className="text-[11px] text-emerald-700 tabular-nums">
                  {serverVersion ? `${serverVersion} · ` : ''}
                  آخرین همگام‌سازی: {formatDateTimeFa(sqlSync.lastSyncAt || status.lastSyncAt)}
                </div>
                <div className="text-[11px] text-emerald-800 flex flex-wrap items-center gap-x-2 gap-y-1 pt-0.5 tabular-nums">
                  <span className="font-semibold">
                    {sqlSync.isSyncing
                      ? 'در حال ذخیره خودکار تغییرات در SQL...'
                      : sqlSync.lastError
                        ? `هشدار ذخیره خودکار: ${sqlSync.lastError}`
                        : 'ذخیره خودکار همه تغییرات در SQL فعال است'}
                  </span>
                  <span className="text-emerald-600">·</span>
                  <span>{formatNumber(sqlSync.pendingCount)} در صف</span>
                  <span className="text-emerald-600">·</span>
                  <span>جمع ارسال‌شده: {formatNumber(sqlSync.recordsSyncedTotal)}</span>
                  {sqlSync.pendingCount > 0 && (
                    <button
                      type="button"
                      onClick={() => void flushSqlOutboxNow()}
                      disabled={sqlSync.isSyncing}
                      className="text-teal-800 font-bold underline hover:text-teal-950 mr-1"
                    >
                      ارسال فوری صف
                    </button>
                  )}
                </div>
                {databaseExists === true && totalSqlRows > 0 && (
                  <div className="text-[11px] text-slate-600 pt-0.5">
                    تغییرات جدید به‌صورت خودکار در SQL ذخیره می‌شوند؛ برای هم‌راستاسازی داده‌های قبلی از «ارسال همه به SQL» یا «دریافت از SQL» استفاده کنید.
                  </div>
                )}
                {databaseExists === false && (
                  <div className="text-[11px] font-semibold text-amber-800 pt-1">
                    دیتابیس «{status.databaseName}» هنوز روی این سرور ساخته نشده است — روی «اجرای اسکریپت SQL» بزنید.
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleExecuteScript('schema')}
                disabled={busy !== null}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 font-bold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg"
              >
                {busy === 'execute_script' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3.5 h-3.5" />
                )}
                <span>اجرای اسکریپت SQL</span>
              </button>
              <button
                type="button"
                onClick={handlePushAll}
                disabled={busy !== null || databaseExists === false}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg"
              >
                {busy === 'push' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <UploadCloud className="w-3.5 h-3.5" />
                )}
                <span>ارسال همه به SQL</span>
              </button>
              <button
                type="button"
                onClick={handlePullAll}
                disabled={busy !== null || databaseExists === false}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 disabled:opacity-60 rounded-lg"
              >
                {busy === 'pull' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>دریافت از SQL</span>
              </button>
              <button
                type="button"
                onClick={handleDisconnect}
                disabled={busy !== null}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-rose-700 bg-white hover:bg-rose-50 border border-rose-200 disabled:opacity-60 rounded-lg"
              >
                <Unplug className="w-3.5 h-3.5" />
                <span>قطع اتصال</span>
              </button>
            </div>
          </div>

          {status.rowCounts && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-emerald-200/70">
              {SQL_COLLECTION_TABLES.slice(0, 8).map((t) => (
                <div
                  key={t.collectionKey}
                  className="bg-white/80 border border-emerald-200/60 rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2"
                >
                  <span className="text-[11px] text-slate-600 truncate">{t.labelFa}</span>
                  <span className="font-bold text-slate-900 tabular-nums">
                    {formatNumber(status.rowCounts?.[t.collectionKey] ?? 0)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Unified SQL Server Connection Form (identical to Login page) */}
      <UnifiedSqlConnectionForm
        heading="مشخصات اتصال به SQL Server و شناسایی دیتابیس"
        onInitialized={({ status: nextStatus, createdDatabase }) => {
          notify(
            createdDatabase
              ? `دیتابیس «${nextStatus.config?.database || 'MizanDB'}» ایجاد و تنظیمات اتصال روی سرور ذخیره شد.`
              : `دیتابیس «${nextStatus.config?.database || 'MizanDB'}» شناسایی و تنظیمات اتصال روی سرور ذخیره شد.`
          );
          void refreshStatus();
        }}
      />

      {/* Collapsible Legacy / Alternative Engine & Sync Panel */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <button
          type="button"
          onClick={() => setOtherEnginesOpen((v) => !v)}
          className="w-full px-4 py-3 bg-slate-50 hover:bg-slate-100 flex items-center justify-between gap-2 text-xs font-bold text-slate-800"
        >
          <span className="inline-flex items-center gap-2">
            <Database className="w-4 h-4 text-teal-700" />
            <span>سایر موتورهای دیتابیس (PostgreSQL / MySQL) و همگام‌سازی مستقیم نشست</span>
          </span>
          <ChevronDown
            className={`w-4 h-4 text-slate-400 transition-transform ${
              otherEnginesOpen ? 'rotate-180' : ''
            }`}
          />
        </button>

        {otherEnginesOpen && (
          <div className="p-4 sm:p-5 space-y-4 border-t border-slate-200">
            <div className="space-y-0.5">
              <p className="text-slate-500 leading-relaxed">
                در صورت استفاده از PostgreSQL یا MySQL یا نیاز به اجرای دستی اسکریپت کامل {toPersianDigits(SQL_COLLECTION_TABLES.length + 1)} جدول از اینجا اقدام کنید.
              </p>
            </div>

        {/* Engine Switcher */}
        <div className="grid grid-cols-3 gap-2">
          {(['mssql', 'postgresql', 'mysql'] as SqlEngine[]).map((eng) => {
            const active = engine === eng;
            return (
              <button
                key={eng}
                type="button"
                onClick={() => handleEngineChange(eng)}
                className={`px-3 py-2.5 rounded-lg border text-xs font-bold transition-colors text-center ${
                  active
                    ? 'bg-teal-50 border-teal-600 text-teal-900'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                {SQL_ENGINE_DEFAULTS[eng].shortLabel}
              </button>
            );
          })}
        </div>

        {/* Primary Input: ONLY Server Name */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5 sm:col-span-2">
            <label className="block font-bold text-slate-800" htmlFor="sql-server-name">
              نام سرور یا آدرس IP سرور SQL <span className="text-rose-600">*</span>
            </label>
            <div className="relative">
              <Server className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="sql-server-name"
                type="text"
                value={serverName}
                onChange={(e) => setServerName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    if (busy === null && serverName.trim()) {
                      void handleProvision();
                    }
                  }
                }}
                placeholder={engineDefaults.hostPlaceholder}
                dir="ltr"
                required
                className="w-full pr-9 pl-3 py-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700 text-left"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="block font-semibold text-slate-700" htmlFor="sql-username">
              نام کاربری SQL
            </label>
            <input
              id="sql-username"
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder={engineDefaults.defaultUser}
              dir="ltr"
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700 text-left"
            />
          </div>

          <div className="space-y-1">
            <label className="block font-semibold text-slate-700" htmlFor="sql-password">
              رمز عبور SQL
            </label>
            <input
              id="sql-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="در حافظه مرورگر ذخیره نمی‌شود"
              dir="ltr"
              autoComplete="new-password"
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700 text-left"
            />
          </div>
        </div>

        {/* Collapsible Advanced Settings */}
        <div className="border border-slate-200 rounded-lg overflow-hidden">
          <button
            type="button"
            onClick={() => setAdvancedOpen((v) => !v)}
            className="w-full px-3.5 py-2.5 bg-slate-50 hover:bg-slate-100 flex items-center justify-between text-xs font-semibold text-slate-700"
          >
            <span>تنظیمات پیشرفته (نام دیتابیس، پورت و امنیت SSL)</span>
            <ChevronDown
              className={`w-4 h-4 text-slate-400 transition-transform ${
                advancedOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {advancedOpen && (
            <div className="p-3.5 bg-white space-y-3 border-t border-slate-200">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block font-semibold text-slate-700" htmlFor="sql-db-name">
                    نام دیتابیس (ساخت خودکار)
                  </label>
                  <input
                    id="sql-db-name"
                    type="text"
                    value={databaseName}
                    onChange={(e) => setDatabaseName(e.target.value)}
                    dir="ltr"
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg text-left"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block font-semibold text-slate-700" htmlFor="sql-port">
                    پورت TCP
                  </label>
                  <input
                    id="sql-port"
                    type="number"
                    min={1}
                    max={65535}
                    value={port}
                    onChange={(e) => setPort(Number(e.target.value) || engineDefaults.defaultPort)}
                    dir="ltr"
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg text-left tabular-nums"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 text-slate-700">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={encrypt}
                    onChange={(e) => setEncrypt(e.target.checked)}
                    className="rounded border-slate-300 text-teal-700"
                  />
                  <span>اتصال رمزنگاری‌شده (SSL/TLS)</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={trustServerCertificate}
                    onChange={(e) => setTrustServerCertificate(e.target.checked)}
                    className="rounded border-slate-300 text-teal-700"
                  />
                  <span>اعتماد به گواهی داخلی سرور</span>
                </label>
              </div>
            </div>
          )}
        </div>

        <div className="space-y-3 pt-1">
          <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={seedCurrentData}
              onChange={(e) => setSeedCurrentData(e.target.checked)}
              className="rounded border-slate-300 text-teal-700"
            />
            <span>
              انتقال خودکار داده‌های فعلی برنامه پس از اجرای اسکریپت ساخت جداول
            </span>
          </label>

          {isLoginMode && (
            <p className="text-[11px] text-slate-500 leading-relaxed">
              پیشنهاد: ابتدا «اتصال به سرور SQL» را بزنید تا اتصال و وضعیت دیتابیس بررسی شود؛ سپس در صورت نیاز اسکریپت ساخت جداول را اجرا کنید یا با «دریافت از SQL» کاربران و اطلاعات را بارگذاری نمایید.
            </p>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => void handleConnectOnly()}
              disabled={busy !== null || !serverName.trim()}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-bold text-slate-900 bg-slate-100 hover:bg-slate-200 border border-slate-300 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
            >
              {busy === 'connect' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Server className="w-4 h-4" />
              )}
              <span>۱. اتصال به سرور SQL</span>
            </button>

            <button
              type="button"
              onClick={() => void handleProvision()}
              disabled={busy !== null || !serverName.trim()}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-bold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
            >
              {busy === 'provision' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Play className="w-4 h-4" />
              )}
              <span>اتصال و نصب خودکار دیتابیس و جداول</span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
          <ShieldCheck className="w-3.5 h-3.5 text-teal-700 shrink-0" />
          <span>
            رمز عبور در حافظه مرورگر ذخیره نمی‌شود و تمام دستورات با کوئری‌های پارامتری امن اجرا می‌شوند.
          </span>
        </div>
          </div>
        )}
      </div>

      {/* Live 6-Step Execution Timeline */}
      {steps.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
          <div className="font-bold text-slate-900">گزارش مراحل اجرای خودکار اسکریپت SQL</div>
          <div className="divide-y divide-slate-100">
            {steps.map((s, idx) => (
              <div key={s.id} className="py-2 flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  {s.status === 'done' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : s.status === 'error' ? (
                    <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  ) : s.status === 'running' ? (
                    <Loader2 className="w-4 h-4 text-teal-700 shrink-0 mt-0.5 animate-spin" />
                  ) : (
                    <span className="w-4 h-4 rounded-full border border-slate-300 text-[10px] flex items-center justify-center text-slate-400 shrink-0 mt-0.5 tabular-nums">
                      {toPersianDigits(idx + 1)}
                    </span>
                  )}
                  <div className="min-w-0">
                    <div
                      className={`font-semibold ${
                        s.status === 'error'
                          ? 'text-rose-800'
                          : s.status === 'done'
                            ? 'text-slate-900'
                            : 'text-slate-500'
                      }`}
                    >
                      {s.title}
                    </div>
                    {s.detail && (
                      <div
                        className={`text-[11px] mt-0.5 ${
                          s.status === 'error' ? 'text-rose-700' : 'text-slate-500'
                        }`}
                      >
                        {s.detail}
                      </div>
                    )}
                  </div>
                </div>
                {typeof s.durationMs === 'number' && (
                  <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                    {toPersianDigits(s.durationMs)} ms
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Rich Root-Cause Error Diagnostics Box */}
      {diagnosis && (
        <div className="rounded-xl border border-rose-200 bg-rose-50/90 p-4 space-y-3 text-rose-950">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 text-rose-700 shrink-0 mt-0.5" />
            <div className="space-y-1 min-w-0 flex-1">
              <div className="text-sm font-bold text-rose-900">{diagnosis.title}</div>
              <div className="text-[11px] text-rose-700 flex flex-wrap gap-x-3 gap-y-0.5">
                <span>مرحله: {STEP_LABELS[diagnosis.step]}</span>
                <span dir="ltr" className="font-mono">
                  کد: {diagnosis.code}
                </span>
              </div>
            </div>
          </div>

          <div className="bg-white/80 border border-rose-200/80 rounded-lg p-3 space-y-2 leading-relaxed">
            <div>
              <strong className="text-rose-900">علت خطا: </strong>
              <span className="text-slate-800">{diagnosis.cause}</span>
            </div>
            <div className="space-y-1">
              <strong className="text-emerald-900">راه‌حل‌های پیشنهادی:</strong>
              <ol className="list-decimal pr-5 space-y-1 text-slate-800">
                {diagnosis.solutions.map((sol, i) => (
                  <li key={i}>{sol}</li>
                ))}
              </ol>
            </div>
          </div>

          {diagnosis.rawMessage && (
            <div>
              <button
                type="button"
                onClick={() => setShowRawError((v) => !v)}
                className="text-[11px] font-semibold text-rose-800 underline"
              >
                {showRawError ? 'مخفی کردن جزئیات فنی خطا' : 'نمایش جزئیات فنی خطا'}
              </button>
              {showRawError && (
                <pre
                  dir="ltr"
                  className="mt-1.5 p-2.5 bg-slate-900 text-slate-100 rounded-lg text-[11px] font-mono overflow-x-auto whitespace-pre-wrap break-all"
                >
                  {diagnosis.rawMessage}
                </pre>
              )}
            </div>
          )}
        </div>
      )}

      {/* Viewable & Downloadable Complete Auto-Install SQL Script */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setScriptOpen((v) => !v)}
            className="inline-flex items-center gap-2 font-bold text-slate-900"
          >
            <Code2 className="w-4 h-4 text-teal-700" />
            <span>اسکریپت کامل SQL (ایجاد دیتابیس، جداول و ایندکس‌ها)</span>
            <ChevronDown
              className={`w-4 h-4 text-slate-400 transition-transform ${
                scriptOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer ml-1">
              <input
                type="checkbox"
                checked={includeDataInScript}
                onChange={(e) => setIncludeDataInScript(e.target.checked)}
                className="rounded border-slate-300 text-teal-700"
              />
              <span>شامل داده‌های فعلی</span>
            </label>
            <button
              type="button"
              onClick={handleCopyScript}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg"
            >
              {copiedScript ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedScript ? 'کپی شد' : 'کپی'}</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadScript}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg"
            >
              <Download className="w-3.5 h-3.5" />
              <span>دانلود فایل .sql</span>
            </button>
          </div>
        </div>

        {scriptOpen && (
          <div className="p-4 space-y-3 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setScriptTab('standard')}
                  className={`px-3 py-1.5 text-[11px] font-semibold rounded-md transition-colors ${
                    scriptTab === 'standard'
                      ? 'bg-white text-teal-800 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  اسکریپت استاندارد برنامه
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!customScript.trim()) setCustomScript(generatedScript);
                    setScriptTab('custom');
                  }}
                  className={`px-3 py-1.5 text-[11px] font-semibold rounded-md transition-colors ${
                    scriptTab === 'custom'
                      ? 'bg-white text-teal-800 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  ویرایش / اسکریپت دلخواه SQL
                </button>
              </div>

              {status.connected ? (
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() =>
                    void handleExecuteScript(scriptTab === 'custom' ? 'custom' : 'schema')
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg"
                >
                  {busy === 'execute_script' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {scriptTab === 'custom'
                      ? '۲. اجرای اسکریپت ویرایش‌شده روی سرور'
                      : '۲. اجرای اسکریپت ساخت دیتابیس و جداول'}
                  </span>
                </button>
              ) : (
                <span className="text-[11px] text-amber-800 font-medium">
                  برای اجرای مستقیم اسکریپت، ابتدا روی «۱. اتصال به سرور SQL» کلیک کنید.
                </span>
              )}
            </div>

            {scriptTab === 'standard' ? (
              <pre
                dir="ltr"
                className="p-4 bg-slate-900 text-emerald-100 text-[11px] font-mono leading-relaxed overflow-x-auto max-h-80 rounded-lg"
              >
                {generatedScript}
              </pre>
            ) : (
              <div className="space-y-2">
                <textarea
                  dir="ltr"
                  rows={10}
                  value={customScript}
                  onChange={(e) => setCustomScript(e.target.value)}
                  placeholder={
                    engine === 'mssql'
                      ? '-- دستورات T-SQL را وارد کرده و با GO جدا کنید'
                      : '-- دستورات SQL را وارد کرده و با ; جدا کنید'
                  }
                  className="w-full p-3 bg-slate-900 text-emerald-100 text-[11px] font-mono leading-relaxed rounded-lg border border-slate-700 focus:outline-none focus:ring-2 focus:ring-teal-500/40"
                />
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                  <span>
                    {engine === 'mssql'
                      ? 'جداکننده بخش‌ها در SQL Server: کلمه GO در خط مجزا'
                      : 'جداکننده دستورات: نقطه‌ویرگول (;)'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setCustomScript(generatedScript)}
                    className="font-semibold text-teal-800 hover:underline"
                  >
                    بازنشانی به اسکریپت استاندارد
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
