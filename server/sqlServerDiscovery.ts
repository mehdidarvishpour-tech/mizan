import dgram from 'node:dgram';
import net from 'node:net';
import os from 'node:os';

export interface DiscoveredSqlServerInstance {
  /** Formatted server string suitable for connection input, e.g. SERVER\SQLEXPRESS or localhost,1433 */
  serverAddress: string;
  host: string;
  serverName: string;
  instanceName?: string;
  port?: number;
  version?: string;
  isClustered?: boolean;
  source: 'udp_browser' | 'tcp_probe';
}

export interface SqlServerNetworkScanResult {
  ok: boolean;
  isCloudRuntime: boolean;
  servers: DiscoveredSqlServerInstance[];
  note: string;
}

/**
 * Parses a Microsoft SQL Server Resolution Protocol (MC-SQLR) UDP 1434 response payload.
 * Format starts with byte 0x05, 2-byte little-endian length, then semicolon-delimited key/value pairs
 * separated by ';;' between instances.
 */
export function parseSqlBrowserResponse(
  buffer: Buffer,
  fallbackHost = 'localhost'
): DiscoveredSqlServerInstance[] {
  if (!buffer || buffer.length < 4 || buffer[0] !== 0x05) {
    return [];
  }
  const declaredLen = buffer.readUInt16LE(1);
  const end = Math.min(buffer.length, 3 + declaredLen);
  const text = buffer.subarray(3, end).toString('utf8');
  if (!text.trim()) return [];

  const blocks = text.split(';;');
  const results: DiscoveredSqlServerInstance[] = [];
  const seen = new Set<string>();

  for (const block of blocks) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    const tokens = trimmed.split(';');
    const kv: Record<string, string> = {};
    for (let i = 0; i + 1 < tokens.length; i += 2) {
      const k = tokens[i]!.trim().toLowerCase();
      const v = tokens[i + 1]!.trim();
      if (k) kv[k] = v;
    }

    const serverName = kv['servername'] || fallbackHost;
    const instanceName = kv['instancename'] || undefined;
    const tcpRaw = kv['tcp'];
    const parsedPort = tcpRaw && /^\d+$/.test(tcpRaw) ? Number(tcpRaw) : undefined;
    const version = kv['version'] || undefined;
    const isClustered = kv['isclustered']?.toLowerCase() === 'yes';

    const host =
      serverName.toLowerCase() === os.hostname().toLowerCase() ? 'localhost' : fallbackHost || serverName;
    const isDefaultInstance = !instanceName || instanceName.toUpperCase() === 'MSSQLSERVER';
    const serverAddress = isDefaultInstance
      ? parsedPort && parsedPort !== 1433
        ? `${host},${parsedPort}`
        : host
      : parsedPort
        ? `${host}\\${instanceName}`
        : `${host}\\${instanceName}`;

    const key = `${serverAddress.toLowerCase()}|${parsedPort ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);

    results.push({
      serverAddress,
      host,
      serverName,
      instanceName: isDefaultInstance ? undefined : instanceName,
      port: parsedPort ?? (isDefaultInstance ? 1433 : undefined),
      version,
      isClustered,
      source: 'udp_browser',
    });
  }

  return results;
}

function getLocalBroadcastTargets(): string[] {
  const targets = new Set<string>(['127.0.0.1', '255.255.255.255']);
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    if (!list) continue;
    for (const iface of list) {
      if (iface.family !== 'IPv4' || iface.internal || !iface.address || !iface.netmask) continue;
      const ipParts = iface.address.split('.').map(Number);
      const maskParts = iface.netmask.split('.').map(Number);
      if (ipParts.length === 4 && maskParts.length === 4) {
        const bcast = ipParts.map((p, idx) => (p | (~maskParts[idx]! & 0xff)) >>> 0).join('.');
        targets.add(bcast);
      }
    }
  }
  return Array.from(targets);
}

function probeTcpPort(host: string, port: number, timeoutMs = 500): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
    socket.connect(port, host);
  });
}

function scanUdpSqlBrowser(timeoutMs = 1500): Promise<DiscoveredSqlServerInstance[]> {
  return new Promise((resolve) => {
    const found: DiscoveredSqlServerInstance[] = [];
    const seen = new Set<string>();
    let closed = false;

    let socket: dgram.Socket;
    try {
      socket = dgram.createSocket('udp4');
    } catch {
      resolve([]);
      return;
    }

    const finish = () => {
      if (closed) return;
      closed = true;
      try {
        socket.close();
      } catch {
        // ignore close race
      }
      resolve(found);
    };

    const timer = setTimeout(finish, timeoutMs);
    timer.unref?.();

    socket.on('error', () => {
      clearTimeout(timer);
      finish();
    });

    socket.on('message', (msg, rinfo) => {
      const parsed = parseSqlBrowserResponse(msg, rinfo.address === '127.0.0.1' ? 'localhost' : rinfo.address);
      for (const item of parsed) {
        const k = `${item.serverAddress.toLowerCase()}|${item.port ?? ''}`;
        if (!seen.has(k)) {
          seen.add(k);
          found.push(item);
        }
      }
    });

    socket.bind(0, () => {
      try {
        socket.setBroadcast(true);
      } catch {
        // continue with unicast loopback
      }
      // Official MC-SQLR CLNT_BCAST_EX packet = single byte 0x02
      const payload = Buffer.from([0x02]);
      const targets = getLocalBroadcastTargets();
      for (const target of targets) {
        try {
          socket.send(payload, 0, payload.length, 1434, target);
        } catch {
          // ignore unreachable interface
        }
      }
    });
  });
}

/**
 * Discovers SQL Server instances reachable from the backend server via:
 *   1. MC-SQLR UDP 1434 SQL Server Browser broadcast & loopback
 *   2. Fast TCP port 1433 probe on loopback (catches default instances even if Browser service is stopped)
 */
export async function discoverSqlServersOnNetwork(options?: {
  timeoutMs?: number;
}): Promise<SqlServerNetworkScanResult> {
  const timeoutMs = options?.timeoutMs ?? 1500;
  const isCloudRuntime =
    process.platform !== 'win32' &&
    Boolean(process.env['K_SERVICE'] || process.env['CLOUD_RUN_JOB'] || process.env['APP_URL']?.includes('run.app'));

  const [udpResults, localTcpOpen] = await Promise.all([
    scanUdpSqlBrowser(timeoutMs),
    probeTcpPort('127.0.0.1', 1433, 500),
  ]);

  const servers = [...udpResults];
  const hasLocalDefault = servers.some(
    (s) =>
      (s.host === 'localhost' || s.host === '127.0.0.1') &&
      (!s.instanceName || s.port === 1433)
  );
  if (localTcpOpen && !hasLocalDefault) {
    servers.unshift({
      serverAddress: 'localhost',
      host: 'localhost',
      serverName: os.hostname() || 'localhost',
      port: 1433,
      source: 'tcp_probe',
    });
  }

  let note: string;
  if (servers.length > 0) {
    note = `${servers.length} سرور/Instance فعال شناسایی شد. روی یکی از موارد بزنید تا آدرس آن در فرم قرار گیرد.`;
  } else if (isCloudRuntime) {
    note =
      'این برنامه هم‌اکنون در پیش‌نمایش ابری اجرا می‌شود و دسترسی مستقیم به شبکه محلی کامپیوتر شما برای شناسایی .\\SQLEXPRESS ندارد. در نسخه ویندوز یا سرور داخلی تمام سرورهای SQL شبکه به‌طور خودکار شناسایی می‌شوند؛ در این محیط می‌توانید آدرس IP یا دامنه عمومی سرور SQL را مستقیم وارد کنید.';
  } else {
    note =
      'سرور SQL فعالی در شبکه محلی شناسایی نشد. سرویس SQL Server و SQL Server Browser را بررسی کنید یا آدرس سرور را مستقیم وارد نمایید.';
  }

  return {
    ok: true,
    isCloudRuntime,
    servers,
    note,
  };
}
