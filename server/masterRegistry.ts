import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type sql from 'mssql';
import { resolveMizanConfigDir, validateSqlServerConfigInput } from './sqlConfigStore.ts';
import { isValidSqlIdentifier } from '../shared/sqlSchema.ts';
import type { SqlMigrationDefinition } from './sqlMigrations.ts';

/**
 * Central Control Plane schema (Mizan_MasterDB) for multi-company DB-per-tenant architecture.
 * Each company receives an independent SQL Server database (Mizan_Co_<CODE> or Mizan_Sandbox_<CODE>).
 */
export const MASTER_SQL_MIGRATIONS: SqlMigrationDefinition[] = [
  {
    version: 1,
    name: '001_master_company_registry',
    description: 'ساخت رجیستری مرکزی شرکت‌ها، دیتابیس‌های مستقل، کاربران سراسری و نگاشت دسترسی شرکت/شعبه',
    statements: [
      `IF OBJECT_ID(N'dbo.companies', N'U') IS NULL
      CREATE TABLE dbo.companies (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        code NVARCHAR(32) NOT NULL,
        name NVARCHAR(200) NOT NULL,
        national_id NVARCHAR(32) NULL,
        economic_code NVARCHAR(32) NULL,
        base_currency NVARCHAR(12) NOT NULL DEFAULT N'IRR',
        is_sandbox BIT NOT NULL DEFAULT 0,
        is_active BIT NOT NULL DEFAULT 1,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        rv ROWVERSION NOT NULL,
        CONSTRAINT UQ_companies_code UNIQUE (code)
      );`,

      `IF OBJECT_ID(N'dbo.company_databases', N'U') IS NULL
      CREATE TABLE dbo.company_databases (
        company_id NVARCHAR(64) NOT NULL PRIMARY KEY,
        server_host NVARCHAR(200) NOT NULL,
        instance_name NVARCHAR(80) NULL,
        port INT NOT NULL DEFAULT 1433,
        database_name NVARCHAR(128) NOT NULL,
        sql_username NVARCHAR(128) NOT NULL,
        encrypted_password NVARCHAR(MAX) NOT NULL,
        encryption_mode NVARCHAR(32) NOT NULL,
        iv NVARCHAR(64) NULL,
        auth_tag NVARCHAR(64) NULL,
        encrypt_tls BIT NOT NULL DEFAULT 0,
        trust_server_cert BIT NOT NULL DEFAULT 1,
        schema_version INT NOT NULL DEFAULT 0,
        last_backup_at DATETIME2 NULL,
        updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        rv ROWVERSION NOT NULL,
        CONSTRAINT UQ_company_databases_name UNIQUE (database_name),
        CONSTRAINT CK_company_databases_no_sa CHECK (LOWER(sql_username) <> N'sa'),
        CONSTRAINT FK_company_databases_company FOREIGN KEY (company_id) REFERENCES dbo.companies(id)
      );`,

      `IF OBJECT_ID(N'dbo.global_users', N'U') IS NULL
      CREATE TABLE dbo.global_users (
        id NVARCHAR(64) NOT NULL PRIMARY KEY,
        username NVARCHAR(80) NOT NULL,
        full_name NVARCHAR(160) NOT NULL,
        password_hash NVARCHAR(256) NOT NULL,
        password_salt NVARCHAR(128) NOT NULL,
        password_algo NVARCHAR(32) NOT NULL DEFAULT N'scrypt',
        password_params NVARCHAR(80) NOT NULL DEFAULT N'N=16384,r=8,p=1,k=64',
        is_super_admin BIT NOT NULL DEFAULT 0,
        is_active BIT NOT NULL DEFAULT 1,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        rv ROWVERSION NOT NULL,
        CONSTRAINT UQ_global_users_username UNIQUE (username)
      );`,

      `IF OBJECT_ID(N'dbo.user_company_branches', N'U') IS NULL
      CREATE TABLE dbo.user_company_branches (
        user_id NVARCHAR(64) NOT NULL,
        company_id NVARCHAR(64) NOT NULL,
        branch_id NVARCHAR(64) NOT NULL,
        role_code NVARCHAR(48) NOT NULL DEFAULT N'viewer',
        is_active BIT NOT NULL DEFAULT 1,
        granted_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        CONSTRAINT PK_user_company_branches PRIMARY KEY (user_id, company_id, branch_id),
        CONSTRAINT FK_ucb_user FOREIGN KEY (user_id) REFERENCES dbo.global_users(id),
        CONSTRAINT FK_ucb_company FOREIGN KEY (company_id) REFERENCES dbo.companies(id)
      );`,

      `IF OBJECT_ID(N'dbo.master_audit_logs', N'U') IS NULL
      CREATE TABLE dbo.master_audit_logs (
        id BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        company_id NVARCHAR(64) NULL,
        actor_user_id NVARCHAR(64) NULL,
        action NVARCHAR(80) NOT NULL,
        entity_type NVARCHAR(64) NOT NULL,
        entity_id NVARCHAR(128) NULL,
        summary NVARCHAR(500) NOT NULL,
        before_json NVARCHAR(MAX) NULL,
        after_json NVARCHAR(MAX) NULL,
        prev_hash CHAR(64) NOT NULL,
        entry_hash CHAR(64) NOT NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
      );`,

      `IF OBJECT_ID(N'dbo.TR_master_audit_logs_immutable', N'TR') IS NULL
      EXEC(N'CREATE TRIGGER dbo.TR_master_audit_logs_immutable ON dbo.master_audit_logs
      INSTEAD OF UPDATE, DELETE AS
      BEGIN
        SET NOCOUNT ON;
        THROW 52001, N''ویرایش یا حذف گزارش ممیزی مرکزی (master_audit_logs) ممنوع است.'', 1;
      END;');`,
    ],
  },
];

const RESERVED_SQL_DATABASES = new Set(['master', 'model', 'msdb', 'tempdb']);

/**
 * Generates a deterministic, SQL-safe independent database name per company.
 * Real companies: Mizan_Co_<CODE>, Sandbox/Test companies: Mizan_Sandbox_<CODE>.
 */
export function buildCompanyDatabaseName(companyCode: string, isSandbox = false): string {
  const clean = String(companyCode || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  if (!clean || clean.length < 2 || clean.length > 40) {
    throw new Error('کد شرکت باید شامل ۲ تا ۴۰ کاراکتر انگلیسی، عدد یا خط زیر (_) باشد.');
  }
  const dbName = `${isSandbox ? 'Mizan_Sandbox_' : 'Mizan_Co_'}${clean}`;
  if (!isValidSqlIdentifier(dbName) || RESERVED_SQL_DATABASES.has(dbName.toLowerCase())) {
    throw new Error('نام دیتابیس تولیدشده برای شرکت نامعتبر است.');
  }
  return dbName;
}

const DEV_KEY_FILENAME = '.mizan-dev-key';

function getOrCreateMasterKey(configDir?: string): Buffer {
  const envKey = process.env['MIZAN_MASTER_KEY']?.trim() || process.env['MIZAN_CONFIG_KEY']?.trim();
  if (envKey) {
    return crypto.createHash('sha256').update(envKey, 'utf8').digest();
  }
  const dir = resolveMizanConfigDir(configDir);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const keyPath = path.join(dir, DEV_KEY_FILENAME);
  if (fs.existsSync(keyPath)) {
    const buf = Buffer.from(fs.readFileSync(keyPath, 'utf8').trim(), 'hex');
    if (buf.length === 32) return buf;
  }
  const next = crypto.randomBytes(32);
  fs.writeFileSync(keyPath, next.toString('hex'), { encoding: 'utf8', mode: 0o600 });
  return next;
}

export interface EncryptedTenantDbPassword {
  encryptedPassword: string;
  encryptionMode: 'aes-256-gcm-dev';
  iv: string;
  authTag: string;
}

export function encryptTenantDbPassword(
  plainPassword: string,
  configDir?: string
): EncryptedTenantDbPassword {
  const key = getOrCreateMasterKey(configDir);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainPassword, 'utf8'), cipher.final()]);
  return {
    encryptedPassword: encrypted.toString('base64'),
    encryptionMode: 'aes-256-gcm-dev',
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
  };
}

export function decryptTenantDbPassword(
  envelope: EncryptedTenantDbPassword,
  configDir?: string
): string {
  const key = getOrCreateMasterKey(configDir);
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(envelope.iv, 'base64')
  );
  decipher.setAuthTag(Buffer.from(envelope.authTag, 'base64'));
  const dec = Buffer.concat([
    decipher.update(Buffer.from(envelope.encryptedPassword, 'base64')),
    decipher.final(),
  ]);
  return dec.toString('utf8');
}

export interface CompanyDatabaseConnectionSpec {
  companyId: string;
  companyCode: string;
  isSandbox: boolean;
  serverHost: string;
  instanceName?: string;
  port: number;
  databaseName: string;
  sqlUsername: string;
  sqlPassword: string;
  encryptTls: boolean;
  trustServerCert: boolean;
}

export function validateCompanyDbSpec(
  spec: CompanyDatabaseConnectionSpec
): { ok: true } | { ok: false; error: string } {
  if (!spec.companyId?.trim()) {
    return { ok: false, error: 'شناسه شرکت الزامی است.' };
  }
  if (RESERVED_SQL_DATABASES.has((spec.databaseName || '').toLowerCase())) {
    return { ok: false, error: 'استفاده از دیتابیس‌های سیستمی SQL Server برای شرکت ممنوع است.' };
  }
  const check = validateSqlServerConfigInput({
    server: spec.serverHost,
    instanceName: spec.instanceName,
    port: spec.port,
    database: spec.databaseName,
    username: spec.sqlUsername,
    password: spec.sqlPassword,
    encrypt: spec.encryptTls,
    trustServerCertificate: spec.trustServerCert,
  });
  if (!check.ok) {
    return { ok: false, error: check.error };
  }
  return { ok: true };
}

export async function runMasterMigrations(
  masterPool: sql.ConnectionPool,
  sqlLib: typeof sql
): Promise<{ currentVersion: number; appliedCount: number }> {
  await masterPool.request().query(`
    IF OBJECT_ID(N'dbo.master_schema_migrations', N'U') IS NULL
    CREATE TABLE dbo.master_schema_migrations (
      version INT NOT NULL PRIMARY KEY,
      name NVARCHAR(160) NOT NULL,
      checksum CHAR(64) NOT NULL,
      applied_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
    );
  `);

  let appliedCount = 0;
  let currentVersion = 0;

  for (const mig of MASTER_SQL_MIGRATIONS) {
    const checksum = crypto
      .createHash('sha256')
      .update(mig.statements.join('\n---\n'), 'utf8')
      .digest('hex');

    const checkReq = masterPool.request();
    checkReq.input('version', sqlLib.Int, mig.version);
    const existing = await checkReq.query(
      'SELECT checksum FROM dbo.master_schema_migrations WHERE version = @version;'
    );
    if (existing.recordset.length > 0) {
      const saved = String(existing.recordset[0].checksum || '').trim();
      if (saved !== checksum) {
        throw new Error(`تغییر غیرمجاز در master migration شماره ${mig.version} شناسایی شد.`);
      }
      currentVersion = Math.max(currentVersion, mig.version);
      continue;
    }

    const tx = new sqlLib.Transaction(masterPool);
    await tx.begin();
    try {
      for (const stmt of mig.statements) {
        await new sqlLib.Request(tx).query(stmt);
      }
      const ins = new sqlLib.Request(tx);
      ins.input('version', sqlLib.Int, mig.version);
      ins.input('name', sqlLib.NVarChar(160), mig.name);
      ins.input('checksum', sqlLib.Char(64), checksum);
      await ins.query(
        'INSERT INTO dbo.master_schema_migrations (version, name, checksum) VALUES (@version, @name, @checksum);'
      );
      await tx.commit();
      appliedCount += 1;
      currentVersion = Math.max(currentVersion, mig.version);
    } catch (err) {
      await tx.rollback().catch(() => undefined);
      throw err;
    }
  }

  return { currentVersion, appliedCount };
}
