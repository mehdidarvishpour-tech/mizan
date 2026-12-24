import type {
  InvoiceItem,
  InvoiceType,
  Product,
  ProductSerialRecord,
  ProductVariantStock,
} from '../types/store';

export const PRESET_SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL', '37', '38', '39', '40', '41', '42', '43', '44'];
export const PRESET_COLORS = [
  'مشکی',
  'سفید',
  'طوسی',
  'سرمه‌ای',
  'آبی',
  'قرمز',
  'سبز',
  'کرم',
  'قهوه‌ای',
  'زرد',
  'صورتی',
  'نقره‌ای',
  'طلایی',
];

export function normalizeVariantToken(value?: string | null): string {
  if (!value) return '';
  return String(value)
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 1776))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 1632))
    .trim()
    .toLowerCase();
}

export function makeVariantId(size?: string, color?: string): string {
  const s = (size ?? '').trim() || 'any';
  const c = (color ?? '').trim() || 'any';
  return `${s}__${c}`;
}

export function parseSerialList(raw: string): string[] {
  const parts = String(raw || '')
    .split(/[\n,،;\t]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of parts) {
    const key = normalizeVariantToken(p);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(p);
  }
  return out;
}

export function hasVariantAttributes(product?: Product | null): boolean {
  if (!product) return false;
  return Boolean(
    product.trackSerial ||
      product.trackSizeColor ||
      (product.sizes && product.sizes.length > 0) ||
      (product.colors && product.colors.length > 0) ||
      (product.serialNumbers && product.serialNumbers.length > 0) ||
      (product.variantStocks && product.variantStocks.length > 0)
  );
}

export function getAvailableSerialsForProduct(
  product: Product,
  size?: string,
  color?: string
): ProductSerialRecord[] {
  const normSize = normalizeVariantToken(size);
  const normColor = normalizeVariantToken(color);
  return (product.serialNumbers ?? []).filter((rec) => {
    if (rec.status !== 'in_stock') return false;
    if (normSize && rec.size && normalizeVariantToken(rec.size) !== normSize) return false;
    if (normColor && rec.color && normalizeVariantToken(rec.color) !== normColor) return false;
    return true;
  });
}

export function getInStockSerialCount(product: Product): number {
  return (product.serialNumbers ?? []).filter((s) => s.status === 'in_stock').length;
}

export function getVariantStockEntry(
  product: Product,
  size?: string,
  color?: string
): ProductVariantStock | undefined {
  const normSize = normalizeVariantToken(size);
  const normColor = normalizeVariantToken(color);
  if (!normSize && !normColor) return undefined;
  return (product.variantStocks ?? []).find(
    (v) =>
      normalizeVariantToken(v.size) === normSize &&
      normalizeVariantToken(v.color) === normColor
  );
}

export function formatInvoiceItemVariants(item: {
  size?: string;
  color?: string;
  serialNumbers?: string[];
}): string {
  const parts: string[] = [];
  if (item.size?.trim()) parts.push(`سایز: ${item.size.trim()}`);
  if (item.color?.trim()) parts.push(`رنگ: ${item.color.trim()}`);
  if (item.serialNumbers && item.serialNumbers.length > 0) {
    parts.push(`سریال: ${item.serialNumbers.join('، ')}`);
  }
  return parts.join(' · ');
}

export function findProductBySerialOrVariantBarcode(
  products: Product[],
  rawQuery: string
): {
  product: Product;
  matchedSerial?: ProductSerialRecord;
  matchedVariant?: ProductVariantStock;
} | null {
  const q = normalizeVariantToken(rawQuery);
  if (!q) return null;

  // Prefer active products with matching in_stock serial
  for (const product of products) {
    const serialRec = (product.serialNumbers ?? []).find(
      (s) => normalizeVariantToken(s.serial) === q
    );
    if (serialRec) {
      return { product, matchedSerial: serialRec };
    }
  }

  for (const product of products) {
    const variantRec = (product.variantStocks ?? []).find(
      (v) => v.barcode && normalizeVariantToken(v.barcode) === q
    );
    if (variantRec) {
      return { product, matchedVariant: variantRec };
    }
  }

  return null;
}

export function applyInvoiceItemsToProductVariants(
  product: Product,
  invoiceType: InvoiceType,
  items: InvoiceItem[],
  invoiceMeta: {
    invoiceNumber: string;
    date: string;
    contactName: string;
  }
): Pick<Product, 'serialNumbers' | 'variantStocks' | 'sizes' | 'colors'> {
  let serialNumbers = product.serialNumbers ? [...product.serialNumbers] : undefined;
  let variantStocks = product.variantStocks ? [...product.variantStocks] : undefined;
  const sizesSet = new Set(product.sizes ?? []);
  const colorsSet = new Set(product.colors ?? []);

  for (const item of items) {
    const itemSize = item.size?.trim() || undefined;
    const itemColor = item.color?.trim() || undefined;
    if (itemSize) sizesSet.add(itemSize);
    if (itemColor) colorsSet.add(itemColor);

    // 1. Update serial records
    if (item.serialNumbers && item.serialNumbers.length > 0) {
      if (!serialNumbers) serialNumbers = [];
      for (const rawSer of item.serialNumbers) {
        const ser = rawSer.trim();
        if (!ser) continue;
        const normSer = normalizeVariantToken(ser);
        const existingIdx = serialNumbers.findIndex(
          (r) => normalizeVariantToken(r.serial) === normSer
        );
        if (invoiceType === 'purchase') {
          if (existingIdx >= 0) {
            serialNumbers[existingIdx] = {
              ...serialNumbers[existingIdx],
              size: itemSize ?? serialNumbers[existingIdx].size,
              color: itemColor ?? serialNumbers[existingIdx].color,
              status: 'in_stock',
              purchasePrice: item.unitPrice,
              purchaseInvoiceNumber: invoiceMeta.invoiceNumber,
              purchaseDate: invoiceMeta.date,
              salePrice: undefined,
              saleInvoiceNumber: undefined,
              saleDate: undefined,
              customerName: undefined,
            };
          } else {
            serialNumbers.push({
              serial: ser,
              size: itemSize,
              color: itemColor,
              status: 'in_stock',
              purchasePrice: item.unitPrice,
              purchaseInvoiceNumber: invoiceMeta.invoiceNumber,
              purchaseDate: invoiceMeta.date,
            });
          }
        } else {
          // sale
          if (existingIdx >= 0) {
            serialNumbers[existingIdx] = {
              ...serialNumbers[existingIdx],
              size: itemSize ?? serialNumbers[existingIdx].size,
              color: itemColor ?? serialNumbers[existingIdx].color,
              status: 'sold',
              salePrice: item.unitPrice,
              saleInvoiceNumber: invoiceMeta.invoiceNumber,
              saleDate: invoiceMeta.date,
              customerName: invoiceMeta.contactName,
            };
          } else {
            serialNumbers.push({
              serial: ser,
              size: itemSize,
              color: itemColor,
              status: 'sold',
              purchasePrice: item.unitCost,
              salePrice: item.unitPrice,
              saleInvoiceNumber: invoiceMeta.invoiceNumber,
              saleDate: invoiceMeta.date,
              customerName: invoiceMeta.contactName,
            });
          }
        }
      }
    }

    // 2. Update size/color variant stocks
    if (itemSize || itemColor) {
      if (!variantStocks) variantStocks = [];
      const normSize = normalizeVariantToken(itemSize);
      const normColor = normalizeVariantToken(itemColor);
      const idx = variantStocks.findIndex(
        (v) =>
          normalizeVariantToken(v.size) === normSize &&
          normalizeVariantToken(v.color) === normColor
      );
      const delta = invoiceType === 'sale' ? -item.quantity : item.quantity;
      if (idx >= 0) {
        variantStocks[idx] = {
          ...variantStocks[idx],
          stock: Math.max(0, variantStocks[idx].stock + delta),
        };
      } else {
        variantStocks.push({
          id: makeVariantId(itemSize, itemColor),
          size: itemSize,
          color: itemColor,
          stock: Math.max(0, delta),
        });
      }
    }
  }

  return {
    serialNumbers,
    variantStocks,
    sizes: sizesSet.size > 0 ? Array.from(sizesSet) : product.sizes,
    colors: colorsSet.size > 0 ? Array.from(colorsSet) : product.colors,
  };
}

export function reverseInvoiceItemsFromProductVariants(
  product: Product,
  invoiceType: InvoiceType,
  invoiceNumber: string,
  items: InvoiceItem[]
): Pick<Product, 'serialNumbers' | 'variantStocks'> {
  let serialNumbers = product.serialNumbers ? [...product.serialNumbers] : undefined;
  let variantStocks = product.variantStocks ? [...product.variantStocks] : undefined;

  for (const item of items) {
    // 1. Reverse serials
    if (serialNumbers && item.serialNumbers && item.serialNumbers.length > 0) {
      const targetSet = new Set(item.serialNumbers.map((s) => normalizeVariantToken(s)));
      if (invoiceType === 'purchase') {
        // Remove serials introduced by this purchase invoice
        serialNumbers = serialNumbers.filter(
          (r) =>
            !(
              targetSet.has(normalizeVariantToken(r.serial)) &&
              r.purchaseInvoiceNumber === invoiceNumber
            )
        );
      } else {
        // Mark sold serials back to in_stock
        serialNumbers = serialNumbers.map((r) =>
          targetSet.has(normalizeVariantToken(r.serial)) &&
          r.saleInvoiceNumber === invoiceNumber
            ? {
                ...r,
                status: 'in_stock',
                salePrice: undefined,
                saleInvoiceNumber: undefined,
                saleDate: undefined,
                customerName: undefined,
              }
            : r
        );
      }
    }

    // 2. Reverse variant stocks
    const itemSize = item.size?.trim() || undefined;
    const itemColor = item.color?.trim() || undefined;
    if (variantStocks && (itemSize || itemColor)) {
      const normSize = normalizeVariantToken(itemSize);
      const normColor = normalizeVariantToken(itemColor);
      const idx = variantStocks.findIndex(
        (v) =>
          normalizeVariantToken(v.size) === normSize &&
          normalizeVariantToken(v.color) === normColor
      );
      if (idx >= 0) {
        const delta = invoiceType === 'sale' ? item.quantity : -item.quantity;
        variantStocks[idx] = {
          ...variantStocks[idx],
          stock: Math.max(0, variantStocks[idx].stock + delta),
        };
      }
    }
  }

  return { serialNumbers, variantStocks };
}
