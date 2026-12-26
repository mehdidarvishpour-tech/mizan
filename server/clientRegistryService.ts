import type sql from 'mssql';
import type { PublicUserDto } from './authService.ts';

export type ClientApprovalStatus = 'pending' | 'approved' | 'rejected' | 'blocked';

export interface RegisteredClientRecord {
  clientId: string;
  stationName: string;
  deviceMode: 'desktop' | 'mobile';
  appVersion?: string;
  ipAddress?: string;
  userAgent?: string;
  approvalStatus: ClientApprovalStatus;
  approvedBy?: string;
  approvedAt: string | null;
  rejectionReason?: string;
  lastSeenAt: string;
  createdAt: string;
  rowVersionHex: string;
}

export interface ClientRegistryRepository {
  getById(clientId: string): Promise<RegisteredClientRecord | null>;
  listAll(): Promise<RegisteredClientRecord[]>;
  upsertRegistration(input: {
    clientId: string;
    stationName: string;
    deviceMode: 'desktop' | 'mobile';
    appVersion?: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<RegisteredClientRecord>;
  updateApprovalStatus(input: {
    clientId: string;
    expectedRowVersionHex?: string;
    approvalStatus: ClientApprovalStatus;
    approvedBy: string;
    rejectionReason?: string;
  }): Promise<{ ok: true; client: RegisteredClientRecord } | { ok: false; code: 'NOT_FOUND' | 'CONFLICT' }>;
}

function bufferToHex(val: unknown): string {
  if (Buffer.isBuffer(val)) return val.toString('hex');
  if (typeof val === 'string') return val.replace(/^0x/i, '');
  return '';
}

function hexToRvBuffer(hex: string): Buffer | null {
  const clean = String(hex || '').replace(/^0x/i, '').trim();
  if (!/^[0-9a-fA-F]{16}$/.test(clean)) return null;
  return Buffer.from(clean, 'hex');
}

export class ClientRegistryService {
  private repo: ClientRegistryRepository;

  constructor(repo: ClientRegistryRepository) {
    this.repo = repo;
  }

  async registerClient(input: {
    clientId: string;
    stationName?: string;
    deviceMode?: 'desktop' | 'mobile';
    appVersion?: string;
    ipAddress?: string;
    userAgent?: string;
    autoApproveIfAdmin?: boolean;
    actor?: PublicUserDto;
  }): Promise<RegisteredClientRecord> {
    const cleanId = String(input.clientId || '').trim().slice(0, 100);
    if (!cleanId || cleanId.length < 4) {
      throw new Error('شناسه کلاینت نامعتبر است.');
    }
    const stationName =
      String(input.stationName || '').trim().slice(0, 160) || `کلاینت ${cleanId.slice(-6)}`;
    const record = await this.repo.upsertRegistration({
      clientId: cleanId,
      stationName,
      deviceMode: input.deviceMode === 'mobile' ? 'mobile' : 'desktop',
      appVersion: input.appVersion?.slice(0, 40),
      ipAddress: input.ipAddress?.slice(0, 64),
      userAgent: input.userAgent?.slice(0, 250),
    });

    // Optional: server host/admin explicitly approving first workstation
    if (input.autoApproveIfAdmin && input.actor?.isAdmin && record.approvalStatus === 'pending') {
      const updated = await this.repo.updateApprovalStatus({
        clientId: record.clientId,
        approvalStatus: 'approved',
        approvedBy: input.actor.id,
      });
      if (updated.ok) return updated.client;
    }

    return record;
  }

  async listClients(): Promise<RegisteredClientRecord[]> {
    return this.repo.listAll();
  }

  async getClient(clientId: string): Promise<RegisteredClientRecord | null> {
    return this.repo.getById(clientId);
  }

  async isClientApproved(clientId: string): Promise<{
    approved: boolean;
    status: ClientApprovalStatus | 'unregistered';
    reason?: string;
  }> {
    const rec = await this.repo.getById(clientId);
    if (!rec) {
      return {
        approved: false,
        status: 'unregistered',
        reason: 'این کلاینت هنوز در سرور ثبت نشده است.',
      };
    }
    if (rec.approvalStatus === 'approved') {
      return { approved: true, status: 'approved' };
    }
    if (rec.approvalStatus === 'pending') {
      return {
        approved: false,
        status: 'pending',
        reason: 'این کلاینت در انتظار تأیید مدیر سیستم در سرور است.',
      };
    }
    return {
      approved: false,
      status: rec.approvalStatus,
      reason: rec.rejectionReason || 'دسترسی این کلاینت توسط مدیر سیستم مسدود یا رد شده است.',
    };
  }

  async setClientStatus(
    admin: PublicUserDto,
    clientId: string,
    status: ClientApprovalStatus,
    options?: { expectedRowVersionHex?: string; reason?: string }
  ): Promise<{ ok: true; client: RegisteredClientRecord } | { ok: false; status: number; error: string }> {
    if (!admin.isAdmin) {
      return { ok: false, status: 403, error: 'فقط مدیر سیستم مجاز به تأیید یا مسدود کردن کلاینت‌ها است.' };
    }
    if (!['pending', 'approved', 'rejected', 'blocked'].includes(status)) {
      return { ok: false, status: 400, error: 'وضعیت انتخاب‌شده نامعتبر است.' };
    }
    const updated = await this.repo.updateApprovalStatus({
      clientId,
      expectedRowVersionHex: options?.expectedRowVersionHex,
      approvalStatus: status,
      approvedBy: admin.id,
      rejectionReason: options?.reason?.trim().slice(0, 300),
    });
    if (!updated.ok) {
      if (updated.code === 'NOT_FOUND') {
        return { ok: false, status: 404, error: 'کلاینت مورد نظر یافت نشد.' };
      }
      return {
        ok: false,
        status: 409,
        error: 'وضعیت این کلاینت توسط مدیر دیگری تغییر کرده است. لطفاً لیست را بازآوری کنید.',
      };
    }
    return { ok: true, client: updated.client };
  }
}

interface RawRegisteredClientRow {
  client_id: string;
  station_name: string;
  device_mode: 'desktop' | 'mobile';
  app_version: string | null;
  ip_address: string | null;
  user_agent: string | null;
  approval_status: ClientApprovalStatus;
  approved_by: string | null;
  approved_at: Date | null;
  rejection_reason: string | null;
  last_seen_at: Date;
  created_at: Date;
  rv: Buffer;
}

function mapClientRow(row: RawRegisteredClientRow): RegisteredClientRecord {
  return {
    clientId: row.client_id,
    stationName: row.station_name,
    deviceMode: row.device_mode,
    appVersion: row.app_version ?? undefined,
    ipAddress: row.ip_address ?? undefined,
    userAgent: row.user_agent ?? undefined,
    approvalStatus: row.approval_status,
    approvedBy: row.approved_by ?? undefined,
    approvedAt: row.approved_at ? new Date(row.approved_at).toISOString() : null,
    rejectionReason: row.rejection_reason ?? undefined,
    lastSeenAt: new Date(row.last_seen_at).toISOString(),
    createdAt: new Date(row.created_at).toISOString(),
    rowVersionHex: bufferToHex(row.rv),
  };
}

export class MssqlClientRegistryRepository implements ClientRegistryRepository {
  private pool: sql.ConnectionPool;
  private sqlLib: typeof sql;

  constructor(pool: sql.ConnectionPool, sqlLib: typeof sql) {
    this.pool = pool;
    this.sqlLib = sqlLib;
  }

  async getById(clientId: string): Promise<RegisteredClientRecord | null> {
    const req = this.pool.request();
    req.input('client_id', this.sqlLib.NVarChar(100), clientId);
    const res = await req.query('SELECT * FROM dbo.registered_clients WHERE client_id = @client_id');
    if (res.recordset.length === 0) return null;
    return mapClientRow(res.recordset[0] as RawRegisteredClientRow);
  }

  async listAll(): Promise<RegisteredClientRecord[]> {
    const res = await this.pool
      .request()
      .query('SELECT * FROM dbo.registered_clients ORDER BY last_seen_at DESC');
    return (res.recordset as RawRegisteredClientRow[]).map(mapClientRow);
  }

  async upsertRegistration(input: {
    clientId: string;
    stationName: string;
    deviceMode: 'desktop' | 'mobile';
    appVersion?: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<RegisteredClientRecord> {
    const req = this.pool.request();
    req.input('client_id', this.sqlLib.NVarChar(100), input.clientId);
    req.input('station_name', this.sqlLib.NVarChar(160), input.stationName);
    req.input('device_mode', this.sqlLib.NVarChar(16), input.deviceMode);
    req.input('app_version', this.sqlLib.NVarChar(40), input.appVersion ?? null);
    req.input('ip_address', this.sqlLib.NVarChar(64), input.ipAddress ?? null);
    req.input('user_agent', this.sqlLib.NVarChar(256), input.userAgent ?? null);
    await req.query(`
      MERGE dbo.registered_clients AS t
      USING (SELECT @client_id AS client_id) AS s ON (t.client_id = s.client_id)
      WHEN MATCHED THEN
        UPDATE SET
          station_name = @station_name,
          device_mode = @device_mode,
          app_version = COALESCE(@app_version, t.app_version),
          ip_address = COALESCE(@ip_address, t.ip_address),
          user_agent = COALESCE(@user_agent, t.user_agent),
          last_seen_at = SYSUTCDATETIME(),
          updated_at = SYSUTCDATETIME()
      WHEN NOT MATCHED THEN
        INSERT (client_id, station_name, device_mode, app_version, ip_address, user_agent, approval_status)
        VALUES (@client_id, @station_name, @device_mode, @app_version, @ip_address, @user_agent, N'pending');
    `);
    const found = await this.getById(input.clientId);
    if (!found) throw new Error('Failed to load registered client.');
    return found;
  }

  async updateApprovalStatus(input: {
    clientId: string;
    expectedRowVersionHex?: string;
    approvalStatus: ClientApprovalStatus;
    approvedBy: string;
    rejectionReason?: string;
  }): Promise<{ ok: true; client: RegisteredClientRecord } | { ok: false; code: 'NOT_FOUND' | 'CONFLICT' }> {
    const existing = await this.getById(input.clientId);
    if (!existing) return { ok: false, code: 'NOT_FOUND' };

    const req = this.pool.request();
    req.input('client_id', this.sqlLib.NVarChar(100), input.clientId);
    req.input('status', this.sqlLib.NVarChar(24), input.approvalStatus);
    req.input('approved_by', this.sqlLib.NVarChar(64), input.approvedBy);
    req.input('reason', this.sqlLib.NVarChar(300), input.rejectionReason ?? null);

    let whereClause = 'client_id = @client_id';
    if (input.expectedRowVersionHex) {
      const rv = hexToRvBuffer(input.expectedRowVersionHex);
      if (!rv) return { ok: false, code: 'CONFLICT' };
      req.input('rv', this.sqlLib.VarBinary(8), rv);
      whereClause = 'client_id = @client_id AND rv = @rv';
    }

    const res = await req.query(`
      UPDATE dbo.registered_clients
      SET
        approval_status = @status,
        approved_by = @approved_by,
        approved_at = CASE WHEN @status = N'approved' THEN SYSUTCDATETIME() ELSE approved_at END,
        rejection_reason = CASE WHEN @status = N'approved' THEN NULL ELSE @reason END,
        updated_at = SYSUTCDATETIME()
      WHERE ${whereClause};
    `);
    if ((res.rowsAffected?.[0] ?? 0) === 0) {
      return { ok: false, code: 'CONFLICT' };
    }
    const updated = await this.getById(input.clientId);
    if (!updated) return { ok: false, code: 'NOT_FOUND' };
    return { ok: true, client: updated };
  }
}
