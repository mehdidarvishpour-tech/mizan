import { Decimal } from '../../shared/decimal.ts';
import { verifyAuditChain, type ChainedAuditRecord } from '../auditChainService.ts';
import type { ExactFinancialSummaryReport } from '../exactFinancialReportsService.ts';
import { ReportFilterEngine } from './reportFilterEngine.ts';
import type {
  ServerReportColumnDef,
  ServerReportDefinition,
  ServerReportRow,
  SqlParamValue,
} from './reportTypes.ts';

const filterCompiler = new ReportFilterEngine();

function makeInvoiceLedgerReport(kind: 'sale' | 'purchase'): ServerReportDefinition {
  const isSale = kind === 'sale';
  const columns: ServerReportColumnDef[] = [
    { key: 'invoiceNumber', label: 'شماره فاکتور', type: 'text', sqlColumn: 'i.invoice_number', filterable: true, sortable: true, drillDownKey: '__invoiceId' },
    { key: 'date', label: 'تاریخ', type: 'date', sqlColumn: 'i.invoice_date', filterable: true, sortable: true },
    { key: 'contactName', label: isSale ? 'مشتری' : 'تأمین‌کننده', type: 'text', sqlColumn: 'c.full_name', filterable: true, sortable: true, drillDownKey: '__contactId' },
    { key: 'documentStatus', label: 'وضعیت سند', type: 'status', sqlColumn: 'i.document_status', filterable: true, sortable: true },
    { key: 'subtotal', label: 'جمع اقلام', type: 'currency', sqlColumn: 'i.subtotal', filterable: true, sortable: true, summable: true },
    { key: 'discount', label: 'تخفیف', type: 'currency', sqlColumn: 'i.discount', filterable: true, sortable: true, summable: true },
    { key: 'taxAmount', label: 'مالیات بر ارزش افزوده', type: 'currency', sqlColumn: 'i.tax_amount', filterable: true, sortable: true, summable: true },
    { key: 'totalAmount', label: 'مبلغ کل', type: 'currency', sqlColumn: 'i.total_amount', filterable: true, sortable: true, summable: true },
    { key: 'paidAmount', label: 'تسویه‌شده', type: 'currency', sqlColumn: 'i.paid_amount', filterable: true, sortable: true, summable: true },
    { key: 'remainingAmount', label: 'مانده تسویه‌نشده', type: 'currency', filterable: true, sortable: true, summable: true },
  ];

  return {
    id: isSale ? 'sales_invoices' : 'purchase_invoices',
    title: isSale ? 'دفتر فاکتورهای فروش' : 'دفتر فاکتورهای خرید',
    description: isSale
      ? 'فهرست فاکتورهای قطعی فروش همراه با مالیات، مبلغ تسویه‌شده و مانده مطالبات (بدون اقلام مرحله اول حذف).'
      : 'فهرست فاکتورهای قطعی خرید همراه با مالیات، مبلغ پرداخت‌شده و مانده بدهی (بدون اقلام مرحله اول حذف).',
    domain: isSale ? 'sales' : 'purchases',
    exclusionPolicy: 'EX-OP',
    requiredAnyPermissions: [isSale ? 'sales_view' : 'purchases_view', 'reports_profit'],
    dateColumnKey: 'date',
    defaultSort: [{ columnKey: 'date', direction: 'desc' }],
    columns,
    kpis: [
      { id: 'count', label: 'تعداد فاکتور', agg: 'count', unit: 'number' },
      { id: 'total', label: isSale ? 'جمع فروش' : 'جمع خرید', agg: 'sum', columnKey: 'totalAmount', unit: 'currency' },
      { id: 'tax', label: 'جمع مالیات ارزش افزوده', agg: 'sum', columnKey: 'taxAmount', unit: 'currency' },
      { id: 'remaining', label: 'مانده باز', agg: 'sum', columnKey: 'remainingAmount', unit: 'currency' },
    ],
    heavy: { isHeavy: true, maxRows: 5000, maxDateSpanDays: 400, timeoutMs: 15_000 },
    async run(ctx) {
      const hasPending = await ctx.queryService.tableExists('pending_deletions');
      const compiled = filterCompiler.buildSqlWhere({
        columns,
        filters: ctx.request.filters,
        filterMatchMode: ctx.request.filterMatchMode,
        dateColumnKey: 'date',
        dateFrom: ctx.request.dateFrom,
        dateTo: ctx.request.dateTo,
      });

      const baseClauses: string[] = [
        `i.invoice_type = @invType`,
        `ISNULL(i.document_status, N'posted') <> N'draft'`,
      ];
      const sqlParams: Record<string, SqlParamValue> = {
        ...compiled.sqlParams,
        invType: { type: 'nvarchar', value: kind, length: 16 },
        maxRows: { type: 'int', value: ctx.maxRows + 1 },
      };

      if (hasPending) {
        baseClauses.push(
          `NOT EXISTS (SELECT 1 FROM dbo.pending_deletions pd WHERE pd.status = N'pending_approval' AND pd.entity_type = N'invoice' AND pd.entity_id = i.id)`
        );
      }
      if (compiled.whereSql && compiled.allAppliedInSql) {
        baseClauses.push(`(${compiled.whereSql})`);
      }

      const orderSql =
        filterCompiler.buildSqlOrderBy(columns, ctx.request.sorts) ||
        'i.invoice_date DESC, i.invoice_number DESC';

      const { rows: rawRows, truncated } = await ctx.queryService.query<Record<string, unknown>>(
        `SELECT TOP (@maxRows)
           i.id,
           i.invoice_number,
           CONVERT(VARCHAR(10), i.invoice_date, 23) AS invoice_date,
           i.contact_id,
           ISNULL(c.full_name, N'نامشخص') AS contact_name,
           ISNULL(i.document_status, N'posted') AS document_status,
           CONVERT(NVARCHAR(64), i.subtotal) AS subtotal,
           CONVERT(NVARCHAR(64), i.discount) AS discount,
           CONVERT(NVARCHAR(64), i.tax_amount) AS tax_amount,
           CONVERT(NVARCHAR(64), i.total_amount) AS total_amount,
           CONVERT(NVARCHAR(64), i.paid_amount) AS paid_amount
         FROM dbo.invoices i
         LEFT JOIN dbo.contacts c ON c.id = i.contact_id
         WHERE ${baseClauses.join(' AND ')}
         ORDER BY ${orderSql};`,
        sqlParams,
        { timeoutMs: ctx.timeoutMs, maxRows: ctx.maxRows, label: kind === 'sale' ? 'sales_invoices' : 'purchase_invoices' }
      );

      const rows: ServerReportRow[] = rawRows.map((r) => {
        const totalDec = Decimal.from(String(r.total_amount ?? '0'));
        const paidDec = Decimal.from(String(r.paid_amount ?? '0'));
        const remDec = totalDec.gt(paidDec) ? totalDec.sub(paidDec) : Decimal.ZERO;
        return {
          __invoiceId: String(r.id),
          __contactId: r.contact_id ? String(r.contact_id) : null,
          invoiceNumber: String(r.invoice_number),
          date: String(r.invoice_date),
          contactName: String(r.contact_name ?? 'نامشخص'),
          documentStatus: String(r.document_status ?? 'posted'),
          subtotal: String(r.subtotal ?? '0'),
          discount: String(r.discount ?? '0'),
          taxAmount: String(r.tax_amount ?? '0'),
          totalAmount: totalDec.toString(),
          paidAmount: paidDec.toString(),
          remainingAmount: remDec.toString(),
        };
      });

      return {
        rows,
        truncated,
        preFiltered: compiled.allAppliedInSql,
        preSorted: compiled.allAppliedInSql && ctx.request.sorts.every((s) => s.columnKey !== 'remainingAmount'),
      };
    },
  };
}

function makeTreasuryLedgerReport(kind: 'receipt' | 'payment'): ServerReportDefinition {
  const isReceipt = kind === 'receipt';
  const columns: ServerReportColumnDef[] = [
    { key: 'transactionNumber', label: 'شماره سند', type: 'text', sqlColumn: 't.transaction_number', filterable: true, sortable: true, drillDownKey: '__txId' },
    { key: 'date', label: 'تاریخ', type: 'date', sqlColumn: 't.tx_date', filterable: true, sortable: true },
    { key: 'contactName', label: 'طرف حساب', type: 'text', sqlColumn: 'c.full_name', filterable: true, sortable: true, drillDownKey: '__contactId' },
    { key: 'accountName', label: 'صندوق / حساب بانکی', type: 'text', sqlColumn: 'fa.name', filterable: true, sortable: true },
    { key: 'amount', label: 'مبلغ', type: 'currency', sqlColumn: 't.amount', filterable: true, sortable: true, summable: true },
    { key: 'description', label: 'شرح', type: 'text', sqlColumn: 't.description', filterable: true, sortable: false },
  ];

  return {
    id: isReceipt ? 'treasury_receipts' : 'treasury_payments',
    title: isReceipt ? 'دفتر دریافت‌ها' : 'دفتر پرداخت‌ها',
    description: isReceipt
      ? 'ریز و جمع تمام دریافت‌های ثبت‌شده از مشتریان و اشخاص متصل به صندوق و حساب‌های بانکی.'
      : 'ریز و جمع تمام پرداخت‌های ثبت‌شده به تأمین‌کنندگان و هزینه‌ها متصل به صندوق و حساب‌های بانکی.',
    domain: isReceipt ? 'receipts' : 'payments',
    exclusionPolicy: 'EX-OP',
    requiredAnyPermissions: ['treasury_view', isReceipt ? 'treasury_receipt' : 'treasury_payment', 'reports_profit'],
    dateColumnKey: 'date',
    defaultSort: [{ columnKey: 'date', direction: 'desc' }],
    columns,
    kpis: [
      { id: 'count', label: 'تعداد تراکنش', agg: 'count', unit: 'number' },
      { id: 'total', label: isReceipt ? 'جمع دریافت‌ها' : 'جمع پرداخت‌ها', agg: 'sum', columnKey: 'amount', unit: 'currency' },
      { id: 'avg', label: 'میانگین مبلغ', agg: 'avg', columnKey: 'amount', unit: 'currency' },
    ],
    heavy: { isHeavy: false, maxRows: 5000, timeoutMs: 12_000 },
    async run(ctx) {
      const hasPending = await ctx.queryService.tableExists('pending_deletions');
      const compiled = filterCompiler.buildSqlWhere({
        columns,
        filters: ctx.request.filters,
        filterMatchMode: ctx.request.filterMatchMode,
        dateColumnKey: 'date',
        dateFrom: ctx.request.dateFrom,
        dateTo: ctx.request.dateTo,
      });

      const clauses: string[] = [`t.tx_type = @txType`];
      const sqlParams: Record<string, SqlParamValue> = {
        ...compiled.sqlParams,
        txType: { type: 'nvarchar', value: kind, length: 24 },
        maxRows: { type: 'int', value: ctx.maxRows + 1 },
      };
      if (hasPending) {
        clauses.push(
          `NOT EXISTS (SELECT 1 FROM dbo.pending_deletions pd WHERE pd.status = N'pending_approval' AND pd.entity_type = N'transaction' AND pd.entity_id = t.id)`
        );
      }
      if (compiled.whereSql && compiled.allAppliedInSql) {
        clauses.push(`(${compiled.whereSql})`);
      }

      const orderSql =
        filterCompiler.buildSqlOrderBy(columns, ctx.request.sorts) ||
        't.tx_date DESC, t.transaction_number DESC';

      const { rows: rawRows, truncated } = await ctx.queryService.query<Record<string, unknown>>(
        `SELECT TOP (@maxRows)
           t.id,
           t.transaction_number,
           CONVERT(VARCHAR(10), t.tx_date, 23) AS tx_date,
           t.contact_id,
           ISNULL(c.full_name, N'نامشخص') AS contact_name,
           ISNULL(fa.name, N'نامشخص') AS account_name,
           t.invoice_id,
           CONVERT(NVARCHAR(64), t.amount) AS amount,
           ISNULL(t.description, N'') AS description
         FROM dbo.treasury_transactions t
         LEFT JOIN dbo.contacts c ON c.id = t.contact_id
         LEFT JOIN dbo.financial_accounts fa ON fa.id = t.financial_account_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY ${orderSql};`,
        sqlParams,
        { timeoutMs: ctx.timeoutMs, maxRows: ctx.maxRows, label: isReceipt ? 'treasury_receipts' : 'treasury_payments' }
      );

      return {
        rows: rawRows.map((r) => ({
          __txId: String(r.id),
          __contactId: r.contact_id ? String(r.contact_id) : null,
          __invoiceId: r.invoice_id ? String(r.invoice_id) : null,
          transactionNumber: String(r.transaction_number),
          date: String(r.tx_date),
          contactName: String(r.contact_name ?? 'نامشخص'),
          accountName: String(r.account_name ?? 'نامشخص'),
          amount: String(r.amount ?? '0'),
          description: String(r.description ?? ''),
        })),
        truncated,
        preFiltered: compiled.allAppliedInSql,
        preSorted: compiled.allAppliedInSql,
      };
    },
  };
}

export const salesReturnsReport: ServerReportDefinition = {
  id: 'sales_returns',
  title: 'گزارش برگشت از فروش',
  description: 'فهرست اسناد برگشت از فروش متصل به فاکتور مبدأ همراه با مالیات و دلیل برگشت (بدون موارد حذف مرحله اول).',
  domain: 'sales',
  exclusionPolicy: 'EX-RET',
  requiredAnyPermissions: ['sales_view', 'reports_profit'],
  dateColumnKey: 'date',
  defaultSort: [{ columnKey: 'date', direction: 'desc' }],
  columns: [
    { key: 'returnNumber', label: 'شماره برگشت', type: 'text', sqlColumn: 'r.return_number', filterable: true, sortable: true },
    { key: 'date', label: 'تاریخ برگشت', type: 'date', sqlColumn: 'r.return_date', filterable: true, sortable: true },
    { key: 'originalInvoiceNumber', label: 'فاکتور مبدأ', type: 'text', sqlColumn: 'r.original_invoice_number', filterable: true, sortable: true, drillDownKey: '__invoiceId' },
    { key: 'contactName', label: 'مشتری', type: 'text', sqlColumn: 'r.contact_name', filterable: true, sortable: true, drillDownKey: '__contactId' },
    { key: 'taxAmount', label: 'مالیات برگشتی', type: 'currency', sqlColumn: 'r.tax_amount', filterable: true, sortable: true, summable: true },
    { key: 'totalAmount', label: 'مبلغ کل برگشت', type: 'currency', sqlColumn: 'r.total_amount', filterable: true, sortable: true, summable: true },
    { key: 'reason', label: 'دلیل برگشت', type: 'text', sqlColumn: 'r.reason', filterable: true, sortable: false },
  ],
  kpis: [
    { id: 'count', label: 'تعداد سند برگشت', agg: 'count', unit: 'number' },
    { id: 'total', label: 'جمع برگشت از فروش', agg: 'sum', columnKey: 'totalAmount', unit: 'currency' },
    { id: 'tax', label: 'جمع مالیات برگشتی', agg: 'sum', columnKey: 'taxAmount', unit: 'currency' },
  ],
  async run(ctx) {
    const hasReturns = await ctx.queryService.tableExists('invoice_returns');
    if (!hasReturns) {
      return { rows: [], meta: { migrationPending: true } };
    }
    const hasPending = await ctx.queryService.tableExists('pending_deletions');
    const compiled = filterCompiler.buildSqlWhere({
      columns: salesReturnsReport.columns,
      filters: ctx.request.filters,
      filterMatchMode: ctx.request.filterMatchMode,
      dateColumnKey: 'date',
      dateFrom: ctx.request.dateFrom,
      dateTo: ctx.request.dateTo,
    });
    const clauses: string[] = [`r.return_type = N'sale_return'`];
    if (hasPending) {
      clauses.push(
        `NOT EXISTS (SELECT 1 FROM dbo.pending_deletions pd WHERE pd.status = N'pending_approval' AND pd.entity_type = N'invoice' AND pd.entity_id = r.original_invoice_id)`
      );
    }
    if (compiled.whereSql && compiled.allAppliedInSql) {
      clauses.push(`(${compiled.whereSql})`);
    }
    const orderSql =
      filterCompiler.buildSqlOrderBy(salesReturnsReport.columns, ctx.request.sorts) ||
      'r.return_date DESC, r.return_number DESC';

    const { rows: rawRows, truncated } = await ctx.queryService.query<Record<string, unknown>>(
      `SELECT TOP (@maxRows)
         r.id,
         r.return_number,
         CONVERT(VARCHAR(10), r.return_date, 23) AS return_date,
         r.original_invoice_id,
         r.original_invoice_number,
         r.contact_id,
         r.contact_name,
         CONVERT(NVARCHAR(64), r.tax_amount) AS tax_amount,
         CONVERT(NVARCHAR(64), r.total_amount) AS total_amount,
         ISNULL(r.reason, N'') AS reason
       FROM dbo.invoice_returns r
       WHERE ${clauses.join(' AND ')}
       ORDER BY ${orderSql};`,
      { ...compiled.sqlParams, maxRows: { type: 'int', value: ctx.maxRows + 1 } },
      { timeoutMs: ctx.timeoutMs, maxRows: ctx.maxRows, label: 'sales_returns' }
    );

    return {
      rows: rawRows.map((r) => ({
        __returnId: String(r.id),
        __invoiceId: String(r.original_invoice_id),
        __contactId: r.contact_id ? String(r.contact_id) : null,
        returnNumber: String(r.return_number),
        date: String(r.return_date),
        originalInvoiceNumber: String(r.original_invoice_number),
        contactName: String(r.contact_name ?? ''),
        taxAmount: String(r.tax_amount ?? '0'),
        totalAmount: String(r.total_amount ?? '0'),
        reason: String(r.reason ?? ''),
      })),
      truncated,
      preFiltered: compiled.allAppliedInSql,
      preSorted: compiled.allAppliedInSql,
    };
  },
};

export const contactsBalanceReport: ServerReportDefinition = {
  id: 'contacts_balance',
  title: 'مانده حساب اشخاص (با احتساب برگشت‌ها)',
  description: 'محاسبه دقیق Decimal مانده بدهکاری و بستانکاری اشخاص بر پایه افتتاحیه، فاکتورها، دریافت/پرداخت و برگشت از فروش/خرید.',
  domain: 'contacts',
  exclusionPolicy: 'EX-OP',
  requiredAnyPermissions: ['contacts_view', 'contacts_ledger', 'reports_profit'],
  defaultSort: [{ columnKey: 'absBalance', direction: 'desc' }],
  columns: [
    { key: 'code', label: 'کد شخص', type: 'text', filterable: true, sortable: true },
    { key: 'fullName', label: 'نام شخص', type: 'text', filterable: true, sortable: true, drillDownKey: '__contactId' },
    { key: 'contactType', label: 'نوع', type: 'status', filterable: true, sortable: true },
    { key: 'openingBalance', label: 'اول دوره', type: 'currency', filterable: true, sortable: true, summable: true },
    { key: 'totalSales', label: 'فروش', type: 'currency', filterable: true, sortable: true, summable: true },
    { key: 'totalPurchases', label: 'خرید', type: 'currency', filterable: true, sortable: true, summable: true },
    { key: 'totalReturnsNet', label: 'خالص برگشت‌ها', type: 'currency', filterable: true, sortable: true, summable: true },
    { key: 'balance', label: 'مانده نهایی', type: 'currency', filterable: true, sortable: true, summable: true },
    { key: 'absBalance', label: 'مبلغ قدرمطلق', type: 'currency', filterable: true, sortable: true },
    { key: 'side', label: 'وضعیت', type: 'status', filterable: true, sortable: true },
  ],
  kpis: [
    { id: 'count', label: 'تعداد اشخاص', agg: 'count', unit: 'number' },
    { id: 'sales', label: 'جمع فروش', agg: 'sum', columnKey: 'totalSales', unit: 'currency' },
    { id: 'purchases', label: 'جمع خرید', agg: 'sum', columnKey: 'totalPurchases', unit: 'currency' },
    { id: 'netBalance', label: 'خالص مانده کل', agg: 'sum', columnKey: 'balance', unit: 'currency' },
  ],
  heavy: { isHeavy: true, maxRows: 5000, timeoutMs: 20_000 },
  async run(ctx) {
    const hasPending = await ctx.queryService.tableExists('pending_deletions');
    const hasReturns = await ctx.queryService.tableExists('invoice_returns');
    const pendingFilter = (entityType: string, alias: string) =>
      hasPending
        ? `AND NOT EXISTS (SELECT 1 FROM dbo.pending_deletions pd WHERE pd.status = N'pending_approval' AND pd.entity_type = N'${entityType}' AND pd.entity_id = ${alias}.id)`
        : '';

    const [contactsRes, invRes, txRes, retRes] = await Promise.all([
      ctx.queryService.query<Record<string, unknown>>(
        `SELECT c.id, c.code, c.full_name, c.contact_type, CONVERT(NVARCHAR(64), c.opening_balance) AS opening_balance
         FROM dbo.contacts c
         WHERE c.is_active = 1 ${pendingFilter('contact', 'c')};`,
        undefined,
        { maxRows: ctx.maxRows, timeoutMs: ctx.timeoutMs, label: 'contacts_balance.contacts' }
      ),
      ctx.queryService.query<Record<string, unknown>>(
        `SELECT i.contact_id, i.invoice_type, CONVERT(NVARCHAR(64), SUM(i.total_amount)) AS total_amount
         FROM dbo.invoices i
         WHERE ISNULL(i.document_status, N'posted') <> N'draft' ${pendingFilter('invoice', 'i')}
         GROUP BY i.contact_id, i.invoice_type;`,
        undefined,
        { maxRows: 50_000, timeoutMs: ctx.timeoutMs, label: 'contacts_balance.invoices' }
      ),
      ctx.queryService.query<Record<string, unknown>>(
        `SELECT t.contact_id, t.tx_type, CONVERT(NVARCHAR(64), SUM(t.amount)) AS total_amount
         FROM dbo.treasury_transactions t
         WHERE t.contact_id IS NOT NULL ${pendingFilter('transaction', 't')}
         GROUP BY t.contact_id, t.tx_type;`,
        undefined,
        { maxRows: 50_000, timeoutMs: ctx.timeoutMs, label: 'contacts_balance.tx' }
      ),
      hasReturns
        ? ctx.queryService.query<Record<string, unknown>>(
            `SELECT r.contact_id, r.return_type, CONVERT(NVARCHAR(64), SUM(r.total_amount)) AS total_amount
             FROM dbo.invoice_returns r
             WHERE r.contact_id IS NOT NULL
             ${hasPending ? `AND NOT EXISTS (SELECT 1 FROM dbo.pending_deletions pd WHERE pd.status = N'pending_approval' AND pd.entity_type = N'invoice' AND pd.entity_id = r.original_invoice_id)` : ''}
             GROUP BY r.contact_id, r.return_type;`,
            undefined,
            { maxRows: 50_000, timeoutMs: ctx.timeoutMs, label: 'contacts_balance.returns' }
          )
        : Promise.resolve({ rows: [] as Record<string, unknown>[], truncated: false }),
    ]);

    const agg = new Map<string, {
      sales: Decimal;
      purchases: Decimal;
      receipts: Decimal;
      payments: Decimal;
      saleReturns: Decimal;
      purchaseReturns: Decimal;
    }>();
    const getAgg = (id: string) => {
      let cur = agg.get(id);
      if (!cur) {
        cur = {
          sales: Decimal.ZERO,
          purchases: Decimal.ZERO,
          receipts: Decimal.ZERO,
          payments: Decimal.ZERO,
          saleReturns: Decimal.ZERO,
          purchaseReturns: Decimal.ZERO,
        };
        agg.set(id, cur);
      }
      return cur;
    };

    for (const r of invRes.rows) {
      const a = getAgg(String(r.contact_id));
      const amt = Decimal.from(String(r.total_amount ?? '0'));
      if (r.invoice_type === 'sale') a.sales = a.sales.add(amt);
      else a.purchases = a.purchases.add(amt);
    }
    for (const r of txRes.rows) {
      const a = getAgg(String(r.contact_id));
      const amt = Decimal.from(String(r.total_amount ?? '0'));
      if (r.tx_type === 'receipt') a.receipts = a.receipts.add(amt);
      else a.payments = a.payments.add(amt);
    }
    for (const r of retRes.rows) {
      const a = getAgg(String(r.contact_id));
      const amt = Decimal.from(String(r.total_amount ?? '0'));
      if (r.return_type === 'sale_return') a.saleReturns = a.saleReturns.add(amt);
      else a.purchaseReturns = a.purchaseReturns.add(amt);
    }

    const rows: ServerReportRow[] = contactsRes.rows.map((c) => {
      const id = String(c.id);
      const a = getAgg(id);
      const opening = Decimal.from(String(c.opening_balance ?? '0'));
      const returnsNet = a.purchaseReturns.sub(a.saleReturns);
      const balance = opening
        .add(a.sales)
        .sub(a.purchases)
        .sub(a.receipts)
        .add(a.payments)
        .add(returnsNet)
        .round(0, 'HALF_UP');
      const side = balance.isPositive() ? 'بدهکار' : balance.isNegative() ? 'بستانکار' : 'تسویه';
      return {
        __contactId: id,
        code: String(c.code),
        fullName: String(c.full_name),
        contactType: String(c.contact_type),
        openingBalance: opening.toString(),
        totalSales: a.sales.toString(),
        totalPurchases: a.purchases.toString(),
        totalReturnsNet: returnsNet.toString(),
        balance: balance.toString(),
        absBalance: balance.isNegative() ? balance.neg().toString() : balance.toString(),
        side,
      };
    });

    return { rows, truncated: contactsRes.truncated };
  },
};

export const exactFinancialSummaryReport: ServerReportDefinition = {
  id: 'exact_financial_summary',
  title: 'تراز آزمایشی و صورت‌های دقیق مالی',
  description: 'تولید رسمی تراز آزمایشی، سود و زیان، ترازنامه و ارزش افزوده قفل‌شده با محاسبات Decimal (از اسناد قطعی).',
  domain: 'accounting',
  exclusionPolicy: 'EX-ACC',
  requiredAnyPermissions: ['reports_profit', 'accounting_coding', 'settings_manage'],
  columns: [
    { key: 'accountCode', label: 'کد حساب', type: 'text', filterable: true, sortable: true },
    { key: 'accountName', label: 'نام حساب', type: 'text', filterable: true, sortable: true },
    { key: 'totalDebit', label: 'گردش بدهکار', type: 'currency', filterable: true, sortable: true, summable: true },
    { key: 'totalCredit', label: 'گردش بستانکار', type: 'currency', filterable: true, sortable: true, summable: true },
    { key: 'debitBalance', label: 'مانده بدهکار', type: 'currency', filterable: true, sortable: true, summable: true },
    { key: 'creditBalance', label: 'مانده بستانکار', type: 'currency', filterable: true, sortable: true, summable: true },
  ],
  heavy: { isHeavy: true, maxRows: 5000, maxDateSpanDays: 400, timeoutMs: 20_000 },
  async run(ctx) {
    if (!ctx.provider.runExactFinancialSummary) {
      return { rows: [] };
    }
    const summary = (await ctx.provider.runExactFinancialSummary(
      ctx.request.dateFrom,
      ctx.request.dateTo
    )) as ExactFinancialSummaryReport | null;
    if (!summary) return { rows: [] };

    const rows: ServerReportRow[] = summary.trialBalance.rows.map((r) => ({
      accountCode: r.accountCode,
      accountName: r.accountName,
      totalDebit: r.totalDebit,
      totalCredit: r.totalCredit,
      debitBalance: r.debitBalance,
      creditBalance: r.creditBalance,
    }));

    return {
      rows,
      excludedCount: summary.excludedDraftJournalCount + summary.excludedDraftInvoiceCount,
      kpisOverride: [
        { id: 'netProfit', label: 'سود / زیان خالص', value: summary.profitAndLoss.netProfit, unit: 'currency' },
        { id: 'totalAssets', label: 'جمع دارایی‌ها', value: summary.balanceSheet.totalAssets, unit: 'currency' },
        { id: 'netVat', label: 'خالص ارزش افزوده', value: summary.vatReport.netVatPayable, unit: 'currency' },
        { id: 'isBalanced', label: 'تراز بودن ترازنامه', value: summary.balanceSheet.isBalanced ? '1' : '0', unit: 'number' },
      ],
      meta: {
        classificationSource: summary.classificationSource,
        profitAndLoss: summary.profitAndLoss,
        balanceSheet: summary.balanceSheet,
        vatReport: summary.vatReport,
        trialBalanceBalanced: summary.trialBalance.isBalanced,
      },
    };
  },
};

export const auditSystemChainReport: ServerReportDefinition = {
  id: 'audit_system_chain',
  title: 'گزارش زنجیره هش ممیزی سیستم',
  description: 'مشاهده و راستی‌آزمایی زنجیره SHA-256 لاگ‌های ممیزی بدون حذف هیچ رکوردی (Tamper-Evident).',
  domain: 'audit',
  exclusionPolicy: 'EX-AUD',
  requiredAnyPermissions: ['users_manage', 'settings_manage'],
  dateColumnKey: 'createdAt',
  defaultSort: [{ columnKey: 'id', direction: 'desc' }],
  columns: [
    { key: 'id', label: 'شناسه', type: 'number', filterable: true, sortable: true },
    { key: 'createdAt', label: 'زمان ثبت', type: 'date', filterable: true, sortable: true },
    { key: 'action', label: 'عملیات', type: 'text', filterable: true, sortable: true },
    { key: 'entityType', label: 'نوع موجودیت', type: 'text', filterable: true, sortable: true },
    { key: 'entityId', label: 'شناسه موجودیت', type: 'text', filterable: true, sortable: false },
    { key: 'summary', label: 'شرح', type: 'text', filterable: true, sortable: false },
    { key: 'hasHash', label: 'زنجیره هش', type: 'status', filterable: true, sortable: true },
  ],
  kpis: [{ id: 'count', label: 'تعداد رکورد ممیزی', agg: 'count', unit: 'number' }],
  async run(ctx) {
    const raw = ctx.provider.loadAuditRecords ? await ctx.provider.loadAuditRecords(1000) : [];
    const records = raw as Array<Record<string, unknown>>;

    const chained: ChainedAuditRecord[] = [];
    for (const r of records) {
      if (r.entry_hash && r.prev_hash) {
        chained.push({
          action: String(r.action ?? ''),
          entityType: String(r.entity_type ?? ''),
          entityId: r.entity_id ? String(r.entity_id) : null,
          actorUserId: r.actor_user_id ? String(r.actor_user_id) : null,
          companyId: r.company_id ? String(r.company_id) : null,
          branchId: r.branch_id ? String(r.branch_id) : null,
          clientId: r.client_id ? String(r.client_id) : null,
          correlationId: r.correlation_id ? String(r.correlation_id) : null,
          ipAddress: r.ip_address ? String(r.ip_address) : null,
          summary: String(r.summary ?? ''),
          beforeJson: r.before_json ? String(r.before_json) : null,
          afterJson: r.after_json ? String(r.after_json) : null,
          createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at ?? ''),
          prevHash: String(r.prev_hash).trim(),
          entryHash: String(r.entry_hash).trim(),
        });
      }
    }

    const chainCheck = chained.length > 0 ? verifyAuditChain(chained) : { ok: true, checkedCount: 0, brokenAtIndex: null };

    const rows: ServerReportRow[] = records.map((r) => ({
      __auditId: String(r.id ?? ''),
      id: Number(r.id ?? 0),
      createdAt:
        r.created_at instanceof Date
          ? r.created_at.toISOString().slice(0, 10)
          : String(r.created_at ?? '').slice(0, 10),
      action: String(r.action ?? ''),
      entityType: String(r.entity_type ?? ''),
      entityId: r.entity_id ? String(r.entity_id) : '',
      summary: String(r.summary ?? ''),
      hasHash: r.entry_hash ? 'امضاشده' : 'قدیمی',
    }));

    return {
      rows,
      meta: { chainVerification: chainCheck },
    };
  },
};

export const BUILT_IN_SERVER_REPORTS: ReadonlyArray<ServerReportDefinition> = [
  makeInvoiceLedgerReport('sale'),
  makeInvoiceLedgerReport('purchase'),
  salesReturnsReport,
  makeTreasuryLedgerReport('receipt'),
  makeTreasuryLedgerReport('payment'),
  contactsBalanceReport,
  exactFinancialSummaryReport,
  auditSystemChainReport,
];
