export const DEFAULT_MIZAN_DATA_FOLDER = 'MizanData';

export const SYSTEM_DRIVE_FORBIDDEN_ERROR =
  'ایجاد یا ذخیره بانک اطلاعاتی و فایل پشتیبان در درایو ویندوز (C:) مجاز نیست. لطفاً روی درایو نصب نرم‌افزار (غیر از C:) یا یک درایو دیگر مانند D:\\MizanData قرار داده شود.';

export type StorageSelectionReason =
  | 'custom'
  | 'app_drive'
  | 'non_system_drive'
  | 'blocked_system_drive'
  | 'system_drive_fallback'
  | 'server_default';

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
 * Returns the uppercase drive letter where the application itself is running (Windows only),
 * e.g. 'D' if running from 'D:\MizanApp'. Returns null on Linux/POSIX hosts.
 */
export function getAppInstallDriveLetter(): string | null {
  try {
    return extractWindowsDriveLetter(process.cwd());
  } catch {
    return null;
  }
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
 * Strictly validates a Windows storage directory and forbids placing databases or backups on drive C:.
 */
export function validateNonSystemWindowsDirectory(
  raw?: string | null
): { ok: true; path: string; driveLetter: string } | { ok: false; error: string } {
  const basic = validateCustomDataDirectory(raw);
  if (!basic.ok) return basic;
  const letter = extractWindowsDriveLetter(`${basic.path}\\`);
  if (!letter || letter === 'C') {
    return { ok: false, error: SYSTEM_DRIVE_FORBIDDEN_ERROR };
  }
  return { ok: true, path: basic.path, driveLetter: letter };
}

/**
 * Selects the safest storage directory on the SQL Server host:
 * 1) Explicit custom non-C: directory (C: is strictly forbidden)
 * 2) Software's own install drive when it is NOT C: (e.g. D:\MizanData)
 * 3) First other non-C: fixed drive with the most free space
 * Never falls back to drive C:.
 */
export function selectPreferredDataDirectory(
  drives: FixedDriveInfo[],
  options?: {
    folderName?: string;
    instanceDefaultDataPath?: string | null;
    customDirectory?: string | null;
    appDriveLetter?: string | null;
  }
): {
  directory: string | null;
  driveLetter: string | null;
  isNonSystemDrive: boolean;
  reason: StorageSelectionReason;
  error?: string;
} {
  const folder = options?.folderName || DEFAULT_MIZAN_DATA_FOLDER;
  const appDrive = (options?.appDriveLetter ?? getAppInstallDriveLetter())?.toUpperCase() || null;

  if (options?.customDirectory && options.customDirectory.trim()) {
    const validated = validateNonSystemWindowsDirectory(options.customDirectory);
    if (!validated.ok) {
      return {
        directory: null,
        driveLetter: extractWindowsDriveLetter(options.customDirectory),
        isNonSystemDrive: false,
        reason: 'blocked_system_drive',
        error: validated.error,
      };
    }
    return {
      directory: validated.path,
      driveLetter: validated.driveLetter,
      isNonSystemDrive: true,
      reason: 'custom',
    };
  }

  const normalizedDrives = drives
    .map((d) => ({
      letter: extractWindowsDriveLetter(
        d.drive.endsWith('\\') ? d.drive : `${d.drive.replace(/:?$/, ':')}\\`
      ),
      freeSpaceMb:
        typeof d.freeSpaceMb === 'number' && Number.isFinite(d.freeSpaceMb) ? d.freeSpaceMb : 0,
    }))
    .filter((d): d is { letter: string; freeSpaceMb: number } => Boolean(d.letter));

  const nonSystemDrives = normalizedDrives
    .filter((d) => d.letter !== 'C')
    .sort((a, b) => {
      if (b.freeSpaceMb !== a.freeSpaceMb) return b.freeSpaceMb - a.freeSpaceMb;
      return a.letter.localeCompare(b.letter);
    });

  // Priority 1: Software's own drive if it is NOT C:
  if (appDrive && appDrive !== 'C') {
    const appDrivePresent =
      nonSystemDrives.length === 0 || nonSystemDrives.some((d) => d.letter === appDrive);
    if (appDrivePresent) {
      return {
        directory: `${appDrive}:\\${folder}`,
        driveLetter: appDrive,
        isNonSystemDrive: true,
        reason: 'app_drive',
      };
    }
  }

  // Priority 2: Any other non-C: fixed drive with the most free space
  if (nonSystemDrives.length > 0) {
    const picked = nonSystemDrives[0]!;
    return {
      directory: `${picked.letter}:\\${folder}`,
      driveLetter: picked.letter,
      isNonSystemDrive: true,
      reason: 'non_system_drive',
    };
  }

  // Priority 3: Instance default path ONLY if it is on a non-C: drive (never allow C:)
  const defaultPath = options?.instanceDefaultDataPath?.trim();
  if (defaultPath) {
    const cleanDefault = defaultPath.replace(/[\\/]+$/, '');
    const letter = extractWindowsDriveLetter(`${cleanDefault}\\`);
    if (letter && letter !== 'C') {
      return {
        directory: cleanDefault,
        driveLetter: letter,
        isNonSystemDrive: true,
        reason: 'non_system_drive',
      };
    }
    if (letter === 'C') {
      return {
        directory: null,
        driveLetter: 'C',
        isNonSystemDrive: false,
        reason: 'blocked_system_drive',
        error: SYSTEM_DRIVE_FORBIDDEN_ERROR,
      };
    }
  }

  if (normalizedDrives.length > 0 && normalizedDrives.every((d) => d.letter === 'C')) {
    return {
      directory: null,
      driveLetter: 'C',
      isNonSystemDrive: false,
      reason: 'blocked_system_drive',
      error: SYSTEM_DRIVE_FORBIDDEN_ERROR,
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
 * Builds a safe SQL Server CREATE DATABASE statement placing .mdf and .ldf in the chosen non-C: directory.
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
  const validated = validateNonSystemWindowsDirectory(dataDirectory);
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
  fallbackReason?: StorageSelectionReason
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
    const label =
      fallbackReason === 'app_drive'
        ? `درایو نرم‌افزار (${driveLetter}: — غیر از C:)`
        : `درایو غیر از ویندوز (${driveLetter}:)`;
    return {
      storageDirectory,
      dataFilePath,
      logFilePath: null,
      driveLetter,
      isNonSystemDrive: true,
      message: `دیتابیس با موفقیت در ${label} ${verb}: ${dataFilePath}`,
    };
  }
  if (dataFilePath && driveLetter === 'C') {
    return {
      storageDirectory,
      dataFilePath,
      logFilePath: null,
      driveLetter: 'C',
      isNonSystemDrive: false,
      message: `هشدار مهم: این دیتابیس از قبل روی درایو ویندوز (C:) ${verb}: ${dataFilePath}. توصیه می‌شود هرچه سریع‌تر فایل‌های دیتابیس را به درایو نرم‌افزار (غیر از C:) یا درایو دیگر منتقل کنید.`,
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
