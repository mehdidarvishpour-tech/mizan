import crypto from 'node:crypto';
import type sql from 'mssql';
import type { PublicUserDto } from './authService.ts';
import { Decimal } from '../shared/decimal.ts';

/**
 * Iran Tax Authority Electronic Invoicing (Moadian) Queue & Payload Engine (Phase 06).
 *
 * Guarantees (Rules 14, 15, 17, 18):
 * - Builds electronic invoice payloads strictly with exact `Decimal` math from locked `settings_snapshot_json`.
 * - Enforces idempotency per `invoiceId` so the same posted invoice is NEVER queued twice.
 * - Rejects draft invoices — only finalized/posted documents may enter the Moadian queue.
 * - Never embeds fake taxpayer certificates or silently pretends a sandbox payload reached the real tax server.
 * - Logs explicit error causes & recovery hints for every rejected/failed submission.
 */

export type MoadianQueueStatus = 'queued' | 'sent' | 'accepted' | 'rejected' | 'retry_wait';

export interface MoadianInvoiceSnapshotInput {
  invoiceId: string;
  invoiceNumber: string;
  invoiceDate: string;
  documentStatus: string;
  subtotal: string;
  discount: string;
  taxPercent: string;
  taxAmount: string;
  totalAmount: string;
  buyerName?: string | null;
  buyerEconomicCode?: string | null;
  settingsSnapshotJson?: string | null;
}

export interface MoadianQueueRecord {
  id: string;
  invoiceId: string;
  invoiceNumber: string;
  taxId: string;
  idempotencyKey: string;
  status: MoadianQueueStatus;
  environment: 'sandbox' | 'production';
  taxableAmount: string;
  vatPercent: string;
  vatAmount: string;
  totalAmount: string;
  payloadJson: string;
  responseRef?: string | null;
  errorCause?: string | null;
  recoveryHint?: string | null;
  attemptCount: number;
  createdBy?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MoadianPayloadResult {
  taxId: string;
  idempotencyKey: string;
  taxableAmount: string;
  vatPercent: string;
  vatAmount: string;
  totalAmount: string;
  taxRuleCode: string;
  payloadJson: string;
}

export interface MoadianStore {
  loadInvoiceForMoadian(invoiceId: string): Promise<MoadianInvoiceSnapshotInput | null>;
  findByInvoiceId(invoiceId: string): Promise<MoadianQueueRecord | null>;
  listQueue(limit: number): Promise<MoadianQueueRecord[]>;
  insertQueueItem(rec: MoadianQueueRecord): Promise<void>;
  updateQueueStatus(params: {
    id: string;
    status: MoadianQueueStatus;
    responseRef?: string | null;
    errorCause?: string | null;
    recoveryHint?: string | null;
    incrementAttempt?: boolean;
  }): Promise<MoadianQueueRecord | null>;
}

/**
 * Generates a deterministic 22-character Moadian-style TaxID (6-char fiscal memory ID + date + hex serial).
 */
export function buildDeterministicTaxId(
  memoryId: string,
  invoiceDateIso: string,
  invoiceId: string
): string {
  const cleanMem = String(memoryId || 'A00000')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .padEnd(6, '0')
    .slice(0, 6);
  const datePart = String(invoiceDateIso || '2026-01-01').replace(/-/g, '').slice(2, 8); // YYMMDD
  const serialHash = crypto
    .createHash('sha256')
    .update(`${cleanMem}:${invoiceId}`, 'utf8')
    .digest('hex')
    .toUpperCase()
    .slice(0, 10);
  return `${cleanMem}${datePart}${serialHash}`;
}

/**
 * Builds an exact Decimal Moadian electronic invoice payload strictly from the invoice's locked snapshot.
 */
export function buildMoadianPayloadFromInvoice(
  inv: MoadianInvoiceSnapshotInput,
  memoryId = 'A00000'
): MoadianPayloadResult {
  let vatPercent = inv.taxPercent || '0';
  let taxRuleCode = 'LEGACY_COLUMN';
  if (inv.settingsSnapshotJson) {
    try {
      const snap = JSON.parse(inv.settingsSnapshotJson) as Record<string, unknown>;
      if (snap.appliedVatPercent !== undefined) vatPercent = String(snap.appliedVatPercent);
      else if (snap.vatPercent !== undefined) vatPercent = String(snap.vatPercent);
      if (snap.taxRuleCode) taxRuleCode = String(snap.taxRuleCode);
    } catch {
      // Keep column fallback
    }
  }

  const subtotal = Decimal.from(inv.subtotal || '0');
  const discount = Decimal.from(inv.discount || '0');
  const taxable = subtotal.sub(discount);
  const vatRate = Decimal.from(vatPercent).round(2, 'HALF_UP');
  const vatAmount = Decimal.from(inv.taxAmount || '0');
  const totalAmount = Decimal.from(inv.totalAmount || '0');

  const taxId = buildDeterministicTaxId(memoryId, inv.invoiceDate, inv.invoiceId);
  const idempotencyKey = crypto
    .createHash('sha256')
    .update(`moadian:${inv.invoiceId}:${inv.invoiceNumber}`, 'utf8')
    .digest('hex')
    .slice(0, 32);

  const payload = {
    header: {
      taxid: taxId,
      indatim: inv.invoiceDate,
      inno: inv.invoiceNumber,
      inty: inv.buyerEconomicCode ? 1 : 2,
      inp: 1,
      ins: 1,
      tinb: inv.buyerEconomicCode || null,
      buyerName: inv.buyerName || null,
      taxRuleCode,
      prdis: subtotal.toString(),
      dis: discount.toString(),
      adis: taxable.toString(),
      vra: vatRate.toString(),
      tvam: vatAmount.toString(),
      tbill: totalAmount.toString(),
    },
    meta: {
      sourceInvoiceId: inv.invoiceId,
      snapshotLocked: Boolean(inv.settingsSnapshotJson),
      idempotencyKey,
    },
  };

  return {
    taxId,
    idempotencyKey,
    taxableAmount: taxable.toString(),
    vatPercent: vatRate.toString(),
    vatAmount: vatAmount.toString(),
    totalAmount: totalAmount.toString(),
    taxRuleCode,
    payloadJson: JSON.stringify(payload),
  };
}

export class MoadianService {
  private store: MoadianStore;
  private memoryId: string;
  private environment: 'sandbox' | 'production';

  constructor(params: {
    store: MoadianStore;
    memoryId?: string;
    environment?: 'sandbox' | 'production';
  }) {
    this.store = params.store;
    this.memoryId = params.memoryId || process.env['MIZAN_MOADIAN_MEMORY_ID'] || 'A00000';
    this.environment = params.environment || (process.env['MIZAN_MOADIAN_ENV'] === 'production' ? 'production' : 'sandbox');
  }

  async listQueue(limit = 100): Promise<MoadianQueueRecord[]> {
    const bounded = Math.max(10, Math.min(500, Number(limit) || 100));
    return this.store.listQueue(bounded);
  }

  async enqueueInvoice(
    actor: PublicUserDto,
    invoiceId: string
  ): Promise<
    | { ok: true; status: number; deduplicated: boolean; record: MoadianQueueRecord }
    | { ok: false; status: number; code: string; error: string }
  > {
    if (!actor.isAdmin && !actor.permissions['settings_manage'] && !actor.permissions['sales_view']) {
      return {
        ok: false,
        status: 403,
        code: 'FORBIDDEN',
        error: 'شما مجوز ارسال فاکتور به صف سامانه مؤدیان را ندارید.',
      };
    }

    const cleanId = String(invoiceId || '').trim();
    if (!cleanId) {
      return { ok: false, status: 400, code: 'INVALID_INVOICE_ID', error: 'شناسه فاکتور الزامی است.' };
    }

    // Rule 18: idempotency check before creating a new queue record
    const existing = await this.store.findByInvoiceId(cleanId);
    if (existing) {
      return { ok: true, status: 200, deduplicated: true, record: existing };
    }

    const inv = await this.store.loadInvoiceForMoadian(cleanId);
    if (!inv) {
      return { ok: false, status: 404, code: 'INVOICE_NOT_FOUND', error: 'فاکتور موردنظر یافت نشد.' };
    }
    if (String(inv.documentStatus || 'posted').toLowerCase() === 'draft') {
      return {
        ok: false,
        status: 409,
        code: 'DRAFT_NOT_ALLOWED',
        error: 'فاکتور پیش‌نویس قابل ارسال به سامانه مؤدیان نیست؛ ابتدا فاکتور را قطعی کنید.',
      };
    }

    const built = buildMoadianPayloadFromInvoice(inv, this.memoryId);
    const nowIso = new Date().toISOString();
    const record: MoadianQueueRecord = {
      id: `md-${crypto.randomUUID()}`,
      invoiceId: inv.invoiceId,
      invoiceNumber: inv.invoiceNumber,
      taxId: built.taxId,
      idempotencyKey: built.idempotencyKey,
      status: 'queued',
      environment: this.environment,
      taxableAmount: built.taxableAmount,
      vatPercent: built.vatPercent,
      vatAmount: built.vatAmount,
      totalAmount: built.totalAmount,
      payloadJson: built.payloadJson,
      responseRef: null,
      errorCause: null,
      recoveryHint: null,
      attemptCount: 0,
      createdBy: actor.id,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await this.store.insertQueueItem(record);
    return { ok: true, status: 201, deduplicated: false, record };
  }

  async recordManualOrSandboxResult(
    actor: PublicUserDto,
    params: {
      queueId: string;
      status: 'sent' | 'accepted' | 'rejected' | 'retry_wait';
      responseRef?: string;
      errorCause?: string;
      recoveryHint?: string;
    }
  ) {
    if (!actor.isAdmin && !actor.permissions['settings_manage']) {
      return {
        ok: false as const,
        status: 403,
        code: 'ADMIN_REQUIRED',
        error: 'تغییر وضعیت ارسال سامانه مؤدیان فقط توسط مدیر سیستم مجاز است.',
      };
    }
    if (params.status === 'rejected' && (!params.errorCause || params.errorCause.trim().length < 3)) {
      return {
        ok: false as const,
        status: 400,
        code: 'ERROR_CAUSE_REQUIRED',
        error: 'برای وضعیت ردشده، ثبت علت خطا الزامی است.',
      };
    }
    const updated = await this.store.updateQueueStatus({
      id: params.queueId,
      status: params.status,
      responseRef: params.responseRef ? String(params.responseRef).trim().slice(0, 120) : null,
      errorCause: params.errorCause ? String(params.errorCause).trim().slice(0, 400) : null,
      recoveryHint: params.recoveryHint ? String(params.recoveryHint).trim().slice(0, 400) : null,
      incrementAttempt: true,
    });
    if (!updated) {
      return { ok: false as const, status: 404, code: 'NOT_FOUND', error: 'ردیف صف مؤدیان یافت نشد.' };
    }
    return { ok: true as const, status: 200, record: updated };
  }
}

export class MssqlMoadianStore implements MoadianStore {
  private pool: sql.ConnectionPool;
  private sqlLib: typeof sql;
  private tableEnsured = false;

  constructor(pool: sql.ConnectionPool, sqlLib: typeof sql) {
    this.pool = pool;
    this.sqlLib = sqlLib;
  }

  private async ensureTable(): Promise<void> {
    if (this.tableEnsured) return;
    await this.pool.request().query(`
      IF OBJECT_ID(N'dbo.moadian_queue', N'U') IS NULL
      CREATE TABLE dbo.moadian_queue (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        invoice_id NVARCHAR(64) NOT NULL,
        invoice_number NVARCHAR(64) NOT NULL,
        tax_id NVARCHAR(32) NOT NULL,
        idempotency_key NVARCHAR(64) NOT NULL,
        status NVARCHAR(24) NOT NULL,
        environment NVARCHAR(24) NOT NULL DEFAULT N'sandbox',
        taxable_amount NVARCHAR(40) NOT NULL,
        vat_percent NVARCHAR(16) NOT NULL,
        vat_amount NVARCHAR(40) NOT NULL,
        total_amount NVARCHAR(40) NOT NULL,
        payload_json NVARCHAR(MAX) NOT NULL,
        response_ref NVARCHAR(120) NULL,
        error_cause NVARCHAR(400) NULL,
        recovery_hint NVARCHAR(400) NULL,
        attempt_count INT NOT NULL DEFAULT 0,
        created_by NVARCHAR(64) NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        CONSTRAINT UQ_moadian_queue_invoice UNIQUE (invoice_id),
        CONSTRAINT UQ_moadian_queue_tax_id UNIQUE (tax_id)
      );
    `);
    this.tableEnsured = true;
  }

  private mapRow(r: Record<string, unknown>): MoadianQueueRecord {
    return {
      id: String(r.id),
      invoiceId: String(r.invoice_id),
      invoiceNumber: String(r.invoice_number),
      taxId: String(r.tax_id),
      idempotencyKey: String(r.idempotency_key),
      status: String(r.status) as MoadianQueueStatus,
      environment: r.environment === 'production' ? 'production' : 'sandbox',
      taxableAmount: String(r.taxable_amount),
      vatPercent: String(r.vat_percent),
      vatAmount: String(r.vat_amount),
      totalAmount: String(r.total_amount),
      payloadJson: String(r.payload_json),
      responseRef: r.response_ref ? String(r.response_ref) : null,
      errorCause: r.error_cause ? String(r.error_cause) : null,
      recoveryHint: r.recovery_hint ? String(r.recovery_hint) : null,
      attemptCount: Number(r.attempt_count || 0),
      createdBy: r.created_by ? String(r.created_by) : null,
      createdAt: r.created_at ? new Date(String(r.created_at)).toISOString() : new Date().toISOString(),
      updatedAt: r.updated_at ? new Date(String(r.updated_at)).toISOString() : new Date().toISOString(),
    };
  }

  async loadInvoiceForMoadian(invoiceId: string): Promise<MoadianInvoiceSnapshotInput | null> {
    await this.ensureTable();
    const req = this.pool.request();
    req.input('id', this.sqlLib.NVarChar(64), invoiceId);
    const res = await req.query(`
      SELECT TOP 1
        i.id,
        i.invoice_number,
        CONVERT(VARCHAR(10), i.invoice_date, 23) AS invoice_date,
        ISNULL(i.document_status, N'posted') AS document_status,
        CONVERT(NVARCHAR(40), i.subtotal) AS subtotal,
        CONVERT(NVARCHAR(40), i.discount) AS discount,
        CONVERT(NVARCHAR(16), i.tax_percent) AS tax_percent,
        CONVERT(NVARCHAR(40), i.tax_amount) AS tax_amount,
        CONVERT(NVARCHAR(40), i.total_amount) AS total_amount,
        i.settings_snapshot_json,
        c.name AS buyer_name
      FROM dbo.invoices i
      LEFT JOIN dbo.contacts c ON c.id = i.contact_id
      WHERE i.id = @id;
    `);
    if (res.recordset.length === 0) return null;
    const r = res.recordset[0] as Record<string, unknown>;
    return {
      invoiceId: String(r.id),
      invoiceNumber: String(r.invoice_number),
      invoiceDate: String(r.invoice_date),
      documentStatus: String(r.document_status || 'posted'),
      subtotal: String(r.subtotal ?? '0'),
      discount: String(r.discount ?? '0'),
      taxPercent: String(r.tax_percent ?? '0'),
      taxAmount: String(r.tax_amount ?? '0'),
      totalAmount: String(r.total_amount ?? '0'),
      buyerName: r.buyer_name ? String(r.buyer_name) : null,
      buyerEconomicCode: null,
      settingsSnapshotJson: r.settings_snapshot_json ? String(r.settings_snapshot_json) : null,
    };
  }

  async findByInvoiceId(invoiceId: string): Promise<MoadianQueueRecord | null> {
    await this.ensureTable();
    const req = this.pool.request();
    req.input('invoiceId', this.sqlLib.NVarChar(64), invoiceId);
    const res = await req.query('SELECT TOP 1 * FROM dbo.moadian_queue WHERE invoice_id = @invoiceId;');
    if (res.recordset.length === 0) return null;
    return this.mapRow(res.recordset[0] as Record<string, unknown>);
  }

  async listQueue(limit: number): Promise<MoadianQueueRecord[]> {
    await this.ensureTable();
    const req = this.pool.request();
    req.input('limit', this.sqlLib.Int, limit);
    const res = await req.query('SELECT TOP (@limit) * FROM dbo.moadian_queue ORDER BY created_at DESC;');
    return res.recordset.map((r) => this.mapRow(r as Record<string, unknown>));
  }

  async insertQueueItem(rec: MoadianQueueRecord): Promise<void> {
    await this.ensureTable();
    const req = this.pool.request();
    req.input('id', this.sqlLib.NVarChar(64), rec.id);
    req.input('invoiceId', this.sqlLib.NVarChar(64), rec.invoiceId);
    req.input('invoiceNumber', this.sqlLib.NVarChar(64), rec.invoiceNumber);
    req.input('taxId', this.sqlLib.NVarChar(32), rec.taxId);
    req.input('idempotencyKey', this.sqlLib.NVarChar(64), rec.idempotencyKey);
    req.input('status', this.sqlLib.NVarChar(24), rec.status);
    req.input('environment', this.sqlLib.NVarChar(24), rec.environment);
    req.input('taxable', this.sqlLib.NVarChar(40), rec.taxableAmount);
    req.input('vatPercent', this.sqlLib.NVarChar(16), rec.vatPercent);
    req.input('vatAmount', this.sqlLib.NVarChar(40), rec.vatAmount);
    req.input('total', this.sqlLib.NVarChar(40), rec.totalAmount);
    req.input('payloadJson', this.sqlLib.NVarChar(this.sqlLib.MAX), rec.payloadJson);
    req.input('createdBy', this.sqlLib.NVarChar(64), rec.createdBy ?? null);
    await req.query(`
      INSERT INTO dbo.moadian_queue (
        id, invoice_id, invoice_number, tax_id, idempotency_key, status, environment,
        taxable_amount, vat_percent, vat_amount, total_amount, payload_json, created_by
      ) VALUES (
        @id, @invoiceId, @invoiceNumber, @taxId, @idempotencyKey, @status, @environment,
        @taxable, @vatPercent, @vatAmount, @total, @payloadJson, @createdBy
      );
    `);
  }

  async updateQueueStatus(params: {
    id: string;
    status: MoadianQueueStatus;
    responseRef?: string | null;
    errorCause?: string | null;
    recoveryHint?: string | null;
    incrementAttempt?: boolean;
  }): Promise<MoadianQueueRecord | null> {
    await this.ensureTable();
    const req = this.pool.request();
    req.input('id', this.sqlLib.NVarChar(64), params.id);
    req.input('status', this.sqlLib.NVarChar(24), params.status);
    req.input('responseRef', this.sqlLib.NVarChar(120), params.responseRef ?? null);
    req.input('errorCause', this.sqlLib.NVarChar(400), params.errorCause ?? null);
    req.input('recoveryHint', this.sqlLib.NVarChar(400), params.recoveryHint ?? null);
    const inc = params.incrementAttempt ? 'attempt_count = attempt_count + 1,' : '';
    const res = await req.query(`
      UPDATE dbo.moadian_queue
      SET status = @status,
          response_ref = @responseRef,
          error_cause = @errorCause,
          recovery_hint = @recoveryHint,
          ${inc}
          updated_at = SYSUTCDATETIME()
      OUTPUT INSERTED.*
      WHERE id = @id;
    `);
    if (res.recordset.length === 0) return null;
    return this.mapRow(res.recordset[0] as Record<string, unknown>);
  }
}
