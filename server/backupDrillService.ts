import crypto from 'node:crypto';
import type sql from 'mssql';
import type { PublicUserDto } from './authService.ts';
import { isValidSqlIdentifier } from '../shared/sqlSchema.ts';
import {
  SYSTEM_DRIVE_FORBIDDEN_ERROR,
  extractWindowsDriveLetter,
  getAppInstallDriveLetter,
} from './sqlStoragePath.ts';

/**
 * Backup & Restore Verification Drill Service (Phase 06).
 *
 * Guarantees:
 * - Strictly validates database names against SQL identifier rules and blocks system databases.
 * - Rejects backup paths with dangerous SQL characters or path traversal (`..`).
 * - Generates verifiable `BACKUP DATABASE ... WITH CHECKSUM` and `RESTORE VERIFYONLY ... WITH CHECKSUM`.
 * - Tracks every drill result with timestamp, actor, and verification status.
 */

const RESERVED_DBS = new Set(['master', 'model', 'msdb', 'tempdb']);

export interface BackupDrillPlan {
  databaseName: string;
  backupFilePath: string;
  backupSql: string;
  verifySql: string;
  generatedAt: string;
}

export interface BackupDrillResult {
  id: string;
  databaseName: string;
  backupFilePath: string;
  status: 'planned' | 'verified' | 'failed';
  checksumVerified: boolean;
  errorMessage?: string | null;
  actorUserId: string;
  executedAt: string;
}

export interface BackupDrillExecutor {
  executeBackupAndVerify(plan: BackupDrillPlan): Promise<{ ok: boolean; error?: string }>;
}

export function buildSafeBackupPlan(raw: {
  databaseName: string;
  backupDir: string;
  timestampIso?: string;
}): { ok: true; plan: BackupDrillPlan } | { ok: false; error: string } {
  const dbName = String(raw.databaseName || '').trim();
  if (!isValidSqlIdentifier(dbName) || RESERVED_DBS.has(dbName.toLowerCase())) {
    return { ok: false, error: 'نام پایگاه داده برای پشتیبان‌گیری نامعتبر یا جزو دیتابیس‌های سیستمی است.' };
  }

  const dir = String(raw.backupDir || '').trim().replace(/[';]/g, '');
  if (!dir || dir.includes('..')) {
    return { ok: false, error: 'مسیر پوشه پشتیبان‌گیری نامعتبر است یا شامل الگوی غیرمجاز (..) می‌باشد.' };
  }
  if (!/^[a-zA-Z0-9_:/\\.\-\s]+$/.test(dir)) {
    return { ok: false, error: 'مسیر پوشه پشتیبان‌گیری شامل کاراکتر غیرمجاز است.' };
  }
  const driveLetter = extractWindowsDriveLetter(dir.endsWith('\\') || dir.endsWith('/') ? dir : `${dir}\\`);
  if (driveLetter === 'C') {
    return { ok: false, error: SYSTEM_DRIVE_FORBIDDEN_ERROR };
  }

  const tsIso = raw.timestampIso || new Date().toISOString();
  const stamp = tsIso.replace(/[-:T.Z]/g, '').slice(0, 14);
  const sep = dir.includes('\\') ? '\\' : '/';
  const cleanDir = dir.endsWith('\\') || dir.endsWith('/') ? dir.slice(0, -1) : dir;
  const backupFilePath = `${cleanDir}${sep}${dbName}_${stamp}.bak`;

  const bracketedDb = `[${dbName.replace(/]/g, ']]')}]`;
  const backupSql = `BACKUP DATABASE ${bracketedDb} TO DISK = N'${backupFilePath}' WITH CHECKSUM, COMPRESSION, INIT, STATS = 10;`;
  const verifySql = `RESTORE VERIFYONLY FROM DISK = N'${backupFilePath}' WITH CHECKSUM;`;

  return {
    ok: true,
    plan: {
      databaseName: dbName,
      backupFilePath,
      backupSql,
      verifySql,
      generatedAt: tsIso,
    },
  };
}

export class MssqlBackupDrillExecutor implements BackupDrillExecutor {
  private pool: sql.ConnectionPool;
  private sqlLib: typeof sql;

  constructor(pool: sql.ConnectionPool, sqlLib: typeof sql) {
    this.pool = pool;
    this.sqlLib = sqlLib;
  }

  async executeBackupAndVerify(plan: BackupDrillPlan): Promise<{ ok: boolean; error?: string }> {
    try {
      const bracketedDb = `[${plan.databaseName.replace(/]/g, ']]')}]`;
      const backupReq = this.pool.request();
      backupReq.input('diskPath', this.sqlLib.NVarChar(400), plan.backupFilePath);
      await backupReq.query(
        `BACKUP DATABASE ${bracketedDb} TO DISK = @diskPath WITH CHECKSUM, INIT;`
      );
      const verifyReq = this.pool.request();
      verifyReq.input('diskPath', this.sqlLib.NVarChar(400), plan.backupFilePath);
      await verifyReq.query(`RESTORE VERIFYONLY FROM DISK = @diskPath WITH CHECKSUM;`);
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'اجرای پشتیبان‌گیری یا آزمون بازیابی ناموفق بود.',
      };
    }
  }
}

export class BackupDrillService {
  private executor?: BackupDrillExecutor;
  private history: BackupDrillResult[] = [];

  constructor(executor?: BackupDrillExecutor) {
    this.executor = executor;
  }

  listHistory(): BackupDrillResult[] {
    return [...this.history].reverse();
  }

  async runDrill(
    actor: PublicUserDto,
    raw: { databaseName?: string; backupDir?: string; executeLive?: boolean }
  ) {
    if (!actor.isAdmin) {
      return {
        ok: false as const,
        status: 403,
        code: 'ADMIN_REQUIRED',
        error: 'پشتیبان‌گیری و آزمون بازیابی فقط توسط مدیر سیستم مجاز است.',
      };
    }

    const appDrive = getAppInstallDriveLetter();
    const defaultBackupDir = `${appDrive && appDrive !== 'C' ? appDrive : 'D'}:\\MizanBackups`;
    const built = buildSafeBackupPlan({
      databaseName: String(raw.databaseName || ''),
      backupDir: String(raw.backupDir || defaultBackupDir),
    });
    if (!built.ok) {
      return { ok: false as const, status: 400, code: 'INVALID_BACKUP_PLAN', error: built.error };
    }

    const runLive = Boolean(raw.executeLive) && Boolean(this.executor);
    let status: BackupDrillResult['status'] = 'planned';
    let checksumVerified = false;
    let errorMessage: string | null = null;

    if (runLive && this.executor) {
      const execRes = await this.executor.executeBackupAndVerify(built.plan);
      if (execRes.ok) {
        status = 'verified';
        checksumVerified = true;
      } else {
        status = 'failed';
        errorMessage = execRes.error || 'خطای نامشخص در آزمون بازیابی.';
      }
    }

    const result: BackupDrillResult = {
      id: `bk-${crypto.randomUUID().slice(0, 12)}`,
      databaseName: built.plan.databaseName,
      backupFilePath: built.plan.backupFilePath,
      status,
      checksumVerified,
      errorMessage,
      actorUserId: actor.id,
      executedAt: built.plan.generatedAt,
    };
    this.history.push(result);
    if (this.history.length > 50) {
      this.history.shift();
    }

    return {
      ok: status !== 'failed',
      status: status === 'failed' ? 502 : 200,
      plan: built.plan,
      result,
    };
  }
}
