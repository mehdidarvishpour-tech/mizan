import type {
  InvoicePrintTemplate,
  PrintConnectionType,
  PrinterDevice,
  PrinterPaperSize,
  PrinterRoutingSettings,
  PrintStationRole,
  StationPrinterAssignment,
  StoreSettings,
} from '../types/store';
import { toPersianDigits } from './format';

export const PRINT_STATION_ORDER: PrintStationRole[] = ['cashier', 'counter', 'kitchen', 'cafe'];

export const PRINT_STATION_META: Record<
  PrintStationRole,
  {
    id: PrintStationRole;
    label: string;
    shortLabel: string;
    description: string;
    badgeCls: string;
  }
> = {
  cashier: {
    id: 'cashier',
    label: 'صندوق (فاکتور مشتری)',
    shortLabel: 'صندوق',
    description: 'چاپ صورتحساب نهایی فروش، خرید و رسید تسویه برای مشتری',
    badgeCls: 'bg-teal-50 text-teal-800 border-teal-200',
  },
  counter: {
    id: 'counter',
    label: 'کانتر (تحویل سفارش)',
    shortLabel: 'کانتر',
    description: 'چاپ فیش تجمیعی تحویل سفارش، بیرون‌بر، پیک و فاکتور اصلاحی',
    badgeCls: 'bg-slate-100 text-slate-800 border-slate-300',
  },
  kitchen: {
    id: 'kitchen',
    label: 'آشپزخانه (آماده‌سازی غذا)',
    shortLabel: 'آشپزخانه',
    description: 'چاپ فیش بدون قیمت همراه توضیحات پخت و اصلاحیه برای آشپزخانه',
    badgeCls: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  cafe: {
    id: 'cafe',
    label: 'کافه و بار (نوشیدنی)',
    shortLabel: 'کافه / بار',
    description: 'چاپ فیش اختصاصی نوشیدنی‌های سرد و گرم، قهوه و دسر',
    badgeCls: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  },
};

export const CONNECTION_TYPE_META: Record<
  PrintConnectionType,
  { label: string; description: string }
> = {
  network_lan: { label: 'شبکه (LAN / IP)', description: 'اتصال با آدرس IP در شبکه داخلی' },
  usb: { label: 'USB مستقیم', description: 'متصل به پورت USB سیستم صندوق' },
  bluetooth: { label: 'بلوتوث', description: 'چاپگر حرارتی بی‌سیم بلوتوثی' },
  browser: { label: 'چاپگر پیش‌فرض سیستم', description: 'انتخاب از پنجره چاپ مرورگر / ویندوز' },
};

export const PRINTER_PAPER_META: Record<
  PrinterPaperSize,
  { label: string; shortLabel: string; widthMm: number; template: InvoicePrintTemplate }
> = {
  roll_80mm: {
    label: 'رولی ۸۰ میلی‌متر (۸ سانتی)',
    shortLabel: 'رولی ۸۰mm',
    widthMm: 80,
    template: 'roll_80mm',
  },
  roll_58mm: {
    label: 'رولی ۵۸ میلی‌متر (باریک)',
    shortLabel: 'رولی ۵۸mm',
    widthMm: 58,
    template: 'roll_80mm',
  },
  a5: {
    label: 'سایز A5 (نیم‌برگ)',
    shortLabel: 'A5',
    widthMm: 148,
    template: 'a5',
  },
  a4: {
    label: 'سایز A4 (کامل)',
    shortLabel: 'A4',
    widthMm: 210,
    template: 'a4',
  },
};

export const DEFAULT_PRINTERS: PrinterDevice[] = [
  {
    id: 'prt-cashier',
    name: 'پرینتر صندوق اصلی',
    connectionType: 'usb',
    paperSize: 'roll_80mm',
    copies: 1,
    isActive: true,
    notes: 'متصل به سیستم صندوق — چاپ فاکتور مشتری',
  },
  {
    id: 'prt-counter',
    name: 'پرینتر کانتر تحویل',
    connectionType: 'network_lan',
    ipAddress: '192.168.1.101',
    port: 9100,
    paperSize: 'roll_80mm',
    copies: 1,
    isActive: true,
    notes: 'چاپ فیش کانتر و شماره نوبت تحویل',
  },
  {
    id: 'prt-kitchen',
    name: 'پرینتر آشپزخانه',
    connectionType: 'network_lan',
    ipAddress: '192.168.1.102',
    port: 9100,
    paperSize: 'roll_80mm',
    copies: 1,
    isActive: true,
    notes: 'پرینتر حرارتی بخش پخت و آماده‌سازی',
  },
  {
    id: 'prt-cafe',
    name: 'پرینتر کافه و بار',
    connectionType: 'network_lan',
    ipAddress: '192.168.1.103',
    port: 9100,
    paperSize: 'roll_80mm',
    copies: 1,
    isActive: true,
    notes: 'پرینتر حرارتی بخش نوشیدنی و بار گرم/سرد',
  },
];

export const DEFAULT_STATION_ASSIGNMENTS: StationPrinterAssignment[] = [
  {
    station: 'cashier',
    printerId: 'prt-cashier',
    copies: 1,
    autoPrint: false,
    showPrices: true,
    categories: [],
  },
  {
    station: 'counter',
    printerId: 'prt-counter',
    copies: 1,
    autoPrint: false,
    showPrices: true,
    categories: [],
  },
  {
    station: 'kitchen',
    printerId: 'prt-kitchen',
    copies: 1,
    autoPrint: true,
    showPrices: false,
    categories: [],
  },
  {
    station: 'cafe',
    printerId: 'prt-cafe',
    copies: 1,
    autoPrint: true,
    showPrices: false,
    categories: [],
  },
];

export const DEFAULT_PRINTER_SETTINGS: PrinterRoutingSettings = {
  printers: DEFAULT_PRINTERS,
  assignments: DEFAULT_STATION_ASSIGNMENTS,
};

export function resolvePrinterSettings(settings: StoreSettings): PrinterRoutingSettings {
  const incoming = settings.printerSettings;
  const printers =
    incoming && Array.isArray(incoming.printers)
      ? incoming.printers.map((p) => ({ ...p }))
      : DEFAULT_PRINTERS.map((p) => ({ ...p }));

  const incomingMap = new Map<PrintStationRole, StationPrinterAssignment>(
    (incoming?.assignments ?? []).map((a) => [a.station, a])
  );

  const assignments = DEFAULT_STATION_ASSIGNMENTS.map((def) => {
    const existing = incomingMap.get(def.station);
    if (!existing) return { ...def, categories: [...(def.categories ?? [])] };
    return {
      ...def,
      ...existing,
      categories: Array.isArray(existing.categories) ? [...existing.categories] : [],
    };
  });

  return { printers, assignments };
}

export function getStationAssignment(
  settings: StoreSettings,
  station: PrintStationRole
): StationPrinterAssignment {
  const resolved = resolvePrinterSettings(settings);
  return (
    resolved.assignments.find((a) => a.station === station) ??
    DEFAULT_STATION_ASSIGNMENTS.find((a) => a.station === station)!
  );
}

export function getPrinterForStation(
  settings: StoreSettings,
  station: PrintStationRole
): PrinterDevice | null {
  const resolved = resolvePrinterSettings(settings);
  const assignment = resolved.assignments.find((a) => a.station === station);
  if (!assignment || !assignment.printerId) return null;
  return resolved.printers.find((p) => p.id === assignment.printerId && p.isActive) ?? null;
}

export function formatPrinterEndpoint(printer: PrinterDevice): string {
  if (printer.connectionType === 'network_lan') {
    const ip = printer.ipAddress?.trim() || 'بدون IP';
    const port = printer.port || 9100;
    return `${ip}:${port}`;
  }
  return CONNECTION_TYPE_META[printer.connectionType].label;
}

export function paperSizeToPrintTemplate(paperSize: PrinterPaperSize): InvoicePrintTemplate {
  return PRINTER_PAPER_META[paperSize].template;
}

export function buildDynamicPrintCss(params: {
  elementId: string;
  paperSize: PrinterPaperSize;
}): string {
  const { elementId, paperSize } = params;
  if (paperSize === 'roll_58mm') {
    return `@media print { @page { size: 58mm auto; margin: 1.5mm; } #${elementId} { width: 54mm !important; max-width: 54mm !important; margin: 0 auto !important; padding: 2mm 1.5mm !important; font-size: 10px !important; } }`;
  }
  if (paperSize === 'roll_80mm') {
    return `@media print { @page { size: 80mm auto; margin: 2mm; } #${elementId} { width: 76mm !important; max-width: 76mm !important; margin: 0 auto !important; padding: 3mm 2mm !important; } }`;
  }
  if (paperSize === 'a5') {
    return `@media print { @page { size: A5 portrait; margin: 7mm; } #${elementId} { width: 100% !important; max-width: 136mm !important; margin: 0 auto !important; padding: 8px !important; } }`;
  }
  return `@media print { @page { size: A4 portrait; margin: 10mm; } #${elementId} { width: 100% !important; max-width: 100% !important; padding: 12px !important; } }`;
}

export type DispatchPrintResult =
  | { status: 'bridge_sent'; message: string }
  | { status: 'bridge_failed_fallback'; message: string }
  | { status: 'browser_dialog'; message: string };

/**
 * Routes a print job to a printer's local print bridge if configured,
 * otherwise cleanly triggers the browser print dialog with matching @page dimensions.
 */
export async function dispatchPrintJob(params: {
  elementId: string;
  printer: PrinterDevice | null;
  fallbackPaperSize?: PrinterPaperSize;
  station: PrintStationRole;
  copies?: number;
  title?: string;
  payload?: Record<string, unknown>;
}): Promise<DispatchPrintResult> {
  const {
    elementId,
    printer,
    fallbackPaperSize = 'roll_80mm',
    station,
    copies = 1,
    title = 'چاپ فیش',
    payload,
  } = params;

  const paperSize = printer?.paperSize ?? fallbackPaperSize;
  const stationLabel = PRINT_STATION_META[station].shortLabel;
  const safeCopies = Math.max(1, Math.min(5, Math.round(copies || printer?.copies || 1)));

  // If printer has a local print server/bridge URL, attempt direct dispatch
  if (printer?.bridgeUrl?.trim()) {
    try {
      const res = await fetch(printer.bridgeUrl.trim(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          station,
          printerId: printer.id,
          printerName: printer.name,
          connectionType: printer.connectionType,
          ipAddress: printer.ipAddress,
          port: printer.port ?? 9100,
          paperSize,
          copies: safeCopies,
          title,
          payload: payload ?? null,
          printedAt: new Date().toISOString(),
        }),
      });
      if (res.ok) {
        return {
          status: 'bridge_sent',
          message: `سفارش چاپ (${toPersianDigits(safeCopies)} نسخه) به چاپگر «${printer.name}» (${stationLabel}) ارسال شد.`,
        };
      }
      throw new Error(`HTTP ${res.status}`);
    } catch {
      triggerBrowserPrintWithStyle(elementId, paperSize);
      return {
        status: 'bridge_failed_fallback',
        message: `ارتباط با سرور چاپ «${printer.name}» برقرار نشد؛ پنجره چاپ مرورگر باز شد.`,
      };
    }
  }

  triggerBrowserPrintWithStyle(elementId, paperSize);
  return {
    status: 'browser_dialog',
    message: printer
      ? `پنجره چاپ با ابعاد ${PRINTER_PAPER_META[paperSize].shortLabel} برای «${printer.name}» (${stationLabel}) باز شد.`
      : `پنجره چاپ برای بخش ${stationLabel} باز شد.`,
  };
}

function triggerBrowserPrintWithStyle(elementId: string, paperSize: PrinterPaperSize): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  const styleId = 'dynamic-station-print-style';
  let styleEl = document.getElementById(styleId) as HTMLStyleElement | null;
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = styleId;
    document.head.appendChild(styleEl);
  }
  styleEl.textContent = buildDynamicPrintCss({ elementId, paperSize });

  window.setTimeout(() => {
    window.print();
    window.setTimeout(() => {
      styleEl?.remove();
    }, 1200);
  }, 70);
}

const CAFE_CATEGORY_KEYWORDS = [
  'کافه',
  'نوشیدنی',
  'قهوه',
  'اسپرسو',
  'چای',
  'دمنوش',
  'شیک',
  'آبمیوه',
  'بار',
  'کیک',
  'دسر',
  'بستنی',
  'موهیتو',
  'کوکتل',
  'سرد',
  'گرم',
];

export function matchesCafeKeyword(category?: string, name?: string): boolean {
  const hay = `${category ?? ''} ${name ?? ''}`.toLowerCase();
  return CAFE_CATEGORY_KEYWORDS.some((kw) => hay.includes(kw));
}

export function filterItemsForStation<T extends { name: string; category?: string }>(
  items: T[],
  station: PrintStationRole,
  settings: StoreSettings
): { items: T[]; isFiltered: boolean } {
  if (station === 'cashier' || station === 'counter') {
    return { items, isFiltered: false };
  }

  const kitchenCfg = getStationAssignment(settings, 'kitchen');
  const cafeCfg = getStationAssignment(settings, 'cafe');
  const kitchenCats = kitchenCfg.categories ?? [];
  const cafeCats = cafeCfg.categories ?? [];
  const hasExplicitRouting = kitchenCats.length > 0 || cafeCats.length > 0;

  if (hasExplicitRouting) {
    if (station === 'cafe') {
      if (cafeCats.length === 0) return { items, isFiltered: false };
      return {
        items: items.filter((item) => item.category && cafeCats.includes(item.category)),
        isFiltered: true,
      };
    }
    if (station === 'kitchen') {
      if (kitchenCats.length > 0) {
        return {
          items: items.filter((item) => item.category && kitchenCats.includes(item.category)),
          isFiltered: true,
        };
      }
      // Kitchen gets everything not explicitly assigned to cafe
      return {
        items: items.filter((item) => !item.category || !cafeCats.includes(item.category)),
        isFiltered: cafeCats.length > 0,
      };
    }
  }

  // Soft automatic fallback based on Persian category/name keywords
  if (station === 'cafe') {
    const matched = items.filter((item) => matchesCafeKeyword(item.category, item.name));
    if (matched.length > 0) {
      return { items: matched, isFiltered: true };
    }
  }

  return { items, isFiltered: false };
}
