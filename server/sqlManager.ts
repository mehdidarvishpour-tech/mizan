import crypto from 'node:crypto';
import sql from 'mssql';
import mysql from 'mysql2/promise';
import pg from 'pg';
import {
  SQL_COLLECTION_TABLES,
  SQL_ENGINE_DEFAULTS,
  SQL_SINGLETON_KEYS,
  type SqlBatchChange,
  type SqlConnectionStatus,
  type SqlDiagnosticError,
  type SqlEngine,
  type SqlProvisionResponse,
  type SqlProvisionStep,
  generateFullSqlScript,
  getTableDefByCollection,
  isBlockedMetadataHost,
  isPrivateOrLocalHost,
  isValidSqlIdentifier,
  parseServerHostAndInstance,
} from '../shared/sqlSchema.ts';
import {
  type FixedDriveInfo,
  SYSTEM_DRIVE_FORBIDDEN_ERROR,
  buildCreateDatabaseSql,
  getAppInstallDriveLetter,
  selectPreferredDataDirectory,
} from './sqlStoragePath.ts';

const { Pool: PgPool } = pg;

export const SQL_SESSION_COOKIE_NAME = 'mizan_sql_sid';

export interface SqlConnectionParams {
  engine: SqlEngine;
  serverName: string;
  port?: number;
  databaseName?: string;
  username?: string;
  password?: string;
  encrypt?: boolean;
  trustServerCertificate?: boolean;
}

interface StoredSqlSession {
  engine: SqlEngine;
  host: string;
  instanceName?: string;
  port: number;
  serverDisplay: string;
  databaseName: string;
  username: string;
  password: string;
  encrypt: boolean;
  trustServerCertificate: boolean;
  connectedAt: string;
  lastSyncAt?: string;
  lastTableCount?: number;
  lastRowCounts?: Record<string, number>;
}

const sqlSessions = new Map<string, StoredSqlSession>();

function sanitizeRawError(msg: string, secret?: string): string {
  let out = String(msg || '').replace(/[\r\n]+/g, ' ').trim();
  if (secret && secret.length >= 2) {
    out = out.split(secret).join('***');
  }
  return out.slice(0, 320);
}

export function diagnoseSqlError(
  err: unknown,
  step: SqlProvisionStep['id'],
  params: {
    engine: SqlEngine;
    host: string;
    port: number;
    databaseName: string;
    username: string;
    instanceName?: string;
    password?: string;
  }
): SqlDiagnosticError {
  const anyErr = err as { code?: string; number?: number; errno?: number; originalError?: { code?: string; number?: number; message?: string }; message?: string };
  const rawCode = String(
    anyErr?.code || anyErr?.originalError?.code || anyErr?.number || anyErr?.originalError?.number || anyErr?.errno || 'UNKNOWN'
  );
  const rawMsg = sanitizeRawError(
    anyErr?.originalError?.message || anyErr?.message || String(err),
    params.password
  );
  const lower = `${rawCode} ${rawMsg}`.toLowerCase();
  const isLocal = isPrivateOrLocalHost(params.host);
  const engineLabel = SQL_ENGINE_DEFAULTS[params.engine].shortLabel;

  const cloudLanNote = isLocal
    ? [
        'اگر این برنامه هم‌اکنون روی محیط وب/ابری اجرا می‌شود، سرور ابری به آدرس‌های محلی یا شبکه داخلی (مثل localhost یا 192.168.x.x) دسترسی مستقیم ندارد. برنامه را روی همان سرور/شبکه داخلی اجرا کنید، یا از IP عمومی و VPN امن استفاده نمایید.',
        'می‌توانید فایل اسکریپت کامل (.sql) را از همین پنجره دانلود کرده و مستقیم داخل SQL Server Management Studio / pgAdmin / phpMyAdmin اجرا کنید.',
      ]
    : [];

  // 1. Login / Authentication failed
  if (
    lower.includes('elogin') ||
    lower.includes('18456') ||
    lower.includes('28p01') ||
    lower.includes('er_access_denied_error') ||
    lower.includes('login failed') ||
    lower.includes('password authentication failed') ||
    lower.includes('access denied for user')
  ) {
    return {
      code: rawCode,
      title: 'نام کاربری یا رمز عبور SQL اشتباه است',
      step,
      cause: `سرور ${engineLabel} درخواست اتصال با نام کاربری «${params.username}» را رد کرد.`,
      solutions: [
        'نام کاربری و رمز عبور سرور دیتابیس را دقیق بررسی کنید (در SQL Server معمولاً sa، در PostgreSQL معمولاً postgres و در MySQL معمولاً root).',
        ...(params.engine === 'mssql'
          ? [
              'در SQL Server Management Studio روی نام سرور راست‌کلیک کرده و در Properties → Security گزینه «SQL Server and Windows Authentication mode» را فعال کنید و سپس سرویس SQL Server را ری‌استارت نمایید.',
              'اطمینان حاصل کنید کاربر sa فعال (Enabled) است و رمز آن منقضی نشده است.',
            ]
          : params.engine === 'postgresql'
            ? [
                'فایل pg_hba.conf را بررسی کنید تا اتصال از آدرس مبدأ با روش scram-sha-256 یا md5 مجاز باشد.',
              ]
            : [
                'در MySQL دسترسی کاربر را برای اتصال از راه دور بررسی کنید (GRANT ... ON *.* TO \'user\'@\'%\').',
              ]),
      ],
      rawMessage: rawMsg,
    };
  }

  // 2. Permission denied (CREATE DATABASE / CREATE TABLE)
  if (
    lower.includes('262') ||
    lower.includes('42501') ||
    lower.includes('er_dbaccess_denied') ||
    lower.includes('er_specific_access_denied') ||
    lower.includes('permission denied') ||
    lower.includes('create database permission')
  ) {
    return {
      code: rawCode,
      title: 'سطح دسترسی کاربر برای ساخت دیتابیس یا جداول کافی نیست',
      step,
      cause: `اتصال برقرار شد، اما کاربر «${params.username}» مجوز ایجاد دیتابیس یا جدول جدید روی سرور را ندارد.`,
      solutions: [
        'با یک حساب مدیر سرور (sysadmin در SQL Server، superuser در PostgreSQL یا ALL PRIVILEGES در MySQL) متصل شوید.',
        `یا دیتابیس «${params.databaseName}» را یک‌بار با اسکریپت آماده بسازید و مجوز db_owner روی آن را به این کاربر بدهید.`,
      ],
      rawMessage: rawMsg,
    };
  }

  // 3. Named instance / SQL Browser unreachable
  if (
    params.instanceName &&
    (lower.includes('einstlookup') || lower.includes('instance') || lower.includes('port'))
  ) {
    return {
      code: rawCode,
      title: `نمونه نام‌دار (Instance) «${params.instanceName}» پیدا نشد`,
      step,
      cause: `سرویس SQL Server Browser پاسخ نداد یا نام Instance اشتباه وارد شده است.`,
      solutions: [
        'در SQL Server Configuration Manager سرویس «SQL Server Browser» را Start کنید و روی Automatic بگذارید.',
        'پورت UDP 1434 را در فایروال ویندوز باز کنید، یا به‌جای نام Instance مستقیماً پورت TCP را وارد نمایید (مثال: 192.168.1.10,1433).',
        ...cloudLanNote,
      ],
      rawMessage: rawMsg,
    };
  }

  // 4. DNS / Server name not found
  if (lower.includes('enotfound') || lower.includes('eai_again') || lower.includes('getaddrinfo')) {
    return {
      code: rawCode,
      title: `نام سرور «${params.host}» قابل شناسایی نیست`,
      step,
      cause: 'سیستم نتوانست نام سرور یا دامنه واردشده را به آدرس IP تبدیل کند.',
      solutions: [
        'املای نام سرور را بررسی کنید (فاصله یا کاراکتر اضافه نداشته باشد).',
        'اگر از نام کامپیوتر شبکه داخلی استفاده می‌کنید، به‌جای نام از آدرس IP مستقیم سرور (مثل 192.168.1.10) استفاده کنید.',
        'اتصال شبکه و DNS دستگاه را بررسی کنید.',
        ...cloudLanNote,
      ],
      rawMessage: rawMsg,
    };
  }

  // 5. Connection refused / Service stopped / TCP disabled
  if (lower.includes('econnrefused') || lower.includes('connection refused')) {
    return {
      code: rawCode,
      title: `اتصال به پورت ${params.port} روی «${params.host}» رد شد`,
      step,
      cause: `سرویس ${engineLabel} در حال اجرا نیست، پورت اشتباه است، یا پروتکل TCP/IP روی سرور غیرفعال است.`,
      solutions: [
        `مطمئن شوید سرویس ${engineLabel} روی سرور در وضعیت Running است.`,
        params.engine === 'mssql'
          ? 'در SQL Server Configuration Manager → Network Configuration، گزینه TCP/IP را Enable کنید و در تب IP Addresses (بخش IPAll) پورت TCP Port را روی 1433 قرار دهید و سرویس را ری‌استارت نمایید.'
          : params.engine === 'postgresql'
            ? 'در postgresql.conf مقدار listen_addresses = \'*\' و پورت 5432 را بررسی کنید.'
            : 'در my.cnf مقدار bind-address و پورت 3306 را بررسی کنید.',
        `بررسی کنید پورت ${params.port} صحیح است.`,
        ...cloudLanNote,
      ],
      rawMessage: rawMsg,
    };
  }

  // 6. Timeout / Firewall / Unreachable host
  if (
    lower.includes('etimedout') ||
    lower.includes('esocket') ||
    lower.includes('timeout') ||
    lower.includes('ehostunreach') ||
    lower.includes('enetunreach')
  ) {
    return {
      code: rawCode,
      title: 'مهلت اتصال به سرور به پایان رسید (عدم پاسخ سرور)',
      step,
      cause: `پاسخی از سرور «${params.host}» روی پورت ${params.port} دریافت نشد؛ معمولاً به‌دلیل فایروال یا عدم دسترسی شبکه بین برنامه و سرور SQL است.`,
      solutions: [
        `در فایروال ویندوز/لینوکس سرور، یک قانون ورودی (Inbound Rule) برای پورت TCP ${params.port} ایجاد کنید.`,
        'مطمئن شوید آدرس سرور و پورت درست هستند و اینترنت/شبکه بین دو سیستم برقرار است.',
        ...cloudLanNote,
      ],
      rawMessage: rawMsg,
    };
  }

  // 7. SSL/TLS certificate error
  if (
    lower.includes('self signed') ||
    lower.includes('self-signed') ||
    lower.includes('unable_to_verify') ||
    lower.includes('cert_') ||
    lower.includes('tls') ||
    lower.includes('ssl')
  ) {
    return {
      code: rawCode,
      title: 'خطا در گواهی امنیتی SSL/TLS سرور',
      step,
      cause: 'سرور از گواهی امنیتی داخلی (Self-Signed) استفاده می‌کند و تأیید خودکار گواهی رد شده است.',
      solutions: [
        'گزینه «اعتماد به گواهی سرور (Trust Server Certificate)» را فعال نگه دارید و دوباره تلاش کنید.',
        'یا در تنظیمات SSL سرور، یک گواهی معتبر نصب نمایید.',
      ],
      rawMessage: rawMsg,
    };
  }

  // 8. Database does not exist (during sync/pull)
  if (
    lower.includes('cannot open database') ||
    lower.includes('3d000') ||
    lower.includes('er_bad_db_error') ||
    lower.includes('unknown database')
  ) {
    return {
      code: rawCode,
      title: `دیتابیس «${params.databaseName}» روی سرور وجود ندارد`,
      step,
      cause: 'دیتابیس هدف هنوز ساخته نشده یا حذف شده است.',
      solutions: [
        'روی دکمه «اجرای اسکریپت ساخت دیتابیس و جداول» بزنید تا دیتابیس و تمام جداول به‌صورت خودکار ایجاد شوند.',
      ],
      rawMessage: rawMsg,
    };
  }

  // 9. SQL Syntax Error in script
  if (
    rawCode === '102' ||
    rawCode === '156' ||
    lower.includes('42601') ||
    lower.includes('er_parse_error') ||
    lower.includes('syntax error') ||
    lower.includes('incorrect syntax near')
  ) {
    return {
      code: rawCode,
      title: 'خطای نحوی (Syntax Error) در اسکریپت SQL',
      step,
      cause: 'یکی از دستورات SQL دارای خطای نگارشی است یا با نوع دیتابیس انتخاب‌شده (SQL Server / PostgreSQL / MySQL) سازگاری ندارد.',
      solutions: [
        'اطمینان حاصل کنید نوع موتور دیتابیس (SQL Server / PostgreSQL / MySQL) با اسکریپت مطابقت دارد.',
        'در اسکریپت‌های دستی، دستورات SQL Server را با کلمه GO در خط جداگانه و دستورات PostgreSQL/MySQL را با نقطه‌ویرگول (;) جدا کنید.',
        'می‌توانید از تب «اسکریپت استاندارد برنامه» استفاده کنید که به‌صورت خودکار متناسب با سرور شما تولید می‌شود.',
      ],
      rawMessage: rawMsg,
    };
  }

  // 10. Table / Object already exists
  if (
    rawCode === '2714' ||
    lower.includes('42p07') ||
    lower.includes('er_table_exists_error') ||
    lower.includes('there is already an object named') ||
    lower.includes('already exists')
  ) {
    return {
      code: rawCode,
      title: 'جدول یا شیء موردنظر از قبل در دیتابیس وجود دارد',
      step,
      cause: 'اسکریپت قصد ایجاد جدولی را داشت که پیش‌تر روی این دیتابیس ساخته شده است.',
      solutions: [
        'برای نصب ایمن بدون خطا، از «اسکریپت استاندارد برنامه» استفاده کنید (دارای شرط IF NOT EXISTS است).',
        'اگر قصد به‌روزرسانی اسکریپت دستی را دارید، شرط بررسی وجود جدول یا DROP/ALTER مناسب را اضافه کنید.',
      ],
      rawMessage: rawMsg,
    };
  }

  // 11. Missing table / invalid object name
  if (
    rawCode === '208' ||
    lower.includes('42p01') ||
    lower.includes('er_no_such_table') ||
    lower.includes('invalid object name') ||
    lower.includes('does not exist')
  ) {
    return {
      code: rawCode,
      title: 'جدول یا شیء فراخوانی‌شده در دیتابیس یافت نشد',
      step,
      cause: 'یک یا چند جدول هنوز ایجاد نشده‌اند یا نام دیتابیس انتخاب‌شده صحیح نیست.',
      solutions: [
        'ابتدا روی «اجرای اسکریپت ساخت دیتابیس و جداول» بزنید تا تمام جداول استاندارد ایجاد شوند.',
        'نام دیتابیس در بخش تنظیمات پیشرفته را بررسی کنید.',
      ],
      rawMessage: rawMsg,
    };
  }

  // 12. Connection reset / dropped unexpectedly
  if (
    lower.includes('econnreset') ||
    lower.includes('epipe') ||
    lower.includes('connection closed') ||
    lower.includes('connection lost') ||
    lower.includes('socket hang up') ||
    lower.includes('econnclosed')
  ) {
    return {
      code: rawCode,
      title: 'ارتباط با سرور SQL در حین اجرا قطع شد',
      step,
      cause: 'سرور دیتابیس یا شبکه در میانه اجرای دستور ارتباط را قطع کرد.',
      solutions: [
        'مجدداً دکمه «اتصال به سرور SQL» را بزنید و سپس اسکریپت را اجرا کنید.',
        'پایداری شبکه و وضعیت فعال بودن سرویس SQL Server را روی سیستم میزبان بررسی نمایید.',
      ],
      rawMessage: rawMsg,
    };
  }

  // 13. Disk full / storage quota
  if (
    rawCode === '1105' ||
    rawCode === '1101' ||
    lower.includes('53100') ||
    lower.includes('er_disk_full') ||
    lower.includes('disk full') ||
    lower.includes('filegroup is full')
  ) {
    return {
      code: rawCode,
      title: 'فضای ذخیره‌سازی سرور SQL پر شده است',
      step,
      cause: 'درایو میزبان فایل‌های دیتابیس یا سقف حجم نسخه Express پر شده و امکان ساخت جدول یا درج داده وجود ندارد.',
      solutions: [
        'فضای خالی دیسک سرور دیتابیس را آزاد کنید.',
        'در صورت استفاده از SQL Server Express، محدودیت ۱۰ گیگابایت دیتابیس را بررسی کرده یا فایل لاگ (LDF) را Shrink کنید.',
      ],
      rawMessage: rawMsg,
    };
  }

  // Fallback general error
  return {
    code: rawCode,
    title: `خطا در مرحله اجرای ${engineLabel}`,
    step,
    cause: 'در برقراری ارتباط یا اجرای دستور SQL روی سرور خطای غیرمنتظره‌ای رخ داد.',
    solutions: [
      'نام سرور، پورت، نام کاربری و رمز عبور را دوباره بررسی کنید.',
      'جزئیات فنی زیر را بررسی کرده و از اجرای صحیح سرویس SQL اطمینان حاصل نمایید.',
      ...cloudLanNote,
    ],
    rawMessage: rawMsg,
  };
}

function validateAndNormalizeParams(raw: SqlConnectionParams): {
  ok: true;
  normalized: {
    engine: SqlEngine;
    host: string;
    instanceName?: string;
    port: number;
    serverDisplay: string;
    databaseName: string;
    username: string;
    password: string;
    encrypt: boolean;
    trustServerCertificate: boolean;
  };
} | { ok: false; diagnosis: SqlDiagnosticError } {
  const engine: SqlEngine =
    raw.engine === 'postgresql' || raw.engine === 'mysql' ? raw.engine : 'mssql';
  const defaults = SQL_ENGINE_DEFAULTS[engine];

  const parsedHost = parseServerHostAndInstance(String(raw.serverName || ''));
  if (!parsedHost) {
    return {
      ok: false,
      diagnosis: {
        code: 'INVALID_HOST',
        title: 'نام سرور SQL نامعتبر است',
        step: 'validate',
        cause: 'نام سرور خالی است یا شامل کاراکترهای غیرمجاز (فاصله، نقطه-ویرگول، مساوی یا پیشوند پروتکل) می‌باشد.',
        solutions: [
          'فقط نام سرور، IP یا نام Instance را وارد کنید؛ مانند: 192.168.1.10 یا SERVER\\SQLEXPRESS یا db.company.ir',
          'پیشوندهایی مانند http:// یا sql:// ننویسید.',
        ],
      },
    };
  }

  if (isBlockedMetadataHost(parsedHost.host)) {
    return {
      ok: false,
      diagnosis: {
        code: 'BLOCKED_HOST',
        title: 'آدرس واردشده مجاز نیست',
        step: 'validate',
        cause: 'به‌دلیل محدودیت‌های امنیتی، اتصال به آدرس‌های سیستمی link-local مجاز نمی‌باشد.',
        solutions: ['آدرس واقعی سرور SQL یا نام دامنه معتبر خود را وارد کنید.'],
      },
    };
  }

  const dbName = String(raw.databaseName || defaults.defaultDb).trim();
  if (!isValidSqlIdentifier(dbName)) {
    return {
      ok: false,
      diagnosis: {
        code: 'INVALID_DB_NAME',
        title: 'نام دیتابیس نامعتبر است',
        step: 'validate',
        cause: 'نام دیتابیس باید فقط شامل حروف انگلیسی، عدد و خط زیر (_) باشد و با حرف انگلیسی شروع شود.',
        solutions: [
          `از نام استاندارد مانند «${defaults.defaultDb}» استفاده کنید.`,
          'از فاصله، خط تیره یا کاراکتر فارسی در نام دیتابیس خودداری نمایید.',
        ],
      },
    };
  }

  const portNum = parsedHost.port ?? (Number(raw.port) || defaults.defaultPort);
  if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
    return {
      ok: false,
      diagnosis: {
        code: 'INVALID_PORT',
        title: 'شماره پورت نامعتبر است',
        step: 'validate',
        cause: 'پورت باید عددی بین ۱ تا ۶۵۵۳۵ باشد.',
        solutions: [`پورت پیش‌فرض ${defaults.shortLabel} عدد ${defaults.defaultPort} است.`],
      },
    };
  }

  const username = String(raw.username ?? defaults.defaultUser).trim();
  if (!username || username.length > 128) {
    return {
      ok: false,
      diagnosis: {
        code: 'INVALID_USERNAME',
        title: 'نام کاربری سرور SQL وارد نشده است',
        step: 'validate',
        cause: 'برای احراز هویت در سرور SQL وارد کردن نام کاربری الزامی است.',
        solutions: [`مقدار پیش‌فرض معمولاً «${defaults.defaultUser}» است.`],
      },
    };
  }

  return {
    ok: true,
    normalized: {
      engine,
      host: parsedHost.host,
      instanceName: parsedHost.instanceName,
      port: portNum,
      serverDisplay: String(raw.serverName).trim(),
      databaseName: dbName,
      username,
      password: typeof raw.password === 'string' ? raw.password : '',
      encrypt: Boolean(raw.encrypt),
      trustServerCertificate: raw.trustServerCertificate !== false,
    },
  };
}

function extractRecordCode(payload: Record<string, unknown>): string {
  const keys = ['code', 'invoiceNumber', 'voucherNumber', 'transferNumber', 'checkNumber', 'shiftNumber'];
  for (const k of keys) {
    if (typeof payload[k] === 'string' && payload[k]) {
      return String(payload[k]).slice(0, 120);
    }
  }
  return '';
}

function extractSnapshotItems(
  snapshot: Partial<Record<string, unknown>> | undefined
): Map<string, Array<{ id: string; recordCode: string; payload: Record<string, unknown> }>> {
  const map = new Map<
    string,
    Array<{ id: string; recordCode: string; payload: Record<string, unknown> }>
  >();
  if (!snapshot) return map;

  for (const def of SQL_COLLECTION_TABLES) {
    const rawVal = snapshot[def.collectionKey];
    const items: Array<{ id: string; recordCode: string; payload: Record<string, unknown> }> = [];
    if (SQL_SINGLETON_KEYS.has(def.collectionKey) && rawVal && typeof rawVal === 'object' && !Array.isArray(rawVal)) {
      items.push({
        id: 'main',
        recordCode: def.collectionKey.toUpperCase(),
        payload: rawVal as Record<string, unknown>,
      });
    } else if (Array.isArray(rawVal)) {
      for (const row of rawVal) {
        if (row && typeof row === 'object' && 'id' in row && typeof row.id === 'string') {
          const rec = row as Record<string, unknown>;
          items.push({
            id: row.id.slice(0, 120),
            recordCode: extractRecordCode(rec),
            payload: rec,
          });
        }
      }
    }
    map.set(def.collectionKey, items);
  }
  return map;
}

// ---------- Dialect-specific Executors ----------

async function runMssqlProvision(
  cfg: StoredSqlSession,
  snapshot: Partial<Record<string, unknown>> | undefined,
  steps: SqlProvisionStep[]
): Promise<{ rowCounts: Record<string, number>; seededRecords: number }> {
  const mark = (id: SqlProvisionStep['id'], patch: Partial<SqlProvisionStep>) => {
    const s = steps.find((item) => item.id === id);
    if (s) Object.assign(s, patch);
  };

  const baseConfig: sql.config = {
    server: cfg.host,
    user: cfg.username,
    password: cfg.password,
    port: cfg.instanceName ? undefined : cfg.port,
    connectionTimeout: 8000,
    requestTimeout: 20000,
    options: {
      encrypt: cfg.encrypt,
      trustServerCertificate: cfg.trustServerCertificate,
      instanceName: cfg.instanceName,
    },
  };

  // Connect to master & create database if not exists
  mark('connect_server', { status: 'running' });
  const t1 = Date.now();
  const masterPool = await new sql.ConnectionPool({ ...baseConfig, database: 'master' }).connect();
  try {
    mark('connect_server', {
      status: 'done',
      detail: `اتصال به ${cfg.serverDisplay} برقرار شد`,
      durationMs: Date.now() - t1,
    });

    mark('create_database', { status: 'running' });
    const t2 = Date.now();
    const checkReq = masterPool.request();
    checkReq.input('dbName', sql.NVarChar(128), cfg.databaseName);
    const existsRes = await checkReq.query('SELECT name FROM sys.databases WHERE name = @dbName');
    const createdNow = existsRes.recordset.length === 0;
    if (createdNow) {
      const drives: FixedDriveInfo[] = [];
      let instanceDefaultDataPath: string | null = null;
      try {
        const drvRes = await masterPool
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
        // Fallback silently if permissions are restricted
      }
      try {
        const pRes = await masterPool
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
          const dirReq = masterPool.request();
          dirReq.input('dirPath', sql.NVarChar(400), preferred.directory);
          await dirReq.query('EXEC master.dbo.xp_create_subdir @dirPath;');
        } catch {
          // Directory may already exist
        }
        const createStmt = buildCreateDatabaseSql(cfg.databaseName, preferred.directory);
        await masterPool.request().query(createStmt.sqlText);
      } else {
        // cfg.databaseName strictly validated by /^[A-Za-z_][A-Za-z0-9_]{0,62}$/ (POSIX host)
        await masterPool.request().query(`CREATE DATABASE [${cfg.databaseName}]`);
      }
    }
    mark('create_database', {
      status: 'done',
      detail: createdNow
        ? `دیتابیس «${cfg.databaseName}» به‌صورت خودکار ایجاد شد`
        : `دیتابیس «${cfg.databaseName}» از قبل موجود بود`,
      durationMs: Date.now() - t2,
    });
  } finally {
    await masterPool.close();
  }

  // Connect to target database, create tables & indexes
  const pool = await new sql.ConnectionPool({ ...baseConfig, database: cfg.databaseName }).connect();
  try {
    mark('create_tables', { status: 'running' });
    const t3 = Date.now();
    await pool.request().query(`
      IF OBJECT_ID(N'dbo.mizan_sync_meta', N'U') IS NULL
      CREATE TABLE [dbo].[mizan_sync_meta] (
        [meta_key] NVARCHAR(100) NOT NULL PRIMARY KEY,
        [meta_value] NVARCHAR(MAX) NULL,
        [updated_at] DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
      );
    `);

    for (const def of SQL_COLLECTION_TABLES) {
      await pool.request().query(`
        IF OBJECT_ID(N'dbo.${def.tableName}', N'U') IS NULL
        CREATE TABLE [dbo].[${def.tableName}] (
          [id] NVARCHAR(128) NOT NULL PRIMARY KEY,
          [record_code] NVARCHAR(128) NULL,
          [payload] NVARCHAR(MAX) NOT NULL,
          [client_rev] BIGINT NOT NULL DEFAULT 1,
          [updated_by] NVARCHAR(128) NULL,
          [is_deleted] BIT NOT NULL DEFAULT 0,
          [created_at] DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
          [updated_at] DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
        );
        IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_${def.tableName}_updated' AND object_id = OBJECT_ID(N'dbo.${def.tableName}'))
          CREATE INDEX [IX_${def.tableName}_updated] ON [dbo].[${def.tableName}] ([updated_at] DESC);
      `);
    }
    mark('create_tables', {
      status: 'done',
      detail: `${SQL_COLLECTION_TABLES.length + 1} جدول و ایندکس با موفقیت آماده شد`,
      durationMs: Date.now() - t3,
    });

    // Seed data with parameterized MERGE
    mark('seed_data', { status: 'running' });
    const t4 = Date.now();
    let seededRecords = 0;
    const itemsMap = extractSnapshotItems(snapshot);
    for (const def of SQL_COLLECTION_TABLES) {
      const items = itemsMap.get(def.collectionKey) ?? [];
      for (const item of items) {
        const req = pool.request();
        req.input('id', sql.NVarChar(128), item.id);
        req.input('record_code', sql.NVarChar(128), item.recordCode);
        req.input('payload', sql.NVarChar(sql.MAX), JSON.stringify(item.payload));
        req.input('updated_by', sql.NVarChar(128), 'auto_installer');
        await req.query(`
          MERGE [dbo].[${def.tableName}] AS t
          USING (SELECT @id AS id) AS s ON (t.id = s.id)
          WHEN MATCHED THEN
            UPDATE SET record_code = @record_code, payload = @payload, is_deleted = 0, updated_by = @updated_by, updated_at = SYSUTCDATETIME()
          WHEN NOT MATCHED THEN
            INSERT (id, record_code, payload, updated_by) VALUES (@id, @record_code, @payload, @updated_by);
        `);
        seededRecords += 1;
      }
    }
    mark('seed_data', {
      status: 'done',
      detail: seededRecords > 0 ? `${seededRecords} رکورد منتقل شد` : 'جدول‌ها بدون نیاز به انتقال اولیه آماده هستند',
      durationMs: Date.now() - t4,
    });

    // Verify counts
    mark('verify_schema', { status: 'running' });
    const t5 = Date.now();
    const rowCounts: Record<string, number> = {};
    for (const def of SQL_COLLECTION_TABLES) {
      const cntRes = await pool
        .request()
        .query(`SELECT COUNT(*) AS cnt FROM [dbo].[${def.tableName}] WHERE is_deleted = 0`);
      rowCounts[def.collectionKey] = Number(cntRes.recordset[0]?.cnt ?? 0);
    }
    mark('verify_schema', {
      status: 'done',
      detail: 'تمام جداول بررسی و تأیید شدند',
      durationMs: Date.now() - t5,
    });

    return { rowCounts, seededRecords };
  } finally {
    await pool.close();
  }
}

async function runPostgresProvision(
  cfg: StoredSqlSession,
  snapshot: Partial<Record<string, unknown>> | undefined,
  steps: SqlProvisionStep[]
): Promise<{ rowCounts: Record<string, number>; seededRecords: number }> {
  const mark = (id: SqlProvisionStep['id'], patch: Partial<SqlProvisionStep>) => {
    const s = steps.find((item) => item.id === id);
    if (s) Object.assign(s, patch);
  };

  const sslOpt = cfg.encrypt
    ? { rejectUnauthorized: !cfg.trustServerCertificate }
    : false;

  mark('connect_server', { status: 'running' });
  const t1 = Date.now();
  const rootPool = new PgPool({
    host: cfg.host,
    port: cfg.port,
    user: cfg.username,
    password: cfg.password,
    database: 'postgres',
    ssl: sslOpt,
    connectionTimeoutMillis: 8000,
    statement_timeout: 20000,
    max: 1,
  });

  try {
    await rootPool.query('SELECT 1');
    mark('connect_server', {
      status: 'done',
      detail: `اتصال به ${cfg.serverDisplay} برقرار شد`,
      durationMs: Date.now() - t1,
    });

    mark('create_database', { status: 'running' });
    const t2 = Date.now();
    const existsRes = await rootPool.query('SELECT 1 FROM pg_database WHERE datname = $1', [
      cfg.databaseName,
    ]);
    const createdNow = (existsRes.rowCount ?? 0) === 0;
    if (createdNow) {
      await rootPool.query(`CREATE DATABASE "${cfg.databaseName}"`);
    }
    mark('create_database', {
      status: 'done',
      detail: createdNow
        ? `دیتابیس «${cfg.databaseName}» به‌صورت خودکار ایجاد شد`
        : `دیتابیس «${cfg.databaseName}» از قبل موجود بود`,
      durationMs: Date.now() - t2,
    });
  } finally {
    await rootPool.end();
  }

  const pool = new PgPool({
    host: cfg.host,
    port: cfg.port,
    user: cfg.username,
    password: cfg.password,
    database: cfg.databaseName,
    ssl: sslOpt,
    connectionTimeoutMillis: 8000,
    statement_timeout: 20000,
    max: 2,
  });

  try {
    mark('create_tables', { status: 'running' });
    const t3 = Date.now();
    await pool.query(`
      CREATE TABLE IF NOT EXISTS "mizan_sync_meta" (
        "meta_key" VARCHAR(100) PRIMARY KEY,
        "meta_value" TEXT,
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    for (const def of SQL_COLLECTION_TABLES) {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS "${def.tableName}" (
          "id" VARCHAR(128) PRIMARY KEY,
          "record_code" VARCHAR(128),
          "payload" JSONB NOT NULL,
          "client_rev" BIGINT NOT NULL DEFAULT 1,
          "updated_by" VARCHAR(128),
          "is_deleted" BOOLEAN NOT NULL DEFAULT FALSE,
          "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await pool.query(
        `CREATE INDEX IF NOT EXISTS "ix_${def.tableName}_updated" ON "${def.tableName}" ("updated_at" DESC)`
      );
    }
    mark('create_tables', {
      status: 'done',
      detail: `${SQL_COLLECTION_TABLES.length + 1} جدول و ایندکس با موفقیت آماده شد`,
      durationMs: Date.now() - t3,
    });

    mark('seed_data', { status: 'running' });
    const t4 = Date.now();
    let seededRecords = 0;
    const itemsMap = extractSnapshotItems(snapshot);
    for (const def of SQL_COLLECTION_TABLES) {
      const items = itemsMap.get(def.collectionKey) ?? [];
      for (const item of items) {
        await pool.query(
          `INSERT INTO "${def.tableName}" ("id", "record_code", "payload", "updated_by")
           VALUES ($1, $2, $3::jsonb, $4)
           ON CONFLICT ("id") DO UPDATE SET
             "record_code" = EXCLUDED."record_code",
             "payload" = EXCLUDED."payload",
             "is_deleted" = FALSE,
             "updated_by" = EXCLUDED."updated_by",
             "updated_at" = NOW()`,
          [item.id, item.recordCode, JSON.stringify(item.payload), 'auto_installer']
        );
        seededRecords += 1;
      }
    }
    mark('seed_data', {
      status: 'done',
      detail: seededRecords > 0 ? `${seededRecords} رکورد منتقل شد` : 'جدول‌ها بدون نیاز به انتقال اولیه آماده هستند',
      durationMs: Date.now() - t4,
    });

    mark('verify_schema', { status: 'running' });
    const t5 = Date.now();
    const rowCounts: Record<string, number> = {};
    for (const def of SQL_COLLECTION_TABLES) {
      const cntRes = await pool.query(
        `SELECT COUNT(*)::int AS cnt FROM "${def.tableName}" WHERE "is_deleted" = FALSE`
      );
      rowCounts[def.collectionKey] = Number(cntRes.rows[0]?.cnt ?? 0);
    }
    mark('verify_schema', {
      status: 'done',
      detail: 'تمام جداول بررسی و تأیید شدند',
      durationMs: Date.now() - t5,
    });

    return { rowCounts, seededRecords };
  } finally {
    await pool.end();
  }
}

async function runMysqlProvision(
  cfg: StoredSqlSession,
  snapshot: Partial<Record<string, unknown>> | undefined,
  steps: SqlProvisionStep[]
): Promise<{ rowCounts: Record<string, number>; seededRecords: number }> {
  const mark = (id: SqlProvisionStep['id'], patch: Partial<SqlProvisionStep>) => {
    const s = steps.find((item) => item.id === id);
    if (s) Object.assign(s, patch);
  };

  mark('connect_server', { status: 'running' });
  const t1 = Date.now();
  const conn = await mysql.createConnection({
    host: cfg.host,
    port: cfg.port,
    user: cfg.username,
    password: cfg.password,
    connectTimeout: 8000,
    ssl: cfg.encrypt ? { rejectUnauthorized: !cfg.trustServerCertificate } : undefined,
  });

  try {
    mark('connect_server', {
      status: 'done',
      detail: `اتصال به ${cfg.serverDisplay} برقرار شد`,
      durationMs: Date.now() - t1,
    });

    mark('create_database', { status: 'running' });
    const t2 = Date.now();
    const [existingRows] = await conn.execute<mysql.RowDataPacket[]>(
      'SELECT SCHEMA_NAME FROM INFORMATION_SCHEMA.SCHEMATA WHERE SCHEMA_NAME = ?',
      [cfg.databaseName]
    );
    const createdNow = existingRows.length === 0;
    await conn.query(
      `CREATE DATABASE IF NOT EXISTS \`${cfg.databaseName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
    await conn.query(`USE \`${cfg.databaseName}\``);
    mark('create_database', {
      status: 'done',
      detail: createdNow
        ? `دیتابیس «${cfg.databaseName}» به‌صورت خودکار ایجاد شد`
        : `دیتابیس «${cfg.databaseName}» از قبل موجود بود`,
      durationMs: Date.now() - t2,
    });

    mark('create_tables', { status: 'running' });
    const t3 = Date.now();
    await conn.query(`
      CREATE TABLE IF NOT EXISTS \`mizan_sync_meta\` (
        \`meta_key\` VARCHAR(100) NOT NULL PRIMARY KEY,
        \`meta_value\` LONGTEXT NULL,
        \`updated_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    for (const def of SQL_COLLECTION_TABLES) {
      await conn.query(`
        CREATE TABLE IF NOT EXISTS \`${def.tableName}\` (
          \`id\` VARCHAR(128) NOT NULL PRIMARY KEY,
          \`record_code\` VARCHAR(128) NULL,
          \`payload\` LONGTEXT NOT NULL,
          \`client_rev\` BIGINT NOT NULL DEFAULT 1,
          \`updated_by\` VARCHAR(128) NULL,
          \`is_deleted\` TINYINT(1) NOT NULL DEFAULT 0,
          \`created_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
          \`updated_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
          KEY \`ix_${def.tableName}_updated\` (\`updated_at\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
    }
    mark('create_tables', {
      status: 'done',
      detail: `${SQL_COLLECTION_TABLES.length + 1} جدول و ایندکس با موفقیت آماده شد`,
      durationMs: Date.now() - t3,
    });

    mark('seed_data', { status: 'running' });
    const t4 = Date.now();
    let seededRecords = 0;
    const itemsMap = extractSnapshotItems(snapshot);
    for (const def of SQL_COLLECTION_TABLES) {
      const items = itemsMap.get(def.collectionKey) ?? [];
      for (const item of items) {
        await conn.execute(
          `INSERT INTO \`${def.tableName}\` (\`id\`, \`record_code\`, \`payload\`, \`updated_by\`)
           VALUES (?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE
             \`record_code\` = VALUES(\`record_code\`),
             \`payload\` = VALUES(\`payload\`),
             \`is_deleted\` = 0,
             \`updated_by\` = VALUES(\`updated_by\`),
             \`updated_at\` = CURRENT_TIMESTAMP(3)`,
          [item.id, item.recordCode, JSON.stringify(item.payload), 'auto_installer']
        );
        seededRecords += 1;
      }
    }
    mark('seed_data', {
      status: 'done',
      detail: seededRecords > 0 ? `${seededRecords} رکورد منتقل شد` : 'جدول‌ها بدون نیاز به انتقال اولیه آماده هستند',
      durationMs: Date.now() - t4,
    });

    mark('verify_schema', { status: 'running' });
    const t5 = Date.now();
    const rowCounts: Record<string, number> = {};
    for (const def of SQL_COLLECTION_TABLES) {
      const [cntRows] = await conn.query<mysql.RowDataPacket[]>(
        `SELECT COUNT(*) AS cnt FROM \`${def.tableName}\` WHERE \`is_deleted\` = 0`
      );
      rowCounts[def.collectionKey] = Number(cntRows[0]?.cnt ?? 0);
    }
    mark('verify_schema', {
      status: 'done',
      detail: 'تمام جداول بررسی و تأیید شدند',
      durationMs: Date.now() - t5,
    });

    return { rowCounts, seededRecords };
  } finally {
    await conn.end();
  }
}

export async function provisionSqlDatabase(
  rawParams: SqlConnectionParams,
  snapshot: Partial<Record<string, unknown>> | undefined,
  existingSessionId?: string
): Promise<{ response: SqlProvisionResponse; sessionId?: string }> {
  const steps: SqlProvisionStep[] = [
    { id: 'validate', title: 'اعتبارسنجی نام سرور و پارامترها', status: 'running' },
    { id: 'connect_server', title: 'اتصال به سرور SQL', status: 'pending' },
    { id: 'create_database', title: 'ایجاد خودکار دیتابیس (در صورت نبود)', status: 'pending' },
    { id: 'create_tables', title: 'اجرای اسکریپت ساخت جداول و ایندکس‌ها', status: 'pending' },
    { id: 'seed_data', title: 'انتقال و ثبت اطلاعات اولیه', status: 'pending' },
    { id: 'verify_schema', title: 'بررسی نهایی و تأیید سلامت جداول', status: 'pending' },
  ];

  const v = validateAndNormalizeParams(rawParams);
  if (!v.ok) {
    steps[0].status = 'error';
    steps[0].detail = v.diagnosis.title;
    return {
      response: {
        ok: false,
        steps,
        diagnosis: v.diagnosis,
      },
    };
  }
  steps[0].status = 'done';
  steps[0].detail = `${SQL_ENGINE_DEFAULTS[v.normalized.engine].shortLabel} — ${v.normalized.serverDisplay}`;

  const session: StoredSqlSession = {
    ...v.normalized,
    connectedAt: new Date().toISOString(),
  };

  let activeStep: SqlProvisionStep['id'] = 'connect_server';
  try {
    let result: { rowCounts: Record<string, number>; seededRecords: number };
    if (session.engine === 'mssql') {
      result = await runMssqlProvision(session, snapshot, steps);
    } else if (session.engine === 'postgresql') {
      result = await runPostgresProvision(session, snapshot, steps);
    } else {
      result = await runMysqlProvision(session, snapshot, steps);
    }

    session.lastSyncAt = new Date().toISOString();
    session.lastTableCount = SQL_COLLECTION_TABLES.length + 1;
    session.lastRowCounts = result.rowCounts;

    const sessionId = existingSessionId && existingSessionId.length >= 32
      ? existingSessionId
      : crypto.randomBytes(32).toString('hex');
    sqlSessions.set(sessionId, session);

    return {
      sessionId,
      response: {
        ok: true,
        steps,
        seededRecords: result.seededRecords,
        scriptPreview: generateFullSqlScript(session.engine, session.databaseName),
        status: toPublicStatus(session),
      },
    };
  } catch (err) {
    const running = steps.find((s) => s.status === 'running');
    if (running) {
      activeStep = running.id;
      running.status = 'error';
    }
    const diagnosis = diagnoseSqlError(err, activeStep, {
      engine: session.engine,
      host: session.host,
      port: session.port,
      databaseName: session.databaseName,
      username: session.username,
      instanceName: session.instanceName,
      password: session.password,
    });
    if (running) running.detail = diagnosis.title;
    return {
      response: {
        ok: false,
        steps,
        diagnosis,
      },
    };
  }
}

export async function syncChangesToSql(
  sessionId: string | undefined,
  changes: SqlBatchChange[]
): Promise<{ ok: boolean; applied: number; lastSyncAt?: string; diagnosis?: SqlDiagnosticError }> {
  const session = sessionId ? sqlSessions.get(sessionId) : undefined;
  if (!session) {
    return {
      ok: false,
      applied: 0,
      diagnosis: {
        code: 'NOT_CONNECTED',
        title: 'اتصال فعال به سرور SQL وجود ندارد',
        step: 'connect_server',
        cause: 'ابتدا باید نام سرور SQL را وارد کرده و نصب خودکار را اجرا کنید.',
        solutions: ['در بخش «دیتابیس SQL» نام سرور را وارد کرده و روی «اتصال و نصب خودکار» بزنید.'],
      },
    };
  }

  const safeChanges = changes
    .filter((c) => c && getTableDefByCollection(c.collectionKey) && typeof c.recordId === 'string')
    .slice(0, 500);

  if (safeChanges.length === 0) {
    return { ok: true, applied: 0, lastSyncAt: session.lastSyncAt };
  }

  try {
    let applied = 0;
    if (session.engine === 'mssql') {
      const pool = await new sql.ConnectionPool({
        server: session.host,
        port: session.instanceName ? undefined : session.port,
        user: session.username,
        password: session.password,
        database: session.databaseName,
        connectionTimeout: 8000,
        requestTimeout: 20000,
        options: {
          encrypt: session.encrypt,
          trustServerCertificate: session.trustServerCertificate,
          instanceName: session.instanceName,
        },
      }).connect();
      try {
        for (const ch of safeChanges) {
          const def = getTableDefByCollection(ch.collectionKey)!;
          const id = ch.recordId.slice(0, 120);
          const req = pool.request();
          req.input('id', sql.NVarChar(128), id);
          req.input('updated_by', sql.NVarChar(128), (ch.updatedBy || 'operator').slice(0, 120));
          if (ch.op === 'delete') {
            await req.query(
              `UPDATE [dbo].[${def.tableName}] SET is_deleted = 1, updated_by = @updated_by, updated_at = SYSUTCDATETIME() WHERE id = @id`
            );
          } else if (ch.payload) {
            req.input('record_code', sql.NVarChar(128), extractRecordCode(ch.payload));
            req.input('payload', sql.NVarChar(sql.MAX), JSON.stringify(ch.payload));
            req.input('client_rev', sql.BigInt, Number(ch.clientRev) || 1);
            await req.query(`
              MERGE [dbo].[${def.tableName}] AS t
              USING (SELECT @id AS id) AS s ON (t.id = s.id)
              WHEN MATCHED THEN
                UPDATE SET record_code = @record_code, payload = @payload, client_rev = @client_rev, is_deleted = 0, updated_by = @updated_by, updated_at = SYSUTCDATETIME()
              WHEN NOT MATCHED THEN
                INSERT (id, record_code, payload, client_rev, updated_by) VALUES (@id, @record_code, @payload, @client_rev, @updated_by);
            `);
          }
          applied += 1;
        }
      } finally {
        await pool.close();
      }
    } else if (session.engine === 'postgresql') {
      const pool = new PgPool({
        host: session.host,
        port: session.port,
        user: session.username,
        password: session.password,
        database: session.databaseName,
        ssl: session.encrypt ? { rejectUnauthorized: !session.trustServerCertificate } : false,
        connectionTimeoutMillis: 8000,
        max: 1,
      });
      try {
        for (const ch of safeChanges) {
          const def = getTableDefByCollection(ch.collectionKey)!;
          const id = ch.recordId.slice(0, 120);
          const updatedBy = (ch.updatedBy || 'operator').slice(0, 120);
          if (ch.op === 'delete') {
            await pool.query(
              `UPDATE "${def.tableName}" SET "is_deleted" = TRUE, "updated_by" = $2, "updated_at" = NOW() WHERE "id" = $1`,
              [id, updatedBy]
            );
          } else if (ch.payload) {
            await pool.query(
              `INSERT INTO "${def.tableName}" ("id", "record_code", "payload", "client_rev", "updated_by")
               VALUES ($1, $2, $3::jsonb, $4, $5)
               ON CONFLICT ("id") DO UPDATE SET
                 "record_code" = EXCLUDED."record_code",
                 "payload" = EXCLUDED."payload",
                 "client_rev" = EXCLUDED."client_rev",
                 "is_deleted" = FALSE,
                 "updated_by" = EXCLUDED."updated_by",
                 "updated_at" = NOW()`,
              [id, extractRecordCode(ch.payload), JSON.stringify(ch.payload), Number(ch.clientRev) || 1, updatedBy]
            );
          }
          applied += 1;
        }
      } finally {
        await pool.end();
      }
    } else {
      const conn = await mysql.createConnection({
        host: session.host,
        port: session.port,
        user: session.username,
        password: session.password,
        database: session.databaseName,
        connectTimeout: 8000,
        ssl: session.encrypt ? { rejectUnauthorized: !session.trustServerCertificate } : undefined,
      });
      try {
        for (const ch of safeChanges) {
          const def = getTableDefByCollection(ch.collectionKey)!;
          const id = ch.recordId.slice(0, 120);
          const updatedBy = (ch.updatedBy || 'operator').slice(0, 120);
          if (ch.op === 'delete') {
            await conn.execute(
              `UPDATE \`${def.tableName}\` SET \`is_deleted\` = 1, \`updated_by\` = ?, \`updated_at\` = CURRENT_TIMESTAMP(3) WHERE \`id\` = ?`,
              [updatedBy, id]
            );
          } else if (ch.payload) {
            await conn.execute(
              `INSERT INTO \`${def.tableName}\` (\`id\`, \`record_code\`, \`payload\`, \`client_rev\`, \`updated_by\`)
               VALUES (?, ?, ?, ?, ?)
               ON DUPLICATE KEY UPDATE
                 \`record_code\` = VALUES(\`record_code\`),
                 \`payload\` = VALUES(\`payload\`),
                 \`client_rev\` = VALUES(\`client_rev\`),
                 \`is_deleted\` = 0,
                 \`updated_by\` = VALUES(\`updated_by\`),
                 \`updated_at\` = CURRENT_TIMESTAMP(3)`,
              [id, extractRecordCode(ch.payload), JSON.stringify(ch.payload), Number(ch.clientRev) || 1, updatedBy]
            );
          }
          applied += 1;
        }
      } finally {
        await conn.end();
      }
    }

    session.lastSyncAt = new Date().toISOString();
    return { ok: true, applied, lastSyncAt: session.lastSyncAt };
  } catch (err) {
    return {
      ok: false,
      applied: 0,
      diagnosis: diagnoseSqlError(err, 'seed_data', session),
    };
  }
}

export async function pullSnapshotFromSql(
  sessionId: string | undefined
): Promise<{
  ok: boolean;
  data?: Record<string, unknown>;
  rowCounts?: Record<string, number>;
  diagnosis?: SqlDiagnosticError;
}> {
  const session = sessionId ? sqlSessions.get(sessionId) : undefined;
  if (!session) {
    return {
      ok: false,
      diagnosis: {
        code: 'NOT_CONNECTED',
        title: 'اتصال فعال به سرور SQL وجود ندارد',
        step: 'connect_server',
        cause: 'ابتدا باید دستگاه را به سرور SQL متصل کنید.',
        solutions: ['نام سرور SQL را وارد کرده و نصب خودکار را اجرا نمایید.'],
      },
    };
  }

  try {
    const data: Record<string, unknown> = {};
    const rowCounts: Record<string, number> = {};

    const collectRows = (
      colKey: string,
      rows: Array<{ id: string; payload: unknown }>
    ) => {
      if (SQL_SINGLETON_KEYS.has(colKey)) {
        const main = rows.find((r) => r.id === 'main');
        if (main) {
          data[colKey] =
            typeof main.payload === 'string' ? JSON.parse(main.payload) : main.payload;
          rowCounts[colKey] = 1;
        }
      } else {
        const parsed = rows
          .map((r) => {
            try {
              return typeof r.payload === 'string' ? JSON.parse(r.payload) : r.payload;
            } catch {
              return null;
            }
          })
          .filter(Boolean);
        data[colKey] = parsed;
        rowCounts[colKey] = parsed.length;
      }
    };

    if (session.engine === 'mssql') {
      const pool = await new sql.ConnectionPool({
        server: session.host,
        port: session.instanceName ? undefined : session.port,
        user: session.username,
        password: session.password,
        database: session.databaseName,
        connectionTimeout: 8000,
        options: {
          encrypt: session.encrypt,
          trustServerCertificate: session.trustServerCertificate,
          instanceName: session.instanceName,
        },
      }).connect();
      try {
        for (const def of SQL_COLLECTION_TABLES) {
          const res = await pool
            .request()
            .query(`SELECT TOP (2000) id, payload FROM [dbo].[${def.tableName}] WHERE is_deleted = 0`);
          collectRows(def.collectionKey, res.recordset as Array<{ id: string; payload: unknown }>);
        }
      } finally {
        await pool.close();
      }
    } else if (session.engine === 'postgresql') {
      const pool = new PgPool({
        host: session.host,
        port: session.port,
        user: session.username,
        password: session.password,
        database: session.databaseName,
        ssl: session.encrypt ? { rejectUnauthorized: !session.trustServerCertificate } : false,
        connectionTimeoutMillis: 8000,
        max: 1,
      });
      try {
        for (const def of SQL_COLLECTION_TABLES) {
          const res = await pool.query(
            `SELECT "id", "payload" FROM "${def.tableName}" WHERE "is_deleted" = FALSE LIMIT 2000`
          );
          collectRows(def.collectionKey, res.rows as Array<{ id: string; payload: unknown }>);
        }
      } finally {
        await pool.end();
      }
    } else {
      const conn = await mysql.createConnection({
        host: session.host,
        port: session.port,
        user: session.username,
        password: session.password,
        database: session.databaseName,
        connectTimeout: 8000,
        ssl: session.encrypt ? { rejectUnauthorized: !session.trustServerCertificate } : undefined,
      });
      try {
        for (const def of SQL_COLLECTION_TABLES) {
          const [rows] = await conn.query<mysql.RowDataPacket[]>(
            `SELECT \`id\`, \`payload\` FROM \`${def.tableName}\` WHERE \`is_deleted\` = 0 LIMIT 2000`
          );
          collectRows(def.collectionKey, rows as unknown as Array<{ id: string; payload: unknown }>);
        }
      } finally {
        await conn.end();
      }
    }

    session.lastRowCounts = rowCounts;
    session.lastSyncAt = new Date().toISOString();
    return { ok: true, data, rowCounts };
  } catch (err) {
    return { ok: false, diagnosis: diagnoseSqlError(err, 'verify_schema', session) };
  }
}

function splitSqlBatches(engine: SqlEngine, script: string): string[] {
  const cleaned = String(script || '').replace(/^\uFEFF/, '').trim();
  if (!cleaned) return [];

  if (engine === 'mssql') {
    return cleaned
      .split(/^\s*GO\s*;?\s*$/gim)
      .map((part) => part.trim())
      .filter((part) => {
        const noComments = part
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .replace(/--.*$/gm, '')
          .trim();
        return noComments.length > 0;
      });
  }

  // Split by semicolon outside single/double quotes and comments for PostgreSQL/MySQL
  const batches: string[] = [];
  let buf = '';
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];

    if (inLineComment) {
      buf += ch;
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      buf += ch;
      if (ch === '*' && next === '/') {
        buf += next;
        i += 1;
        inBlockComment = false;
      }
      continue;
    }
    if (!inSingle && !inDouble) {
      if (ch === '-' && next === '-') {
        inLineComment = true;
        buf += ch;
        continue;
      }
      if (ch === '/' && next === '*') {
        inBlockComment = true;
        buf += ch;
        continue;
      }
    }
    if (ch === "'" && !inDouble) {
      buf += ch;
      if (inSingle && next === "'") {
        buf += next;
        i += 1;
      } else {
        inSingle = !inSingle;
      }
      continue;
    }
    if (ch === '"' && !inSingle) {
      buf += ch;
      inDouble = !inDouble;
      continue;
    }
    if (ch === ';' && !inSingle && !inDouble) {
      const candidate = buf.trim();
      const noComments = candidate
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/--.*$/gm, '')
        .trim();
      if (noComments.length > 0) batches.push(candidate);
      buf = '';
      continue;
    }
    buf += ch;
  }

  const tail = buf.trim();
  const tailNoComments = tail
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/--.*$/gm, '')
    .trim();
  if (tailNoComments.length > 0) batches.push(tail);
  return batches;
}

export async function connectSqlOnly(
  rawParams: SqlConnectionParams,
  existingSessionId?: string
): Promise<{
  response: SqlProvisionResponse & { databaseExists?: boolean; serverVersion?: string };
  sessionId?: string;
}> {
  const steps: SqlProvisionStep[] = [
    { id: 'validate', title: 'اعتبارسنجی نام سرور و پارامترها', status: 'running' },
    { id: 'connect_server', title: 'آزمایش و برقراری اتصال به سرور SQL', status: 'pending' },
    { id: 'verify_schema', title: 'بررسی وجود دیتابیس و جداول فعلی', status: 'pending' },
  ];

  const v = validateAndNormalizeParams(rawParams);
  if (!v.ok) {
    steps[0].status = 'error';
    steps[0].detail = v.diagnosis.title;
    return { response: { ok: false, steps, diagnosis: v.diagnosis } };
  }
  steps[0].status = 'done';
  steps[0].detail = `${SQL_ENGINE_DEFAULTS[v.normalized.engine].shortLabel} — ${v.normalized.serverDisplay}`;

  const session: StoredSqlSession = {
    ...v.normalized,
    connectedAt: new Date().toISOString(),
  };

  let activeStep: SqlProvisionStep['id'] = 'connect_server';
  let databaseExists = false;
  let existingTableCount = 0;
  let serverVersion = '';
  const rowCounts: Record<string, number> = {};

  try {
    steps[1].status = 'running';
    const t1 = Date.now();

    if (session.engine === 'mssql') {
      const baseConfig: sql.config = {
        server: session.host,
        user: session.username,
        password: session.password,
        port: session.instanceName ? undefined : session.port,
        connectionTimeout: 8000,
        requestTimeout: 12000,
        options: {
          encrypt: session.encrypt,
          trustServerCertificate: session.trustServerCertificate,
          instanceName: session.instanceName,
        },
      };
      const masterPool = await new sql.ConnectionPool({ ...baseConfig, database: 'master' }).connect();
      try {
        const verRes = await masterPool.request().query('SELECT @@VERSION AS ver');
        serverVersion = String(verRes.recordset[0]?.ver || '').split('\n')[0].trim().slice(0, 80);
        steps[1].status = 'done';
        steps[1].detail = `اتصال موفق به ${session.serverDisplay}`;
        steps[1].durationMs = Date.now() - t1;

        activeStep = 'verify_schema';
        steps[2].status = 'running';
        const t2 = Date.now();
        const req = masterPool.request();
        req.input('dbName', sql.NVarChar(128), session.databaseName);
        const existsRes = await req.query('SELECT name FROM sys.databases WHERE name = @dbName');
        databaseExists = existsRes.recordset.length > 0;
      } finally {
        await masterPool.close();
      }
      if (databaseExists) {
        const dbPool = await new sql.ConnectionPool({
          ...baseConfig,
          database: session.databaseName,
        }).connect();
        try {
          const tblRes = await dbPool.request().query(
            `SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_TYPE = 'BASE TABLE' AND TABLE_NAME LIKE 'mizan_%'`
          );
          existingTableCount = tblRes.recordset.length;
          for (const def of SQL_COLLECTION_TABLES) {
            if (tblRes.recordset.some((r) => r.TABLE_NAME === def.tableName)) {
              const cRes = await dbPool
                .request()
                .query(`SELECT COUNT(*) AS cnt FROM [dbo].[${def.tableName}] WHERE is_deleted = 0`);
              rowCounts[def.collectionKey] = Number(cRes.recordset[0]?.cnt ?? 0);
            }
          }
        } finally {
          await dbPool.close();
        }
      }
      steps[2].durationMs = Date.now() - t1;
    } else if (session.engine === 'postgresql') {
      const sslOpt = session.encrypt ? { rejectUnauthorized: !session.trustServerCertificate } : false;
      const rootPool = new PgPool({
        host: session.host,
        port: session.port,
        user: session.username,
        password: session.password,
        database: 'postgres',
        ssl: sslOpt,
        connectionTimeoutMillis: 8000,
        max: 1,
      });
      try {
        const verRes = await rootPool.query('SELECT version() AS ver');
        serverVersion = String(verRes.rows[0]?.ver || '').split(',')[0].trim().slice(0, 80);
        steps[1].status = 'done';
        steps[1].detail = `اتصال موفق به ${session.serverDisplay}`;
        steps[1].durationMs = Date.now() - t1;

        activeStep = 'verify_schema';
        steps[2].status = 'running';
        const existsRes = await rootPool.query('SELECT 1 FROM pg_database WHERE datname = $1', [
          session.databaseName,
        ]);
        databaseExists = (existsRes.rowCount ?? 0) > 0;
      } finally {
        await rootPool.end();
      }
      if (databaseExists) {
        const dbPool = new PgPool({
          host: session.host,
          port: session.port,
          user: session.username,
          password: session.password,
          database: session.databaseName,
          ssl: sslOpt,
          connectionTimeoutMillis: 8000,
          max: 1,
        });
        try {
          const tblRes = await dbPool.query(
            `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name LIKE 'mizan_%'`
          );
          existingTableCount = tblRes.rowCount ?? 0;
          for (const def of SQL_COLLECTION_TABLES) {
            if (tblRes.rows.some((r) => r.table_name === def.tableName)) {
              const cRes = await dbPool.query(
                `SELECT COUNT(*)::int AS cnt FROM "${def.tableName}" WHERE "is_deleted" = FALSE`
              );
              rowCounts[def.collectionKey] = Number(cRes.rows[0]?.cnt ?? 0);
            }
          }
        } finally {
          await dbPool.end();
        }
      }
    } else {
      const conn = await mysql.createConnection({
        host: session.host,
        port: session.port,
        user: session.username,
        password: session.password,
        connectTimeout: 8000,
        ssl: session.encrypt ? { rejectUnauthorized: !session.trustServerCertificate } : undefined,
      });
      try {
        const [verRows] = await conn.query<mysql.RowDataPacket[]>('SELECT VERSION() AS ver');
        serverVersion = `MySQL ${String(verRows[0]?.ver || '').slice(0, 60)}`;
        steps[1].status = 'done';
        steps[1].detail = `اتصال موفق به ${session.serverDisplay}`;
        steps[1].durationMs = Date.now() - t1;

        activeStep = 'verify_schema';
        steps[2].status = 'running';
        const [existsRows] = await conn.execute<mysql.RowDataPacket[]>(
          'SELECT SCHEMA_NAME FROM INFORMATION_SCHEMA.SCHEMATA WHERE SCHEMA_NAME = ?',
          [session.databaseName]
        );
        databaseExists = existsRows.length > 0;
        if (databaseExists) {
          await conn.query(`USE \`${session.databaseName}\``);
          const [tblRows] = await conn.query<mysql.RowDataPacket[]>(
            `SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME LIKE 'mizan_%'`,
            [session.databaseName]
          );
          existingTableCount = tblRows.length;
          for (const def of SQL_COLLECTION_TABLES) {
            if (tblRows.some((r) => r.TABLE_NAME === def.tableName)) {
              const [cRows] = await conn.query<mysql.RowDataPacket[]>(
                `SELECT COUNT(*) AS cnt FROM \`${def.tableName}\` WHERE \`is_deleted\` = 0`
              );
              rowCounts[def.collectionKey] = Number(cRows[0]?.cnt ?? 0);
            }
          }
        }
      } finally {
        await conn.end();
      }
    }

    steps[2].status = 'done';
    steps[2].detail = databaseExists
      ? `دیتابیس «${session.databaseName}» موجود است (${existingTableCount} جدول میزان)`
      : `دیتابیس «${session.databaseName}» هنوز ساخته نشده است — می‌توانید همین حالا اسکریپت SQL را اجرا کنید.`;

    session.lastTableCount = existingTableCount;
    session.lastRowCounts = Object.keys(rowCounts).length > 0 ? rowCounts : undefined;

    const sessionId =
      existingSessionId && existingSessionId.length >= 32
        ? existingSessionId
        : crypto.randomBytes(32).toString('hex');
    sqlSessions.set(sessionId, session);

    return {
      sessionId,
      response: {
        ok: true,
        steps,
        databaseExists,
        serverVersion,
        scriptPreview: generateFullSqlScript(session.engine, session.databaseName),
        status: toPublicStatus(session),
      },
    };
  } catch (err) {
    const running = steps.find((s) => s.status === 'running');
    if (running) {
      activeStep = running.id;
      running.status = 'error';
    }
    const diagnosis = diagnoseSqlError(err, activeStep, {
      engine: session.engine,
      host: session.host,
      port: session.port,
      databaseName: session.databaseName,
      username: session.username,
      instanceName: session.instanceName,
      password: session.password,
    });
    if (running) running.detail = diagnosis.title;
    return { response: { ok: false, steps, diagnosis } };
  }
}

export async function executeSqlScriptOnSession(
  sessionId: string | undefined,
  options: {
    mode: 'schema' | 'custom';
    script?: string;
    snapshot?: Partial<Record<string, unknown>>;
  }
): Promise<SqlProvisionResponse & { executedBatches?: number }> {
  const session = sessionId ? sqlSessions.get(sessionId) : undefined;
  if (!session) {
    return {
      ok: false,
      steps: [],
      diagnosis: {
        code: 'NOT_CONNECTED',
        title: 'ابتدا باید به سرور SQL متصل شوید',
        step: 'connect_server',
        cause: 'هنوز اتصال فعالی به سرور SQL برقرار نشده یا زمان نشست به پایان رسیده است.',
        solutions: [
          'نام سرور، نام کاربری و رمز عبور SQL را وارد کرده و ابتدا دکمه «اتصال به سرور SQL» را بزنید.',
          'پس از نمایش وضعیت «متصل به سرور SQL»، روی دکمه «اجرای اسکریپت SQL» کلیک کنید.',
        ],
      },
    };
  }

  // Standard built-in safe schema + optional seed data
  if (options.mode === 'schema') {
    const { response } = await provisionSqlDatabase(
      {
        engine: session.engine,
        serverName: session.serverDisplay,
        port: session.port,
        databaseName: session.databaseName,
        username: session.username,
        password: session.password,
        encrypt: session.encrypt,
        trustServerCertificate: session.trustServerCertificate,
      },
      options.snapshot,
      sessionId
    );
    return response;
  }

  // Custom SQL script execution on the caller's connected SQL server
  const rawScript = String(options.script || '');
  if (rawScript.length > 500_000) {
    return {
      ok: false,
      steps: [
        { id: 'validate', title: 'بررسی اسکریپت SQL', status: 'error', detail: 'حجم اسکریپت بیش از حد مجاز است' },
      ],
      diagnosis: {
        code: 'SCRIPT_TOO_LARGE',
        title: 'حجم اسکریپت بیش از ۵۰۰ کیلوبایت است',
        step: 'validate',
        cause: 'اسکریپت ارسال‌شده بسیار طولانی است و نمی‌تواند در یک درخواست اجرا شود.',
        solutions: [
          'اسکریپت را به بخش‌های کوچک‌تر تقسیم کنید یا گزینه «شامل داده‌های فعلی» را خاموش نمایید.',
          'برای اجرای اسکریپت‌های بسیار حجیم، فایل .sql را دانلود کرده و در SSMS / pgAdmin / phpMyAdmin اجرا کنید.',
        ],
      },
    };
  }

  const batches = splitSqlBatches(session.engine, rawScript);
  if (batches.length === 0) {
    return {
      ok: false,
      steps: [{ id: 'validate', title: 'بررسی اسکریپت SQL', status: 'error', detail: 'اسکریپت خالی است' }],
      diagnosis: {
        code: 'EMPTY_SCRIPT',
        title: 'اسکریپت SQL خالی است',
        step: 'validate',
        cause: 'هیچ دستور قابل اجرایی در کادر اسکریپت یافت نشد.',
        solutions: ['اسکریپت استاندارد را بارگذاری کنید یا حداقل یک دستور SQL معتبر وارد نمایید.'],
      },
    };
  }

  if (batches.length > 120) {
    return {
      ok: false,
      steps: [
        { id: 'validate', title: 'بررسی اسکریپت SQL', status: 'error', detail: 'تعداد دستورات بیش از ۱۲۰ عدد است' },
      ],
      diagnosis: {
        code: 'TOO_MANY_BATCHES',
        title: 'تعداد دستورات اسکریپت بیشتر از سقف مجاز (۱۲۰ دستور) است',
        step: 'validate',
        cause: 'برای جلوگیری از کندی یا قطع ارتباط، در هر نوبت حداکثر ۱۲۰ بخش SQL اجرا می‌شود.',
        solutions: ['اسکریپت را در دو مرحله اجرا کنید یا از «اجرای اسکریپت استاندارد برنامه» استفاده نمایید.'],
      },
    };
  }

  const steps: SqlProvisionStep[] = [
    { id: 'validate', title: `آماده‌سازی ${batches.length} بخش از اسکریپت SQL`, status: 'done' },
    { id: 'connect_server', title: 'اتصال به سرور SQL', status: 'running' },
    { id: 'create_tables', title: 'اجرای دستورات اسکریپت روی سرور', status: 'pending' },
    { id: 'verify_schema', title: 'بررسی نهایی وضعیت جداول', status: 'pending' },
  ];

  let activeStep: SqlProvisionStep['id'] = 'connect_server';
  let executedBatches = 0;

  try {
    const tConn = Date.now();
    if (session.engine === 'mssql') {
      const pool = await new sql.ConnectionPool({
        server: session.host,
        port: session.instanceName ? undefined : session.port,
        user: session.username,
        password: session.password,
        database: 'master',
        connectionTimeout: 8000,
        requestTimeout: 20000,
        options: {
          encrypt: session.encrypt,
          trustServerCertificate: session.trustServerCertificate,
          instanceName: session.instanceName,
        },
      }).connect();
      try {
        steps[1].status = 'done';
        steps[1].durationMs = Date.now() - tConn;
        activeStep = 'create_tables';
        steps[2].status = 'running';
        const tRun = Date.now();
        for (let i = 0; i < batches.length; i += 1) {
          await pool.request().query(batches[i]);
          executedBatches = i + 1;
        }
        steps[2].status = 'done';
        steps[2].detail = `${executedBatches} بخش SQL بدون خطا اجرا شد`;
        steps[2].durationMs = Date.now() - tRun;
      } finally {
        await pool.close();
      }
    } else if (session.engine === 'postgresql') {
      const sslOpt = session.encrypt ? { rejectUnauthorized: !session.trustServerCertificate } : false;
      const targetDb =
        batches.some((b) => /\bCREATE\s+DATABASE\b/i.test(b)) ? 'postgres' : session.databaseName;
      const pool = new PgPool({
        host: session.host,
        port: session.port,
        user: session.username,
        password: session.password,
        database: targetDb,
        ssl: sslOpt,
        connectionTimeoutMillis: 8000,
        statement_timeout: 20000,
        max: 1,
      });
      try {
        steps[1].status = 'done';
        steps[1].durationMs = Date.now() - tConn;
        activeStep = 'create_tables';
        steps[2].status = 'running';
        const tRun = Date.now();
        for (let i = 0; i < batches.length; i += 1) {
          await pool.query(batches[i]);
          executedBatches = i + 1;
        }
        steps[2].status = 'done';
        steps[2].detail = `${executedBatches} دستور SQL بدون خطا اجرا شد`;
        steps[2].durationMs = Date.now() - tRun;
      } finally {
        await pool.end();
      }
    } else {
      const conn = await mysql.createConnection({
        host: session.host,
        port: session.port,
        user: session.username,
        password: session.password,
        connectTimeout: 8000,
        ssl: session.encrypt ? { rejectUnauthorized: !session.trustServerCertificate } : undefined,
      });
      try {
        steps[1].status = 'done';
        steps[1].durationMs = Date.now() - tConn;
        activeStep = 'create_tables';
        steps[2].status = 'running';
        const tRun = Date.now();
        for (let i = 0; i < batches.length; i += 1) {
          await conn.query(batches[i]);
          executedBatches = i + 1;
        }
        steps[2].status = 'done';
        steps[2].detail = `${executedBatches} دستور SQL بدون خطا اجرا شد`;
        steps[2].durationMs = Date.now() - tRun;
      } finally {
        await conn.end();
      }
    }

    steps[3].status = 'done';
    steps[3].detail = 'اجرای اسکریپت با موفقیت تکمیل شد';
    session.lastSyncAt = new Date().toISOString();

    // Refresh table count softly after custom script
    const refreshed = await connectSqlOnly(
      {
        engine: session.engine,
        serverName: session.serverDisplay,
        port: session.port,
        databaseName: session.databaseName,
        username: session.username,
        password: session.password,
        encrypt: session.encrypt,
        trustServerCertificate: session.trustServerCertificate,
      },
      sessionId
    );
    if (refreshed.response.ok && refreshed.response.status) {
      session.lastTableCount = refreshed.response.status.tableCount;
      session.lastRowCounts = refreshed.response.status.rowCounts;
    }

    return {
      ok: true,
      steps,
      executedBatches,
      status: toPublicStatus(session),
    };
  } catch (err) {
    const running = steps.find((s) => s.status === 'running');
    if (running) {
      activeStep = running.id;
      running.status = 'error';
    }
    const baseDiag = diagnoseSqlError(err, activeStep, {
      engine: session.engine,
      host: session.host,
      port: session.port,
      databaseName: session.databaseName,
      username: session.username,
      instanceName: session.instanceName,
      password: session.password,
    });
    const batchNote =
      activeStep === 'create_tables'
        ? ` (خطا در دستور شماره ${executedBatches + 1} از ${batches.length})`
        : '';
    const diagnosis: SqlDiagnosticError = {
      ...baseDiag,
      title: `${baseDiag.title}${batchNote}`,
    };
    if (running) running.detail = diagnosis.title;
    return {
      ok: false,
      steps,
      executedBatches,
      diagnosis,
    };
  }
}

function toPublicStatus(session: StoredSqlSession): SqlConnectionStatus {
  return {
    connected: true,
    engine: session.engine,
    serverName: session.serverDisplay,
    port: session.port,
    databaseName: session.databaseName,
    username: session.username,
    connectedAt: session.connectedAt,
    lastSyncAt: session.lastSyncAt,
    tableCount: session.lastTableCount ?? SQL_COLLECTION_TABLES.length + 1,
    rowCounts: session.lastRowCounts,
  };
}

export function getSqlSessionStatus(sessionId: string | undefined): SqlConnectionStatus {
  const session = sessionId ? sqlSessions.get(sessionId) : undefined;
  if (!session) return { connected: false };
  return toPublicStatus(session);
}

export function disconnectSqlSession(sessionId: string | undefined): void {
  if (sessionId) {
    sqlSessions.delete(sessionId);
  }
}
