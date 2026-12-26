import test from 'node:test';
import assert from 'node:assert/strict';
import type { PublicUserDto } from '../server/authService.ts';
import {
  CompanyProvisioningService,
  type CompanyDatabaseProvisioner,
  type CompanyPublicRecord,
  type CompanyRegistryStore,
  type ProvisionCompanyPersistPayload,
} from '../server/companyProvisioningService.ts';
import {
  GENESIS_AUDIT_HASH,
  buildChainedAuditRecord,
  verifyAuditChain,
  type ChainedAuditRecord,
} from '../server/auditChainService.ts';
import {
  ExactFinancialReportsService,
  type ExactReportDataSource,
  type RawInvoiceForVatReport,
  type RawJournalLineForReport,
} from '../server/exactFinancialReportsService.ts';

function makeUser(isAdmin: boolean): PublicUserDto {
  return {
    id: isAdmin ? 'u-admin' : 'u-user',
    username: isAdmin ? 'admin' : 'staff',
    fullName: isAdmin ? 'مدیر سیستم' : 'کاربر',
    groupId: isAdmin ? 'g-admin' : 'g-staff',
    groupName: isAdmin ? 'مدیران' : 'کارمندان',
    deviceMode: 'desktop',
    permissionMode: 'group',
    isAdmin,
    isActive: true,
    mustChangePassword: false,
    lastLoginAt: null,
    rowVersionHex: '0000000000000001',
    permissions: isAdmin ? { settings_manage: true, users_manage: true } : { sales_view: true },
  };
}

class InMemoryCompanyRegistryStore implements CompanyRegistryStore {
  companies: CompanyPublicRecord[] = [];
  encryptedSecrets = new Map<string, string>();
  masterAudits: ChainedAuditRecord[] = [];

  private appendAudit(
    companyId: string,
    actor: PublicUserDto,
    action: string,
    summary: string,
    before: unknown,
    after: unknown
  ): string {
    const prevHash =
      this.masterAudits.length > 0
        ? this.masterAudits[this.masterAudits.length - 1].entryHash
        : GENESIS_AUDIT_HASH;
    const rec = buildChainedAuditRecord(
      {
        companyId,
        actorUserId: actor.id,
        action,
        entityType: 'company',
        entityId: companyId,
        summary,
        before,
        after,
        createdAt: '2026-06-01T12:00:00.000Z',
      },
      prevHash
    );
    this.masterAudits.push(rec);
    return rec.entryHash;
  }

  async listCompanies(): Promise<CompanyPublicRecord[]> {
    return [...this.companies];
  }

  async findByCodeOrDbName(code: string, databaseName: string): Promise<CompanyPublicRecord | null> {
    return this.companies.find((c) => c.code === code || c.databaseName === databaseName) ?? null;
  }

  async createCompanyAndDbTx(actor: PublicUserDto, payload: ProvisionCompanyPersistPayload) {
    this.encryptedSecrets.set(payload.id, payload.encrypted.encryptedPassword);
    const now = '2026-06-01T12:00:00.000Z';
    const record: CompanyPublicRecord = {
      id: payload.id,
      code: payload.code,
      name: payload.name,
      nationalId: payload.nationalId ?? null,
      economicCode: payload.economicCode ?? null,
      baseCurrency: payload.baseCurrency,
      isSandbox: payload.isSandbox,
      isActive: true,
      databaseName: payload.spec.databaseName,
      serverHost: payload.spec.serverHost,
      instanceName: payload.spec.instanceName ?? null,
      port: payload.spec.port,
      sqlUsername: payload.spec.sqlUsername,
      encryptTls: payload.spec.encryptTls,
      trustServerCert: payload.spec.trustServerCert,
      schemaVersion: payload.schemaVersion,
      lastBackupAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.companies.push(record);
    const auditEntryHash = this.appendAudit(
      record.id,
      actor,
      'COMPANY_DB_PROVISIONED',
      `ثبت ${record.databaseName}`,
      null,
      record
    );
    return { ok: true as const, record, auditEntryHash };
  }

  async setCompanyActiveTx(actor: PublicUserDto, input: { companyId: string; isActive: boolean; reason: string }) {
    const idx = this.companies.findIndex((c) => c.id === input.companyId);
    if (idx < 0) {
      return { ok: false as const, status: 404, code: 'NOT_FOUND', error: 'یافت نشد.' };
    }
    const before = { ...this.companies[idx] };
    const after: CompanyPublicRecord = { ...before, isActive: input.isActive };
    this.companies[idx] = after;
    const auditEntryHash = this.appendAudit(
      after.id,
      actor,
      input.isActive ? 'COMPANY_REACTIVATED' : 'COMPANY_SUSPENDED',
      input.reason,
      before,
      after
    );
    return { ok: true as const, record: after, auditEntryHash };
  }
}

test('CompanyProvisioningService enforces RBAC, blocks sa, encrypts credentials, provisions v6 DB, and logs hash-chained audit', async () => {
  const store = new InMemoryCompanyRegistryStore();
  let provisionCalls = 0;
  const fakeProvisioner: CompanyDatabaseProvisioner = {
    async ensureDatabaseAndMigrate(spec) {
      provisionCalls += 1;
      assert.equal(spec.databaseName, 'Mizan_Co_PARS');
      return { schemaVersion: 6 };
    },
  };
  const svc = new CompanyProvisioningService({ store, provisioner: fakeProvisioner });
  const admin = makeUser(true);
  const staff = makeUser(false);
  const secretPw = 'TenantSecret#2026!';

  // RBAC check
  const deniedList = await svc.listCompanies(staff);
  assert.equal(deniedList.ok, false);
  assert.equal(deniedList.status, 403);

  const deniedProv = await svc.provisionCompany(staff, {
    companyCode: 'PARS',
    companyName: 'شرکت پارس',
    serverHost: 'sql.local',
    sqlUsername: 'mizan_pars',
    sqlPassword: secretPw,
  });
  assert.equal(deniedProv.ok, false);
  assert.equal(deniedProv.status, 403);

  // Block sa
  const blockedSa = await svc.provisionCompany(admin, {
    companyCode: 'PARS',
    companyName: 'شرکت پارس',
    serverHost: 'sql.local',
    sqlUsername: 'sa',
    sqlPassword: secretPw,
  });
  assert.equal(blockedSa.ok, false);
  assert.equal(blockedSa.status, 400);
  assert.equal(provisionCalls, 0);

  // Successful provisioning with physical DB migration
  const created = await svc.provisionCompany(admin, {
    companyCode: 'pars',
    companyName: 'شرکت پارس',
    serverHost: 'sql.local',
    port: 1433,
    sqlUsername: 'mizan_pars_app',
    sqlPassword: secretPw,
    encryptTls: true,
    trustServerCert: false,
    runPhysicalProvision: true,
  });
  assert.equal(created.ok, true);
  if (!created.ok) return;
  assert.equal(provisionCalls, 1);
  assert.equal(created.record.databaseName, 'Mizan_Co_PARS');
  assert.equal(created.record.schemaVersion, 6);
  // Secret never leaked in response or stored as plaintext
  assert.equal(JSON.stringify(created).includes(secretPw), false);
  const storedEnc = store.encryptedSecrets.get(created.record.id);
  assert.ok(storedEnc && storedEnc !== secretPw && !storedEnc.includes(secretPw));

  // Duplicate rejected (409)
  const dup = await svc.provisionCompany(admin, {
    companyCode: 'PARS',
    companyName: 'شرکت پارس تکراری',
    serverHost: 'sql.local',
    sqlUsername: 'mizan_pars_app',
    sqlPassword: secretPw,
  });
  assert.equal(dup.ok, false);
  assert.equal(dup.status, 409);

  // Suspend requires reason >= 5 chars
  const shortReason = await svc.setCompanyActiveStatus(admin, {
    companyId: created.record.id,
    isActive: false,
    reason: 'بد',
  });
  assert.equal(shortReason.ok, false);
  assert.equal(shortReason.status, 400);

  const suspended = await svc.setCompanyActiveStatus(admin, {
    companyId: created.record.id,
    isActive: false,
    reason: 'پایان قرارداد پشتیبانی شعبه مرکزی',
  });
  assert.equal(suspended.ok, true);
  if (!suspended.ok) return;
  assert.equal(suspended.record.isActive, false);

  // Master audit chain remains cryptographically valid
  const chainCheck = verifyAuditChain(store.masterAudits);
  assert.equal(chainCheck.ok, true);
  assert.equal(chainCheck.checkedCount, 2);
});

test('ExactFinancialReportsService computes exact Decimal trial balance, P&L, and locked historical VAT breakdown', async () => {
  const journalLines: RawJournalLineForReport[] = [
    // Posted voucher 1: large + fractional decimal accuracy
    { voucherId: 'jv-1', voucherDate: '2026-04-01', documentStatus: 'posted', accountCode: '1101', accountName: 'صندوق مرکزی', debit: '1000000000.10', credit: '0' },
    { voucherId: 'jv-1', voucherDate: '2026-04-01', documentStatus: 'posted', accountCode: '4101', accountName: 'فروش کالا', debit: '0', credit: '1000000000.10' },
    // Posted voucher 2: expense
    { voucherId: 'jv-2', voucherDate: '2026-04-02', documentStatus: 'posted', accountCode: '5101', accountName: 'بهای تمام‌شده', debit: '600000000.20', credit: '0' },
    { voucherId: 'jv-2', voucherDate: '2026-04-02', documentStatus: 'posted', accountCode: '1101', accountName: 'صندوق مرکزی', debit: '0', credit: '600000000.20' },
    // Draft voucher: MUST be excluded
    { voucherId: 'jv-draft', voucherDate: '2026-04-03', documentStatus: 'draft', accountCode: '4101', accountName: 'فروش کالا', debit: '0', credit: '999999999' },
  ];

  const invoices: RawInvoiceForVatReport[] = [
    // Historic 9% locked snapshot invoice
    {
      id: 'inv-1',
      invoiceNumber: 'INV-1001',
      invoiceType: 'sale',
      invoiceDate: '2026-03-10',
      documentStatus: 'posted',
      subtotal: '1000000',
      discount: '0',
      taxPercent: '10', // Simulates mutated current column; snapshot MUST win!
      taxAmount: '90000',
      totalAmount: '1090000',
      settingsSnapshotJson: JSON.stringify({ appliedVatPercent: '9', taxRuleCode: 'VAT_1402_9' }),
    },
    // Current 10% locked snapshot invoice
    {
      id: 'inv-2',
      invoiceNumber: 'INV-1002',
      invoiceType: 'sale',
      invoiceDate: '2026-04-10',
      documentStatus: 'posted',
      subtotal: '2000000',
      discount: '200000',
      taxPercent: '10',
      taxAmount: '180000',
      totalAmount: '1980000',
      settingsSnapshotJson: JSON.stringify({ appliedVatPercent: '10', taxRuleCode: 'VAT_1403_10' }),
    },
    // Purchase invoice with 10% locked input VAT
    {
      id: 'inv-3',
      invoiceNumber: 'PUR-2001',
      invoiceType: 'purchase',
      invoiceDate: '2026-04-12',
      documentStatus: 'posted',
      subtotal: '1000000',
      discount: '0',
      taxPercent: '10',
      taxAmount: '100000',
      totalAmount: '1100000',
      settingsSnapshotJson: JSON.stringify({ appliedVatPercent: '10', taxRuleCode: 'VAT_1403_10' }),
    },
    // Draft invoice: MUST be excluded
    {
      id: 'inv-draft',
      invoiceNumber: 'DRAFT-1',
      invoiceType: 'sale',
      invoiceDate: '2026-04-15',
      documentStatus: 'draft',
      subtotal: '5000000',
      discount: '0',
      taxPercent: '10',
      taxAmount: '500000',
      totalAmount: '5500000',
      settingsSnapshotJson: JSON.stringify({ appliedVatPercent: '10', taxRuleCode: 'VAT_1403_10' }),
    },
  ];

  const source: ExactReportDataSource = {
    async loadJournalLines() {
      return journalLines;
    },
    async loadInvoices() {
      return invoices;
    },
  };

  const svc = new ExactFinancialReportsService(source);
  const report = await svc.buildExactFinancialSummary({ dateFrom: '2026-03-01', dateTo: '2026-04-30' });

  assert.equal(report.ok, true);
  assert.equal(report.postedJournalCount, 2);
  assert.equal(report.excludedDraftJournalCount, 1);
  assert.equal(report.postedInvoiceCount, 3);
  assert.equal(report.excludedDraftInvoiceCount, 1);

  // Exact Decimal trial balance
  assert.equal(report.trialBalance.isBalanced, true);
  assert.equal(report.trialBalance.difference, '0');
  assert.equal(report.trialBalance.grandTotalDebit, '1600000000.3');
  assert.equal(report.trialBalance.grandTotalCredit, '1600000000.3');

  // Exact P&L (no float drift!)
  assert.equal(report.profitAndLoss.totalRevenue, '1000000000.1');
  assert.equal(report.profitAndLoss.totalExpense, '600000000.2');
  assert.equal(report.profitAndLoss.netProfit, '399999999.9');

  // Exact locked VAT report
  assert.equal(report.vatReport.snapshotCoverageCount, 3);
  assert.equal(report.vatReport.legacyFallbackCount, 0);
  assert.equal(report.vatReport.taxableSales, '2800000');
  assert.equal(report.vatReport.outputVat, '270000');
  assert.equal(report.vatReport.taxablePurchases, '1000000');
  assert.equal(report.vatReport.inputVat, '100000');
  assert.equal(report.vatReport.netVatPayable, '170000');

  const rate9 = report.vatReport.byRate.find((r) => r.vatPercent === '9');
  const rate10 = report.vatReport.byRate.find((r) => r.vatPercent === '10');
  assert.ok(rate9);
  assert.equal(rate9.taxRuleCode, 'VAT_1402_9');
  assert.equal(rate9.outputVat, '90000');
  assert.ok(rate10);
  assert.equal(rate10.netVat, '80000');

  // Reject inverted dates
  await assert.rejects(() =>
    svc.buildExactFinancialSummary({ dateFrom: '2026-05-01', dateTo: '2026-04-01' })
  );
});
