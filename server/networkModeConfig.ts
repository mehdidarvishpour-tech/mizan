import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolveMizanConfigDir } from './sqlConfigStore.ts';

const execFileAsync = promisify(execFile);

export type MizanEdition = 'server' | 'client';

export interface NetworkModeConfig {
  edition: MizanEdition;
  networkEnabled: boolean;
  listenHost: string;
  port: number;
  httpsEnabled: boolean;
  tlsCertPath?: string;
  tlsKeyPath?: string;
  serverUrl?: string;
  updatedAt: string;
}

const NETWORK_CONFIG_FILENAME = 'network-config.json';

export function getNetworkConfigPath(customDir?: string): string {
  return path.join(resolveMizanConfigDir(customDir), NETWORK_CONFIG_FILENAME);
}

export function getDefaultNetworkModeConfig(): NetworkModeConfig {
  return {
    edition: 'server',
    networkEnabled: false,
    listenHost: '127.0.0.1',
    port: Number(process.env['PORT'] || 3000),
    httpsEnabled: false,
    updatedAt: new Date().toISOString(),
  };
}

export function loadNetworkModeConfig(customDir?: string): NetworkModeConfig {
  const filePath = getNetworkConfigPath(customDir);
  if (!fs.existsSync(filePath)) {
    return getDefaultNetworkModeConfig();
  }
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<NetworkModeConfig>;
    const edition: MizanEdition = raw.edition === 'client' ? 'client' : 'server';
    const networkEnabled = Boolean(raw.networkEnabled);
    const listenHost =
      typeof raw.listenHost === 'string' && raw.listenHost.trim()
        ? raw.listenHost.trim()
        : networkEnabled
          ? '0.0.0.0'
          : '127.0.0.1';
    const port =
      Number.isInteger(Number(raw.port)) && Number(raw.port) >= 1 && Number(raw.port) <= 65535
        ? Number(raw.port)
        : Number(process.env['PORT'] || 3000);
    return {
      edition,
      networkEnabled,
      listenHost,
      port,
      httpsEnabled: Boolean(raw.httpsEnabled),
      tlsCertPath: typeof raw.tlsCertPath === 'string' ? raw.tlsCertPath : undefined,
      tlsKeyPath: typeof raw.tlsKeyPath === 'string' ? raw.tlsKeyPath : undefined,
      serverUrl: typeof raw.serverUrl === 'string' ? raw.serverUrl.trim() : undefined,
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
    };
  } catch {
    return getDefaultNetworkModeConfig();
  }
}

function isConfinedPath(candidate: string, baseDir: string): boolean {
  const resolvedBase = path.resolve(baseDir);
  const resolvedCandidate = path.resolve(candidate);
  return resolvedCandidate.startsWith(resolvedBase + path.sep);
}

export function saveNetworkModeConfig(
  patch: Partial<NetworkModeConfig>,
  customDir?: string
): NetworkModeConfig {
  const configDir = resolveMizanConfigDir(customDir);
  fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
  const prev = loadNetworkModeConfig(customDir);

  const edition: MizanEdition =
    patch.edition === 'client' ? 'client' : patch.edition === 'server' ? 'server' : prev.edition;
  const networkEnabled =
    patch.networkEnabled !== undefined ? Boolean(patch.networkEnabled) : prev.networkEnabled;
  const httpsEnabled =
    patch.httpsEnabled !== undefined ? Boolean(patch.httpsEnabled) : prev.httpsEnabled;
  const listenHost =
    edition === 'client'
      ? '127.0.0.1'
      : networkEnabled
        ? (patch.listenHost?.trim() || '0.0.0.0')
        : '127.0.0.1';
  const port =
    patch.port !== undefined && Number.isInteger(Number(patch.port)) && Number(patch.port) >= 1 && Number(patch.port) <= 65535
      ? Number(patch.port)
      : prev.port;

  let tlsCertPath = prev.tlsCertPath;
  let tlsKeyPath = prev.tlsKeyPath;
  if (patch.tlsCertPath && isConfinedPath(patch.tlsCertPath, configDir)) {
    tlsCertPath = path.resolve(patch.tlsCertPath);
  }
  if (patch.tlsKeyPath && isConfinedPath(patch.tlsKeyPath, configDir)) {
    tlsKeyPath = path.resolve(patch.tlsKeyPath);
  }

  let serverUrl = prev.serverUrl;
  if (patch.serverUrl !== undefined) {
    const clean = patch.serverUrl.trim();
    if (!clean) {
      serverUrl = undefined;
    } else {
      const parsed = new URL(clean);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new Error('آدرس سرور باید با https:// یا http:// شروع شود.');
      }
      serverUrl = parsed.origin;
    }
  }

  const next: NetworkModeConfig = {
    edition,
    networkEnabled,
    listenHost,
    port,
    httpsEnabled,
    tlsCertPath,
    tlsKeyPath,
    serverUrl,
    updatedAt: new Date().toISOString(),
  };

  const filePath = path.join(configDir, NETWORK_CONFIG_FILENAME);
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
  return next;
}

export async function generateLocalTlsCertificate(options?: {
  customDir?: string;
  commonName?: string;
  extraSanIps?: string[];
  extraSanDns?: string[];
}): Promise<{ certPath: string; keyPath: string; validDays: number; subject: string }> {
  const configDir = resolveMizanConfigDir(options?.customDir);
  const tlsDir = path.join(configDir, 'tls');
  fs.mkdirSync(tlsDir, { recursive: true, mode: 0o700 });

  const certPath = path.join(tlsDir, 'mizan-local.crt');
  const keyPath = path.join(tlsDir, 'mizan-local.key');
  const rawCn = (options?.commonName || 'mizan.local').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 64) || 'mizan.local';

  const sanParts = new Set<string>(['DNS:localhost', `DNS:${rawCn}`, 'IP:127.0.0.1']);
  for (const ip of options?.extraSanIps ?? []) {
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip.trim())) {
      sanParts.add(`IP:${ip.trim()}`);
    }
  }
  for (const dns of options?.extraSanDns ?? []) {
    const clean = dns.trim();
    if (/^[A-Za-z0-9.-]+$/.test(clean)) {
      sanParts.add(`DNS:${clean}`);
    }
  }

  const validDays = 825;
  await execFileAsync('openssl', [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-sha256',
    '-nodes',
    '-keyout',
    keyPath,
    '-out',
    certPath,
    '-days',
    String(validDays),
    '-subj',
    `/CN=${rawCn}/O=Mizan Accounting/C=IR`,
    '-addext',
    `subjectAltName=${Array.from(sanParts).join(',')}`,
  ]);

  try {
    fs.chmodSync(keyPath, 0o600);
    fs.chmodSync(certPath, 0o644);
  } catch {
    // Windows ACLs handle permissions differently
  }

  saveNetworkModeConfig(
    {
      httpsEnabled: true,
      tlsCertPath: certPath,
      tlsKeyPath: keyPath,
    },
    options?.customDir
  );

  return {
    certPath,
    keyPath,
    validDays,
    subject: `/CN=${rawCn}`,
  };
}

export function loadTlsCredentialsIfAvailable(
  cfg: NetworkModeConfig,
  customDir?: string
): { cert: Buffer; key: Buffer } | null {
  if (!cfg.httpsEnabled || !cfg.tlsCertPath || !cfg.tlsKeyPath) return null;
  const configDir = resolveMizanConfigDir(customDir);
  if (!isConfinedPath(cfg.tlsCertPath, configDir) || !isConfinedPath(cfg.tlsKeyPath, configDir)) {
    return null;
  }
  if (!fs.existsSync(cfg.tlsCertPath) || !fs.existsSync(cfg.tlsKeyPath)) {
    return null;
  }
  return {
    cert: fs.readFileSync(cfg.tlsCertPath),
    key: fs.readFileSync(cfg.tlsKeyPath),
  };
}
