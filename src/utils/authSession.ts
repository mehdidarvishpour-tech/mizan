export type AuthMethod = 'local';

export interface ActiveAuthSession {
  userId: string;
  authMethod: AuthMethod;
  signedInAt: string;
}

interface StoredCredential {
  saltHex: string;
  hashHex: string;
  updatedAt: string;
}

const SESSION_KEY = 'mizan_active_session_v1';
const CREDENTIALS_KEY = 'mizan_user_credentials_v1';

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function deriveSaltedHash(password: string, saltHex: string): Promise<string> {
  const data = new TextEncoder().encode(`${saltHex}:${password}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

function loadCredentialMap(): Record<string, StoredCredential> {
  try {
    const raw = localStorage.getItem(CREDENTIALS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, StoredCredential>) : {};
  } catch {
    return {};
  }
}

function saveCredentialMap(map: Record<string, StoredCredential>): void {
  localStorage.setItem(CREDENTIALS_KEY, JSON.stringify(map));
}

export function hasUserPassword(userId: string): boolean {
  const map = loadCredentialMap();
  return Boolean(map[userId]?.hashHex);
}

export async function setUserPassword(userId: string, password: string): Promise<void> {
  const saltBytes = crypto.getRandomValues(new Uint8Array(16));
  const saltHex = bytesToHex(saltBytes);
  const hashHex = await deriveSaltedHash(password, saltHex);
  const map = loadCredentialMap();
  map[userId] = {
    saltHex,
    hashHex,
    updatedAt: new Date().toISOString(),
  };
  saveCredentialMap(map);
}

export function clearUserPassword(userId: string): void {
  const map = loadCredentialMap();
  if (userId in map) {
    delete map[userId];
    saveCredentialMap(map);
  }
}

export async function verifyUserPassword(userId: string, password: string): Promise<boolean> {
  const map = loadCredentialMap();
  const entry = map[userId];
  if (!entry) return false;
  const candidate = await deriveSaltedHash(password, entry.saltHex);
  if (candidate.length !== entry.hashHex.length) return false;
  let diff = 0;
  for (let i = 0; i < candidate.length; i += 1) {
    diff |= candidate.charCodeAt(i) ^ entry.hashHex.charCodeAt(i);
  }
  return diff === 0;
}

export function loadActiveSession(): ActiveAuthSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveAuthSession>;
    if (!parsed || !parsed.userId || parsed.authMethod !== 'local') {
      localStorage.removeItem(SESSION_KEY);
      return null;
    }
    return {
      userId: parsed.userId,
      authMethod: 'local',
      signedInAt: parsed.signedInAt || new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function saveActiveSession(session: ActiveAuthSession): void {
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage quota issues
  }
}

export function clearActiveSession(): void {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    // Ignore
  }
}
