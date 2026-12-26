import crypto from 'node:crypto';
import type express from 'express';
import type sql from 'mssql';

export const AUTH_COOKIE_NAME = 'mizan_auth_sid';
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MS = 10 * 60 * 1000;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

export interface ScryptPasswordHash {
  hashHex: string;
  saltHex: string;
  algo: 'scrypt';
  params: string;
}

export interface ServerUserRecord {
  id: string;
  username: string;
  fullName: string;
  email?: string;
  phone?: string;
  groupId: string;
  groupName: string;
  defaultBranchId?: string;
  deviceMode: 'desktop' | 'mobile';
  permissionMode: 'group' | 'custom';
  passwordHash: string;
  passwordSalt: string;
  passwordAlgo: string;
  passwordParams: string;
  isAdmin: boolean;
  isActive: boolean;
  mustChangePassword: boolean;
  failedLoginCount: number;
  lockedUntil: Date | null;
  lastLoginAt: Date | null;
  rowVersionHex: string;
  permissions: Record<string, boolean>;
}

export interface PublicUserDto {
  id: string;
  username: string;
  fullName: string;
  email?: string;
  phone?: string;
  groupId: string;
  groupName: string;
  defaultBranchId?: string;
  deviceMode: 'desktop' | 'mobile';
  permissionMode: 'group' | 'custom';
  isAdmin: boolean;
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  rowVersionHex: string;
  permissions: Record<string, boolean>;
}

export interface ServerSessionRecord {
  tokenHash: string;
  userId: string;
  stationClientId?: string;
  ipAddress?: string;
  userAgent?: string;
  createdAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
}

export interface AuthRepository {
  countUsers(): Promise<number>;
  findUserByUsername(username: string): Promise<ServerUserRecord | null>;
  findUserById(userId: string): Promise<ServerUserRecord | null>;
  listUsers(): Promise<ServerUserRecord[]>;
  createUserAtomically(input: {
    id: string;
    username: string;
    fullName: string;
    email?: string;
    phone?: string;
    groupId: string;
    defaultBranchId?: string;
    deviceMode: 'desktop' | 'mobile';
    permissionMode: 'group' | 'custom';
    customPermissions?: Record<string, boolean>;
    passwordHash: ScryptPasswordHash;
    isAdmin: boolean;
    onlyIfEmpty?: boolean;
  }): Promise<{ ok: true; user: ServerUserRecord } | { ok: false; code: 'ALREADY_CLAIMED' | 'USERNAME_TAKEN' | 'GROUP_NOT_FOUND' }>;
  updateUserWithRowVersion(input: {
    id: string;
    expectedRowVersionHex: string;
    fullName?: string;
    email?: string;
    phone?: string;
    groupId?: string;
    deviceMode?: 'desktop' | 'mobile';
    isActive?: boolean;
    permissionMode?: 'group' | 'custom';
    customPermissions?: Record<string, boolean>;
  }): Promise<{ ok: true; user: ServerUserRecord } | { ok: false; code: 'NOT_FOUND' | 'CONFLICT' }>;
  recordFailedLogin(userId: string, failedCount: number, lockedUntil: Date | null): Promise<void>;
  recordSuccessfulLogin(userId: string): Promise<void>;
  updatePassword(userId: string, nextHash: ScryptPasswordHash): Promise<void>;
  createSession(session: Omit<ServerSessionRecord, 'createdAt' | 'revokedAt'>): Promise<void>;
  findActiveSession(tokenHash: string): Promise<ServerSessionRecord | null>;
  revokeSession(tokenHash: string): Promise<void>;
  writeAuditLog(entry: {
    actorUserId?: string;
    action: string;
    entityType: string;
    entityId?: string;
    summary: string;
    ipAddress?: string;
  }): Promise<void>;
}

export function hashPasswordScrypt(password: string): Promise<ScryptPasswordHash> {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16);
    crypto.scrypt(
      password,
      salt,
      SCRYPT_KEYLEN,
      { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P },
      (err, derivedKey) => {
        if (err) {
          reject(err);
          return;
        }
        resolve({
          hashHex: derivedKey.toString('hex'),
          saltHex: salt.toString('hex'),
          algo: 'scrypt',
          params: `N=${SCRYPT_N},r=${SCRYPT_R},p=${SCRYPT_P},k=${SCRYPT_KEYLEN}`,
        });
      }
    );
  });
}

export function verifyPasswordScrypt(
  password: string,
  saltHex: string,
  expectedHashHex: string
): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const salt = Buffer.from(saltHex, 'hex');
    const expected = Buffer.from(expectedHashHex, 'hex');
    if (salt.length === 0 || expected.length === 0) {
      resolve(false);
      return;
    }
    crypto.scrypt(
      password,
      salt,
      expected.length,
      { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P },
      (err, derivedKey) => {
        if (err) {
          reject(err);
          return;
        }
        if (derivedKey.length !== expected.length) {
          resolve(false);
          return;
        }
        resolve(crypto.timingSafeEqual(derivedKey, expected));
      }
    );
  });
}

export function generateSessionToken(): { rawToken: string; tokenHash: string } {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  return {
    rawToken,
    tokenHash: hashSessionToken(rawToken),
  };
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export function toPublicUserDto(user: ServerUserRecord): PublicUserDto {
  return {
    id: user.id,
    username: user.username,
    fullName: user.fullName,
    email: user.email,
    phone: user.phone,
    groupId: user.groupId,
    groupName: user.groupName,
    defaultBranchId: user.defaultBranchId,
    deviceMode: user.deviceMode,
    permissionMode: user.permissionMode,
    isAdmin: user.isAdmin,
    isActive: user.isActive,
    mustChangePassword: user.mustChangePassword,
    lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
    rowVersionHex: user.rowVersionHex,
    permissions: user.permissions,
  };
}

export function validatePasswordPolicy(password: string): string | null {
  if (typeof password !== 'string' || password.length < 8) {
    return 'رمز عبور باید حداقل ۸ کاراکتر باشد.';
  }
  if (password.length > 128) {
    return 'رمز عبور نباید بیش از ۱۲۸ کاراکتر باشد.';
  }
  return null;
}

export function validateUsernamePolicy(username: string): string | null {
  const clean = String(username || '').trim();
  if (!/^[A-Za-z0-9._-]{3,50}$/.test(clean)) {
    return 'نام کاربری باید بین ۳ تا ۵۰ کاراکتر انگلیسی، عدد، نقطه، خط تیره یا زیرخط باشد.';
  }
  return null;
}

function bufferToHex(val: unknown): string {
  if (Buffer.isBuffer(val)) return val.toString('hex');
  if (typeof val === 'string') return val.replace(/^0x/i, '');
  return '';
}

function hexToRowVersionBuffer(hex: string): Buffer | null {
  const clean = String(hex || '').replace(/^0x/i, '').trim();
  if (!/^[0-9a-fA-F]{16}$/.test(clean)) return null;
  return Buffer.from(clean, 'hex');
}

export class AuthService {
  private repo: AuthRepository;

  constructor(repo: AuthRepository) {
    this.repo = repo;
  }

  async hasAdminUser(): Promise<boolean> {
    const count = await this.repo.countUsers();
    return count > 0;
  }

  async bootstrapFirstAdmin(input: {
    username: string;
    fullName: string;
    password: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<
    | { ok: true; user: PublicUserDto; token: string; expiresAt: string }
    | { ok: false; status: number; error: string }
  > {
    const uErr = validateUsernamePolicy(input.username);
    if (uErr) return { ok: false, status: 400, error: uErr };
    const fullName = String(input.fullName || '').trim();
    if (fullName.length < 2) {
      return { ok: false, status: 400, error: 'نام و نام خانوادگی مدیر الزامی است.' };
    }
    const pErr = validatePasswordPolicy(input.password);
    if (pErr) return { ok: false, status: 400, error: pErr };

    const hash = await hashPasswordScrypt(input.password);
    const id = `usr-${crypto.randomUUID()}`;
    const created = await this.repo.createUserAtomically({
      id,
      username: input.username.trim().toLowerCase(),
      fullName,
      groupId: 'grp-admin',
      defaultBranchId: 'br-main',
      deviceMode: 'desktop',
      permissionMode: 'group',
      passwordHash: hash,
      isAdmin: true,
      onlyIfEmpty: true,
    });

    if (!created.ok) {
      return {
        ok: false,
        status: 409,
        error: 'حساب مدیر اصلی قبلاً تعریف شده است. لطفاً از صفحه ورود استفاده کنید.',
      };
    }

    const { rawToken, tokenHash } = generateSessionToken();
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    await this.repo.createSession({
      tokenHash,
      userId: created.user.id,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
      expiresAt,
    });
    await this.repo.writeAuditLog({
      actorUserId: created.user.id,
      action: 'admin_bootstrapped',
      entityType: 'users',
      entityId: created.user.id,
      summary: `تعریف اولیه حساب مدیر اصلی «${created.user.username}»`,
      ipAddress: input.ipAddress,
    });

    return {
      ok: true,
      user: toPublicUserDto(created.user),
      token: rawToken,
      expiresAt: expiresAt.toISOString(),
    };
  }

  async login(input: {
    username: string;
    password: string;
    stationClientId?: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<
    | { ok: true; user: PublicUserDto; token: string; expiresAt: string }
    | { ok: false; status: number; error: string }
  > {
    const cleanUser = String(input.username || '').trim().toLowerCase();
    const password = String(input.password || '');
    if (!cleanUser || !password) {
      return { ok: false, status: 400, error: 'نام کاربری و رمز عبور الزامی هستند.' };
    }

    const user = await this.repo.findUserByUsername(cleanUser);
    if (!user || !user.isActive) {
      return { ok: false, status: 401, error: 'نام کاربری یا رمز عبور اشتباه است.' };
    }

    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      return {
        ok: false,
        status: 423,
        error: 'حساب کاربری به‌علت تلاش‌های ناموفق متعدد موقتاً قفل شده است. کمی بعد دوباره تلاش کنید.',
      };
    }

    const valid = await verifyPasswordScrypt(password, user.passwordSalt, user.passwordHash);
    if (!valid) {
      const nextCount = user.failedLoginCount + 1;
      const lockedUntil =
        nextCount >= MAX_FAILED_ATTEMPTS ? new Date(Date.now() + LOCK_DURATION_MS) : null;
      await this.repo.recordFailedLogin(user.id, nextCount, lockedUntil);
      await this.repo.writeAuditLog({
        actorUserId: user.id,
        action: 'login_failed',
        entityType: 'users',
        entityId: user.id,
        summary: `تلاش ناموفق ورود برای «${user.username}» (${nextCount}/${MAX_FAILED_ATTEMPTS})`,
        ipAddress: input.ipAddress,
      });
      return {
        ok: false,
        status: lockedUntil ? 423 : 401,
        error: lockedUntil
          ? 'تعداد تلاش‌های ناموفق بیش از حد مجاز بود؛ حساب برای ۱۰ دقیقه قفل شد.'
          : 'نام کاربری یا رمز عبور اشتباه است.',
      };
    }

    await this.repo.recordSuccessfulLogin(user.id);
    const { rawToken, tokenHash } = generateSessionToken();
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    await this.repo.createSession({
      tokenHash,
      userId: user.id,
      stationClientId: input.stationClientId?.slice(0, 100),
      ipAddress: input.ipAddress,
      userAgent: input.userAgent?.slice(0, 250),
      expiresAt,
    });
    await this.repo.writeAuditLog({
      actorUserId: user.id,
      action: 'login_success',
      entityType: 'users',
      entityId: user.id,
      summary: `ورود موفق کاربر «${user.username}»`,
      ipAddress: input.ipAddress,
    });

    return {
      ok: true,
      user: toPublicUserDto(user),
      token: rawToken,
      expiresAt: expiresAt.toISOString(),
    };
  }

  async verifyToken(rawToken: string | undefined): Promise<{
    session: ServerSessionRecord;
    user: PublicUserDto;
  } | null> {
    if (!rawToken || rawToken.length < 20) return null;
    const tokenHash = hashSessionToken(rawToken);
    const session = await this.repo.findActiveSession(tokenHash);
    if (!session) return null;
    if (session.revokedAt || session.expiresAt.getTime() <= Date.now()) {
      return null;
    }
    const user = await this.repo.findUserById(session.userId);
    if (!user || !user.isActive) return null;
    return { session, user: toPublicUserDto(user) };
  }

  async logout(rawToken: string | undefined): Promise<void> {
    if (!rawToken) return;
    await this.repo.revokeSession(hashSessionToken(rawToken));
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    ipAddress?: string
  ): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
    const pErr = validatePasswordPolicy(newPassword);
    if (pErr) return { ok: false, status: 400, error: pErr };
    const user = await this.repo.findUserById(userId);
    if (!user || !user.isActive) {
      return { ok: false, status: 404, error: 'کاربر یافت نشد.' };
    }
    const matches = await verifyPasswordScrypt(currentPassword, user.passwordSalt, user.passwordHash);
    if (!matches) {
      return { ok: false, status: 401, error: 'رمز عبور فعلی اشتباه است.' };
    }
    const nextHash = await hashPasswordScrypt(newPassword);
    await this.repo.updatePassword(user.id, nextHash);
    await this.repo.writeAuditLog({
      actorUserId: user.id,
      action: 'password_changed',
      entityType: 'users',
      entityId: user.id,
      summary: `تغییر رمز عبور کاربر «${user.username}»`,
      ipAddress,
    });
    return { ok: true };
  }

  async listUsers(): Promise<PublicUserDto[]> {
    const all = await this.repo.listUsers();
    return all.map(toPublicUserDto);
  }

  async createUser(
    actor: PublicUserDto,
    input: {
      username: string;
      fullName: string;
      password: string;
      email?: string;
      phone?: string;
      groupId?: string;
      defaultBranchId?: string;
      deviceMode?: 'desktop' | 'mobile';
      permissionMode?: 'group' | 'custom';
      customPermissions?: Record<string, boolean>;
      isAdmin?: boolean;
    },
    ipAddress?: string
  ): Promise<{ ok: true; user: PublicUserDto } | { ok: false; status: number; error: string }> {
    const uErr = validateUsernamePolicy(input.username);
    if (uErr) return { ok: false, status: 400, error: uErr };
    const pErr = validatePasswordPolicy(input.password);
    if (pErr) return { ok: false, status: 400, error: pErr };
    const fullName = String(input.fullName || '').trim();
    if (fullName.length < 2) {
      return { ok: false, status: 400, error: 'نام و نام خانوادگی کاربر الزامی است.' };
    }
    if (input.isAdmin && !actor.isAdmin) {
      return { ok: false, status: 403, error: 'فقط مدیر اصلی مجاز به ایجاد کاربر مدیر است.' };
    }

    const hash = await hashPasswordScrypt(input.password);
    const created = await this.repo.createUserAtomically({
      id: `usr-${crypto.randomUUID()}`,
      username: input.username.trim().toLowerCase(),
      fullName,
      email: input.email?.trim() || undefined,
      phone: input.phone?.trim() || undefined,
      groupId: input.groupId || 'grp-cashier',
      defaultBranchId: input.defaultBranchId || 'br-main',
      deviceMode: input.deviceMode === 'mobile' ? 'mobile' : 'desktop',
      permissionMode: input.permissionMode === 'custom' ? 'custom' : 'group',
      customPermissions: input.customPermissions,
      passwordHash: hash,
      isAdmin: Boolean(input.isAdmin),
      onlyIfEmpty: false,
    });

    if (!created.ok) {
      if (created.code === 'USERNAME_TAKEN') {
        return { ok: false, status: 409, error: 'این نام کاربری قبلاً ثبت شده است.' };
      }
      return { ok: false, status: 400, error: 'گروه کاربری انتخاب‌شده یافت نشد.' };
    }

    await this.repo.writeAuditLog({
      actorUserId: actor.id,
      action: 'user_created',
      entityType: 'users',
      entityId: created.user.id,
      summary: `ایجاد کاربر جدید «${created.user.username}»`,
      ipAddress,
    });

    return { ok: true, user: toPublicUserDto(created.user) };
  }

  async updateUser(
    actor: PublicUserDto,
    targetUserId: string,
    input: {
      rowVersionHex: string;
      fullName?: string;
      email?: string;
      phone?: string;
      groupId?: string;
      deviceMode?: 'desktop' | 'mobile';
      isActive?: boolean;
      permissionMode?: 'group' | 'custom';
      customPermissions?: Record<string, boolean>;
    },
    ipAddress?: string
  ): Promise<{ ok: true; user: PublicUserDto } | { ok: false; status: number; error: string }> {
    if (!input.rowVersionHex) {
      return {
        ok: false,
        status: 400,
        error: 'نسخه رکورد (rowversion) برای کنترل ویرایش هم‌زمان ارسال نشده است.',
      };
    }

    const updated = await this.repo.updateUserWithRowVersion({
      id: targetUserId,
      expectedRowVersionHex: input.rowVersionHex,
      fullName: input.fullName,
      email: input.email,
      phone: input.phone,
      groupId: input.groupId,
      deviceMode: input.deviceMode,
      isActive: input.isActive,
      permissionMode: input.permissionMode,
      customPermissions: input.customPermissions,
    });

    if (!updated.ok) {
      if (updated.code === 'NOT_FOUND') {
        return { ok: false, status: 404, error: 'کاربر مورد نظر یافت نشد.' };
      }
      return {
        ok: false,
        status: 409,
        error: 'این کاربر توسط نشست دیگری تغییر کرده است. لطفاً لیست را بازآوری و دوباره تلاش کنید.',
      };
    }

    await this.repo.writeAuditLog({
      actorUserId: actor.id,
      action: 'user_updated',
      entityType: 'users',
      entityId: updated.user.id,
      summary: `ویرایش اطلاعات کاربر «${updated.user.username}»`,
      ipAddress,
    });

    return { ok: true, user: toPublicUserDto(updated.user) };
  }
}

export function extractAuthTokenFromRequest(req: express.Request): string | undefined {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  const cookieToken = req.cookies?.[AUTH_COOKIE_NAME];
  if (typeof cookieToken === 'string' && cookieToken.trim()) {
    return cookieToken.trim();
  }
  return undefined;
}

export function hasPermission(user: PublicUserDto, permissionKey: string): boolean {
  if (user.isAdmin) return true;
  return Boolean(user.permissions[permissionKey]);
}

// ==================== MSSQL Repository Implementation ====================

interface RawUserRow {
  id: string;
  username: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  group_id: string;
  group_name: string;
  default_branch_id: string | null;
  device_mode: 'desktop' | 'mobile';
  permission_mode: 'group' | 'custom';
  password_hash: string;
  password_salt: string;
  password_algo: string;
  password_params: string;
  is_admin: boolean;
  is_active: boolean;
  must_change_password: boolean;
  failed_login_count: number;
  locked_until: Date | null;
  last_login_at: Date | null;
  rv: Buffer;
}

export class MssqlAuthRepository implements AuthRepository {
  private pool: sql.ConnectionPool;
  private sqlLib: typeof sql;

  constructor(pool: sql.ConnectionPool, sqlLib: typeof sql) {
    this.pool = pool;
    this.sqlLib = sqlLib;
  }

  private async loadPermissions(
    userId: string,
    groupId: string,
    permissionMode: 'group' | 'custom',
    isAdmin: boolean
  ): Promise<Record<string, boolean>> {
    if (isAdmin) return {};
    const req = this.pool.request();
    if (permissionMode === 'custom') {
      req.input('userId', this.sqlLib.NVarChar(64), userId);
      const res = await req.query(
        'SELECT permission_key, is_allowed FROM dbo.user_custom_permissions WHERE user_id = @userId'
      );
      const map: Record<string, boolean> = {};
      for (const row of res.recordset as Array<{ permission_key: string; is_allowed: boolean }>) {
        map[row.permission_key] = Boolean(row.is_allowed);
      }
      return map;
    }
    req.input('groupId', this.sqlLib.NVarChar(64), groupId);
    const res = await req.query(
      'SELECT permission_key, is_allowed FROM dbo.user_group_permissions WHERE group_id = @groupId'
    );
    const map: Record<string, boolean> = {};
    for (const row of res.recordset as Array<{ permission_key: string; is_allowed: boolean }>) {
      map[row.permission_key] = Boolean(row.is_allowed);
    }
    return map;
  }

  private async mapUserRow(row: RawUserRow): Promise<ServerUserRecord> {
    const permissions = await this.loadPermissions(
      row.id,
      row.group_id,
      row.permission_mode,
      Boolean(row.is_admin)
    );
    return {
      id: row.id,
      username: row.username,
      fullName: row.full_name,
      email: row.email ?? undefined,
      phone: row.phone ?? undefined,
      groupId: row.group_id,
      groupName: row.group_name,
      defaultBranchId: row.default_branch_id ?? undefined,
      deviceMode: row.device_mode,
      permissionMode: row.permission_mode,
      passwordHash: row.password_hash,
      passwordSalt: row.password_salt,
      passwordAlgo: row.password_algo,
      passwordParams: row.password_params,
      isAdmin: Boolean(row.is_admin),
      isActive: Boolean(row.is_active),
      mustChangePassword: Boolean(row.must_change_password),
      failedLoginCount: Number(row.failed_login_count) || 0,
      lockedUntil: row.locked_until ? new Date(row.locked_until) : null,
      lastLoginAt: row.last_login_at ? new Date(row.last_login_at) : null,
      rowVersionHex: bufferToHex(row.rv),
      permissions,
    };
  }

  async countUsers(): Promise<number> {
    const res = await this.pool.request().query('SELECT COUNT(*) AS cnt FROM dbo.users');
    return Number(res.recordset[0]?.cnt ?? 0);
  }

  async findUserByUsername(username: string): Promise<ServerUserRecord | null> {
    const req = this.pool.request();
    req.input('username', this.sqlLib.NVarChar(80), username);
    const res = await req.query(`
      SELECT u.*, g.name AS group_name
      FROM dbo.users u
      INNER JOIN dbo.user_groups g ON g.id = u.group_id
      WHERE u.username = @username;
    `);
    if (res.recordset.length === 0) return null;
    return this.mapUserRow(res.recordset[0] as RawUserRow);
  }

  async findUserById(userId: string): Promise<ServerUserRecord | null> {
    const req = this.pool.request();
    req.input('id', this.sqlLib.NVarChar(64), userId);
    const res = await req.query(`
      SELECT u.*, g.name AS group_name
      FROM dbo.users u
      INNER JOIN dbo.user_groups g ON g.id = u.group_id
      WHERE u.id = @id;
    `);
    if (res.recordset.length === 0) return null;
    return this.mapUserRow(res.recordset[0] as RawUserRow);
  }

  async listUsers(): Promise<ServerUserRecord[]> {
    const res = await this.pool.request().query(`
      SELECT u.*, g.name AS group_name
      FROM dbo.users u
      INNER JOIN dbo.user_groups g ON g.id = u.group_id
      ORDER BY u.created_at ASC;
    `);
    const result: ServerUserRecord[] = [];
    for (const row of res.recordset as RawUserRow[]) {
      result.push(await this.mapUserRow(row));
    }
    return result;
  }

  async createUserAtomically(input: {
    id: string;
    username: string;
    fullName: string;
    email?: string;
    phone?: string;
    groupId: string;
    defaultBranchId?: string;
    deviceMode: 'desktop' | 'mobile';
    permissionMode: 'group' | 'custom';
    customPermissions?: Record<string, boolean>;
    passwordHash: ScryptPasswordHash;
    isAdmin: boolean;
    onlyIfEmpty?: boolean;
  }): Promise<
    | { ok: true; user: ServerUserRecord }
    | { ok: false; code: 'ALREADY_CLAIMED' | 'USERNAME_TAKEN' | 'GROUP_NOT_FOUND' }
  > {
    const tx = new this.sqlLib.Transaction(this.pool);
    await tx.begin(this.sqlLib.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      if (input.onlyIfEmpty) {
        const cntRes = await new this.sqlLib.Request(tx).query(
          'SELECT COUNT(*) AS cnt FROM dbo.users WITH (UPDLOCK, HOLDLOCK)'
        );
        if (Number(cntRes.recordset[0]?.cnt ?? 0) > 0) {
          await tx.rollback();
          return { ok: false, code: 'ALREADY_CLAIMED' };
        }
      }

      const grpReq = new this.sqlLib.Request(tx);
      grpReq.input('gid', this.sqlLib.NVarChar(64), input.groupId);
      const grpRes = await grpReq.query('SELECT id FROM dbo.user_groups WHERE id = @gid');
      if (grpRes.recordset.length === 0) {
        await tx.rollback();
        return { ok: false, code: 'GROUP_NOT_FOUND' };
      }

      const dupReq = new this.sqlLib.Request(tx);
      dupReq.input('u', this.sqlLib.NVarChar(80), input.username);
      const dupRes = await dupReq.query('SELECT id FROM dbo.users WHERE username = @u');
      if (dupRes.recordset.length > 0) {
        await tx.rollback();
        return { ok: false, code: 'USERNAME_TAKEN' };
      }

      const ins = new this.sqlLib.Request(tx);
      ins.input('id', this.sqlLib.NVarChar(64), input.id);
      ins.input('username', this.sqlLib.NVarChar(80), input.username);
      ins.input('full_name', this.sqlLib.NVarChar(160), input.fullName);
      ins.input('email', this.sqlLib.NVarChar(160), input.email ?? null);
      ins.input('phone', this.sqlLib.NVarChar(64), input.phone ?? null);
      ins.input('group_id', this.sqlLib.NVarChar(64), input.groupId);
      ins.input('default_branch_id', this.sqlLib.NVarChar(64), input.defaultBranchId ?? null);
      ins.input('device_mode', this.sqlLib.NVarChar(16), input.deviceMode);
      ins.input('permission_mode', this.sqlLib.NVarChar(16), input.permissionMode);
      ins.input('password_hash', this.sqlLib.NVarChar(256), input.passwordHash.hashHex);
      ins.input('password_salt', this.sqlLib.NVarChar(128), input.passwordHash.saltHex);
      ins.input('password_algo', this.sqlLib.NVarChar(32), input.passwordHash.algo);
      ins.input('password_params', this.sqlLib.NVarChar(80), input.passwordHash.params);
      ins.input('is_admin', this.sqlLib.Bit, input.isAdmin ? 1 : 0);
      await ins.query(`
        INSERT INTO dbo.users (
          id, username, full_name, email, phone, group_id, default_branch_id,
          device_mode, permission_mode, password_hash, password_salt,
          password_algo, password_params, is_admin, is_active
        )
        VALUES (
          @id, @username, @full_name, @email, @phone, @group_id, @default_branch_id,
          @device_mode, @permission_mode, @password_hash, @password_salt,
          @password_algo, @password_params, @is_admin, 1
        );
      `);

      if (input.permissionMode === 'custom' && input.customPermissions) {
        for (const [key, allowed] of Object.entries(input.customPermissions)) {
          const pReq = new this.sqlLib.Request(tx);
          pReq.input('uid', this.sqlLib.NVarChar(64), input.id);
          pReq.input('pkey', this.sqlLib.NVarChar(80), key);
          pReq.input('allowed', this.sqlLib.Bit, allowed ? 1 : 0);
          await pReq.query(`
            INSERT INTO dbo.user_custom_permissions (user_id, permission_key, is_allowed)
            VALUES (@uid, @pkey, @allowed);
          `);
        }
      }

      await tx.commit();
      const created = await this.findUserById(input.id);
      if (!created) throw new Error('Failed to load newly created user.');
      return { ok: true, user: created };
    } catch (err) {
      await tx.rollback().catch(() => {});
      throw err;
    }
  }

  async updateUserWithRowVersion(input: {
    id: string;
    expectedRowVersionHex: string;
    fullName?: string;
    email?: string;
    phone?: string;
    groupId?: string;
    deviceMode?: 'desktop' | 'mobile';
    isActive?: boolean;
    permissionMode?: 'group' | 'custom';
    customPermissions?: Record<string, boolean>;
  }): Promise<{ ok: true; user: ServerUserRecord } | { ok: false; code: 'NOT_FOUND' | 'CONFLICT' }> {
    const rvBuf = hexToRowVersionBuffer(input.expectedRowVersionHex);
    if (!rvBuf) return { ok: false, code: 'CONFLICT' };

    const tx = new this.sqlLib.Transaction(this.pool);
    await tx.begin();
    try {
      const checkReq = new this.sqlLib.Request(tx);
      checkReq.input('id', this.sqlLib.NVarChar(64), input.id);
      const existsRes = await checkReq.query('SELECT id FROM dbo.users WHERE id = @id');
      if (existsRes.recordset.length === 0) {
        await tx.rollback();
        return { ok: false, code: 'NOT_FOUND' };
      }

      const updReq = new this.sqlLib.Request(tx);
      updReq.input('id', this.sqlLib.NVarChar(64), input.id);
      updReq.input('rv', this.sqlLib.VarBinary(8), rvBuf);
      updReq.input('full_name', this.sqlLib.NVarChar(160), input.fullName ?? null);
      updReq.input('email', this.sqlLib.NVarChar(160), input.email ?? null);
      updReq.input('phone', this.sqlLib.NVarChar(64), input.phone ?? null);
      updReq.input('group_id', this.sqlLib.NVarChar(64), input.groupId ?? null);
      updReq.input('device_mode', this.sqlLib.NVarChar(16), input.deviceMode ?? null);
      updReq.input(
        'is_active',
        this.sqlLib.Bit,
        input.isActive === undefined ? null : input.isActive ? 1 : 0
      );
      updReq.input('permission_mode', this.sqlLib.NVarChar(16), input.permissionMode ?? null);

      const updRes = await updReq.query(`
        UPDATE dbo.users
        SET
          full_name = COALESCE(@full_name, full_name),
          email = COALESCE(@email, email),
          phone = COALESCE(@phone, phone),
          group_id = COALESCE(@group_id, group_id),
          device_mode = COALESCE(@device_mode, device_mode),
          is_active = COALESCE(@is_active, is_active),
          permission_mode = COALESCE(@permission_mode, permission_mode),
          updated_at = SYSUTCDATETIME()
        WHERE id = @id AND rv = @rv;
      `);

      if ((updRes.rowsAffected?.[0] ?? 0) === 0) {
        await tx.rollback();
        return { ok: false, code: 'CONFLICT' };
      }

      if (input.permissionMode === 'custom' && input.customPermissions) {
        const delReq = new this.sqlLib.Request(tx);
        delReq.input('uid', this.sqlLib.NVarChar(64), input.id);
        await delReq.query('DELETE FROM dbo.user_custom_permissions WHERE user_id = @uid');
        for (const [key, allowed] of Object.entries(input.customPermissions)) {
          const pReq = new this.sqlLib.Request(tx);
          pReq.input('uid', this.sqlLib.NVarChar(64), input.id);
          pReq.input('pkey', this.sqlLib.NVarChar(80), key);
          pReq.input('allowed', this.sqlLib.Bit, allowed ? 1 : 0);
          await pReq.query(`
            INSERT INTO dbo.user_custom_permissions (user_id, permission_key, is_allowed)
            VALUES (@uid, @pkey, @allowed);
          `);
        }
      }

      await tx.commit();
      const updated = await this.findUserById(input.id);
      if (!updated) return { ok: false, code: 'NOT_FOUND' };
      return { ok: true, user: updated };
    } catch (err) {
      await tx.rollback().catch(() => {});
      throw err;
    }
  }

  async recordFailedLogin(
    userId: string,
    failedCount: number,
    lockedUntil: Date | null
  ): Promise<void> {
    const req = this.pool.request();
    req.input('id', this.sqlLib.NVarChar(64), userId);
    req.input('cnt', this.sqlLib.Int, failedCount);
    req.input('locked', this.sqlLib.DateTime2, lockedUntil);
    await req.query(`
      UPDATE dbo.users
      SET failed_login_count = @cnt, locked_until = @locked, updated_at = SYSUTCDATETIME()
      WHERE id = @id;
    `);
  }

  async recordSuccessfulLogin(userId: string): Promise<void> {
    const req = this.pool.request();
    req.input('id', this.sqlLib.NVarChar(64), userId);
    await req.query(`
      UPDATE dbo.users
      SET failed_login_count = 0, locked_until = NULL, last_login_at = SYSUTCDATETIME(), updated_at = SYSUTCDATETIME()
      WHERE id = @id;
    `);
  }

  async updatePassword(userId: string, nextHash: ScryptPasswordHash): Promise<void> {
    const req = this.pool.request();
    req.input('id', this.sqlLib.NVarChar(64), userId);
    req.input('hash', this.sqlLib.NVarChar(256), nextHash.hashHex);
    req.input('salt', this.sqlLib.NVarChar(128), nextHash.saltHex);
    req.input('algo', this.sqlLib.NVarChar(32), nextHash.algo);
    req.input('params', this.sqlLib.NVarChar(80), nextHash.params);
    await req.query(`
      UPDATE dbo.users
      SET password_hash = @hash, password_salt = @salt, password_algo = @algo,
          password_params = @params, must_change_password = 0, updated_at = SYSUTCDATETIME()
      WHERE id = @id;
    `);
  }

  async createSession(session: Omit<ServerSessionRecord, 'createdAt' | 'revokedAt'>): Promise<void> {
    const req = this.pool.request();
    req.input('token_hash', this.sqlLib.Char(64), session.tokenHash);
    req.input('user_id', this.sqlLib.NVarChar(64), session.userId);
    req.input('station_client_id', this.sqlLib.NVarChar(100), session.stationClientId ?? null);
    req.input('ip_address', this.sqlLib.NVarChar(64), session.ipAddress ?? null);
    req.input('user_agent', this.sqlLib.NVarChar(256), session.userAgent ?? null);
    req.input('expires_at', this.sqlLib.DateTime2, session.expiresAt);
    await req.query(`
      INSERT INTO dbo.user_sessions (token_hash, user_id, station_client_id, ip_address, user_agent, expires_at)
      VALUES (@token_hash, @user_id, @station_client_id, @ip_address, @user_agent, @expires_at);
    `);
  }

  async findActiveSession(tokenHash: string): Promise<ServerSessionRecord | null> {
    const req = this.pool.request();
    req.input('token_hash', this.sqlLib.Char(64), tokenHash);
    const res = await req.query(`
      SELECT token_hash, user_id, station_client_id, ip_address, user_agent, created_at, expires_at, revoked_at
      FROM dbo.user_sessions
      WHERE token_hash = @token_hash;
    `);
    if (res.recordset.length === 0) return null;
    const row = res.recordset[0] as {
      token_hash: string;
      user_id: string;
      station_client_id: string | null;
      ip_address: string | null;
      user_agent: string | null;
      created_at: Date;
      expires_at: Date;
      revoked_at: Date | null;
    };
    return {
      tokenHash: String(row.token_hash).trim(),
      userId: row.user_id,
      stationClientId: row.station_client_id ?? undefined,
      ipAddress: row.ip_address ?? undefined,
      userAgent: row.user_agent ?? undefined,
      createdAt: new Date(row.created_at),
      expiresAt: new Date(row.expires_at),
      revokedAt: row.revoked_at ? new Date(row.revoked_at) : null,
    };
  }

  async revokeSession(tokenHash: string): Promise<void> {
    const req = this.pool.request();
    req.input('token_hash', this.sqlLib.Char(64), tokenHash);
    await req.query(
      'UPDATE dbo.user_sessions SET revoked_at = SYSUTCDATETIME() WHERE token_hash = @token_hash'
    );
  }

  async writeAuditLog(entry: {
    actorUserId?: string;
    action: string;
    entityType: string;
    entityId?: string;
    summary: string;
    ipAddress?: string;
  }): Promise<void> {
    const req = this.pool.request();
    req.input('actor_user_id', this.sqlLib.NVarChar(64), entry.actorUserId ?? null);
    req.input('action', this.sqlLib.NVarChar(80), entry.action);
    req.input('entity_type', this.sqlLib.NVarChar(64), entry.entityType);
    req.input('entity_id', this.sqlLib.NVarChar(128), entry.entityId ?? null);
    req.input('summary', this.sqlLib.NVarChar(500), entry.summary.slice(0, 500));
    req.input('ip_address', this.sqlLib.NVarChar(64), entry.ipAddress ?? null);
    await req.query(`
      INSERT INTO dbo.audit_logs (actor_user_id, action, entity_type, entity_id, summary, ip_address)
      VALUES (@actor_user_id, @action, @entity_type, @entity_id, @summary, @ip_address);
    `);
  }
}
