import test from 'node:test';
import assert from 'node:assert/strict';
import type { PublicUserDto } from '../server/authService.ts';
import {
  BUILT_IN_SERVER_REPORTS,
  ReportCalculationEngine,
  ReportEngine,
  ReportEngineError,
  ReportFilterEngine,
  ReportRegistry,
  type ReportDataProviderContract,
  type ReportQueryServiceContract,
  type SqlParamValue,
} from '../server/reporting/index.ts';
import { GENESIS_AUDIT_HASH, buildChainedAuditRecord } from '../server/auditChainService.ts';
import { computeKpiValue } from '../src/utils/reportEngine.ts';
import { computeContactBalance, computeContactLedger } from '../src/utils/format.ts';
import type { Contact, Invoice, InvoiceReturn, Transaction } from '../src/types/store.ts';

function makeUser(overrides: Partial<PublicUserDto> = {}): PublicUserDto {
  return {
    id: 'u-cashier',
    username: 'cashier1',
    fullName: 'صندوقدار آزمایشی',
    groupId: 'grp-cashier',
    groupName: 'صندوق‌دار',
    deviceMode: 'desktop',
    permissionMode: 'group',
    isAdmin: false,
    isActive: true,
    mustChangePassword: false,
    lastLoginAt: null,
    rowVersionHex: '',
    permissions: { sales_view: true },
    ...overrides,
  };
}

function createMockQueryService(
  handler: (sqlText: string, params?: Record<string, SqlParamValue>) => { rows: unknown[]; truncated?: boolean },
  opts?: { maxConcurrent?: number; maxConcurrentHeavy?: number }
): ReportQueryServiceContract {
  let active = 0;
  let activeHeavy = 0;
  const maxC = opts?.maxConcurrent ?? 8;
  const maxH = opts?.maxConcurrentHeavy ?? 2;

  return {
    isConnected: () => true,
    async tableExists(name: string) {
      return name === 'pending_deletions' || name === 'invoice_returns';
    },
    async columnExists() {
      return true;
    },
    acquireSlot(isHeavy: boolean) {
      if (active >= maxC || (isHeavy && activeHeavy >= maxH)) {
        throw new ReportEngineError(429, 'HEAVY_REPORT_BUSY', 'سقف هم‌زمانی گزارش‌ها پر است.', 'REQUEST_TIMEOUT');
      }
      active += 1;
      if (isHeavy) activeHeavy += 1;
      let done = false;
      return () => {
        if (done) return;
        done = true;
        active = Math.max(0, active - 1);
        if (isHeavy) activeHeavy = Math.max(0, activeHeavy - 1);
      };
    },
    async query<T = Record<string, unknown>>(sqlText: string, params?: Record<string, SqlParamValue>) {
      const res = handler(sqlText, params);
      return { rows: res.rows as T[], truncated: Boolean(res.truncated) };
    },
  };
}

function createMockEngine(params: {
  queryHandler: (sqlText: string, params?: Record<string, SqlParamValue>) => { rows: unknown[]; truncated?: boolean };
  auditRecords?: unknown[];
  loggedErrors?: unknown[];
  exactSummary?: unknown;
  maxConcurrentHeavy?: number;
}) {
  const registry = new ReportRegistry().registerAll(BUILT_IN_SERVER_REPORTS);
  const queryService = createMockQueryService(params.queryHandler, {
    maxConcurrentHeavy: params.maxConcurrentHeavy,
  });
  const provider: ReportDataProviderContract = {
    isSqlConnected: () => true,
    queryService,
    async loadAuditRecords() {
      return params.auditRecords ?? [];
    },
    async runExactFinancialSummary() {
      return params.exactSummary ?? null;
    },
  };
  const logged = params.loggedErrors ?? [];
  const engine = new ReportEngine({
    registry,
    provider,
    errorLogger: {
      async log(entry) {
        logged.push(entry);
      },
    },
  });
  return { engine, registry, logged };
}

test('ReportRegistry enforces unique IDs and supports registering new reports without modifying the engine', async () => {
  const { engine, registry } = createMockEngine({ queryHandler: () => ({ rows: [] }) });
  assert.throws(() => registry.register(BUILT_IN_SERVER_REPORTS[0]), /تکراری/);

  // Plug in a brand-new report dynamically
  registry.register({
    id: 'custom_plugin_test',
    title: 'گزارش پلاگین آزمایشی',
    description: 'آزمایش توسعه‌پذیری بدون بازنویسی موتور',
    domain: 'management',
    exclusionPolicy: 'EX-OP',
    requiredAnyPermissions: ['sales_view'],
    requiresSql: false,
    columns: [
      { key: 'title', label: 'عنوان', type: 'text', filterable: true, sortable: true },
      { key: 'amount', label: 'مبلغ', type: 'currency', filterable: true, sortable: true, summable: true },
    ],
    kpis: [{ id: 'sumAmt', label: 'جمع', agg: 'sum', columnKey: 'amount', unit: 'currency' }],
    async run() {
      return {
        rows: [
          { title: 'مورد اول', amount: '100000' },
          { title: 'مورد دوم', amount: '250000' },
        ],
      };
    },
  });

  const res = await engine.execute(makeUser(), 'custom_plugin_test');
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.totals.amount, '350000');
    assert.equal(res.kpis[0].value, '350000');
  }
});

test('ReportPermissionService enforces server-side RBAC on registry and execution', async () => {
  const { engine } = createMockEngine({ queryHandler: () => ({ rows: [] }) });

  const cashier = makeUser({ permissions: { sales_view: true } });
  const accessible = engine.listAccessibleReports(cashier).map((r) => r.id);
  assert.ok(accessible.includes('sales_invoices'));
  assert.ok(accessible.includes('sales_returns'));
  assert.ok(!accessible.includes('exact_financial_summary'));
  assert.ok(!accessible.includes('audit_system_chain'));

  const denied = await engine.execute(cashier, 'exact_financial_summary');
  assert.equal(denied.ok, false);
  if (!denied.ok) {
    assert.equal(denied.status, 403);
    assert.equal(denied.code, 'FORBIDDEN');
  }

  const unauth = await engine.execute(null, 'sales_invoices');
  assert.equal(unauth.ok, false);
  if (!unauth.ok) {
    assert.equal(unauth.status, 401);
  }
});

test('ReportFilterEngine compiles strictly parameterized SQL and escapes LIKE wildcards', () => {
  const fe = new ReportFilterEngine();
  const compiled = fe.buildSqlWhere({
    columns: [
      { key: 'date', label: 'تاریخ', type: 'date', sqlColumn: 'i.invoice_date', filterable: true },
      { key: 'contactName', label: 'مشتری', type: 'text', sqlColumn: 'c.full_name', filterable: true },
      { key: 'totalAmount', label: 'مبلغ', type: 'currency', sqlColumn: 'i.total_amount', filterable: true },
    ],
    dateColumnKey: 'date',
    dateFrom: '2026-01-01',
    dateTo: '2026-06-01',
    filterMatchMode: 'all',
    filters: [
      { columnKey: 'contactName', operator: 'contains', value: "Ali%' OR 1=1--" },
      { columnKey: 'totalAmount', operator: 'gte', value: '50000' },
    ],
  });

  assert.equal(compiled.allAppliedInSql, true);
  assert.ok(!compiled.whereSql.includes('OR 1=1'));
  assert.ok(compiled.whereSql.includes('@rf_0'));
  assert.ok(compiled.whereSql.includes('@rf_1'));
  assert.ok(compiled.whereSql.includes('@rf_2'));
  assert.ok(compiled.whereSql.includes('@rf_3'));
  assert.equal(compiled.sqlParams.rf_2.value, "%Ali\\%' OR 1=1--%");
});

test('ReportValidationEngine rejects inverted date ranges, disallowed columns, invalid page sizes, and excessive heavy date spans', async () => {
  const { engine } = createMockEngine({ queryHandler: () => ({ rows: [] }) });
  const admin = makeUser({ isAdmin: true, permissions: {} });

  const inverted = await engine.execute(admin, 'sales_invoices', {
    dateFrom: '2026-09-01',
    dateTo: '2026-01-01',
  });
  assert.equal(inverted.ok, false);
  if (!inverted.ok) assert.equal(inverted.code, 'INVALID_DATE_RANGE');

  const spanTooLarge = await engine.execute(admin, 'sales_invoices', {
    dateFrom: '2024-01-01',
    dateTo: '2026-06-01',
  });
  assert.equal(spanTooLarge.ok, false);
  if (!spanTooLarge.ok) assert.equal(spanTooLarge.code, 'DATE_SPAN_TOO_LARGE');

  const badCol = await engine.execute(admin, 'sales_invoices', {
    filters: [{ columnKey: 'password_hash; DROP TABLE users', operator: 'eq', value: 'x' }],
  });
  assert.equal(badCol.ok, false);
  if (!badCol.ok) assert.equal(badCol.code, 'INVALID_FILTER_COLUMN');

  const badPageSize = await engine.execute(admin, 'sales_invoices', {
    pagination: { page: 1, pageSize: 9999 },
  });
  assert.equal(badPageSize.ok, false);
  if (!badPageSize.ok) assert.equal(badPageSize.code, 'INVALID_PAGE_SIZE');
});

test('End-to-end execution of real sales_invoices report with Decimal totals, KPIs, and pagination', async () => {
  let capturedSql = '';
  let capturedParams: Record<string, SqlParamValue> | undefined;

  const { engine } = createMockEngine({
    queryHandler(sqlText, params) {
      capturedSql = sqlText;
      capturedParams = params;
      return {
        rows: [
          { id: 'inv-1', invoice_number: 'ف-2001', invoice_date: '2026-06-01', contact_id: 'c-1', contact_name: 'مشتری الف', document_status: 'posted', subtotal: '1000000', discount: '0', tax_amount: '100000', total_amount: '1100000', paid_amount: '500000' },
          { id: 'inv-2', invoice_number: 'ف-2002', invoice_date: '2026-06-02', contact_id: 'c-2', contact_name: 'مشتری ب', document_status: 'posted', subtotal: '2000000', discount: '100000', tax_amount: '190000', total_amount: '2090000', paid_amount: '2090000' },
          { id: 'inv-3', invoice_number: 'ف-2003', invoice_date: '2026-06-03', contact_id: 'c-3', contact_name: 'مشتری ج', document_status: 'posted', subtotal: '500000', discount: '0', tax_amount: '50000', total_amount: '550000', paid_amount: '0' },
        ],
      };
    },
  });

  const admin = makeUser({ isAdmin: true });
  const res = await engine.execute(admin, 'sales_invoices', {
    dateFrom: '2026-06-01',
    dateTo: '2026-06-30',
    pagination: { page: 1, pageSize: 2 },
  });

  assert.equal(res.ok, true);
  assert.ok(capturedSql.includes('pending_deletions'));
  assert.ok(capturedSql.includes('@invType'));
  assert.equal(capturedParams?.invType?.value, 'sale');

  if (res.ok) {
    assert.equal(res.rows.length, 2);
    assert.equal(res.pagination.totalRows, 3);
    assert.equal(res.pagination.totalPages, 2);
    assert.equal(res.pagination.hasNextPage, true);
    assert.equal(res.pagination.hasPrevPage, false);
    // Totals must cover the FULL filtered set (all 3 rows), not just page 1!
    assert.equal(res.totals.totalAmount, '3740000');
    assert.equal(res.totals.taxAmount, '340000');
    assert.equal(res.totals.remainingAmount, '1150000');
    assert.equal(res.kpis.find((k) => k.id === 'count')?.value, '3');
    assert.equal(res.rows[0].__invoiceId, 'inv-1');
  }
});

test('contacts_balance server report and client computeContactBalance both include invoice returns with exact Decimal math', async () => {
  const { engine } = createMockEngine({
    queryHandler(sqlText) {
      if (sqlText.includes('FROM dbo.contacts')) {
        return {
          rows: [{ id: 'c-1', code: 'C-01', full_name: 'رضا محمدی', contact_type: 'customer', opening_balance: '100000' }],
        };
      }
      if (sqlText.includes('FROM dbo.invoices')) {
        return { rows: [{ contact_id: 'c-1', invoice_type: 'sale', total_amount: '1000000' }] };
      }
      if (sqlText.includes('FROM dbo.treasury_transactions')) {
        return { rows: [{ contact_id: 'c-1', tx_type: 'receipt', total_amount: '300000' }] };
      }
      if (sqlText.includes('FROM dbo.invoice_returns')) {
        return { rows: [{ contact_id: 'c-1', return_type: 'sale_return', total_amount: '200000' }] };
      }
      return { rows: [] };
    },
  });

  const admin = makeUser({ isAdmin: true });
  const res = await engine.execute(admin, 'contacts_balance');
  assert.equal(res.ok, true);
  if (res.ok) {
    // 100,000 + 1,000,000 - 300,000 - 200,000 = 600,000
    assert.equal(res.rows[0].balance, '600000');
    assert.equal(res.rows[0].side, 'بدهکار');
  }

  // Client utility matches server exactly
  const contact = { id: 'c-1', name: 'رضا محمدی', openingBalance: 100000, createdAt: '2026-06-01T00:00:00Z' } as unknown as Contact;
  const invoices = [{ id: 'i-1', contactId: 'c-1', type: 'sale', date: '2026-06-02', createdAt: '2026-06-02T00:00:00Z', invoiceNumber: 'ف-1', totalAmount: 1000000, items: [] }] as unknown as Invoice[];
  const txs = [{ id: 't-1', contactId: 'c-1', type: 'receipt', date: '2026-06-03', createdAt: '2026-06-03T00:00:00Z', voucherNumber: 'د-1', amount: 300000, method: 'cash', description: '' }] as unknown as Transaction[];
  const rets = [{ id: 'r-1', contactId: 'c-1', type: 'sale_return', date: '2026-06-04', createdAt: '2026-06-04T00:00:00Z', returnNumber: 'بف-1', sourceInvoiceNumber: 'ف-1', totalAmount: 200000 }] as unknown as InvoiceReturn[];

  assert.equal(computeContactBalance(contact, invoices, txs, rets), 600000);
  const ledger = computeContactLedger(contact, invoices, txs, rets);
  assert.equal(ledger[ledger.length - 1].runningBalance, 600000);
});

test('audit_system_chain verifies SHA-256 hash chain without excluding records', async () => {
  const rec = buildChainedAuditRecord(
    { action: 'DB_REPAIR', entityType: 'database', summary: 'اصلاح تاییدشده', createdAt: '2026-06-01T00:00:00.000Z' },
    GENESIS_AUDIT_HASH
  );
  const { engine } = createMockEngine({
    queryHandler: () => ({ rows: [] }),
    auditRecords: [
      {
        id: 1,
        action: rec.action,
        entity_type: rec.entityType,
        entity_id: rec.entityId,
        actor_user_id: rec.actorUserId,
        summary: rec.summary,
        before_json: rec.beforeJson,
        after_json: rec.afterJson,
        created_at: rec.createdAt,
        prev_hash: rec.prevHash,
        entry_hash: rec.entryHash,
      },
    ],
  });

  const admin = makeUser({ isAdmin: true });
  const res = await engine.execute(admin, 'audit_system_chain');
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.rows.length, 1);
    assert.equal(res.rows[0].hasHash, 'امضاشده');
    assert.equal((res.meta.extra?.chainVerification as { ok: boolean })?.ok, true);
  }
});

test('Heavy report concurrency limit and error logging work cleanly', async () => {
  const logged: unknown[] = [];
  const { engine, registry } = createMockEngine({
    queryHandler: () => ({ rows: [] }),
    loggedErrors: logged,
    maxConcurrentHeavy: 1,
  });

  registry.register({
    id: 'slow_heavy_test',
    title: 'گزارش سنگین آزمایشی',
    description: 'آزمایش کنترل هم‌زمانی',
    domain: 'management',
    exclusionPolicy: 'EX-OP',
    requiredAnyPermissions: [],
    requiresSql: false,
    heavy: { isHeavy: true, maxRows: 100, timeoutMs: 2000 },
    columns: [{ key: 'id', label: 'شناسه', type: 'text' }],
    async run() {
      await new Promise((r) => setTimeout(r, 80));
      return { rows: [{ id: 'ok' }] };
    },
  });

  const admin = makeUser({ isAdmin: true });
  const [r1, r2] = await Promise.all([
    engine.execute(admin, 'slow_heavy_test'),
    engine.execute(admin, 'slow_heavy_test'),
  ]);

  const statuses = [r1.ok ? 200 : r1.status, r2.ok ? 200 : r2.status].sort();
  assert.deepEqual(statuses, [200, 429]);
  assert.equal(logged.length, 1);
});

test('ReportCalculationEngine and client computeKpiValue avoid IEEE-754 floating-point drift', () => {
  const calc = new ReportCalculationEngine();
  const rows = [{ amt: '0.1' }, { amt: '0.2' }];
  const totals = calc.computeTotals(rows, [{ key: 'amt', label: 'مبلغ', type: 'number', summable: true }]);
  assert.equal(totals.amt, '0.3');

  const clientSum = computeKpiValue(
    [{ __id: '1', amt: 0.1 }, { __id: '2', amt: 0.2 }],
    { label: 'جمع', agg: 'sum', columnKey: 'amt', format: 'number' }
  );
  assert.equal(clientSum, 0.3);
});
