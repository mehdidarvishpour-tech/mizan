import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type sql from 'mssql';

import {
  SQL_MIGRATIONS,
  computeMigrationChecksum,
  getLatestSchemaVersion,
} from '../server/sqlMigrations.ts';
import {
  MASTER_SQL_MIGRATIONS,
  buildCompanyDatabaseName,
  decryptTenantDbPassword,
  encryptTenantDbPassword,
  runMasterMigrations,
  validateCompanyDbSpec,
  type CompanyDatabaseConnectionSpec,
} from '../server/masterRegistry.ts';
import {
  TenantPoolManager,
  type ManagedTenantPool,
} from '../server/tenantPoolManager.ts';
import {
  GENESIS_AUDIT_HASH,
  buildChainedAuditRecord,
  canonicalAuditJson,
  verifyAuditChain,
} from '../server/auditChainService.ts';
import type { TenantAuthorizationContext } from '../shared/accountingInvariants.ts';

const tempDirs: string[] = [];
after(() => {
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('فاز ۲-۱. Migration نسخه ۶: تغییرناپذیری، دوره مالی و تریگرهای SQL Server', () => {
  it('نسخه ۶ و مهاجرت‌های بعدی (شامل نسخه ۷) اضافه شده‌اند، شماره‌های نسخه یکتا هستند و چک‌سام همه migrationها معتبر است', () => {
    assert.ok(getLatestSchemaVersion() >= 7);
    const versions = SQL_MIGRATIONS.map((m) => m.version);
    assert.equal(new Set(versions).size, versions.length);
    for (let v = 1; v <= 7; v += 1) {
      assert.ok(versions.includes(v), `Missing migration v${v}`);
    }
    for (const mig of SQL_MIGRATIONS) {
      assert.match(computeMigrationChecksum(mig), /^[0-9a-f]{64}$/);
    }
  });

  it('جداول دوره مالی، نرخ مالیات تاریخ‌دار، ستون‌های چرخه عمر و ارتقای audit_logs وجود دارند', () => {
    const v6 = SQL_MIGRATIONS.find((m) => m.version === 6);
    assert.ok(v6);
    const v6Sql = v6.statements.join('\n');

    assert.match(v6Sql, /CREATE TABLE dbo\.fiscal_periods/i);
    assert.match(v6Sql, /CREATE TABLE dbo\.tax_rule_versions/i);
    assert.match(v6Sql, /CK_fiscal_periods_status/i);
    assert.match(v6Sql, /CK_tax_rule_vat/i);

    for (const col of [
      'document_status',
      'reversal_of_id',
      'adjustment_of_id',
      'fiscal_period_id',
      'settings_snapshot_json',
      'correlation_id',
      'client_id',
    ]) {
      assert.ok(v6Sql.includes(`N'${col}'`), `missing column ${col} in migration v6`);
    }

    for (const auditCol of ['company_id', 'branch_id', 'before_json', 'after_json', 'prev_hash', 'entry_hash']) {
      assert.ok(v6Sql.includes(`N'${auditCol}'`), `missing audit column ${auditCol} in migration v6`);
    }
  });

  it('هر ۹ تریگر SQL Server ضدحذف، ضدویرایش و قفل دوره بسته با کد خطای مشخص ایجاد می‌شوند', () => {
    const v6 = SQL_MIGRATIONS.find((m) => m.version === 6);
    assert.ok(v6);
    const v6Sql = v6.statements.join('\n');

    const expectedTriggers: Array<[string, string]> = [
      ['TR_audit_logs_immutable', '51001'],
      ['TR_stock_movements_immutable', '51002'],
      ['TR_invoices_no_delete', '51003'],
      ['TR_invoices_immutable', '51004'],
      ['TR_journal_vouchers_no_delete', '51005'],
      ['TR_journal_vouchers_immutable', '51006'],
      ['TR_inventory_vouchers_no_delete', '51007'],
      ['TR_journal_vouchers_period_lock', '51008'],
      ['TR_invoices_period_lock', '51009'],
    ];

    for (const [triggerName, errorCode] of expectedTriggers) {
      assert.ok(v6Sql.includes(`CREATE TRIGGER dbo.${triggerName}`), `missing trigger ${triggerName}`);
      assert.ok(v6Sql.includes(`THROW ${errorCode}`), `missing error code ${errorCode} for ${triggerName}`);
      assert.ok(
        v6Sql.includes(`EXEC(N'CREATE TRIGGER dbo.${triggerName}`),
        `trigger ${triggerName} must be wrapped in EXEC(N'...') for batch safety`
      );
    }
  });
});

describe('فاز ۲-۲. رجیستری مرکزی Mizan_MasterDB و ایزوله‌سازی نام/رمز دیتابیس شرکت‌ها', () => {
  it('اسکیمای MasterDB شامل تمام جداول رجیستری، منع کاربر sa و تریگر ممیزی مرکزی است', () => {
    const masterSql = MASTER_SQL_MIGRATIONS.flatMap((m) => m.statements).join('\n');
    for (const tbl of [
      'dbo.companies',
      'dbo.company_databases',
      'dbo.global_users',
      'dbo.user_company_branches',
      'dbo.master_audit_logs',
    ]) {
      assert.ok(masterSql.includes(`CREATE TABLE ${tbl}`), `missing master table ${tbl}`);
    }
    assert.match(masterSql, /CK_company_databases_no_sa/i);
    assert.match(masterSql, /CREATE TRIGGER dbo\.TR_master_audit_logs_immutable/i);
    assert.match(masterSql, /THROW 52001/i);
  });

  it('runMasterMigrations به‌صورت idempotent اجرا می‌شود و تغییر checksum را رد می‌کند', async () => {
    const applied = new Map<number, string>();
    const executedStatements: string[] = [];

    class FakeRequest {
      inputs = new Map<string, unknown>();
      input(name: string, _type: unknown, value: unknown) {
        this.inputs.set(name, value);
        return this;
      }
      async query(queryText: string) {
        if (queryText.includes('SELECT checksum FROM dbo.master_schema_migrations')) {
          const ver = Number(this.inputs.get('version'));
          return { recordset: applied.has(ver) ? [{ checksum: applied.get(ver) }] : [] };
        }
        if (queryText.includes('INSERT INTO dbo.master_schema_migrations')) {
          applied.set(Number(this.inputs.get('version')), String(this.inputs.get('checksum')));
          return { recordset: [] };
        }
        executedStatements.push(queryText);
        return { recordset: [] };
      }
    }

    class FakeTransaction {
      async begin() {}
      async commit() {}
      async rollback() {}
    }

    const fakePool = { request: () => new FakeRequest() } as unknown as sql.ConnectionPool;
    const fakeSql = {
      Int: 'Int',
      NVarChar: () => 'NVarChar',
      Char: () => 'Char',
      Request: FakeRequest,
      Transaction: FakeTransaction,
    } as unknown as typeof sql;

    const first = await runMasterMigrations(fakePool, fakeSql);
    assert.equal(first.currentVersion, 1);
    assert.equal(first.appliedCount, 1);
    assert.ok(executedStatements.length >= MASTER_SQL_MIGRATIONS[0].statements.length);

    const second = await runMasterMigrations(fakePool, fakeSql);
    assert.equal(second.currentVersion, 1);
    assert.equal(second.appliedCount, 0);

    // شبیه‌سازی دستکاری checksum ثبت‌شده
    applied.set(1, 'f'.repeat(64));
    await assert.rejects(() => runMasterMigrations(fakePool, fakeSql), /تغییر غیرمجاز/);
  });

  it('buildCompanyDatabaseName نام‌های امن تولید می‌کند و کدهای نامعتبر را رد می‌کند', () => {
    assert.equal(buildCompanyDatabaseName('acme', false), 'Mizan_Co_ACME');
    assert.equal(buildCompanyDatabaseName('pars-holding 01', false), 'Mizan_Co_PARS_HOLDING_01');
    assert.equal(buildCompanyDatabaseName('demo', true), 'Mizan_Sandbox_DEMO');

    assert.throws(() => buildCompanyDatabaseName('a', false));
    assert.throws(() => buildCompanyDatabaseName('!!!', false));
    assert.throws(() => buildCompanyDatabaseName('A'.repeat(45), false));
  });

  it('encryptTenantDbPassword و decryptTenantDbPassword رمز را بدون افشا رفت‌وبرگشت می‌کنند', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mizan-master-key-'));
    tempDirs.push(tmpDir);

    const plain = 'TenantDb!Secret#2026';
    const env = encryptTenantDbPassword(plain, tmpDir);
    assert.equal(env.encryptionMode, 'aes-256-gcm-dev');
    assert.equal(env.encryptedPassword.includes(plain), false);
    assert.equal(decryptTenantDbPassword(env, tmpDir), plain);
  });

  it('validateCompanyDbSpec کاربر sa و دیتابیس‌های سیستمی SQL Server را مسدود می‌کند', () => {
    const base: CompanyDatabaseConnectionSpec = {
      companyId: 'co-1',
      companyCode: 'ACME',
      isSandbox: false,
      serverHost: '192.168.1.20',
      port: 1433,
      databaseName: 'Mizan_Co_ACME',
      sqlUsername: 'mizan_acme_app',
      sqlPassword: 'Strong#Password2026',
      encryptTls: false,
      trustServerCert: true,
    };
    assert.equal(validateCompanyDbSpec(base).ok, true);

    for (const sysDb of ['master', 'MODEL', 'msdb', 'tempdb']) {
      const r = validateCompanyDbSpec({ ...base, databaseName: sysDb });
      assert.equal(r.ok, false, `system db ${sysDb} must be rejected`);
    }

    for (const badUser of ['sa', 'SA', 'sA']) {
      const r = validateCompanyDbSpec({ ...base, sqlUsername: badUser });
      assert.equal(r.ok, false, `username ${badUser} must be rejected`);
    }
  });
});

describe('فاز ۲-۳. TenantPoolManager: ایزوله‌سازی کامل شرکت/شعبه و کش مستقل Pool', () => {
  const makeSpec = (companyId: string, code: string): CompanyDatabaseConnectionSpec => ({
    companyId,
    companyCode: code,
    isSandbox: false,
    serverHost: '10.0.0.10',
    port: 1433,
    databaseName: buildCompanyDatabaseName(code),
    sqlUsername: `mizan_${code.toLowerCase()}`,
    sqlPassword: 'StrongPassword#2026',
    encryptTls: false,
    trustServerCert: true,
  });

  it('دسترسی به شرکت یا شعبه غیرمجاز را قبل از Resolver یا اتصال مسدود می‌کند (403)', async () => {
    let resolverCalls = 0;
    let connectCalls = 0;

    const mgr = new TenantPoolManager<ManagedTenantPool>({
      resolver: {
        async getCompanyDbSpec(id) {
          resolverCalls += 1;
          return makeSpec(id, id.toUpperCase());
        },
      },
      factory: {
        async createAndConnect(spec) {
          connectCalls += 1;
          return {
            companyId: spec.companyId,
            databaseName: spec.databaseName,
            async close() {},
          };
        },
      },
    });

    const userCtx: TenantAuthorizationContext = {
      userId: 'u-1',
      isSuperAdmin: false,
      allowedCompanyIds: ['co_alpha'],
      allowedBranchesByCompany: { co_alpha: ['br-1'] },
    };

    await assert.rejects(
      () => mgr.getAuthorizedPool(userCtx, 'co_beta', 'br-1'),
      (err: unknown) => {
        const e = err as { code?: string; httpStatus?: number };
        return e.code === 'CROSS_COMPANY_DENIED' && e.httpStatus === 403;
      }
    );
    await assert.rejects(
      () => mgr.getAuthorizedPool(userCtx, 'co_alpha', 'br-2'),
      (err: unknown) => {
        const e = err as { code?: string; httpStatus?: number };
        return e.code === 'CROSS_BRANCH_DENIED' && e.httpStatus === 403;
      }
    );

    assert.equal(resolverCalls, 0);
    assert.equal(connectCalls, 0);

    const pool = await mgr.getAuthorizedPool(userCtx, 'co_alpha', 'br-1');
    assert.equal(pool.databaseName, 'Mizan_Co_CO_ALPHA');
    assert.equal(resolverCalls, 1);
    assert.equal(connectCalls, 1);
  });

  it('برای هر شرکت Pool مستقل کش می‌کند، درخواست‌های هم‌زمان را ادغام می‌کند و eviction/closeAll سالم است', async () => {
    let connectCalls = 0;
    const closed: string[] = [];

    const specs = new Map<string, CompanyDatabaseConnectionSpec>([
      ['co_a', makeSpec('co_a', 'ALPHA')],
      ['co_b', makeSpec('co_b', 'BETA')],
    ]);

    const mgr = new TenantPoolManager<ManagedTenantPool>({
      resolver: {
        async getCompanyDbSpec(id) {
          return specs.get(id) ?? null;
        },
      },
      factory: {
        async createAndConnect(spec) {
          connectCalls += 1;
          await new Promise((r) => setTimeout(r, 15));
          return {
            companyId: spec.companyId,
            databaseName: spec.databaseName,
            async close() {
              closed.push(spec.companyId);
            },
          };
        },
      },
    });

    const superCtx: TenantAuthorizationContext = {
      userId: 'root',
      isSuperAdmin: true,
      allowedCompanyIds: [],
      allowedBranchesByCompany: {},
    };

    const [p1, p2, pB] = await Promise.all([
      mgr.getAuthorizedPool(superCtx, 'co_a'),
      mgr.getAuthorizedPool(superCtx, 'co_a'),
      mgr.getAuthorizedPool(superCtx, 'co_b'),
    ]);
    assert.equal(p1, p2);
    assert.notEqual(p1, pB);
    assert.equal(connectCalls, 2);
    assert.equal(mgr.hasCachedPool('co_a'), true);
    assert.deepEqual(mgr.listCachedCompanyIds().sort(), ['co_a', 'co_b']);

    await assert.rejects(
      () => mgr.getAuthorizedPool(superCtx, 'co_missing'),
      (err: unknown) => {
        const e = err as { code?: string; httpStatus?: number };
        return e.code === 'COMPANY_DB_NOT_FOUND' && e.httpStatus === 404;
      }
    );

    await mgr.evictCompany('co_a');
    assert.equal(mgr.hasCachedPool('co_a'), false);
    assert.deepEqual(closed, ['co_a']);

    await mgr.closeAll();
    assert.deepEqual(mgr.listCachedCompanyIds(), []);
    assert.deepEqual(closed.sort(), ['co_a', 'co_b']);
  });
});

describe('فاز ۲-۴. سرویس زنجیره هش ممیزی (Audit Chain Service)', () => {
  it('کلیدهای حساس را در before/after پاک‌سازی می‌کند و ترتیب کلیدها قطعی است', () => {
    const j1 = canonicalAuditJson({
      b: 2,
      password: 'plain-password',
      nested: { apiKey: 'secret-key', safe: 'ok', salt: 'salt-val-123', token: 'tok-secret-value-99' },
      a: 1,
      amount: BigInt('9007199254740993'),
    });
    const j2 = canonicalAuditJson({
      a: 1,
      amount: BigInt('9007199254740993'),
      b: 2,
      nested: { token: 'tok-secret-value-99', salt: 'salt-val-123', safe: 'ok', apiKey: 'secret-key' },
      password: 'plain-password',
    });

    assert.equal(j1, j2);
    assert.ok(j1);
    assert.equal(j1.includes('plain-password'), false);
    assert.equal(j1.includes('secret-key'), false);
    assert.equal(j1.includes('salt-val-123'), false);
    assert.equal(j1.includes('tok-secret-value-99'), false);
    assert.equal(j1.includes('"token":"[REDACTED]"'), true);
    assert.equal(j1.includes('"safe":"ok"'), true);
    assert.equal(j1.includes('9007199254740993'), true);
  });

  it('زنجیره معتبر تأیید می‌شود و هرگونه دستکاری، حذف یا جابه‌جایی کشف می‌گردد', () => {
    const r1 = buildChainedAuditRecord(
      {
        companyId: 'co_a',
        branchId: 'br-1',
        actorUserId: 'u-admin',
        clientId: 'pos-01',
        action: 'invoice.post',
        entityType: 'invoice',
        entityId: 'inv-1',
        summary: 'ثبت قطعی فاکتور فروش',
        before: { status: 'draft' },
        after: { status: 'posted', total: '1500000' },
        createdAt: '2026-12-26T00:00:00.000Z',
      },
      GENESIS_AUDIT_HASH
    );

    const r2 = buildChainedAuditRecord(
      {
        companyId: 'co_a',
        branchId: 'br-1',
        actorUserId: 'u-admin',
        clientId: 'pos-01',
        action: 'invoice.reverse',
        entityType: 'invoice',
        entityId: 'inv-1',
        summary: 'صدور سند معکوس',
        after: { reversalOf: 'inv-1', total: '1500000' },
        createdAt: '2026-12-26T00:05:00.000Z',
      },
      r1.entryHash
    );

    const r3 = buildChainedAuditRecord(
      {
        companyId: 'co_a',
        branchId: 'br-1',
        actorUserId: 'u-admin',
        action: 'fiscal_period.close',
        entityType: 'fiscal_period',
        entityId: 'fp-1405',
        summary: 'بستن دوره مالی',
        createdAt: '2026-12-26T01:00:00.000Z',
      },
      r2.entryHash
    );

    const ok = verifyAuditChain([r1, r2, r3]);
    assert.deepEqual(ok, { ok: true, checkedCount: 3 });

    // دستکاری محتوای رکورد دوم
    const tampered = verifyAuditChain([
      r1,
      { ...r2, summary: 'دستکاری‌شده' },
      r3,
    ]);
    assert.equal(tampered.ok, false);
    assert.equal(tampered.brokenAtIndex, 1);
    assert.equal(tampered.reason, 'ENTRY_HASH_MISMATCH');

    // حذف رکورد میانی
    const missing = verifyAuditChain([r1, r3]);
    assert.equal(missing.ok, false);
    assert.equal(missing.brokenAtIndex, 1);
    assert.equal(missing.reason, 'PREV_HASH_MISMATCH');

    // جابه‌جایی رکوردها
    const reordered = verifyAuditChain([r2, r1, r3]);
    assert.equal(reordered.ok, false);
    assert.equal(reordered.brokenAtIndex, 0);
    assert.equal(reordered.reason, 'PREV_HASH_MISMATCH');
  });
});
