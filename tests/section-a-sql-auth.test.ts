import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  getSqlConfigFilePath,
  loadDecryptedSqlServerConfig,
  loadPublicSqlServerConfig,
  saveSqlServerConfig,
  validateSqlServerConfigInput,
} from '../server/sqlConfigStore.ts';
import {
  SQL_MIGRATIONS,
  computeMigrationChecksum,
  getLatestSchemaVersion,
} from '../server/sqlMigrations.ts';
import {
  type AuthRepository,
  AuthService,
  type ScryptPasswordHash,
  type ServerSessionRecord,
  type ServerUserRecord,
  hasPermission,
  hashPasswordScrypt,
  hashSessionToken,
  verifyPasswordScrypt,
} from '../server/authService.ts';

class InMemoryAuthRepository implements AuthRepository {
  users = new Map<string, ServerUserRecord>();
  sessions = new Map<string, ServerSessionRecord>();
  audits: Array<{ action: string; entityId?: string }> = [];
  private rvSeq = 1;

  private nextRvHex(): string {
    const hex = (this.rvSeq++).toString(16).padStart(16, '0');
    return hex;
  }

  async countUsers(): Promise<number> {
    return this.users.size;
  }

  async findUserByUsername(username: string): Promise<ServerUserRecord | null> {
    for (const u of this.users.values()) {
      if (u.username === username) return { ...u };
    }
    return null;
  }

  async findUserById(userId: string): Promise<ServerUserRecord | null> {
    const u = this.users.get(userId);
    return u ? { ...u } : null;
  }

  async listUsers(): Promise<ServerUserRecord[]> {
    return Array.from(this.users.values()).map((u) => ({ ...u }));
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
    if (input.onlyIfEmpty && this.users.size > 0) {
      return { ok: false, code: 'ALREADY_CLAIMED' };
    }
    for (const existing of this.users.values()) {
      if (existing.username === input.username) {
        return { ok: false, code: 'USERNAME_TAKEN' };
      }
    }
    const record: ServerUserRecord = {
      id: input.id,
      username: input.username,
      fullName: input.fullName,
      email: input.email,
      phone: input.phone,
      groupId: input.groupId,
      groupName: input.groupId === 'grp-admin' ? 'مدیر سیستم' : 'صندوق‌دار',
      defaultBranchId: input.defaultBranchId,
      deviceMode: input.deviceMode,
      permissionMode: input.permissionMode,
      passwordHash: input.passwordHash.hashHex,
      passwordSalt: input.passwordHash.saltHex,
      passwordAlgo: input.passwordHash.algo,
      passwordParams: input.passwordHash.params,
      isAdmin: input.isAdmin,
      isActive: true,
      mustChangePassword: false,
      failedLoginCount: 0,
      lockedUntil: null,
      lastLoginAt: null,
      rowVersionHex: this.nextRvHex(),
      permissions: input.customPermissions ?? (input.isAdmin ? {} : { sales_view: true }),
    };
    this.users.set(record.id, record);
    return { ok: true, user: { ...record } };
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
    const existing = this.users.get(input.id);
    if (!existing) return { ok: false, code: 'NOT_FOUND' };
    if (existing.rowVersionHex !== input.expectedRowVersionHex) {
      return { ok: false, code: 'CONFLICT' };
    }
    const updated: ServerUserRecord = {
      ...existing,
      fullName: input.fullName ?? existing.fullName,
      email: input.email ?? existing.email,
      phone: input.phone ?? existing.phone,
      groupId: input.groupId ?? existing.groupId,
      deviceMode: input.deviceMode ?? existing.deviceMode,
      isActive: input.isActive ?? existing.isActive,
      permissionMode: input.permissionMode ?? existing.permissionMode,
      permissions: input.customPermissions ?? existing.permissions,
      rowVersionHex: this.nextRvHex(),
    };
    this.users.set(updated.id, updated);
    return { ok: true, user: { ...updated } };
  }

  async recordFailedLogin(
    userId: string,
    failedCount: number,
    lockedUntil: Date | null
  ): Promise<void> {
    const u = this.users.get(userId);
    if (!u) return;
    u.failedLoginCount = failedCount;
    u.lockedUntil = lockedUntil;
  }

  async recordSuccessfulLogin(userId: string): Promise<void> {
    const u = this.users.get(userId);
    if (!u) return;
    u.failedLoginCount = 0;
    u.lockedUntil = null;
    u.lastLoginAt = new Date();
  }

  async updatePassword(userId: string, nextHash: ScryptPasswordHash): Promise<void> {
    const u = this.users.get(userId);
    if (!u) return;
    u.passwordHash = nextHash.hashHex;
    u.passwordSalt = nextHash.saltHex;
    u.passwordAlgo = nextHash.algo;
    u.passwordParams = nextHash.params;
  }

  async createSession(session: Omit<ServerSessionRecord, 'createdAt' | 'revokedAt'>): Promise<void> {
    this.sessions.set(session.tokenHash, {
      ...session,
      createdAt: new Date(),
      revokedAt: null,
    });
  }

  async findActiveSession(tokenHash: string): Promise<ServerSessionRecord | null> {
    return this.sessions.get(tokenHash) ?? null;
  }

  async revokeSession(tokenHash: string): Promise<void> {
    const s = this.sessions.get(tokenHash);
    if (s) s.revokedAt = new Date();
  }

  async writeAuditLog(entry: { action: string; entityId?: string }): Promise<void> {
    this.audits.push({ action: entry.action, entityId: entry.entityId });
  }
}

const tempDirs: string[] = [];
after(() => {
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('الف-۱. اعتبارسنجی و ذخیره امن تنظیمات SQL Server / Express', () => {
  it('کاربر sa را در هر حالت حروف بزرگ و کوچک رد می‌کند', () => {
    for (const badUser of ['sa', 'SA', 'Sa', '  sA  ']) {
      const res = validateSqlServerConfigInput({
        server: '.\\SQLEXPRESS',
        database: 'MizanDB',
        username: badUser,
        password: 'StrongPassword123!',
      });
      assert.equal(res.ok, false);
      if (!res.ok) assert.equal(res.code, 'FORBIDDEN_SA_USER');
    }
  });

  it('Instanceهای SQL Server Express و آدرس IP:port را می‌پذیرد و نام دیتابیس نامعتبر را رد می‌کند', () => {
    const okExpress = validateSqlServerConfigInput({
      server: '.\\SQLEXPRESS',
      database: 'Mizan_Store_01',
      username: 'mizan_app',
      password: 'AppSecret#2026',
    });
    assert.equal(okExpress.ok, true);
    if (okExpress.ok) {
      assert.equal(okExpress.config.instanceName, 'SQLEXPRESS');
      assert.equal(okExpress.config.database, 'Mizan_Store_01');
    }

    const okIp = validateSqlServerConfigInput({
      server: '192.168.1.50,1433',
      database: 'MizanDB',
      username: 'mizan_app',
      password: 'AppSecret#2026',
    });
    assert.equal(okIp.ok, true);

    const badDb = validateSqlServerConfigInput({
      server: '.\\SQLEXPRESS',
      database: 'MizanDB; DROP TABLE users;--',
      username: 'mizan_app',
      password: 'AppSecret#2026',
    });
    assert.equal(badDb.ok, false);
    if (!badDb.ok) assert.equal(badDb.code, 'INVALID_DATABASE');

    const badMeta = validateSqlServerConfigInput({
      server: '169.254.169.254',
      database: 'MizanDB',
      username: 'mizan_app',
      password: 'AppSecret#2026',
    });
    assert.equal(badMeta.ok, false);
    if (!badMeta.ok) assert.equal(badMeta.code, 'BLOCKED_HOST');
  });

  it('رمز عبور را هرگز به‌صورت ساده روی دیسک ذخیره یا در وضعیت عمومی برنمی‌گرداند', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mizan-sqlcfg-'));
    tempDirs.push(tmpDir);

    const secretPassword = 'UltraSecret!Sql#Pass2026';
    const validated = validateSqlServerConfigInput({
      server: '192.168.1.10\\SQLEXPRESS',
      database: 'MizanDB',
      username: 'mizan_app',
      password: secretPassword,
    });
    assert.equal(validated.ok, true);
    if (!validated.ok) return;

    const pub = await saveSqlServerConfig(validated.config, { configDir: tmpDir });
    const rawFile = fs.readFileSync(getSqlConfigFilePath(tmpDir), 'utf8');

    assert.equal(rawFile.includes(secretPassword), false, 'plaintext password must never appear on disk');
    assert.equal('password' in pub, false, 'public config must never expose password');
    assert.equal('encryptedPassword' in pub, false, 'public config must never expose encrypted blob');

    const reloadedPublic = loadPublicSqlServerConfig({ configDir: tmpDir });
    assert.ok(reloadedPublic);
    assert.equal(reloadedPublic.database, 'MizanDB');

    const decrypted = await loadDecryptedSqlServerConfig({ configDir: tmpDir });
    assert.ok(decrypted);
    assert.equal(decrypted.password, secretPassword);
  });
});

describe('الف-۲. ساختار رابطه‌ای و Migration نسخه‌بندی‌شده', () => {
  it('تمام جداول رابطه‌ای واقعی هستند، JSON payload ندارند و مبالغ DECIMAL(19,0) و کنترل هم‌زمانی ROWVERSION دارند', () => {
    assert.ok(SQL_MIGRATIONS.length >= 6);
    assert.equal(getLatestSchemaVersion(), 6);

    const allSql = SQL_MIGRATIONS.flatMap((m) => m.statements).join('\n');
    // هیچ ستون JSON payload نباید در جداول رابطه‌ای باشد
    assert.equal(/\[payload\]|payload\s+NVARCHAR/i.test(allSql), false);

    // مبالغ مالی با DECIMAL(19,0)
    assert.match(allSql, /total_amount\s+DECIMAL\(19,0\)/i);
    assert.match(allSql, /purchase_price\s+DECIMAL\(19,0\)/i);
    assert.match(allSql, /amount\s+DECIMAL\(19,0\)/i);

    // کنترل ویرایش هم‌زمان با ROWVERSION
    assert.match(allSql, /rv\s+ROWVERSION\s+NOT\s+NULL/i);

    // قید یکتای شماره اسناد و کلیدهای خارجی
    assert.match(allSql, /CONSTRAINT\s+UQ_invoices_number\s+UNIQUE\s*\(invoice_number\)/i);
    assert.match(allSql, /CONSTRAINT\s+UQ_inventory_vouchers_number\s+UNIQUE\s*\(voucher_number\)/i);
    assert.match(allSql, /CONSTRAINT\s+UQ_warehouse_transfers_number\s+UNIQUE\s*\(transfer_number\)/i);
    assert.match(allSql, /FOREIGN\s+KEY\s*\(invoice_id\)\s*REFERENCES\s+dbo\.invoices/i);

    // چک‌سام پایدار و یکتایی شماره‌های نسخه
    const versions = SQL_MIGRATIONS.map((m) => m.version);
    assert.equal(new Set(versions).size, versions.length);
    for (const mig of SQL_MIGRATIONS) {
      assert.equal(computeMigrationChecksum(mig).length, 64);
    }
  });
});

describe('الف-۳. احراز هویت scrypt، نشست‌ها، RBAC و کنترل هم‌زمانی rowversion', () => {
  it('هش scrypt با salt تصادفی و بررسی ایمن رمز عبور کار می‌کند', async () => {
    const h1 = await hashPasswordScrypt('StrongPass!123');
    const h2 = await hashPasswordScrypt('StrongPass!123');
    assert.equal(h1.algo, 'scrypt');
    assert.notEqual(h1.saltHex, h2.saltHex);
    assert.notEqual(h1.hashHex, h2.hashHex);
    assert.equal(await verifyPasswordScrypt('StrongPass!123', h1.saltHex, h1.hashHex), true);
    assert.equal(await verifyPasswordScrypt('WrongPass!123', h1.saltHex, h1.hashHex), false);
  });

  it('ثبت‌نام اولیه مدیر فقط یک‌بار مجاز است، توکن خام در دیتابیس ذخیره نمی‌شود و پس از ۵ خطا قفل می‌شود', async () => {
    const repo = new InMemoryAuthRepository();
    const auth = new AuthService(repo);

    assert.equal(await auth.hasAdminUser(), false);

    const first = await auth.bootstrapFirstAdmin({
      username: 'admin',
      fullName: 'مدیر فروشگاه',
      password: 'AdminPassword!99',
    });
    assert.equal(first.ok, true);
    if (!first.ok) return;

    // ذخیره فقط هش SHA-256 توکن
    assert.equal(repo.sessions.has(first.token), false);
    assert.equal(repo.sessions.has(hashSessionToken(first.token)), true);

    // تلاش دوم باید 409 بدهد
    const second = await auth.bootstrapFirstAdmin({
      username: 'hacker',
      fullName: 'غیرمجاز',
      password: 'HackerPassword!99',
    });
    assert.equal(second.ok, false);
    if (!second.ok) assert.equal(second.status, 409);

    // اعتبارسنجی توکن و خروج
    const verified = await auth.verifyToken(first.token);
    assert.ok(verified);
    assert.equal(verified.user.username, 'admin');
    await auth.logout(first.token);
    assert.equal(await auth.verifyToken(first.token), null);

    // ایجاد کاربر صندوق‌دار و تست قفل بعد از ۵ رمز اشتباه
    const cashierRes = await auth.createUser(first.user, {
      username: 'cashier1',
      fullName: 'صندوق‌دار اول',
      password: 'CashierPassword!1',
      groupId: 'grp-cashier',
    });
    assert.equal(cashierRes.ok, true);
    if (!cashierRes.ok) return;

    assert.equal(hasPermission(cashierRes.user, 'sales_view'), true);
    assert.equal(hasPermission(cashierRes.user, 'users_manage'), false);

    // تست کنترل ویرایش هم‌زمان با rowversion
    const staleUpdate = await auth.updateUser(first.user, cashierRes.user.id, {
      rowVersionHex: 'deadbeefdeadbeef',
      fullName: 'تغییر نامعتبر',
    });
    assert.equal(staleUpdate.ok, false);
    if (!staleUpdate.ok) assert.equal(staleUpdate.status, 409);

    const validUpdate = await auth.updateUser(first.user, cashierRes.user.id, {
      rowVersionHex: cashierRes.user.rowVersionHex,
      fullName: 'صندوق‌دار شیفت صبح',
    });
    assert.equal(validUpdate.ok, true);
    if (validUpdate.ok) {
      assert.notEqual(validUpdate.user.rowVersionHex, cashierRes.user.rowVersionHex);
    }

    // ۵ تلاش ناموفق -> قفل موقت (423)
    for (let i = 1; i <= 4; i += 1) {
      const fail = await auth.login({ username: 'cashier1', password: 'wrong' });
      assert.equal(fail.ok, false);
      if (!fail.ok) assert.equal(fail.status, 401);
    }
    const lockedAttempt = await auth.login({ username: 'cashier1', password: 'wrong' });
    assert.equal(lockedAttempt.ok, false);
    if (!lockedAttempt.ok) assert.equal(lockedAttempt.status, 423);

    const rightPassWhileLocked = await auth.login({
      username: 'cashier1',
      password: 'CashierPassword!1',
    });
    assert.equal(rightPassWhileLocked.ok, false);
    if (!rightPassWhileLocked.ok) assert.equal(rightPassWhileLocked.status, 423);
  });
});
