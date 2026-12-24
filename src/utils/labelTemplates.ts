import type {
  LabelPrintKind,
  LabelPrintSettings,
  LabelTemplateConfig,
  StoreSettings,
} from '../types/store';

export const LABEL_KIND_META: Record<
  LabelPrintKind,
  { label: string; description: string }
> = {
  product_label: {
    label: 'لیبل محصول و بارکد',
    description: 'برچسب الصاق روی کالا شامل نام، کد، بارکد، سایز/رنگ و سریال',
  },
  price_tag: {
    label: 'اتیکت قیمت و قفسه',
    description: 'کارت قیمت قفسه و فروشگاه با فونت درشت قیمت و واحد فروش',
  },
  stocktake_tag: {
    label: 'تگ انبارگردانی',
    description: 'برگه شمارش انبار شامل شماره تگ، موقعیت قفسه، محل ثبت شمارش و امضا',
  },
};

export const DEFAULT_LABEL_TEMPLATES: Record<LabelPrintKind, LabelTemplateConfig> = {
  product_label: {
    widthMm: 58,
    heightMm: 40,
    columnsPerRow: 3,
    gapMm: 3,
    fontSizeScale: 'sm',
    primaryColor: '#0f766e',
    borderColor: '#cbd5e1',
    borderStyle: 'solid',
    showStoreName: true,
    showProductName: true,
    showSku: true,
    showBarcode: true,
    showPrice: true,
    showOldPrice: false,
    showUnit: true,
    showCategory: false,
    showSizeColor: true,
    showSerial: true,
    showWarehouseLocation: false,
    showDate: false,
    showTagNumber: false,
    showSystemQty: false,
    showCountBox: false,
    showSignatures: false,
    headerText: '',
    footerText: 'اصالت و کیفیت تضمین‌شده',
  },
  price_tag: {
    widthMm: 85,
    heightMm: 45,
    columnsPerRow: 2,
    gapMm: 4,
    fontSizeScale: 'lg',
    primaryColor: '#0f172a',
    borderColor: '#0f766e',
    borderStyle: 'solid',
    showStoreName: true,
    showProductName: true,
    showSku: true,
    showBarcode: true,
    showPrice: true,
    showOldPrice: false,
    showUnit: true,
    showCategory: true,
    showSizeColor: false,
    showSerial: false,
    showWarehouseLocation: true,
    showDate: false,
    showTagNumber: false,
    showSystemQty: false,
    showCountBox: false,
    showSignatures: false,
    headerText: 'فروش ویژه',
    footerText: 'قیمت به تومان',
  },
  stocktake_tag: {
    widthMm: 95,
    heightMm: 62,
    columnsPerRow: 2,
    gapMm: 4,
    fontSizeScale: 'sm',
    primaryColor: '#1e293b',
    borderColor: '#64748b',
    borderStyle: 'dashed',
    showStoreName: true,
    showProductName: true,
    showSku: true,
    showBarcode: true,
    showPrice: false,
    showOldPrice: false,
    showUnit: true,
    showCategory: true,
    showSizeColor: true,
    showSerial: false,
    showWarehouseLocation: true,
    showDate: true,
    showTagNumber: true,
    showSystemQty: true,
    showCountBox: true,
    showSignatures: true,
    headerText: 'تگ رسمی انبارگردانی',
    footerText: 'پس از شمارش امضا و تحویل سرپرست انبار گردد',
  },
};

export function resolveLabelPrintSettings(settings?: StoreSettings): LabelPrintSettings {
  const saved = settings?.labelPrintConfig;
  return {
    activeKind: saved?.activeKind ?? 'product_label',
    templates: {
      product_label: {
        ...DEFAULT_LABEL_TEMPLATES.product_label,
        ...(saved?.templates?.product_label ?? {}),
      },
      price_tag: {
        ...DEFAULT_LABEL_TEMPLATES.price_tag,
        ...(saved?.templates?.price_tag ?? {}),
      },
      stocktake_tag: {
        ...DEFAULT_LABEL_TEMPLATES.stocktake_tag,
        ...(saved?.templates?.stocktake_tag ?? {}),
      },
    },
    savedPresets: saved?.savedPresets ?? [],
  };
}

/**
 * Generates deterministic high-contrast scannable-style SVG bars for any barcode/SKU string.
 */
export function buildBarcodeBars(code: string): Array<{ x: number; w: number }> {
  const text = (code || '000000').trim();
  const bars: Array<{ x: number; w: number }> = [];
  let cursor = 4;
  // Quiet start guard
  bars.push({ x: cursor, w: 2 });
  cursor += 4;
  bars.push({ x: cursor, w: 1 });
  cursor += 3;

  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    for (let bit = 0; bit < 4; bit++) {
      const val = (ch >> bit) & 3;
      const barW = val === 0 ? 1 : val === 1 ? 2 : val === 2 ? 1.5 : 2.5;
      const gapW = ((ch + bit) % 2 === 0 ? 1.5 : 2.5);
      bars.push({ x: cursor, w: barW });
      cursor += barW + gapW;
    }
  }

  // Quiet end guard
  bars.push({ x: cursor, w: 1 });
  cursor += 3;
  bars.push({ x: cursor, w: 2 });
  return bars;
}

export function getBarcodeTotalWidth(bars: Array<{ x: number; w: number }>): number {
  if (bars.length === 0) return 100;
  const last = bars[bars.length - 1];
  return Math.ceil(last.x + last.w + 4);
}
