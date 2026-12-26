import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  KeyRound,
  Loader2,
  Network,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { getAuthHeaders } from '../utils/sqlApiClient';

interface NetworkConfigViewDto {
  edition: 'server' | 'client';
  networkEnabled: boolean;
  listenHost: string;
  port: number;
  httpsEnabled: boolean;
  hasCertificate: boolean;
  serverUrl?: string;
}

interface RegisteredClientDto {
  clientId: string;
  stationName: string;
  deviceMode: 'desktop' | 'mobile';
  ipAddress?: string;
  approvalStatus: 'pending' | 'approved' | 'rejected' | 'blocked';
  rejectionReason?: string;
  lastSeenAt: string;
  rowVersionHex: string;
}

export const ServerNetworkPanel: React.FC = () => {
  const [config, setConfig] = useState<NetworkConfigViewDto | null>(null);
  const [clients, setClients] = useState<RegisteredClientDto[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; type: 'ok' | 'err' } | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [cfgRes, cliRes] = await Promise.all([
        fetch('/api/server/network-config', { credentials: 'include', headers: getAuthHeaders() }),
        fetch('/api/clients', { credentials: 'include', headers: getAuthHeaders() }),
      ]);
      if (cfgRes.ok) {
        const d = (await cfgRes.json()) as { config?: NetworkConfigViewDto };
        if (d.config) setConfig(d.config);
      }
      if (cliRes.ok) {
        const d = (await cliRes.json()) as { clients?: RegisteredClientDto[] };
        setClients(d.clients || []);
      }
    } catch {
      // ignore offline
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSaveConfig = async (patch: Partial<NetworkConfigViewDto>) => {
    if (!config) return;
    setBusy(true);
    setMsg(null);
    try {
      const resp = await fetch('/api/server/network-config', {
        method: 'PUT',
        credentials: 'include',
        headers: getAuthHeaders(),
        body: JSON.stringify({ ...config, ...patch }),
      });
      const data = (await resp.json()) as { ok?: boolean; config?: NetworkConfigViewDto; error?: string };
      if (!resp.ok || !data.ok || !data.config) {
        setMsg({ text: data.error || 'ذخیره تنظیمات شبکه ناموفق بود.', type: 'err' });
        return;
      }
      setConfig(data.config);
      setMsg({
        text: 'تنظیمات ذخیره شد. برای اعمال حالت شبکه یا HTTPS، سرور را مجدداً راه‌اندازی کنید.',
        type: 'ok',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateTls = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const resp = await fetch('/api/server/tls/generate', {
        method: 'POST',
        credentials: 'include',
        headers: getAuthHeaders(),
        body: JSON.stringify({ commonName: 'mizan.local' }),
      });
      const data = (await resp.json()) as { ok?: boolean; error?: string; certificate?: { subject: string; validDays: number } };
      if (!resp.ok || !data.ok) {
        setMsg({ text: data.error || 'تولید گواهی محلی HTTPS ناموفق بود.', type: 'err' });
        return;
      }
      setMsg({
        text: `گواهی محلی HTTPS ساخته شد (${data.certificate?.subject}). پس از ری‌استارت سرور، HTTPS فعال خواهد شد.`,
        type: 'ok',
      });
      await loadAll();
    } finally {
      setBusy(false);
    }
  };

  const handleApprove = async (client: RegisteredClientDto) => {
    setBusy(true);
    try {
      const resp = await fetch(`/api/clients/${encodeURIComponent(client.clientId)}/approve`, {
        method: 'POST',
        credentials: 'include',
        headers: getAuthHeaders(),
        body: JSON.stringify({ rowVersionHex: client.rowVersionHex }),
      });
      const data = (await resp.json()) as { ok?: boolean; error?: string };
      if (!resp.ok || !data.ok) {
        setMsg({ text: data.error || 'تأیید کلاینت ناموفق بود.', type: 'err' });
      } else {
        setMsg({ text: `کلاینت «${client.stationName}» تأیید شد.`, type: 'ok' });
        await loadAll();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSetStatus = async (client: RegisteredClientDto, status: 'rejected' | 'blocked') => {
    setBusy(true);
    try {
      const resp = await fetch(`/api/clients/${encodeURIComponent(client.clientId)}/status`, {
        method: 'POST',
        credentials: 'include',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          status,
          rowVersionHex: client.rowVersionHex,
          reason: status === 'blocked' ? 'مسدودشده توسط مدیر سرور' : 'ردشده توسط مدیر سرور',
        }),
      });
      const data = (await resp.json()) as { ok?: boolean; error?: string };
      if (!resp.ok || !data.ok) {
        setMsg({ text: data.error || 'تغییر وضعیت کلاینت ناموفق بود.', type: 'err' });
      } else {
        await loadAll();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5 text-slate-900">
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-bold">
            <Network className="w-4 h-4 text-teal-700" />
            <span>حالت نسخه (سرور / کلاینت) و شبکه محلی HTTPS</span>
          </div>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50"
            aria-label="بازآوری"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>

        {config && (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSaveConfig({ edition: 'server' })}
                className={`p-3 rounded-xl border text-right ${
                  config.edition === 'server'
                    ? 'border-teal-700 bg-teal-50/70'
                    : 'border-slate-200 bg-slate-50'
                }`}
              >
                <div className="font-bold">نسخه سرور (اصلی)</div>
                <div className="text-[11px] text-slate-600 mt-0.5">
                  فقط این نسخه به SQL Server وصل می‌شود و کلاینت‌ها را مدیریت می‌کند.
                </div>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSaveConfig({ edition: 'client', networkEnabled: false })}
                className={`p-3 rounded-xl border text-right ${
                  config.edition === 'client'
                    ? 'border-teal-700 bg-teal-50/70'
                    : 'border-slate-200 bg-slate-50'
                }`}
              >
                <div className="font-bold">نسخه کلاینت (صندوق / شعبه)</div>
                <div className="text-[11px] text-slate-600 mt-0.5">
                  مستقیم به SQL متصل نمی‌شود و از طریق HTTPS با سرور کار می‌کند.
                </div>
              </button>
            </div>

            {config.edition === 'server' && (
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
                <div className="flex flex-wrap items-center gap-4">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={config.networkEnabled}
                      onChange={(e) =>
                        void handleSaveConfig({
                          networkEnabled: e.target.checked,
                          listenHost: e.target.checked ? '0.0.0.0' : '127.0.0.1',
                        })
                      }
                      className="rounded border-slate-300 text-teal-700"
                    />
                    <span className="font-semibold">فعال‌سازی حالت شبکه (LAN)</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={config.httpsEnabled}
                      onChange={(e) => void handleSaveConfig({ httpsEnabled: e.target.checked })}
                      className="rounded border-slate-300 text-teal-700"
                    />
                    <span className="font-semibold">HTTPS با گواهی محلی</span>
                  </label>
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleGenerateTls()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 text-white font-semibold hover:bg-teal-900 disabled:opacity-50"
                >
                  {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />}
                  <span>{config.hasCertificate ? 'بازسازی گواهی محلی TLS' : 'تولید گواهی محلی TLS'}</span>
                </button>
              </div>
            )}
          </div>
        )}

        {msg && (
          <div
            className={`text-xs px-3.5 py-2 rounded-lg border ${
              msg.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            {msg.text}
          </div>
        )}
      </div>

      {/* Registered Clients Approval List */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex items-center gap-2 text-sm font-bold">
          <ShieldCheck className="w-4 h-4 text-teal-700" />
          <span>کلاینت‌های ثبت‌شده و تأیید مدیر</span>
        </div>

        {clients.length === 0 ? (
          <p className="text-xs text-slate-500">هنوز هیچ کلاینتی در سرور ثبت نشده است.</p>
        ) : (
          <div className="space-y-2.5 text-xs">
            {clients.map((c) => (
              <div
                key={c.clientId}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5"
              >
                <div className="min-w-0">
                  <div className="font-bold text-slate-900 flex items-center gap-2">
                    <span>{c.stationName}</span>
                    <span className="text-[11px] font-semibold text-slate-500">
                      ({c.deviceMode === 'mobile' ? 'موبایل' : 'دسکتاپ'})
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                    شناسه: {c.clientId} · IP: {c.ipAddress || '—'} · وضعیت:{' '}
                    {c.approvalStatus === 'approved'
                      ? 'تأییدشده'
                      : c.approvalStatus === 'pending'
                        ? 'در انتظار تأیید'
                        : c.approvalStatus === 'blocked'
                          ? 'مسدود'
                          : 'ردشده'}
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  {c.approvalStatus !== 'approved' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleApprove(c)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-700 text-white font-semibold hover:bg-emerald-800"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>تأیید</span>
                    </button>
                  )}
                  {c.approvalStatus === 'pending' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSetStatus(c, 'rejected')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 font-semibold"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>رد</span>
                    </button>
                  )}
                  {c.approvalStatus !== 'blocked' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSetStatus(c, 'blocked')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-300 bg-rose-50 text-rose-800 font-semibold"
                    >
                      <ShieldAlert className="w-3.5 h-3.5" />
                      <span>مسدود</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
