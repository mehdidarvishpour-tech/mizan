import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronLeft, Edit3, Plus, Power, Search } from 'lucide-react';
import type { ConfigAccountDto } from '../../utils/accountingConfigApi';

interface Props {
  accounts: ConfigAccountDto[];
  sqlConnected: boolean;
  onCreate: (payload: Omit<ConfigAccountDto, 'id' | 'isSystem'>) => Promise<void>;
  onUpdate: (id: string, payload: { name: string; nature?: string; description?: string }) => Promise<void>;
  onToggle: (id: string, isActive: boolean, reason: string) => Promise<void>;
}

const CATEGORY_LABELS: Record<string, string> = {
  asset: 'دارایی',
  liability: 'بدهی',
  equity: 'حقوق صاحبان سهام',
  revenue: 'درآمد',
  expense: 'هزینه و بها',
};

const NATURE_LABELS: Record<string, string> = {
  debit: 'بدهکار',
  credit: 'بستانکار',
  both: 'دوطرفه',
};

export const ConfigAccountsTreeTab: React.FC<Props> = ({
  accounts,
  sqlConnected,
  onCreate,
  onUpdate,
  onToggle,
}) => {
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [editing, setEditing] = useState<ConfigAccountDto | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [busy, setBusy] = useState(false);

  const [form, setForm] = useState({
    code: '',
    name: '',
    level: 2,
    category: 'asset',
    nature: 'debit',
    parentId: '',
    description: '',
  });

  const childrenByParent = useMemo(() => {
    const map = new Map<string, ConfigAccountDto[]>();
    const ids = new Set(accounts.map((a) => a.id));
    for (const acc of [...accounts].sort((a, b) => a.code.localeCompare(b.code))) {
      const key = acc.parentId && ids.has(acc.parentId) ? acc.parentId : '__root__';
      const list = map.get(key) ?? [];
      list.push(acc);
      map.set(key, list);
    }
    return map;
  }, [accounts]);

  const query = search.trim().toLowerCase();

  const toggleExpand = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const expandAll = () => {
    setExpanded(new Set(accounts.map((a) => a.id)));
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.code.trim() || !form.name.trim()) return;
    setBusy(true);
    try {
      await onCreate({
        code: form.code.trim(),
        name: form.name.trim(),
        level: Number(form.level),
        category: form.category,
        nature: form.nature,
        parentId: form.parentId || null,
        isActive: true,
        description: form.description.trim(),
      });
      setForm({ code: '', name: '', level: 2, category: 'asset', nature: 'debit', parentId: '', description: '' });
      setShowCreate(false);
    } finally {
      setBusy(false);
    }
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || !editing.name.trim()) return;
    setBusy(true);
    try {
      await onUpdate(editing.id, {
        name: editing.name.trim(),
        nature: editing.nature,
        description: editing.description ?? '',
      });
      setEditing(null);
    } finally {
      setBusy(false);
    }
  };

  const renderNode = (acc: ConfigAccountDto, depth: number): React.ReactNode => {
    const kids = childrenByParent.get(acc.id) ?? [];
    const hasKids = kids.length > 0;
    const isOpen = query ? true : expanded.has(acc.id) || depth === 0;
    const matchesSelf =
      !query ||
      acc.code.toLowerCase().includes(query) ||
      acc.name.toLowerCase().includes(query);

    if (query && !matchesSelf && !kids.some((k) => k.code.includes(query) || k.name.toLowerCase().includes(query))) {
      return null;
    }

    return (
      <React.Fragment key={acc.id}>
        <div
          className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2 py-2.5 px-3 border-b border-slate-100 hover:bg-slate-50/80 transition-colors ${
            !acc.isActive ? 'opacity-60 bg-slate-50/50' : ''
          }`}
        >
          <div className="flex items-center gap-2 min-w-0" style={{ paddingRight: `${depth * 20}px` }}>
            {hasKids ? (
              <button
                type="button"
                onClick={() => toggleExpand(acc.id)}
                className="w-6 h-6 rounded hover:bg-slate-200/70 flex items-center justify-center text-slate-500 shrink-0"
                aria-label={isOpen ? 'بستن شاخه' : 'باز کردن شاخه'}
              >
                {isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
              </button>
            ) : (
              <span className="w-6 h-6 shrink-0" />
            )}
            <span className="text-xs font-mono font-semibold text-teal-800 tabular-nums shrink-0">
              {acc.code}
            </span>
            <span className={`text-xs truncate ${depth === 0 ? 'font-bold text-slate-900' : 'font-medium text-slate-800'}`}>
              {acc.name}
            </span>
          </div>

          <div className="flex items-center justify-between sm:justify-end gap-3 pr-8 sm:pr-0 text-[11px] text-slate-500 shrink-0">
            <span className="whitespace-nowrap">
              سطح {acc.level} · {CATEGORY_LABELS[acc.category] ?? acc.category} · {NATURE_LABELS[acc.nature] ?? acc.nature}
              {!acc.isActive ? ' · غیرفعال' : ''}
              {acc.isSystem ? ' · سیستمی' : ''}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setEditing({ ...acc })}
                className="p-1.5 rounded-md text-slate-600 hover:text-teal-800 hover:bg-teal-50 transition-colors"
                title="ویرایش اطلاعات مجاز"
              >
                <Edit3 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={acc.isSystem || busy}
                onClick={() =>
                  onToggle(
                    acc.id,
                    !acc.isActive,
                    acc.isActive ? 'غیرفعال‌سازی از پنل پیکربندی حسابداری' : 'فعال‌سازی مجدد از پنل پیکربندی'
                  )
                }
                className="p-1.5 rounded-md text-slate-600 hover:text-rose-700 hover:bg-rose-50 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                title={acc.isSystem ? 'حساب سیستمی غیرفعال نمی‌شود' : acc.isActive ? 'غیرفعال‌سازی حساب' : 'فعال‌سازی مجدد حساب'}
              >
                <Power className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
        {hasKids && isOpen && kids.map((k) => renderNode(k, depth + 1))}
      </React.Fragment>
    );
  };

  const rootNodes = childrenByParent.get('__root__') ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="جستجو با کد یا عنوان حساب..."
            className="w-full pr-9 pl-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:border-teal-700 focus:outline-none"
          />
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={expandAll}
            className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg"
          >
            باز کردن همه
          </button>
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>ایجاد حساب جدید</span>
          </button>
        </div>
      </div>

      {!sqlConnected && (
        <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3.5 py-2.5">
          اتصال فعال SQL Server برقرار نیست؛ ساختار فعلی از داده محلی نمایش داده می‌شود. برای ثبت دائمی تغییرات کدینگ، به دیتابیس متصل شوید.
        </div>
      )}

      {showCreate && (
        <form
          onSubmit={handleCreateSubmit}
          className="bg-slate-50/70 border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
        >
          <label className="space-y-1">
            <span className="text-[11px] font-medium text-slate-600">کد حساب</span>
            <input
              required
              value={form.code}
              onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))}
              placeholder="مثلاً 112109"
              className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg tabular-nums"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] font-medium text-slate-600">نام حساب</span>
            <input
              required
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="عنوان حساب معین یا تفصیلی"
              className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] font-medium text-slate-600">حساب والد</span>
            <select
              value={form.parentId}
              onChange={(e) => setForm((f) => ({ ...f, parentId: e.target.value }))}
              className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
            >
              <option value="">بدون والد (ریشه)</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} — {a.name}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[11px] font-medium text-slate-600">سطح / ماهیت</span>
            <div className="flex gap-2">
              <select
                value={form.level}
                onChange={(e) => setForm((f) => ({ ...f, level: Number(e.target.value) }))}
                className="w-20 px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
              >
                <option value={1}>گروه</option>
                <option value={2}>کل</option>
                <option value={3}>معین</option>
                <option value={4}>تفصیلی</option>
              </select>
              <select
                value={form.nature}
                onChange={(e) => setForm((f) => ({ ...f, nature: e.target.value }))}
                className="flex-1 px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
              >
                <option value="debit">بدهکار</option>
                <option value="credit">بستانکار</option>
                <option value="both">دوطرفه</option>
              </select>
            </div>
          </label>
          <label className="space-y-1 sm:col-span-2">
            <span className="text-[11px] font-medium text-slate-600">شرح و توضیحات</span>
            <input
              value={form.description}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] font-medium text-slate-600">گروه حساب</span>
            <select
              value={form.category}
              onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
              className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
            >
              <option value="asset">دارایی</option>
              <option value="liability">بدهی</option>
              <option value="equity">سرمایه</option>
              <option value="revenue">درآمد</option>
              <option value="expense">هزینه و بها</option>
            </select>
          </label>
          <div className="flex items-end gap-2">
            <button
              type="submit"
              disabled={busy}
              className="flex-1 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-50"
            >
              ثبت حساب
            </button>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="px-3 py-2 text-xs text-slate-600 border border-slate-200 bg-white rounded-lg"
            >
              انصراف
            </button>
          </div>
        </form>
      )}

      {editing && (
        <form
          onSubmit={handleEditSubmit}
          className="bg-teal-50/40 border border-teal-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-4 gap-3"
        >
          <div className="sm:col-span-4 text-xs font-bold text-teal-900">
            ویرایش اطلاعات مجاز حساب <span className="font-mono tabular-nums">{editing.code}</span>
          </div>
          <label className="space-y-1">
            <span className="text-[11px] text-slate-600">نام حساب</span>
            <input
              required
              value={editing.name}
              onChange={(e) => setEditing((prev) => (prev ? { ...prev, name: e.target.value } : null))}
              className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-slate-600">ماهیت</span>
            <select
              value={editing.nature}
              onChange={(e) => setEditing((prev) => (prev ? { ...prev, nature: e.target.value } : null))}
              className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
            >
              <option value="debit">بدهکار</option>
              <option value="credit">بستانکار</option>
              <option value="both">دوطرفه</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-slate-600">توضیحات</span>
            <input
              value={editing.description ?? ''}
              onChange={(e) => setEditing((prev) => (prev ? { ...prev, description: e.target.value } : null))}
              className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
            />
          </label>
          <div className="flex items-end gap-2">
            <button
              type="submit"
              disabled={busy}
              className="flex-1 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
            >
              ذخیره تغییرات
            </button>
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="px-3 py-2 text-xs text-slate-600 border border-slate-200 bg-white rounded-lg"
            >
              بستن
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {rootNodes.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-500">
            حسابی برای نمایش یافت نشد.
          </div>
        ) : (
          rootNodes.map((n) => renderNode(n, 0))
        )}
      </div>
    </div>
  );
};
