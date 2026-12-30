import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Layers,
  Play,
  Plus,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  BuilderDataSourceId,
  CustomReportAggregate,
  CustomReportTemplate,
  FilterMatchMode,
  FilterOperator,
  ReportColumn,
  ReportFilterRule,
  ReportRow,
  ReportSortRule,
} from '../types/reports';
import type { StoreState } from '../types/store';
import { getBuilderDataSources } from '../utils/reportsData';
import {
  applyReportPipeline,
  getOperatorsForColumnType,
  OPERATOR_LABELS,
} from '../utils/reportEngine';
import { todayISODate, toPersianDigits } from '../utils/format';
import { getAuthHeaders } from '../utils/sqlApiClient';
import { ReportDataTable } from './ReportDataTable';
import { JalaliDatePicker } from './JalaliDatePicker';
import { useFormCrashDraft } from '../context/CrashRecoveryContext';

const STORAGE_KEY = 'mizan_custom_reports_v1';

const AGG_LABELS: Record<CustomReportAggregate['op'], string> = {
  sum: 'جمع (Sum)',
  avg: 'میانگین (Avg)',
  count: 'تعداد (Count)',
  min: 'حداقل (Min)',
  max: 'حداکثر (Max)',
};

const makeId = () => `cr_${Math.random().toString(36).slice(2, 10)}`;

function buildDefaultTemplates(): CustomReportTemplate[] {
  const now = todayISODate();
  return [
    {
      id: 'preset_open_sales',
      title: 'فاکتورهای فروش باز و وصول‌نشده',
      description: 'فیلتر خودکار فاکتورهای فروش دارای مانده باز بیشتر از صفر',
      dataSource: 'invoices',
      selectedColumnKeys: [
        'invoiceNumber',
        'date',
        'contactName',
        'totalAmount',
        'paidAmount',
        'remaining',
        'status',
        'voucherNumber',
      ],
      groupByKey: '',
      aggregates: [],
      filters: [
        { id: 'f1', columnKey: 'type', operator: 'eq', value: 'فروش' },
        { id: 'f2', columnKey: 'remaining', operator: 'gt', value: '0' },
      ],
      filterMatchMode: 'all',
      sorts: [{ id: 's1', columnKey: 'remaining', direction: 'desc' }],
      dateColumnKey: 'date',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'preset_sales_group_customer',
      title: 'گزارش تجمیعی فروش به تفکیک مشتری',
      description: 'گروه‌بندی فاکتورهای فروش بر اساس مشتری با جمع مبلغ کل، سود و مانده باز',
      dataSource: 'invoices',
      selectedColumnKeys: ['contactName', 'totalAmount', 'profit', 'remaining'],
      groupByKey: 'contactName',
      aggregates: [
        { columnKey: 'totalAmount', op: 'sum' },
        { columnKey: 'profit', op: 'sum' },
        { columnKey: 'remaining', op: 'sum' },
      ],
      filters: [{ id: 'f1', columnKey: 'type', operator: 'eq', value: 'فروش' }],
      filterMatchMode: 'all',
      sorts: [],
      dateColumnKey: '',
      createdAt: now,
      updatedAt: now,
    },
  ];
}

function loadTemplates(): CustomReportTemplate[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return buildDefaultTemplates();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return buildDefaultTemplates();
    return parsed;
  } catch {
    return buildDefaultTemplates();
  }
}

function createEmptyDraft(sourceId: BuilderDataSourceId, cols: ReportColumn[]): CustomReportTemplate {
  const now = todayISODate();
  return {
    id: '',
    title: 'گزارش سفارشی جدید',
    description: '',
    dataSource: sourceId,
    selectedColumnKeys: cols.slice(0, 7).map((c) => c.key),
    groupByKey: '',
    aggregates: [],
    filters: [],
    filterMatchMode: 'all',
    sorts: [],
    dateColumnKey: cols.find((c) => c.type === 'date')?.key ?? '',
    createdAt: now,
    updatedAt: now,
  };
}

interface ReportBuilderPanelProps {
  state: StoreState;
  onOpenInvoice?: (invoiceId: string) => void;
  onOpenVoucher?: (voucherId: string) => void;
  onOpenCheck?: (checkId: string) => void;
  onToast?: (text: string, tone?: 'success' | 'error' | 'info') => void;
}

export const ReportBuilderPanel: React.FC<ReportBuilderPanelProps> = ({
  state,
  onOpenInvoice,
  onOpenVoucher,
  onOpenCheck,
  onToast,
}) => {
  const dataSources = useMemo(() => getBuilderDataSources(state), [state]);
  const [templates, setTemplates] = useState<CustomReportTemplate[]>(() => loadTemplates());
  const [activeTemplateId, setActiveTemplateId] = useState<string>(() => {
    const loaded = loadTemplates();
    return loaded[0]?.id ?? '';
  });
  const [isEditing, setIsEditing] = useState<boolean>(false);
  const [draft, setDraft] = useState<CustomReportTemplate>(() => {
    const loaded = loadTemplates();
    if (loaded[0]) return loaded[0];
    return createEmptyDraft(dataSources[0].id, dataSources[0].columns);
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(templates));
    } catch {
      // Ignore quota errors
    }
  }, [templates]);

  // Load shared templates from SQL Server when connected (gracefully falls back to localStorage)
  useEffect(() => {
    let cancelled = false;
    fetch('/api/reports/templates', {
      headers: getAuthHeaders(),
      credentials: 'include',
    })
      .then(async (res) => {
        if (!res.ok) return null;
        return res.json().catch(() => null);
      })
      .then((data: { ok?: boolean; templates?: CustomReportTemplate[] } | null) => {
        if (cancelled || !data?.ok || !Array.isArray(data.templates) || data.templates.length === 0) {
          return;
        }
        setTemplates((prev) => {
          const map = new Map<string, CustomReportTemplate>();
          for (const t of prev) map.set(t.id, t);
          for (const remote of data.templates!) {
            if (remote?.id && remote?.title) map.set(remote.id, remote);
          }
          return Array.from(map.values());
        });
      })
      .catch(() => {
        // Offline / SQL not connected: keep local templates intact
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const syncTemplateToServer = (tpl: CustomReportTemplate) => {
    fetch('/api/reports/templates', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      credentials: 'include',
      body: JSON.stringify(tpl),
    }).catch(() => {
      // Best-effort sync; local copy already saved
    });
  };

  const deleteTemplateFromServer = (id: string) => {
    fetch(`/api/reports/templates/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: getAuthHeaders(),
      credentials: 'include',
    }).catch(() => {
      // Best-effort sync; local copy already removed
    });
  };

  const currentSource = useMemo(
    () => dataSources.find((ds) => ds.id === draft.dataSource) ?? dataSources[0],
    [dataSources, draft.dataSource]
  );

  const sourceColMap = useMemo(() => {
    const m = new Map<string, ReportColumn>();
    for (const c of currentSource.columns) m.set(c.key, c);
    return m;
  }, [currentSource]);

  const numericColumns = useMemo(
    () =>
      currentSource.columns.filter(
        (c) => c.type === 'number' || c.type === 'currency' || c.type === 'percent'
      ),
    [currentSource]
  );

  const handleSelectTemplate = (tpl: CustomReportTemplate) => {
    setActiveTemplateId(tpl.id);
    setDraft(tpl);
    setIsEditing(false);
  };

  const handleStartNew = () => {
    const fresh = createEmptyDraft(dataSources[0].id, dataSources[0].columns);
    setActiveTemplateId('');
    setDraft(fresh);
    setIsEditing(true);
  };

  const handleDuplicate = (tpl: CustomReportTemplate) => {
    const now = todayISODate();
    const copy: CustomReportTemplate = {
      ...tpl,
      id: makeId(),
      title: `${tpl.title} (کپی)`,
      createdAt: now,
      updatedAt: now,
    };
    setTemplates((prev) => [copy, ...prev]);
    setActiveTemplateId(copy.id);
    setDraft(copy);
    setIsEditing(true);
    syncTemplateToServer(copy);
    onToast?.('کپی گزارش سفارشی ایجاد شد.', 'info');
  };

  const handleDeleteTemplate = (id: string) => {
    setTemplates((prev) => {
      const next = prev.filter((t) => t.id !== id);
      if (activeTemplateId === id) {
        const fallback = next[0];
        if (fallback) {
          setActiveTemplateId(fallback.id);
          setDraft(fallback);
        } else {
          setActiveTemplateId('');
          setDraft(createEmptyDraft(dataSources[0].id, dataSources[0].columns));
          setIsEditing(true);
        }
      }
      return next;
    });
    deleteTemplateFromServer(id);
    onToast?.('الگوی گزارش حذف شد.', 'info');
  };

  const isReportDraftDirty =
    isEditing && (draft.title.trim().length > 0 || draft.filters.length > 0);

  const { clearSavedDraft: clearReportSavedDraft } = useFormCrashDraft<CustomReportTemplate>({
    formId: 'report_builder_draft',
    view: 'reports',
    label: 'فرم گزارش‌ساز سفارشی',
    summary: draft.title.trim() || 'گزارش سفارشی بدون عنوان',
    isDirty: isReportDraftDirty,
    data: draft,
    onRestore: (d) => {
      if (!d || typeof d !== 'object') return;
      setDraft(d);
      setActiveTemplateId(d.id || '');
      setIsEditing(true);
    },
  });

  const handleSaveDraft = () => {
    if (!draft.title.trim()) {
      onToast?.('لطفاً عنوان گزارش را وارد کنید.', 'error');
      return;
    }
    const now = todayISODate();
    if (!draft.id) {
      const created: CustomReportTemplate = {
        ...draft,
        id: makeId(),
        title: draft.title.trim(),
        createdAt: now,
        updatedAt: now,
      };
      setTemplates((prev) => [created, ...prev]);
      setActiveTemplateId(created.id);
      setDraft(created);
      syncTemplateToServer(created);
      onToast?.('گزارش سفارشی جدید ذخیره شد.', 'success');
    } else {
      const updated: CustomReportTemplate = {
        ...draft,
        title: draft.title.trim(),
        updatedAt: now,
      };
      setTemplates((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      setDraft(updated);
      syncTemplateToServer(updated);
      onToast?.('تغییرات گزارش ذخیره شد.', 'success');
    }
    clearReportSavedDraft();
    setIsEditing(false);
  };

  const handleChangeSource = (newSourceId: BuilderDataSourceId) => {
    const meta = dataSources.find((d) => d.id === newSourceId);
    if (!meta) return;
    setDraft((prev) => ({
      ...prev,
      dataSource: newSourceId,
      selectedColumnKeys: meta.columns.slice(0, 7).map((c) => c.key),
      groupByKey: '',
      aggregates: [],
      filters: [],
      sorts: [],
      dateColumnKey: meta.dateColumnKey ?? '',
    }));
  };

  const toggleSelectedCol = (key: string) => {
    setDraft((prev) => {
      const exists = prev.selectedColumnKeys.includes(key);
      if (exists) {
        if (prev.selectedColumnKeys.length <= 1) return prev;
        return {
          ...prev,
          selectedColumnKeys: prev.selectedColumnKeys.filter((k) => k !== key),
        };
      }
      return { ...prev, selectedColumnKeys: [...prev.selectedColumnKeys, key] };
    });
  };

  const moveSelectedCol = (key: string, dir: -1 | 1) => {
    setDraft((prev) => {
      const idx = prev.selectedColumnKeys.indexOf(key);
      if (idx < 0) return prev;
      const target = idx + dir;
      if (target < 0 || target >= prev.selectedColumnKeys.length) return prev;
      const copy = [...prev.selectedColumnKeys];
      [copy[idx], copy[target]] = [copy[target], copy[idx]];
      return { ...prev, selectedColumnKeys: copy };
    });
  };

  const addDraftFilter = () => {
    const firstCol = currentSource.columns[0];
    if (!firstCol) return;
    const ops = getOperatorsForColumnType(firstCol.type);
    setDraft((prev) => ({
      ...prev,
      filters: [
        ...prev.filters,
        { id: makeId(), columnKey: firstCol.key, operator: ops[0], value: '' },
      ],
    }));
  };

  const updateDraftFilter = (id: string, patch: Partial<ReportFilterRule>) => {
    setDraft((prev) => ({
      ...prev,
      filters: prev.filters.map((f) => {
        if (f.id !== id) return f;
        const next = { ...f, ...patch };
        if (patch.columnKey && patch.columnKey !== f.columnKey) {
          const newCol = sourceColMap.get(patch.columnKey);
          const allowed = newCol ? getOperatorsForColumnType(newCol.type) : ['contains'];
          if (!allowed.includes(next.operator)) {
            next.operator = allowed[0] as FilterOperator;
          }
          next.value = '';
          next.valueTo = '';
        }
        return next;
      }),
    }));
  };

  const addDraftAggregate = () => {
    const firstNum = numericColumns[0];
    if (!firstNum) return;
    setDraft((prev) => ({
      ...prev,
      aggregates: [...prev.aggregates, { columnKey: firstNum.key, op: 'sum' }],
    }));
  };

  const addDraftSort = () => {
    const firstCol = currentSource.columns[0];
    if (!firstCol) return;
    setDraft((prev) => ({
      ...prev,
      sorts: [...prev.sorts, { id: makeId(), columnKey: firstCol.key, direction: 'desc' }],
    }));
  };

  // Compute output columns & rows (with optional grouping & aggregation)
  const builtResult = useMemo(() => {
    const baseFiltered = applyReportPipeline({
      rows: currentSource.rows,
      columns: currentSource.columns,
      search: '',
      quickFilterValues: {},
      quickFilterColumnMap: {},
      filterRules: draft.filters,
      filterMatchMode: draft.filterMatchMode,
      sortRules: draft.groupByKey ? [] : draft.sorts,
    });

    if (draft.groupByKey) {
      const groupCol = sourceColMap.get(draft.groupByKey);
      if (groupCol) {
        const groups = new Map<string, ReportRow[]>();
        for (const r of baseFiltered) {
          const rawKey = String(r[draft.groupByKey] ?? 'نامشخص');
          const list = groups.get(rawKey) ?? [];
          list.push(r);
          groups.set(rawKey, list);
        }

        const aggCols: ReportColumn[] = [
          { ...groupCol, defaultVisible: true },
          { key: '__groupCount', label: 'تعداد رکورد', type: 'number', summable: true, defaultVisible: true },
        ];
        const effectiveAggs = draft.aggregates.filter((a) => sourceColMap.has(a.columnKey));
        effectiveAggs.forEach((agg, idx) => {
          const orig = sourceColMap.get(agg.columnKey)!;
          aggCols.push({
            key: `agg_${idx}_${agg.columnKey}`,
            label: `${AGG_LABELS[agg.op].split(' ')[0]} ${orig.label}`,
            type: agg.op === 'count' ? 'number' : orig.type,
            summable: agg.op === 'sum' || agg.op === 'count',
            defaultVisible: true,
          });
        });

        const groupedRows: ReportRow[] = Array.from(groups.entries()).map(([key, items]) => {
          const row: ReportRow = {
            __id: `grp_${key}`,
            [draft.groupByKey!]: key,
            __groupCount: items.length,
          };
          effectiveAggs.forEach((agg, idx) => {
            const vals = items.map((it) => Number(it[agg.columnKey])).filter(Number.isFinite);
            let res = 0;
            if (agg.op === 'count') res = items.length;
            else if (vals.length > 0) {
              if (agg.op === 'sum') res = vals.reduce((a, b) => a + b, 0);
              else if (agg.op === 'avg') res = vals.reduce((a, b) => a + b, 0) / vals.length;
              else if (agg.op === 'min') res = Math.min(...vals);
              else if (agg.op === 'max') res = Math.max(...vals);
            }
            row[`agg_${idx}_${agg.columnKey}`] = res;
          });
          return row;
        });

        return {
          columns: aggCols,
          rows: groupedRows,
          dateColumnKey: undefined,
          defaultSort: [] as { columnKey: string; direction: 'asc' | 'desc' }[],
        };
      }
    }

    const chosenCols: ReportColumn[] = draft.selectedColumnKeys
      .map((k) => sourceColMap.get(k))
      .filter((c): c is ReportColumn => Boolean(c))
      .map((c) => ({ ...c, defaultVisible: true }));

    return {
      columns: chosenCols.length > 0 ? chosenCols : currentSource.columns,
      rows: baseFiltered,
      dateColumnKey: currentSource.dateColumnKey,
      defaultSort: draft.sorts.map((s) => ({ columnKey: s.columnKey, direction: s.direction })),
    };
  }, [currentSource, sourceColMap, draft]);

  return (
    <div className="space-y-4">
      {/* Saved Templates Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 no-print">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-teal-700" />
            <h2 className="text-sm font-bold text-slate-900">الگوهای گزارش‌ساز ذخیره‌شده</h2>
            <span className="text-[11px] font-semibold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md tabular-nums">
              {toPersianDigits(templates.length)} الگو
            </span>
          </div>
          <div className="flex items-center gap-2">
            {!isEditing && (
              <button
                type="button"
                onClick={() => setIsEditing(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg transition-colors"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>ویرایش طراحی گزارش</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleStartNew}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>ساخت گزارش جدید</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {templates.map((tpl) => {
            const active = activeTemplateId === tpl.id && !isEditing;
            const srcLabel = dataSources.find((d) => d.id === tpl.dataSource)?.label ?? tpl.dataSource;
            return (
              <div
                key={tpl.id}
                onClick={() => handleSelectTemplate(tpl)}
                className={`group rounded-lg border p-3 cursor-pointer transition-colors flex flex-col justify-between gap-2 ${
                  active || activeTemplateId === tpl.id
                    ? 'bg-teal-50/70 border-teal-400'
                    : 'bg-slate-50/70 border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-xs font-bold text-slate-900">{tpl.title}</div>
                    <div
                      className="flex items-center gap-1 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => handleDuplicate(tpl)}
                        className="p-1 text-slate-400 hover:text-slate-700 hover:bg-white rounded"
                        title="کپی گرفتن"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteTemplate(tpl.id)}
                        className="p-1 text-slate-400 hover:text-red-600 hover:bg-white rounded"
                        title="حذف الگو"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  {tpl.description && (
                    <p className="text-[11px] text-slate-500 mt-1 line-clamp-2">{tpl.description}</p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                  <span className="px-1.5 py-0.5 bg-white border border-slate-200 rounded text-slate-600">
                    منبع: {srcLabel}
                  </span>
                  {tpl.groupByKey && (
                    <span className="px-1.5 py-0.5 bg-indigo-50 border border-indigo-200 rounded text-indigo-700">
                      گروه‌بندی‌شده
                    </span>
                  )}
                  {tpl.filters.length > 0 && (
                    <span className="px-1.5 py-0.5 bg-amber-50 border border-amber-200 rounded text-amber-800 tabular-nums">
                      {toPersianDigits(tpl.filters.length)} شرط
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Builder Editor Panel */}
      {isEditing && (
        <div className="bg-white border border-teal-200 rounded-xl p-4 sm:p-5 space-y-5 no-print">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                {draft.id ? 'ویرایش گزارش سفارشی' : 'طراحی گزارش سفارشی جدید'}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                منبع داده، ستون‌ها، گروه‌بندی، شروط فیلتر و ترتیب مرتب‌سازی را انتخاب کرده و ذخیره کنید.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setIsEditing(false)}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
              >
                بستن ویرایشگر
              </button>
              <button
                type="button"
                onClick={handleSaveDraft}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
              >
                <Save className="w-3.5 h-3.5" />
                <span>ذخیره در الگوها</span>
              </button>
            </div>
          </div>

          {/* Step 1: Title & Source */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">عنوان گزارش</label>
              <input
                type="text"
                value={draft.title}
                onChange={(e) => setDraft((prev) => ({ ...prev, title: e.target.value }))}
                placeholder="مثلاً: مشتریان برتر ماه جاری"
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-500 focus:bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">منبع داده</label>
              <select
                value={draft.dataSource}
                onChange={(e) => handleChangeSource(e.target.value as BuilderDataSourceId)}
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-500 focus:bg-white"
              >
                {dataSources.map((ds) => (
                  <option key={ds.id} value={ds.id}>
                    {ds.label} ({toPersianDigits(ds.rows.length)} ردیف)
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">توضیحات (اختیاری)</label>
              <input
                type="text"
                value={draft.description}
                onChange={(e) => setDraft((prev) => ({ ...prev, description: e.target.value }))}
                placeholder="کاربرد یا شرح کوتاه گزارش..."
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-teal-500 focus:bg-white"
              />
            </div>
          </div>

          {/* Step 2: Optional Grouping & Aggregates */}
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="text-xs font-bold text-slate-800">گروه‌بندی و تجمیع (اختیاری)</span>
                <p className="text-[11px] text-slate-500">
                  در صورت انتخاب فیلد گروه‌بندی، داده‌ها بر اساس آن خلاصه‌سازی می‌شوند (مانند Pivot Table).
                </p>
              </div>
              <select
                value={draft.groupByKey ?? ''}
                onChange={(e) => setDraft((prev) => ({ ...prev, groupByKey: e.target.value }))}
                className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-800"
              >
                <option value="">بدون گروه‌بندی (نمایش جزئیات)</option>
                {currentSource.columns
                  .filter((c) => c.type !== 'currency')
                  .map((c) => (
                    <option key={c.key} value={c.key}>
                      گروه‌بندی بر اساس: {c.label}
                    </option>
                  ))}
              </select>
            </div>

            {draft.groupByKey && (
              <div className="space-y-2 pt-2 border-t border-slate-200">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-700">ستون‌های محاسباتی (جمع، میانگین، ...):</span>
                  <button
                    type="button"
                    onClick={addDraftAggregate}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-md hover:bg-teal-100"
                  >
                    <Plus className="w-3 h-3" />
                    <span>افزودن محاسبه</span>
                  </button>
                </div>
                {draft.aggregates.map((agg, idx) => (
                  <div key={`${agg.columnKey}-${idx}`} className="flex flex-wrap items-center gap-2">
                    <select
                      value={agg.op}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          aggregates: prev.aggregates.map((item, i) =>
                            i === idx ? { ...item, op: e.target.value as CustomReportAggregate['op'] } : item
                          ),
                        }))
                      }
                      className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                    >
                      {Object.entries(AGG_LABELS).map(([k, lbl]) => (
                        <option key={k} value={k}>
                          {lbl}
                        </option>
                      ))}
                    </select>
                    <select
                      value={agg.columnKey}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          aggregates: prev.aggregates.map((item, i) =>
                            i === idx ? { ...item, columnKey: e.target.value } : item
                          ),
                        }))
                      }
                      className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                    >
                      {numericColumns.map((c) => (
                        <option key={c.key} value={c.key}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          aggregates: prev.aggregates.filter((_, i) => i !== idx),
                        }))
                      }
                      className="p-1.5 text-slate-400 hover:text-red-600 rounded"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Step 3: Columns Selection & Reordering */}
          {!draft.groupByKey && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800">انتخاب و ترتیب ستون‌ها</span>
                <button
                  type="button"
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      selectedColumnKeys: currentSource.columns.map((c) => c.key),
                    }))
                  }
                  className="text-[11px] font-medium text-teal-700 hover:underline"
                >
                  انتخاب همه
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {currentSource.columns.map((col) => {
                  const selected = draft.selectedColumnKeys.includes(col.key);
                  return (
                    <label
                      key={col.key}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-lg border cursor-pointer transition-colors ${
                        selected
                          ? 'bg-teal-50 text-teal-800 border-teal-300 font-medium'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={selected}
                        onChange={() => toggleSelectedCol(col.key)}
                        className="accent-teal-700"
                      />
                      <span>{col.label}</span>
                    </label>
                  );
                })}
              </div>

              {draft.selectedColumnKeys.length > 1 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[11px] text-slate-500 ml-1">ترتیب نمایش:</span>
                  {draft.selectedColumnKeys.map((key, idx) => {
                    const col = sourceColMap.get(key);
                    if (!col) return null;
                    return (
                      <span
                        key={key}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] bg-slate-100 text-slate-700 rounded-md"
                      >
                        <span>{col.label}</span>
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveSelectedCol(key, -1)}
                          className="disabled:opacity-30 hover:text-teal-700"
                          title="انتقال به قبل"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === draft.selectedColumnKeys.length - 1}
                          onClick={() => moveSelectedCol(key, 1)}
                          className="disabled:opacity-30 hover:text-teal-700"
                          title="انتقال به بعد"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                      </span>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Step 4: Default Conditional Filters */}
          <div className="space-y-2.5 pt-2 border-t border-slate-100">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-slate-800">شروط فیلتر پیش‌فرض گزارش</span>
                <select
                  value={draft.filterMatchMode}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      filterMatchMode: e.target.value as FilterMatchMode,
                    }))
                  }
                  className="px-2 py-1 text-[11px] bg-slate-50 border border-slate-200 rounded-md"
                >
                  <option value="all">همه شروط (AND)</option>
                  <option value="any">حداقل یک شرط (OR)</option>
                </select>
              </div>
              <button
                type="button"
                onClick={addDraftFilter}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>افزودن شرط</span>
              </button>
            </div>
            {draft.filters.map((rule) => {
              const col = sourceColMap.get(rule.columnKey) ?? currentSource.columns[0];
              const ops: FilterOperator[] = col ? getOperatorsForColumnType(col.type) : ['contains'];
              const needsValue = rule.operator !== 'empty' && rule.operator !== 'not_empty';
              return (
                <div
                  key={rule.id}
                  className="flex flex-wrap items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg p-2"
                >
                  <select
                    value={rule.columnKey}
                    onChange={(e) => updateDraftFilter(rule.id, { columnKey: e.target.value })}
                    className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                  >
                    {currentSource.columns.map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                  <select
                    value={rule.operator}
                    onChange={(e) =>
                      updateDraftFilter(rule.id, { operator: e.target.value as FilterOperator })
                    }
                    className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                  >
                    {ops.map((op) => (
                      <option key={op} value={op}>
                        {OPERATOR_LABELS[op]}
                      </option>
                    ))}
                  </select>
                  {needsValue &&
                    (col?.type === 'date' ? (
                      <div className="w-36">
                        <JalaliDatePicker
                          value={rule.value}
                          onChange={(v) => updateDraftFilter(rule.id, { value: v })}
                          placeholder="تاریخ"
                          allowClear
                          compact
                        />
                      </div>
                    ) : (
                      <input
                        type="text"
                        value={rule.value}
                        onChange={(e) => updateDraftFilter(rule.id, { value: e.target.value })}
                        placeholder="مقدار..."
                        className="flex-1 min-w-[120px] px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                      />
                    ))}
                  {rule.operator === 'between' && needsValue && (
                    <input
                      type="text"
                      value={rule.valueTo ?? ''}
                      onChange={(e) => updateDraftFilter(rule.id, { valueTo: e.target.value })}
                      placeholder="تا مقدار..."
                      className="w-28 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                    />
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        filters: prev.filters.filter((f) => f.id !== rule.id),
                      }))
                    }
                    className="p-1.5 text-slate-400 hover:text-red-600 rounded"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>

          {/* Step 5: Default Multi-level Sort */}
          {!draft.groupByKey && (
            <div className="space-y-2.5 pt-2 border-t border-slate-100">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800">مرتب‌سازی پیش‌فرض</span>
                <button
                  type="button"
                  onClick={addDraftSort}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>افزودن مرتب‌سازی</span>
                </button>
              </div>
              {draft.sorts.map((s) => (
                <div key={s.id} className="flex flex-wrap items-center gap-2">
                  <select
                    value={s.columnKey}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        sorts: prev.sorts.map((item) =>
                          item.id === s.id ? { ...item, columnKey: e.target.value } : item
                        ),
                      }))
                    }
                    className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md"
                  >
                    {currentSource.columns.map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                  <select
                    value={s.direction}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        sorts: prev.sorts.map((item) =>
                          item.id === s.id
                            ? { ...item, direction: e.target.value as 'asc' | 'desc' }
                            : item
                        ),
                      }))
                    }
                    className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md"
                  >
                    <option value="asc">صعودی</option>
                    <option value="desc">نزولی</option>
                  </select>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        sorts: prev.sorts.filter((item) => item.id !== s.id),
                      }))
                    }
                    className="p-1.5 text-slate-400 hover:text-red-600 rounded"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Live Preview Table */}
      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 px-1 no-print">
          <Play className="w-3.5 h-3.5 text-teal-700" />
          <span>پیش‌نمایش زنده خروجی گزارش (با امکان جستجو، فیلتر، مرتب‌سازی و خروجی اکسل)</span>
        </div>
        <ReportDataTable
          reportKey={`builder_${draft.id || 'draft'}_${draft.dataSource}_${draft.groupByKey ?? ''}_${draft.aggregates.length}`}
          title={draft.title || 'گزارش سفارشی'}
          description={draft.description || `منبع داده: ${currentSource.label}`}
          columns={builtResult.columns}
          rows={builtResult.rows}
          dateColumnKey={builtResult.dateColumnKey}
          defaultSort={builtResult.defaultSort}
          onOpenInvoice={onOpenInvoice}
          onOpenVoucher={onOpenVoucher}
          onOpenCheck={onOpenCheck}
        />
      </div>
    </div>
  );
};
