import crypto from 'node:crypto';
import type sql from 'mssql';
import type { PublicUserDto } from './authService.ts';
import {
  GENESIS_AUDIT_HASH,
  buildChainedAuditRecord,
} from './auditChainService.ts';
import {
  buildCompanyDatabaseName,
  encryptTenantDbPassword,
  validateCompanyDbSpec,
  type CompanyDatabaseConnectionSpec,
  type EncryptedTenantDbPassword,
} from './masterRegistry.ts';
import { runSqlMigrations } from './sqlMigrations.ts';
import {
  type FixedDriveInfo,
  SYSTEM_DRIVE_FORBIDDEN_ERROR,
  buildCreateDatabaseSql,
  getAppInstallDriveLetter,
  selectPreferredDataDirectory,
} from './sqlStoragePath.ts';

/**
 * Multi-Company Independent SQL Database Provisioning Service (Phase 05).
 *
 * Guarantees:
 * - Each company gets an isolated SQL Server database (`Mizan_Co_<CODE>` or `Mizan_Sandbox_<CODE>`).
 * - Blocks `sa`, system databases, and invalid SQL identifiers before touching SQL Server.
 * - Encrypts tenant DB passwords with AES-256-GCM; NEVER exposes plaintext or encrypted secrets in API responses.
 * - Records every provisioning and status transition in `dbo.master_audit_logs` with SHA-256 hash chaining.
 * - Supports safe suspension/reactivation without ever physically deleting a company database.
 */

export interface CompanyPublicRecord {
  id: string;
  code: string;
  name: string;
  nationalId?: string | null;
  economicCode?: string | null;
  baseCurrency: string;
  isSandbox: boolean;
  isActive: boolean;
  databaseName: string;
  serverHost: string;
  instanceName?: string | null;
  port: number;
  sqlUsername: string;
  encryptTls: boolean;
  trustServerCert: boolean;
  schemaVersion: number;
  lastBackupAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProvisionCompanyInput {
  companyCode?: string;
  companyName?: string;
  nationalId?: string;
  economicCode?: string;
  baseCurrency?: string;
  isSandbox?: boolean;
  serverHost?: string;
  instanceName?: string;
  port?: number;
  sqlUsername?: string;
  sqlPassword?: string;
  encryptTls?: boolean;
  trustServerCert?: boolean;
  runPhysicalProvision?: boolean;
}

export interface ProvisionCompanyPersistPayload {
  id: string;
  code: string;
  name: string;
  nationalId?: string | null;
  economicCode?: string | null;
  baseCurrency: string;
  isSandbox: boolean;
  spec: CompanyDatabaseConnectionSpec;
  encrypted: EncryptedTenantDbPassword;
  schemaVersion: number;
}

export interface CompanyDatabaseProvisioner {
  ensureDatabaseAndMigrate(spec: CompanyDatabaseConnectionSpec): Promise<{ schemaVersion: number }>;
}

export interface CompanyRegistryStore {
  listCompanies(): Promise<CompanyPublicRecord[]>;
  findByCodeOrDbName(code: string, databaseName: string): Promise<CompanyPublicRecord | null>;
  createCompanyAndDbTx(
    actor: PublicUserDto,
    payload: ProvisionCompanyPersistPayload
  ): Promise<
    | { ok: true; record: CompanyPublicRecord; auditEntryHash: string }
    | { ok: false; status: number; code: string; error: string }
  >;
  setCompanyActiveTx(
    actor: PublicUserDto,
    input: { companyId: string; isActive: boolean; reason: string }
  ): Promise<
    | { ok: true; record: CompanyPublicRecord; auditEntryHash: string }
    | { ok: false; status: number; code: string; error: string }
  >;
}

export class CompanyProvisioningService {
  private store: CompanyRegistryStore;
  private provisioner?: CompanyDatabaseProvisioner;

  constructor(params: {
    store: CompanyRegistryStore;
    provisioner?: CompanyDatabaseProvisioner;
  }) {
    this.store = params.store;
    this.provisioner = params.provisioner;
  }

  async listCompanies(actor: PublicUserDto) {
    if (!actor.isAdmin) {
      return {
        ok: false as const,
        status: 403,
        code: 'ADMIN_REQUIRED',
        error: 'مشاهده فهرست شرکت‌های ثبت‌شده فقط برای مدیر سیستم مجاز است.',
        companies: [] as CompanyPublicRecord[],
      };
    }
    const companies = await this.store.listCompanies();
    return {
      ok: true as const,
      status: 200,
      companies,
    };
  }

  async provisionCompany(actor: PublicUserDto, raw: ProvisionCompanyInput) {
    if (!actor.isAdmin) {
      return {
        ok: false as const,
        status: 403,
        code: 'ADMIN_REQUIRED',
        error: 'ایجاد و ثبت دیتابیس مستقل شرکت فقط توسط مدیر سیستم مجاز است.',
      };
    }

    const rawCode = String(raw.companyCode || '').trim().toUpperCase();
    const companyName = String(raw.companyName || '').trim().slice(0, 200);
    const isSandbox = Boolean(raw.isSandbox);
    const baseCurrency = String(raw.baseCurrency || 'IRR').trim().toUpperCase().slice(0, 12) || 'IRR';

    if (!companyName || companyName.length < 2) {
      return {
        ok: false as const,
        status: 400,
        code: 'INVALID_COMPANY_NAME',
        error: 'نام شرکت باید حداقل ۲ کاراکتر باشد.',
      };
    }

    let databaseName: string;
    try {
      databaseName = buildCompanyDatabaseName(rawCode, isSandbox);
    } catch (err) {
      return {
        ok: false as const,
        status: 400,
        code: 'INVALID_COMPANY_CODE',
        error: err instanceof Error ? err.message : 'کد شرکت نامعتبر است.',
      };
    }

    const companyId = `co-${crypto.randomUUID()}`;
    const spec: CompanyDatabaseConnectionSpec = {
      companyId,
      companyCode: rawCode,
      isSandbox,
      serverHost: String(raw.serverHost || '').trim(),
      instanceName: raw.instanceName ? String(raw.instanceName).trim() : undefined,
      port: Number(raw.port) || 1433,
      databaseName,
      sqlUsername: String(raw.sqlUsername || '').trim(),
      sqlPassword: String(raw.sqlPassword || ''),
      encryptTls: Boolean(raw.encryptTls),
      trustServerCert: raw.trustServerCert !== false,
    };

    const validSpec = validateCompanyDbSpec(spec);
    if (!validSpec.ok) {
      return {
        ok: false as const,
        status: 400,
        code: 'INVALID_DB_SPEC',
        error: validSpec.error,
      };
    }

    const existing = await this.store.findByCodeOrDbName(rawCode, databaseName);
    if (existing) {
      return {
        ok: false as const,
        status: 409,
        code: 'COMPANY_EXISTS',
        error: `شرکت یا دیتابیس «${databaseName}» قبلاً در رجیستری مرکزی ثبت شده است.`,
      };
    }

    let schemaVersion = 0;
    const shouldProvision = Boolean(raw.runPhysicalProvision) && Boolean(this.provisioner);
    if (shouldProvision && this.provisioner) {
      try {
        const res = await this.provisioner.ensureDatabaseAndMigrate(spec);
        schemaVersion = res.schemaVersion;
      } catch (err) {
        return {
          ok: false as const,
          status: 502,
          code: 'PROVISION_FAILED',
          error: err instanceof Error ? `راه‌اندازی دیتابیس مستقل ناموفق بود: ${err.message}` : 'راه‌اندازی دیتابیس مستقل ناموفق بود.',
        };
      }
    }

    const encrypted = encryptTenantDbPassword(spec.sqlPassword);

    return this.store.createCompanyAndDbTx(actor, {
      id: companyId,
      code: rawCode,
      name: companyName,
      nationalId: raw.nationalId ? String(raw.nationalId).trim().slice(0, 32) : null,
      economicCode: raw.economicCode ? String(raw.economicCode).trim().slice(0, 32) : null,
      baseCurrency,
      isSandbox,
      spec,
      encrypted,
      schemaVersion,
    });
  }

  async setCompanyActiveStatus(
    actor: PublicUserDto,
    raw: { companyId?: string; isActive?: boolean; reason?: string }
  ) {
    if (!actor.isAdmin) {
      return {
        ok: false as const,
        status: 403,
        code: 'ADMIN_REQUIRED',
        error: 'تغییر وضعیت فعال‌بودن شرکت فقط توسط مدیر سیستم مجاز است.',
      };
    }
    const companyId = String(raw.companyId || '').trim();
    const reason = String(raw.reason || '').trim();
    if (!companyId) {
      return {
        ok: false as const,
        status: 400,
        code: 'INVALID_COMPANY_ID',
        error: 'شناسه شرکت نامعتبر است.',
      };
    }
    if (reason.length < 5) {
      return {
        ok: false as const,
        status: 400,
        code: 'REASON_REQUIRED',
        error: 'ثبت علت مشخص (حداقل ۵ کاراکتر) برای تغییر وضعیت شرکت الزامی است.',
      };
    }
    return this.store.setCompanyActiveTx(actor, {
      companyId,
      isActive: Boolean(raw.isActive),
      reason,
    });
  }
}

export class MssqlDatabaseProvisioner implements CompanyDatabaseProvisioner {
  private sqlLib: typeof sql;

  constructor(sqlLib: typeof sql) {
    this.sqlLib = sqlLib;
  }

  async ensureDatabaseAndMigrate(spec: CompanyDatabaseConnectionSpec): Promise<{ schemaVersion: number }> {
    const check = validateCompanyDbSpec(spec);
    if (!check.ok) {
      throw new Error(check.error);
    }
    const safeDbBracketed = `[${spec.databaseName.replace(/]/g, ']]')}]`;

    // Connect to the target server using the provided least-privilege/provisioner credential
    const bootstrapPool = new this.sqlLib.ConnectionPool({
      server: spec.serverHost,
      port: spec.port,
      database: 'master',
      user: spec.sqlUsername,
      password: spec.sqlPassword,
      options: {
        encrypt: spec.encryptTls,
        trustServerCertificate: spec.trustServerCert,
        instanceName: spec.instanceName || undefined,
      },
      connectionTimeout: 12000,
      requestTimeout: 30000,
    });

    await bootstrapPool.connect();
    try {
      const dbCheckReq = bootstrapPool.request();
      dbCheckReq.input('dbName', this.sqlLib.NVarChar(128), spec.databaseName);
      const existsRes = await dbCheckReq.query('SELECT DB_ID(@dbName) AS dbId;');
      if (!existsRes.recordset[0]?.dbId) {
        const drives: FixedDriveInfo[] = [];
        let instanceDefaultDataPath: string | null = null;
        try {
          const drvRes = await bootstrapPool
            .request()
            .query('SELECT fixed_drive_path, free_space_in_bytes FROM sys.dm_os_enumerate_fixed_drives;');
          for (const r of (drvRes.recordset || []) as Array<{ fixed_drive_path?: string; free_space_in_bytes?: number }>) {
            if (!r.fixed_drive_path) continue;
            drives.push({
              drive: String(r.fixed_drive_path).trim(),
              freeSpaceMb: Number(r.free_space_in_bytes || 0) / (1024 * 1024),
            });
          }
        } catch {
          // Ignore if drive inspection isn't permitted
        }
        try {
          const pRes = await bootstrapPool
            .request()
            .query("SELECT CAST(SERVERPROPERTY('InstanceDefaultDataPath') AS NVARCHAR(400)) AS defaultPath;");
          const val = (pRes.recordset?.[0] as { defaultPath?: string | null } | undefined)?.defaultPath;
          instanceDefaultDataPath = val ? String(val).trim() : null;
        } catch {
          instanceDefaultDataPath = null;
        }
        const preferred = selectPreferredDataDirectory(drives, {
          instanceDefaultDataPath,
          appDriveLetter: getAppInstallDriveLetter(),
        });
        if (preferred.reason === 'blocked_system_drive') {
          throw new Error(preferred.error || SYSTEM_DRIVE_FORBIDDEN_ERROR);
        }
        if (preferred.directory) {
          try {
            const dirReq = bootstrapPool.request();
            dirReq.input('dirPath', this.sqlLib.NVarChar(400), preferred.directory);
            await dirReq.query('EXEC master.dbo.xp_create_subdir @dirPath;');
          } catch {
            // Directory may already exist
          }
          const createStmt = buildCreateDatabaseSql(spec.databaseName, preferred.directory);
          await bootstrapPool.request().query(createStmt.sqlText);
        } else {
          await bootstrapPool.request().query(`CREATE DATABASE ${safeDbBracketed};`);
        }
      }
    } finally {
      await bootstrapPool.close().catch(() => undefined);
    }

    const tenantPool = new this.sqlLib.ConnectionPool({
      server: spec.serverHost,
      port: spec.port,
      database: spec.databaseName,
      user: spec.sqlUsername,
      password: spec.sqlPassword,
      options: {
        encrypt: spec.encryptTls,
        trustServerCertificate: spec.trustServerCert,
        instanceName: spec.instanceName || undefined,
      },
      connectionTimeout: 12000,
      requestTimeout: 60000,
    });

    await tenantPool.connect();
    try {
      const migResult = await runSqlMigrations(tenantPool, this.sqlLib);
      return { schemaVersion: migResult.currentVersion };
    } finally {
      await tenantPool.close().catch(() => undefined);
    }
  }
}

export class MssqlCompanyRegistryStore implements CompanyRegistryStore {
  private pool: sql.ConnectionPool;
  private sqlLib: typeof sql;

  constructor(pool: sql.ConnectionPool, sqlLib: typeof sql) {
    this.pool = pool;
    this.sqlLib = sqlLib;
  }

  private mapRow(r: Record<string, unknown>): CompanyPublicRecord {
    return {
      id: String(r.id),
      code: String(r.code),
      name: String(r.name),
      nationalId: r.national_id ? String(r.national_id) : null,
      economicCode: r.economic_code ? String(r.economic_code) : null,
      baseCurrency: String(r.base_currency || 'IRR'),
      isSandbox: Boolean(r.is_sandbox),
      isActive: Boolean(r.is_active),
      databaseName: String(r.database_name),
      serverHost: String(r.server_host),
      instanceName: r.instance_name ? String(r.instance_name) : null,
      port: Number(r.port || 1433),
      sqlUsername: String(r.sql_username),
      encryptTls: Boolean(r.encrypt_tls),
      trustServerCert: Boolean(r.trust_server_cert),
      schemaVersion: Number(r.schema_version || 0),
      lastBackupAt: r.last_backup_at ? new Date(String(r.last_backup_at)).toISOString() : null,
      createdAt: r.created_at ? new Date(String(r.created_at)).toISOString() : new Date().toISOString(),
      updatedAt: r.updated_at ? new Date(String(r.updated_at)).toISOString() : new Date().toISOString(),
    };
  }

  async listCompanies(): Promise<CompanyPublicRecord[]> {
    const res = await this.pool.request().query(`
      SELECT
        c.id, c.code, c.name, c.national_id, c.economic_code, c.base_currency,
        c.is_sandbox, c.is_active, c.created_at, c.updated_at,
        d.server_host, d.instance_name, d.port, d.database_name, d.sql_username,
        d.encrypt_tls, d.trust_server_cert, d.schema_version, d.last_backup_at
      FROM dbo.companies c
      INNER JOIN dbo.company_databases d ON d.company_id = c.id
      ORDER BY c.created_at DESC;
    `);
    return res.recordset.map((row) => this.mapRow(row as Record<string, unknown>));
  }

  async findByCodeOrDbName(code: string, databaseName: string): Promise<CompanyPublicRecord | null> {
    const req = this.pool.request();
    req.input('code', this.sqlLib.NVarChar(32), code);
    req.input('dbName', this.sqlLib.NVarChar(128), databaseName);
    const res = await req.query(`
      SELECT TOP 1
        c.id, c.code, c.name, c.national_id, c.economic_code, c.base_currency,
        c.is_sandbox, c.is_active, c.created_at, c.updated_at,
        d.server_host, d.instance_name, d.port, d.database_name, d.sql_username,
        d.encrypt_tls, d.trust_server_cert, d.schema_version, d.last_backup_at
      FROM dbo.companies c
      INNER JOIN dbo.company_databases d ON d.company_id = c.id
      WHERE c.code = @code OR d.database_name = @dbName;
    `);
    if (res.recordset.length === 0) return null;
    return this.mapRow(res.recordset[0] as Record<string, unknown>);
  }

  private async appendMasterAuditInTx(
    tx: sql.Transaction,
    params: {
      companyId: string;
      actorUserId: string;
      action: string;
      entityType: string;
      entityId: string;
      summary: string;
      before: unknown;
      after: unknown;
    }
  ): Promise<string> {
    const prevRes = await new this.sqlLib.Request(tx).query(
      'SELECT TOP 1 entry_hash FROM dbo.master_audit_logs ORDER BY id DESC;'
    );
    const prevHash = prevRes.recordset[0]?.entry_hash
      ? String(prevRes.recordset[0].entry_hash).trim()
      : GENESIS_AUDIT_HASH;

    const chained = buildChainedAuditRecord(
      {
        companyId: params.companyId,
        actorUserId: params.actorUserId,
        action: params.action,
        entityType: params.entityType,
        entityId: params.entityId,
        summary: params.summary,
        before: params.before,
        after: params.after,
      },
      prevHash
    );

    const ins = new this.sqlLib.Request(tx);
    ins.input('companyId', this.sqlLib.NVarChar(64), params.companyId);
    ins.input('actorUserId', this.sqlLib.NVarChar(64), params.actorUserId);
    ins.input('action', this.sqlLib.NVarChar(80), chained.action);
    ins.input('entityType', this.sqlLib.NVarChar(64), chained.entityType);
    ins.input('entityId', this.sqlLib.NVarChar(128), chained.entityId);
    ins.input('summary', this.sqlLib.NVarChar(500), chained.summary);
    ins.input('beforeJson', this.sqlLib.NVarChar(this.sqlLib.MAX), chained.beforeJson);
    ins.input('afterJson', this.sqlLib.NVarChar(this.sqlLib.MAX), chained.afterJson);
    ins.input('prevHash', this.sqlLib.Char(64), chained.prevHash);
    ins.input('entryHash', this.sqlLib.Char(64), chained.entryHash);
    await ins.query(`
      INSERT INTO dbo.master_audit_logs (
        company_id, actor_user_id, action, entity_type, entity_id,
        summary, before_json, after_json, prev_hash, entry_hash
      ) VALUES (
        @companyId, @actorUserId, @action, @entityType, @entityId,
        @summary, @beforeJson, @afterJson, @prevHash, @entryHash
      );
    `);
    return chained.entryHash;
  }

  async createCompanyAndDbTx(actor: PublicUserDto, payload: ProvisionCompanyPersistPayload) {
    const tx = new this.sqlLib.Transaction(this.pool);
    await tx.begin();
    try {
      const cReq = new this.sqlLib.Request(tx);
      cReq.input('id', this.sqlLib.NVarChar(64), payload.id);
      cReq.input('code', this.sqlLib.NVarChar(32), payload.code);
      cReq.input('name', this.sqlLib.NVarChar(200), payload.name);
      cReq.input('nationalId', this.sqlLib.NVarChar(32), payload.nationalId ?? null);
      cReq.input('economicCode', this.sqlLib.NVarChar(32), payload.economicCode ?? null);
      cReq.input('baseCurrency', this.sqlLib.NVarChar(12), payload.baseCurrency);
      cReq.input('isSandbox', this.sqlLib.Bit, payload.isSandbox ? 1 : 0);
      await cReq.query(`
        INSERT INTO dbo.companies (
          id, code, name, national_id, economic_code, base_currency, is_sandbox, is_active
        ) VALUES (
          @id, @code, @name, @nationalId, @economicCode, @baseCurrency, @isSandbox, 1
        );
      `);

      const dReq = new this.sqlLib.Request(tx);
      dReq.input('companyId', this.sqlLib.NVarChar(64), payload.id);
      dReq.input('host', this.sqlLib.NVarChar(200), payload.spec.serverHost);
      dReq.input('instance', this.sqlLib.NVarChar(80), payload.spec.instanceName ?? null);
      dReq.input('port', this.sqlLib.Int, payload.spec.port);
      dReq.input('dbName', this.sqlLib.NVarChar(128), payload.spec.databaseName);
      dReq.input('sqlUser', this.sqlLib.NVarChar(128), payload.spec.sqlUsername);
      dReq.input('encPw', this.sqlLib.NVarChar(this.sqlLib.MAX), payload.encrypted.encryptedPassword);
      dReq.input('encMode', this.sqlLib.NVarChar(32), payload.encrypted.encryptionMode);
      dReq.input('iv', this.sqlLib.NVarChar(64), payload.encrypted.iv);
      dReq.input('authTag', this.sqlLib.NVarChar(64), payload.encrypted.authTag);
      dReq.input('tls', this.sqlLib.Bit, payload.spec.encryptTls ? 1 : 0);
      dReq.input('trustCert', this.sqlLib.Bit, payload.spec.trustServerCert ? 1 : 0);
      dReq.input('schemaVersion', this.sqlLib.Int, payload.schemaVersion);
      await dReq.query(`
        INSERT INTO dbo.company_databases (
          company_id, server_host, instance_name, port, database_name, sql_username,
          encrypted_password, encryption_mode, iv, auth_tag, encrypt_tls, trust_server_cert, schema_version
        ) VALUES (
          @companyId, @host, @instance, @port, @dbName, @sqlUser,
          @encPw, @encMode, @iv, @authTag, @tls, @trustCert, @schemaVersion
        );
      `);

      const nowIso = new Date().toISOString();
      const publicRecord: CompanyPublicRecord = {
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
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const auditEntryHash = await this.appendMasterAuditInTx(tx, {
        companyId: payload.id,
        actorUserId: actor.id,
        action: 'COMPANY_DB_PROVISIONED',
        entityType: 'company',
        entityId: payload.id,
        summary: `ثبت شرکت ${payload.code} با دیتابیس مستقل ${payload.spec.databaseName}`,
        before: null,
        after: publicRecord,
      });

      await tx.commit();
      return { ok: true as const, record: publicRecord, auditEntryHash };
    } catch (err) {
      await tx.rollback().catch(() => undefined);
      const msg = err instanceof Error ? err.message : 'خطا در ثبت شرکت در رجیستری مرکزی.';
      return { ok: false as const, status: 500, code: 'DB_ERROR', error: msg };
    }
  }

  async setCompanyActiveTx(
    actor: PublicUserDto,
    input: { companyId: string; isActive: boolean; reason: string }
  ) {
    const tx = new this.sqlLib.Transaction(this.pool);
    await tx.begin();
    try {
      const sel = new this.sqlLib.Request(tx);
      sel.input('id', this.sqlLib.NVarChar(64), input.companyId);
      const existingRes = await sel.query(`
        SELECT TOP 1
          c.id, c.code, c.name, c.national_id, c.economic_code, c.base_currency,
          c.is_sandbox, c.is_active, c.created_at, c.updated_at,
          d.server_host, d.instance_name, d.port, d.database_name, d.sql_username,
          d.encrypt_tls, d.trust_server_cert, d.schema_version, d.last_backup_at
        FROM dbo.companies c
        INNER JOIN dbo.company_databases d ON d.company_id = c.id
        WHERE c.id = @id;
      `);
      if (existingRes.recordset.length === 0) {
        await tx.rollback();
        return { ok: false as const, status: 404, code: 'NOT_FOUND', error: 'شرکت موردنظر یافت نشد.' };
      }
      const before = this.mapRow(existingRes.recordset[0] as Record<string, unknown>);

      const upd = new this.sqlLib.Request(tx);
      upd.input('id', this.sqlLib.NVarChar(64), input.companyId);
      upd.input('isActive', this.sqlLib.Bit, input.isActive ? 1 : 0);
      await upd.query(`
        UPDATE dbo.companies
        SET is_active = @isActive, updated_at = SYSUTCDATETIME()
        WHERE id = @id;
      `);

      const after: CompanyPublicRecord = {
        ...before,
        isActive: input.isActive,
        updatedAt: new Date().toISOString(),
      };

      const auditEntryHash = await this.appendMasterAuditInTx(tx, {
        companyId: before.id,
        actorUserId: actor.id,
        action: input.isActive ? 'COMPANY_REACTIVATED' : 'COMPANY_SUSPENDED',
        entityType: 'company',
        entityId: before.id,
        summary: input.reason,
        before,
        after,
      });

      await tx.commit();
      return { ok: true as const, record: after, auditEntryHash };
    } catch (err) {
      await tx.rollback().catch(() => undefined);
      const msg = err instanceof Error ? err.message : 'خطا در تغییر وضعیت شرکت.';
      return { ok: false as const, status: 500, code: 'DB_ERROR', error: msg };
    }
  }
}
