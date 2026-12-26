import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Database,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import {
  type CommitStepStatus,
  type DocumentCommitPayload,
  type DocumentCommitTransport,
  type DocumentCommitUiState,
  STEP_STATUS_LABELS,
  createInitialStepsView,
  runDocumentCommitPipeline,
} from '../utils/documentCommitClient';
import { formatToman, toPersianDigits } from '../utils/format';
import {
  type MizanStructuredError,
  classifyAndBuildMizanError,
} from '../../shared/mizanErrors';
import { UnifiedErrorCard, reportErrorToServer } from './UnifiedErrorCard';

interface DocumentCommitModalProps {
  open: boolean;
  title: string;
  payload: DocumentCommitPayload | null;
  transport: DocumentCommitTransport;
  /** Called only when SQL Server confirmed commit (verifiedFromSql === true) */
  onCommitted?: (state: DocumentCommitUiState) => void;
  /** Called when queued offline with «در صف ارسال» status (NOT saved in SQL yet) */
  onQueuedOffline?: (state: DocumentCommitUiState) => void;
  onClose: () => void;
}

function formatCommitTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      dateStyle: 'medium',
      timeStyle: 'medium',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function StepIcon({ status }: { status: CommitStepStatus }) {
  if (status === 'succeeded') {
    return <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />;
  }
  if (status === 'in_progress') {
    return <Loader2 className="w-4 h-4 text-sky-700 animate-spin shrink-0" />;
  }
  if (status === 'failed') {
    return <XCircle className="w-4 h-4 text-rose-700 shrink-0" />;
  }
  if (status === 'rolled_back') {
    return <RotateCcw className="w-4 h-4 text-amber-700 shrink-0" />;
  }
  if (status === 'queued') {
    return <WifiOff className="w-4 h-4 text-amber-700 shrink-0" />;
  }
  return <Clock className="w-4 h-4 text-slate-400 shrink-0" />;
}

function stepBadgeClass(status: CommitStepStatus): string {
  if (status === 'succeeded') return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  if (status === 'in_progress') return 'bg-sky-50 text-sky-800 border-sky-200';
  if (status === 'failed') return 'bg-rose-50 text-rose-800 border-rose-200';
  if (status === 'rolled_back') return 'bg-amber-50 text-amber-900 border-amber-300';
  if (status === 'queued') return 'bg-amber-50 text-amber-900 border-amber-300';
  return 'bg-slate-50 text-slate-600 border-slate-200';
}

export const DocumentCommitModal: React.FC<DocumentCommitModalProps> = ({
  open,
  title,
  payload,
  transport,
  onCommitted,
  onQueuedOffline,
  onClose,
}) => {
  const [uiState, setUiState] = useState<DocumentCommitUiState>({
    operationId: '',
    outcome: 'idle',
    numbersFinalized: false,
    steps: createInitialStepsView(),
  });
  const runningRef = useRef(false);
  const startedOpIdRef = useRef<string | null>(null);
  const reportedErrorKeyRef = useRef<string | null>(null);

  const execute = async (checkStatusFirst: boolean) => {
    if (!payload || runningRef.current) return;
    runningRef.current = true;
    try {
      const finalState = await runDocumentCommitPipeline({
        payload,
        transport,
        checkStatusFirst,
        onStateChange: (next) => setUiState(next),
      });
      if (finalState.outcome === 'committed' || finalState.outcome === 'duplicate') {
        onCommitted?.(finalState);
      } else if (finalState.outcome === 'queued_offline') {
        onQueuedOffline?.(finalState);
      } else if (
        finalState.outcome === 'rolled_back' ||
        finalState.outcome === 'validation_failed' ||
        finalState.outcome === 'response_lost'
      ) {
        const failedStep = finalState.steps.find((s) => s.status === 'failed');
        const reportKey = `${finalState.operationId}:${finalState.outcome}:${finalState.errorCode || ''}`;
        if (!finalState.structuredError && reportedErrorKeyRef.current !== reportKey) {
          reportedErrorKeyRef.current = reportKey;
          const clientErr = classifyAndBuildMizanError(
            finalState.error || 'خطای ثبت سند',
            {
              stage: failedStep?.label,
              clientId: payload.clientId,
              documentId: payload.operationId,
              operationId: payload.operationId,
              errorCodeHint: finalState.errorCode,
            }
          );
          void reportErrorToServer(clientErr);
        }
      }
    } finally {
      runningRef.current = false;
    }
  };

  useEffect(() => {
    if (!open || !payload) {
      startedOpIdRef.current = null;
      reportedErrorKeyRef.current = null;
      return;
    }
    // Guard against duplicate execution for the same operationId (double-click / StrictMode)
    if (startedOpIdRef.current === payload.operationId) return;
    startedOpIdRef.current = payload.operationId;
    void execute(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, payload?.operationId]);

  if (!open || !payload) return null;

  const isRunning = uiState.outcome === 'running';
  const isCommitted =
    (uiState.outcome === 'committed' || uiState.outcome === 'duplicate') &&
    uiState.numbersFinalized &&
    Boolean(uiState.verified?.verifiedFromSql);
  const isOfflineQueued = uiState.outcome === 'queued_offline';
  const isRolledBack = uiState.outcome === 'rolled_back';
  const isResponseLost = uiState.outcome === 'response_lost';
  const isValidationFailed = uiState.outcome === 'validation_failed';

  const activeStructuredError: MizanStructuredError | null =
    isRolledBack || isResponseLost || isValidationFailed
      ? uiState.structuredError ??
        classifyAndBuildMizanError(uiState.error || 'خطای ثبت سند', {
          stage: uiState.steps.find((s) => s.status === 'failed')?.label,
          clientId: payload.clientId,
          documentId: payload.operationId,
          operationId: payload.operationId,
          errorCodeHint: uiState.errorCode,
        })
      : null;

  return (
    <div
      className="fixed inset-0 z-[80] bg-slate-950/60 backdrop-blur-[1px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="doc-commit-title"
    >
      <div className="bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-2xl w-full max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Database className="w-5 h-5 text-teal-800 shrink-0" />
            <div className="min-w-0">
              <h2 id="doc-commit-title" className="text-sm font-extrabold text-slate-900 truncate">
                روند ثبت سند — {title}
              </h2>
              <p className="text-[11px] text-slate-500 font-mono truncate" dir="ltr">
                ID: {payload.operationId}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isRunning}
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-800 rounded-lg disabled:opacity-40"
            aria-label="بستن"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          {/* Status Summary Banner */}
          {isCommitted && uiState.verified && (
            <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-4 space-y-3">
              <div className="flex items-center gap-2 text-emerald-900 font-extrabold text-sm">
                <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0" />
                <span>
                  {uiState.outcome === 'duplicate'
                    ? 'این سند قبلاً در SQL Server ثبت و تأیید شده است (بدون ثبت تکراری).'
                    : 'ذخیره یکپارچه سند در SQL Server با بازخوانی مجدد تأیید شد.'}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs text-slate-800">
                {uiState.verified.invoiceNumber && (
                  <div className="bg-white rounded-lg border border-emerald-200 px-3 py-2 flex items-center justify-between">
                    <span className="text-slate-500">شماره قطعی فاکتور:</span>
                    <strong className="tabular-nums text-emerald-900">
                      {uiState.verified.invoiceNumber}
                    </strong>
                  </div>
                )}
                {uiState.verified.inventoryVoucherNumber && (
                  <div className="bg-white rounded-lg border border-emerald-200 px-3 py-2 flex items-center justify-between">
                    <span className="text-slate-500">شماره حواله/رسید انبار:</span>
                    <strong className="tabular-nums text-emerald-900">
                      {uiState.verified.inventoryVoucherNumber}
                    </strong>
                  </div>
                )}
                {uiState.verified.journalVoucherNumber && (
                  <div className="bg-white rounded-lg border border-emerald-200 px-3 py-2 flex items-center justify-between">
                    <span className="text-slate-500">شماره سند حسابداری:</span>
                    <strong className="tabular-nums text-emerald-900">
                      {uiState.verified.journalVoucherNumber}
                    </strong>
                  </div>
                )}
                {uiState.verified.paymentNumber && (
                  <div className="bg-white rounded-lg border border-emerald-200 px-3 py-2 flex items-center justify-between">
                    <span className="text-slate-500">شماره دریافت/پرداخت:</span>
                    <strong className="tabular-nums text-emerald-900">
                      {uiState.verified.paymentNumber}
                    </strong>
                  </div>
                )}
                <div className="bg-white rounded-lg border border-emerald-200 px-3 py-2 flex items-center justify-between">
                  <span className="text-slate-500">کاربر ثبت‌کننده:</span>
                  <strong>{uiState.verified.committedByName}</strong>
                </div>
                <div className="bg-white rounded-lg border border-emerald-200 px-3 py-2 flex items-center justify-between">
                  <span className="text-slate-500">زمان ثبت (SQL):</span>
                  <strong className="tabular-nums">
                    {formatCommitTime(uiState.verified.committedAt)}
                  </strong>
                </div>
                {uiState.verified.totalAmount > 0 && (
                  <div className="bg-white rounded-lg border border-emerald-200 px-3 py-2 flex items-center justify-between sm:col-span-2">
                    <span className="text-slate-500">مبلغ کل تأییدشده:</span>
                    <strong className="tabular-nums text-emerald-900">
                      {formatToman(uiState.verified.totalAmount)}
                    </strong>
                  </div>
                )}
              </div>
            </div>
          )}

          {isOfflineQueued && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-1.5 text-xs text-amber-950">
              <div className="flex items-center gap-2 font-extrabold text-sm">
                <WifiOff className="w-4 h-4 text-amber-700 shrink-0" />
                <span>وضعیت: در صف ارسال (هنوز در SQL Server ذخیره نشده است)</span>
              </div>
              <p className="leading-6">
                به‌دلیل قطع بودن سرور یا SQL Server، این سند با شناسه یکتای خود در صف ماندگار IndexedDB ذخیره شد.
                {uiState.tempNumber && (
                  <>
                    {' '}شماره موقت کلاینت: <strong className="tabular-nums">{uiState.tempNumber}</strong>.
                  </>
                )}{' '}
                شماره قطعی فقط پس از اتصال و تأیید Commit در SQL صادر می‌شود.
              </p>
            </div>
          )}

          {activeStructuredError && (
            <UnifiedErrorCard
              error={activeStructuredError}
              retryDisabled={isRunning}
              retryLabel={
                isResponseLost ? 'بررسی وضعیت همین شناسه و تلاش دوباره' : 'تلاش دوباره'
              }
              editLabel="اصلاح سند"
              onRetry={() => void execute(isResponseLost)}
              onEditDocument={onClose}
            />
          )}

          {/* 8 Real Server-Backed Steps */}
          <div className="space-y-2">
            {uiState.steps.map((step) => (
              <div
                key={step.id}
                className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-xs"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <StepIcon status={step.status} />
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 tabular-nums">
                      {toPersianDigits(step.order)}) {step.label}
                    </div>
                    {step.detail && (
                      <div className="text-[11px] text-slate-600 mt-0.5 leading-5">
                        {step.detail}
                      </div>
                    )}
                  </div>
                </div>
                <span
                  className={`shrink-0 px-2.5 py-1 rounded-md border text-[11px] font-bold whitespace-nowrap ${stepBadgeClass(step.status)}`}
                >
                  {STEP_STATUS_LABELS[step.status]}
                </span>
              </div>
            ))}
          </div>

          {!uiState.numbersFinalized && !isOfflineQueued && !isRunning && (
            <p className="text-[11px] text-slate-500">
              توجه: شماره اسناد تنها پس از اتمام موفق تراکنش (Commit) و بازخوانی از SQL Server قطعی محسوب می‌شوند.
            </p>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-end gap-2 shrink-0">
          {isResponseLost && (
            <button
              type="button"
              disabled={isRunning}
              onClick={() => void execute(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-lg bg-teal-800 text-white hover:bg-teal-900 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRunning ? 'animate-spin' : ''}`} />
              <span>بررسی وضعیت همین شناسه و ادامه</span>
            </button>
          )}
          {isRolledBack && (
            <button
              type="button"
              disabled={isRunning}
              onClick={onClose}
              className="px-4 py-2 text-xs font-bold rounded-lg bg-slate-900 text-white hover:bg-slate-800"
            >
              بازگشت و اصلاح اطلاعات
            </button>
          )}
          <button
            type="button"
            disabled={isRunning}
            onClick={onClose}
            className={`px-4 py-2 text-xs font-bold rounded-lg disabled:opacity-50 ${
              isCommitted
                ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
            }`}
          >
            {isCommitted ? 'تأیید و بستن' : isOfflineQueued ? 'متوجه شدم (در صف ارسال)' : 'بستن'}
          </button>
        </div>
      </div>
    </div>
  );
};
