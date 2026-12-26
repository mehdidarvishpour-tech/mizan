import { getAuthHeaders } from './sqlApiClient';
import { getOrCreateClientId } from './networkControlClient';
import {
  type OfflineSyncCoordinator,
  type QueueableOpType,
  generateOperationId,
} from './offlineQueueDb';
import type { MizanStructuredError } from '../../shared/mizanErrors';

export type CommitDocType =
  | 'sale_invoice'
  | 'purchase_invoice'
  | 'inventory_voucher'
  | 'journal_voucher';

export type CommitStepId =
  | 'validate'
  | 'send_to_server'
  | 'allocate_number'
  | 'write_invoice'
  | 'write_inventory_voucher'
  | 'write_journal_voucher'
  | 'write_payment'
  | 'verify_sql';

export type CommitStepStatus =
  | 'pending'
  | 'in_progress'
  | 'succeeded'
  | 'failed'
  | 'rolled_back'
  | 'queued';

export interface CommitStepView {
  id: CommitStepId;
  order: number;
  label: string;
  status: CommitStepStatus;
  detail?: string;
  completedAt?: string;
}

export interface DocumentCommitPayload {
  operationId: string;
  docType: CommitDocType;
  clientId?: string;
  date?: string;
  contactId?: string;
  branchId?: string;
  warehouseId?: string;
  financialAccountId?: string;
  paymentMethod?: string;
  discount?: number;
  taxPercent?: number;
  paidAmount?: number;
  notes?: string;
  items?: Array<{
    productId: string;
    quantity: number;
    unitPrice?: number;
    lineDiscount?: number;
  }>;
  journalLines?: Array<{
    accountCode: string;
    accountName: string;
    description?: string;
    debit: number;
    credit: number;
  }>;
  voucherKind?: 'receipt' | 'issue';
}

export interface VerifiedSqlReceipt {
  operationId: string;
  docType: CommitDocType;
  invoiceId?: string;
  invoiceNumber?: string;
  inventoryVoucherId?: string;
  inventoryVoucherNumber?: string;
  journalVoucherId?: string;
  journalVoucherNumber?: string;
  paymentTxId?: string;
  paymentNumber?: string;
  totalAmount: number;
  paidAmount: number;
  committedByUserId: string;
  committedByName: string;
  committedAt: string;
  verifiedFromSql: boolean;
}

export type CommitOutcome =
  | 'idle'
  | 'running'
  | 'committed'
  | 'duplicate'
  | 'rolled_back'
  | 'validation_failed'
  | 'response_lost'
  | 'queued_offline';

export interface DocumentCommitUiState {
  operationId: string;
  outcome: CommitOutcome;
  numbersFinalized: boolean;
  steps: CommitStepView[];
  verified?: VerifiedSqlReceipt;
  tempNumber?: string;
  error?: string;
  errorCode?: string;
  structuredError?: MizanStructuredError;
  checkedBeforeRetry?: boolean;
}

export const STEP_STATUS_LABELS: Record<CommitStepStatus, string> = {
  pending: 'در انتظار',
  in_progress: 'در حال انجام',
  succeeded: 'موفق',
  failed: 'ناموفق',
  rolled_back: 'لغوشده',
  queued: 'در صف ارسال',
};

export const DOCUMENT_STEPS_TEMPLATE: ReadonlyArray<{
  id: CommitStepId;
  order: number;
  label: string;
}> = [
  { id: 'validate', order: 1, label: 'اعتبارسنجی' },
  { id: 'send_to_server', order: 2, label: 'ارسال به سرور' },
  { id: 'allocate_number', order: 3, label: 'دریافت شماره سند' },
  { id: 'write_invoice', order: 4, label: 'ثبت فاکتور و اقلام' },
  { id: 'write_inventory_voucher', order: 5, label: 'صدور حواله یا رسید انبار' },
  { id: 'write_journal_voucher', order: 6, label: 'صدور سند حسابداری' },
  { id: 'write_payment', order: 7, label: 'ثبت دریافت/پرداخت' },
  { id: 'verify_sql', order: 8, label: 'تأیید ذخیره در SQL' },
];

export function createInitialStepsView(): CommitStepView[] {
  return DOCUMENT_STEPS_TEMPLATE.map((s) => ({
    ...s,
    status: 'pending',
  }));
}

export interface ServerCommitResponse {
  ok: boolean;
  operationId: string;
  status: 'committed' | 'duplicate' | 'failed';
  rolledBack: boolean;
  numbersFinalized: boolean;
  steps?: CommitStepView[];
  verified?: VerifiedSqlReceipt;
  errorCode?: string;
  error?: string;
  structuredError?: MizanStructuredError;
}

export interface DocumentCommitTransport {
  checkHealth(): Promise<{ serverUp: boolean; dbConnected: boolean }>;
  checkStatus(operationId: string): Promise<{
    found: boolean;
    status: 'committed' | 'not_found';
    result?: ServerCommitResponse;
  }>;
  sendCommit(payload: DocumentCommitPayload): Promise<{
    httpStatus: number;
    body: ServerCommitResponse;
  }>;
  enqueueOffline(
    payload: DocumentCommitPayload
  ): Promise<{ tempNumber: string; operationId: string }>;
}

export function createOperationIdForDocument(): string {
  return generateOperationId();
}

export function validatePayloadClientSide(
  payload: DocumentCommitPayload
): { ok: true } | { ok: false; error: string } {
  if (!payload.operationId || payload.operationId.length < 8) {
    return { ok: false, error: 'شناسه یکتای ثبت سند نامعتبر است.' };
  }
  if (payload.docType === 'sale_invoice' || payload.docType === 'purchase_invoice') {
    if (!payload.contactId) {
      return { ok: false, error: 'انتخاب طرف‌حساب الزامی است.' };
    }
    if (!payload.items || payload.items.length === 0) {
      return { ok: false, error: 'حداقل یک ردیف کالا باید در فاکتور وجود داشته باشد.' };
    }
    for (const line of payload.items) {
      if (!line.productId || !Number.isFinite(line.quantity) || line.quantity <= 0) {
        return { ok: false, error: 'کالا یا تعداد یکی از ردیف‌های فاکتور نامعتبر است.' };
      }
    }
  } else if (payload.docType === 'journal_voucher') {
    const jLines = payload.journalLines ?? [];
    if (jLines.length < 2) {
      return { ok: false, error: 'سند حسابداری باید حداقل دو ردیف داشته باشد.' };
    }
    const d = jLines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
    const c = jLines.reduce((s, l) => s + (Number(l.credit) || 0), 0);
    if (d <= 0 || Math.round(d) !== Math.round(c)) {
      return { ok: false, error: 'جمع بدهکار و بستانکار سند حسابداری برابر نیست.' };
    }
  }
  return { ok: true };
}

function withStep(
  steps: CommitStepView[],
  id: CommitStepId,
  status: CommitStepStatus,
  detail?: string
): CommitStepView[] {
  return steps.map((s) =>
    s.id === id
      ? {
          ...s,
          status,
          detail: detail !== undefined ? detail : s.detail,
        }
      : s
  );
}

/**
 * Executes the real server-authoritative 8-step commit pipeline with zero fake timers.
 * - `checkStatusFirst`: MUST be true when retrying after a lost response so we check
 *   SQL Server BEFORE sending the commit request a second time.
 */
export async function runDocumentCommitPipeline(params: {
  payload: DocumentCommitPayload;
  transport: DocumentCommitTransport;
  checkStatusFirst?: boolean;
  onStateChange: (state: DocumentCommitUiState) => void;
}): Promise<DocumentCommitUiState> {
  const { payload, transport, checkStatusFirst = false, onStateChange } = params;
  let steps = createInitialStepsView();

  // Step 1: Real client-side validation
  steps = withStep(steps, 'validate', 'in_progress', 'در حال بررسی اقلام، طرف‌حساب و تراز سند...');
  onStateChange({
    operationId: payload.operationId,
    outcome: 'running',
    numbersFinalized: false,
    steps,
  });

  const valid = validatePayloadClientSide(payload);
  if (!valid.ok) {
    steps = withStep(steps, 'validate', 'failed', valid.error);
    const failState: DocumentCommitUiState = {
      operationId: payload.operationId,
      outcome: 'validation_failed',
      numbersFinalized: false,
      steps,
      error: valid.error,
    };
    onStateChange(failState);
    return failState;
  }

  steps = withStep(steps, 'validate', 'succeeded', 'بررسی اولیه با موفقیت انجام شد.');
  steps = withStep(steps, 'send_to_server', 'in_progress', 'در حال بررسی وضعیت سرور و SQL Server...');
  onStateChange({
    operationId: payload.operationId,
    outcome: 'running',
    numbersFinalized: false,
    steps,
  });

  // Check real server + SQL Server health
  let health = { serverUp: false, dbConnected: false };
  try {
    health = await transport.checkHealth();
  } catch {
    health = { serverUp: false, dbConnected: false };
  }

  // Offline branch: enqueue persistently & display honest «در صف ارسال»
  if (!health.serverUp || !health.dbConnected) {
    const queued = await transport.enqueueOffline(payload);
    const reasonText = !health.serverUp
      ? 'در صف ارسال — ارتباط با سرور برقرار نیست (هنوز در SQL ذخیره نشده).'
      : 'در صف ارسال — سرور در دسترس است اما SQL Server قطع است (هنوز در SQL ذخیره نشده).';
    const offlineSteps = steps.map((s) =>
      s.id === 'validate'
        ? { ...s, status: 'succeeded' as const }
        : {
            ...s,
            status: 'queued' as const,
            detail:
              s.id === 'allocate_number'
                ? `شماره موقت محلی: ${queued.tempNumber} (نهایی نیست)`
                : s.id === 'send_to_server'
                  ? reasonText
                  : 'در صف ارسال پس از اتصال به SQL Server',
          }
    );
    const queuedState: DocumentCommitUiState = {
      operationId: payload.operationId,
      outcome: 'queued_offline',
      numbersFinalized: false,
      tempNumber: queued.tempNumber,
      steps: offlineSteps,
      error: reasonText,
    };
    onStateChange(queuedState);
    return queuedState;
  }

  // Before retrying a lost response, ALWAYS check status of the SAME operationId first!
  let checkedBeforeRetry = false;
  if (checkStatusFirst) {
    checkedBeforeRetry = true;
    steps = withStep(
      steps,
      'send_to_server',
      'in_progress',
      'در حال بررسی وضعیت قبلی همین شناسه در SQL Server پیش از ارسال دوباره...'
    );
    onStateChange({
      operationId: payload.operationId,
      outcome: 'running',
      numbersFinalized: false,
      steps,
      checkedBeforeRetry: true,
    });
    try {
      const existing = await transport.checkStatus(payload.operationId);
      if (existing.found && existing.result?.ok && existing.result.verified) {
        const recoveredState: DocumentCommitUiState = {
          operationId: payload.operationId,
          outcome: 'duplicate',
          numbersFinalized: true,
          steps: existing.result.steps ?? steps,
          verified: existing.result.verified,
          checkedBeforeRetry: true,
        };
        onStateChange(recoveredState);
        return recoveredState;
      }
    } catch {
      const lostAgain: DocumentCommitUiState = {
        operationId: payload.operationId,
        outcome: 'response_lost',
        numbersFinalized: false,
        steps: withStep(
          steps,
          'send_to_server',
          'failed',
          'پاسخ بررسی وضعیت از سرور دریافت نشد. تا دریافت پاسخ، از ثبت سند جدید خودداری کنید.'
        ),
        error: 'پاسخ بررسی وضعیت از سرور دریافت نشد.',
        checkedBeforeRetry: true,
      };
      onStateChange(lostAgain);
      return lostAgain;
    }
  }

  // Send commit request to server (single atomic SQL Transaction)
  steps = withStep(steps, 'send_to_server', 'in_progress', 'در حال ارسال و اجرای تراکنش یکپارچه در SQL Server...');
  onStateChange({
    operationId: payload.operationId,
    outcome: 'running',
    numbersFinalized: false,
    steps,
    checkedBeforeRetry,
  });

  let resp: { httpStatus: number; body: ServerCommitResponse };
  try {
    resp = await transport.sendCommit(payload);
  } catch {
    // Lost response mid-flight -> NEVER assume failed or retry blindly without checking status first!
    const lostState: DocumentCommitUiState = {
      operationId: payload.operationId,
      outcome: 'response_lost',
      numbersFinalized: false,
      steps: withStep(
        steps,
        'send_to_server',
        'failed',
        'پاسخ از سرور دریافت نشد. پیش از ارسال دوباره، دکمه «بررسی وضعیت و ادامه» را بزنید تا از ثبت تکراری جلوگیری شود.'
      ),
      error: 'پاسخ از سرور دریافت نشد؛ ممکن است سند در SQL ذخیره شده باشد. ابتدا وضعیت همین شناسه بررسی می‌شود.',
      errorCode: 'RESPONSE_LOST',
      checkedBeforeRetry,
    };
    onStateChange(lostState);
    return lostState;
  }

  // Server responded with authoritative real step statuses
  const body = resp.body;
  const serverSteps: CommitStepView[] =
    Array.isArray(body.steps) && body.steps.length === 8
      ? body.steps
      : withStep(steps, 'send_to_server', body.ok ? 'succeeded' : 'failed', body.error);

  if (body.ok && body.numbersFinalized && body.verified?.verifiedFromSql) {
    const okState: DocumentCommitUiState = {
      operationId: payload.operationId,
      outcome: body.status === 'duplicate' ? 'duplicate' : 'committed',
      numbersFinalized: true,
      steps: serverSteps,
      verified: body.verified,
      checkedBeforeRetry,
    };
    onStateChange(okState);
    return okState;
  }

  // Server failed / rolled back transaction (or refused client/auth)
  const failedState: DocumentCommitUiState = {
    operationId: payload.operationId,
    outcome: body.rolledBack ? 'rolled_back' : 'validation_failed',
    numbersFinalized: false,
    steps: serverSteps,
    error: body.error || 'ثبت سند توسط سرور انجام نشد.',
    errorCode: body.errorCode,
    structuredError: body.structuredError,
    checkedBeforeRetry,
  };
  onStateChange(failedState);
  return failedState;
}

export function createBrowserDocumentCommitTransport(
  offlineCoordinator?: OfflineSyncCoordinator
): DocumentCommitTransport {
  const clientId = getOrCreateClientId();
  return {
    async checkHealth() {
      const resp = await fetch('/api/health', { cache: 'no-store' });
      if (!resp.ok) return { serverUp: false, dbConnected: false };
      const data = (await resp.json()) as { serverUp?: boolean; dbConnected?: boolean };
      return {
        serverUp: Boolean(data.serverUp),
        dbConnected: Boolean(data.dbConnected),
      };
    },
    async checkStatus(operationId: string) {
      const resp = await fetch(
        `/api/documents/commit-status/${encodeURIComponent(operationId)}`,
        {
          method: 'GET',
          credentials: 'include',
          headers: getAuthHeaders(),
        }
      );
      if (!resp.ok) {
        throw new Error('وضعیت سند از سرور دریافت نشد.');
      }
      return (await resp.json()) as {
        found: boolean;
        status: 'committed' | 'not_found';
        result?: ServerCommitResponse;
      };
    },
    async sendCommit(payload: DocumentCommitPayload) {
      const resp = await fetch('/api/documents/commit', {
        method: 'POST',
        credentials: 'include',
        headers: {
          ...getAuthHeaders(),
          'x-mizan-client-id': clientId,
        },
        body: JSON.stringify({
          ...payload,
          clientId,
        }),
      });
      const body = (await resp.json()) as ServerCommitResponse;
      return { httpStatus: resp.status, body };
    },
    async enqueueOffline(payload: DocumentCommitPayload) {
      if (!offlineCoordinator) {
        throw new Error('صف آفلاین در دسترس نیست.');
      }
      const opType: QueueableOpType =
        payload.docType === 'sale_invoice' || payload.docType === 'purchase_invoice'
          ? 'invoice_create'
          : 'contact_upsert';
      const queued = await offlineCoordinator.enqueue(
        opType,
        {
          type: payload.docType === 'purchase_invoice' ? 'purchase' : 'sale',
          date: payload.date,
          contactId: payload.contactId,
          branchId: payload.branchId,
          warehouseId: payload.warehouseId,
          discount: payload.discount,
          taxPercent: payload.taxPercent,
          paidAmount: payload.paidAmount,
          paymentMethod: payload.paymentMethod,
          notes: payload.notes,
          items: payload.items,
          journalLines: payload.journalLines,
        },
        { existingOperationId: payload.operationId }
      );
      return { tempNumber: queued.tempNumber, operationId: queued.operationId };
    },
  };
}
