import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { PublicUserDto } from '../server/authService.ts';
import {
  GENESIS_AUDIT_HASH,
  buildChainedAuditRecord,
  type ChainedAuditRecord,
} from '../server/auditChainService.ts';
import {
  GovernanceService,
  type AuditChainEntryDto,
  type FiscalPeriodRecord,
  type GovernanceStore,
  type TaxRuleVersionRecord,
} from '../server/governanceService.ts';
import type { FiscalPeriodStatus } from '../shared/accountingInvariants.ts';

function makeUser(isAdmin: boolean): PublicUserDto {
  return {
    id: isAdmin ? 'u-admin' : 'u-cashier',
    username: isAdmin ? 'admin' : 'cashier',
    fullName: isAdmin ? 'مدیر سیستم' : 'صندوق‌دار',
    groupId: isAdmin ? 'g-admin' : 'g-cashier',
    groupName: isAdmin ? 'مدیران' : 'صندوق‌داران',
    deviceMode: 'desktop',
    permissionMode: 'group',
    isAdmin,
    isActive: true,
    mustChangePassword: false,
    lastLoginAt: null,
    rowVersionHex: '0000000000000001',
    permissions: isAdmin ? { settings_manage: true, users_manage: true } : { sales_create: true },
  };
}

class InMemoryGovernanceStore implements GovernanceStore {
  periods: FiscalPeriodRecord[] = [];
  taxRules: TaxRuleVersionRecord[] = [];
  audits: Array<AuditChainEntryDto & { raw: ChainedAuditRecord }> = [];
  private nextAuditId = 1;

  private appendAudit(action: string, entityType: string, entityId: string, actor: PublicUserDto, summary: string, beforeObj: unknown, afterObj: unknown): string {
    const prevHash = this.audits.length > 0 ? this.audits[this.audits.length - 1].entryHash : GENESIS_AUDIT_HASH;
    const createdAt = new Date('2026-06-01T10:00:00.000Z').toISOString();
    const rec = buildChainedAuditRecord(
      {
        action,
        entityType,
        entityId,
        actorUserId: actor.id,
        summary,
        before: beforeObj,
        after: afterObj,
        createdAt,
      },
      prevHash
    );
    const id = this.nextAuditId++;
    this.audits.push({
      id,
      action: rec.action,
      entityType: rec.entityType,
      entityId: rec.entityId ?? null,
      actorUserId: rec.actorUserId ?? null,
      clientId: rec.clientId ?? null,
      summary: rec.summary,
      beforeJson: rec.beforeJson ?? null,
      afterJson: rec.afterJson ?? null,
      prevHash: rec.prevHash,
      entryHash: rec.entryHash,
      createdAt: rec.createdAt,
      raw: rec,
    });
    return rec.entryHash;
  }

  async listFiscalPeriods(): Promise<FiscalPeriodRecord[]> {
    return [...this.periods];
  }

  async createFiscalPeriodTx(
    actor: PublicUserDto,
    input: { code: string; title: string; startDate: string; endDate: string }
  ) {
    if (this.periods.some((p) => p.code === input.code)) {
      return { ok: false as const, status: 409, code: 'DUPLICATE_CODE', error: 'کد دوره مالی تکراری است.' };
    }
    const rec: FiscalPeriodRecord = {
      id: `fp-${crypto.randomUUID().slice(0, 8)}`,
      code: input.code,
      title: input.title,
      startDate: input.startDate,
      endDate: input.endDate,
      status: 'open',
      createdAt: '2026-06-01T10:00:00.000Z',
    };
    this.periods.push(rec);
    this.appendAudit('FISCAL_PERIOD_CREATED', 'fiscal_period', rec.id, actor, `ایجاد دوره ${rec.code}`, null, rec);
    return { ok: true as const, record: rec };
  }

  async transitionFiscalPeriodStatusTx(
    actor: PublicUserDto,
    input: { id: string; targetStatus: FiscalPeriodStatus; reason: string }
  ) {
    const idx = this.periods.findIndex((p) => p.id === input.id);
    if (idx < 0) {
      return { ok: false as const, status: 404, code: 'NOT_FOUND', error: 'دوره مالی یافت نشد.' };
    }
    const before = { ...this.periods[idx] };
    const isReopen = before.status !== 'open' && input.targetStatus === 'open';
    const isClosing = input.targetStatus !== 'open';
    const auditEntryHash = this.appendAudit(
      isReopen ? 'FISCAL_PERIOD_REOPENED' : 'FISCAL_PERIOD_STATUS_CHANGED',
      'fiscal_period',
      before.id,
      actor,
      input.reason,
      before,
      { ...before, status: input.targetStatus, reason: input.reason }
    );
    const updated: FiscalPeriodRecord = {
      ...before,
      status: input.targetStatus,
      closedBy: isClosing ? actor.id : null,
      closedAt: isClosing ? '2026-06-01T10:05:00.000Z' : null,
      reopenAuditId: isReopen ? auditEntryHash : before.reopenAuditId ?? null,
    };
    this.periods[idx] = updated;
    return { ok: true as const, record: updated, auditEntryHash };
  }

  async listTaxRules(): Promise<TaxRuleVersionRecord[]> {
    return [...this.taxRules];
  }

  async createTaxRuleTx(
    actor: PublicUserDto,
    input: {
      ruleCode: string;
      effectiveFrom: string;
      effectiveTo?: string;
      vatPercent: string;
      verifiedByAdmin: boolean;
      referenceNote?: string;
    }
  ) {
    const rec: TaxRuleVersionRecord = {
      id: `tx-${crypto.randomUUID().slice(0, 8)}`,
      ruleCode: input.ruleCode,
      effectiveFrom: input.effectiveFrom,
      effectiveTo: input.effectiveTo ?? null,
      vatPercent: input.vatPercent,
      verifiedByAdmin: input.verifiedByAdmin,
      referenceNote: input.referenceNote ?? null,
      createdBy: actor.id,
      createdAt: '2026-06-01T10:00:00.000Z',
    };
    this.taxRules.push(rec);
    this.appendAudit('TAX_RULE_CREATED', 'tax_rule_version', rec.id, actor, `ثبت نرخ ${rec.vatPercent}%`, null, rec);
    return { ok: true as const, record: rec };
  }

  async loadChainedAuditRecords(limit: number): Promise<Array<AuditChainEntryDto & { raw: ChainedAuditRecord }>> {
    return this.audits.slice(-limit);
  }
}

test('GovernanceService enforces admin-only RBAC for sensitive operations', async () => {
  const store = new InMemoryGovernanceStore();
  const svc = new GovernanceService(store);
  const cashier = makeUser(false);

  const fpRes = await svc.createFiscalPeriod(cashier, {
    code: 'FY1405',
    title: 'سال مالی ۱۴۰۵',
    startDate: '2026-03-21',
    endDate: '2027-03-20',
  });
  assert.equal(fpRes.ok, false);
  assert.equal(fpRes.status, 403);

  const trRes = await svc.createTaxRule(cashier, {
    ruleCode: 'VAT_STD',
    effectiveFrom: '2026-03-21',
    vatPercent: '10',
  });
  assert.equal(trRes.ok, false);
  assert.equal(trRes.status, 403);

  const auditRes = await svc.verifyAuditLogChain(cashier);
  assert.equal(auditRes.ok, false);
  assert.equal(auditRes.status, 403);

  const previewRes = svc.previewCompanyProvisioning(cashier, {
    companyCode: 'ACME',
    serverHost: 'sql.local',
    sqlUsername: 'mizan_app',
    sqlPassword: 'StrongPassword#123',
  });
  assert.equal(previewRes.ok, false);
  assert.equal(previewRes.status, 403);
});

test('Fiscal period lifecycle validates dates, enforces reason >= 5 chars, and records reopenAuditId', async () => {
  const store = new InMemoryGovernanceStore();
  const svc = new GovernanceService(store);
  const admin = makeUser(true);

  const badDates = await svc.createFiscalPeriod(admin, {
    code: 'BAD1',
    title: 'بازه نامعتبر',
    startDate: '2026-05-01',
    endDate: '2026-04-01',
  });
  assert.equal(badDates.ok, false);
  assert.equal(badDates.status, 400);

  const created = await svc.createFiscalPeriod(admin, {
    code: 'FY1405',
    title: 'سال مالی ۱۴۰۵',
    startDate: '2026-03-21',
    endDate: '2027-03-20',
  });
  assert.equal(created.ok, true);
  if (!created.ok) return;

  const shortReason = await svc.transitionFiscalPeriodStatus(admin, {
    id: created.record.id,
    targetStatus: 'closed',
    reason: 'کم',
  });
  assert.equal(shortReason.ok, false);
  assert.equal(shortReason.status, 400);

  const closed = await svc.transitionFiscalPeriodStatus(admin, {
    id: created.record.id,
    targetStatus: 'closed',
    reason: 'بستن قطعی پایان سال مالی ۱۴۰۵',
  });
  assert.equal(closed.ok, true);
  if (!closed.ok) return;
  assert.equal(closed.record.status, 'closed');

  const reopened = await svc.transitionFiscalPeriodStatus(admin, {
    id: created.record.id,
    targetStatus: 'open',
    reason: 'بازگشایی مجاز برای ثبت تعدیلات حسابرسی',
  });
  assert.equal(reopened.ok, true);
  if (!reopened.ok) return;
  assert.equal(reopened.record.status, 'open');
  assert.equal(reopened.record.reopenAuditId, reopened.auditEntryHash);
  assert.ok(reopened.record.reopenAuditId && reopened.record.reopenAuditId.length === 64);
});

test('Tax rule creation validates exact Decimal percentage (0..100) and effective date order', async () => {
  const store = new InMemoryGovernanceStore();
  const svc = new GovernanceService(store);
  const admin = makeUser(true);

  const over100 = await svc.createTaxRule(admin, {
    ruleCode: 'VAT_BAD',
    effectiveFrom: '2026-03-21',
    vatPercent: '101.5',
  });
  assert.equal(over100.ok, false);
  assert.equal(over100.status, 400);

  const neg = await svc.createTaxRule(admin, {
    ruleCode: 'VAT_NEG',
    effectiveFrom: '2026-03-21',
    vatPercent: '-1',
  });
  assert.equal(neg.ok, false);
  assert.equal(neg.status, 400);

  const badRange = await svc.createTaxRule(admin, {
    ruleCode: 'VAT_RANGE',
    effectiveFrom: '2026-06-01',
    effectiveTo: '2026-05-01',
    vatPercent: '10',
  });
  assert.equal(badRange.ok, false);
  assert.equal(badRange.status, 400);

  const ok = await svc.createTaxRule(admin, {
    ruleCode: 'vat_std',
    effectiveFrom: '2026-03-21',
    vatPercent: '10.256',
    verifiedByAdmin: true,
    referenceNote: 'بخشنامه رسمی آزمایشی',
  });
  assert.equal(ok.ok, true);
  if (!ok.ok) return;
  assert.equal(ok.record.ruleCode, 'VAT_STD');
  assert.equal(ok.record.vatPercent, '10.26');
  assert.equal(ok.record.verifiedByAdmin, true);
});

test('Audit chain verification passes when intact and detects tampering immediately', async () => {
  const store = new InMemoryGovernanceStore();
  const svc = new GovernanceService(store);
  const admin = makeUser(true);

  await svc.createFiscalPeriod(admin, {
    code: 'FY1405',
    title: 'سال مالی ۱۴۰۵',
    startDate: '2026-03-21',
    endDate: '2027-03-20',
  });
  await svc.createTaxRule(admin, {
    ruleCode: 'VAT_10',
    effectiveFrom: '2026-03-21',
    vatPercent: '10',
    verifiedByAdmin: true,
  });

  const intact = await svc.verifyAuditLogChain(admin);
  assert.equal(intact.ok, true);
  assert.equal(intact.verification.ok, true);
  assert.equal(intact.verification.checkedCount, 2);

  // Tamper with stored summary without recomputing hash
  store.audits[0].raw.summary = 'تغییر غیرمجاز';
  const tampered = await svc.verifyAuditLogChain(admin);
  assert.equal(tampered.ok, true);
  assert.equal(tampered.verification.ok, false);
});

test('Multi-company provisioning preview builds standard DB names, blocks sa, and never leaks password', () => {
  const store = new InMemoryGovernanceStore();
  const svc = new GovernanceService(store);
  const admin = makeUser(true);
  const secretPw = 'UltraSecret!9876';

  const prod = svc.previewCompanyProvisioning(admin, {
    companyCode: 'acme',
    companyName: 'شرکت آکمه',
    isSandbox: false,
    serverHost: 'sql.corp.local',
    port: 1433,
    sqlUsername: 'mizan_acme_app',
    sqlPassword: secretPw,
    encryptTls: true,
    trustServerCert: false,
  });
  assert.equal(prod.ok, true);
  assert.equal(prod.databaseName, 'Mizan_Co_ACME');
  assert.equal(JSON.stringify(prod).includes(secretPw), false);

  const sandbox = svc.previewCompanyProvisioning(admin, {
    companyCode: 'demo',
    isSandbox: true,
    serverHost: 'sql.corp.local',
    port: 1433,
    sqlUsername: 'mizan_demo_app',
    sqlPassword: secretPw,
  });
  assert.equal(sandbox.ok, true);
  assert.equal(sandbox.databaseName, 'Mizan_Sandbox_DEMO');

  const blockedSa = svc.previewCompanyProvisioning(admin, {
    companyCode: 'acme',
    serverHost: 'sql.corp.local',
    port: 1433,
    sqlUsername: 'sa',
    sqlPassword: secretPw,
  });
  assert.equal(blockedSa.ok, false);
  assert.equal(blockedSa.status, 400);

  const badCode = svc.previewCompanyProvisioning(admin, {
    companyCode: 'x',
    serverHost: 'sql.corp.local',
    port: 1433,
    sqlUsername: 'mizan_app',
    sqlPassword: secretPw,
  });
  assert.equal(badCode.ok, false);
  assert.equal(badCode.status, 400);
});
