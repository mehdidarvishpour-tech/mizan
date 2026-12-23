import type { CloudBackupSettings, StoreSettings, StoreState } from '../types/store';

export type BackupDestinationId = 'local' | 'usb' | 'google_drive' | 'dropbox';

export interface BackupHistoryItem {
  id: string;
  destination: BackupDestinationId;
  filename: string;
  sizeBytes: number;
  createdAt: string; // ISO
  locationNote?: string;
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

export function extractStoreStateJson(rawText: string): string {
  const parsed = JSON.parse(rawText) as { app?: string; data?: unknown };
  if (parsed && parsed.app === 'mizan' && parsed.data && typeof parsed.data === 'object') {
    return JSON.stringify(parsed.data);
  }
  return rawText;
}

export function downloadBackupToLocal(filename: string, json: string): void {
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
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
  json: string
): Promise<{ savedDirectly: boolean; filename: string }> {
  const w = window as SavePickerWindow;
  if (typeof w.showSaveFilePicker === 'function') {
    const handle = await w.showSaveFilePicker({
      suggestedName: filename,
      types: [
        {
          description: 'فایل پشتیبان میزان (JSON)',
          accept: { 'application/json': ['.json'] },
        },
      ],
    });
    const writable = await handle.createWritable();
    await writable.write(json);
    await writable.close();
    return { savedDirectly: true, filename: handle.name || filename };
  }
  downloadBackupToLocal(filename, json);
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
          description: 'فایل پشتیبان میزان (JSON)',
          accept: { 'application/json': ['.json'] },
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
