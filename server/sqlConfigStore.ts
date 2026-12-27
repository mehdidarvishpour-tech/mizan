import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  isBlockedMetadataHost,
  isValidSqlIdentifier,
  parseServerHostAndInstance,
} from '../shared/sqlSchema.ts';

const execFileAsync = promisify(execFile);

export type SqlConfigEncryptionMode =
  | 'dpapi-localmachine'
  | 'dpapi-currentuser'
  | 'aes-256-gcm-dev';

export interface SqlServerConfigInput {
  server: string;
  instanceName?: string;
  port?: number;
  database: string;
  username: string;
  password: string;
  encrypt?: boolean;
  trustServerCertificate?: boolean;
  savePassword?: boolean;
  useSavedPassword?: boolean;
  companyCode?: string;
  fiscalYear?: number;
  isSandbox?: boolean;
  displayTitle?: string;
  dataDirectory?: string;
}

export interface NormalizedSqlServerConfig {
  server: string;
  host: string;
  instanceName?: string;
  port: number;
  database: string;
  username: string;
  password: string;
  encrypt: boolean;
  trustServerCertificate: boolean;
}

export interface PublicSqlServerConfig {
  server: string;
  host: string;
  instanceName?: string;
  port: number;
  database: string;
  username: string;
  encrypt: boolean;
  trustServerCertificate: boolean;
  encryptionMode: SqlConfigEncryptionMode;
  hasSavedPassword: boolean;
  configPath: string;
  updatedAt: string;
}

interface PersistedSqlConfigFile {
  version: 1;
  engine: 'mssql';
  server: string;
  host: string;
  instanceName?: string;
  port: number;
  database: string;
  username: string;
  encrypt: boolean;
  trustServerCertificate: boolean;
  encryptionMode: SqlConfigEncryptionMode;
  encryptedPassword: string;
  iv?: string;
  authTag?: string;
  updatedAt: string;
}

export const CONFIG_FILENAME = 'sql-config.json';
const DEV_KEY_FILENAME = '.mizan-dev-key';

export function resolveMizanConfigDir(customDir?: string): string {
  if (customDir && customDir.trim()) {
    return path.resolve(customDir.trim());
  }
  if (process.env['MIZAN_CONFIG_DIR']?.trim()) {
    return path.resolve(process.env['MIZAN_CONFIG_DIR'].trim());
  }
  if (process.platform === 'win32') {
    const programData = process.env['PROGRAMDATA'] || 'C:\\ProgramData';
    return path.join(programData, 'Mizan');
  }
  return path.join(os.homedir(), '.mizan');
}

export function getSqlConfigFilePath(customDir?: string): string {
  return path.join(resolveMizanConfigDir(customDir), CONFIG_FILENAME);
}

/**
 * Validates SQL Server / Express connection inputs strictly.
 * Blocks invalid identifiers, non-MSSQL hosts, and link-local metadata hosts.
 * Blocks `sa` login unless `options.allowSa` is explicitly enabled (central server setup/discovery).
 */
export function validateSqlServerConfigInput(
  raw: Partial<SqlServerConfigInput>,
  options?: { requirePassword?: boolean; allowSa?: boolean }
): { ok: true; config: NormalizedSqlServerConfig } | { ok: false; code: string; error: string } {
  const requirePassword = options?.requirePassword !== false;
  const allowSa = options?.allowSa === true;
  const rawServer = String(raw.server ?? '').trim();
  if (!rawServer) {
    return {
      ok: false,
      code: 'INVALID_SERVER',
      error: 'آدرس سرور SQL Server الزامی است (مثال: .\\SQLEXPRESS یا 192.168.1.10,1433).',
    };
  }

  // Support explicit instanceName alongside server host
  const combinedServer =
    raw.instanceName && !rawServer.includes('\\') && !rawServer.includes(',')
      ? `${rawServer}\\${String(raw.instanceName).trim()}`
      : rawServer;

  const parsed = parseServerHostAndInstance(combinedServer);
  if (!parsed) {
    return {
      ok: false,
      code: 'INVALID_SERVER',
      error:
        'فرمت نام سرور نامعتبر است. فقط نام سرور، IP، پورت یا Instance مجاز است (مثال: SERVER\\SQLEXPRESS).',
    };
  }

  if (isBlockedMetadataHost(parsed.host)) {
    return {
      ok: false,
      code: 'BLOCKED_HOST',
      error: 'اتصال به آدرس‌های سیستمی link-local مجاز نیست.',
    };
  }

  const database = String(raw.database ?? '').trim() || 'MizanDB';
  if (!isValidSqlIdentifier(database)) {
    return {
      ok: false,
      code: 'INVALID_DATABASE',
      error:
        'نام دیتابیس فقط باید شامل حروف انگلیسی، عدد و خط زیر (_) باشد و با حرف انگلیسی شروع شود.',
    };
  }

  const username = String(raw.username ?? '').trim();
  if (!username) {
    return {
      ok: false,
      code: 'INVALID_USERNAME',
      error: 'نام کاربری SQL Server الزامی است.',
    };
  }
  if (!allowSa && username.toLowerCase() === 'sa') {
    return {
      ok: false,
      code: 'FORBIDDEN_SA_USER',
      error:
        'استفاده از کاربر مدیر کل «sa» مجاز نیست. لطفاً یک کاربر اختصاصی SQL با دسترسی فقط به دیتابیس میزان (مثلاً mizan_app) بسازید.',
    };
  }
  if (username.length > 128 || /[\u0000-\u001f\u007f]/.test(username)) {
    return {
      ok: false,
      code: 'INVALID_USERNAME',
      error: 'نام کاربری SQL Server نامعتبر است.',
    };
  }

  const password = typeof raw.password === 'string' ? raw.password : '';
  if (requirePassword && password.length === 0) {
    return {
      ok: false,
      code: 'MISSING_PASSWORD',
      error: 'رمز عبور کاربر SQL Server الزامی است.',
    };
  }

  const port = parsed.port ?? (raw.port !== undefined ? Number(raw.port) : 1433);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return {
      ok: false,
      code: 'INVALID_PORT',
      error: 'شماره پورت باید عددی بین ۱ تا ۶۵۵۳۵ باشد.',
    };
  }

  return {
    ok: true,
    config: {
      server: combinedServer,
      host: parsed.host,
      instanceName: parsed.instanceName || (raw.instanceName?.trim() || undefined),
      port,
      database,
      username,
      password,
      encrypt: Boolean(raw.encrypt),
      trustServerCertificate: raw.trustServerCertificate !== false,
    },
  };
}

async function dpapiProtectWindows(
  plainText: string,
  scope: 'LocalMachine' | 'CurrentUser'
): Promise<string> {
  const b64In = Buffer.from(plainText, 'utf8').toString('base64');
  const script =
    `Add-Type -AssemblyName System.Security; ` +
    `$in = [Console]::In.ReadToEnd().Trim(); ` +
    `$bytes = [Convert]::FromBase64String($in); ` +
    `$enc = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::${scope}); ` +
    `[Console]::Out.Write([Convert]::ToBase64String($enc));`;

  const child = execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { maxBuffer: 1024 * 1024, timeout: 10_000 }
  );
  child.child.stdin?.write(b64In);
  child.child.stdin?.end();
  const { stdout } = await child;
  const result = stdout.trim();
  if (!result) {
    throw new Error('DPAPI encryption returned empty output.');
  }
  return result;
}

async function dpapiUnprotectWindows(
  cipherBase64: string,
  scope: 'LocalMachine' | 'CurrentUser'
): Promise<string> {
  const script =
    `Add-Type -AssemblyName System.Security; ` +
    `$in = [Console]::In.ReadToEnd().Trim(); ` +
    `$bytes = [Convert]::FromBase64String($in); ` +
    `$dec = [System.Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::${scope}); ` +
    `[Console]::Out.Write([Convert]::ToBase64String($dec));`;

  const child = execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { maxBuffer: 1024 * 1024, timeout: 10_000 }
  );
  child.child.stdin?.write(cipherBase64.trim());
  child.child.stdin?.end();
  const { stdout } = await child;
  const b64Out = stdout.trim();
  if (!b64Out) {
    throw new Error('DPAPI decryption returned empty output.');
  }
  return Buffer.from(b64Out, 'base64').toString('utf8');
}

function getOrCreateDevEncryptionKey(configDir: string): Buffer {
  const envKey = process.env['MIZAN_CONFIG_KEY']?.trim();
  if (envKey) {
    return crypto.createHash('sha256').update(envKey, 'utf8').digest();
  }
  fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
  const keyPath = path.join(configDir, DEV_KEY_FILENAME);
  if (fs.existsSync(keyPath)) {
    const raw = fs.readFileSync(keyPath, 'utf8').trim();
    const buf = Buffer.from(raw, 'hex');
    if (buf.length === 32) return buf;
  }
  const newKey = crypto.randomBytes(32);
  fs.writeFileSync(keyPath, newKey.toString('hex'), { encoding: 'utf8', mode: 0o600 });
  return newKey;
}

export async function saveSqlServerConfig(
  config: NormalizedSqlServerConfig,
  options?: {
    configDir?: string;
    dpapiScope?: 'LocalMachine' | 'CurrentUser';
    omitPassword?: boolean;
  }
): Promise<PublicSqlServerConfig> {
  const configDir = resolveMizanConfigDir(options?.configDir);
  fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
  const filePath = path.join(configDir, CONFIG_FILENAME);

  const now = new Date().toISOString();
  const omitPassword = options?.omitPassword === true;
  let encryptionMode: SqlConfigEncryptionMode;
  let encryptedPassword = '';
  let iv: string | undefined;
  let authTag: string | undefined;

  if (process.platform === 'win32') {
    const scope = options?.dpapiScope ?? 'LocalMachine';
    encryptionMode = scope === 'CurrentUser' ? 'dpapi-currentuser' : 'dpapi-localmachine';
    if (!omitPassword && config.password) {
      encryptedPassword = await dpapiProtectWindows(config.password, scope);
    }
  } else {
    // Non-Windows runtime (Linux container/preview): AES-256-GCM envelope stored server-side only
    encryptionMode = 'aes-256-gcm-dev';
    if (!omitPassword && config.password) {
      const key = getOrCreateDevEncryptionKey(configDir);
      const ivBuf = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, ivBuf);
      const enc = Buffer.concat([cipher.update(config.password, 'utf8'), cipher.final()]);
      encryptedPassword = enc.toString('base64');
      iv = ivBuf.toString('base64');
      authTag = cipher.getAuthTag().toString('base64');
    }
  }

  const filePayload: PersistedSqlConfigFile = {
    version: 1,
    engine: 'mssql',
    server: config.server,
    host: config.host,
    instanceName: config.instanceName,
    port: config.port,
    database: config.database,
    username: config.username,
    encrypt: config.encrypt,
    trustServerCertificate: config.trustServerCertificate,
    encryptionMode,
    encryptedPassword,
    iv,
    authTag,
    updatedAt: now,
  };

  const tempPath = `${filePath}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(filePayload, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
  fs.renameSync(tempPath, filePath);

  return {
    server: filePayload.server,
    host: filePayload.host,
    instanceName: filePayload.instanceName,
    port: filePayload.port,
    database: filePayload.database,
    username: filePayload.username,
    encrypt: filePayload.encrypt,
    trustServerCertificate: filePayload.trustServerCertificate,
    encryptionMode: filePayload.encryptionMode,
    hasSavedPassword: Boolean(filePayload.encryptedPassword),
    configPath: filePath,
    updatedAt: filePayload.updatedAt,
  };
}

export function clearSavedSqlPassword(options?: { configDir?: string }): PublicSqlServerConfig | null {
  const filePath = getSqlConfigFilePath(options?.configDir);
  if (!fs.existsSync(filePath)) return null;
  const raw = fs.readFileSync(filePath, 'utf8');
  const parsed = JSON.parse(raw) as PersistedSqlConfigFile;
  if (!parsed || parsed.engine !== 'mssql') return null;

  const updated: PersistedSqlConfigFile = {
    ...parsed,
    encryptedPassword: '',
    iv: undefined,
    authTag: undefined,
    updatedAt: new Date().toISOString(),
  };
  const tempPath = `${filePath}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(updated, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
  fs.renameSync(tempPath, filePath);

  return {
    server: updated.server,
    host: updated.host,
    instanceName: updated.instanceName,
    port: Number(updated.port) || 1433,
    database: updated.database,
    username: updated.username,
    encrypt: Boolean(updated.encrypt),
    trustServerCertificate: updated.trustServerCertificate !== false,
    encryptionMode: updated.encryptionMode || 'aes-256-gcm-dev',
    hasSavedPassword: false,
    configPath: filePath,
    updatedAt: updated.updatedAt,
  };
}

export function loadPublicSqlServerConfig(options?: {
  configDir?: string;
}): PublicSqlServerConfig | null {
  const filePath = getSqlConfigFilePath(options?.configDir);
  if (!fs.existsSync(filePath)) return null;
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedSqlConfigFile>;
    if (!parsed || parsed.engine !== 'mssql' || !parsed.server || !parsed.database || !parsed.username) {
      return null;
    }
    return {
      server: parsed.server,
      host: parsed.host || parsed.server,
      instanceName: parsed.instanceName,
      port: Number(parsed.port) || 1433,
      database: parsed.database,
      username: parsed.username,
      encrypt: Boolean(parsed.encrypt),
      trustServerCertificate: parsed.trustServerCertificate !== false,
      encryptionMode: parsed.encryptionMode || 'aes-256-gcm-dev',
      hasSavedPassword: Boolean(parsed.encryptedPassword),
      configPath: filePath,
      updatedAt: parsed.updatedAt || '',
    };
  } catch {
    return null;
  }
}

export async function loadDecryptedSqlServerConfig(options?: {
  configDir?: string;
}): Promise<NormalizedSqlServerConfig | null> {
  const configDir = resolveMizanConfigDir(options?.configDir);
  const filePath = path.join(configDir, CONFIG_FILENAME);
  if (!fs.existsSync(filePath)) return null;
  const raw = fs.readFileSync(filePath, 'utf8');
  const parsed = JSON.parse(raw) as PersistedSqlConfigFile;
  if (!parsed || parsed.engine !== 'mssql' || !parsed.encryptedPassword) {
    return null;
  }

  let password: string;
  if (parsed.encryptionMode === 'dpapi-localmachine') {
    password = await dpapiUnprotectWindows(parsed.encryptedPassword, 'LocalMachine');
  } else if (parsed.encryptionMode === 'dpapi-currentuser') {
    password = await dpapiUnprotectWindows(parsed.encryptedPassword, 'CurrentUser');
  } else {
    if (!parsed.iv || !parsed.authTag) {
      throw new Error('Encrypted SQL config is missing GCM IV/AuthTag.');
    }
    const key = getOrCreateDevEncryptionKey(configDir);
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(parsed.iv, 'base64')
    );
    decipher.setAuthTag(Buffer.from(parsed.authTag, 'base64'));
    const dec = Buffer.concat([
      decipher.update(Buffer.from(parsed.encryptedPassword, 'base64')),
      decipher.final(),
    ]);
    password = dec.toString('utf8');
  }

  const check = validateSqlServerConfigInput(
    {
      server: parsed.server,
      instanceName: parsed.instanceName,
      port: parsed.port,
      database: parsed.database,
      username: parsed.username,
      password,
      encrypt: parsed.encrypt,
      trustServerCertificate: parsed.trustServerCertificate,
    },
    { allowSa: true }
  );
  if (!check.ok) {
    throw new Error(check.error);
  }
  return check.config;
}
