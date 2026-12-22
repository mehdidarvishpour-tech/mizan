import React, { useEffect, useMemo, useState } from 'react';
import { FileSpreadsheet, Pencil, Plus, Search, Trash2, Warehouse as WarehouseIcon } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { Warehouse, WarehouseType } from '../types/store';
import { formatToman, toPersianDigits } from '../utils/format';
import { Modal } from './Modal';
import { ExcelImportModal } from './ExcelImportModal';

type FilterMode = 'all' | 'active' | 'inactive';

const WAREHOUSE_TYPE_LABELS: Record<WarehouseType, string> = {
  main: 'انبار اصلی',
  shop: 'فروشگاه / ویترین',
  branch: 'شعبه',
  waste: 'ضایعات و مرجوعی',
  virtual: 'انبار مجازی',
};

interface WarehousesViewProps {
  externalOpenCreate?: boolean;
  onExternalCreateHandled?: () => void;
}

const SwitchRow: React.FC<{
  title: string;
  description: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}> = ({ title, description, checked, onChange }) => (
  <div className="flex items-center justify-between gap-4 p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
    <div>
      <div className="text-xs font-bold text-slate-900">{title}</div>
      <div className="text-[11px] text-slate-500 mt-0.5">{description}</div>
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
        checked ? 'bg-teal-700' : 'bg-slate-300'
      }`}
    >
      <span
        className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
          checked ? '-translate-x-5' : 'translate-x-0'
        }`}
      />
    </button>
  </div>
);

export const WarehousesView: React.FC<WarehousesViewProps> = ({
  externalOpenCreate = false,
  onExternalCreateHandled,
}) => {
  const { state, addWarehouse, updateWarehouse, deleteWarehouse } = useStore();
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [search, setSearch] = useState('');

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [editingWarehouse, setEditingWarehouse] = useState<Warehouse | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Warehouse | null>(null);
  const [formError, setFormError] = useState('');

  // Form fields
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [type, setType] = useState<WarehouseType>('branch');
  const [manager, setManager] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [isDefault, setIsDefault] = useState(false);
  const [notes, setNotes] = useState('');

  const openCreateModal = () => {
    setEditingWarehouse(null);
    setFormError('');
    setCode(`انبار ${toPersianDigits(state.warehouses.length + 1)}`);
    setName('');
    setType('branch');
    setManager('');
    setPhone('');
    setAddress('');
    setIsActive(true);
    setIsDefault(state.warehouses.length === 0);
    setNotes('');
    setModalOpen(true);
  };

  const openEditModal = (wh: Warehouse) => {
    setEditingWarehouse(wh);
    setFormError('');
    setCode(wh.code);
    setName(wh.name);
    setType(wh.type);
    setManager(wh.manager ?? '');
    setPhone(wh.phone ?? '');
    setAddress(wh.address ?? '');
    setIsActive(wh.isActive);
    setIsDefault(Boolean(wh.isDefault));
    setNotes(wh.notes ?? '');
    setModalOpen(true);
  };

  useEffect(() => {
    if (externalOpenCreate) {
      openCreateModal();
      onExternalCreateHandled?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalOpenCreate]);

  // Compute product count and stock value per warehouse
  const warehouseStatsMap = useMemo(() => {
    const map = new Map<string, { productCount: number; totalUnits: number; stockValue: number }>();
    for (const wh of state.warehouses) {
      let productCount = 0;
      let totalUnits = 0;
      let stockValue = 0;
      for (const p of state.products) {
        if (p.warehouseNumber === wh.code || p.warehouseNumber === wh.name) {
          productCount += 1;
          totalUnits += p.stock;
          stockValue += p.stock * p.purchasePrice;
        }
      }
      map.set(wh.id, { productCount, totalUnits, stockValue });
    }
    return map;
  }, [state.warehouses, state.products]);

  const summary = useMemo(() => {
    const totalCount = state.warehouses.length;
    const activeCount = state.warehouses.filter((w) => w.isActive).length;
    let assignedProducts = 0;
    let totalStockValue = 0;
    for (const stats of warehouseStatsMap.values()) {
      assignedProducts += stats.productCount;
      totalStockValue += stats.stockValue;
    }
    return { totalCount, activeCount, assignedProducts, totalStockValue };
  }, [state.warehouses, warehouseStatsMap]);

  const filteredWarehouses = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.warehouses.filter((w) => {
      if (filterMode === 'active' && !w.isActive) return false;
      if (filterMode === 'inactive' && w.isActive) return false;
      if (!q) return true;
      return (
        w.code.toLowerCase().includes(q) ||
        w.name.toLowerCase().includes(q) ||
        (w.manager ?? '').toLowerCase().includes(q) ||
        (w.address ?? '').toLowerCase().includes(q) ||
        (w.phone ?? '').toLowerCase().includes(q)
      );
    });
  }, [state.warehouses, filterMode, search]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    const payload = {
      code: code.trim(),
      name: name.trim(),
      type,
      manager: manager.trim() || undefined,
      phone: phone.trim() || undefined,
      address: address.trim() || undefined,
      isActive,
      isDefault: editingWarehouse?.isDefault ? true : isDefault,
      notes: notes.trim() || undefined,
    };

    const result = editingWarehouse
      ? updateWarehouse(editingWarehouse.id, payload)
      : addWarehouse(payload);

    if (!result.ok) {
      setFormError(result.error ?? 'خطا در ثبت اطلاعات انبار.');
      return;
    }
    setModalOpen(false);
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    deleteWarehouse(deleteTarget.id);
    setDeleteTarget(null);
  };

  return (
    <div className="space-y-6">
      {/* 4-Column Summary KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">تعداد کل انبارها</div>
          <div className="text-xl sm:text-2xl font-bold text-slate-900 mt-1.5 tabular-nums">
            {toPersianDigits(summary.totalCount)}
            <span className="text-xs font-normal text-slate-500 mr-1.5">انبار</span>
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">انبارهای فعال</div>
          <div className="text-xl sm:text-2xl font-bold text-teal-800 mt-1.5 tabular-nums">
            {toPersianDigits(summary.activeCount)}
            <span className="text-xs font-normal text-slate-500 mr-1.5">مورد</span>
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">اقلام تخصیص‌یافته</div>
          <div className="text-xl sm:text-2xl font-bold text-slate-900 mt-1.5 tabular-nums">
            {toPersianDigits(summary.assignedProducts)}
            <span className="text-xs font-normal text-slate-500 mr-1.5">ردیف کالا</span>
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">ارزش کل موجودی انبارها</div>
          <div className="text-lg sm:text-xl font-bold text-slate-900 mt-1.5 tabular-nums">
            {formatToman(summary.totalStockValue)}
          </div>
        </div>
      </div>

      {/* Main Table Card */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {/* Toolbar */}
        <div className="p-4 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1 min-w-0">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="جستجو با کد، نام، مسئول یا نشانی انبار..."
                className="w-full pr-9 pl-3 py-2 text-xs sm:text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
            </div>

            <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg self-start">
              {(
                [
                  { id: 'all', label: 'همه' },
                  { id: 'active', label: 'فعال' },
                  { id: 'inactive', label: 'غیرفعال' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setFilterMode(item.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    filterMode === item.id
                      ? 'bg-white text-teal-800 font-semibold shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>ایمپورت اکسل</span>
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs sm:text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>تعریف انبار جدید</span>
            </button>
          </div>
        </div>

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm text-right">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="py-3 px-4 whitespace-nowrap">کد انبار</th>
                <th className="py-3 px-4 whitespace-nowrap">نام و نوع انبار</th>
                <th className="py-3 px-4 whitespace-nowrap">مسئول انبار / تماس</th>
                <th className="py-3 px-4 text-center whitespace-nowrap">تعداد کالا</th>
                <th className="py-3 px-4 text-left whitespace-nowrap">ارزش موجودی (قیمت خرید)</th>
                <th className="py-3 px-4 text-center whitespace-nowrap">وضعیت</th>
                <th className="py-3 px-4 text-center whitespace-nowrap">عملیات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredWarehouses.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-400">
                    <div className="flex flex-col items-center gap-2">
                      <WarehouseIcon className="w-8 h-8 text-slate-300" />
                      <span className="text-xs sm:text-sm">
                        هیچ انباری مطابق با فیلتر فعلی یافت نشد.
                      </span>
                    </div>
                  </td>
                </tr>
              ) : (
                filteredWarehouses.map((wh) => {
                  const stats = warehouseStatsMap.get(wh.id) ?? {
                    productCount: 0,
                    totalUnits: 0,
                    stockValue: 0,
                  };
                  return (
                    <tr key={wh.id} className="hover:bg-slate-50 transition-colors">
                      <td className="py-3.5 px-4 font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                        {wh.code}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-slate-900">{wh.name}</div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {WAREHOUSE_TYPE_LABELS[wh.type]}
                          {wh.isDefault && (
                            <>
                              <span className="mx-1.5 text-slate-300">·</span>
                              <span className="text-teal-700 font-medium">پیش‌فرض</span>
                            </>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="text-slate-800">{wh.manager || '—'}</div>
                        <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                          {wh.phone || wh.address || '—'}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-center tabular-nums">
                        <div className="font-semibold text-slate-900">
                          {toPersianDigits(stats.productCount)} کالا
                        </div>
                        {stats.totalUnits > 0 && (
                          <div className="text-[11px] text-slate-500">
                            {toPersianDigits(stats.totalUnits)} واحد
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-left font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                        {formatToman(stats.stockValue)}
                      </td>
                      <td className="py-3.5 px-4 text-center whitespace-nowrap">
                        <span
                          className={`text-xs font-semibold ${
                            wh.isActive ? 'text-emerald-700' : 'text-slate-500'
                          }`}
                        >
                          {wh.isActive ? 'فعال' : 'غیرفعال'}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditModal(wh)}
                            className="p-1.5 text-slate-500 hover:text-teal-700 hover:bg-teal-50 rounded-md transition-colors"
                            title="ویرایش انبار"
                            aria-label="ویرایش انبار"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(wh)}
                            className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors"
                            title="حذف انبار"
                            aria-label="حذف انبار"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create / Edit Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingWarehouse ? `ویرایش انبار — ${editingWarehouse.name}` : 'تعریف انبار جدید'}
        subtitle="مشخصات انبار، نوع کاربری، مسئول انبار و وضعیت پیش‌فرض را وارد کنید."
        size="lg"
      >
        <form onSubmit={handleSubmit} className="space-y-5">
          {formError && (
            <div className="p-3 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                کد انبار *
              </label>
              <input
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="مثلاً: انبار ۴ یا WH-04"
                className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                نام انبار *
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="مثلاً: انبار مرکزی جاده مخصوص"
                className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                نوع انبار
              </label>
              <select
                value={type}
                onChange={(e) => setType(e.target.value as WarehouseType)}
                className="w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              >
                {(Object.keys(WAREHOUSE_TYPE_LABELS) as WarehouseType[]).map((k) => (
                  <option key={k} value={k}>
                    {WAREHOUSE_TYPE_LABELS[k]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                نام مسئول / انباردار
              </label>
              <input
                type="text"
                value={manager}
                onChange={(e) => setManager(e.target.value)}
                placeholder="مثلاً: علیرضا مرادی"
                className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                تلفن تماس
              </label>
              <input
                type="text"
                dir="ltr"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="021-88001122"
                className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg text-left tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              نشانی کامل انبار
            </label>
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="خیابان، پلاک، واحد یا شهرک صنعتی..."
              className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <SwitchRow
              title="وضعیت انبار: فعال"
              description="انبارهای غیرفعال برای تخصیص کالای جدید پیشنهاد نمی‌شوند."
              checked={isActive}
              onChange={setIsActive}
            />
            <SwitchRow
              title="انبار پیش‌فرض فروشگاه"
              description="هنگام تعریف کالای جدید، این انبار به‌طور خودکار انتخاب می‌شود."
              checked={editingWarehouse?.isDefault ? true : isDefault}
              onChange={(v) => {
                if (editingWarehouse?.isDefault && !v) return;
                setIsDefault(v);
              }}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              توضیحات تکمیلی
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="ساعت کاری، شرایط نگهداری (مثلاً سردخانه) یا یادداشت‌های انبارداری..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
            >
              انصراف
            </button>
            <button
              type="submit"
              className="px-5 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
            >
              {editingWarehouse ? 'ذخیره تغییرات انبار' : 'ایجاد انبار'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="تأیید حذف انبار"
        size="md"
      >
        {deleteTarget && (
          <div className="space-y-4">
            <p className="text-sm text-slate-700 leading-7">
              آیا از حذف انبار{' '}
              <strong className="text-slate-900">
                «{deleteTarget.name}» ({deleteTarget.code})
              </strong>{' '}
              مطمئن هستید؟ توجه کنید انبار پیش‌فرض یا انبارهای دارای کالا قابل حذف نیستند.
            </p>
            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
              >
                انصراف
              </button>
              <button
                type="button"
                onClick={confirmDelete}
                className="px-4 py-2 text-sm font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg"
              >
                حذف انبار
              </button>
            </div>
          </div>
        )}
      </Modal>

      <ExcelImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        entityType="warehouses"
      />
    </div>
  );
};
