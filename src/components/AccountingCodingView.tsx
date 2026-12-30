import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  FileSpreadsheet,
  FolderPlus,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useFormCrashDraft } from '../context/CrashRecoveryContext';
import type { AccountCategory, AccountLevel, AccountNode } from '../types/store';
import { toPersianDigits } from '../utils/format';
import { Modal } from './Modal';
import { ExcelImportModal } from './ExcelImportModal';

const LEVEL_LABELS: Record<AccountLevel, string> = {
  group: 'گروه',
  general: 'کل',
  subsidiary: 'معین',
  detail1: 'تفصیل سطح ۱',
  detail2: 'تفصیل سطح ۲',
  detail3: 'تفصیل سطح ۳',
};

const LEVEL_DEPTH: Record<AccountLevel, number> = {
  group: 0,
  general: 1,
  subsidiary: 2,
  detail1: 3,
  detail2: 4,
  detail3: 5,
};

const CATEGORY_LABELS: Record<AccountCategory, string> = {
  asset: 'دارایی‌ها',
  liability: 'بدهی‌ها',
  equity: 'حقوق مالکانه',
  revenue: 'درآمدها',
  expense: 'هزینه‌ها',
};

const NEXT_LEVEL: Record<AccountLevel, AccountLevel> = {
  group: 'general',
  general: 'subsidiary',
  subsidiary: 'detail1',
  detail1: 'detail2',
  detail2: 'detail3',
  detail3: 'detail3',
};

interface AccountFormState {
  code: string;
  name: string;
  level: AccountLevel;
  category: AccountCategory;
  parentId: string | null;
  nature: 'debit' | 'credit' | 'both';
  description: string;
}

interface AccountingCodingViewProps {
  externalOpenCreate?: boolean;
  onExternalCreateHandled?: () => void;
}

export const AccountingCodingView: React.FC<AccountingCodingViewProps> = ({
  externalOpenCreate,
  onExternalCreateHandled,
}) => {
  const { state, addAccount, updateAccount, deleteAccount } = useStore();
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | AccountCategory>('all');
  const [levelFilter, setLevelFilter] = useState<'all' | AccountLevel>('all');
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());

  const [modalOpen, setModalOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formError, setFormError] = useState('');
  const [form, setForm] = useState<AccountFormState>({
    code: '',
    name: '',
    level: 'subsidiary',
    category: 'expense',
    parentId: null,
    nature: 'debit',
    description: '',
  });

  React.useEffect(() => {
    if (externalOpenCreate) {
      openCreateModal(null);
      onExternalCreateHandled?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalOpenCreate]);

  const counts = useMemo(() => {
    return {
      group: state.accounts.filter((a) => a.level === 'group').length,
      general: state.accounts.filter((a) => a.level === 'general').length,
      subsidiary: state.accounts.filter((a) => a.level === 'subsidiary').length,
      detail1: state.accounts.filter((a) => a.level === 'detail1').length,
      detail2: state.accounts.filter((a) => a.level === 'detail2').length,
      detail3: state.accounts.filter((a) => a.level === 'detail3').length,
    };
  }, [state.accounts]);

  const childrenMap = useMemo(() => {
    const map = new Map<string | null, AccountNode[]>();
    for (const acc of state.accounts) {
      const key = acc.parentId ?? null;
      const list = map.get(key) ?? [];
      list.push(acc);
      map.set(key, list);
    }
    for (const [k, list] of map.entries()) {
      map.set(
        k,
        [...list].sort((a, b) => a.code.localeCompare(b.code))
      );
    }
    return map;
  }, [state.accounts]);

  const flattenedRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const isFiltering = q.length > 0 || categoryFilter !== 'all' || levelFilter !== 'all';

    if (isFiltering) {
      return state.accounts
        .filter((acc) => {
          if (categoryFilter !== 'all' && acc.category !== categoryFilter) return false;
          if (levelFilter !== 'all' && acc.level !== levelFilter) return false;
          if (!q) return true;
          return acc.name.toLowerCase().includes(q) || acc.code.toLowerCase().includes(q);
        })
        .map((acc) => ({
          account: acc,
          depth: LEVEL_DEPTH[acc.level] ?? 0,
          hasChildren: (childrenMap.get(acc.id)?.length ?? 0) > 0,
        }));
    }

    const rows: { account: AccountNode; depth: number; hasChildren: boolean }[] = [];
    const walk = (parentId: string | null, depth: number) => {
      const children = childrenMap.get(parentId) ?? [];
      for (const acc of children) {
        const hasChildren = (childrenMap.get(acc.id)?.length ?? 0) > 0;
        rows.push({ account: acc, depth, hasChildren });
        if (hasChildren && !collapsedIds.has(acc.id)) {
          walk(acc.id, depth + 1);
        }
      }
    };
    walk(null, 0);
    return rows;
  }, [state.accounts, childrenMap, collapsedIds, search, categoryFilter, levelFilter]);

  function openCreateModal(parent: AccountNode | null) {
    setEditingId(null);
    setFormError('');
    if (parent) {
      const siblings = childrenMap.get(parent.id) ?? [];
      const nextNum = siblings.length + 1;
      const padded = toPersianDigits(String(nextNum).padStart(2, '0'));
      let suggestedCode = `${parent.code}${toPersianDigits(nextNum)}`;
      if (parent.level === 'subsidiary') {
        suggestedCode = `${parent.code}${padded}`;
      } else if (parent.level === 'detail1' || parent.level === 'detail2') {
        suggestedCode = `${parent.code}-${padded}`;
      }
      setForm({
        code: suggestedCode,
        name: '',
        level: NEXT_LEVEL[parent.level],
        category: parent.category,
        parentId: parent.id,
        nature: parent.nature,
        description: '',
      });
    } else {
      setForm({
        code: '',
        name: '',
        level: 'subsidiary',
        category: 'expense',
        parentId: state.accounts.find((a) => a.level === 'general')?.id ?? null,
        nature: 'debit',
        description: '',
      });
    }
    setModalOpen(true);
  }

  function openEditModal(account: AccountNode) {
    setEditingId(account.id);
    setFormError('');
    setForm({
      code: account.code,
      name: account.name,
      level: account.level,
      category: account.category,
      parentId: account.parentId,
      nature: account.nature,
      description: account.description ?? '',
    });
    setModalOpen(true);
  }

  function toggleCollapse(id: string) {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const isAccountDraftDirty =
    modalOpen &&
    (form.code.trim().length > 0 ||
      form.name.trim().length > 0 ||
      form.description.trim().length > 0 ||
      Boolean(editingId));

  const accountDraftPayload = useMemo(
    () => ({ editingId, form }),
    [editingId, form]
  );

  const { clearSavedDraft: clearAccountSavedDraft } = useFormCrashDraft<typeof accountDraftPayload>({
    formId: 'accounting_code_form',
    view: 'accounting_coding',
    label: 'فرم کدینگ حسابداری',
    summary: form.name.trim() || form.code.trim() || undefined,
    isDirty: isAccountDraftDirty,
    data: accountDraftPayload,
    onRestore: (d) => {
      if (!d || !d.form) return;
      setEditingId(d.editingId ?? null);
      setForm(d.form);
      setFormError('');
      setModalOpen(true);
    },
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError('');
    const payload = {
      code: form.code.trim(),
      name: form.name.trim(),
      level: form.level,
      category: form.category,
      parentId: form.parentId || null,
      nature: form.nature,
      description: form.description.trim() || undefined,
    };

    const res = editingId ? updateAccount(editingId, payload) : addAccount(payload);

    if (!res.ok) {
      setFormError(res.error ?? 'خطا در ذخیره حساب.');
      return;
    }
    clearAccountSavedDraft();
    setModalOpen(false);
  }

  const possibleParents = useMemo(() => {
    return state.accounts.filter((a) => a.level !== 'detail3' && a.id !== editingId);
  }, [state.accounts, editingId]);

  const summaryItems: { key: AccountLevel; label: string; count: number; accent?: boolean }[] = [
    { key: 'group', label: 'گروه', count: counts.group },
    { key: 'general', label: 'کل', count: counts.general },
    { key: 'subsidiary', label: 'معین', count: counts.subsidiary },
    { key: 'detail1', label: 'تفصیل سطح ۱', count: counts.detail1, accent: true },
    { key: 'detail2', label: 'تفصیل سطح ۲', count: counts.detail2, accent: true },
    { key: 'detail3', label: 'تفصیل سطح ۳', count: counts.detail3, accent: true },
  ];

  return (
    <div className="space-y-6">
      {/* 6-Level Interactive Summary Strip */}
      <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 divide-y sm:divide-y-0 divide-x divide-x-reverse divide-slate-200 overflow-hidden">
        {summaryItems.map((item) => {
          const isSelected = levelFilter === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setLevelFilter((prev) => (prev === item.key ? 'all' : item.key))}
              className={`p-4 text-right transition-colors ${
                isSelected ? 'bg-teal-50/80' : 'hover:bg-slate-50'
              }`}
            >
              <div className="text-xs font-medium text-slate-500">{item.label}</div>
              <div
                className={`mt-1.5 text-2xl font-bold tabular-nums ${
                  item.accent ? 'text-teal-800' : 'text-slate-900'
                }`}
              >
                {toPersianDigits(item.count)}
              </div>
            </button>
          );
        })}
      </div>

      {/* Tree Table Card */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
              {(
                [
                  ['all', 'همه گروه‌ها'],
                  ['asset', 'دارایی'],
                  ['liability', 'بدهی'],
                  ['equity', 'سرمایه'],
                  ['revenue', 'درآمد'],
                  ['expense', 'هزینه'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setCategoryFilter(key)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    categoryFilter === key
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <select
              value={levelFilter}
              onChange={(e) => setLevelFilter(e.target.value as 'all' | AccountLevel)}
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-700"
            >
              <option value="all">همه سطوح حساب</option>
              <option value="group">گروه</option>
              <option value="general">کل</option>
              <option value="subsidiary">معین</option>
              <option value="detail1">تفصیل سطح ۱</option>
              <option value="detail2">تفصیل سطح ۲</option>
              <option value="detail3">تفصیل سطح ۳</option>
            </select>
          </div>

          <div className="flex items-center gap-3">
            <div className="relative flex-1 xl:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="جستجوی کد یا عنوان حساب..."
                className="w-full pr-9 pl-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700 focus:bg-white transition-colors"
              />
            </div>
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>ایمپورت اکسل</span>
            </button>
            <button
              type="button"
              onClick={() => openCreateModal(null)}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>حساب جدید</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm text-right">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4 whitespace-nowrap w-40">کد حساب</th>
                <th className="py-3 px-4">عنوان حساب (ساختار درختی ۶ سطحی)</th>
                <th className="py-3 px-4 whitespace-nowrap">سطح حساب</th>
                <th className="py-3 px-4 whitespace-nowrap">گروه</th>
                <th className="py-3 px-4 whitespace-nowrap">ماهیت</th>
                <th className="py-3 px-4 text-left whitespace-nowrap">عملیات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {flattenedRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-sm text-slate-500">
                    هیچ سرفصل حسابی مطابق فیلتر انتخابی یافت نشد.
                  </td>
                </tr>
              ) : (
                flattenedRows.map(({ account, depth, hasChildren }) => {
                  const isCollapsed = collapsedIds.has(account.id);
                  const indentPx = depth * 20;

                  const rowClass =
                    account.level === 'group'
                      ? 'bg-slate-50/80 font-bold'
                      : account.level === 'general'
                        ? 'font-semibold hover:bg-slate-50/80'
                        : 'hover:bg-slate-50/80';

                  const levelTextClass =
                    account.level === 'detail3'
                      ? 'text-teal-800 font-medium'
                      : account.level === 'detail2'
                        ? 'text-teal-700 font-medium'
                        : account.level === 'detail1'
                          ? 'text-slate-800 font-medium'
                          : 'text-slate-600';

                  return (
                    <tr key={account.id} className={`transition-colors ${rowClass}`}>
                      <td className="py-2.5 px-4 tabular-nums text-slate-700 whitespace-nowrap" dir="ltr">
                        <span className="inline-block text-right">{account.code}</span>
                      </td>
                      <td className="py-2.5 px-4">
                        <div
                          className="flex items-center gap-1.5"
                          style={{ paddingRight: `${indentPx}px` }}
                        >
                          {hasChildren ? (
                            <button
                              type="button"
                              onClick={() => toggleCollapse(account.id)}
                              className="p-0.5 text-slate-400 hover:text-slate-800 rounded"
                              aria-label="باز و بسته کردن زیرمجموعه"
                            >
                              {isCollapsed ? (
                                <ChevronLeft className="w-4 h-4" />
                              ) : (
                                <ChevronDown className="w-4 h-4" />
                              )}
                            </button>
                          ) : (
                            <span className="w-5 inline-block shrink-0" />
                          )}
                          <span className="text-slate-900">{account.name}</span>
                          {account.description && (
                            <span className="text-xs font-normal text-slate-400 hidden 2xl:inline">
                              · {account.description}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className={`py-2.5 px-4 text-xs whitespace-nowrap ${levelTextClass}`}>
                        {LEVEL_LABELS[account.level]}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-600 whitespace-nowrap">
                        {CATEGORY_LABELS[account.category]}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-600 whitespace-nowrap">
                        {account.nature === 'debit'
                          ? 'بدهکار'
                          : account.nature === 'credit'
                            ? 'بستانکار'
                            : 'دوماهیته'}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1">
                          {account.level !== 'detail3' && (
                            <button
                              type="button"
                              onClick={() => openCreateModal(account)}
                              className="p-1.5 text-slate-500 hover:text-teal-700 hover:bg-teal-50 rounded-md transition-colors"
                              title={`افزودن ${LEVEL_LABELS[NEXT_LEVEL[account.level]]}`}
                            >
                              <FolderPlus className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEditModal(account)}
                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors"
                            title="ویرایش حساب"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          {!account.isSystem && (
                            <button
                              type="button"
                              onClick={() => deleteAccount(account.id)}
                              className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors"
                              title="حذف حساب"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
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

      {/* Add / Edit Account Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? 'ویرایش سرفصل حساب' : 'تعریف سرفصل جدید در کدینگ حسابداری'}
        subtitle="سطح حساب را از میان گروه، کل، معین و تفصیل سطوح ۱، ۲ و ۳ انتخاب کنید."
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {formError && (
            <div className="p-3 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                کد حساب *
              </label>
              <input
                type="text"
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
                placeholder="مثلاً: ۱۱۲۱۰۱-۰۱"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                عنوان حساب *
              </label>
              <input
                type="text"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="مثلاً: مشتریان اعتباری منطقه شمال"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">حساب والد</label>
              <select
                value={form.parentId ?? ''}
                onChange={(e) => {
                  const pId = e.target.value || null;
                  const parentAcc = state.accounts.find((a) => a.id === pId);
                  setForm({
                    ...form,
                    parentId: pId,
                    category: parentAcc ? parentAcc.category : form.category,
                    level: parentAcc ? NEXT_LEVEL[parentAcc.level] : 'group',
                    nature: parentAcc ? parentAcc.nature : form.nature,
                  });
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">بدون والد (گروه اصلی)</option>
                {possibleParents.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} — {p.name} ({LEVEL_LABELS[p.level]})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">سطح حساب</label>
              <select
                value={form.level}
                onChange={(e) => setForm({ ...form, level: e.target.value as AccountLevel })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="group">گروه</option>
                <option value="general">کل</option>
                <option value="subsidiary">معین</option>
                <option value="detail1">تفصیل سطح ۱</option>
                <option value="detail2">تفصیل سطح ۲</option>
                <option value="detail3">تفصیل سطح ۳</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">گروه حساب</label>
              <select
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value as AccountCategory })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="asset">دارایی‌ها</option>
                <option value="liability">بدهی‌ها</option>
                <option value="equity">حقوق مالکانه</option>
                <option value="revenue">درآمدها</option>
                <option value="expense">هزینه‌ها</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">ماهیت حساب</label>
              <select
                value={form.nature}
                onChange={(e) =>
                  setForm({ ...form, nature: e.target.value as AccountFormState['nature'] })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="debit">بدهکار</option>
                <option value="credit">بستانکار</option>
                <option value="both">دوماهیته</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">توضیحات</label>
            <input
              type="text"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              placeholder="اختیاری"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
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
              className="px-5 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
            >
              {editingId ? 'ذخیره تغییرات' : 'ثبت حساب'}
            </button>
          </div>
        </form>
      </Modal>

      <ExcelImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        entityType="accounts"
      />
    </div>
  );
};
