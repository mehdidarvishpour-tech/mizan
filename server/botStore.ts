import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { resolveMizanConfigDir, type SqlConfigEncryptionMode } from './sqlConfigStore.ts';
import {
  BOT_PLATFORMS,
  type BotAuditLogEntry,
  type BotCatalogSnapshot,
  type BotDraftPayload,
  type BotDraftRecord,
  type BotDraftType,
  type BotErrorRecord,
  type BotLinkedUserRecord,
  type BotPlatform,
  DEFAULT_BOT_BASE_URLS,
  type PublicBotPairingCode,
  type PublicBotPlatformConfig,
  maskBotToken,
  redactBotToken,
} from '../shared/botTypes.ts';
import { validateBotBaseUrl, validateProxyUrl } from './botHttpClient.ts';

const BOT_DIR_NAME = 'bot-data';
const CONFIG_FILE = 'config.json';
const STATE_FILE = 'state.json';
const FILES_DIR = 'files';
const DEV_KEY_FILENAME = '.mizan-dev-key';
const MAX_AUDIT_LOGS = 1000;
const MAX_ERROR_LOGS = 300;
const MAX_PROCESSED_IDS = 2000;

interface StoredPlatformConfig {
  enabled: boolean;
  baseUrl: string;
  proxyUrl: string;
  pollTimeoutSec: number;
  encryptedToken: string;
  tokenMask: string;
  encryptionMode: SqlConfigEncryptionMode;
  iv?: string;
  authTag?: string;
  botUsername?: string;
  botDisplayName?: string;
  lastUpdateId: number;
  lastPollAt?: string;
  lastSuccessAt?: string;
  lastError?: string;
  lastErrorCause?: string;
  lastErrorSolution?: string;
  consecutiveFailures: number;
  updatedAt: string;
}

interface StoredPairingCode {
  id: string;
  codeHash: string;
  targetUserId: string;
  targetUsername: string;
  targetFullName: string;
  isAdmin: boolean;
  permissions: Record<string, boolean>;
  platformScope: BotPlatform | 'any';
  expiresAt: string;
  usedAt?: string;
  usedPlatform?: BotPlatform;
  createdByUserId: string;
  createdByName: string;
  createdAt: string;
}

interface StoredDraftRecord extends Omit<BotDraftRecord, 'hasAttachment'> {
  attachmentRelPath?: string;
}

interface PersistedBotConfigFile {
  version: 1;
  platforms: Record<BotPlatform, StoredPlatformConfig>;
}

interface PersistedBotStateFile {
  version: 1;
  draftSeq: number;
  draftSeqDate: string;
  pairingCodes: StoredPairingCode[];
  linkedUsers: BotLinkedUserRecord[];
  processedUpdateIds: Record<BotPlatform, number[]>;
  drafts: StoredDraftRecord[];
  auditLogs: BotAuditLogEntry[];
  errors: BotErrorRecord[];
  catalog: BotCatalogSnapshot;
}

function emptyPlatformConfig(platform: BotPlatform): StoredPlatformConfig {
  return {
    enabled: false,
    baseUrl: DEFAULT_BOT_BASE_URLS[platform],
    proxyUrl: '',
    pollTimeoutSec: 25,
    encryptedToken: '',
    tokenMask: '',
    encryptionMode: 'aes-256-gcm-dev',
    lastUpdateId: 0,
    consecutiveFailures: 0,
    updatedAt: '',
  };
}

function emptyState(): PersistedBotStateFile {
  return {
    version: 1,
    draftSeq: 0,
    draftSeqDate: '',
    pairingCodes: [],
    linkedUsers: [],
    processedUpdateIds: { bale: [], telegram: [] },
    drafts: [],
    auditLogs: [],
    errors: [],
    catalog: { products: [], contacts: [], updatedAt: '' },
  };
}

function atomicWriteJson(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, filePath);
}

function getOrCreateEncryptionKey(configDir: string): Buffer {
  const envKey = process.env['MIZAN_BOT_KEY']?.trim() || process.env['MIZAN_CONFIG_KEY']?.trim();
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

function encryptSecret(plain: string, configDir: string): {
  encryptedToken: string;
  iv: string;
  authTag: string;
  encryptionMode: SqlConfigEncryptionMode;
} {
  const key = getOrCreateEncryptionKey(configDir);
  const ivBuf = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, ivBuf);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return {
    encryptedToken: enc.toString('base64'),
    iv: ivBuf.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
    encryptionMode: 'aes-256-gcm-dev',
  };
}

function decryptSecret(
  stored: Pick<StoredPlatformConfig, 'encryptedToken' | 'iv' | 'authTag'>,
  configDir: string
): string {
  if (!stored.encryptedToken) return '';
  if (!stored.iv || !stored.authTag) {
    throw new Error('Encrypted bot token metadata is missing.');
  }
  const key = getOrCreateEncryptionKey(configDir);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(stored.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(stored.authTag, 'base64'));
  const dec = Buffer.concat([
    decipher.update(Buffer.from(stored.encryptedToken, 'base64')),
    decipher.final(),
  ]);
  return dec.toString('utf8');
}

function hashPairingCode(code: string): string {
  return crypto.createHash('sha256').update(code.trim().toUpperCase(), 'utf8').digest('hex');
}

function generateReadablePairingCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  let out = '';
  for (let i = 0; i < 8; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

export class BotStore {
  readonly baseConfigDir: string;
  readonly botDir: string;
  readonly configPath: string;
  readonly statePath: string;
  readonly filesDir: string;
  private allowLoopbackHttp: boolean;
  private config: PersistedBotConfigFile;
  private state: PersistedBotStateFile;

  constructor(options?: { configDir?: string; allowLoopbackHttp?: boolean }) {
    this.baseConfigDir = resolveMizanConfigDir(options?.configDir);
    this.botDir = path.join(this.baseConfigDir, BOT_DIR_NAME);
    this.configPath = path.join(this.botDir, CONFIG_FILE);
    this.statePath = path.join(this.botDir, STATE_FILE);
    this.filesDir = path.join(this.botDir, FILES_DIR);
    this.allowLoopbackHttp = Boolean(options?.allowLoopbackHttp);
    fs.mkdirSync(this.filesDir, { recursive: true, mode: 0o700 });
    this.config = this.loadConfigFile();
    this.state = this.loadStateFile();
  }

  private loadConfigFile(): PersistedBotConfigFile {
    try {
      if (fs.existsSync(this.configPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.configPath, 'utf8')) as Partial<PersistedBotConfigFile>;
        return {
          version: 1,
          platforms: {
            bale: { ...emptyPlatformConfig('bale'), ...(parsed.platforms?.bale || {}) },
            telegram: { ...emptyPlatformConfig('telegram'), ...(parsed.platforms?.telegram || {}) },
          },
        };
      }
    } catch {
      // Corrupt config should never crash server boot
    }
    return {
      version: 1,
      platforms: {
        bale: emptyPlatformConfig('bale'),
        telegram: emptyPlatformConfig('telegram'),
      },
    };
  }

  private loadStateFile(): PersistedBotStateFile {
    try {
      if (fs.existsSync(this.statePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.statePath, 'utf8')) as Partial<PersistedBotStateFile>;
        return {
          ...emptyState(),
          ...parsed,
          processedUpdateIds: {
            bale: Array.isArray(parsed.processedUpdateIds?.bale) ? parsed.processedUpdateIds.bale : [],
            telegram: Array.isArray(parsed.processedUpdateIds?.telegram) ? parsed.processedUpdateIds.telegram : [],
          },
          pairingCodes: Array.isArray(parsed.pairingCodes) ? parsed.pairingCodes : [],
          linkedUsers: Array.isArray(parsed.linkedUsers) ? parsed.linkedUsers : [],
          drafts: Array.isArray(parsed.drafts) ? parsed.drafts : [],
          auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
          errors: Array.isArray(parsed.errors) ? parsed.errors : [],
          catalog: parsed.catalog?.products ? parsed.catalog : { products: [], contacts: [], updatedAt: '' },
        };
      }
    } catch {
      // Corrupt state falls back cleanly without breaking server
    }
    return emptyState();
  }

  private saveConfig(): void {
    atomicWriteJson(this.configPath, this.config);
  }

  private saveState(): void {
    atomicWriteJson(this.statePath, this.state);
  }

  // ==================== Platform Config ====================

  getPublicConfig(
    platform: BotPlatform,
    runtime?: { polling: boolean; connected: boolean }
  ): PublicBotPlatformConfig {
    const c = this.config.platforms[platform];
    return {
      platform,
      enabled: c.enabled,
      baseUrl: c.baseUrl || DEFAULT_BOT_BASE_URLS[platform],
      proxyUrl: c.proxyUrl || '',
      pollTimeoutSec: c.pollTimeoutSec || 25,
      hasToken: Boolean(c.encryptedToken),
      tokenMask: c.tokenMask || '',
      encryptionMode: c.encryptionMode || 'aes-256-gcm-dev',
      botUsername: c.botUsername,
      botDisplayName: c.botDisplayName,
      lastUpdateId: c.lastUpdateId || 0,
      lastPollAt: c.lastPollAt,
      lastSuccessAt: c.lastSuccessAt,
      connected: Boolean(runtime?.connected),
      polling: Boolean(runtime?.polling),
      lastError: c.lastError,
      lastErrorCause: c.lastErrorCause,
      lastErrorSolution: c.lastErrorSolution,
      consecutiveFailures: c.consecutiveFailures || 0,
      updatedAt: c.updatedAt,
    };
  }

  getDecryptedRuntimeConfig(platform: BotPlatform): {
    enabled: boolean;
    baseUrl: string;
    proxyUrl: string;
    pollTimeoutSec: number;
    token: string;
    lastUpdateId: number;
  } {
    const c = this.config.platforms[platform];
    let token = '';
    if (c.encryptedToken) {
      token = decryptSecret(c, this.baseConfigDir);
    }
    return {
      enabled: c.enabled,
      baseUrl: c.baseUrl || DEFAULT_BOT_BASE_URLS[platform],
      proxyUrl: c.proxyUrl || '',
      pollTimeoutSec: c.pollTimeoutSec || 25,
      token,
      lastUpdateId: c.lastUpdateId || 0,
    };
  }

  updatePlatformConfig(
    platform: BotPlatform,
    input: {
      enabled?: boolean;
      baseUrl?: string;
      proxyUrl?: string;
      pollTimeoutSec?: number;
      token?: string;
      clearToken?: boolean;
    }
  ): { ok: true; config: PublicBotPlatformConfig } | { ok: false; error: string } {
    const current = this.config.platforms[platform];
    const next: StoredPlatformConfig = { ...current };

    if (input.baseUrl !== undefined) {
      const check = validateBotBaseUrl(input.baseUrl, platform, {
        allowLoopbackHttp: this.allowLoopbackHttp,
      });
      if (!check.ok) return check;
      next.baseUrl = check.baseUrl;
    }
    if (input.proxyUrl !== undefined) {
      const check = validateProxyUrl(input.proxyUrl);
      if (!check.ok) return check;
      next.proxyUrl = check.proxyUrl;
    }
    if (input.pollTimeoutSec !== undefined) {
      const n = Math.round(Number(input.pollTimeoutSec));
      if (!Number.isFinite(n) || n < 1 || n > 50) {
        return { ok: false, error: 'زمان انتظار long polling باید بین ۱ تا ۵۰ ثانیه باشد.' };
      }
      next.pollTimeoutSec = n;
    }
    if (input.clearToken) {
      next.encryptedToken = '';
      next.tokenMask = '';
      next.iv = undefined;
      next.authTag = undefined;
      next.botUsername = undefined;
      next.botDisplayName = undefined;
      next.enabled = false;
    } else if (typeof input.token === 'string' && input.token.trim().length > 0) {
      const cleanToken = input.token.trim();
      if (cleanToken.length < 10 || cleanToken.length > 200 || /\s/.test(cleanToken)) {
        return { ok: false, error: 'فرمت توکن ربات نامعتبر است.' };
      }
      const enc = encryptSecret(cleanToken, this.baseConfigDir);
      next.encryptedToken = enc.encryptedToken;
      next.iv = enc.iv;
      next.authTag = enc.authTag;
      next.encryptionMode = enc.encryptionMode;
      next.tokenMask = maskBotToken(cleanToken);
      next.lastError = undefined;
      next.lastErrorCause = undefined;
      next.lastErrorSolution = undefined;
      next.consecutiveFailures = 0;
    }

    if (input.enabled !== undefined) {
      if (input.enabled && !next.encryptedToken) {
        return { ok: false, error: 'قبل از فعال‌سازی ربات، توکن معتبر را وارد و ذخیره کنید.' };
      }
      next.enabled = Boolean(input.enabled);
    }

    next.updatedAt = new Date().toISOString();
    this.config.platforms[platform] = next;
    this.saveConfig();
    return { ok: true, config: this.getPublicConfig(platform) };
  }

  recordBotIdentity(platform: BotPlatform, info: { username?: string; displayName?: string }): void {
    const c = this.config.platforms[platform];
    c.botUsername = info.username;
    c.botDisplayName = info.displayName;
    c.lastSuccessAt = new Date().toISOString();
    c.lastError = undefined;
    c.lastErrorCause = undefined;
    c.lastErrorSolution = undefined;
    c.consecutiveFailures = 0;
    this.saveConfig();
  }

  recordPollHeartbeat(platform: BotPlatform, ok: boolean): void {
    const c = this.config.platforms[platform];
    const now = new Date().toISOString();
    c.lastPollAt = now;
    if (ok) {
      c.lastSuccessAt = now;
      c.consecutiveFailures = 0;
      c.lastError = undefined;
      c.lastErrorCause = undefined;
      c.lastErrorSolution = undefined;
    }
    this.saveConfig();
  }

  recordBotError(
    platform: BotPlatform,
    err: { code: string; title: string; cause: string; solution: string; technicalDetail: string },
    rawToken?: string
  ): BotErrorRecord {
    const cleanTech = redactBotToken(err.technicalDetail, rawToken).slice(0, 800);
    const record: BotErrorRecord = {
      id: `berr-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      platform,
      code: err.code,
      title: err.title,
      cause: err.cause,
      solution: err.solution,
      technicalDetail: cleanTech,
      occurredAt: new Date().toISOString(),
    };
    const c = this.config.platforms[platform];
    c.lastError = err.title;
    c.lastErrorCause = err.cause;
    c.lastErrorSolution = err.solution;
    c.consecutiveFailures = (c.consecutiveFailures || 0) + 1;
    this.saveConfig();

    this.state.errors.unshift(record);
    if (this.state.errors.length > MAX_ERROR_LOGS) {
      this.state.errors = this.state.errors.slice(0, MAX_ERROR_LOGS);
    }
    this.saveState();
    return record;
  }

  listErrors(limit = 100): BotErrorRecord[] {
    return this.state.errors.slice(0, Math.max(1, Math.min(300, limit)));
  }

  // ==================== Idempotent update_id Tracking ====================

  getLastUpdateId(platform: BotPlatform): number {
    return this.config.platforms[platform].lastUpdateId || 0;
  }

  hasProcessedUpdate(platform: BotPlatform, updateId: number): boolean {
    if (updateId <= (this.config.platforms[platform].lastUpdateId || 0)) {
      return true;
    }
    return this.state.processedUpdateIds[platform].includes(updateId);
  }

  markUpdateProcessed(platform: BotPlatform, updateId: number): void {
    const ids = this.state.processedUpdateIds[platform];
    if (!ids.includes(updateId)) {
      ids.push(updateId);
      if (ids.length > MAX_PROCESSED_IDS) {
        ids.splice(0, ids.length - MAX_PROCESSED_IDS);
      }
    }
    if (updateId > (this.config.platforms[platform].lastUpdateId || 0)) {
      this.config.platforms[platform].lastUpdateId = updateId;
      this.saveConfig();
    }
    this.saveState();
  }

  // ==================== One-Time Pairing Codes ====================

  createPairingCode(input: {
    targetUserId: string;
    targetUsername: string;
    targetFullName: string;
    isAdmin: boolean;
    permissions: Record<string, boolean>;
    platformScope?: BotPlatform | 'any';
    ttlMinutes?: number;
    createdByUserId: string;
    createdByName: string;
  }): { code: string; record: PublicBotPairingCode } {
    const code = generateReadablePairingCode();
    const now = Date.now();
    const ttlMs = Math.max(1, Math.min(1440, input.ttlMinutes ?? 15)) * 60 * 1000;
    const stored: StoredPairingCode = {
      id: `pair-${now}-${crypto.randomBytes(3).toString('hex')}`,
      codeHash: hashPairingCode(code),
      targetUserId: input.targetUserId,
      targetUsername: input.targetUsername,
      targetFullName: input.targetFullName,
      isAdmin: Boolean(input.isAdmin),
      permissions: { ...(input.permissions || {}) },
      platformScope: input.platformScope || 'any',
      expiresAt: new Date(now + ttlMs).toISOString(),
      createdByUserId: input.createdByUserId,
      createdByName: input.createdByName,
      createdAt: new Date(now).toISOString(),
    };
    this.state.pairingCodes.unshift(stored);
    // Prune very old codes
    this.state.pairingCodes = this.state.pairingCodes.slice(0, 200);
    this.saveState();
    return { code, record: this.toPublicPairingCode(stored) };
  }

  private toPublicPairingCode(s: StoredPairingCode): PublicBotPairingCode {
    const expired = Date.parse(s.expiresAt) <= Date.now();
    return {
      id: s.id,
      targetUserId: s.targetUserId,
      targetUsername: s.targetUsername,
      targetFullName: s.targetFullName,
      platformScope: s.platformScope,
      expiresAt: s.expiresAt,
      usedAt: s.usedAt,
      usedPlatform: s.usedPlatform,
      createdByName: s.createdByName,
      createdAt: s.createdAt,
      active: !s.usedAt && !expired,
    };
  }

  listPairingCodes(): PublicBotPairingCode[] {
    return this.state.pairingCodes.map((s) => this.toPublicPairingCode(s));
  }

  revokePairingCode(id: string): boolean {
    const idx = this.state.pairingCodes.findIndex((c) => c.id === id);
    if (idx < 0) return false;
    this.state.pairingCodes.splice(idx, 1);
    this.saveState();
    return true;
  }

  consumePairingCode(params: {
    code: string;
    platform: BotPlatform;
    chatId: string;
    externalUserId: string;
    externalUsername?: string;
    externalFullName: string;
  }): { ok: true; linkedUser: BotLinkedUserRecord } | { ok: false; error: string } {
    const cleanCode = params.code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (cleanCode.length !== 8) {
      return { ok: false, error: 'کد یک‌بارمصرف باید ۸ کاراکتر انگلیسی/عددی باشد.' };
    }
    const targetHash = hashPairingCode(cleanCode);
    const matched = this.state.pairingCodes.find((c) => {
      if (c.codeHash.length !== targetHash.length) return false;
      return crypto.timingSafeEqual(Buffer.from(c.codeHash, 'hex'), Buffer.from(targetHash, 'hex'));
    });
    if (!matched) {
      return { ok: false, error: 'کد اتصال نامعتبر است.' };
    }
    if (matched.usedAt) {
      return { ok: false, error: 'این کد یک‌بارمصرف قبلاً استفاده شده است.' };
    }
    if (Date.parse(matched.expiresAt) <= Date.now()) {
      return { ok: false, error: 'زمان اعتبار این کد به پایان رسیده است؛ از مدیر کد جدید بگیرید.' };
    }
    if (matched.platformScope !== 'any' && matched.platformScope !== params.platform) {
      return { ok: false, error: 'این کد مخصوص پلتفرم دیگری صادر شده است.' };
    }

    const now = new Date().toISOString();
    matched.usedAt = now;
    matched.usedPlatform = params.platform;

    // Remove existing link for the same platform+chatId before linking
    const existingIdx = this.state.linkedUsers.findIndex(
      (u) => u.platform === params.platform && u.chatId === String(params.chatId)
    );
    const linked: BotLinkedUserRecord = {
      id: existingIdx >= 0 ? this.state.linkedUsers[existingIdx].id : `blk-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      platform: params.platform,
      chatId: String(params.chatId),
      externalUserId: String(params.externalUserId),
      externalUsername: params.externalUsername,
      externalFullName: params.externalFullName,
      mizanUserId: matched.targetUserId,
      mizanUsername: matched.targetUsername,
      mizanFullName: matched.targetFullName,
      isAdmin: matched.isAdmin,
      permissions: { ...matched.permissions },
      active: true,
      linkedByUserId: matched.createdByUserId,
      linkedByName: matched.createdByName,
      linkedAt: now,
      lastSeenAt: now,
    };
    if (existingIdx >= 0) {
      this.state.linkedUsers[existingIdx] = linked;
    } else {
      this.state.linkedUsers.unshift(linked);
    }
    this.saveState();
    return { ok: true, linkedUser: { ...linked } };
  }

  // ==================== Linked Users ====================

  findLinkedUser(platform: BotPlatform, chatId: string): BotLinkedUserRecord | null {
    const found = this.state.linkedUsers.find(
      (u) => u.platform === platform && u.chatId === String(chatId) && u.active
    );
    return found ? { ...found } : null;
  }

  touchLinkedUser(platform: BotPlatform, chatId: string): void {
    const found = this.state.linkedUsers.find(
      (u) => u.platform === platform && u.chatId === String(chatId)
    );
    if (found) {
      found.lastSeenAt = new Date().toISOString();
      this.saveState();
    }
  }

  listLinkedUsers(): BotLinkedUserRecord[] {
    return this.state.linkedUsers.map((u) => ({ ...u }));
  }

  setLinkedUserActive(id: string, active: boolean): BotLinkedUserRecord | null {
    const found = this.state.linkedUsers.find((u) => u.id === id);
    if (!found) return null;
    found.active = active;
    this.saveState();
    return { ...found };
  }

  deleteLinkedUser(id: string): boolean {
    const idx = this.state.linkedUsers.findIndex((u) => u.id === id);
    if (idx < 0) return false;
    this.state.linkedUsers.splice(idx, 1);
    this.saveState();
    return true;
  }

  syncLinkedUserPermissions(
    mizanUserId: string,
    info: { isAdmin: boolean; permissions: Record<string, boolean>; fullName?: string }
  ): void {
    let changed = false;
    for (const u of this.state.linkedUsers) {
      if (u.mizanUserId === mizanUserId) {
        u.isAdmin = info.isAdmin;
        u.permissions = { ...info.permissions };
        if (info.fullName) u.mizanFullName = info.fullName;
        changed = true;
      }
    }
    if (changed) this.saveState();
  }

  // ==================== Attachments (confined path) ====================

  saveAttachmentBuffer(content: Buffer, originalName: string): string {
    const extRaw = path.extname(originalName || '').toLowerCase();
    const safeExt = ['.jpg', '.jpeg', '.png', '.webp', '.pdf', '.xlsx', '.xls'].includes(extRaw)
      ? extRaw
      : '.bin';
    const relName = `${Date.now()}-${crypto.randomUUID()}${safeExt}`;
    const resolved = path.resolve(this.filesDir, relName);
    if (!resolved.startsWith(this.filesDir + path.sep)) {
      throw new Error('Invalid attachment path.');
    }
    fs.writeFileSync(resolved, content, { mode: 0o600 });
    return relName;
  }

  resolveAttachmentPath(relName: string): string | null {
    if (!relName || relName.includes('..') || relName.includes('/') || relName.includes('\\')) {
      return null;
    }
    const resolved = path.resolve(this.filesDir, relName);
    if (!resolved.startsWith(this.filesDir + path.sep)) return null;
    if (!fs.existsSync(resolved)) return null;
    return resolved;
  }

  // ==================== Drafts ====================

  private nextDraftCode(): string {
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    if (this.state.draftSeqDate !== today) {
      this.state.draftSeqDate = today;
      this.state.draftSeq = 0;
    }
    this.state.draftSeq += 1;
    return `BOT-${today}-${String(this.state.draftSeq).padStart(4, '0')}`;
  }

  private toPublicDraft(d: StoredDraftRecord): BotDraftRecord {
    const { attachmentRelPath, ...rest } = d;
    return {
      ...rest,
      hasAttachment: Boolean(attachmentRelPath && this.resolveAttachmentPath(attachmentRelPath)),
    };
  }

  createDraft(input: {
    type: BotDraftType;
    platform: BotPlatform;
    chatId: string;
    senderExternalUserId: string;
    senderExternalName: string;
    mizanUserId: string;
    mizanUsername: string;
    mizanFullName: string;
    summary: string;
    payload: BotDraftPayload;
    attachmentRelPath?: string;
  }): BotDraftRecord {
    const now = new Date().toISOString();
    const record: StoredDraftRecord = {
      id: `bd-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
      draftCode: this.nextDraftCode(),
      type: input.type,
      status: 'draft',
      platform: input.platform,
      chatId: String(input.chatId),
      senderExternalUserId: String(input.senderExternalUserId),
      senderExternalName: input.senderExternalName,
      mizanUserId: input.mizanUserId,
      mizanUsername: input.mizanUsername,
      mizanFullName: input.mizanFullName,
      summary: input.summary,
      payload: input.payload,
      attachmentRelPath: input.attachmentRelPath,
      createdAt: now,
      updatedAt: now,
    };
    this.state.drafts.unshift(record);
    this.saveState();
    return this.toPublicDraft(record);
  }

  getDraftById(id: string): BotDraftRecord | null {
    const found = this.state.drafts.find((d) => d.id === id);
    return found ? this.toPublicDraft(found) : null;
  }

  getDraftAttachmentInfo(id: string): { path: string; fileName: string; mimeType: string } | null {
    const found = this.state.drafts.find((d) => d.id === id);
    if (!found?.attachmentRelPath) return null;
    const abs = this.resolveAttachmentPath(found.attachmentRelPath);
    if (!abs) return null;
    return {
      path: abs,
      fileName: found.payload.attachmentFileName || found.attachmentRelPath,
      mimeType: found.payload.attachmentMimeType || 'application/octet-stream',
    };
  }

  listDrafts(filter?: { status?: string; type?: string; platform?: string }): BotDraftRecord[] {
    return this.state.drafts
      .filter((d) => {
        if (filter?.status && filter.status !== 'all' && d.status !== filter.status) return false;
        if (filter?.type && filter.type !== 'all' && d.type !== filter.type) return false;
        if (filter?.platform && filter.platform !== 'all' && d.platform !== filter.platform) return false;
        return true;
      })
      .map((d) => this.toPublicDraft(d));
  }

  updateDraftContent(
    id: string,
    patch: { summary?: string; payload?: BotDraftPayload }
  ): BotDraftRecord | null {
    const found = this.state.drafts.find((d) => d.id === id);
    if (!found || found.status !== 'draft') return null;
    if (patch.summary !== undefined) found.summary = patch.summary;
    if (patch.payload !== undefined) found.payload = patch.payload;
    found.updatedAt = new Date().toISOString();
    this.saveState();
    return this.toPublicDraft(found);
  }

  markDraftApproved(
    id: string,
    info: {
      officialDocumentNumber: string;
      reviewedByUserId: string;
      reviewedByName: string;
    }
  ): BotDraftRecord | null {
    const found = this.state.drafts.find((d) => d.id === id);
    if (!found || found.status !== 'draft') return null;
    const now = new Date().toISOString();
    found.status = 'approved';
    found.officialDocumentNumber = info.officialDocumentNumber;
    found.reviewedByUserId = info.reviewedByUserId;
    found.reviewedByName = info.reviewedByName;
    found.reviewedAt = now;
    found.updatedAt = now;
    this.saveState();
    return this.toPublicDraft(found);
  }

  markDraftRejected(
    id: string,
    info: {
      reason: string;
      reviewedByUserId: string;
      reviewedByName: string;
    }
  ): BotDraftRecord | null {
    const found = this.state.drafts.find((d) => d.id === id);
    if (!found || found.status !== 'draft') return null;
    const now = new Date().toISOString();
    found.status = 'rejected';
    found.rejectionReason = info.reason;
    found.reviewedByUserId = info.reviewedByUserId;
    found.reviewedByName = info.reviewedByName;
    found.reviewedAt = now;
    found.updatedAt = now;
    this.saveState();
    return this.toPublicDraft(found);
  }

  markDraftNotificationResult(id: string, ok: boolean, error?: string): void {
    const found = this.state.drafts.find((d) => d.id === id);
    if (!found) return;
    if (ok) {
      found.notificationSentAt = new Date().toISOString();
      found.notificationError = undefined;
    } else {
      found.notificationError = (error || 'ارسال پیام نتیجه ناموفق بود.').slice(0, 300);
    }
    this.saveState();
  }

  // ==================== Audit Logs ====================

  appendAuditLog(entry: Omit<BotAuditLogEntry, 'id' | 'createdAt'>): BotAuditLogEntry {
    const full: BotAuditLogEntry = {
      ...entry,
      id: `blog-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      text: entry.text.slice(0, 500),
      result: entry.result.slice(0, 500),
      createdAt: new Date().toISOString(),
    };
    this.state.auditLogs.unshift(full);
    if (this.state.auditLogs.length > MAX_AUDIT_LOGS) {
      this.state.auditLogs = this.state.auditLogs.slice(0, MAX_AUDIT_LOGS);
    }
    this.saveState();
    return full;
  }

  listAuditLogs(limit = 150, platform?: string): BotAuditLogEntry[] {
    return this.state.auditLogs
      .filter((l) => (!platform || platform === 'all' ? true : l.platform === platform))
      .slice(0, Math.max(1, Math.min(500, limit)));
  }

  // ==================== Catalog Snapshot ====================

  updateCatalogSnapshot(snapshot: BotCatalogSnapshot): void {
    this.state.catalog = {
      products: Array.isArray(snapshot.products) ? snapshot.products : [],
      contacts: Array.isArray(snapshot.contacts) ? snapshot.contacts : [],
      updatedAt: snapshot.updatedAt || new Date().toISOString(),
    };
    this.saveState();
  }

  getCatalogSnapshot(): BotCatalogSnapshot {
    return this.state.catalog;
  }

  getSummary(): {
    platforms: Record<BotPlatform, PublicBotPlatformConfig>;
    counts: {
      draftPending: number;
      draftApproved: number;
      draftRejected: number;
      linkedUsers: number;
      errors: number;
      auditLogs: number;
    };
  } {
    return {
      platforms: {
        bale: this.getPublicConfig('bale'),
        telegram: this.getPublicConfig('telegram'),
      },
      counts: {
        draftPending: this.state.drafts.filter((d) => d.status === 'draft').length,
        draftApproved: this.state.drafts.filter((d) => d.status === 'approved').length,
        draftRejected: this.state.drafts.filter((d) => d.status === 'rejected').length,
        linkedUsers: this.state.linkedUsers.filter((u) => u.active).length,
        errors: this.state.errors.length,
        auditLogs: this.state.auditLogs.length,
      },
    };
  }

  getAllPlatforms(): readonly BotPlatform[] {
    return BOT_PLATFORMS;
  }
}
