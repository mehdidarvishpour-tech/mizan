import type { CloudBackupSettings, StoreSettings, StoreState } from '../types/store';
import {
  SQL_COLLECTION_TABLES,
  SQL_ENGINE_DEFAULTS,
  SQL_SINGLETON_KEYS,
  type SqlEngine,
  generateFullSqlScript,
} from '../../shared/sqlSchema';

export type BackupDestinationId = 'local' | 'usb' | 'google_drive' | 'dropbox';
export type BackupFileFormat = 'json' | 'sql';

export interface BackupHistoryItem {
  id: string;
  destination: BackupDestinationId;
  filename: string;
  sizeBytes: number;
  createdAt: string; // ISO
  locationNote?: string;
  format?: BackupFileFormat;
}

export const DEFAULT_BACKUP_SETTINGS: CloudBackupSettings = {
  backupFilePrefix: 'mizan-backup',
  googleDriveEnabled: false,
  googleDriveFolderName: 'MizanBackups',
  googleDriveAccountHint: '',
  dropboxEnabled: false,
  dropboxFolderPath: '/MizanBackups',
  dropboxAccountHint: '',
};

export function sanitizeBackupPrefix(raw?: string): string {
  const cleaned = (raw ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  return cleaned || 'mizan-backup';
}

export function sanitizeDriveFolderName(raw?: string): string {
  return (raw ?? '')
    .trim()
    .replace(/[\\/:*?"<>|]/g, '')
    .slice(0, 64);
}

export function sanitizeDropboxFolderPath(raw?: string): string {
  const segments = (raw ?? '')
    .split('/')
    .map((seg) =>
      seg
        .trim()
        .replace(/[^a-zA-Z0-9._\-\u0600-\u06FF ]/g, '')
        .replace(/^\.+$/, '')
        .trim()
        .slice(0, 50)
    )
    .filter(Boolean)
    .slice(0, 5);
  return segments.length > 0 ? `/${segments.join('/')}` : '/MizanBackups';
}

export function resolveBackupSettings(settings?: StoreSettings): CloudBackupSettings {
  const current = settings?.backupSettings;
  return {
    backupFilePrefix: current?.backupFilePrefix ?? DEFAULT_BACKUP_SETTINGS.backupFilePrefix,
    googleDriveEnabled: Boolean(current?.googleDriveEnabled),
    googleDriveFolderName:
      current?.googleDriveFolderName ?? DEFAULT_BACKUP_SETTINGS.googleDriveFolderName,
    googleDriveAccountHint: current?.googleDriveAccountHint ?? '',
    dropboxEnabled: Boolean(current?.dropboxEnabled),
    dropboxFolderPath:
      current?.dropboxFolderPath ?? DEFAULT_BACKUP_SETTINGS.dropboxFolderPath,
    dropboxAccountHint: current?.dropboxAccountHint ?? '',
  };
}

const HISTORY_KEY = 'mizan_backup_history_v1';

export function buildBackupFilename(prefix?: string): string {
  const safePrefix = sanitizeBackupPrefix(prefix);
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${safePrefix}-${y}-${m}-${d}_${hh}-${mm}.json`;
}

export function serializeStoreBackup(
  state: StoreState,
  prefix?: string
): {
  filename: string;
  json: string;
  sizeBytes: number;
} {
  const effectivePrefix = prefix ?? state.settings?.backupSettings?.backupFilePrefix;
  const filename = buildBackupFilename(effectivePrefix);
  const payload = {
    app: 'mizan',
    schemaVersion: 2,
    exportedAt: new Date().toISOString(),
    data: state,
  };
  const json = JSON.stringify(payload, null, 2);
  const sizeBytes = new Blob([json]).size;
  return { filename, json, sizeBytes };
}

export function buildSqlBackupFilename(prefix?: string, engine: SqlEngine = 'mssql'): string {
  const safePrefix = sanitizeBackupPrefix(prefix);
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${safePrefix}-${engine}-${y}-${m}-${d}_${hh}-${mm}.sql`;
}

export function serializeStoreSqlBackup(
  state: StoreState,
  engine: SqlEngine = 'mssql',
  dbName?: string,
  prefix?: string
): {
  filename: string;
  sql: string;
  sizeBytes: number;
} {
  const effectivePrefix = prefix ?? state.settings?.backupSettings?.backupFilePrefix;
  const filename = buildSqlBackupFilename(effectivePrefix, engine);
  const targetDb = dbName?.trim() || SQL_ENGINE_DEFAULTS[engine].defaultDb;
  const sqlBody = generateFullSqlScript(engine, targetDb, {
    includeData: true,
    dataSnapshot: state as unknown as Partial<
      Record<(typeof SQL_COLLECTION_TABLES)[number]['collectionKey'], unknown>
    >,
  });
  const sql = '\uFEFF' + sqlBody;
  const sizeBytes = new Blob([sql]).size;
  return { filename, sql, sizeBytes };
}

function parseSqlQuotedStringsFromLine(line: string, isMysqlStyle: boolean): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < line.length) {
    if (line[i] === "'") {
      let buf = '';
      i += 1;
      while (i < line.length) {
        const ch = line[i];
        if (isMysqlStyle && ch === '\\' && i + 1 < line.length) {
          buf += line[i + 1];
          i += 2;
          continue;
        }
        if (ch === "'") {
          if (line[i + 1] === "'") {
            buf += "'";
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        buf += ch;
        i += 1;
      }
      out.push(buf);
    } else {
      i += 1;
    }
  }
  return out;
}

export function extractStoreStateFromSqlDump(rawSql: string): string {
  const text = rawSql.replace(/^\uFEFF/, '');
  const isMysqlStyle = /ON DUPLICATE KEY UPDATE/i.test(text);
  const tableToCol = new Map<string, string>(
    SQL_COLLECTION_TABLES.map((t) => [t.tableName.toLowerCase(), t.collectionKey])
  );
  const restored: Record<string, unknown> = {};
  for (const def of SQL_COLLECTION_TABLES) {
    if (!SQL_SINGLETON_KEYS.has(def.collectionKey)) {
      restored[def.collectionKey] = [];
    }
  }

  let foundRecords = 0;
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let tableMatch: RegExpMatchArray | null = null;
    if (/^MERGE\s+/i.test(trimmed)) {
      tableMatch = trimmed.match(/\[dbo\]\.\[([a-z0-9_]+)\]/i);
    } else if (/^INSERT\s+INTO\s+/i.test(trimmed)) {
      tableMatch = trimmed.match(/^INSERT\s+INTO\s+["`]?([a-z0-9_]+)["`]?/i);
    }
    if (!tableMatch) continue;
    const colKey = tableToCol.get(tableMatch[1].toLowerCase());
    if (!colKey) continue;

    const literals = parseSqlQuotedStringsFromLine(trimmed, isMysqlStyle);
    let parsedObj: Record<string, unknown> | null = null;
    // Try literals starting from the last (VALUES payload) or matching JSON object
    for (let idx = literals.length - 1; idx >= 0; idx -= 1) {
      const candidate = literals[idx].trim();
      if (!candidate.startsWith('{') || !candidate.endsWith('}')) continue;
      try {
        const obj = JSON.parse(candidate) as Record<string, unknown>;
        if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
          parsedObj = obj;
          break;
        }
      } catch {
        // continue checking earlier literal
      }
    }
    if (!parsedObj) continue;

    if (SQL_SINGLETON_KEYS.has(colKey)) {
      restored[colKey] = parsedObj;
    } else {
      const arr = restored[colKey] as unknown[];
      arr.push(parsedObj);
    }
    foundRecords += 1;
  }

  if (foundRecords === 0) {
    throw new Error('هیچ رکورد قابل بازیابی میزان در فایل SQL یافت نشد.');
  }
  return JSON.stringify(restored);
}

export function extractStoreStateJson(rawText: string): string {
  const cleaned = rawText.replace(/^\uFEFF/, '').trim();
  if (
    /^--/.test(cleaned) ||
    /^(CREATE|IF NOT EXISTS|INSERT|MERGE|USE)\b/i.test(cleaned)
  ) {
    return extractStoreStateFromSqlDump(cleaned);
  }
  const parsed = JSON.parse(cleaned) as { app?: string; data?: unknown };
  if (parsed && parsed.app === 'mizan' && parsed.data && typeof parsed.data === 'object') {
    return JSON.stringify(parsed.data);
  }
  return cleaned;
}

export function downloadBackupToLocal(
  filename: string,
  content: string,
  format: BackupFileFormat = 'json'
): void {
  const mime =
    format === 'sql'
      ? 'application/sql;charset=utf-8'
      : 'application/json;charset=utf-8';
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

interface SavePickerWindow extends Window {
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: { description: string; accept: Record<string, string[]> }[];
  }) => Promise<{
    name: string;
    createWritable: () => Promise<{
      write: (data: string) => Promise<void>;
      close: () => Promise<void>;
    }>;
  }>;
  showOpenFilePicker?: (options?: {
    multiple?: boolean;
    types?: { description: string; accept: Record<string, string[]> }[];
  }) => Promise<
    {
      name: string;
      getFile: () => Promise<File>;
    }[]
  >;
}

export function supportsUsbDirectPicker(): boolean {
  return typeof (window as SavePickerWindow).showSaveFilePicker === 'function';
}

export async function saveBackupToUsbOrPicker(
  filename: string,
  content: string,
  format: BackupFileFormat = 'json'
): Promise<{ savedDirectly: boolean; filename: string }> {
  const w = window as SavePickerWindow;
  if (typeof w.showSaveFilePicker === 'function') {
    const handle = await w.showSaveFilePicker({
      suggestedName: filename,
      types:
        format === 'sql'
          ? [
              {
                description: 'فایل پشتیبان میزان (SQL)',
                accept: { 'application/sql': ['.sql'], 'text/plain': ['.sql'] },
              },
            ]
          : [
              {
                description: 'فایل پشتیبان میزان (JSON)',
                accept: { 'application/json': ['.json'] },
              },
            ],
    });
    const writable = await handle.createWritable();
    await writable.write(content);
    await writable.close();
    return { savedDirectly: true, filename: handle.name || filename };
  }
  downloadBackupToLocal(filename, content, format);
  return { savedDirectly: false, filename };
}

export async function openBackupFromUsbOrPicker(): Promise<{
  filename: string;
  content: string;
} | null> {
  const w = window as SavePickerWindow;
  if (typeof w.showOpenFilePicker === 'function') {
    const handles = await w.showOpenFilePicker({
      multiple: false,
      types: [
        {
          description: 'فایل پشتیبان میزان (JSON یا SQL)',
          accept: {
            'application/json': ['.json'],
            'application/sql': ['.sql'],
            'text/plain': ['.sql'],
          },
        },
      ],
    });
    const first = handles[0];
    if (!first) return null;
    const file = await first.getFile();
    return { filename: file.name, content: await file.text() };
  }
  return null;
}

export function loadBackupHistory(): BackupHistoryItem[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function recordBackupHistory(
  entry: Omit<BackupHistoryItem, 'id' | 'createdAt'>
): BackupHistoryItem[] {
  const current = loadBackupHistory();
  const nextItem: BackupHistoryItem = {
    ...entry,
    id: `bk_${Date.now()}`,
    createdAt: new Date().toISOString(),
  };
  const updated = [nextItem, ...current].slice(0, 12);
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(updated));
  } catch {
    // Ignore quota errors
  }
  return updated;
}

export function formatBytesReadable(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '۰ بایت';
  if (bytes < 1024) return `${bytes} بایت`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} کیلوبایت`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} مگابایت`;
}
