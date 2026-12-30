import React, { useMemo, useState } from 'react';
import {
  ArrowUpDown,
  BookOpen,
  FileSpreadsheet,
  History,
  Pencil,
  Plus,
  Search,
  ShoppingBag,
  Trash2,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { Invoice, JournalVoucher, Product } from '../types/store';
import {
  computeProductKardex,
  formatJalaliDate,
  formatToman,
  getMovementTypeLabel,
  todayISODate,
  toPersianDigits,
} from '../utils/format';
import { getInStockSerialCount } from '../utils/productVariants';
import { getPendingDeleteIdSet } from '../utils/pendingDeletions';
import { Modal } from './Modal';
import { ExcelImportModal } from './ExcelImportModal';
import { ProductEditorModal } from './ProductEditorModal';
import { JournalVoucherPreviewModal } from './JournalVoucherPreviewModal';
import { InvoicePreviewModal } from './InvoicePreviewModal';

type StockFilter = 'all' | 'low' | 'out' | 'inactive';

interface InventoryViewProps {
  onRestockProduct: (productId: string) => void;
  externalOpenCreate?: boolean;
  onExternalCreateHandled?: () => void;
}

export const InventoryView: React.FC<InventoryViewProps> = ({
  onRestockProduct,
  externalOpenCreate,
  onExternalCreateHandled,
}) => {
  const { state, addProduct, updateProduct, deleteProduct, adjustStock, pendingDeletions } = useStore();
  const [search, setSearch] = useState('');
  const [stockFilter, setStockFilter] = useState<StockFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState('all');

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [excelModalOpen, setExcelModalOpen] = useState(false);

  const [adjustTarget, setAdjustTarget] = useState<Product | null>(null);
  const [adjustDirection, setAdjustDirection] = useState<'in' | 'out'>('in');
  const [adjustQty, setAdjustQty] = useState('1');
  const [adjustNote, setAdjustNote] = useState('');

  const [kardexProductId, setKardexProductId] = useState<string | null>(null);
  const [previewVoucher, setPreviewVoucher] = useState<JournalVoucher | null>(null);
  const [previewInvoice, setPreviewInvoice] = useState<Invoice | null>(null);

  React.useEffect(() => {
    if (externalOpenCreate) {
      openCreateModal();
      onExternalCreateHandled?.();
    }
  }, [externalOpenCreate, onExternalCreateHandled]);

  const pendingDeleteProductIds = useMemo(
    () => getPendingDeleteIdSet(pendingDeletions, 'product'),
    [pendingDeletions]
  );

  const visibleProducts = useMemo(
    () => state.products.filter((p) => !pendingDeleteProductIds.has(p.id)),
    [state.products, pendingDeleteProductIds]
  );

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const p of visibleProducts) {
      if (p.category) set.add(p.category);
    }
    return Array.from(set);
  }, [visibleProducts]);

  const stats = useMemo(() => {
    let totalUnits = 0;
    let totalCostValue = 0;
    let totalSaleValue = 0;
    let lowCount = 0;
    let outCount = 0;

    for (const p of visibleProducts) {
      totalUnits += p.stock;
      totalCostValue += p.stock * p.purchasePrice;
      totalSaleValue += p.stock * p.salePrice;
      if (p.stock === 0) outCount++;
      else if (p.stock <= p.minStock) lowCount++;
    }

    return {
      productCount: visibleProducts.length,
      totalUnits,
      totalCostValue,
      totalSaleValue,
      lowCount,
      outCount,
    };
  }, [visibleProducts]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return visibleProducts.filter((p) => {
      if (stockFilter === 'low' && (p.stock === 0 || p.stock > p.minStock)) return false;
      if (stockFilter === 'out' && p.stock > 0) return false;
      if (stockFilter === 'inactive' && p.isActive !== false) return false;
      if (categoryFilter !== 'all' && p.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode ?? '').toLowerCase().includes(q) ||
        (p.alternateBarcodes ?? []).some((b) => b.toLowerCase().includes(q)) ||
        p.category.toLowerCase().includes(q) ||
        (p.subCategory ?? '').toLowerCase().includes(q) ||
        (p.sizes ?? []).some((s) => s.toLowerCase().includes(q)) ||
        (p.colors ?? []).some((c) => c.toLowerCase().includes(q)) ||
        (p.serialNumbers ?? []).some((rec) => rec.serial.toLowerCase().includes(q)) ||
        (p.variantStocks ?? []).some((vs) => (vs.barcode ?? '').toLowerCase().includes(q))
      );
    });
  }, [visibleProducts, search, stockFilter, categoryFilter]);

  function openCreateModal() {
    setEditingProduct(null);
    setEditorOpen(true);
  }

  function openEditModal(product: Product) {
    setEditingProduct(product);
    setEditorOpen(true);
  }

  function handleSaveFromEditor(data: Omit<Product, 'id' | 'createdAt'>, existingId: string | null) {
    if (existingId) {
      const { stock: _ignoreStock, ...rest } = data;
      void _ignoreStock;
      updateProduct(existingId, rest);
    } else {
      addProduct(data);
    }
  }

  function handleAdjustSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!adjustTarget) return;
    const qty = Math.floor(Number(adjustQty) || 0);
    if (qty <= 0) return;
    const delta = adjustDirection === 'in' ? qty : -qty;
    const ok = adjustStock(adjustTarget.id, delta, adjustNote.trim(), todayISODate());
    if (ok) {
      setAdjustTarget(null);
      setAdjustQty('1');
      setAdjustNote('');
    }
  }

  const kardexProduct = useMemo(
    () => state.products.find((p) => p.id === kardexProductId) ?? null,
    [state.products, kardexProductId]
  );

  const kardexRows = useMemo(() => {
    if (!kardexProduct) return [];
    return computeProductKardex(kardexProduct, state.stockMovements);
  }, [kardexProduct, state.stockMovements]);

  return (
    <div className="space-y-6">
      {/* Inventory Valuation Strip */}
      <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-200">
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">تنوع و تعداد کل انبار</div>
          <div className="mt-2 text-xl font-bold text-slate-900 tabular-nums">
            {toPersianDigits(stats.productCount)} کالا · {toPersianDigits(stats.totalUnits)} واحد
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">ارزش انبار (به قیمت خرید)</div>
          <div className="mt-2 text-xl font-bold text-slate-900 tabular-nums">
            {formatToman(stats.totalCostValue)}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">ارزش فروش موجودی فعلی</div>
          <div className="mt-2 text-xl font-bold text-teal-800 tabular-nums">
            {formatToman(stats.totalSaleValue)}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">وضعیت هشدار موجودی</div>
          <div className="mt-2 text-sm font-semibold tabular-nums flex items-center gap-2">
            <span className="text-amber-700">{toPersianDigits(stats.lowCount)} کم‌موجود</span>
            <span className="text-slate-300">·</span>
            <span className="text-red-700">{toPersianDigits(stats.outCount)} ناموجود</span>
          </div>
        </div>
      </div>

      {/* Main Inventory Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
              {(
                [
                  ['all', 'همه کالاها'],
                  ['low', 'نزدیک به اتمام'],
                  ['out', 'ناموجود'],
                  ['inactive', 'غیرفعال'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStockFilter(key)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    stockFilter === key
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
            >
              <option value="all">همه گروه‌های کالا</option>
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 lg:w-60">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="نام، کد کالا یا بارکد..."
                className="w-full pr-9 pl-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700 focus:bg-white transition-colors"
              />
            </div>
            <button
              type="button"
              onClick={() => setExcelModalOpen(true)}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-teal-800 bg-white border border-teal-200 hover:bg-teal-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>ایمپورت اکسل</span>
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>تعریف کالای جدید</span>
            </button>
          </div>
        </div>

        {filteredProducts.length === 0 ? (
          <div className="py-16 px-6 text-center">
            <p className="text-sm font-medium text-slate-700">کالایی مطابق فیلتر انتخابی یافت نشد.</p>
            <button
              type="button"
              onClick={openCreateModal}
              className="mt-4 inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>افزودن کالا به انبار</span>
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4 whitespace-nowrap">کد / بارکد</th>
                  <th className="py-3 px-4">نام کالا، گروه و آدرس انبار</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">قیمت خرید</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">قیمت فروش</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">موجودی فعلی</th>
                  <th className="py-3 px-4 whitespace-nowrap">وضعیت انبار</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">عملیات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredProducts.map((product) => {
                  const isOut = product.stock === 0;
                  const isLow = !isOut && product.stock <= product.minStock;
                  const isInactive = product.isActive === false;
                  const statusLabel = isInactive
                    ? 'غیرفعال'
                    : isOut
                      ? 'ناموجود'
                      : isLow
                        ? `کم‌موجود (حداقل ${toPersianDigits(product.minStock)})`
                        : 'موجودی کافی';
                  const statusColor = isInactive
                    ? 'text-slate-500'
                    : isOut
                      ? 'text-red-700'
                      : isLow
                        ? 'text-amber-700'
                        : 'text-emerald-700';

                  const locationParts = [
                    product.warehouseNumber,
                    product.aisleNumber,
                    product.shelfNumber,
                  ].filter(Boolean);

                  return (
                    <tr
                      key={product.id}
                      className={`hover:bg-slate-50/80 transition-colors ${
                        isInactive ? 'opacity-65' : ''
                      }`}
                    >
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        <div className="font-semibold text-slate-700 tabular-nums">{product.sku}</div>
                        {product.barcode && (
                          <div className="text-[11px] text-slate-400 tabular-nums mt-0.5">
                            {product.barcode}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => openEditModal(product)}
                          className="font-semibold text-slate-900 hover:text-teal-700 transition-colors text-right"
                        >
                          {product.name}
                        </button>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {[
                            product.category,
                            product.subCategory,
                            product.majorUnit && (product.unitConversionRatio ?? 1) > 1
                              ? `هر ${product.majorUnit} = ${toPersianDigits(product.unitConversionRatio ?? 1)} ${product.unit}`
                              : null,
                            product.isWeighted ? 'کالای وزنی' : null,
                            product.trackSerial || (product.serialNumbers && product.serialNumbers.length > 0)
                              ? `سریال‌دار (${toPersianDigits(getInStockSerialCount(product))} موجود)`
                              : null,
                            product.sizes && product.sizes.length > 0
                              ? `سایز: ${product.sizes.slice(0, 4).join('، ')}${product.sizes.length > 4 ? '…' : ''}`
                              : null,
                            product.colors && product.colors.length > 0
                              ? `رنگ: ${product.colors.slice(0, 4).join('، ')}${product.colors.length > 4 ? '…' : ''}`
                              : null,
                            locationParts.length > 0 ? locationParts.join(' / ') : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-left text-slate-600 tabular-nums whitespace-nowrap">
                        {formatToman(product.purchasePrice)}
                      </td>
                      <td className="py-3 px-4 text-left whitespace-nowrap">
                        <div className="font-semibold text-slate-900 tabular-nums">
                          {formatToman(product.salePrice)}
                        </div>
                        {product.priceRules && product.priceRules.length > 0 && (
                          <div className="text-[11px] text-teal-700 tabular-nums">
                            {toPersianDigits(product.priceRules.length)} سطح قیمت اختصاصی
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-left font-bold text-slate-900 tabular-nums whitespace-nowrap">
                        {toPersianDigits(product.stock)}{' '}
                        <span className="text-xs font-normal text-slate-500">{product.unit}</span>
                      </td>
                      <td className={`py-3 px-4 text-xs font-medium whitespace-nowrap ${statusColor}`}>
                        {statusLabel}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setKardexProductId(product.id)}
                            className="p-1.5 text-slate-500 hover:text-teal-700 hover:bg-teal-50 rounded-md transition-colors"
                            title="کاردکس و گردش انبار کالا"
                          >
                            <History className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setAdjustTarget(product);
                              setAdjustDirection('in');
                              setAdjustQty('1');
                              setAdjustNote('');
                            }}
                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors"
                            title="تعدیل موجودی / انبارگردانی"
                          >
                            <ArrowUpDown className="w-4 h-4" />
                          </button>
                          {(isOut || isLow) && (
                            <button
                              type="button"
                              onClick={() => onRestockProduct(product.id)}
                              className="p-1.5 text-amber-700 hover:bg-amber-50 rounded-md transition-colors"
                              title="ثبت فاکتور خرید برای شارژ موجودی"
                            >
                              <ShoppingBag className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEditModal(product)}
                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors"
                            title="ویرایش پرونده کامل کالا"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteProduct(product.id)}
                            className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors"
                            title="حذف کالا"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Large 5-Tab Product Editor Modal */}
      <ProductEditorModal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        editingProduct={editingProduct}
        suggestedSku={`P-${1001 + state.products.length}`}
        onSave={handleSaveFromEditor}
        onRequestReopen={() => setEditorOpen(true)}
      />

      {/* Stock Adjustment Modal */}
      <Modal
        open={Boolean(adjustTarget)}
        onClose={() => setAdjustTarget(null)}
        title={adjustTarget ? `تعدیل موجودی انبار — ${adjustTarget.name}` : ''}
        subtitle={
          adjustTarget
            ? `موجودی فعلی: ${toPersianDigits(adjustTarget.stock)} ${adjustTarget.unit}`
            : undefined
        }
      >
        {adjustTarget && (
          <form onSubmit={handleAdjustSubmit} className="space-y-4">
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setAdjustDirection('in')}
                className={`py-2 text-xs font-medium rounded-md transition-colors ${
                  adjustDirection === 'in'
                    ? 'bg-white text-emerald-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                افزایش موجودی (ورود به انبار)
              </button>
              <button
                type="button"
                onClick={() => setAdjustDirection('out')}
                className={`py-2 text-xs font-medium rounded-md transition-colors ${
                  adjustDirection === 'out'
                    ? 'bg-white text-red-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                کسر موجودی (ضایعات / کسری)
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                تعداد ({adjustTarget.unit})
              </label>
              <input
                type="number"
                min={1}
                max={adjustDirection === 'out' ? adjustTarget.stock : undefined}
                value={adjustQty}
                onChange={(e) => setAdjustQty(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                علت تعدیل موجودی
              </label>
              <input
                type="text"
                value={adjustNote}
                onChange={(e) => setAdjustNote(e.target.value)}
                placeholder="مثلاً: مغایرت شمارش انبارگردانی یا کالای آسیب‌دیده"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
            </div>

            <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
              >
                انصراف
              </button>
              <button
                type="submit"
                className="px-5 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
              >
                ثبت سند انبار
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Product Kardex (Stock Movement Ledger) Modal */}
      <Modal
        open={Boolean(kardexProduct)}
        onClose={() => setKardexProductId(null)}
        title={kardexProduct ? `کاردکس و گردش انبار — ${kardexProduct.name}` : ''}
        subtitle={
          kardexProduct
            ? `کد ${kardexProduct.sku} · موجودی فعلی: ${toPersianDigits(kardexProduct.stock)} ${kardexProduct.unit}`
            : undefined
        }
        size="xl"
      >
        {kardexProduct && (
          <div className="space-y-4">
            {kardexRows.length === 0 ? (
              <div className="py-10 text-center text-sm text-slate-500">
                هنوز هیچ ورود یا خروجی برای این کالا ثبت نشده است.
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs text-right">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="py-2.5 px-3 whitespace-nowrap">تاریخ</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">نوع حرکت</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">شماره سند</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">سند حسابداری</th>
                      <th className="py-2.5 px-3">شرح</th>
                      <th className="py-2.5 px-3 text-left whitespace-nowrap">وارده</th>
                      <th className="py-2.5 px-3 text-left whitespace-nowrap">صادره</th>
                      <th className="py-2.5 px-3 text-left whitespace-nowrap">مانده انبار</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {kardexRows.map((m) => {
                      const matchedInv = m.referenceNumber
                        ? state.invoices.find((inv) => inv.invoiceNumber === m.referenceNumber)
                        : undefined;
                      const matchedVoucher =
                        (m.journalVoucherId
                          ? state.journalVouchers.find((v) => v.id === m.journalVoucherId)
                          : undefined) ??
                        state.journalVouchers.find((v) => v.linkedStockMovementId === m.id) ??
                        (matchedInv
                          ? state.journalVouchers.find((v) => v.linkedInvoiceId === matchedInv.id)
                          : undefined);

                      return (
                        <tr key={m.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-3 text-slate-600 tabular-nums whitespace-nowrap">
                            {formatJalaliDate(m.date)}
                          </td>
                          <td className="py-2.5 px-3 font-medium text-slate-800 whitespace-nowrap">
                            {getMovementTypeLabel(m.type)}
                          </td>
                          <td className="py-2.5 px-3 text-slate-600 tabular-nums whitespace-nowrap">
                            {matchedInv ? (
                              <button
                                type="button"
                                onClick={() => setPreviewInvoice(matchedInv)}
                                className="text-teal-800 font-semibold hover:underline"
                              >
                                {m.referenceNumber}
                              </button>
                            ) : (
                              m.referenceNumber ?? '—'
                            )}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap tabular-nums">
                            {matchedVoucher ? (
                              <button
                                type="button"
                                onClick={() => setPreviewVoucher(matchedVoucher)}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 hover:bg-indigo-100 border border-indigo-200 text-[10px] font-semibold"
                              >
                                <BookOpen className="w-2.5 h-2.5" />
                                <span>{matchedVoucher.voucherNumber}</span>
                              </button>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-slate-700">{m.note}</td>
                          <td className="py-2.5 px-3 text-left font-semibold text-emerald-700 tabular-nums whitespace-nowrap">
                            {m.quantityDelta > 0 ? `+${toPersianDigits(m.quantityDelta)}` : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-left font-semibold text-red-700 tabular-nums whitespace-nowrap">
                            {m.quantityDelta < 0 ? toPersianDigits(Math.abs(m.quantityDelta)) : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-left font-bold text-slate-900 tabular-nums whitespace-nowrap">
                            {toPersianDigits(m.runningStock)} {kardexProduct.unit}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Modal>

      <ExcelImportModal
        open={excelModalOpen}
        onClose={() => setExcelModalOpen(false)}
        entityType="products"
      />
      <JournalVoucherPreviewModal
        voucher={previewVoucher}
        onClose={() => setPreviewVoucher(null)}
        onOpenInvoice={(invId) => {
          const found = state.invoices.find((i) => i.id === invId);
          if (found) setPreviewInvoice(found);
        }}
      />
      <InvoicePreviewModal
        invoice={previewInvoice}
        onClose={() => setPreviewInvoice(null)}
      />
    </div>
  );
};
