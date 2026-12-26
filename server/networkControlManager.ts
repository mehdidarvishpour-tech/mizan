import crypto from 'node:crypto';
import type http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';

export type ClientStationStatus = 'active' | 'locked' | 'readonly' | 'blocked' | 'disconnected';

export type AdminRemoteCommandType =
  | 'lock'
  | 'unlock'
  | 'force_readonly'
  | 'allow_write'
  | 'force_sync'
  | 'force_logout'
  | 'block'
  | 'unblock'
  | 'message';

export type NetworkEventKind =
  | 'connected'
  | 'disconnected'
  | 'reconnected'
  | 'heartbeat_timeout'
  | 'offline_queue_enqueued'
  | 'offline_queue_flushed'
  | 'sync_error'
  | 'admin_command'
  | 'user_switched'
  | 'wp_sync'
  | 'wp_order_received';

export interface ClientStationRecord {
  clientId: string;
  stationName: string;
  userId?: string;
  userFullName: string;
  roleLabel: string;
  deviceMode: 'desktop' | 'mobile';
  branchName?: string;
  activeTab?: string;
  ipAddress: string;
  userAgent: string;
  appVersion?: string;
  online: boolean;
  status: ClientStationStatus;
  lockReason?: string;
  pendingOfflineOps: number;
  sqlPendingCount: number;
  offlineInvoicesCount: number;
  cloudPendingCount: number;
  networkLatencyMs: number | null;
  connectedAt: string;
  lastHeartbeatAt: string;
  disconnectedAt?: string;
  lastSyncAt?: string;
  reconnectCount: number;
}

export interface NetworkControlEventRecord {
  id: string;
  clientId: string;
  stationName: string;
  userFullName: string;
  kind: NetworkEventKind;
  severity: 'info' | 'warning' | 'critical' | 'ok';
  title: string;
  detail?: string;
  operator?: string;
  pendingOps?: number;
  ipAddress?: string;
  timestamp: string;
}

export interface AdminCommandPayload {
  id: string;
  command: AdminRemoteCommandType;
  reason?: string;
  message?: string;
  issuedBy: string;
  issuedAt: string;
}

const MAX_EVENTS = 600;
const HEARTBEAT_STALE_MS = 35_000;

const stations = new Map<string, ClientStationRecord>();
const socketsByClient = new Map<string, Set<WebSocket>>();
const seenEventIds = new Set<string>();
const networkEvents: NetworkControlEventRecord[] = [];
const queuedCommandsByClient = new Map<string, AdminCommandPayload[]>();

let wssInstance: WebSocketServer | null = null;
let staleCheckTimer: ReturnType<typeof setInterval> | null = null;

function nowIso(): string {
  return new Date().toISOString();
}

function sanitizeText(raw: unknown, maxLen: number, fallback = ''): string {
  if (typeof raw !== 'string') return fallback;
  return raw.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, maxLen) || fallback;
}

function safeInt(raw: unknown, fallback = 0): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.min(1_000_000, Math.round(n));
}

function extractClientIp(req: { headers: Record<string, string | string[] | undefined>; socket?: { remoteAddress?: string } }): string {
  const xff = req.headers['x-forwarded-for'];
  const first = Array.isArray(xff) ? xff[0] : xff?.split(',')[0];
  const raw = (first || req.socket?.remoteAddress || 'unknown').trim();
  return raw.replace(/^::ffff:/, '').slice(0, 64);
}

export function appendNetworkEvent(
  event: Omit<NetworkControlEventRecord, 'id' | 'timestamp'> & { id?: string; timestamp?: string }
): NetworkControlEventRecord | null {
  const id = event.id && event.id.length <= 120 ? event.id : `net-${crypto.randomUUID()}`;
  if (seenEventIds.has(id)) return null;
  seenEventIds.add(id);
  const record: NetworkControlEventRecord = {
    ...event,
    id,
    timestamp: event.timestamp && !Number.isNaN(Date.parse(event.timestamp)) ? event.timestamp : nowIso(),
  };
  networkEvents.unshift(record);
  if (networkEvents.length > MAX_EVENTS) {
    const removed = networkEvents.splice(MAX_EVENTS);
    for (const r of removed) seenEventIds.delete(r.id);
  }
  broadcastToAll({
    type: 'control:event',
    event: record,
  });
  return record;
}

function broadcastToAll(payload: unknown): void {
  const json = JSON.stringify(payload);
  for (const wsSet of socketsByClient.values()) {
    for (const ws of wsSet) {
      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(json);
        } catch {
          // ignore send errors on closing sockets
        }
      }
    }
  }
}

function sendToClient(clientId: string, payload: unknown): boolean {
  const wsSet = socketsByClient.get(clientId);
  if (!wsSet || wsSet.size === 0) return false;
  const json = JSON.stringify(payload);
  let delivered = false;
  for (const ws of wsSet) {
    if (ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(json);
        delivered = true;
      } catch {
        // ignore
      }
    }
  }
  return delivered;
}

function broadcastSnapshotSoon(): void {
  broadcastToAll({
    type: 'control:stations_updated',
    stations: listStations(),
    summary: getNetworkSummary(),
  });
}

export interface DataChangedEvent {
  entityType: string;
  entityId?: string;
  action: 'create' | 'update' | 'delete' | 'approved' | 'sync';
  officialNumber?: string;
  actorName?: string;
  timestamp?: string;
}

export function broadcastDataChanged(event: DataChangedEvent): void {
  broadcastToAll({
    type: 'data:changed',
    ...event,
    timestamp: event.timestamp || nowIso(),
  });
}

export function listStations(): ClientStationRecord[] {
  return Array.from(stations.values()).sort((a, b) => {
    if (a.online !== b.online) return a.online ? -1 : 1;
    return b.lastHeartbeatAt.localeCompare(a.lastHeartbeatAt);
  });
}

export function getNetworkSummary() {
  const all = Array.from(stations.values());
  const online = all.filter((s) => s.online).length;
  const locked = all.filter((s) => s.status === 'locked' || s.status === 'blocked').length;
  const readonly = all.filter((s) => s.status === 'readonly').length;
  const totalPendingOps = all.reduce((sum, s) => sum + s.pendingOfflineOps, 0);
  const disconnectedWithQueue = all.filter((s) => !s.online && s.pendingOfflineOps > 0).length;
  return {
    totalStations: all.length,
    onlineStations: online,
    offlineStations: all.length - online,
    lockedStations: locked,
    readonlyStations: readonly,
    totalPendingOps,
    disconnectedWithQueue,
    totalEvents: networkEvents.length,
  };
}

export function getNetworkEvents(limit = 200, clientId?: string): NetworkControlEventRecord[] {
  const max = Math.max(1, Math.min(MAX_EVENTS, limit));
  const filtered = clientId
    ? networkEvents.filter((e) => e.clientId === clientId)
    : networkEvents;
  return filtered.slice(0, max);
}

export function upsertStationHeartbeat(input: {
  clientId: string;
  stationName?: string;
  userId?: string;
  userFullName?: string;
  roleLabel?: string;
  deviceMode?: 'desktop' | 'mobile';
  branchName?: string;
  activeTab?: string;
  appVersion?: string;
  pendingOfflineOps?: number;
  sqlPendingCount?: number;
  offlineInvoicesCount?: number;
  cloudPendingCount?: number;
  networkLatencyMs?: number | null;
  lastSyncAt?: string;
  ipAddress: string;
  userAgent: string;
}): { station: ClientStationRecord; isNew: boolean; isReconnect: boolean; queuedCommands: AdminCommandPayload[] } {
  const clientId = sanitizeText(input.clientId, 100);
  const now = nowIso();
  const prev = stations.get(clientId);
  const wasOffline = Boolean(prev && !prev.online);
  const isNew = !prev;
  const nextUser = sanitizeText(input.userFullName, 120, prev?.userFullName || 'کاربر واردنشده');
  const nextStationName = sanitizeText(input.stationName, 120, prev?.stationName || `سیستم ${clientId.slice(0, 8)}`);

  const preservedStatus: ClientStationStatus =
    prev?.status === 'locked' || prev?.status === 'readonly' || prev?.status === 'blocked'
      ? prev.status
      : 'active';

  const sqlPendingCount = safeInt(input.sqlPendingCount, prev?.sqlPendingCount ?? 0);
  const offlineInvoicesCount = safeInt(input.offlineInvoicesCount, prev?.offlineInvoicesCount ?? 0);
  const cloudPendingCount = safeInt(input.cloudPendingCount, prev?.cloudPendingCount ?? 0);
  const computedPending =
    input.pendingOfflineOps !== undefined
      ? safeInt(input.pendingOfflineOps, 0)
      : sqlPendingCount + offlineInvoicesCount + cloudPendingCount;

  const record: ClientStationRecord = {
    clientId,
    stationName: nextStationName,
    userId: sanitizeText(input.userId, 100, prev?.userId || '') || undefined,
    userFullName: nextUser,
    roleLabel: sanitizeText(input.roleLabel, 80, prev?.roleLabel || 'کاربر'),
    deviceMode: input.deviceMode === 'mobile' ? 'mobile' : prev?.deviceMode ?? 'desktop',
    branchName: sanitizeText(input.branchName, 100, prev?.branchName || '') || undefined,
    activeTab: sanitizeText(input.activeTab, 60, prev?.activeTab || '') || undefined,
    ipAddress: sanitizeText(input.ipAddress, 64, prev?.ipAddress || 'unknown'),
    userAgent: sanitizeText(input.userAgent, 220, prev?.userAgent || 'unknown'),
    appVersion: sanitizeText(input.appVersion, 40, prev?.appVersion || '') || undefined,
    online: true,
    status: preservedStatus,
    lockReason: prev?.lockReason,
    pendingOfflineOps: computedPending,
    sqlPendingCount,
    offlineInvoicesCount,
    cloudPendingCount,
    networkLatencyMs:
      typeof input.networkLatencyMs === 'number' && Number.isFinite(input.networkLatencyMs)
        ? Math.min(60_000, Math.max(0, Math.round(input.networkLatencyMs)))
        : prev?.networkLatencyMs ?? null,
    connectedAt: prev?.connectedAt ?? now,
    lastHeartbeatAt: now,
    disconnectedAt: undefined,
    lastSyncAt:
      typeof input.lastSyncAt === 'string' && !Number.isNaN(Date.parse(input.lastSyncAt))
        ? input.lastSyncAt
        : prev?.lastSyncAt,
    reconnectCount: (prev?.reconnectCount ?? 0) + (wasOffline ? 1 : 0),
  };

  stations.set(clientId, record);

  if (isNew) {
    appendNetworkEvent({
      clientId,
      stationName: record.stationName,
      userFullName: record.userFullName,
      kind: 'connected',
      severity: 'ok',
      title: `اتصال سیستم جدید «${record.stationName}» به شبکه`,
      detail: `کاربر: ${record.userFullName} · آدرس IP: ${record.ipAddress}`,
      pendingOps: record.pendingOfflineOps,
      ipAddress: record.ipAddress,
    });
  } else if (wasOffline) {
    appendNetworkEvent({
      clientId,
      stationName: record.stationName,
      userFullName: record.userFullName,
      kind: 'reconnected',
      severity: 'ok',
      title: `اتصال مجدد «${record.stationName}» به شبکه برقرار شد`,
      detail:
        record.pendingOfflineOps > 0
          ? `${record.pendingOfflineOps} عملیات در صف آفلاین آماده ارسال خودکار است.`
          : `آدرس IP: ${record.ipAddress}`,
      pendingOps: record.pendingOfflineOps,
      ipAddress: record.ipAddress,
    });
  } else if (prev && prev.userFullName !== record.userFullName && input.userFullName) {
    appendNetworkEvent({
      clientId,
      stationName: record.stationName,
      userFullName: record.userFullName,
      kind: 'user_switched',
      severity: 'info',
      title: `تغییر کاربر در «${record.stationName}»`,
      detail: `از «${prev.userFullName}» به «${record.userFullName}»`,
      ipAddress: record.ipAddress,
    });
  }

  const queuedCommands = queuedCommandsByClient.get(clientId) ?? [];
  if (queuedCommands.length > 0) {
    queuedCommandsByClient.delete(clientId);
  }

  return { station: record, isNew, isReconnect: wasOffline, queuedCommands };
}

export function issueAdminCommand(input: {
  targetClientId: string; // clientId or 'all'
  command: AdminRemoteCommandType;
  reason?: string;
  message?: string;
  issuedBy: string;
}): { ok: boolean; deliveredCount: number; queuedCount: number; targets: string[]; error?: string } {
  const allowedCommands: AdminRemoteCommandType[] = [
    'lock',
    'unlock',
    'force_readonly',
    'allow_write',
    'force_sync',
    'force_logout',
    'block',
    'unblock',
    'message',
  ];
  if (!allowedCommands.includes(input.command)) {
    return { ok: false, deliveredCount: 0, queuedCount: 0, targets: [], error: 'دستور کنترلی نامعتبر است.' };
  }

  const targetIds =
    input.targetClientId === 'all'
      ? Array.from(stations.keys())
      : stations.has(input.targetClientId)
        ? [input.targetClientId]
        : [];

  if (targetIds.length === 0) {
    return { ok: false, deliveredCount: 0, queuedCount: 0, targets: [], error: 'سیستم مورد نظر در شبکه یافت نشد.' };
  }

  const cleanReason = sanitizeText(input.reason, 220) || undefined;
  const cleanMsg = sanitizeText(input.message, 400) || undefined;
  const cleanIssuer = sanitizeText(input.issuedBy, 100, 'مدیر سیستم');

  const commandLabels: Record<AdminRemoteCommandType, string> = {
    lock: 'قفل کردن صفحه کلاینت',
    unlock: 'باز کردن قفل کلاینت',
    force_readonly: 'تبدیل به حالت فقط‌خواندنی',
    allow_write: 'فعال‌سازی مجدد ثبت عملیات',
    force_sync: 'درخواست ارسال فوری صف آفلاین',
    force_logout: 'خروج اجباری کاربر از سیستم',
    block: 'مسدودسازی دسترسی دستگاه در شبکه',
    unblock: 'رفع مسدودی دستگاه در شبکه',
    message: 'ارسال پیام فوری مدیریتی',
  };

  let deliveredCount = 0;
  let queuedCount = 0;

  for (const cid of targetIds) {
    const st = stations.get(cid);
    if (!st) continue;

    if (input.command === 'lock') {
      st.status = 'locked';
      st.lockReason = cleanReason || 'این سیستم توسط مدیر شبکه قفل شده است.';
    } else if (input.command === 'block') {
      st.status = 'blocked';
      st.lockReason = cleanReason || 'دسترسی این سیستم توسط مدیر شبکه مسدود شده است.';
    } else if (input.command === 'unlock' || input.command === 'unblock') {
      st.status = 'active';
      st.lockReason = undefined;
    } else if (input.command === 'force_readonly') {
      st.status = 'readonly';
      st.lockReason = cleanReason || 'ثبت عملیات مالی موقتاً توسط مدیر شبکه محدود شده است.';
    } else if (input.command === 'allow_write') {
      st.status = 'active';
      st.lockReason = undefined;
    }

    const payload: AdminCommandPayload = {
      id: `cmd-${crypto.randomUUID()}`,
      command: input.command,
      reason: cleanReason,
      message: cleanMsg,
      issuedBy: cleanIssuer,
      issuedAt: nowIso(),
    };

    const delivered = sendToClient(cid, {
      type: 'control:command',
      command: payload,
      stationStatus: st.status,
      lockReason: st.lockReason,
    });
    if (delivered) {
      deliveredCount += 1;
    } else {
      const existing = queuedCommandsByClient.get(cid) ?? [];
      existing.push(payload);
      queuedCommandsByClient.set(cid, existing.slice(-10));
      queuedCount += 1;
    }

    appendNetworkEvent({
      clientId: cid,
      stationName: st.stationName,
      userFullName: st.userFullName,
      kind: 'admin_command',
      severity:
        input.command === 'block' || input.command === 'force_logout'
          ? 'critical'
          : input.command === 'lock' || input.command === 'force_readonly'
            ? 'warning'
            : 'info',
      title: `${commandLabels[input.command]} — «${st.stationName}»`,
      detail: [cleanReason, cleanMsg].filter(Boolean).join(' · ') || undefined,
      operator: cleanIssuer,
      ipAddress: st.ipAddress,
    });
  }

  broadcastSnapshotSoon();
  return { ok: true, deliveredCount, queuedCount, targets: targetIds };
}

export function ingestClientEventsBatch(
  clientId: string,
  events: Array<{
    id?: string;
    stationName?: string;
    userFullName?: string;
    kind?: NetworkEventKind;
    severity?: 'info' | 'warning' | 'critical' | 'ok';
    title?: string;
    detail?: string;
    pendingOps?: number;
    timestamp?: string;
  }>,
  ipAddress: string
): number {
  const validKinds = new Set<NetworkEventKind>([
    'connected',
    'disconnected',
    'reconnected',
    'heartbeat_timeout',
    'offline_queue_enqueued',
    'offline_queue_flushed',
    'sync_error',
    'admin_command',
    'user_switched',
    'wp_sync',
    'wp_order_received',
  ]);
  const validSeverities = new Set(['info', 'warning', 'critical', 'ok']);
  let accepted = 0;

  for (const raw of events.slice(0, 150)) {
    if (!raw || typeof raw !== 'object') continue;
    const kind = raw.kind && validKinds.has(raw.kind) ? raw.kind : 'offline_queue_enqueued';
    const severity = (
      raw.severity && validSeverities.has(raw.severity) ? raw.severity : 'info'
    ) as 'info' | 'warning' | 'critical' | 'ok';
    const title = sanitizeText(raw.title, 200);
    if (!title) continue;
    const added = appendNetworkEvent({
      id: typeof raw.id === 'string' ? raw.id : undefined,
      clientId: sanitizeText(clientId, 100),
      stationName: sanitizeText(raw.stationName, 120, stations.get(clientId)?.stationName || 'کلاینت شبکه'),
      userFullName: sanitizeText(raw.userFullName, 120, stations.get(clientId)?.userFullName || 'کاربر'),
      kind,
      severity,
      title,
      detail: sanitizeText(raw.detail, 400) || undefined,
      pendingOps: raw.pendingOps !== undefined ? safeInt(raw.pendingOps, 0) : undefined,
      ipAddress: sanitizeText(ipAddress, 64),
      timestamp: typeof raw.timestamp === 'string' ? raw.timestamp : undefined,
    });
    if (added) accepted += 1;
  }

  return accepted;
}

export function removeStationRecord(clientId: string): boolean {
  const st = stations.get(clientId);
  if (!st) return false;
  if (st.online) return false;
  stations.delete(clientId);
  queuedCommandsByClient.delete(clientId);
  broadcastSnapshotSoon();
  return true;
}

export interface NetworkWsAuthUser {
  userId: string;
  username: string;
  fullName: string;
  roleLabel: string;
  isAdmin: boolean;
}

export interface AttachNetworkWsOptions {
  verifyUpgrade?: (req: http.IncomingMessage) => Promise<NetworkWsAuthUser | null>;
}

export function attachNetworkControlWebSocket(
  httpServer: http.Server,
  options?: AttachNetworkWsOptions
): WebSocketServer {
  if (wssInstance) return wssInstance;

  const wss = new WebSocketServer({ noServer: true });
  wssInstance = wss;

  httpServer.on('upgrade', (req, socket, head) => {
    let pathname = '';
    try {
      pathname = new URL(req.url || '/', 'http://localhost').pathname;
    } catch {
      return;
    }
    if (pathname !== '/ws/control') {
      return;
    }
    socket.on('error', () => {
      // ignore abrupt client socket resets during upgrade
    });

    const finalizeUpgrade = (authUser: NetworkWsAuthUser | null) => {
      wss.handleUpgrade(req, socket, head, (ws) => {
        (ws as WebSocket & { __mizanAuthUser?: NetworkWsAuthUser | null }).__mizanAuthUser = authUser;
        wss.emit('connection', ws, req);
      });
    };

    if (options?.verifyUpgrade) {
      options
        .verifyUpgrade(req)
        .then((authUser) => {
          if (!authUser) {
            socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
            socket.destroy();
            return;
          }
          finalizeUpgrade(authUser);
        })
        .catch(() => {
          socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
          socket.destroy();
        });
      return;
    }

    finalizeUpgrade(null);
  });

  wss.on('connection', (ws, req) => {
    const authUser = (ws as WebSocket & { __mizanAuthUser?: NetworkWsAuthUser | null }).__mizanAuthUser ?? null;
    const ipAddress = extractClientIp({
      headers: req.headers,
      socket: req.socket,
    });
    const userAgent = sanitizeText(String(req.headers['user-agent'] || ''), 220, 'Browser');
    let boundClientId: string | null = null;
    void authUser;

    ws.on('message', (data) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(data)) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = String(msg.type || '');
      if (type === 'ping') {
        try {
          ws.send(JSON.stringify({ type: 'pong', ts: msg.ts, serverTs: Date.now() }));
        } catch {
          // ignore
        }
        return;
      }

      if (type === 'client:hello' || type === 'client:heartbeat') {
        const clientId = sanitizeText(msg.clientId, 100);
        if (!clientId) return;

        if (boundClientId !== clientId) {
          if (boundClientId) {
            socketsByClient.get(boundClientId)?.delete(ws);
          }
          boundClientId = clientId;
          if (!socketsByClient.has(clientId)) socketsByClient.set(clientId, new Set());
          socketsByClient.get(clientId)!.add(ws);
        }

        const result = upsertStationHeartbeat({
          clientId,
          stationName: typeof msg.stationName === 'string' ? msg.stationName : undefined,
          userId: typeof msg.userId === 'string' ? msg.userId : undefined,
          userFullName: typeof msg.userFullName === 'string' ? msg.userFullName : undefined,
          roleLabel: typeof msg.roleLabel === 'string' ? msg.roleLabel : undefined,
          deviceMode: msg.deviceMode === 'mobile' ? 'mobile' : 'desktop',
          branchName: typeof msg.branchName === 'string' ? msg.branchName : undefined,
          activeTab: typeof msg.activeTab === 'string' ? msg.activeTab : undefined,
          appVersion: typeof msg.appVersion === 'string' ? msg.appVersion : undefined,
          pendingOfflineOps: msg.pendingOfflineOps as number | undefined,
          sqlPendingCount: msg.sqlPendingCount as number | undefined,
          offlineInvoicesCount: msg.offlineInvoicesCount as number | undefined,
          cloudPendingCount: msg.cloudPendingCount as number | undefined,
          networkLatencyMs: typeof msg.networkLatencyMs === 'number' ? msg.networkLatencyMs : null,
          lastSyncAt: typeof msg.lastSyncAt === 'string' ? msg.lastSyncAt : undefined,
          ipAddress,
          userAgent,
        });

        try {
          ws.send(
            JSON.stringify({
              type: 'control:ack',
              stationStatus: result.station.status,
              lockReason: result.station.lockReason,
              stations: listStations(),
              summary: getNetworkSummary(),
              queuedCommands: result.queuedCommands,
            })
          );
        } catch {
          // ignore
        }

        if (result.isNew || result.isReconnect || type === 'client:hello') {
          broadcastSnapshotSoon();
        }
        return;
      }

      if (type === 'client:event' && boundClientId) {
        const raw = msg.event as Record<string, unknown> | undefined;
        if (raw) {
          ingestClientEventsBatch(
            boundClientId,
            [raw as Parameters<typeof ingestClientEventsBatch>[1][number]],
            ipAddress
          );
        }
      }
    });

    ws.on('close', () => {
      if (!boundClientId) return;
      const set = socketsByClient.get(boundClientId);
      if (set) {
        set.delete(ws);
        if (set.size === 0) {
          socketsByClient.delete(boundClientId);
          const st = stations.get(boundClientId);
          if (st && st.online) {
            st.online = false;
            st.disconnectedAt = nowIso();
            if (st.status === 'active') st.status = 'disconnected';
            appendNetworkEvent({
              clientId: st.clientId,
              stationName: st.stationName,
              userFullName: st.userFullName,
              kind: 'disconnected',
              severity: st.pendingOfflineOps > 0 ? 'critical' : 'warning',
              title: `قطع ارتباط شبکه سیستم «${st.stationName}»`,
              detail:
                st.pendingOfflineOps > 0
                  ? `عملیات مالی محلی ادامه دارد؛ ${st.pendingOfflineOps} مورد در صف ارسال پس از اتصال مجدد است.`
                  : 'ارتباط زنده بسته شد؛ در انتظار اتصال مجدد کلاینت.',
              pendingOps: st.pendingOfflineOps,
              ipAddress: st.ipAddress,
            });
            broadcastSnapshotSoon();
          }
        }
      }
    });
  });

  if (!staleCheckTimer) {
    staleCheckTimer = setInterval(() => {
      const nowMs = Date.now();
      let changed = false;
      for (const st of stations.values()) {
        if (!st.online) continue;
        const lastMs = Date.parse(st.lastHeartbeatAt);
        if (Number.isNaN(lastMs) || nowMs - lastMs > HEARTBEAT_STALE_MS) {
          const activeSockets = socketsByClient.get(st.clientId);
          if (activeSockets && activeSockets.size > 0) continue;
          st.online = false;
          st.disconnectedAt = nowIso();
          if (st.status === 'active') st.status = 'disconnected';
          appendNetworkEvent({
            clientId: st.clientId,
            stationName: st.stationName,
            userFullName: st.userFullName,
            kind: 'heartbeat_timeout',
            severity: 'warning',
            title: `عدم دریافت سیگنال زنده از «${st.stationName}»`,
            detail: 'کلاینت در شبکه آفلاین شد؛ پس از اتصال مجدد اطلاعات به‌طور خودکار همگام می‌شود.',
            pendingOps: st.pendingOfflineOps,
            ipAddress: st.ipAddress,
          });
          changed = true;
        }
      }
      if (changed) broadcastSnapshotSoon();
    }, 15_000);
    staleCheckTimer.unref?.();
  }

  return wss;
}
