import type { StoreState } from '../types/store';

export interface StorageLike {
  getItem: (key: string) => string | null;
}

export type LoadStoreResult =
  | { status: 'empty' }
  | { status: 'ok'; parsed: StoreState; raw: string }
  | { status: 'corrupted'; raw: string; reason: string };

/**
 * Safely reads and validates raw persisted StoreState JSON without mutating storage.
 * Never falls back to seed data when stored content is malformed or incomplete.
 */
export function loadRawStoreStateSafely(
  storage: StorageLike | null | undefined,
  storageKey: string
): LoadStoreResult {
  if (!storage) {
    return {
      status: 'corrupted',
      raw: '',
      reason: 'دسترسی به حافظه محلی مرورگر در دسترس نیست.',
    };
  }

  let raw: string | null = null;
  try {
    raw = storage.getItem(storageKey);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return {
      status: 'corrupted',
      raw: '',
      reason: `خطا در خواندن حافظه محلی: ${detail}`,
    };
  }

  if (raw === null) {
    return { status: 'empty' };
  }

  if (!raw.trim()) {
    return {
      status: 'corrupted',
      raw,
      reason: 'داده ذخیره‌شده خالی است و نمی‌توان آن را به‌عنوان اطلاعات معتبر بارگذاری کرد.',
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return {
      status: 'corrupted',
      raw,
      reason: `ساختار JSON داده ذخیره‌شده خراب یا ناقص است (${detail}).`,
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      status: 'corrupted',
      raw,
      reason: 'داده ذخیره‌شده یک شیء معتبر فروشگاه نیست.',
    };
  }

  const obj = parsed as Record<string, unknown>;
  const requiredArrays = ['contacts', 'products', 'invoices', 'transactions'] as const;
  const missingArrays = requiredArrays.filter((field) => !Array.isArray(obj[field]));

  if (missingArrays.length > 0) {
    return {
      status: 'corrupted',
      raw,
      reason: `بخش‌های ضروری در داده ذخیره‌شده وجود ندارند یا آسیب دیده‌اند: ${missingArrays.join('، ')}.`,
    };
  }

  if (obj.settings !== undefined && (!obj.settings || typeof obj.settings !== 'object' || Array.isArray(obj.settings))) {
    return {
      status: 'corrupted',
      raw,
      reason: 'تنظیمات فروشگاه در داده ذخیره‌شده ساختار معتبری ندارد.',
    };
  }

  return {
    status: 'ok',
    parsed: obj as unknown as StoreState,
    raw,
  };
}
