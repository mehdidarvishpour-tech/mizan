export const DEFAULT_MIZAN_DATA_FOLDER = 'MizanData';

export interface FixedDriveInfo {
  /** Drive root or letter, e.g. 'C:', 'C:\', 'D:' */
  drive: string;
  /** Free space in MB (optional) */
  freeSpaceMb?: number;
}

export interface DatabaseStorageInfo {
  storageDirectory: string | null;
  dataFilePath: string | null;
  logFilePath: string | null;
  driveLetter: string | null;
  isNonSystemDrive: boolean;
  message: string;
}

const SAFE_WIN_DIR_RE = /^[A-Za-z]:\\(?:[^<>:"/|?*\u0000-\u001f\\]+\\)*[^<>:"/|?*\u0000-\u001f\\]*$/;
const SAFE_SQL_DB_NAME_RE = /^[A-Za-z][A-Za-z0-9_]{0,62}$/;

/**
 * Extracts normalized uppercase drive letter (e.g. 'D') from a Windows path like 'D:\MizanData\db.mdf'.
 */
export function extractWindowsDriveLetter(filePath?: string | null): string | null {
  if (!filePath) return null;
  const match = String(filePath).trim().match(/^([A-Za-z]):[\\/]/);
  return match ? match[1]!.toUpperCase() : null;
}

/**
 * Validates and normalizes an optional custom Windows folder path for SQL Server data files.
 * Rejects path traversal, quotes, semicolons, control characters, and malformed paths.
 */
export function validateCustomDataDirectory(
  raw?: string | null
): { ok: true; path: string } | { ok: false; error: string } {
  const trimmed = String(raw ?? '').trim().replace(/\//g, '\\');
  if (!trimmed) {
    return { ok: false, error: 'مسیر ذخیره دیتابیس خالی است.' };
  }
  if (trimmed.length > 200) {
    return { ok: false, error: 'مسیر ذخیره دیتابیس بیش از حد طولانی است.' };
  }
  if (trimmed.includes('..') || trimmed.includes("'") || trimmed.includes(';') || trimmed.includes('--')) {
    return { ok: false, error: 'مسیر ذخیره دیتابیس شامل کاراکتر غیرمجاز است.' };
  }
  if (!SAFE_WIN_DIR_RE.test(trimmed)) {
    return {
      ok: false,
      error: 'فرمت مسیر ذخیره دیتابیس نامعتبر است (مثال صحیح: D:\\MizanData).',
    };
  }
  const normalized = trimmed.length > 3 ? trimmed.replace(/\\+$/, '') : trimmed;
  return { ok: true, path: normalized };
}

/**
 * Selects the safest default storage directory on the SQL Server host:
 * prefers the first non-C: fixed drive with the most free space (e.g. D:\MizanData).
 * Falls back to C:\MizanData (or instanceDefaultPath) ONLY when no non-C: drive exists.
 */
export function selectPreferredDataDirectory(
  drives: FixedDriveInfo[],
  options?: {
    folderName?: string;
    instanceDefaultDataPath?: string | null;
    customDirectory?: string | null;
  }
): {
  directory: string | null;
  driveLetter: string | null;
  isNonSystemDrive: boolean;
  reason: 'custom' | 'non_system_drive' | 'system_drive_fallback' | 'server_default';
} {
  const folder = options?.folderName || DEFAULT_MIZAN_DATA_FOLDER;

  if (options?.customDirectory && options.customDirectory.trim()) {
    const validated = validateCustomDataDirectory(options.customDirectory);
    if (validated.ok) {
      const letter = extractWindowsDriveLetter(validated.path + '\\');
      return {
        directory: validated.path,
        driveLetter: letter,
        isNonSystemDrive: Boolean(letter && letter !== 'C'),
        reason: 'custom',
      };
    }
  }

  const normalizedDrives = drives
    .map((d) => ({
      letter: extractWindowsDriveLetter(d.drive.endsWith('\\') ? d.drive : `${d.drive.replace(/:?$/, ':')}\\`),
      freeSpaceMb: typeof d.freeSpaceMb === 'number' && Number.isFinite(d.freeSpaceMb) ? d.freeSpaceMb : 0,
    }))
    .filter((d): d is { letter: string; freeSpaceMb: number } => Boolean(d.letter));

  // Prefer any non-C: fixed drive, choosing the one with the most free space (tie-broken alphabetically)
  const nonSystemDrives = normalizedDrives
    .filter((d) => d.letter !== 'C')
    .sort((a, b) => {
      if (b.freeSpaceMb !== a.freeSpaceMb) return b.freeSpaceMb - a.freeSpaceMb;
      return a.letter.localeCompare(b.letter);
    });

  if (nonSystemDrives.length > 0) {
    const picked = nonSystemDrives[0]!;
    return {
      directory: `${picked.letter}:\\${folder}`,
      driveLetter: picked.letter,
      isNonSystemDrive: true,
      reason: 'non_system_drive',
    };
  }

  // Fallback when SQL Server only has drive C:
  const defaultPath = options?.instanceDefaultDataPath?.trim();
  if (defaultPath) {
    const cleanDefault = defaultPath.replace(/[\\/]+$/, '');
    const letter = extractWindowsDriveLetter(`${cleanDefault}\\`);
    return {
      directory: cleanDefault,
      driveLetter: letter,
      isNonSystemDrive: Boolean(letter && letter !== 'C'),
      reason: letter && letter !== 'C' ? 'non_system_drive' : 'system_drive_fallback',
    };
  }

  if (normalizedDrives.some((d) => d.letter === 'C')) {
    return {
      directory: `C:\\${folder}`,
      driveLetter: 'C',
      isNonSystemDrive: false,
      reason: 'system_drive_fallback',
    };
  }

  return {
    directory: null,
    driveLetter: null,
    isNonSystemDrive: false,
    reason: 'server_default',
  };
}

function escapeSqlLiteral(val: string): string {
  return val.replace(/'/g, "''");
}

/**
 * Builds a safe SQL Server CREATE DATABASE statement placing .mdf and .ldf in the chosen directory.
 */
export function buildCreateDatabaseSql(
  databaseName: string,
  dataDirectory?: string | null
): { sqlText: string; dataFilePath: string | null; logFilePath: string | null } {
  if (!SAFE_SQL_DB_NAME_RE.test(databaseName)) {
    throw new Error('نام دیتابیس برای ساخت در SQL Server نامعتبر است.');
  }
  if (!dataDirectory) {
    return {
      sqlText: `CREATE DATABASE [${databaseName}];`,
      dataFilePath: null,
      logFilePath: null,
    };
  }
  const validated = validateCustomDataDirectory(dataDirectory);
  if (!validated.ok) {
    throw new Error(validated.error);
  }
  const dir = validated.path;
  const dataFilePath = `${dir}\\${databaseName}.mdf`;
  const logFilePath = `${dir}\\${databaseName}_log.ldf`;

  const sqlText = `CREATE DATABASE [${databaseName}]
ON PRIMARY (
  NAME = N'${escapeSqlLiteral(databaseName)}',
  FILENAME = N'${escapeSqlLiteral(dataFilePath)}'
)
LOG ON (
  NAME = N'${escapeSqlLiteral(`${databaseName}_log`)}',
  FILENAME = N'${escapeSqlLiteral(logFilePath)}'
);`;

  return { sqlText, dataFilePath, logFilePath };
}

/**
 * Builds a clear, user-friendly Persian message describing where the database files are stored.
 */
export function buildStorageLocationMessage(
  dataFilePath: string | null,
  createdDatabase: boolean,
  fallbackReason?: 'custom' | 'non_system_drive' | 'system_drive_fallback' | 'server_default'
): DatabaseStorageInfo {
  const driveLetter = extractWindowsDriveLetter(dataFilePath);
  const isNonSystemDrive = Boolean(driveLetter && driveLetter !== 'C');
  let storageDirectory: string | null = null;
  if (dataFilePath) {
    const lastSep = Math.max(dataFilePath.lastIndexOf('\\'), dataFilePath.lastIndexOf('/'));
    storageDirectory = lastSep > 0 ? dataFilePath.slice(0, lastSep) : dataFilePath;
  }

  const verb = createdDatabase ? 'ایجاد و ذخیره شد' : 'ذخیره شده است';

  if (dataFilePath && isNonSystemDrive) {
    return {
      storageDirectory,
      dataFilePath,
      logFilePath: null,
      driveLetter,
      isNonSystemDrive: true,
      message: `دیتابیس با موفقیت در درایو غیر از ویندوز (${driveLetter}:) ${verb}: ${dataFilePath}`,
    };
  }
  if (dataFilePath && driveLetter === 'C') {
    const why =
      fallbackReason === 'system_drive_fallback'
        ? 'چون درایو دیگری غیر از C: روی سرور SQL پیدا نشد، '
        : '';
    return {
      storageDirectory,
      dataFilePath,
      logFilePath: null,
      driveLetter: 'C',
      isNonSystemDrive: false,
      message: `توجه: ${why}دیتابیس روی درایو ویندوز (C:) ${verb}: ${dataFilePath}. برای امنیت بیشتر، پشتیبان‌گیری منظم یا انتقال به درایو دیگر توصیه می‌شود.`,
    };
  }
  if (dataFilePath) {
    return {
      storageDirectory,
      dataFilePath,
      logFilePath: null,
      driveLetter,
      isNonSystemDrive: false,
      message: `محل ذخیره فایل دیتابیس: ${dataFilePath}`,
    };
  }
  return {
    storageDirectory: null,
    dataFilePath: null,
    logFilePath: null,
    driveLetter: null,
    isNonSystemDrive: false,
    message: 'دیتابیس در مسیر پیش‌فرض سرور SQL ایجاد و متصل شد.',
  };
}
