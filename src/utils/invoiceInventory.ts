import type { Invoice, InvoiceItem, Product } from '../types/store';

export interface StockDeficitItem {
  productId: string;
  productName: string;
  unit: string;
  currentStock: number;
  resultingStock: number;
  shortage: number;
}

export type InvoiceDeleteStockPlan =
  | {
      ok: true;
      reverseDeltaByProduct: Map<string, number>;
      itemsByProduct: Map<string, InvoiceItem[]>;
      nextStockByProduct: Map<string, number>;
      deficits: StockDeficitItem[];
    }
  | {
      ok: false;
      error: string;
      deficits: StockDeficitItem[];
    };

/**
 * Computes exact post-delete stock values WITHOUT clamping deficits to zero.
 * Rejects deleting a purchase invoice when doing so would make stock negative
 * and allowNegativeStock is disabled.
 */
export function computeInvoiceDeleteStockPlan(params: {
  invoice: Invoice;
  products: Product[];
  allowNegativeStock: boolean;
}): InvoiceDeleteStockPlan {
  const { invoice, products, allowNegativeStock } = params;
  const reverseDeltaByProduct = new Map<string, number>();
  const itemsByProduct = new Map<string, InvoiceItem[]>();

  for (const item of invoice.items) {
    const delta = invoice.type === 'sale' ? item.quantity : -item.quantity;
    reverseDeltaByProduct.set(
      item.productId,
      (reverseDeltaByProduct.get(item.productId) ?? 0) + delta
    );
    const list = itemsByProduct.get(item.productId) ?? [];
    list.push(item);
    itemsByProduct.set(item.productId, list);
  }

  const nextStockByProduct = new Map<string, number>();
  const deficits: StockDeficitItem[] = [];

  for (const prod of products) {
    const delta = reverseDeltaByProduct.get(prod.id);
    if (delta === undefined) continue;
    const resultingStock = prod.stock + delta;
    nextStockByProduct.set(prod.id, resultingStock);
    if (resultingStock < 0) {
      deficits.push({
        productId: prod.id,
        productName: prod.name,
        unit: prod.unit,
        currentStock: prod.stock,
        resultingStock,
        shortage: Math.abs(resultingStock),
      });
    }
  }

  if (invoice.type === 'purchase' && !allowNegativeStock && deficits.length > 0) {
    const first = deficits[0];
    const extraCount = deficits.length - 1;
    const suffix = extraCount > 0 ? ` و ${extraCount} کالای دیگر` : '';
    return {
      ok: false,
      deficits,
      error: `امکان حذف فاکتور خرید ${invoice.invoiceNumber} وجود ندارد؛ حذف آن باعث منفی شدن موجودی کالای «${first.productName}»${suffix} می‌شود (موجودی فعلی: ${first.currentStock} ${first.unit}، پس از حذف: ${first.resultingStock} ${first.unit}).`,
    };
  }

  return {
    ok: true,
    reverseDeltaByProduct,
    itemsByProduct,
    nextStockByProduct,
    deficits,
  };
}
