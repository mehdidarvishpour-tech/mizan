import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  FileEdit,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  type MizanStructuredError,
  redactSensitiveText,
} from '../../shared/mizanErrors';
import { toPersianDigits } from '../utils/format';
import { getAuthHeaders } from '../utils/sqlApiClient';
import { getOrCreateClientId } from '../utils/networkControlClient';

export interface UnifiedErrorCardProps {
  error: MizanStructuredError;
  onRetry?: () => void;
  retryDisabled?: boolean;
  onEditDocument?: () => void;
  editLabel?: string;
  retryLabel?: string;
  showFormPreservedNotice?: boolean;
  defaultExpandedDetails?: boolean;
  className?: string;
}

function formatErrorTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      dateStyle: 'medium',
      timeStyle: 'medium',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export async function reportErrorToServer(err: MizanStructuredError): Promise<void> {
  try {
    const clientId = err.clientId || getOrCreateClientId();
    await fetch('/api/errors/log', {
      method: 'POST',
      credentials: 'include',
      headers: {
        ...getAuthHeaders(),
        'Content-Type': 'application/json',
        'x-mizan-client-id': clientId,
      },
      body: JSON.stringify({
        code: err.code,
        stage: err.stage,
        cause: redactSensitiveText(err.cause),
        technicalDetail: redactSensitiveText(err.technicalDetail),
        clientId,
        userName: err.userName,
        documentId: err.documentId,
        operationId: err.operationId,
      }),
    });
  } catch {
    // Error reporting must never crash or block the user flow
  }
}

export const UnifiedErrorCard: React.FC<UnifiedErrorCardProps> = ({
  error,
  onRetry,
  retryDisabled = false,
  onEditDocument,
  editLabel = 'اصلاح سند',
  retryLabel = 'تلاش دوباره',
  showFormPreservedNotice = true,
  defaultExpandedDetails = false,
  className = '',
}) => {
  const [detailsOpen, setDetailsOpen] = useState(defaultExpandedDetails);
  const [copied, setCopied] = useState(false);

  const safeDetail = redactSensitiveText(error.technicalDetail || error.title);

  const copyPayload = [
    `کد خطا: ${error.displayCode} (${error.code})`,
    `عنوان: ${error.title}`,
    `مرحله خطا: ${error.stage}`,
    `زمان: ${error.occurredAt}`,
    error.userName ? `کاربر: ${error.userName}` : null,
    error.clientId ? `کلاینت: ${error.clientId}` : null,
    error.documentId ? `شناسه سند: ${error.documentId}` : null,
    error.operationId ? `شناسه عملیات: ${error.operationId}` : null,
    `علت: ${redactSensitiveText(error.cause)}`,
    `جزئیات فنی: ${safeDetail}`,
  ]
    .filter(Boolean)
    .join('\n');

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(copyPayload);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div
      className={`rounded-xl border border-rose-300 bg-rose-50/90 text-slate-900 p-4 space-y-3 text-xs ${className}`}
      role="alert"
    >
      {/* Title + Code + Stage */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2 min-w-0">
          <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
          <div className="min-w-0">
            <h3 className="font-extrabold text-sm text-rose-950">{error.title}</h3>
            <div className="text-[11px] text-rose-800 mt-0.5">
              مرحله خطا: <strong className="font-bold">{error.stage}</strong>
            </div>
          </div>
        </div>
        <span
          className="px-2.5 py-1 rounded-md border border-rose-300 bg-white text-rose-900 font-mono text-[11px] font-bold shrink-0"
          dir="ltr"
        >
          {error.displayCode}
        </span>
      </div>

      {/* Plain-language cause */}
      <div className="bg-white/90 border border-rose-200 rounded-lg px-3 py-2 leading-6 text-slate-800">
        <span className="font-bold text-rose-900">علت: </span>
        {error.cause}
      </div>

      {/* Step-by-step solution */}
      {error.steps.length > 0 && (
        <div className="space-y-1.5">
          <div className="font-bold text-slate-900">راه‌حل گام‌به‌گام:</div>
          <ol className="space-y-1 pr-1">
            {error.steps.map((step, idx) => (
              <li key={idx} className="flex items-start gap-2 leading-5 text-slate-700">
                <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-rose-200 text-rose-950 text-[10px] font-extrabold shrink-0 mt-0.5 tabular-nums">
                  {toPersianDigits(idx + 1)}
                </span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
        </div>
      )}

      {/* Form preserved notice */}
      {showFormPreservedNotice && (
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
          <span>اطلاعات واردشده در فرم حفظ شده و پاک نشده است.</span>
        </div>
      )}

      {/* Action buttons */}
      {(onRetry || onEditDocument) && (
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          {onRetry && (
            <button
              type="button"
              disabled={retryDisabled}
              onClick={onRetry}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-lg bg-teal-800 text-white hover:bg-teal-900 disabled:opacity-50"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{retryLabel}</span>
            </button>
          )}
          {onEditDocument && (
            <button
              type="button"
              onClick={onEditDocument}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-100"
            >
              <FileEdit className="w-3.5 h-3.5" />
              <span>{editLabel}</span>
            </button>
          )}
        </div>
      )}

      {/* Collapsible Technical Details with Copy */}
      <div className="border-t border-rose-200 pt-2">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setDetailsOpen((prev) => !prev)}
            className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-700 hover:text-slate-950"
          >
            {detailsOpen ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
            <span>جزئیات فنی</span>
          </button>
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
          >
            {copied ? (
              <>
                <Check className="w-3 h-3 text-emerald-700" />
                <span className="text-emerald-800">کپی شد</span>
              </>
            ) : (
              <>
                <Copy className="w-3 h-3" />
                <span>کپی جزئیات</span>
              </>
            )}
          </button>
        </div>

        {detailsOpen && (
          <div className="mt-2 rounded-lg border border-slate-200 bg-slate-900 text-slate-100 p-3 text-[11px] space-y-1.5 font-mono" dir="ltr">
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-300">
              <span>code={error.code}</span>
              <span>time={formatErrorTime(error.occurredAt)}</span>
              {error.userName && <span>user={error.userName}</span>}
              {error.clientId && <span>client={error.clientId}</span>}
              {error.documentId && <span>doc={error.documentId}</span>}
              {error.operationId && <span>op={error.operationId}</span>}
            </div>
            <div className="text-rose-200 break-words leading-5 border-t border-slate-700 pt-1.5">
              {safeDetail}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
