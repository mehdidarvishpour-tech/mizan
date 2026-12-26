import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  ALL_MIZAN_ERROR_CODES,
  MIZAN_ERROR_CATALOG,
  type MizanErrorCode,
  classifyAndBuildMizanError,
  redactSensitiveText,
} from '../shared/mizanErrors.ts';
import {
  type ErrorLogSqlAdapter,
  ErrorLogService,
  type PersistedErrorLogRecord,
} from '../server/errorLogService.ts';
import {
  DocumentCommitService,
  type DocumentCommitStore,
  type VerifiedCommitSummary,
  markTransactionRolledBack,
} from '../server/documentCommitService.ts';
import { SQL_MIGRATIONS, getLatestSchemaVersion } from '../server/sqlMigrations.ts';
import type { PublicUserDto } from '../server/authService.ts';

const tempDirs: string[] = [];
after(() => {
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

class FakeSqlErrorAdapter implements ErrorLogSqlAdapter {
  connected = false;
  rows: Array<Omit<PersistedErrorLogRecord, 'persistedTo'>> = [];
  failNextInsert = false;

  isConnected(): boolean {
    return this.connected;
  }

  async insertErrorLog(record: Omit<PersistedErrorLogRecord, 'persistedTo'>): Promise<void> {
    if (!this.connected || this.failNextInsert) {
      this.failNextInsert = false;
      throw new Error('SQL Server unavailable');
    }
    if (!this.rows.some((r) => r.id === record.id)) {
      this.rows.push({ ...record });
    }
  }

  async listErrorLogs(limit: number): Promise<Array<Omit<PersistedErrorLogRecord, 'persistedTo'>>> {
    if (!this.connected) return [];
    return [...this.rows]
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
      .slice(0, limit);
  }
}

const demoActor: PublicUserDto = {
  id: 'usr-1',
  username: 'admin',
  fullName: 'مدیر فروشگاه',
  groupId: 'grp-admin',
  groupName: 'مدیر سیستم',
  deviceMode: 'desktop',
  permissionMode: 'group',
  isAdmin: true,
  isActive: true,
  mustChangePassword: false,
  lastLoginAt: null,
  rowVersionHex: '0000000000000001',
  permissions: {},
};

describe('مدیریت خطای یکپارچه میزان', () => {
  it('هر ۱۳ نوع خطای الزامی را با کد، مرحله، علت ساده و راه‌حل گام‌به‌گام طبقه‌بندی می‌کند', () => {
    const required: MizanErrorCode[] = [
      'NETWORK_DISCONNECTED',
      'SQL_DISCONNECTED',
      'SQL_AUTH_FAILED',
      'REQUEST_TIMEOUT',
      'INSUFFICIENT_STOCK',
      'DUPLICATE_NUMBER',
      'UNBALANCED_JOURNAL',
      'MISSING_DEFAULT_ACCOUNT',
      'CLOSED_FISCAL_PERIOD',
      'PERMISSION_DENIED',
      'CONCURRENCY_CONFLICT',
      'DISK_OR_DB_FULL',
      'UNKNOWN_ERROR',
    ];

    for (const code of required) {
      assert.ok(ALL_MIZAN_ERROR_CODES.includes(code), `missing code ${code}`);
      const entry = MIZAN_ERROR_CATALOG[code];
      assert.ok(entry.displayCode.startsWith('MZN-'));
      assert.ok(entry.title.length > 0);
      assert.ok(entry.defaultStage.length > 0);
      assert.ok(entry.cause.length > 0);
      assert.ok(entry.steps.length >= 2);
    }

    assert.equal(classifyAndBuildMizanError('Failed to fetch').code, 'NETWORK_DISCONNECTED');
    assert.equal(classifyAndBuildMizanError('دیتابیس در دسترس نیست', { httpStatus: 503 }).code, 'SQL_DISCONNECTED');
    assert.equal(classifyAndBuildMizanError('Login failed for user mizan_app (18456)').code, 'SQL_AUTH_FAILED');
    assert.equal(classifyAndBuildMizanError('ETIMEDOUT waiting for SQL').code, 'REQUEST_TIMEOUT');
    assert.equal(classifyAndBuildMizanError('موجودی کالای تست کافی نیست').code, 'INSUFFICIENT_STOCK');
    assert.equal(classifyAndBuildMizanError('Violation of UNIQUE KEY constraint 2627').code, 'DUPLICATE_NUMBER');
    assert.equal(classifyAndBuildMizanError('سند حسابداری تراز نیست').code, 'UNBALANCED_JOURNAL');
    assert.equal(classifyAndBuildMizanError('حساب پیش‌فرض فروش تعریف نشده').code, 'MISSING_DEFAULT_ACCOUNT');
    assert.equal(classifyAndBuildMizanError('دوره مالی بسته است').code, 'CLOSED_FISCAL_PERIOD');
    assert.equal(classifyAndBuildMizanError('مجوز انجام عملیات ندارید', { httpStatus: 403 }).code, 'PERMISSION_DENIED');
    assert.equal(classifyAndBuildMizanError('rowversion conflict detected').code, 'CONCURRENCY_CONFLICT');
    assert.equal(classifyAndBuildMizanError('Error 9002: transaction log for database is full').code, 'DISK_OR_DB_FULL');
    assert.equal(classifyAndBuildMizanError('Something totally unexpected xyz').code, 'UNKNOWN_ERROR');
  });

  it('رمز عبور، رشته اتصال و توکن‌ها را در پیام و گزارش‌ها کاملاً حذف می‌کند', () => {
    const raw =
      'Server=192.168.1.10\\SQLEXPRESS;Database=MizanDB;User Id=mizan_app;Password=SuperSecret#2026;Authorization: Bearer eyJhbGciOi.abc.def;url=sqlserver://admin:UrlPass99@db.local:1433;json={"encryptedPassword":"EncBlobValue","token":"TokSecret123"}';
    const redacted = redactSensitiveText(raw);

    for (const secret of [
      'SuperSecret#2026',
      '192.168.1.10\\SQLEXPRESS',
      'eyJhbGciOi.abc.def',
      'UrlPass99',
      'EncBlobValue',
      'TokSecret123',
    ]) {
      assert.equal(redacted.includes(secret), false, `secret leaked: ${secret}`);
    }
    assert.match(redacted, /\[REDACTED\]/);
  });

  it('هنگام قطع SQL Server خطا را با متادیتای کامل و پاک‌سازی‌شده در فایل موقت ثبت و پس از اتصال به SQL منتقل می‌کند', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mizan-errlog-'));
    tempDirs.push(tmpDir);
    const adapter = new FakeSqlErrorAdapter();
    const service = new ErrorLogService({ sqlAdapter: adapter, configDir: tmpDir });

    const err1 = classifyAndBuildMizanError(
      'Server=10.0.0.5;Database=MizanDB;Password=MyLeakPass!;Error 18456',
      {
        stage: 'اتصال به SQL Server',
        userId: 'usr-1',
        userName: 'علی حسینی',
        clientId: 'client-pos-01',
        documentId: 'op-doc-1001',
        operationId: 'op-doc-1001',
      }
    );

    const rec1 = await service.recordError(err1, 'server');
    assert.equal(rec1.persistedTo, 'file');
    assert.equal(service.countFallbackEntries(), 1);

    const rawFile = fs.readFileSync(service.getFallbackFilePath(), 'utf8');
    assert.equal(rawFile.includes('MyLeakPass!'), false);
    assert.equal(rawFile.includes('10.0.0.5'), false);
    assert.match(rawFile, /client-pos-01/);
    assert.match(rawFile, /op-doc-1001/);
    assert.match(rawFile, /علی حسینی/);

    // SQL reconnects and receives a second live error
    adapter.connected = true;
    const err2 = classifyAndBuildMizanError('موجودی کافی نیست', {
      userId: 'usr-1',
      userName: 'علی حسینی',
      clientId: 'client-pos-01',
      documentId: 'op-doc-1002',
    });
    const rec2 = await service.recordError(err2, 'client');
    assert.equal(rec2.persistedTo, 'sql');

    // Merged listing shows both SQL + file entries
    const mergedBefore = await service.listRecentErrors(50);
    assert.equal(mergedBefore.logs.length, 2);
    assert.equal(mergedBefore.fallbackCount, 1);

    // Flush temporary file entries into SQL
    const flushRes = await service.flushFallbackToSql();
    assert.equal(flushRes.ok, true);
    assert.equal(flushRes.flushed, 1);
    assert.equal(flushRes.remaining, 0);
    assert.equal(service.countFallbackEntries(), 0);
    assert.equal(adapter.rows.length, 2);

    const mergedAfter = await service.listRecentErrors(50);
    assert.equal(mergedAfter.logs.length, 2);
    assert.equal(mergedAfter.fallbackCount, 0);
    assert.ok(mergedAfter.logs.every((l) => l.persistedTo === 'sql'));
  });

  it('DocumentCommitService هنگام خطای اعتبارسنجی یا Rollback شیء structuredError را بدون نشت رمز برمی‌گرداند', async () => {
    const fakeStore: DocumentCommitStore = {
      async findVerifiedReceiptByOperationId(): Promise<VerifiedCommitSummary | null> {
        return null;
      },
      async executeAtomicCommit(_actor, input, steps) {
        markTransactionRolledBack(
          steps,
          'write_inventory_voucher',
          'موجودی کالای آزمایشی کافی نیست Password=HiddenTxPassword!'
        );
        const structuredError = classifyAndBuildMizanError(
          'موجودی کالای آزمایشی کافی نیست Password=HiddenTxPassword!',
          {
            stage: 'صدور حواله یا رسید انبار',
            userId: demoActor.id,
            userName: demoActor.fullName,
            documentId: input.operationId,
            operationId: input.operationId,
            errorCodeHint: 'INSUFFICIENT_STOCK',
          }
        );
        return {
          ok: false,
          operationId: input.operationId,
          status: 'failed',
          rolledBack: true,
          numbersFinalized: false,
          steps,
          errorCode: 'INSUFFICIENT_STOCK',
          error: structuredError.technicalDetail,
          structuredError,
        };
      },
    };

    const commitService = new DocumentCommitService(fakeStore);

    // Validation failure (unbalanced journal)
    const badJournal = await commitService.commitDocument(demoActor, {
      operationId: 'op-unbal-12345',
      docType: 'journal_voucher',
      journalLines: [
        { accountCode: '1101', accountName: 'صندوق', debit: 1000, credit: 0 },
        { accountCode: '4101', accountName: 'فروش', debit: 0, credit: 500 },
      ],
    });
    assert.equal(badJournal.ok, false);
    assert.equal(badJournal.structuredError?.code, 'UNBALANCED_JOURNAL');
    assert.equal(badJournal.structuredError?.displayCode, 'MZN-ACC-001');

    // Rolled-back insufficient stock
    const rolledBack = await commitService.commitDocument(demoActor, {
      operationId: 'op-stock-12345',
      docType: 'sale_invoice',
      contactId: 'cnt-1',
      items: [{ productId: 'prd-1', quantity: 999 }],
    });
    assert.equal(rolledBack.ok, false);
    assert.equal(rolledBack.rolledBack, true);
    assert.equal(rolledBack.structuredError?.code, 'INSUFFICIENT_STOCK');
    assert.equal(
      rolledBack.structuredError?.technicalDetail.includes('HiddenTxPassword!'),
      false
    );
  });

  it('Migration نسخه ۵ جدول رابطه‌ای dbo.error_logs را بدون ستون JSON payload ایجاد می‌کند', () => {
    assert.equal(getLatestSchemaVersion(), 5);
    const v5 = SQL_MIGRATIONS.find((m) => m.version === 5);
    assert.ok(v5);
    assert.equal(v5.name, '005_unified_error_logs');
    const sqlText = v5.statements.join('\n');
    assert.match(sqlText, /CREATE TABLE dbo\.error_logs/i);
    assert.match(sqlText, /IX_error_logs_created/i);
    assert.match(sqlText, /IX_error_logs_code/i);
    assert.equal(/payload/i.test(sqlText), false);
  });
});
