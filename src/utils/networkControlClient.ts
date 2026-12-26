import type { NetworkAuditLogItem } from '../types/store';
import { getAuthHeaders, getMemoryAuthToken } from './sqlApiClient';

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

export interface ClientStationView {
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

export interface NetworkControlSummary {
  totalStations: number;
  onlineStations: number;
  offlineStations: number;
  lockedStations: number;
  readonlyStations: number;
  totalPendingOps: number;
  disconnectedWithQueue: number;
  totalEvents: number;
}

export interface AdminCommandEvent {
  id: string;
  command: AdminRemoteCommandType;
  reason?: string;
  message?: string;
  issuedBy: string;
  issuedAt: string;
}

const CLIENT_ID_KEY = 'mizan_client_station_id_v1';
const STATION_NAME_KEY = 'mizan_client_station_name_v1';
const LOCAL_EVENTS_KEY = 'mizan_network_events_local_v1';

export function getOrCreateClientId(): string {
  try {
    let id = localStorage.getItem(CLIENT_ID_KEY);
    if (!id) {
      id = `st-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      localStorage.setItem(CLIENT_ID_KEY, id);
    }
    return id;
  } catch {
    return `st-ephemeral-${Math.random().toString(36).slice(2, 8)}`;
  }
}

export function getClientStationName(): string {
  try {
    const saved = localStorage.getItem(STATION_NAME_KEY);
    if (saved && saved.trim()) return saved.trim();
    const isMobile = typeof navigator !== 'undefined' && /Android|iPhone|iPad/i.test(navigator.userAgent);
    const id = getOrCreateClientId().slice(-4).toUpperCase();
    const name = `${isMobile ? 'موبایل' : 'سیستم'} صندوق #${id}`;
    localStorage.setItem(STATION_NAME_KEY, name);
    return name;
  } catch {
    return 'کلاینت شبکه';
  }
}

export function setClientStationName(name: string): void {
  const clean = name.trim().slice(0, 80);
  if (!clean) return;
  try {
    localStorage.setItem(STATION_NAME_KEY, clean);
  } catch {
    // ignore
  }
}

export function loadLocalNetworkEvents(): NetworkAuditLogItem[] {
  try {
    const raw = localStorage.getItem(LOCAL_EVENTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as NetworkAuditLogItem[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLocalNetworkEvents(list: NetworkAuditLogItem[]): void {
  try {
    localStorage.setItem(LOCAL_EVENTS_KEY, JSON.stringify(list.slice(0, 150)));
  } catch {
    // ignore
  }
}

export function bufferOfflineNetworkEvent(
  event: Omit<NetworkAuditLogItem, 'id' | 'timestamp' | 'clientId' | 'stationName'> & {
    userFullName: string;
  }
): NetworkAuditLogItem {
  const item: NetworkAuditLogItem = {
    ...event,
    id: `ne-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    clientId: getOrCreateClientId(),
    stationName: getClientStationName(),
    timestamp: new Date().toISOString(),
  };
  const current = loadLocalNetworkEvents();
  saveLocalNetworkEvents([item, ...current]);
  return item;
}

export async function flushBufferedNetworkEvents(): Promise<number> {
  const buffered = loadLocalNetworkEvents();
  if (buffered.length === 0) return 0;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return 0;
  try {
    const resp = await fetch('/api/network/events/batch', {
      method: 'POST',
      credentials: 'include',
      headers: getAuthHeaders(),
      body: JSON.stringify({
        clientId: getOrCreateClientId(),
        events: buffered,
      }),
    });
    if (!resp.ok) return 0;
    const data = (await resp.json()) as { ok?: boolean; accepted?: number };
    if (data.ok) {
      saveLocalNetworkEvents([]);
      return Number(data.accepted) || buffered.length;
    }
    return 0;
  } catch {
    return 0;
  }
}

export interface NetworkControlClientState {
  connected: boolean;
  transport: 'ws' | 'http' | 'offline';
  stationStatus: ClientStationStatus;
  lockReason?: string;
  latencyMs: number | null;
  lastAckAt: string | null;
  stations: ClientStationView[];
  summary: NetworkControlSummary;
}

export interface HeartbeatPayload {
  userId?: string;
  userFullName: string;
  roleLabel: string;
  deviceMode: 'desktop' | 'mobile';
  branchName?: string;
  activeTab?: string;
  appVersion?: string;
  pendingOfflineOps: number;
  sqlPendingCount: number;
  offlineInvoicesCount: number;
  cloudPendingCount: number;
  lastSyncAt?: string;
}

export interface DataChangedNotification {
  entityType: string;
  entityId?: string;
  action: 'create' | 'update' | 'delete' | 'approved' | 'sync';
  officialNumber?: string;
  actorName?: string;
  timestamp: string;
}

export interface NetworkControlCallbacks {
  getHeartbeat: () => HeartbeatPayload;
  onStatusChange: (next: Partial<NetworkControlClientState>) => void;
  onCommand: (cmd: AdminCommandEvent) => void;
  onReconnect: () => void;
  onNetworkEvent?: (ev: NetworkAuditLogItem) => void;
  onDataChanged?: (event: DataChangedNotification) => void;
}

export class NetworkControlClient {
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private heartbeatTimer: number | null = null;
  private pingSentAt: number | null = null;
  private latencyMs: number | null = null;
  private retryAttempt = 0;
  private destroyed = false;
  private wasEverConnected = false;
  private callbacks: NetworkControlCallbacks;

  constructor(callbacks: NetworkControlCallbacks) {
    this.callbacks = callbacks;
  }

  start(): void {
    if (this.destroyed) return;
    window.addEventListener('online', this.handleOnline);
    window.addEventListener('offline', this.handleOffline);
    this.connect();
    this.heartbeatTimer = window.setInterval(() => {
      this.sendHeartbeat();
    }, 10_000);
  }

  stop(): void {
    this.destroyed = true;
    window.removeEventListener('online', this.handleOnline);
    window.removeEventListener('offline', this.handleOffline);
    if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer);
    if (this.heartbeatTimer !== null) window.clearInterval(this.heartbeatTimer);
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }

  sendHeartbeatNow(): void {
    this.sendHeartbeat();
  }

  private handleOnline = () => {
    const hb = this.callbacks.getHeartbeat();
    bufferOfflineNetworkEvent({
      userFullName: hb.userFullName,
      kind: 'reconnected',
      severity: 'ok',
      title: 'اتصال شبکه کلاینت برقرار شد',
      detail:
        hb.pendingOfflineOps > 0
          ? `شروع ارسال خودکار ${hb.pendingOfflineOps} عملیات صف آفلاین به سرور.`
          : 'ارتباط زنده آماده دریافت و ارسال اطلاعات است.',
      pendingOps: hb.pendingOfflineOps,
    });
    this.connect();
    this.callbacks.onReconnect();
    void flushBufferedNetworkEvents();
  };

  private handleOffline = () => {
    const hb = this.callbacks.getHeartbeat();
    bufferOfflineNetworkEvent({
      userFullName: hb.userFullName,
      kind: 'disconnected',
      severity: 'warning',
      title: 'ارتباط شبکه کلاینت قطع شد',
      detail: 'عملیات مالی به‌صورت محلی ادامه دارد و پس از اتصال مجدد ارسال خواهد شد.',
      pendingOps: hb.pendingOfflineOps,
    });
    this.callbacks.onStatusChange({
      connected: false,
      transport: 'offline',
    });
  };

  private connect(): void {
    if (this.destroyed) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      this.callbacks.onStatusChange({ connected: false, transport: 'offline' });
      return;
    }
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const token = getMemoryAuthToken();
    const wsUrl = token
      ? `${proto}//${window.location.host}/ws/control?token=${encodeURIComponent(token)}`
      : `${proto}//${window.location.host}/ws/control`;

    try {
      const ws = new WebSocket(wsUrl);
      this.ws = ws;

      ws.onopen = () => {
        if (this.destroyed) {
          ws.close();
          return;
        }
        const reconnected = this.wasEverConnected;
        this.wasEverConnected = true;
        this.retryAttempt = 0;
        this.callbacks.onStatusChange({ connected: true, transport: 'ws' });
        this.sendHello();
        this.sendPing();
        if (reconnected) {
          this.callbacks.onReconnect();
        }
        void flushBufferedNetworkEvents();
      };

      ws.onmessage = (evt) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(evt.data)) as Record<string, unknown>;
        } catch {
          return;
        }
        const type = String(msg.type || '');
        if (type === 'pong') {
          if (this.pingSentAt !== null) {
            this.latencyMs = Math.max(1, Math.round(Date.now() - this.pingSentAt));
            this.pingSentAt = null;
            this.callbacks.onStatusChange({ latencyMs: this.latencyMs });
          }
          return;
        }
        if (type === 'control:ack') {
          this.callbacks.onStatusChange({
            connected: true,
            transport: 'ws',
            stationStatus: (msg.stationStatus as ClientStationStatus) || 'active',
            lockReason: typeof msg.lockReason === 'string' ? msg.lockReason : undefined,
            stations: Array.isArray(msg.stations) ? (msg.stations as ClientStationView[]) : undefined,
            summary: msg.summary as NetworkControlSummary | undefined,
            lastAckAt: new Date().toISOString(),
          });
          if (Array.isArray(msg.queuedCommands)) {
            for (const c of msg.queuedCommands as AdminCommandEvent[]) {
              this.callbacks.onCommand(c);
            }
          }
          return;
        }
        if (type === 'control:stations_updated') {
          this.callbacks.onStatusChange({
            stations: Array.isArray(msg.stations) ? (msg.stations as ClientStationView[]) : undefined,
            summary: msg.summary as NetworkControlSummary | undefined,
          });
          return;
        }
        if (type === 'control:command' && msg.command) {
          this.callbacks.onStatusChange({
            stationStatus: (msg.stationStatus as ClientStationStatus) || undefined,
            lockReason: typeof msg.lockReason === 'string' ? msg.lockReason : undefined,
          });
          this.callbacks.onCommand(msg.command as AdminCommandEvent);
          return;
        }
        if (type === 'control:event' && msg.event) {
          this.callbacks.onNetworkEvent?.(msg.event as NetworkAuditLogItem);
          return;
        }
        if (type === 'data:changed') {
          this.callbacks.onDataChanged?.({
            entityType: String(msg.entityType || 'document'),
            entityId: typeof msg.entityId === 'string' ? msg.entityId : undefined,
            action: (msg.action as DataChangedNotification['action']) || 'sync',
            officialNumber: typeof msg.officialNumber === 'string' ? msg.officialNumber : undefined,
            actorName: typeof msg.actorName === 'string' ? msg.actorName : undefined,
            timestamp: typeof msg.timestamp === 'string' ? msg.timestamp : new Date().toISOString(),
          });
        }
      };

      ws.onerror = () => {
        // Fallback HTTP heartbeat will still report station state
      };

      ws.onclose = () => {
        this.ws = null;
        if (this.destroyed) return;
        this.callbacks.onStatusChange({ connected: false, transport: 'offline' });
        this.scheduleReconnect();
      };
    } catch {
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.destroyed || this.reconnectTimer !== null) return;
    const delay = Math.min(20_000, 1500 * Math.pow(1.6, this.retryAttempt));
    this.retryAttempt += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private sendPing(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.pingSentAt = Date.now();
    try {
      this.ws.send(JSON.stringify({ type: 'ping', ts: this.pingSentAt }));
    } catch {
      // ignore
    }
  }

  private sendHello(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const hb = this.callbacks.getHeartbeat();
    try {
      this.ws.send(
        JSON.stringify({
          type: 'client:hello',
          clientId: getOrCreateClientId(),
          stationName: getClientStationName(),
          ...hb,
          networkLatencyMs: this.latencyMs,
        })
      );
    } catch {
      // ignore
    }
  }

  private sendHeartbeat(): void {
    const hb = this.callbacks.getHeartbeat();
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.sendPing();
      try {
        this.ws.send(
          JSON.stringify({
            type: 'client:heartbeat',
            clientId: getOrCreateClientId(),
            stationName: getClientStationName(),
            ...hb,
            networkLatencyMs: this.latencyMs,
          })
        );
      } catch {
        // ignore
      }
      return;
    }

    // Fallback HTTP heartbeat when WS is unavailable or blocked
    if (typeof navigator !== 'undefined' && navigator.onLine) {
      fetch('/api/network/heartbeat', {
        method: 'POST',
        credentials: 'include',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          clientId: getOrCreateClientId(),
          stationName: getClientStationName(),
          ...hb,
          networkLatencyMs: this.latencyMs,
        }),
      })
        .then(async (r) => {
          if (!r.ok) return;
          const data = (await r.json()) as {
            ok?: boolean;
            stationStatus?: ClientStationStatus;
            lockReason?: string;
            queuedCommands?: AdminCommandEvent[];
            summary?: NetworkControlSummary;
          };
          if (data.ok) {
            this.callbacks.onStatusChange({
              connected: true,
              transport: 'http',
              stationStatus: data.stationStatus || 'active',
              lockReason: data.lockReason,
              summary: data.summary,
              lastAckAt: new Date().toISOString(),
            });
            if (Array.isArray(data.queuedCommands)) {
              for (const cmd of data.queuedCommands) this.callbacks.onCommand(cmd);
            }
          }
        })
        .catch(() => {
          this.callbacks.onStatusChange({ connected: false, transport: 'offline' });
        });
    }
  }
}

export async function fetchNetworkSnapshot(): Promise<{
  ok: boolean;
  stations: ClientStationView[];
  summary: NetworkControlSummary;
  events: NetworkAuditLogItem[];
}> {
  const resp = await fetch('/api/network/stations?limit=250', {
    credentials: 'include',
    headers: getAuthHeaders(),
  });
  if (!resp.ok) {
    throw new Error('خطا در دریافت وضعیت شبکه کلاینت‌ها');
  }
  return (await resp.json()) as {
    ok: boolean;
    stations: ClientStationView[];
    summary: NetworkControlSummary;
    events: NetworkAuditLogItem[];
  };
}

export async function sendAdminStationCommand(input: {
  targetClientId: string;
  command: AdminRemoteCommandType;
  reason?: string;
  message?: string;
  issuedBy: string;
}): Promise<{ ok: boolean; deliveredCount: number; queuedCount: number; error?: string }> {
  const resp = await fetch('/api/network/command', {
    method: 'POST',
    credentials: 'include',
    headers: getAuthHeaders(),
    body: JSON.stringify(input),
  });
  return (await resp.json()) as {
    ok: boolean;
    deliveredCount: number;
    queuedCount: number;
    error?: string;
  };
}

export async function deleteOfflineStation(clientId: string): Promise<{ ok: boolean; error?: string }> {
  const resp = await fetch(`/api/network/stations/${encodeURIComponent(clientId)}`, {
    method: 'DELETE',
    credentials: 'include',
    headers: getAuthHeaders(),
  });
  return (await resp.json()) as { ok: boolean; error?: string };
}
