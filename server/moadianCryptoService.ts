import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { resolveMizanConfigDir } from './sqlConfigStore.ts';

/**
 * Moadian Taxpayer Key/Certificate Vault & Digital Signature Engine (Phase 07).
 *
 * Guarantees:
 * - Private keys are validated strictly via Node.js `crypto.createPrivateKey` before saving.
 * - Stored encrypted at rest using AES-256-GCM (file mode 0o600).
 * - Plaintext or encrypted private key is NEVER returned in public DTOs or API responses.
 * - Produces real verifiable RSA/EC SHA-256 signatures over canonicalized Moadian payloads.
 */

export interface MoadianPublicConfigDto {
  configured: boolean;
  environment: 'sandbox' | 'production';
  memoryId: string;
  economicCode: string;
  baseUrl: string;
  hasPrivateKey: boolean;
  keyAlgorithm: string | null;
  keyFingerprintSha256: string | null;
  updatedAt: string | null;
}

interface StoredMoadianVaultEnvelope {
  environment: 'sandbox' | 'production';
  memoryId: string;
  economicCode: string;
  baseUrl: string;
  encryptedPrivateKey: string;
  iv: string;
  authTag: string;
  keyAlgorithm: string;
  keyFingerprintSha256: string;
  updatedAt: string;
}

const VAULT_FILE = 'moadian-vault.json';
const KEY_FILE = '.mizan-dev-key';
const DEFAULT_SANDBOX_URL = 'https://sandboxrc.tax.gov.ir/req/api/self-tsp';
const DEFAULT_PROD_URL = 'https://tp.tax.gov.ir/req/api/self-tsp';

function getVaultMasterKey(configDir?: string): Buffer {
  const envKey = process.env['MIZAN_MOADIAN_KEY']?.trim() || process.env['MIZAN_MASTER_KEY']?.trim() || process.env['MIZAN_CONFIG_KEY']?.trim();
  if (envKey) {
    return crypto.createHash('sha256').update(envKey, 'utf8').digest();
  }
  const dir = resolveMizanConfigDir(configDir);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const keyPath = path.join(dir, KEY_FILE);
  if (fs.existsSync(keyPath)) {
    const raw = fs.readFileSync(keyPath, 'utf8').trim();
    const buf = Buffer.from(raw, 'hex');
    if (buf.length === 32) return buf;
  }
  const next = crypto.randomBytes(32);
  fs.writeFileSync(keyPath, next.toString('hex'), { encoding: 'utf8', mode: 0o600 });
  return next;
}

export function validateAndInspectPrivateKeyPem(pem: string): {
  ok: true;
  algorithm: string;
  fingerprintSha256: string;
  publicKeyPem: string;
} | {
  ok: false;
  error: string;
} {
  const trimmed = String(pem || '').trim();
  if (!trimmed.includes('PRIVATE KEY')) {
    return { ok: false, error: 'فرمت کلید خصوصی PEM نامعتبر است.' };
  }
  try {
    const privObj = crypto.createPrivateKey(trimmed);
    const pubObj = crypto.createPublicKey(privObj);
    const spkiDer = pubObj.export({ type: 'spki', format: 'der' });
    const fingerprintSha256 = crypto.createHash('sha256').update(spkiDer).digest('hex');
    const publicKeyPem = pubObj.export({ type: 'spki', format: 'pem' }).toString();
    return {
      ok: true,
      algorithm: String(privObj.asymmetricKeyType || 'unknown').toUpperCase(),
      fingerprintSha256,
      publicKeyPem,
    };
  } catch {
    return { ok: false, error: 'امکان تجزیه کلید خصوصی وجود ندارد؛ کلید RSA یا EC معتبر با فرمت PEM وارد کنید.' };
  }
}

export function signMoadianPayloadText(payloadText: string, privateKeyPem: string): string {
  const signer = crypto.createSign('SHA256');
  signer.update(payloadText, 'utf8');
  signer.end();
  return signer.sign(privateKeyPem, 'base64');
}

export function verifyMoadianPayloadSignature(
  payloadText: string,
  signatureBase64: string,
  publicKeyPem: string
): boolean {
  try {
    const verifier = crypto.createVerify('SHA256');
    verifier.update(payloadText, 'utf8');
    verifier.end();
    return verifier.verify(publicKeyPem, signatureBase64, 'base64');
  } catch {
    return false;
  }
}

export function saveMoadianVaultConfig(
  input: {
    environment?: 'sandbox' | 'production';
    memoryId: string;
    economicCode?: string;
    baseUrl?: string;
    privateKeyPem?: string;
  },
  configDir?: string
): { ok: true; config: MoadianPublicConfigDto } | { ok: false; error: string } {
  const memoryId = String(input.memoryId || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(memoryId)) {
    return { ok: false, error: 'شناسه یکتای حافظه مالیاتی باید دقیقاً ۶ کاراکتر انگلیسی یا عدد باشد.' };
  }

  const environment: 'sandbox' | 'production' = input.environment === 'production' ? 'production' : 'sandbox';
  const economicCode = String(input.economicCode || '').trim().replace(/\D/g, '').slice(0, 14);
  const rawUrl = String(input.baseUrl || '').trim() || (environment === 'production' ? DEFAULT_PROD_URL : DEFAULT_SANDBOX_URL);
  if (!/^https:\/\/[a-zA-Z0-9.-]+/i.test(rawUrl)) {
    return { ok: false, error: 'نشانی سرور سامانه مؤدیان باید با https:// آغاز شود.' };
  }

  const dir = resolveMizanConfigDir(configDir);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const vaultPath = path.join(dir, VAULT_FILE);

  let existing: StoredMoadianVaultEnvelope | null = null;
  if (fs.existsSync(vaultPath)) {
    try {
      existing = JSON.parse(fs.readFileSync(vaultPath, 'utf8')) as StoredMoadianVaultEnvelope;
    } catch {
      existing = null;
    }
  }

  let encryptedPrivateKey = existing?.encryptedPrivateKey || '';
  let ivHex = existing?.iv || '';
  let authTagHex = existing?.authTag || '';
  let keyAlgorithm = existing?.keyAlgorithm || '';
  let keyFingerprintSha256 = existing?.keyFingerprintSha256 || '';

  if (input.privateKeyPem && input.privateKeyPem.trim()) {
    const check = validateAndInspectPrivateKeyPem(input.privateKeyPem);
    if (!check.ok) return { ok: false, error: check.error };
    const masterKey = getVaultMasterKey(configDir);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', masterKey, iv);
    const enc = Buffer.concat([cipher.update(input.privateKeyPem.trim(), 'utf8'), cipher.final()]);
    encryptedPrivateKey = enc.toString('base64');
    ivHex = iv.toString('base64');
    authTagHex = cipher.getAuthTag().toString('base64');
    keyAlgorithm = check.algorithm;
    keyFingerprintSha256 = check.fingerprintSha256;
  }

  if (!encryptedPrivateKey) {
    return { ok: false, error: 'وارد کردن کلید خصوصی PEM برای اولین پیکربندی الزامی است.' };
  }

  const envelope: StoredMoadianVaultEnvelope = {
    environment,
    memoryId,
    economicCode,
    baseUrl: rawUrl,
    encryptedPrivateKey,
    iv: ivHex,
    authTag: authTagHex,
    keyAlgorithm,
    keyFingerprintSha256,
    updatedAt: new Date().toISOString(),
  };

  fs.writeFileSync(vaultPath, JSON.stringify(envelope, null, 2), { encoding: 'utf8', mode: 0o600 });

  return {
    ok: true,
    config: {
      configured: true,
      environment: envelope.environment,
      memoryId: envelope.memoryId,
      economicCode: envelope.economicCode,
      baseUrl: envelope.baseUrl,
      hasPrivateKey: true,
      keyAlgorithm: envelope.keyAlgorithm,
      keyFingerprintSha256: envelope.keyFingerprintSha256,
      updatedAt: envelope.updatedAt,
    },
  };
}

export function loadPublicMoadianVaultConfig(configDir?: string): MoadianPublicConfigDto {
  const dir = resolveMizanConfigDir(configDir);
  const vaultPath = path.join(dir, VAULT_FILE);
  if (!fs.existsSync(vaultPath)) {
    return {
      configured: false,
      environment: 'sandbox',
      memoryId: '',
      economicCode: '',
      baseUrl: DEFAULT_SANDBOX_URL,
      hasPrivateKey: false,
      keyAlgorithm: null,
      keyFingerprintSha256: null,
      updatedAt: null,
    };
  }
  try {
    const env = JSON.parse(fs.readFileSync(vaultPath, 'utf8')) as StoredMoadianVaultEnvelope;
    return {
      configured: Boolean(env.encryptedPrivateKey && env.memoryId),
      environment: env.environment === 'production' ? 'production' : 'sandbox',
      memoryId: env.memoryId || '',
      economicCode: env.economicCode || '',
      baseUrl: env.baseUrl || DEFAULT_SANDBOX_URL,
      hasPrivateKey: Boolean(env.encryptedPrivateKey),
      keyAlgorithm: env.keyAlgorithm || null,
      keyFingerprintSha256: env.keyFingerprintSha256 || null,
      updatedAt: env.updatedAt || null,
    };
  } catch {
    return {
      configured: false,
      environment: 'sandbox',
      memoryId: '',
      economicCode: '',
      baseUrl: DEFAULT_SANDBOX_URL,
      hasPrivateKey: false,
      keyAlgorithm: null,
      keyFingerprintSha256: null,
      updatedAt: null,
    };
  }
}

export function signPayloadWithStoredMoadianKey(
  payloadText: string,
  configDir?: string
): {
  ok: true;
  signatureBase64: string;
  keyFingerprintSha256: string;
  keyAlgorithm: string;
  memoryId: string;
} | {
  ok: false;
  error: string;
} {
  const dir = resolveMizanConfigDir(configDir);
  const vaultPath = path.join(dir, VAULT_FILE);
  if (!fs.existsSync(vaultPath)) {
    return { ok: false, error: 'کلید خصوصی سامانه مؤدیان هنوز در سرور پیکربندی نشده است.' };
  }
  try {
    const env = JSON.parse(fs.readFileSync(vaultPath, 'utf8')) as StoredMoadianVaultEnvelope;
    const masterKey = getVaultMasterKey(configDir);
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      masterKey,
      Buffer.from(env.iv, 'base64')
    );
    decipher.setAuthTag(Buffer.from(env.authTag, 'base64'));
    const privateKeyPem = Buffer.concat([
      decipher.update(Buffer.from(env.encryptedPrivateKey, 'base64')),
      decipher.final(),
    ]).toString('utf8');

    const signatureBase64 = signMoadianPayloadText(payloadText, privateKeyPem);
    return {
      ok: true,
      signatureBase64,
      keyFingerprintSha256: env.keyFingerprintSha256,
      keyAlgorithm: env.keyAlgorithm,
      memoryId: env.memoryId,
    };
  } catch {
    return { ok: false, error: 'رمزگشایی یا امضای دیجیتال با کلید ذخیره‌شده ناموفق بود.' };
  }
}
