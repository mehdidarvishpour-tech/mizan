import type { RestaurantOrderType, StoreSettings } from '../types/store';
import { toPersianDigits } from './format';

export const DEFAULT_KITCHEN_NOTE_PRESETS = [
  'کم‌نمک',
  'بدون پیاز',
  'سس جدا',
  'تند',
  'کم‌شیرین',
  'بدون یخ',
  'داغ',
  'سرو فوری',
  'بسته‌بندی جدا',
  'بدون فلفل',
  'اضافه پنیر',
];

export interface RestaurantCartSnapshotItem {
  productId: string;
  name: string;
  quantity: number;
  note?: string;
}

export interface OrderRevisionChange {
  type: 'added' | 'removed' | 'qty_changed' | 'note_changed' | 'meta_changed';
  productName: string;
  oldQty?: number;
  newQty?: number;
  oldNote?: string;
  newNote?: string;
  summary: string;
}

export interface OrderRevisionRecord {
  id: string;
  revisionNumber: number;
  timestamp: string;
  tableNumber?: number;
  orderType: RestaurantOrderType;
  changes: OrderRevisionChange[];
}

export interface RestaurantReservation {
  id: string;
  tableNumber: number;
  customerName: string;
  phone: string;
  guestCount: number;
  date: string; // ISO YYYY-MM-DD
  time: string; // HH:mm
  depositAmount: number;
  notes?: string;
  status: 'pending' | 'seated' | 'cancelled';
  createdAt: string;
}

export interface RestaurantPickupOrder {
  id: string;
  pickupNumber: string;
  invoiceNumber?: string;
  orderType: RestaurantOrderType;
  customerName: string;
  phone?: string;
  itemsSummary: string;
  status: 'preparing' | 'ready' | 'delivered';
  createdAt: string;
  readyAt?: string;
  announcedCount: number;
}

export interface CallerIdLogEntry {
  id: string;
  phone: string;
  contactId?: string;
  contactName: string;
  isKnown: boolean;
  timestamp: string;
  actionTaken?: string;
}

export const RESERVATIONS_STORAGE_KEY = 'mizan_restaurant_reservations_v1';
export const PICKUP_QUEUE_STORAGE_KEY = 'mizan_restaurant_pickup_queue_v1';
export const CALLER_LOG_STORAGE_KEY = 'mizan_restaurant_caller_log_v1';
export const PICKUP_SEQ_STORAGE_KEY = 'mizan_restaurant_pickup_seq_v1';

export function normalizeDigits(value?: string): string {
  return (value ?? '')
    .toLowerCase()
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .trim();
}

export function normalizePhoneKey(raw?: string): string {
  const digits = normalizeDigits(raw).replace(/\D/g, '');
  if (digits.startsWith('0098')) return `0${digits.slice(4)}`;
  if (digits.startsWith('98') && digits.length >= 11) return `0${digits.slice(2)}`;
  if (digits.startsWith('9') && digits.length === 10) return `0${digits}`;
  return digits;
}

/**
 * Calculates restaurant service fee based on store settings mode.
 */
export function computeServiceFee(params: {
  afterDiscount: number;
  orderType: RestaurantOrderType;
  guestCount: number;
  hasItems: boolean;
  settings: StoreSettings;
  overridePercent?: number;
}): number {
  const { afterDiscount, orderType, guestCount, hasItems, settings, overridePercent } = params;
  if (!hasItems) return 0;
  if (settings.restaurantServiceEnabled === false) return 0;

  const applyTo = settings.restaurantServiceApplyTo ?? 'dine_in';
  if (applyTo === 'dine_in' && orderType !== 'dine_in') return 0;

  const mode = settings.restaurantServiceMode ?? 'percent';
  if (mode === 'fixed') {
    return Math.max(0, Math.round(settings.restaurantServiceFixedAmount ?? 0));
  }
  if (mode === 'per_guest') {
    const unit = Math.max(0, Math.round(settings.restaurantServiceFixedAmount ?? 0));
    return unit * Math.max(1, guestCount || 1);
  }
  const pct =
    typeof overridePercent === 'number'
      ? Math.max(0, Math.min(50, overridePercent))
      : Math.max(0, Math.min(50, settings.restaurantServicePercent ?? 0));
  return Math.round((afterDiscount * pct) / 100);
}

/**
 * Calculates hourly overtime fee after a fixed base duration (default 60 minutes).
 */
export function computeHourlyOvertime(params: {
  startedAt?: string;
  enabled: boolean;
  baseMinutes: number;
  hourlyRate: number;
  roundMode: 'per_minute' | 'half_hour' | 'full_hour';
  nowMs?: number;
}): {
  elapsedMinutes: number;
  extraMinutes: number;
  billableHours: number;
  fee: number;
} {
  const { startedAt, enabled, baseMinutes, hourlyRate, roundMode, nowMs = Date.now() } = params;
  if (!startedAt) {
    return { elapsedMinutes: 0, extraMinutes: 0, billableHours: 0, fee: 0 };
  }
  const elapsedMinutes = Math.max(0, Math.floor((nowMs - new Date(startedAt).getTime()) / 60000));
  const safeBase = Math.max(1, Math.round(baseMinutes || 60));
  const extraMinutes = Math.max(0, elapsedMinutes - safeBase);

  if (!enabled || extraMinutes <= 0 || hourlyRate <= 0) {
    return { elapsedMinutes, extraMinutes, billableHours: 0, fee: 0 };
  }

  let billableHours = 0;
  if (roundMode === 'full_hour') {
    billableHours = Math.ceil(extraMinutes / 60);
  } else if (roundMode === 'half_hour') {
    billableHours = Math.ceil(extraMinutes / 30) * 0.5;
  } else {
    billableHours = extraMinutes / 60;
  }

  const fee = Math.round(billableHours * hourlyRate);
  return {
    elapsedMinutes,
    extraMinutes,
    billableHours: Number(billableHours.toFixed(2)),
    fee,
  };
}

/**
 * Computes exact line-by-line differences between last sent kitchen/counter snapshot and current cart.
 */
export function diffOrderSnapshots(params: {
  previousItems: RestaurantCartSnapshotItem[];
  currentItems: RestaurantCartSnapshotItem[];
  previousTable?: number;
  currentTable?: number;
  previousOrderType?: RestaurantOrderType;
  currentOrderType?: RestaurantOrderType;
}): OrderRevisionChange[] {
  const {
    previousItems,
    currentItems,
    previousTable,
    currentTable,
    previousOrderType,
    currentOrderType,
  } = params;

  const changes: OrderRevisionChange[] = [];

  if (previousOrderType && currentOrderType && previousOrderType !== currentOrderType) {
    const labelMap: Record<RestaurantOrderType, string> = {
      dine_in: 'سرو در سالن',
      takeaway: 'بیرون‌بر',
      delivery: 'پیک',
    };
    changes.push({
      type: 'meta_changed',
      productName: 'نوع سفارش',
      summary: `تغییر نوع سفارش از «${labelMap[previousOrderType]}» به «${labelMap[currentOrderType]}»`,
    });
  }

  if (previousTable && currentTable && previousTable !== currentTable) {
    changes.push({
      type: 'meta_changed',
      productName: 'شماره میز',
      summary: `انتقال سفارش از میز ${toPersianDigits(previousTable)} به میز ${toPersianDigits(currentTable)}`,
    });
  }

  const prevMap = new Map<string, RestaurantCartSnapshotItem>();
  for (const item of previousItems) {
    prevMap.set(item.productId, item);
  }
  const currMap = new Map<string, RestaurantCartSnapshotItem>();
  for (const item of currentItems) {
    currMap.set(item.productId, item);
  }

  // Added or modified items
  for (const [productId, curr] of currMap.entries()) {
    const prev = prevMap.get(productId);
    if (!prev) {
      changes.push({
        type: 'added',
        productName: curr.name,
        newQty: curr.quantity,
        newNote: curr.note,
        summary: `افزوده شد: ${toPersianDigits(curr.quantity)}× ${curr.name}${curr.note?.trim() ? ` (${curr.note.trim()})` : ''}`,
      });
      continue;
    }

    if (prev.quantity !== curr.quantity) {
      const delta = curr.quantity - prev.quantity;
      changes.push({
        type: 'qty_changed',
        productName: curr.name,
        oldQty: prev.quantity,
        newQty: curr.quantity,
        summary: `تغییر تعداد ${curr.name}: ${toPersianDigits(prev.quantity)} ← ${toPersianDigits(curr.quantity)} (${delta > 0 ? `+${toPersianDigits(delta)}` : toPersianDigits(delta)})`,
      });
    }

    const oldNote = (prev.note ?? '').trim();
    const newNote = (curr.note ?? '').trim();
    if (oldNote !== newNote) {
      changes.push({
        type: 'note_changed',
        productName: curr.name,
        oldNote,
        newNote,
        summary: `تغییر توضیح ${curr.name}: «${oldNote || 'بدون توضیح'}» ← «${newNote || 'بدون توضیح'}»`,
      });
    }
  }

  // Removed items
  for (const [productId, prev] of prevMap.entries()) {
    if (!currMap.has(productId)) {
      changes.push({
        type: 'removed',
        productName: prev.name,
        oldQty: prev.quantity,
        summary: `حذف شد: ${toPersianDigits(prev.quantity)}× ${prev.name}`,
      });
    }
  }

  return changes;
}

export function nextPickupNumber(settings: StoreSettings): string {
  const prefix = settings.restaurantPickupPrefix?.trim() || '';
  const start = Math.max(1, settings.restaurantPickupStartNumber ?? 101);
  const todayKey = new Date().toISOString().slice(0, 10);
  try {
    const raw = localStorage.getItem(PICKUP_SEQ_STORAGE_KEY);
    let current = start;
    if (raw) {
      const parsed = JSON.parse(raw) as { date: string; seq: number };
      if (parsed.date === todayKey && typeof parsed.seq === 'number') {
        current = parsed.seq + 1;
      }
    }
    localStorage.setItem(PICKUP_SEQ_STORAGE_KEY, JSON.stringify({ date: todayKey, seq: current }));
    return `${prefix}${toPersianDigits(current)}`;
  } catch {
    return `${prefix}${toPersianDigits(start)}`;
  }
}

/**
 * Plays a pleasant two-tone bell chime for ready order callouts.
 */
export function playCalloutChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [659.25, 880, 1046.5];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      const startAt = ctx.currentTime + idx * 0.14;
      osc.frequency.setValueAtTime(freq, startAt);
      gain.gain.setValueAtTime(0.001, startAt);
      gain.gain.exponentialRampToValueAtTime(0.11, startAt + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, startAt + 0.32);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(startAt);
      osc.stop(startAt + 0.34);
    });
  } catch {
    // Ignore audio context restriction errors
  }
}

/**
 * Announces pickup order number using browser speech synthesis (Persian when supported).
 */
export function announcePickupOrderSpeech(pickupNumber: string, customerName?: string): boolean {
  try {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return false;
    window.speechSynthesis.cancel();
    const text = customerName?.trim()
      ? `سفارش شماره ${pickupNumber}، ${customerName.trim()}، آماده تحویل است.`
      : `سفارش شماره ${pickupNumber} آماده تحویل است.`;
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'fa-IR';
    utter.rate = 0.92;
    const voices = window.speechSynthesis.getVoices();
    const faVoice = voices.find((v) => v.lang.toLowerCase().startsWith('fa'));
    if (faVoice) utter.voice = faVoice;
    window.speechSynthesis.speak(utter);
    return true;
  } catch {
    return false;
  }
}

/**
 * Compresses an uploaded image file to a lightweight JPEG data URL for safe localStorage storage.
 */
export function compressImageToDataUrl(file: File, maxDim = 420, quality = 0.78): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('خطا در خواندن فایل تصویر.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('فرمت تصویر معتبر نیست.'));
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function loadJsonList<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as T[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveJsonList<T>(key: string, data: T[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(data));
  } catch {
    // Ignore storage quota errors
  }
}
