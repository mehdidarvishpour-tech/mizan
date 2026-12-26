import crypto from 'node:crypto';
import type sql from 'mssql';
import type { PublicUserDto } from './authService.ts';
import {
  Decimal,
  calculateExactInvoiceTotals,
  sumDecimals,
} from '../shared/decimal.ts';
import {
  checkFiscalPeriodInTx,
  loadActiveTaxRulesInTx,
  resolveAndSnapshotTaxContext,
  toIsoDateOnly,
} from './documentSettingsSnapshot.ts';

export type OfflineAllowedOpType =
  | 'invoice_create'
  | 'invoice_update'
  | 'invoice_void'
  | 'product_upsert'
  | 'contact_upsert';

export type OnlineOnlyOpType =
  | 'user_manage'
  | 'settings_update'
  | 'backup_restore';

export type SyncOpType = OfflineAllowedOpType | OnlineOnlyOpType;

export const ONLINE_ONLY_OPS = new Set<string>([
  'user_manage',
  'settings_update',
  'backup_restore',
]);

export interface SyncOperationInput {
  operationId: string;
  clientId: string;
  opType: string;
  tempNumber?: string;
  payload: Record<string, unknown>;
  clientCreatedAt?: string;
}

export interface SyncOperationReceipt {
  operationId: string;
  status: 'committed' | 'duplicate' | 'rejected';
  tempNumber?: string;
  officialNumber?: string;
  entityType?: string;
  entityId?: string;
  committedAt: string;
  error?: string;
  errorCode?: string;
  rowVersionHex?: string;
}

export interface SyncCatalogSnapshot {
  products: Array<{
    id: string;
    sku: string;
    barcode?: string;
    name: string;
    category: string;
    unit: string;
    purchasePrice: number;
    salePrice: number;
    stock: number;
    minStock: number;
    rowVersionHex: string;
  }>;
  contacts: Array<{
    id: string;
    code: string;
    fullName: string;
    contactType: string;
    phone?: string;
    mobile?: string;
    rowVersionHex: string;
  }>;
  fetchedAt: string;
}

export interface SyncDataStore {
  processOperationTransactional(
    actor: PublicUserDto,
    input: SyncOperationInput
  ): Promise<SyncOperationReceipt>;
  logRejectedDeletion(input: {
    operationId: string;
    clientId: string;
    tempNumber?: string;
    opType: string;
    rejectionReason?: string;
    deletedByUserId: string;
  }): Promise<void>;
  loadCatalogSnapshot(): Promise<SyncCatalogSnapshot>;
}

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

export function formatOfficialDocNumber(prefix: string, seq: number): string {
  const faSeq = String(seq).replace(/\d/g, (d) => PERSIAN_DIGITS[Number(d)] ?? d);
  return `${prefix}-${faSeq}`;
}

export function validateSyncOperationInput(
  raw: Partial<SyncOperationInput>
): { ok: true; input: SyncOperationInput } | { ok: false; code: string; error: string } {
  const operationId = String(raw.operationId || '').trim();
  if (!operationId || operationId.length < 8 || operationId.length > 120) {
    return {
      ok: false,
      code: 'INVALID_OPERATION_ID',
      error: 'شناسه یکتای عملیات (operationId) نامعتبر است.',
    };
  }
  const clientId = String(raw.clientId || '').trim();
  if (!clientId || clientId.length < 4 || clientId.length > 100) {
    return {
      ok: false,
      code: 'INVALID_CLIENT_ID',
      error: 'شناسه کلاینت ارسال‌کننده نامعتبر است.',
    };
  }
  const opType = String(raw.opType || '').trim();
  if (ONLINE_ONLY_OPS.has(opType)) {
    return {
      ok: false,
      code: 'ONLINE_ONLY_OPERATION',
      error: 'این عملیات (مدیریت کاربران، تنظیمات یا پشتیبان‌گیری) فقط در حالت آنلاین مجاز است.',
    };
  }
  const allowed: Set<string> = new Set([
    'invoice_create',
    'invoice_update',
    'invoice_void',
    'product_upsert',
    'contact_upsert',
  ]);
  if (!allowed.has(opType)) {
    return {
      ok: false,
      code: 'UNSUPPORTED_OP_TYPE',
      error: `نوع عملیات «${opType}» پشتیبانی نمی‌شود.`,
    };
  }
  if (!raw.payload || typeof raw.payload !== 'object' || Array.isArray(raw.payload)) {
    return {
      ok: false,
      code: 'INVALID_PAYLOAD',
      error: 'بدنه داده عملیات نامعتبر است.',
    };
  }
  return {
    ok: true,
    input: {
      operationId,
      clientId,
      opType,
      tempNumber: raw.tempNumber ? String(raw.tempNumber).trim().slice(0, 80) : undefined,
      payload: raw.payload,
      clientCreatedAt: raw.clientCreatedAt ? String(raw.clientCreatedAt) : undefined,
    },
  };
}

export class SyncQueueProcessor {
  private store: SyncDataStore;

  constructor(store: SyncDataStore) {
    this.store = store;
  }

  async processOne(
    actor: PublicUserDto,
    raw: Partial<SyncOperationInput>
  ): Promise<SyncOperationReceipt> {
    const validated = validateSyncOperationInput(raw);
    if (!validated.ok) {
      return {
        operationId: String(raw.operationId || ''),
        status: 'rejected',
        tempNumber: raw.tempNumber ? String(raw.tempNumber) : undefined,
        committedAt: new Date().toISOString(),
        errorCode: validated.code,
        error: validated.error,
      };
    }
    return this.store.processOperationTransactional(actor, validated.input);
  }

  async processBatch(
    actor: PublicUserDto,
    operations: Array<Partial<SyncOperationInput>>
  ): Promise<SyncOperationReceipt[]> {
    const receipts: SyncOperationReceipt[] = [];
    for (const op of operations.slice(0, 100)) {
      receipts.push(await this.processOne(actor, op));
    }
    return receipts;
  }

  async deleteRejectedWithAudit(
    actor: PublicUserDto,
    input: {
      operationId: string;
      clientId: string;
      tempNumber?: string;
      opType: string;
      rejectionReason?: string;
    }
  ): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
    if (!actor.isAdmin) {
      return {
        ok: false,
        status: 403,
        error: 'حذف مورد ردشده از صف آفلاین فقط با مجوز مدیر سیستم مجاز است.',
      };
    }
    if (!input.operationId || !input.clientId) {
      return {
        ok: false,
        status: 400,
        error: 'شناسه عملیات و شناسه کلاینت برای ثبت گزارش حذف الزامی هستند.',
      };
    }
    await this.store.logRejectedDeletion({
      operationId: input.operationId.slice(0, 120),
      clientId: input.clientId.slice(0, 100),
      tempNumber: input.tempNumber?.slice(0, 80),
      opType: String(input.opType || 'unknown').slice(0, 40),
      rejectionReason: input.rejectionReason?.slice(0, 500),
      deletedByUserId: actor.id,
    });
    return { ok: true };
  }

  async getCatalogSnapshot(): Promise<SyncCatalogSnapshot> {
    return this.store.loadCatalogSnapshot();
  }
}

function bufferToHex(val: unknown): string {
  if (Buffer.isBuffer(val)) return val.toString('hex');
  if (typeof val === 'string') return val.replace(/^0x/i, '');
  return '';
}

function safeMoneyDecimal(raw: unknown): Decimal {
  if (raw === null || raw === undefined || String(raw).trim() === '') {
    return Decimal.ZERO;
  }
  try {
    const d = Decimal.from(raw as string | number | bigint).round(0, 'HALF_UP');
    return d.isNegative() ? Decimal.ZERO : d;
  } catch {
    return Decimal.ZERO;
  }
}

function safeMoneyInt(raw: unknown): number {
  return Number(safeMoneyDecimal(raw).toSQLDecimal19_0());
}

function safeQtyDecimal(raw: unknown): Decimal {
  if (raw === null || raw === undefined || String(raw).trim() === '') {
    return Decimal.ZERO;
  }
  try {
    const d = Decimal.from(raw as string | number | bigint).round(4, 'HALF_UP');
    return d.isPositive() ? d : Decimal.ZERO;
  } catch {
    return Decimal.ZERO;
  }
}

/**
 * Pure exact Decimal calculation helper for synced offline invoices (Rule 15).
 */
export function computeExactSyncInvoiceTotals(params: {
  items: Array<{
    quantity: string | number;
    unitPrice: string | number;
    lineDiscount?: string | number;
  }>;
  orderDiscount?: string | number;
  taxPercent?: string | number;
  paidAmount?: string | number;
}) {
  const normalizedItems = params.items.map((it) => {
    const qty = Decimal.from(it.quantity).round(4, 'HALF_UP');
    const unitPrice = Decimal.from(it.unitPrice).round(0, 'HALF_UP');
    const gross = qty.mul(unitPrice).round(0, 'HALF_UP');
    const disc = safeMoneyDecimal(it.lineDiscount);
    return {
      quantity: qty.toSQLDecimal19_4(),
      unitPrice: unitPrice.toSQLDecimal19_0(),
      lineDiscount: (disc.gt(gross) ? gross : disc).toSQLDecimal19_0(),
    };
  });

  const netAfterLine = sumDecimals(
    normalizedItems.map((it) =>
      Decimal.from(it.quantity).mul(it.unitPrice).round(0, 'HALF_UP').sub(it.lineDiscount)
    )
  );
  const rawOrderDisc = safeMoneyDecimal(params.orderDiscount);
  const orderDisc = rawOrderDisc.gt(netAfterLine) ? netAfterLine : rawOrderDisc;

  const exact = calculateExactInvoiceTotals({
    items: normalizedItems,
    orderDiscount: orderDisc.toSQLDecimal19_0(),
    taxPercent: params.taxPercent ?? '0',
    paidAmount: safeMoneyDecimal(params.paidAmount).toSQLDecimal19_0(),
    roundingMode: 'HALF_UP',
  });
  const clampedPaid = Decimal.from(exact.paidAmount).gt(exact.totalAmount)
    ? exact.totalAmount
    : exact.paidAmount;
  return {
    ...exact,
    paidAmount: clampedPaid,
    remainingAmount: Decimal.from(exact.totalAmount).sub(clampedPaid).toSQLDecimal19_0(),
  };
}

export class MssqlSyncDataStore implements SyncDataStore {
  private pool: sql.ConnectionPool;
  private sqlLib: typeof sql;

  constructor(pool: sql.ConnectionPool, sqlLib: typeof sql) {
    this.pool = pool;
    this.sqlLib = sqlLib;
  }

  private async allocateCounterInTx(
    tx: sql.Transaction,
    counterKey: string,
    defaultPrefix: string,
    defaultStart: number
  ): Promise<string> {
    const req = new this.sqlLib.Request(tx);
    req.input('key', this.sqlLib.NVarChar(64), counterKey);
    req.input('prefix', this.sqlLib.NVarChar(16), defaultPrefix);
    req.input('start', this.sqlLib.BigInt, defaultStart);
    await req.query(`
      IF NOT EXISTS (SELECT 1 FROM dbo.document_counters WITH (UPDLOCK, HOLDLOCK) WHERE counter_key = @key)
        INSERT INTO dbo.document_counters (counter_key, prefix, next_value)
        VALUES (@key, @prefix, @start);
    `);
    const readReq = new this.sqlLib.Request(tx);
    readReq.input('key', this.sqlLib.NVarChar(64), counterKey);
    const curRes = await readReq.query(`
      SELECT prefix, next_value FROM dbo.document_counters WITH (UPDLOCK, ROWLOCK) WHERE counter_key = @key;
    `);
    const prefix = String(curRes.recordset[0]?.prefix ?? defaultPrefix);
    const seq = Number(curRes.recordset[0]?.next_value ?? defaultStart);
    const updReq = new this.sqlLib.Request(tx);
    updReq.input('key', this.sqlLib.NVarChar(64), counterKey);
    updReq.input('next', this.sqlLib.BigInt, seq + 1);
    await updReq.query(`
      UPDATE dbo.document_counters
      SET next_value = @next, updated_at = SYSUTCDATETIME()
      WHERE counter_key = @key;
    `);
    return formatOfficialDocNumber(prefix, seq);
  }

  private async recordReceiptInTx(
    tx: sql.Transaction,
    input: SyncOperationInput,
    actorId: string,
    receipt: {
      status: 'committed' | 'rejected';
      officialNumber?: string;
      entityType?: string;
      entityId?: string;
      rejectionReason?: string;
    }
  ): Promise<void> {
    const req = new this.sqlLib.Request(tx);
    req.input('operation_id', this.sqlLib.NVarChar(120), input.operationId);
    req.input('client_id', this.sqlLib.NVarChar(100), input.clientId);
    req.input('actor_user_id', this.sqlLib.NVarChar(64), actorId);
    req.input('op_type', this.sqlLib.NVarChar(40), input.opType);
    req.input('temp_number', this.sqlLib.NVarChar(80), input.tempNumber ?? null);
    req.input('official_number', this.sqlLib.NVarChar(80), receipt.officialNumber ?? null);
    req.input('entity_type', this.sqlLib.NVarChar(40), receipt.entityType ?? null);
    req.input('entity_id', this.sqlLib.NVarChar(80), receipt.entityId ?? null);
    req.input('status', this.sqlLib.NVarChar(24), receipt.status);
    req.input('rejection_reason', this.sqlLib.NVarChar(500), receipt.rejectionReason ?? null);
    await req.query(`
      INSERT INTO dbo.sync_operations (
        operation_id, client_id, actor_user_id, op_type, temp_number,
        official_number, entity_type, entity_id, status, rejection_reason
      )
      VALUES (
        @operation_id, @client_id, @actor_user_id, @op_type, @temp_number,
        @official_number, @entity_type, @entity_id, @status, @rejection_reason
      );
    `);
  }

  async processOperationTransactional(
    actor: PublicUserDto,
    input: SyncOperationInput
  ): Promise<SyncOperationReceipt> {
    const tx = new this.sqlLib.Transaction(this.pool);
    await tx.begin(this.sqlLib.ISOLATION_LEVEL.READ_COMMITTED);
    try {
      // 1. Idempotency check FIRST inside the transaction
      const dupReq = new this.sqlLib.Request(tx);
      dupReq.input('op_id', this.sqlLib.NVarChar(120), input.operationId);
      const dupRes = await dupReq.query(`
        SELECT operation_id, status, temp_number, official_number, entity_type, entity_id, rejection_reason, committed_at
        FROM dbo.sync_operations WITH (UPDLOCK, HOLDLOCK)
        WHERE operation_id = @op_id;
      `);
      if (dupRes.recordset.length > 0) {
        const row = dupRes.recordset[0] as {
          status: 'committed' | 'rejected';
          temp_number: string | null;
          official_number: string | null;
          entity_type: string | null;
          entity_id: string | null;
          rejection_reason: string | null;
          committed_at: Date;
        };
        await tx.commit();
        return {
          operationId: input.operationId,
          status: row.status === 'committed' ? 'duplicate' : 'rejected',
          tempNumber: row.temp_number ?? input.tempNumber,
          officialNumber: row.official_number ?? undefined,
          entityType: row.entity_type ?? undefined,
          entityId: row.entity_id ?? undefined,
          committedAt: new Date(row.committed_at).toISOString(),
          error: row.rejection_reason ?? undefined,
        };
      }

      if (input.opType === 'invoice_create') {
        const p = input.payload;
        const invoiceType = p.type === 'purchase' ? 'purchase' : 'sale';
        const contactId = String(p.contactId || '').trim();
        const rawItems = Array.isArray(p.items) ? (p.items as Array<Record<string, unknown>>) : [];
        if (!contactId || rawItems.length === 0) {
          await tx.rollback();
          return {
            operationId: input.operationId,
            status: 'rejected',
            tempNumber: input.tempNumber,
            committedAt: new Date().toISOString(),
            errorCode: 'INVALID_INVOICE',
            error: 'طرف‌حساب یا اقلام فاکتور نامعتبر است.',
          };
        }

        // Check fiscal period lock BEFORE accepting synced invoice (Rule 10)
        const docDateIso = toIsoDateOnly(p.date ? String(p.date) : new Date().toISOString());
        const periodCheck = await checkFiscalPeriodInTx(tx, this.sqlLib, docDateIso);
        if (!periodCheck.ok) {
          await tx.rollback();
          return {
            operationId: input.operationId,
            status: 'rejected',
            tempNumber: input.tempNumber,
            committedAt: new Date().toISOString(),
            errorCode: periodCheck.code || 'FISCAL_PERIOD_CLOSED',
            error: periodCheck.error || 'دوره مالی بسته شده و ثبت فاکتور در آن مجاز نیست.',
          };
        }

        // Verify allowNegativeStock setting from dbo.app_settings
        const settingRes = await new this.sqlLib.Request(tx).query(
          "SELECT setting_value FROM dbo.app_settings WHERE setting_key = N'allowNegativeStock'"
        );
        const allowNegativeStock =
          String(settingRes.recordset[0]?.setting_value ?? '').toLowerCase() === 'true';

        const taxRules = await loadActiveTaxRulesInTx(tx, this.sqlLib);

        // Validate & compute line totals strictly with exact Decimal arithmetic (Rule 15)
        const builtItems: Array<{
          productId: string;
          quantityExact: string;
          unitPriceExact: string;
          unitCostExact: string;
          lineDiscountExact: string;
          lineTotalExact: string;
          name: string;
        }> = [];

        for (const item of rawItems) {
          const productId = String(item.productId || '').trim();
          const qtyDec = safeQtyDecimal(item.quantity);
          if (!productId || !qtyDec.isPositive()) {
            await tx.rollback();
            return {
              operationId: input.operationId,
              status: 'rejected',
              tempNumber: input.tempNumber,
              committedAt: new Date().toISOString(),
              errorCode: 'INVALID_ITEM',
              error: 'یکی از ردیف‌های کالا یا تعداد آن نامعتبر است.',
            };
          }
          const prodReq = new this.sqlLib.Request(tx);
          prodReq.input('pid', this.sqlLib.NVarChar(64), productId);
          const prodRes = await prodReq.query(
            'SELECT id, name, stock, purchase_price, sale_price FROM dbo.products WITH (UPDLOCK, ROWLOCK) WHERE id = @pid'
          );
          if (prodRes.recordset.length === 0) {
            await tx.rollback();
            return {
              operationId: input.operationId,
              status: 'rejected',
              tempNumber: input.tempNumber,
              committedAt: new Date().toISOString(),
              errorCode: 'PRODUCT_NOT_FOUND',
              error: `کالا با شناسه «${productId}» در دیتابیس یافت نشد.`,
            };
          }
          const prod = prodRes.recordset[0] as {
            id: string;
            name: string;
            stock: number | string;
            purchase_price: number | string;
            sale_price: number | string;
          };
          const currentStockDec = Decimal.from(String(prod.stock ?? '0')).round(4, 'HALF_UP');
          if (invoiceType === 'sale' && !allowNegativeStock && currentStockDec.lt(qtyDec)) {
            await tx.rollback();
            return {
              operationId: input.operationId,
              status: 'rejected',
              tempNumber: input.tempNumber,
              committedAt: new Date().toISOString(),
              errorCode: 'INSUFFICIENT_STOCK',
              error: `موجودی کالای «${prod.name}» کافی نیست (موجودی: ${currentStockDec.toString()}، درخواست: ${qtyDec.toString()}).`,
            };
          }
          const unitPriceDec =
            item.unitPrice !== undefined
              ? safeMoneyDecimal(item.unitPrice)
              : Decimal.from(String(prod.sale_price ?? '0')).round(0, 'HALF_UP');
          const unitCostDec = Decimal.from(String(prod.purchase_price ?? '0')).round(0, 'HALF_UP');
          const grossDec = qtyDec.mul(unitPriceDec).round(0, 'HALF_UP');
          const rawLineDisc = safeMoneyDecimal(item.lineDiscount);
          const lineDiscDec = rawLineDisc.gt(grossDec) ? grossDec : rawLineDisc;
          const lineTotalDec = grossDec.sub(lineDiscDec);

          builtItems.push({
            productId: prod.id,
            quantityExact: qtyDec.toSQLDecimal19_4(),
            unitPriceExact: unitPriceDec.toSQLDecimal19_0(),
            unitCostExact: unitCostDec.toSQLDecimal19_0(),
            lineDiscountExact: lineDiscDec.toSQLDecimal19_0(),
            lineTotalExact: lineTotalDec.toSQLDecimal19_0(),
            name: prod.name,
          });
        }

        const taxSnapshot = resolveAndSnapshotTaxContext({
          documentDateIso: docDateIso,
          taxRules,
          explicitTaxPercent:
            p.taxPercent !== undefined && p.taxPercent !== null ? String(p.taxPercent) : null,
          allowNegativeStock,
          roundingMode: 'HALF_UP',
        });

        const exactTotals = computeExactSyncInvoiceTotals({
          items: builtItems.map((it) => ({
            quantity: it.quantityExact,
            unitPrice: it.unitPriceExact,
            lineDiscount: it.lineDiscountExact,
          })),
          orderDiscount: safeMoneyDecimal(p.discount).toSQLDecimal19_0(),
          taxPercent: taxSnapshot.taxPercent.toString(),
          paidAmount: safeMoneyDecimal(p.paidAmount).toSQLDecimal19_0(),
        });
        const subtotalExact = sumDecimals(builtItems.map((it) => it.lineTotalExact)).toSQLDecimal19_0();

        const officialNumber = await this.allocateCounterInTx(
          tx,
          invoiceType === 'sale' ? 'sale_invoice' : 'purchase_invoice',
          invoiceType === 'sale' ? 'ف' : 'خ',
          invoiceType === 'sale' ? 2001 : 1001
        );
        const invoiceId = `inv-${crypto.randomUUID()}`;

        const invReq = new this.sqlLib.Request(tx);
        invReq.input('id', this.sqlLib.NVarChar(64), invoiceId);
        invReq.input('invoice_number', this.sqlLib.NVarChar(64), officialNumber);
        invReq.input('invoice_type', this.sqlLib.NVarChar(16), invoiceType);
        invReq.input('invoice_date', this.sqlLib.Date, new Date(`${docDateIso}T00:00:00.000Z`));
        invReq.input('contact_id', this.sqlLib.NVarChar(64), contactId);
        invReq.input('branch_id', this.sqlLib.NVarChar(64), p.branchId ? String(p.branchId) : null);
        invReq.input('warehouse_id', this.sqlLib.NVarChar(64), p.warehouseId ? String(p.warehouseId) : null);
        invReq.input('subtotal', this.sqlLib.Decimal(19, 0), subtotalExact);
        invReq.input('discount', this.sqlLib.Decimal(19, 0), exactTotals.orderDiscount);
        invReq.input('tax_percent', this.sqlLib.Decimal(5, 2), taxSnapshot.taxPercent.toString());
        invReq.input('tax_amount', this.sqlLib.Decimal(19, 0), exactTotals.taxAmount);
        invReq.input('total_amount', this.sqlLib.Decimal(19, 0), exactTotals.totalAmount);
        invReq.input('paid_amount', this.sqlLib.Decimal(19, 0), exactTotals.paidAmount);
        invReq.input('notes', this.sqlLib.NVarChar(600), p.notes ? String(p.notes).slice(0, 600) : null);
        invReq.input('fiscal_period_id', this.sqlLib.NVarChar(64), periodCheck.fiscalPeriodId ?? null);
        invReq.input('settings_snapshot_json', this.sqlLib.NVarChar(this.sqlLib.MAX), taxSnapshot.snapshotJson);
        invReq.input('correlation_id', this.sqlLib.NVarChar(120), input.operationId);
        invReq.input('client_id', this.sqlLib.NVarChar(100), input.clientId);
        invReq.input('created_by', this.sqlLib.NVarChar(64), actor.id);
        await invReq.query(`
          INSERT INTO dbo.invoices (
            id, invoice_number, invoice_type, invoice_date, contact_id, branch_id, warehouse_id,
            subtotal, discount, tax_percent, tax_amount, total_amount, paid_amount, notes,
            document_status, fiscal_period_id, settings_snapshot_json, correlation_id, client_id, created_by
          )
          VALUES (
            @id, @invoice_number, @invoice_type, @invoice_date, @contact_id, @branch_id, @warehouse_id,
            @subtotal, @discount, @tax_percent, @tax_amount, @total_amount, @paid_amount, @notes,
            N'posted', @fiscal_period_id, @settings_snapshot_json, @correlation_id, @client_id, @created_by
          );
        `);

        for (const it of builtItems) {
          const itemReq = new this.sqlLib.Request(tx);
          itemReq.input('id', this.sqlLib.NVarChar(64), `ii-${crypto.randomUUID()}`);
          itemReq.input('invoice_id', this.sqlLib.NVarChar(64), invoiceId);
          itemReq.input('product_id', this.sqlLib.NVarChar(64), it.productId);
          itemReq.input('quantity', this.sqlLib.Decimal(19, 4), it.quantityExact);
          itemReq.input('unit_price', this.sqlLib.Decimal(19, 0), it.unitPriceExact);
          itemReq.input('unit_cost', this.sqlLib.Decimal(19, 0), it.unitCostExact);
          itemReq.input('line_discount', this.sqlLib.Decimal(19, 0), it.lineDiscountExact);
          itemReq.input('line_total', this.sqlLib.Decimal(19, 0), it.lineTotalExact);
          await itemReq.query(`
            INSERT INTO dbo.invoice_items (id, invoice_id, product_id, quantity, unit_price, unit_cost, line_discount, line_total)
            VALUES (@id, @invoice_id, @product_id, @quantity, @unit_price, @unit_cost, @line_discount, @line_total);
          `);

          const deltaExact =
            invoiceType === 'sale'
              ? Decimal.from(it.quantityExact).neg().toSQLDecimal19_4()
              : it.quantityExact;
          const stkReq = new this.sqlLib.Request(tx);
          stkReq.input('pid', this.sqlLib.NVarChar(64), it.productId);
          stkReq.input('delta', this.sqlLib.Decimal(19, 4), deltaExact);
          await stkReq.query(
            'UPDATE dbo.products SET stock = stock + @delta, updated_at = SYSUTCDATETIME() WHERE id = @pid'
          );

          const movReq = new this.sqlLib.Request(tx);
          movReq.input('id', this.sqlLib.NVarChar(64), `sm-${crypto.randomUUID()}`);
          movReq.input('product_id', this.sqlLib.NVarChar(64), it.productId);
          movReq.input('movement_type', this.sqlLib.NVarChar(24), invoiceType === 'sale' ? 'out' : 'in');
          movReq.input('quantity', this.sqlLib.Decimal(19, 4), it.quantityExact);
          movReq.input('unit_cost', this.sqlLib.Decimal(19, 0), it.unitCostExact);
          movReq.input('source_document_type', this.sqlLib.NVarChar(32), 'invoice');
          movReq.input('source_document_id', this.sqlLib.NVarChar(64), invoiceId);
          movReq.input('reference_number', this.sqlLib.NVarChar(64), officialNumber);
          movReq.input('created_by', this.sqlLib.NVarChar(64), actor.id);
          await movReq.query(`
            INSERT INTO dbo.stock_movements (
              id, product_id, movement_type, quantity, unit_cost,
              source_document_type, source_document_id, reference_number, created_by
            )
            VALUES (
              @id, @product_id, @movement_type, @quantity, @unit_cost,
              @source_document_type, @source_document_id, @reference_number, @created_by
            );
          `);
        }

        await this.recordReceiptInTx(tx, input, actor.id, {
          status: 'committed',
          officialNumber,
          entityType: 'invoice',
          entityId: invoiceId,
        });
        await tx.commit();
        return {
          operationId: input.operationId,
          status: 'committed',
          tempNumber: input.tempNumber,
          officialNumber,
          entityType: 'invoice',
          entityId: invoiceId,
          committedAt: new Date().toISOString(),
        };
      }

      if (input.opType === 'contact_upsert') {
        const p = input.payload;
        const id = String(p.id || `cnt-${crypto.randomUUID()}`).slice(0, 64);
        const fullName = String(p.fullName || '').trim().slice(0, 200);
        const code = String(p.code || `C-${id.slice(-6)}`).trim().slice(0, 32);
        const contactType = ['customer', 'supplier', 'both', 'staff'].includes(String(p.contactType))
          ? String(p.contactType)
          : 'customer';
        if (!fullName) {
          await tx.rollback();
          return {
            operationId: input.operationId,
            status: 'rejected',
            tempNumber: input.tempNumber,
            committedAt: new Date().toISOString(),
            errorCode: 'INVALID_CONTACT',
            error: 'نام طرف‌حساب الزامی است.',
          };
        }
        const req = new this.sqlLib.Request(tx);
        req.input('id', this.sqlLib.NVarChar(64), id);
        req.input('code', this.sqlLib.NVarChar(32), code);
        req.input('full_name', this.sqlLib.NVarChar(200), fullName);
        req.input('contact_type', this.sqlLib.NVarChar(24), contactType);
        req.input('phone', this.sqlLib.NVarChar(64), p.phone ? String(p.phone).slice(0, 64) : null);
        req.input('mobile', this.sqlLib.NVarChar(64), p.mobile ? String(p.mobile).slice(0, 64) : null);
        await req.query(`
          MERGE dbo.contacts AS t
          USING (SELECT @id AS id) AS s ON (t.id = s.id)
          WHEN MATCHED THEN
            UPDATE SET full_name = @full_name, contact_type = @contact_type, phone = @phone, mobile = @mobile, updated_at = SYSUTCDATETIME()
          WHEN NOT MATCHED THEN
            INSERT (id, code, full_name, contact_type, phone, mobile)
            VALUES (@id, @code, @full_name, @contact_type, @phone, @mobile);
        `);
        await this.recordReceiptInTx(tx, input, actor.id, {
          status: 'committed',
          officialNumber: code,
          entityType: 'contact',
          entityId: id,
        });
        await tx.commit();
        return {
          operationId: input.operationId,
          status: 'committed',
          tempNumber: input.tempNumber,
          officialNumber: code,
          entityType: 'contact',
          entityId: id,
          committedAt: new Date().toISOString(),
        };
      }

      if (input.opType === 'product_upsert') {
        const p = input.payload;
        const id = String(p.id || `prd-${crypto.randomUUID()}`).slice(0, 64);
        const name = String(p.name || '').trim().slice(0, 220);
        const sku = String(p.sku || `SKU-${id.slice(-6)}`).trim().slice(0, 64);
        if (!name) {
          await tx.rollback();
          return {
            operationId: input.operationId,
            status: 'rejected',
            tempNumber: input.tempNumber,
            committedAt: new Date().toISOString(),
            errorCode: 'INVALID_PRODUCT',
            error: 'نام کالا الزامی است.',
          };
        }
        const req = new this.sqlLib.Request(tx);
        req.input('id', this.sqlLib.NVarChar(64), id);
        req.input('sku', this.sqlLib.NVarChar(64), sku);
        req.input('barcode', this.sqlLib.NVarChar(64), p.barcode ? String(p.barcode).slice(0, 64) : null);
        req.input('name', this.sqlLib.NVarChar(220), name);
        req.input('category', this.sqlLib.NVarChar(120), String(p.category || 'عمومی').slice(0, 120));
        req.input('unit', this.sqlLib.NVarChar(40), String(p.unit || 'عدد').slice(0, 40));
        req.input('purchase_price', this.sqlLib.Decimal(19, 0), safeMoneyInt(p.purchasePrice));
        req.input('sale_price', this.sqlLib.Decimal(19, 0), safeMoneyInt(p.salePrice));
        await req.query(`
          MERGE dbo.products AS t
          USING (SELECT @id AS id) AS s ON (t.id = s.id)
          WHEN MATCHED THEN
            UPDATE SET name = @name, barcode = @barcode, category = @category, unit = @unit,
              purchase_price = @purchase_price, sale_price = @sale_price, updated_at = SYSUTCDATETIME()
          WHEN NOT MATCHED THEN
            INSERT (id, sku, barcode, name, category, unit, purchase_price, sale_price)
            VALUES (@id, @sku, @barcode, @name, @category, @unit, @purchase_price, @sale_price);
        `);
        await this.recordReceiptInTx(tx, input, actor.id, {
          status: 'committed',
          officialNumber: sku,
          entityType: 'product',
          entityId: id,
        });
        await tx.commit();
        return {
          operationId: input.operationId,
          status: 'committed',
          tempNumber: input.tempNumber,
          officialNumber: sku,
          entityType: 'product',
          entityId: id,
          committedAt: new Date().toISOString(),
        };
      }

      // Remaining ops (invoice_update, invoice_void) safely reject until section C full endpoints arrive
      await tx.rollback();
      return {
        operationId: input.operationId,
        status: 'rejected',
        tempNumber: input.tempNumber,
        committedAt: new Date().toISOString(),
        errorCode: 'PENDING_SECTION_C',
        error: 'تغییر یا ابطال سرور فاکتورها در مرحله بعد (بخش ج) فعال می‌شود.',
      };
    } catch (err) {
      await tx.rollback().catch(() => {});
      const message = err instanceof Error ? err.message : 'خطای دیتابیس در ثبت عملیات.';
      return {
        operationId: input.operationId,
        status: 'rejected',
        tempNumber: input.tempNumber,
        committedAt: new Date().toISOString(),
        errorCode: 'DB_ERROR',
        error: message.slice(0, 300),
      };
    }
  }

  async logRejectedDeletion(input: {
    operationId: string;
    clientId: string;
    tempNumber?: string;
    opType: string;
    rejectionReason?: string;
    deletedByUserId: string;
  }): Promise<void> {
    const tx = new this.sqlLib.Transaction(this.pool);
    await tx.begin();
    try {
      const req = new this.sqlLib.Request(tx);
      req.input('operation_id', this.sqlLib.NVarChar(120), input.operationId);
      req.input('client_id', this.sqlLib.NVarChar(100), input.clientId);
      req.input('temp_number', this.sqlLib.NVarChar(80), input.tempNumber ?? null);
      req.input('op_type', this.sqlLib.NVarChar(40), input.opType);
      req.input('rejection_reason', this.sqlLib.NVarChar(500), input.rejectionReason ?? null);
      req.input('deleted_by', this.sqlLib.NVarChar(64), input.deletedByUserId);
      await req.query(`
        INSERT INTO dbo.rejected_queue_deletions (
          operation_id, client_id, temp_number, op_type, rejection_reason, deleted_by_user_id
        )
        VALUES (@operation_id, @client_id, @temp_number, @op_type, @rejection_reason, @deleted_by);
      `);

      const auditReq = new this.sqlLib.Request(tx);
      auditReq.input('actor', this.sqlLib.NVarChar(64), input.deletedByUserId);
      auditReq.input('entity_id', this.sqlLib.NVarChar(128), input.operationId);
      auditReq.input(
        'summary',
        this.sqlLib.NVarChar(500),
        `حذف مورد ردشده از صف آفلاین کلاینت ${input.clientId} (موقت: ${input.tempNumber || '—'})`
      );
      await auditReq.query(`
        INSERT INTO dbo.audit_logs (actor_user_id, action, entity_type, entity_id, summary)
        VALUES (@actor, N'rejected_queue_deleted', N'sync_operations', @entity_id, @summary);
      `);
      await tx.commit();
    } catch (err) {
      await tx.rollback().catch(() => {});
      throw err;
    }
  }

  async loadCatalogSnapshot(): Promise<SyncCatalogSnapshot> {
    const prodRes = await this.pool.request().query(`
      SELECT id, sku, barcode, name, category, unit, purchase_price, sale_price, stock, min_stock, rv
      FROM dbo.products WHERE is_active = 1 ORDER BY name ASC;
    `);
    const cntRes = await this.pool.request().query(`
      SELECT id, code, full_name, contact_type, phone, mobile, rv
      FROM dbo.contacts WHERE is_active = 1 ORDER BY full_name ASC;
    `);
    return {
      products: (prodRes.recordset as Array<Record<string, unknown>>).map((r) => ({
        id: String(r.id),
        sku: String(r.sku),
        barcode: r.barcode ? String(r.barcode) : undefined,
        name: String(r.name),
        category: String(r.category),
        unit: String(r.unit),
        purchasePrice: Number(r.purchase_price) || 0,
        salePrice: Number(r.sale_price) || 0,
        stock: Number(r.stock) || 0,
        minStock: Number(r.min_stock) || 0,
        rowVersionHex: bufferToHex(r.rv),
      })),
      contacts: (cntRes.recordset as Array<Record<string, unknown>>).map((r) => ({
        id: String(r.id),
        code: String(r.code),
        fullName: String(r.full_name),
        contactType: String(r.contact_type),
        phone: r.phone ? String(r.phone) : undefined,
        mobile: r.mobile ? String(r.mobile) : undefined,
        rowVersionHex: bufferToHex(r.rv),
      })),
      fetchedAt: new Date().toISOString(),
    };
  }
}
