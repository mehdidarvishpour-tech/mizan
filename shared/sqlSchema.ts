export type SqlEngine = 'mssql' | 'postgresql' | 'mysql';

export interface SqlCollectionTableDef {
  collectionKey:
    | 'settings'
    | 'accounts'
    | 'branches'
    | 'warehouses'
    | 'warehouseTransfers'
    | 'checks'
    | 'financialAccounts'
    | 'userGroups'
    | 'users'
    | 'journalVouchers'
    | 'contacts'
    | 'products'
    | 'invoices'
    | 'transactions'
    | 'stockMovements'
    | 'cashierShifts'
    | 'inventoryVouchers'
    | 'stocktakingSessions'
    | 'productionBoms'
    | 'productionOrders'
    | 'invoiceAuditLogs'
    | 'networkEvents'
    | 'wordpressOrders'
    | 'reminders'
    | 'documentCounters'
    | 'pendingDeletions'
    | 'userActivityLogs'
    | 'invoiceReturns'
    | 'reportTemplates';
  tableName: string;
  labelFa: string;
}

export const SQL_SINGLETON_KEYS = new Set<string>(['settings', 'documentCounters']);

export const SQL_COLLECTION_TABLES: readonly SqlCollectionTableDef[] = [
  { collectionKey: 'settings', tableName: 'mizan_settings', labelFa: 'تنظیمات فروشگاه' },
  { collectionKey: 'accounts', tableName: 'mizan_accounts', labelFa: 'کدینگ حسابداری' },
  { collectionKey: 'branches', tableName: 'mizan_branches', labelFa: 'شعبه‌ها' },
  { collectionKey: 'warehouses', tableName: 'mizan_warehouses', labelFa: 'انبارها و لوکیشن‌ها' },
  { collectionKey: 'warehouseTransfers', tableName: 'mizan_warehouse_transfers', labelFa: 'انتقال بین انبار' },
  { collectionKey: 'checks', tableName: 'mizan_checks', labelFa: 'چک‌های دریافتی و پرداختی' },
  { collectionKey: 'financialAccounts', tableName: 'mizan_financial_accounts', labelFa: 'صندوق‌ها و بانک‌ها' },
  { collectionKey: 'userGroups', tableName: 'mizan_user_groups', labelFa: 'گروه‌های کاربری' },
  { collectionKey: 'users', tableName: 'mizan_users', labelFa: 'کاربران سامانه' },
  { collectionKey: 'journalVouchers', tableName: 'mizan_journal_vouchers', labelFa: 'اسناد حسابداری' },
  { collectionKey: 'contacts', tableName: 'mizan_contacts', labelFa: 'اشخاص (مشتریان و تأمین‌کنندگان)' },
  { collectionKey: 'products', tableName: 'mizan_products', labelFa: 'کالاها و خدمات' },
  { collectionKey: 'invoices', tableName: 'mizan_invoices', labelFa: 'فاکتورهای فروش و خرید' },
  { collectionKey: 'invoiceReturns', tableName: 'mizan_invoice_returns', labelFa: 'برگشت از فروش و خرید' },
  { collectionKey: 'transactions', tableName: 'mizan_transactions', labelFa: 'تراکنش‌های خزانه‌داری' },
  { collectionKey: 'stockMovements', tableName: 'mizan_stock_movements', labelFa: 'گردش انبار' },
  { collectionKey: 'cashierShifts', tableName: 'mizan_cashier_shifts', labelFa: 'شیفت‌های صندوقدار' },
  { collectionKey: 'inventoryVouchers', tableName: 'mizan_inventory_vouchers', labelFa: 'اسناد و حواله‌های کالا' },
  { collectionKey: 'stocktakingSessions', tableName: 'mizan_stocktaking_sessions', labelFa: 'جلسات انبارگردانی' },
  { collectionKey: 'productionBoms', tableName: 'mizan_production_boms', labelFa: 'فرمول‌های ساخت (BOM)' },
  { collectionKey: 'productionOrders', tableName: 'mizan_production_orders', labelFa: 'دستورهای تولید صنعتی' },
  { collectionKey: 'invoiceAuditLogs', tableName: 'mizan_invoice_audit_logs', labelFa: 'لاگ تغییرات فاکتورها' },
  { collectionKey: 'userActivityLogs', tableName: 'mizan_user_activity_logs', labelFa: 'مانیتورینگ عملکرد کاربران' },
  { collectionKey: 'pendingDeletions', tableName: 'mizan_pending_deletions', labelFa: 'صف تأیید حذف دو‌مرحله‌ای' },
  { collectionKey: 'reportTemplates', tableName: 'mizan_report_templates', labelFa: 'قالب‌های گزارش‌ساز سفارشی' },
  { collectionKey: 'networkEvents', tableName: 'mizan_network_events', labelFa: 'رویدادهای شبکه و کلاینت‌ها' },
  { collectionKey: 'wordpressOrders', tableName: 'mizan_wordpress_orders', labelFa: 'سفارشات فروشگاه وردپرس' },
  { collectionKey: 'reminders', tableName: 'mizan_reminders', labelFa: 'یادآوری‌ها و یادداشت‌ها' },
  { collectionKey: 'documentCounters', tableName: 'mizan_document_counters', labelFa: 'شمارنده‌های اسناد و فاکتورها' },
] as const;

export const SQL_ENGINE_DEFAULTS: Record<
  SqlEngine,
  {
    label: string;
    shortLabel: string;
    defaultPort: number;
    defaultUser: string;
    defaultDb: string;
    hostPlaceholder: string;
  }
> = {
  mssql: {
    label: 'Microsoft SQL Server (T-SQL)',
    shortLabel: 'SQL Server',
    defaultPort: 1433,
    defaultUser: 'sa',
    defaultDb: 'MizanAccounting',
    hostPlaceholder: 'مثال: SERVER\\SQLEXPRESS یا 192.168.1.10',
  },
  postgresql: {
    label: 'PostgreSQL',
    shortLabel: 'PostgreSQL',
    defaultPort: 5432,
    defaultUser: 'postgres',
    defaultDb: 'mizan_accounting',
    hostPlaceholder: 'مثال: 192.168.1.10 یا db.company.ir',
  },
  mysql: {
    label: 'MySQL / MariaDB',
    shortLabel: 'MySQL',
    defaultPort: 3306,
    defaultUser: 'root',
    defaultDb: 'mizan_accounting',
    hostPlaceholder: 'مثال: 192.168.1.10 یا db.company.ir',
  },
};

export interface SqlProvisionStep {
  id: 'validate' | 'connect_server' | 'create_database' | 'create_tables' | 'seed_data' | 'verify_schema';
  title: string;
  status: 'pending' | 'running' | 'done' | 'error' | 'skipped';
  detail?: string;
  durationMs?: number;
}

export interface SqlDiagnosticError {
  code: string;
  title: string;
  step: SqlProvisionStep['id'];
  cause: string;
  solutions: string[];
  rawMessage?: string;
}

export interface SqlConnectionStatus {
  connected: boolean;
  engine?: SqlEngine;
  serverName?: string;
  port?: number;
  databaseName?: string;
  username?: string;
  connectedAt?: string;
  lastSyncAt?: string;
  tableCount?: number;
  rowCounts?: Record<string, number>;
}

export interface SqlProvisionResponse {
  ok: boolean;
  steps: SqlProvisionStep[];
  status?: SqlConnectionStatus;
  seededRecords?: number;
  scriptPreview?: string;
  diagnosis?: SqlDiagnosticError;
}

export interface SqlBatchChange {
  collectionKey: SqlCollectionTableDef['collectionKey'];
  recordId: string;
  op: 'upsert' | 'delete';
  payload?: Record<string, unknown>;
  clientRev?: number;
  updatedBy?: string;
}

const IDENTIFIER_REGEX = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/;
const UNSAFE_HOST_CHARS = /[;="'`\r\n\t\0<>|&$()]/;

export function isValidSqlIdentifier(name: string): boolean {
  return IDENTIFIER_REGEX.test(name.trim());
}

export interface ParsedSqlHost {
  host: string;
  instanceName?: string;
  port?: number;
}

export function parseServerHostAndInstance(raw: string): ParsedSqlHost | null {
  const trimmed = raw.trim().replace(/^\(local\)(?=$|[\\,:])/i, 'localhost');
  if (!trimmed || trimmed.length > 200 || UNSAFE_HOST_CHARS.test(trimmed)) return null;
  if (/^[a-zA-Z]+:\/\//.test(trimmed)) return null; // disallow URI schemes
  if (/\s/.test(trimmed)) return null;

  let hostPart = trimmed;
  let port: number | undefined;
  let instanceName: string | undefined;

  // Handle SQL Server "HOST,PORT" format
  if (hostPart.includes(',')) {
    const parts = hostPart.split(',');
    if (parts.length !== 2) return null;
    hostPart = parts[0].trim();
    const p = Number(parts[1].trim());
    if (!Number.isInteger(p) || p < 1 || p > 65535) return null;
    port = p;
  }

  // Handle SQL Server "HOST\INSTANCE" format
  if (hostPart.includes('\\')) {
    const parts = hostPart.split('\\');
    if (parts.length !== 2) return null;
    hostPart = parts[0].trim() || 'localhost';
    if (hostPart === '.') hostPart = 'localhost';
    const inst = parts[1].trim();
    if (!/^[A-Za-z0-9_]{1,32}$/.test(inst)) return null;
    instanceName = inst;
  }

  // Handle "HOST:PORT" format (when not IPv6 bracketed)
  if (!port && hostPart.includes(':') && !hostPart.startsWith('[')) {
    const idx = hostPart.lastIndexOf(':');
    const maybePort = hostPart.slice(idx + 1);
    const maybeHost = hostPart.slice(0, idx);
    if (/^\d+$/.test(maybePort) && maybeHost && !maybeHost.includes(':')) {
      const p = Number(maybePort);
      if (!Number.isInteger(p) || p < 1 || p > 65535) return null;
      hostPart = maybeHost;
      port = p;
    }
  }

  if (hostPart === '.' || hostPart.toLowerCase() === '(local)') hostPart = 'localhost';
  if (!/^[A-Za-z0-9._\-\[\]:]+$/.test(hostPart)) return null;

  return { host: hostPart, instanceName, port };
}

export function isPrivateOrLocalHost(host: string): boolean {
  const h = host.toLowerCase().trim();
  if (h === 'localhost' || h === '::1' || h === '0.0.0.0' || h === '.') return true;
  if (/^127\./.test(h)) return true;
  if (/^10\./.test(h)) return true;
  if (/^192\.168\./.test(h)) return true;
  const m172 = h.match(/^172\.(\d+)\./);
  if (m172) {
    const octet = Number(m172[1]);
    if (octet >= 16 && octet <= 31) return true;
  }
  return !h.includes('.'); // single-label LAN hostname e.g. SERVER01
}

export function isBlockedMetadataHost(host: string): boolean {
  const h = host.toLowerCase().trim();
  if (h === '169.254.169.254' || h === 'metadata.google.internal' || h === 'metadata.goog') {
    return true;
  }
  if (/^169\.254\./.test(h) || /^fe80:/i.test(h)) return true;
  return false;
}

export function getTableDefByCollection(
  collectionKey: string
): SqlCollectionTableDef | undefined {
  return SQL_COLLECTION_TABLES.find((t) => t.collectionKey === collectionKey);
}

function sqlStringLiteral(val: string, engine: SqlEngine): string {
  const escapedQuotes = val.replace(/'/g, "''");
  if (engine === 'mysql') {
    return `'${escapedQuotes.replace(/\\/g, '\\\\')}'`;
  }
  return `'${escapedQuotes}'`;
}

/**
 * Generates the complete, idempotent SQL setup script for SQL Server, PostgreSQL, or MySQL.
 * Optional `dataSnapshot` appends INSERT/upsert statements for downloading a portable `.sql` backup.
 */
export function generateFullSqlScript(
  engine: SqlEngine,
  rawDbName: string,
  options?: {
    includeData?: boolean;
    dataSnapshot?: Partial<Record<SqlCollectionTableDef['collectionKey'], unknown>>;
  }
): string {
  const dbName = isValidSqlIdentifier(rawDbName)
    ? rawDbName.trim()
    : SQL_ENGINE_DEFAULTS[engine].defaultDb;
  const nowIso = new Date().toISOString();
  const lines: string[] = [];

  lines.push('-- ==========================================================');
  lines.push('-- اسکریپت خودکار ایجاد دیتابیس و جداول نرم‌افزار حسابداری میزان');
  lines.push(`-- موتور دیتابیس: ${SQL_ENGINE_DEFAULTS[engine].label}`);
  lines.push(`-- نام دیتابیس: ${dbName}`);
  lines.push(`-- تاریخ تولید: ${nowIso}`);
  lines.push('-- ==========================================================');
  lines.push('');

  if (engine === 'mssql') {
    lines.push(`IF NOT EXISTS (SELECT name FROM sys.databases WHERE name = N'${dbName}')`);
    lines.push('BEGIN');
    lines.push(`    CREATE DATABASE [${dbName}] COLLATE Persian_100_CI_AI;`);
    lines.push('END;');
    lines.push('GO');
    lines.push(`USE [${dbName}];`);
    lines.push('GO');
    lines.push('');
    lines.push("IF OBJECT_ID(N'dbo.mizan_sync_meta', N'U') IS NULL");
    lines.push('CREATE TABLE [dbo].[mizan_sync_meta] (');
    lines.push('    [meta_key] NVARCHAR(100) NOT NULL PRIMARY KEY,');
    lines.push('    [meta_value] NVARCHAR(MAX) NULL,');
    lines.push('    [updated_at] DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()');
    lines.push(');');
    lines.push('GO');
    lines.push('');

    for (const def of SQL_COLLECTION_TABLES) {
      lines.push(`-- ${def.labelFa}`);
      lines.push(`IF OBJECT_ID(N'dbo.${def.tableName}', N'U') IS NULL`);
      lines.push(`CREATE TABLE [dbo].[${def.tableName}] (`);
      lines.push('    [id] NVARCHAR(128) NOT NULL PRIMARY KEY,');
      lines.push('    [record_code] NVARCHAR(128) NULL,');
      lines.push('    [payload] NVARCHAR(MAX) NOT NULL,');
      lines.push('    [client_rev] BIGINT NOT NULL DEFAULT 1,');
      lines.push('    [updated_by] NVARCHAR(128) NULL,');
      lines.push('    [is_deleted] BIT NOT NULL DEFAULT 0,');
      lines.push('    [created_at] DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),');
      lines.push('    [updated_at] DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()');
      lines.push(');');
      lines.push(
        `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_${def.tableName}_updated' AND object_id = OBJECT_ID(N'dbo.${def.tableName}'))`
      );
      lines.push(
        `    CREATE INDEX [IX_${def.tableName}_updated] ON [dbo].[${def.tableName}] ([updated_at] DESC);`
      );
      lines.push('GO');
      lines.push('');
    }
  } else if (engine === 'postgresql') {
    lines.push(`-- در PostgreSQL ایجاد دیتابیس را در اتصال به postgres اجرا کنید:`);
    lines.push(`-- CREATE DATABASE "${dbName}" WITH ENCODING 'UTF8';`);
    lines.push('');
    lines.push('CREATE TABLE IF NOT EXISTS "mizan_sync_meta" (');
    lines.push('    "meta_key" VARCHAR(100) PRIMARY KEY,');
    lines.push('    "meta_value" TEXT,');
    lines.push('    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()');
    lines.push(');');
    lines.push('');

    for (const def of SQL_COLLECTION_TABLES) {
      lines.push(`-- ${def.labelFa}`);
      lines.push(`CREATE TABLE IF NOT EXISTS "${def.tableName}" (`);
      lines.push('    "id" VARCHAR(128) PRIMARY KEY,');
      lines.push('    "record_code" VARCHAR(128),');
      lines.push('    "payload" JSONB NOT NULL,');
      lines.push('    "client_rev" BIGINT NOT NULL DEFAULT 1,');
      lines.push('    "updated_by" VARCHAR(128),');
      lines.push('    "is_deleted" BOOLEAN NOT NULL DEFAULT FALSE,');
      lines.push('    "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),');
      lines.push('    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()');
      lines.push(');');
      lines.push(
        `CREATE INDEX IF NOT EXISTS "ix_${def.tableName}_updated" ON "${def.tableName}" ("updated_at" DESC);`
      );
      lines.push('');
    }
  } else {
    // mysql
    lines.push(
      `CREATE DATABASE IF NOT EXISTS \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`
    );
    lines.push(`USE \`${dbName}\`;`);
    lines.push('');
    lines.push('CREATE TABLE IF NOT EXISTS `mizan_sync_meta` (');
    lines.push('    `meta_key` VARCHAR(100) NOT NULL PRIMARY KEY,');
    lines.push('    `meta_value` LONGTEXT NULL,');
    lines.push('    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)');
    lines.push(') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;');
    lines.push('');

    for (const def of SQL_COLLECTION_TABLES) {
      lines.push(`-- ${def.labelFa}`);
      lines.push(`CREATE TABLE IF NOT EXISTS \`${def.tableName}\` (`);
      lines.push('    `id` VARCHAR(128) NOT NULL PRIMARY KEY,');
      lines.push('    `record_code` VARCHAR(128) NULL,');
      lines.push('    `payload` LONGTEXT NOT NULL,');
      lines.push('    `client_rev` BIGINT NOT NULL DEFAULT 1,');
      lines.push('    `updated_by` VARCHAR(128) NULL,');
      lines.push('    `is_deleted` TINYINT(1) NOT NULL DEFAULT 0,');
      lines.push('    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),');
      lines.push('    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),');
      lines.push(`    KEY \`ix_${def.tableName}_updated\` (\`updated_at\`)`);
      lines.push(') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;');
      lines.push('');
    }
  }

  // Optional portable data dump for external SSMS / pgAdmin / phpMyAdmin import
  if (options?.includeData && options.dataSnapshot) {
    lines.push('-- ==========================================================');
    lines.push('-- داده‌های فعلی سامانه میزان');
    lines.push('-- ==========================================================');
    lines.push('');

    const backupMetaJson = JSON.stringify({
      app: 'mizan',
      engine,
      databaseName: dbName,
      exportedAt: nowIso,
      tableCount: SQL_COLLECTION_TABLES.length,
    });
    lines.push('-- ثبت فراداده نسخه پشتیبان');
    if (engine === 'mssql') {
      lines.push(
        `MERGE [dbo].[mizan_sync_meta] AS t USING (SELECT N'last_sql_backup' AS meta_key) AS s ON (t.meta_key = s.meta_key) ` +
          `WHEN MATCHED THEN UPDATE SET meta_value = N${sqlStringLiteral(backupMetaJson, engine)}, updated_at = SYSUTCDATETIME() ` +
          `WHEN NOT MATCHED THEN INSERT (meta_key, meta_value) VALUES (N'last_sql_backup', N${sqlStringLiteral(backupMetaJson, engine)});`
      );
    } else if (engine === 'postgresql') {
      lines.push(
        `INSERT INTO "mizan_sync_meta" ("meta_key", "meta_value") VALUES ('last_sql_backup', ${sqlStringLiteral(backupMetaJson, engine)}) ` +
          `ON CONFLICT ("meta_key") DO UPDATE SET "meta_value" = EXCLUDED."meta_value", "updated_at" = NOW();`
      );
    } else {
      lines.push(
        `INSERT INTO \`mizan_sync_meta\` (\`meta_key\`, \`meta_value\`) VALUES ('last_sql_backup', ${sqlStringLiteral(backupMetaJson, engine)}) ` +
          `ON DUPLICATE KEY UPDATE \`meta_value\` = VALUES(\`meta_value\`), \`updated_at\` = CURRENT_TIMESTAMP(3);`
      );
    }
    lines.push('');

    for (const def of SQL_COLLECTION_TABLES) {
      const rawVal = options.dataSnapshot[def.collectionKey];
      if (!rawVal) continue;
      const items: Array<{ id: string; payload: Record<string, unknown> }> = [];
      if (SQL_SINGLETON_KEYS.has(def.collectionKey) && typeof rawVal === 'object' && !Array.isArray(rawVal)) {
        items.push({ id: 'main', payload: rawVal as Record<string, unknown> });
      } else if (Array.isArray(rawVal)) {
        for (const row of rawVal) {
          if (row && typeof row === 'object' && 'id' in row && typeof row.id === 'string') {
            items.push({ id: row.id.slice(0, 120), payload: row as Record<string, unknown> });
          }
        }
      }
      if (items.length === 0) continue;

      lines.push(`-- درج ${items.length} رکورد در ${def.labelFa}`);
      for (const item of items) {
        const jsonStr = JSON.stringify(item.payload);
        const recCode =
          typeof item.payload['code'] === 'string'
            ? item.payload['code']
            : typeof item.payload['invoiceNumber'] === 'string'
              ? item.payload['invoiceNumber']
              : typeof item.payload['voucherNumber'] === 'string'
                ? item.payload['voucherNumber']
                : '';
        if (engine === 'mssql') {
          lines.push(
            `MERGE [dbo].[${def.tableName}] AS t USING (SELECT N${sqlStringLiteral(item.id, engine)} AS id) AS s ON (t.id = s.id) ` +
              `WHEN MATCHED THEN UPDATE SET payload = N${sqlStringLiteral(jsonStr, engine)}, record_code = N${sqlStringLiteral(recCode, engine)}, updated_at = SYSUTCDATETIME() ` +
              `WHEN NOT MATCHED THEN INSERT (id, record_code, payload) VALUES (N${sqlStringLiteral(item.id, engine)}, N${sqlStringLiteral(recCode, engine)}, N${sqlStringLiteral(jsonStr, engine)});`
          );
        } else if (engine === 'postgresql') {
          lines.push(
            `INSERT INTO "${def.tableName}" ("id", "record_code", "payload") VALUES (${sqlStringLiteral(item.id, engine)}, ${sqlStringLiteral(recCode, engine)}, ${sqlStringLiteral(jsonStr, engine)}::jsonb) ` +
              `ON CONFLICT ("id") DO UPDATE SET "record_code" = EXCLUDED."record_code", "payload" = EXCLUDED."payload", "updated_at" = NOW();`
          );
        } else {
          lines.push(
            `INSERT INTO \`${def.tableName}\` (\`id\`, \`record_code\`, \`payload\`) VALUES (${sqlStringLiteral(item.id, engine)}, ${sqlStringLiteral(recCode, engine)}, ${sqlStringLiteral(jsonStr, engine)}) ` +
              `ON DUPLICATE KEY UPDATE \`record_code\` = VALUES(\`record_code\`), \`payload\` = VALUES(\`payload\`), \`updated_at\` = CURRENT_TIMESTAMP(3);`
          );
        }
      }
      lines.push('');
    }
  }

  return lines.join('\n');
}
