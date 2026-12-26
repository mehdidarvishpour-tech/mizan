import type { CachedContactRow, CachedProductRow } from './offlineQueueDb';
import type { OfflineCatalogProduct, OfflineSaleItem } from './offlineSales';
import { normalizeDigits } from './restaurant';
import type { Contact, Product } from '../types/store';

export const MOBILE_OFFLINE_DRAFT_KEY = 'mobile_offline_invoice_draft_v1';

export type OfflineMobilePayOption = 'cash' | 'pos' | 'card_to_card' | 'barter' | 'credit';

export interface MobileOfflineInvoiceDraft {
  editingOfflineId: string | null;
  date: string;
  cart: OfflineSaleItem[];
  orderDiscount: string;
  payOption: OfflineMobilePayOption;
  notes: string;
  selectedContactId: string;
  customContactName: string;
  customContactPhone: string;
  updatedAt: string;
}

export function mapProductsToCachedRows(products: Product[]): CachedProductRow[] {
  return products
    .filter((p) => p.isActive !== false)
    .map((p) => ({
      id: p.id,
      sku: p.sku,
      barcode: p.barcode,
      alternateBarcodes: p.alternateBarcodes,
      pluCode: p.pluCode,
      isWeighted: p.isWeighted,
      name: p.name,
      category: p.category || '',
      unit: p.unit || 'عدد',
      purchasePrice: p.purchasePrice ?? 0,
      salePrice: p.salePrice ?? 0,
      stock: p.stock ?? 0,
      minStock: p.minStock ?? 0,
      rowVersionHex: '',
    }));
}

export function mapContactsToCachedRows(contacts: Contact[]): CachedContactRow[] {
  return contacts.map((c) => ({
    id: c.id,
    code: c.code,
    fullName: c.name,
    contactType: c.role,
    phone: c.phone,
    mobile: c.phone,
    rowVersionHex: '',
  }));
}

export function cachedRowToCatalogProduct(row: CachedProductRow): OfflineCatalogProduct {
  return {
    id: row.id,
    sku: row.sku,
    barcode: row.barcode,
    name: row.name,
    category: row.category,
    unit: row.unit as OfflineCatalogProduct['unit'],
    salePrice: row.salePrice,
    stock: row.stock,
  };
}

/**
 * Matches a scanned barcode (or scale weighted barcode, alternate barcode, SKU, PLU)
 * strictly against the local IndexedDB cached product list — 100% offline.
 */
export function matchBarcodeInCachedProducts(
  rawCode: string,
  products: CachedProductRow[],
  options?: {
    scaleEnabled?: boolean;
    scalePrefix?: string;
    scaleWeightDigits?: number;
    scaleMode?: 'weight' | 'price';
  }
): { product: CachedProductRow; quantity: number; unitPriceOverride?: number } | null {
  const code = normalizeDigits(rawCode).trim();
  if (!code) return null;
  const lower = code.toLowerCase();

  // 1. Optional weighted scale barcode (e.g. 20PPPPWWWWW[C])
  if (options?.scaleEnabled && /^\d{12,13}$/.test(code)) {
    const prefix = normalizeDigits(options.scalePrefix || '20');
    if (prefix && code.startsWith(prefix)) {
      const valueDigits = Math.max(3, Math.min(7, options.scaleWeightDigits ?? 5));
      const pluStart = prefix.length;
      const pluEnd = Math.max(pluStart + 1, code.length - 1 - valueDigits);
      const pluCode = code.slice(pluStart, pluEnd);
      const rawVal = Number(code.slice(pluEnd, pluEnd + valueDigits)) || 0;
      const scaleProd = products.find(
        (p) =>
          p.pluCode && normalizeDigits(p.pluCode).padStart(pluCode.length, '0') === pluCode
      );
      if (scaleProd) {
        if ((options.scaleMode ?? 'weight') === 'price') {
          return { product: scaleProd, quantity: 1, unitPriceOverride: rawVal };
        }
        return {
          product: scaleProd,
          quantity: Math.max(0.01, Number((rawVal / 1000).toFixed(3))),
        };
      }
    }
  }

  // 2. Exact barcode / alternateBarcodes / SKU / PLU
  const exact =
    products.find((p) => p.barcode && normalizeDigits(p.barcode) === code) ??
    products.find((p) =>
      p.alternateBarcodes?.some((alt) => normalizeDigits(alt) === code)
    ) ??
    products.find((p) => normalizeDigits(p.sku).toLowerCase() === lower) ??
    products.find((p) => p.pluCode && normalizeDigits(p.pluCode) === code);

  if (!exact) return null;
  return { product: exact, quantity: 1 };
}

/**
 * Adds or increments a product in the offline cart immutably.
 * New/updated items are placed cleanly while preserving order for predictable mobile scanning.
 */
export function addOrIncrementOfflineCartItem(
  cart: OfflineSaleItem[],
  product: OfflineCatalogProduct,
  qtyToAdd = 1,
  unitPriceOverride?: number
): OfflineSaleItem[] {
  const unitPrice = typeof unitPriceOverride === 'number' ? unitPriceOverride : product.salePrice;
  const idx = cart.findIndex(
    (item) => item.productId === product.id && item.unitPrice === unitPrice
  );
  if (idx >= 0) {
    const next = [...cart];
    const existing = next[idx];
    const nextQty = Number((existing.quantity + qtyToAdd).toFixed(3));
    next[idx] = {
      ...existing,
      quantity: nextQty,
      lineTotal: Math.max(0, Math.round(nextQty * existing.unitPrice - existing.lineDiscount)),
    };
    return next;
  }
  const cleanQty = Number(qtyToAdd.toFixed(3));
  return [
    {
      productId: product.id,
      productName: product.name,
      sku: product.sku,
      barcode: product.barcode,
      unit: product.unit,
      quantity: cleanQty,
      unitPrice,
      lineDiscount: 0,
      lineTotal: Math.max(0, Math.round(cleanQty * unitPrice)),
    },
    ...cart,
  ];
}

export function isDraftMeaningful(draft: MobileOfflineInvoiceDraft | null | undefined): boolean {
  if (!draft) return false;
  return (
    draft.cart.length > 0 ||
    draft.notes.trim().length > 0 ||
    Number(normalizeDigits(draft.orderDiscount)) > 0 ||
    Boolean(draft.selectedContactId)
  );
}
