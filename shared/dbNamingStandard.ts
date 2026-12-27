/**
 * Unified naming, classification, and fiscal-year standard for Mizan SQL Server databases.
 *
 * Canonical pattern:
 *   - Real company & fiscal year:    Mizan_Co_<COMPANY>_FY<YEAR>       (e.g. Mizan_Co_MAIN_FY1405)
 *   - Sandbox company & fiscal year: Mizan_Sandbox_<COMPANY>_FY<YEAR>  (e.g. Mizan_Sandbox_DEMO_FY1405)
 *   - Central registry database:     Mizan_MasterDB
 *
 * Legacy databases (e.g. MizanDB, Mizan_Co_MAIN) remain recognized for backward compatibility.
 */

export const MIZAN_DB_STANDARD_VERSION = '1.0';
export const MIZAN_MASTER_DB_NAME = 'Mizan_MasterDB';

export const SYSTEM_SQL_DATABASES = new Set(['master', 'model', 'msdb', 'tempdb']);

const SQL_IDENTIFIER_RE = /^[A-Za-z][A-Za-z0-9_]{0,62}$/;
const COMPANY_CODE_RE = /^[A-Z0-9_]{2,28}$/;

// Canonical fiscal database pattern: Mizan_Co_MAIN_FY1405 or Mizan_Sandbox_DEMO_FY1405
const FISCAL_DB_RE = /^Mizan_(Co|Sandbox)_([A-Za-z0-9_]{2,28})_FY(\d{4})$/i;
// Legacy company database without fiscal year suffix: Mizan_Co_MAIN
const LEGACY_COMPANY_DB_RE = /^Mizan_(Co|Sandbox)_([A-Za-z0-9_]{2,40})$/i;
// Legacy default database name: MizanDB or MizanDB_1404
const LEGACY_DEFAULT_DB_RE = /^MizanDB(?:_(\d{4}))?$/i;

export type MizanDatabaseKind = 'standard_fiscal' | 'master' | 'legacy_mizan' | 'other';

export interface ParsedMizanDatabaseName {
  rawName: string;
  kind: MizanDatabaseKind;
  isMizanNaming: boolean;
  companyCode: string | null;
  fiscalYear: number | null;
  isSandbox: boolean;
  followsStandard: boolean;
}

export interface BuildFiscalDatabaseInput {
  companyCode: string;
  fiscalYear: number | string;
  isSandbox?: boolean;
}

function toAsciiDigits(input: string): string {
  return String(input ?? '')
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

/**
 * Returns the current Jalali (Persian) 4-digit year (e.g. 1405).
 */
export function getCurrentJalaliYear(date: Date = new Date()): number {
  try {
    const formatted = new Intl.DateTimeFormat('en-US-u-ca-persian', {
      year: 'numeric',
    }).format(date);
    const digits = formatted.replace(/\D/g, '');
    const parsed = Number(digits);
    if (Number.isInteger(parsed) && parsed >= 1380 && parsed <= 1450) {
      return parsed;
    }
  } catch {
    // Fallback conversion if Intl persian calendar is unavailable
  }
  return date.getUTCFullYear() - 621;
}

/**
 * Normalizes a company code to uppercase SQL-safe characters (`A-Z`, `0-9`, `_`).
 */
export function normalizeCompanyCode(raw: string): string {
  return toAsciiDigits(raw)
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
}

/**
 * Validates a 4-digit fiscal year (Jalali 1380..1450 or Gregorian 2000..2100).
 */
export function parseFiscalYear(raw: number | string): number | null {
  const clean = toAsciiDigits(String(raw ?? '')).trim();
  if (!/^\d{4}$/.test(clean)) return null;
  const year = Number(clean);
  if ((year >= 1380 && year <= 1450) || (year >= 2000 && year <= 2100)) {
    return year;
  }
  return null;
}

/**
 * Builds the canonical SQL Server database name for a company and fiscal year.
 */
export function buildFiscalDatabaseName(
  input: BuildFiscalDatabaseInput
): { ok: true; databaseName: string; companyCode: string; fiscalYear: number; isSandbox: boolean } | { ok: false; error: string } {
  const companyCode = normalizeCompanyCode(input.companyCode);
  if (!COMPANY_CODE_RE.test(companyCode)) {
    return {
      ok: false,
      error: 'کد شرکت باید شامل ۲ تا ۲۸ حرف انگلیسی، عدد یا خط زیر (_) باشد (مثال: MAIN یا SHOP1).',
    };
  }

  const fiscalYear = parseFiscalYear(input.fiscalYear);
  if (fiscalYear === null) {
    return {
      ok: false,
      error: 'سال مالی باید یک عدد ۴ رقمی معتبر باشد (مثال: ۱۴۰۴ یا ۱۴۰۵).',
    };
  }

  const isSandbox = Boolean(input.isSandbox);
  const prefix = isSandbox ? 'Mizan_Sandbox_' : 'Mizan_Co_';
  const databaseName = `${prefix}${companyCode}_FY${fiscalYear}`;

  if (
    !SQL_IDENTIFIER_RE.test(databaseName) ||
    SYSTEM_SQL_DATABASES.has(databaseName.toLowerCase())
  ) {
    return {
      ok: false,
      error: 'نام دیتابیس تولیدشده مطابق استاندارد SQL Server نیست.',
    };
  }

  return {
    ok: true,
    databaseName,
    companyCode,
    fiscalYear,
    isSandbox,
  };
}

/**
 * Parses a SQL Server database name according to the Mizan standard.
 */
export function parseMizanDatabaseName(name: string): ParsedMizanDatabaseName {
  const rawName = String(name ?? '').trim();
  const lower = rawName.toLowerCase();

  if (lower === MIZAN_MASTER_DB_NAME.toLowerCase()) {
    return {
      rawName,
      kind: 'master',
      isMizanNaming: true,
      companyCode: null,
      fiscalYear: null,
      isSandbox: false,
      followsStandard: true,
    };
  }

  const fiscalMatch = FISCAL_DB_RE.exec(rawName);
  if (fiscalMatch) {
    const mode = fiscalMatch[1]!.toLowerCase();
    const companyCode = fiscalMatch[2]!.toUpperCase();
    const year = parseFiscalYear(fiscalMatch[3]!);
    if (year !== null) {
      return {
        rawName,
        kind: 'standard_fiscal',
        isMizanNaming: true,
        companyCode,
        fiscalYear: year,
        isSandbox: mode === 'sandbox',
        followsStandard: true,
      };
    }
  }

  const legacyCoMatch = LEGACY_COMPANY_DB_RE.exec(rawName);
  if (legacyCoMatch) {
    const mode = legacyCoMatch[1]!.toLowerCase();
    const companyCode = legacyCoMatch[2]!.toUpperCase();
    return {
      rawName,
      kind: 'legacy_mizan',
      isMizanNaming: true,
      companyCode,
      fiscalYear: null,
      isSandbox: mode === 'sandbox',
      followsStandard: false,
    };
  }

  const legacyDefaultMatch = LEGACY_DEFAULT_DB_RE.exec(rawName);
  if (legacyDefaultMatch) {
    const year = legacyDefaultMatch[1] ? parseFiscalYear(legacyDefaultMatch[1]) : null;
    return {
      rawName,
      kind: 'legacy_mizan',
      isMizanNaming: true,
      companyCode: 'MAIN',
      fiscalYear: year,
      isSandbox: false,
      followsStandard: false,
    };
  }

  return {
    rawName,
    kind: 'other',
    isMizanNaming: false,
    companyCode: null,
    fiscalYear: null,
    isSandbox: false,
    followsStandard: false,
  };
}

export interface ClassifiableDatabaseItem {
  name: string;
  isMizanDb: boolean;
  kind?: MizanDatabaseKind;
  fiscalYear?: number | null;
  companyCode?: string | null;
}

/**
 * Sorts discovered databases deterministically:
 *   1. Standard Mizan fiscal DBs (newest fiscal year first, then company code)
 *   2. Legacy Mizan DBs (newest fiscal year first, then name)
 *   3. Mizan Master DB
 *   4. Other user databases (alphabetical)
 */
export function sortDiscoveredDatabases<T extends ClassifiableDatabaseItem>(items: T[]): T[] {
  const rank = (item: T): number => {
    const kind = item.kind ?? parseMizanDatabaseName(item.name).kind;
    if (kind === 'standard_fiscal') return 0;
    if (kind === 'legacy_mizan' || (item.isMizanDb && kind !== 'master')) return 1;
    if (kind === 'master') return 2;
    return 3;
  };
  return [...items].sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    const ya = a.fiscalYear ?? parseMizanDatabaseName(a.name).fiscalYear ?? -1;
    const yb = b.fiscalYear ?? parseMizanDatabaseName(b.name).fiscalYear ?? -1;
    if (ya !== yb) return yb - ya; // Newest fiscal year first
    return a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });
  });
}

/**
 * Picks the recommended active Mizan database from a discovered list:
 * prefers the newest standard fiscal year database, then any Mizan database.
 */
export function pickRecommendedMizanDatabase<T extends ClassifiableDatabaseItem>(
  items: T[]
): string | null {
  const sorted = sortDiscoveredDatabases(items);
  const stdFiscal = sorted.find(
    (d) => (d.kind ?? parseMizanDatabaseName(d.name).kind) === 'standard_fiscal' && d.isMizanDb
  );
  if (stdFiscal) return stdFiscal.name;

  const stdFiscalByName = sorted.find(
    (d) => (d.kind ?? parseMizanDatabaseName(d.name).kind) === 'standard_fiscal'
  );
  if (stdFiscalByName) return stdFiscalByName.name;

  const legacyMizan = sorted.find(
    (d) => d.isMizanDb && (d.kind ?? parseMizanDatabaseName(d.name).kind) !== 'master'
  );
  if (legacyMizan) return legacyMizan.name;

  return null;
}

/**
 * Builds suggested fiscal year choices centered on the current Jalali year.
 */
export function getSuggestedFiscalYears(baseYear: number = getCurrentJalaliYear()): number[] {
  return [baseYear - 2, baseYear - 1, baseYear, baseYear + 1];
}
