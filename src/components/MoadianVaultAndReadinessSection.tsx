import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  RefreshCw,
} from 'lucide-react';
import { getAuthHeaders } from '../utils/sqlApiClient';

interface MoadianPublicConfig {
  configured: boolean;
  environment: 'sandbox' | 'production';
  memoryId: string;
  economicCode: string;
  baseUrl: string;
  hasPrivateKey: boolean;
  keyAlgorithm: string | null;
  keyFingerprintSha256: string | null;
  updatedAt: string | null;
}

interface ReadinessCheckItem {
  id: string;
  title: string;
  status: 'pass' | 'warn' | 'fail' | 'skipped_offline';
  detail: string;
  remediation?: string;
}

interface SqlReadinessReport {
  ok: boolean;
  overallStatus: 'pass' | 'warn' | 'fail' | 'skipped_offline';
  checkedAt: string;
  checks: ReadinessCheckItem[];
}

export interface MoadianVaultAndReadinessSectionProps {
  isAdmin?: boolean;
}

const READINESS_META = {
  pass: { label: 'سالم', className: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  warn: { label: 'هشدار', className: 'bg-amber-50 text-amber-900 border-amber-200' },
  fail: { label: 'نیازمند اصلاح', className: 'bg-rose-50 text-rose-800 border-rose-200' },
  skipped_offline: { label: 'آفلاین', className: 'bg-slate-100 text-slate-700 border-slate-300' },
} as const;

export const MoadianVaultAndReadinessSection: React.FC<MoadianVaultAndReadinessSectionProps> = ({
  isAdmin = false,
}) => {
  const [vaultConfig, setVaultConfig] = useState<MoadianPublicConfig | null>(null);
  const [env, setEnv] = useState<'sandbox' | 'production'>('sandbox');
  const [memoryId, setMemoryId] = useState('');
  const [economicCode, setEconomicCode] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [privateKeyPem, setPrivateKeyPem] = useState('');
  const [savingVault, setSavingVault] = useState(false);
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [vaultSuccess, setVaultSuccess] = useState<string | null>(null);

  const [readinessLoading, setReadinessLoading] = useState(false);
  const [readiness, setReadiness] = useState<SqlReadinessReport | null>(null);

  const loadConfig = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const res = await fetch('/api/moadian/config', {
        headers: getAuthHeaders(),
        credentials: 'include',
      });
      if (!res.ok) return;
      const data = await res.json().catch(() => ({}));
      if (data.ok && data.config) {
        const cfg = data.config as MoadianPublicConfig;
        setVaultConfig(cfg);
        setEnv(cfg.environment);
        setMemoryId(cfg.memoryId || '');
        setEconomicCode(cfg.economicCode || '');
        setBaseUrl(cfg.baseUrl || '');
      }
    } catch {
      // ignore
    }
  }, [isAdmin]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const handleSaveVault = async (e: React.FormEvent) => {
    e.preventDefault();
    setVaultError(null);
    setVaultSuccess(null);
    setSavingVault(true);
    try {
      const res = await fetch('/api/moadian/config', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'include',
        body: JSON.stringify({
          environment: env,
          memoryId,
          economicCode,
          baseUrl,
          privateKeyPem: privateKeyPem.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setVaultError(data.error || 'ذخیره کلید خصوصی سامانه مؤدیان ناموفق بود.');
        return;
      }
      setVaultConfig(data.config as MoadianPublicConfig);
      setPrivateKeyPem('');
      setVaultSuccess('پیکربندی و کلید خصوصی با رمزنگاری AES-256-GCM در سرور ذخیره شد.');
    } catch {
      setVaultError('امکان ارتباط با سرور وجود ندارد.');
    } finally {
      setSavingVault(false);
    }
  };

  const handleRunReadiness = async () => {
    setReadinessLoading(true);
    try {
      const res = await fetch('/api/governance/sql-readiness', {
        headers: getAuthHeaders(),
        credentials: 'include',
      });
      const data = await res.json().catch(() => ({}));
      if (data && Array.isArray(data.checks)) {
        setReadiness(data as SqlReadinessReport);
      }
    } finally {
      setReadinessLoading(false);
    }
  };

  if (!isAdmin) return null;

  return (
    <div className="space-y-4">
      {/* Taxpayer Key Vault */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-teal-700 shrink-0" />
              <h2 className="text-sm font-bold text-slate-900">گاوصندوق کلید خصوصی سامانه مؤدیان</h2>
            </div>
            <p className="text-xs text-slate-500">
              کلید خصوصی RSA/EC پس از اعتبارسنجی رمزنگاری‌شده در سرور نگهداری می‌شود و هرگز به مرورگر برگردانده نمی‌شود.
            </p>
          </div>
          {vaultConfig?.hasPrivateKey && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-emerald-200 bg-emerald-50 text-emerald-800 text-[11px] font-bold">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>کلید فعال ({vaultConfig.keyAlgorithm})</span>
            </span>
          )}
        </div>

        <form onSubmit={handleSaveVault} className="p-4 space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <label className="space-y-1 block">
              <span className="font-bold text-slate-700">محیط</span>
              <select
                value={env}
                onChange={(e) => setEnv(e.target.value === 'production' ? 'production' : 'sandbox')}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-900"
              >
                <option value="sandbox">آزمایشی (Sandbox)</option>
                <option value="production">عملیاتی (Production)</option>
              </select>
            </label>
            <label className="space-y-1 block">
              <span className="font-bold text-slate-700">شناسه یکتای حافظه مالیاتی (۶ کاراکتر)</span>
              <input
                type="text"
                required
                maxLength={6}
                dir="ltr"
                value={memoryId}
                onChange={(e) => setMemoryId(e.target.value.toUpperCase())}
                placeholder="A12B34"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-mono text-slate-900"
              />
            </label>
            <label className="space-y-1 block">
              <span className="font-bold text-slate-700">کد اقتصادی فروشنده</span>
              <input
                type="text"
                dir="ltr"
                value={economicCode}
                onChange={(e) => setEconomicCode(e.target.value)}
                placeholder="14001234567"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs tabular-nums text-slate-900"
              />
            </label>
            <label className="space-y-1 block">
              <span className="font-bold text-slate-700">نشانی HTTPS سرور</span>
              <input
                type="text"
                dir="ltr"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://sandboxrc.tax.gov.ir/req/api/self-tsp"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-900"
              />
            </label>
          </div>

          <label className="space-y-1 block">
            <span className="font-bold text-slate-700">
              کلید خصوصی PEM {vaultConfig?.hasPrivateKey ? '(برای حفظ کلید قبلی خالی بگذارید)' : '(الزامی)'}
            </span>
            <textarea
              dir="ltr"
              rows={3}
              value={privateKeyPem}
              onChange={(e) => setPrivateKeyPem(e.target.value)}
              placeholder="-----BEGIN PRIVATE KEY-----"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono text-[11px] text-slate-900"
            />
          </label>

          {vaultConfig?.keyFingerprintSha256 && (
            <div className="text-[11px] text-slate-500 font-mono break-all" dir="ltr">
              SHA-256 Fingerprint: {vaultConfig.keyFingerprintSha256}
            </div>
          )}

          {vaultError && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-900">{vaultError}</div>
          )}
          {vaultSuccess && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-900">{vaultSuccess}</div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingVault}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-800 hover:bg-teal-900 text-white text-xs font-bold disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>{savingVault ? 'در حال ذخیره...' : 'اعتبارسنجی و ذخیره امن'}</span>
            </button>
          </div>
        </form>
      </div>

      {/* Live SQL Server Readiness Diagnostic */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-teal-700 shrink-0" />
              <h2 className="text-sm font-bold text-slate-900">آزمون زنده آمادگی عملیاتی SQL Server</h2>
            </div>
            <p className="text-xs text-slate-500">
              نسخه اسکیما، عدم استفاده از sa، فعال‌بودن تریگرهای محافظ اسناد، جداول رجیستری مرکزی و زنجیره ممیزی را به‌صورت غیرمخرب بررسی می‌کند.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleRunReadiness()}
            disabled={readinessLoading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-teal-800 hover:bg-teal-900 text-white text-xs font-bold disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${readinessLoading ? 'animate-spin' : ''}`} />
            <span>{readinessLoading ? 'در حال بررسی...' : 'اجرای آزمون آمادگی'}</span>
          </button>
        </div>

        {!readiness ? (
          <div className="p-6 text-center text-xs text-slate-500">
            برای دریافت گزارش سلامت امنیتی و عملیاتی پایگاه داده، روی «اجرای آزمون آمادگی» کلیک کنید.
          </div>
        ) : (
          <div className="p-4 space-y-2">
            {readiness.checks.map((ck) => {
              const meta = READINESS_META[ck.status];
              return (
                <div
                  key={ck.id}
                  className="p-3 rounded-lg border border-slate-200 bg-slate-50/70 flex flex-wrap items-start justify-between gap-3 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      {ck.status === 'pass' ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                      )}
                      <strong className="text-slate-900">{ck.title}</strong>
                    </div>
                    <p className="text-slate-600">{ck.detail}</p>
                    {ck.remediation && (
                      <p className="text-amber-900 text-[11px]">راه‌حل: {ck.remediation}</p>
                    )}
                  </div>
                  <span className={`px-2 py-0.5 rounded-md border text-[11px] font-bold whitespace-nowrap shrink-0 ${meta.className}`}>
                    {meta.label}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
