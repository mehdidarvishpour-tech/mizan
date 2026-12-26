import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Database,
  FileText,
  Loader2,
  RefreshCw,
  Upload,
} from 'lucide-react';
import type { PersistedErrorLogRecord } from '../../server/errorLogService';
import { getAuthHeaders } from '../utils/sqlApiClient';
import { toPersianDigits } from '../utils/format';

function formatLogTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      dateStyle: 'short',
      timeStyle: 'medium',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export const ErrorLogsPanel: React.FC = () => {
  const [logs, setLogs] = useState<PersistedErrorLogRecord[]>([]);
  const [fallbackCount, setFallbackCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [flushing, setFlushing] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setStatusMessage('');
    try {
      const resp = await fetch('/api/errors/logs?limit=100', {
        method: 'GET',
        credentials: 'include',
        headers: getAuthHeaders(),
        cache: 'no-store',
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        logs?: PersistedErrorLogRecord[];
        fallbackCount?: number;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        setStatusMessage(data.error || 'خواندن گزارش خطاها در حال حاضر ممکن نیست.');
        setLogs([]);
      } else {
        setLogs(Array.isArray(data.logs) ? data.logs : []);
        setFallbackCount(Number(data.fallbackCount) || 0);
      }
    } catch {
      setStatusMessage('ارتباط با سرور برای دریافت گزارش خطاها برقرار نشد.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  const handleFlush = async () => {
    setFlushing(true);
    setStatusMessage('');
    try {
      const resp = await fetch('/api/errors/flush-fallback', {
        method: 'POST',
        credentials: 'include',
        headers: getAuthHeaders(),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        flushed?: number;
        remaining?: number;
        error?: string;
      };
      if (resp.ok && data.ok) {
        setStatusMessage(
          `${toPersianDigits(data.flushed ?? 0)} گزارش خطای فایل موقت با موفقیت به SQL Server منتقل شد.`
        );
      } else {
        setStatusMessage(data.error || 'انتقال گزارش‌ها به SQL Server انجام نشد.');
      }
      await loadLogs();
    } catch {
      setStatusMessage('خطا در ارسال درخواست انتقال لاگ‌ها.');
    } finally {
      setFlushing(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl p-3.5">
        <div className="flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0" />
          <div>
            <h3 className="text-xs font-extrabold text-slate-900">گزارش یکپارچه خطاهای سیستم</h3>
            <p className="text-[11px] text-slate-500">
              مجموع خطاها: <strong className="tabular-nums">{toPersianDigits(logs.length)}</strong>
              {' · '}ذخیره موقت در فایل: <strong className="tabular-nums">{toPersianDigits(fallbackCount)}</strong>
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {fallbackCount > 0 && (
            <button
              type="button"
              disabled={flushing}
              onClick={() => void handleFlush()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-50"
            >
              {flushing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )}
              <span>انتقال لاگ فایل به SQL</span>
            </button>
          )}
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadLogs()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>بروزرسانی</span>
          </button>
        </div>
      </div>

      {statusMessage && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950">
          {statusMessage}
        </div>
      )}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>در حال دریافت گزارش خطاها...</span>
        </div>
      ) : logs.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">
          هیچ خطایی ثبت نشده است.
        </div>
      ) : (
        <div className="space-y-2">
          {logs.map((item) => {
            const isExpanded = expandedId === item.id;
            return (
              <div
                key={item.id}
                className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-2 text-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="px-2 py-0.5 rounded bg-rose-50 border border-rose-200 text-rose-900 font-mono text-[10px] font-bold"
                        dir="ltr"
                      >
                        {item.displayCode}
                      </span>
                      <strong className="text-slate-900">{item.title}</strong>
                      <span className="text-[11px] text-slate-500">({item.stage})</span>
                    </div>
                    <p className="text-[11px] text-slate-600 leading-5">{item.cause}</p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-bold ${
                        item.persistedTo === 'sql'
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : 'bg-amber-50 text-amber-900 border-amber-300'
                      }`}
                    >
                      {item.persistedTo === 'sql' ? (
                        <>
                          <Database className="w-3 h-3" />
                          <span>SQL</span>
                        </>
                      ) : (
                        <>
                          <FileText className="w-3 h-3" />
                          <span>فایل موقت</span>
                        </>
                      )}
                    </span>
                    <span className="text-[10px] text-slate-500 tabular-nums">
                      {formatLogTime(item.occurredAt)}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 pt-1 border-t border-slate-100">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    {item.userName && <span>کاربر: <strong className="text-slate-700">{item.userName}</strong></span>}
                    {item.clientId && <span dir="ltr" className="font-mono">client: {item.clientId}</span>}
                    {item.documentId && <span dir="ltr" className="font-mono">doc: {item.documentId}</span>}
                  </div>
                  <button
                    type="button"
                    onClick={() => setExpandedId(isExpanded ? null : item.id)}
                    className="text-teal-800 font-bold hover:underline"
                  >
                    {isExpanded ? 'بستن جزئیات' : 'جزئیات فنی'}
                  </button>
                </div>

                {isExpanded && (
                  <div
                    className="rounded-lg bg-slate-900 text-rose-200 p-2.5 text-[11px] font-mono break-words"
                    dir="ltr"
                  >
                    {item.technicalDetail || item.title}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
