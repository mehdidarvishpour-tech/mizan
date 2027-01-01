import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Edit3,
  FlaskConical,
  FolderTree,
  GitBranch,
  History,
  Plus,
  RefreshCw,
  Save,
  Scale,
  Settings2,
  ShieldCheck,
  TableProperties,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useFormCrashDraft } from '../context/CrashRecoveryContext';
import {
  APPROVAL_LEVEL_LABELS,
  COSTING_METHOD_LABELS,
  INVENTORY_METHOD_LABELS,
  MODULE_LABELS,
  RECON_STATUS_LABELS,
  accountingConfigApi,
  type AccountingStatusDashboardDto,
  type ConfigAccountDto,
  type ConfigApprovalLevel,
  type ConfigCostingMethod,
  type ConfigInventoryMethod,
  type ConfigModule,
  type ConfigVersionDto,
  type ControlDashboardSummaryDto,
  type GeneralAccountingConfig,
  type OperationRuleDto,
  type RuleChangeHistoryRowDto,
  type RulePreviewResult,
  type RuleValidationReport,
  type VersionedRuleDto,
} from '../utils/accountingConfigApi';

import { ConfigAccountsTreeTab } from './accounting-config/ConfigAccountsTreeTab';
import { ConfigRuleDesignerTab } from './accounting-config/ConfigRuleDesignerTab';
import { ConfigSimulationTab } from './accounting-config/ConfigSimulationTab';
import { ConfigReconciliationTab } from './accounting-config/ConfigReconciliationTab';

type PanelTab =
  | 'status'
  | 'general'
  | 'accounts'
  | 'operations'
  | 'designer'
  | 'simulation'
  | 'reconciliation'
  | 'validation'
  | 'versions';

const TABS: Array<{ id: PanelTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'status', label: 'داشبورد کنترل', icon: Activity },
  { id: 'general', label: 'تنظیمات عمومی', icon: Settings2 },
  { id: 'accounts', label: 'تنظیم کدینگ', icon: FolderTree },
  { id: 'operations', label: 'تنظیم عملیات', icon: TableProperties },
  { id: 'designer', label: 'طراح سند', icon: GitBranch },
  { id: 'simulation', label: 'شبیه‌ساز سند', icon: FlaskConical },
  { id: 'reconciliation', label: 'مغایرت‌گیری', icon: Scale },
  { id: 'validation', label: 'تست پیش از فعال‌سازی', icon: ShieldCheck },
  { id: 'versions', label: 'مدیریت نسخه قوانین', icon: History },
];

const DEFAULT_EMPTY_RULE: OperationRuleDto = {
  id: 'rule-new',
  operationCode: 'sale_credit',
  title: 'فروش نسیه کالا (الگوی جدید)',
  module: 'sales',
  inventoryMethod: 'perpetual',
  status: 'active',
  approvalLevel: 'accountant',
  versionNumber: 1,
  previousVersion: null,
  changeReason: '',
  effectiveDate: new Date().toISOString().slice(0, 10),
  lines: [
    {
      lineOrder: 1,
      debitAccountCode: '112101',
      creditAccountCode: '411101',
      amountSource: 'goodsAmount',
      conditionExpr: 'goodsAmount > 0',
      formulaExpr: 'goodsAmount - discountAmount',
      descriptionTemplate: 'درآمد فروش نسیه کالا',
    },
  ],
};

export const VoucherCodingSettingsView: React.FC = () => {
  const { state, notify } = useStore();
  const [activeTab, setActiveTab] = useState<PanelTab>('status');
  const [sqlConnected, setSqlConnected] = useState(false);
  const [loading, setLoading] = useState(false);

  const [generalConfig, setGeneralConfig] = useState<GeneralAccountingConfig>({
    id: 'cfg-default-default',
    companyId: 'default',
    branchId: state.branches?.[0]?.id ?? 'default',
    inventoryMethod: 'perpetual',
    costingMethod: 'weighted_avg',
    defaultAccounts: {
      cash: '111101',
      bank: '111102',
      accountsReceivable: '112101',
      accountsPayable: '211101',
      inventory: '113001',
      salesRevenue: '411101',
      cogs: '511101',
    },
    autoPostPolicy: {
      purchases: true,
      sales: true,
      receipts: true,
      payments: true,
      inventory: true,
      periodEndClosing: false,
    },
    approvalLevel: 'manager',
    versionNumber: 1,
    changeReason: '',
    effectiveDate: new Date().toISOString().slice(0, 10),
  });

  const [sqlAccounts, setSqlAccounts] = useState<ConfigAccountDto[]>([]);
  const [rules, setRules] = useState<OperationRuleDto[]>([DEFAULT_EMPTY_RULE]);
  const [versions, setVersions] = useState<ConfigVersionDto[]>([]);
  const [dashboard, setDashboard] = useState<AccountingStatusDashboardDto | null>(null);
  const [controlSummary, setControlSummary] = useState<ControlDashboardSummaryDto | null>(null);
  const [ruleVersions, setRuleVersions] = useState<VersionedRuleDto[]>([]);
  const [ruleHistory, setRuleHistory] = useState<RuleChangeHistoryRowDto[]>([]);
  const [dashPeriodFilter, setDashPeriodFilter] = useState<string>('all');

  const [moduleFilter, setModuleFilter] = useState<'all' | ConfigModule>('all');
  const [designerRule, setDesignerRule] = useState<OperationRuleDto>(DEFAULT_EMPTY_RULE);
  const [previewResult, setPreviewResult] = useState<RulePreviewResult | null>(null);
  const [validationReport, setValidationReport] = useState<RuleValidationReport | null>(null);
  const [dirtyGeneral, setDirtyGeneral] = useState(false);

  // Crash recovery draft for general settings
  const { clearSavedDraft } = useFormCrashDraft<GeneralAccountingConfig>({
    formId: 'accounting_config_general_form',
    view: 'voucher_coding',
    label: 'پیکربندی عمومی موتور حسابداری',
    summary: 'تغییرات ذخیره‌نشده تنظیمات موتور حسابداری',
    isDirty: dirtyGeneral,
    data: generalConfig,
    onRestore: (d) => {
      if (d && d.inventoryMethod) setGeneralConfig(d);
    },
  });

  // Fallback account tree from local state when SQL Server is offline
  const effectiveAccounts = useMemo<ConfigAccountDto[]>(() => {
    if (sqlAccounts.length > 0) return sqlAccounts;
    return state.accounts.map((a) => ({
      id: a.id,
      code: a.code,
      name: a.name,
      level: a.level === 'group' ? 1 : a.level === 'general' ? 2 : a.level === 'subsidiary' ? 3 : 4,
      category: a.category,
      nature: a.nature ?? 'both',
      parentId: a.parentId ?? null,
      isSystem: Boolean(a.isSystem),
      isActive: true,
      description: a.description ?? '',
    }));
  }, [sqlAccounts, state.accounts]);

  const loadControlMetrics = useCallback(async () => {
    try {
      const [ctrlRes, rvRes] = await Promise.all([
        accountingConfigApi.getControlDashboard({
          companyId: generalConfig.companyId || undefined,
          branchId: generalConfig.branchId !== 'default' ? generalConfig.branchId : undefined,
          fiscalPeriodId: dashPeriodFilter !== 'all' ? dashPeriodFilter : undefined,
        }),
        accountingConfigApi.listRuleVersions(generalConfig.companyId || undefined),
      ]);
      setControlSummary(ctrlRes.summary);
      setRuleVersions(rvRes.versions);
      setRuleHistory(rvRes.history);
    } catch {
      // Keep UI responsive when user lacks manager scope or API unavailable
    }
  }, [generalConfig.companyId, generalConfig.branchId, dashPeriodFilter]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const rulesRes = await accountingConfigApi.listRules();
      if (rulesRes.rules?.length) {
        setRules(rulesRes.rules);
        setDesignerRule((prev) => (prev.id === 'rule-new' ? rulesRes.rules[0] : prev));
      }
      void loadControlMetrics();
      if (rulesRes.offlineFallback) {
        setSqlConnected(false);
        return;
      }

      const [cfgRes, accRes, dashRes, verRes] = await Promise.all([
        accountingConfigApi.getGeneralConfig(generalConfig.companyId, generalConfig.branchId),
        accountingConfigApi.listAccounts(),
        accountingConfigApi.getStatusDashboard(),
        accountingConfigApi.listVersions(100),
      ]);
      setGeneralConfig(cfgRes.config);
      setSqlAccounts(accRes.accounts);
      setDashboard(dashRes.dashboard);
      setVersions(verRes.versions);
      setSqlConnected(true);
    } catch {
      setSqlConnected(false);
    } finally {
      setLoading(false);
    }
  }, [generalConfig.companyId, generalConfig.branchId, loadControlMetrics]);

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const visibleRules = useMemo(
    () => (moduleFilter === 'all' ? rules : rules.filter((r) => r.module === moduleFilter)),
    [rules, moduleFilter]
  );

  const handleSaveGeneral = async () => {
    try {
      const res = await accountingConfigApi.saveGeneralConfig(generalConfig);
      setGeneralConfig(res.config);
      setDirtyGeneral(false);
      clearSavedDraft();
      notify('تنظیمات عمومی موتور حسابداری با موفقیت در دیتابیس ذخیره و نسخه‌گذاری شد.');
      void loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در ذخیره تنظیمات عمومی.', 'error');
    }
  };

  const handleCreateAccount = async (payload: Omit<ConfigAccountDto, 'id' | 'isSystem'>) => {
    try {
      await accountingConfigApi.createAccount(payload);
      notify('حساب جدید در دیتابیس ثبت شد.');
      void loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در ایجاد حساب.', 'error');
    }
  };

  const handleUpdateAccount = async (id: string, payload: { name: string; nature?: string; description?: string }) => {
    try {
      await accountingConfigApi.updateAccount(id, payload);
      notify('اطلاعات حساب به‌روزرسانی شد.');
      void loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در ویرایش حساب.', 'error');
    }
  };

  const handleToggleAccount = async (id: string, isActive: boolean, reason: string) => {
    try {
      await accountingConfigApi.toggleAccount(id, isActive, reason);
      notify(isActive ? 'حساب مجدداً فعال شد.' : 'حساب غیرفعال شد.');
      void loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در تغییر وضعیت حساب.', 'error');
    }
  };

  const handlePreviewRule = async (vars: Record<string, number>) => {
    try {
      const res = await accountingConfigApi.previewRule(designerRule, vars, effectiveAccounts);
      setPreviewResult(res.preview);
      return res.preview;
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در پیش‌نمایش سند.', 'error');
      return null;
    }
  };

  const handleValidateRule = async () => {
    try {
      const res = await accountingConfigApi.validateRule(designerRule, effectiveAccounts, rules);
      setValidationReport(res.report);
      setPreviewResult(res.report.samplePreview);
      if (res.report.ok) notify('تمام بررسی‌های پیش از فعال‌سازی با موفقیت پاس شدند.');
      else notify('برخی کنترل‌های پیش از فعال‌سازی نیاز به اصلاح دارند.', 'error');
      return res.report;
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در اجرای تست اعتبارسنجی.', 'error');
      return null;
    }
  };

  const handleSaveRule = async () => {
    try {
      const res = await accountingConfigApi.saveRule(designerRule);
      setDesignerRule(res.rule);
      notify(`الگوی «${res.rule.title}» با نسخه ${res.rule.versionNumber} در دیتابیس ذخیره شد.`);
      void loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در ذخیره الگوی عملیات.', 'error');
    }
  };

  const handleApproveRuleVersion = async (id: string) => {
    try {
      await accountingConfigApi.approveRuleVersion(id);
      notify('نسخه قانون حسابداری توسط مدیر مالی تأیید و فعال شد.');
      void loadControlMetrics();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در تأیید نسخه قانون.', 'error');
    }
  };

  const handleRollbackRuleVersion = async (id: string) => {
    try {
      const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
      await accountingConfigApi.rollbackRuleVersion(id, tomorrow, 'بازگشت کنترل‌شده برای عملیات آتی', effectiveAccounts);
      notify('نسخه جدید بازگردانی برای عملیات آتی ایجاد و فعال شد؛ اسناد گذشته دست‌نخورده ماندند.');
      void loadControlMetrics();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در بازگردانی نسخه قانون.', 'error');
    }
  };

  const statusCards = [
    { label: 'عملیات شبیه‌سازی‌شده', value: String((controlSummary?.simulatedOperationsCount ?? 0).toLocaleString('fa-IR')), tone: 'text-teal-800' },
    { label: 'قوانین فعال', value: String((controlSummary?.activeRulesCount ?? dashboard?.totalActiveRulesCount ?? rules.filter((r) => r.status === 'active').length).toLocaleString('fa-IR')), tone: 'text-emerald-700' },
    { label: 'نسخه‌های جدید قوانین', value: String((controlSummary?.newRuleVersionsCount ?? ruleVersions.length).toLocaleString('fa-IR')), tone: 'text-slate-900' },
    { label: 'اسناد دارای خطا', value: String((controlSummary?.failedVouchersCount ?? dashboard?.failedCount ?? 0).toLocaleString('fa-IR')), tone: 'text-rose-700' },
    { label: 'مغایرت‌های باز', value: String((controlSummary?.openReconciliationsCount ?? 0).toLocaleString('fa-IR')), tone: 'text-amber-700' },
    { label: 'ارزش کل مغایرت‌ها (ریال)', value: Number(controlSummary?.totalDiscrepancyValue ?? 0).toLocaleString('fa-IR'), tone: 'text-rose-700' },
    { label: 'عملیات فاقد الگوی فعال', value: String((controlSummary?.unmappedOperationsCount ?? dashboard?.missingRuleOperationsCount ?? 0).toLocaleString('fa-IR')), tone: 'text-amber-700' },
    { label: 'وضعیت مغایرت انبار', value: RECON_STATUS_LABELS[controlSummary?.inventoryReconciliationStatus ?? 'not_run'], tone: 'text-slate-800' },
    { label: 'وضعیت مغایرت اشخاص', value: RECON_STATUS_LABELS[controlSummary?.contactsReconciliationStatus ?? 'not_run'], tone: 'text-slate-800' },
    { label: 'وضعیت صندوق و بانک', value: RECON_STATUS_LABELS[controlSummary?.cashBankReconciliationStatus ?? 'not_run'], tone: 'text-slate-800' },
  ];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-base font-bold text-slate-900">
            مدیریت پیکربندی موتور حسابداری
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            تنظیمات عمومی، درخت کدینگ، الگوهای چندردیفی عملیات، طراح سند، آزمون پیش از فعال‌سازی، مدیریت نسخه و داشبورد وضعیت.
            {' · '}
            {sqlConnected ? 'متصل به SQL Server' : 'در انتظار اتصال SQL Server'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadAll()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg self-start lg:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>بروزرسانی از دیتابیس</span>
        </button>
      </div>

      {/* 7-Section Segmented Tab Navigation */}
      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl overflow-x-auto">
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs rounded-lg whitespace-nowrap transition-colors ${
                active
                  ? 'bg-white text-teal-800 font-bold shadow-xs'
                  : 'text-slate-600 font-medium hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* Management Control Dashboard (10 KPIs + Filters) */}
      {activeTab === 'status' && (
        <div className="space-y-4">
          {!sqlConnected && (
            <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3">
              اتصال زنده SQL Server فعال نیست؛ شبیه‌سازی، مقایسه روش‌ها و مغایرت‌گیری محاسباتی در دسترس‌اند و آمار ذخیره‌شده پس از اتصال به دیتابیس و اجرای مهاجرت نسخه ۱۱ از جداول واقعی خوانده می‌شوند.
            </div>
          )}
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-3 text-xs">
            <span className="font-semibold text-slate-700">فیلتر داشبورد:</span>
            <input
              value={generalConfig.companyId}
              onChange={(e) => setGeneralConfig((p) => ({ ...p, companyId: e.target.value }))}
              placeholder="شناسه شرکت"
              className="px-3 py-1.5 border border-slate-200 rounded-lg w-36"
            />
            <select
              value={generalConfig.branchId}
              onChange={(e) => setGeneralConfig((p) => ({ ...p, branchId: e.target.value }))}
              className="px-3 py-1.5 border border-slate-200 rounded-lg bg-white"
            >
              <option value="default">همه شعب</option>
              {(state.branches ?? []).map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
            <input
              value={dashPeriodFilter}
              onChange={(e) => setDashPeriodFilter(e.target.value)}
              placeholder="دوره مالی (مثال: all)"
              className="px-3 py-1.5 border border-slate-200 rounded-lg w-36 tabular-nums"
            />
            <button
              type="button"
              onClick={() => void loadControlMetrics()}
              className="px-3 py-1.5 text-xs font-medium text-teal-800 bg-white border border-teal-300 hover:bg-teal-50 rounded-lg"
            >
              اعمال فیلتر
            </button>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3.5">
            {statusCards.map((card) => (
              <div key={card.label} className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="text-[11px] text-slate-500">{card.label}</div>
                <div className={`text-lg font-bold mt-2 tabular-nums ${card.tone}`}>
                  {card.value}
                </div>
              </div>
            ))}
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-600">
            <div>
              روش موجودی فعال: <strong className="text-slate-900">{INVENTORY_METHOD_LABELS[generalConfig.inventoryMethod]}</strong>
              {' · '}
              بهای تمام‌شده: <strong className="text-slate-900">{COSTING_METHOD_LABELS[generalConfig.costingMethod]}</strong>
              {' · '}
              حساب‌های فعال: <strong className="text-slate-900 tabular-nums">{effectiveAccounts.filter((a) => a.isActive).length}</strong>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveTab('simulation')}
                className="px-3.5 py-2 text-xs font-medium text-teal-800 bg-white border border-teal-300 hover:bg-teal-50 rounded-lg"
              >
                باز کردن شبیه‌ساز سند
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('reconciliation')}
                className="px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
              >
                اجرای مغایرت‌گیری
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Section 1: General Settings */}
      {activeTab === 'general' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900">تنظیمات عمومی موتور حسابداری</h3>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                نسخه فعلی: {generalConfig.versionNumber || 1}
                {generalConfig.updatedBy ? ` · آخرین تغییر توسط ${generalConfig.updatedBy}` : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={handleSaveGeneral}
              disabled={!sqlConnected}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>ذخیره تنظیمات در دیتابیس</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <label className="space-y-1">
              <span className="text-xs font-medium text-slate-700">روش نگهداری موجودی</span>
              <select
                value={generalConfig.inventoryMethod}
                onChange={(e) => {
                  setDirtyGeneral(true);
                  setGeneralConfig((p) => ({ ...p, inventoryMethod: e.target.value as ConfigInventoryMethod }));
                }}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
              >
                <option value="perpetual">دائمی (ثبت لحظه‌ای COGS)</option>
                <option value="periodic">ادواری (محاسبه COGS پایان دوره)</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-xs font-medium text-slate-700">روش بهای تمام‌شده کالا</span>
              <select
                value={generalConfig.costingMethod}
                onChange={(e) => {
                  setDirtyGeneral(true);
                  setGeneralConfig((p) => ({ ...p, costingMethod: e.target.value as ConfigCostingMethod }));
                }}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
              >
                {(Object.entries(COSTING_METHOD_LABELS) as Array<[ConfigCostingMethod, string]>).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-xs font-medium text-slate-700">سطح تأیید پیش‌فرض اسناد</span>
              <select
                value={generalConfig.approvalLevel}
                onChange={(e) => {
                  setDirtyGeneral(true);
                  setGeneralConfig((p) => ({ ...p, approvalLevel: e.target.value as ConfigApprovalLevel }));
                }}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
              >
                {(Object.entries(APPROVAL_LEVEL_LABELS) as Array<[ConfigApprovalLevel, string]>).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-xs font-medium text-slate-700">شرکت</span>
              <input
                value={generalConfig.companyId}
                onChange={(e) => {
                  setDirtyGeneral(true);
                  setGeneralConfig((p) => ({ ...p, companyId: e.target.value }));
                }}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs font-medium text-slate-700">شعبه</span>
              <select
                value={generalConfig.branchId}
                onChange={(e) => {
                  setDirtyGeneral(true);
                  setGeneralConfig((p) => ({ ...p, branchId: e.target.value }));
                }}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
              >
                <option value="default">همه شعب / پیش‌فرض</option>
                {(state.branches ?? []).map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-xs font-medium text-slate-700">تاریخ اجرای تنظیمات</span>
              <input
                type="date"
                value={generalConfig.effectiveDate ?? ''}
                onChange={(e) => {
                  setDirtyGeneral(true);
                  setGeneralConfig((p) => ({ ...p, effectiveDate: e.target.value }));
                }}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg tabular-nums"
              />
            </label>
          </div>

          <div className="border-t border-slate-100 pt-4 space-y-2.5">
            <div className="text-xs font-bold text-slate-900">سیاست صدور خودکار اسناد</div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              {(
                [
                  ['purchases', 'خرید'],
                  ['sales', 'فروش'],
                  ['receipts', 'دریافت'],
                  ['payments', 'پرداخت'],
                  ['inventory', 'انبار'],
                  ['periodEndClosing', 'بستن پایان دوره'],
                ] as const
              ).map(([k, lbl]) => {
                const active = generalConfig.autoPostPolicy[k];
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => {
                      setDirtyGeneral(true);
                      setGeneralConfig((p) => ({
                        ...p,
                        autoPostPolicy: { ...p.autoPostPolicy, [k]: !p.autoPostPolicy[k] },
                      }));
                    }}
                    className={`py-2.5 px-3 text-xs font-medium rounded-lg border text-center transition-colors ${
                      active
                        ? 'bg-teal-50 border-teal-300 text-teal-900 font-semibold'
                        : 'bg-slate-50 border-slate-200 text-slate-500'
                    }`}
                  >
                    {lbl} · {active ? 'خودکار' : 'دستی'}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="border-t border-slate-100 pt-4 space-y-2.5">
            <div className="text-xs font-bold text-slate-900">حساب‌های پیش‌فرض موتور</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {(
                [
                  ['cash', 'صندوق نقدی'],
                  ['bank', 'بانک'],
                  ['accountsReceivable', 'دریافتنی تجاری'],
                  ['accountsPayable', 'پرداختنی تجاری'],
                  ['inventory', 'موجودی کالا'],
                  ['salesRevenue', 'درآمد فروش'],
                  ['cogs', 'بهای تمام‌شده'],
                ] as const
              ).map(([k, lbl]) => (
                <label key={k} className="space-y-1">
                  <span className="text-[11px] text-slate-600">{lbl}</span>
                  <select
                    value={generalConfig.defaultAccounts[k] ?? ''}
                    onChange={(e) => {
                      setDirtyGeneral(true);
                      setGeneralConfig((p) => ({
                        ...p,
                        defaultAccounts: { ...p.defaultAccounts, [k]: e.target.value },
                      }));
                    }}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg tabular-nums"
                  >
                    <option value="">انتخاب حساب...</option>
                    {effectiveAccounts.map((a) => (
                      <option key={a.id} value={a.code}>{a.code} — {a.name}</option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </div>

          <label className="block space-y-1 pt-2 border-t border-slate-100">
            <span className="text-xs font-medium text-slate-700">دلیل تغییر (برای ثبت در تاریخچه نسخه‌ها)</span>
            <input
              value={generalConfig.changeReason ?? ''}
              onChange={(e) => {
                setDirtyGeneral(true);
                setGeneralConfig((p) => ({ ...p, changeReason: e.target.value }));
              }}
              placeholder="مثال: تغییر روش بهای تمام‌شده برای سال مالی جدید"
              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
            />
          </label>
        </div>
      )}

      {/* Section 2: Hierarchical Chart of Accounts */}
      {activeTab === 'accounts' && (
        <ConfigAccountsTreeTab
          accounts={effectiveAccounts}
          sqlConnected={sqlConnected}
          onCreate={handleCreateAccount}
          onUpdate={handleUpdateAccount}
          onToggle={handleToggleAccount}
        />
      )}

      {/* Section 3: Operations Matrix Table (all 9 required columns) */}
      {activeTab === 'operations' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto w-fit max-w-full">
              {([['all', 'همه ماژول‌ها'], ...Object.entries(MODULE_LABELS)] as Array<['all' | ConfigModule, string]>).map(
                ([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setModuleFilter(k)}
                    className={`px-3 py-1.5 text-xs rounded-md whitespace-nowrap ${
                      moduleFilter === k ? 'bg-white text-teal-800 font-semibold shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    {lbl}
                  </button>
                )
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setDesignerRule({ ...DEFAULT_EMPTY_RULE, id: `rule-${Date.now()}`, operationCode: '', title: 'الگوی عملیات جدید' });
                setActiveTab('designer');
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg self-start sm:self-auto"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>افزودن الگوی جدید</span>
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <th className="py-3 px-3 whitespace-nowrap">کد عملیات</th>
                    <th className="py-3 px-3 whitespace-nowrap">عنوان عملیات</th>
                    <th className="py-3 px-3 whitespace-nowrap">ماژول</th>
                    <th className="py-3 px-3 whitespace-nowrap">روش موجودی</th>
                    <th className="py-3 px-3 whitespace-nowrap">حساب بدهکار</th>
                    <th className="py-3 px-3 whitespace-nowrap">حساب بستانکار</th>
                    <th className="py-3 px-3 whitespace-nowrap">مبلغ</th>
                    <th className="py-3 px-3 whitespace-nowrap">وضعیت</th>
                    <th className="py-3 px-3 whitespace-nowrap">تأیید</th>
                    <th className="py-3 px-3 w-12" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleRules.map((rule) => {
                    const first = rule.lines[0];
                    const extra = Math.max(0, rule.lines.length - 1);
                    return (
                      <tr key={rule.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-3 font-mono text-teal-800 whitespace-nowrap">{rule.operationCode}</td>
                        <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-nowrap">
                          {rule.title}
                          {extra > 0 && <span className="text-[10px] font-normal text-slate-400 mr-1.5">(+{extra} ردیف)</span>}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">{MODULE_LABELS[rule.module]}</td>
                        <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">{INVENTORY_METHOD_LABELS[rule.inventoryMethod]}</td>
                        <td className="py-2.5 px-3 font-mono text-slate-800 tabular-nums whitespace-nowrap">{first?.debitAccountCode ?? '—'}</td>
                        <td className="py-2.5 px-3 font-mono text-slate-800 tabular-nums whitespace-nowrap">{first?.creditAccountCode ?? '—'}</td>
                        <td className="py-2.5 px-3 font-mono text-slate-500 text-[11px] max-w-[180px] truncate">{first?.formulaExpr || first?.amountSource || '—'}</td>
                        <td className={`py-2.5 px-3 font-semibold whitespace-nowrap ${rule.status === 'active' ? 'text-emerald-700' : 'text-slate-400'}`}>
                          {rule.status === 'active' ? 'فعال' : 'غیرفعال'}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">{APPROVAL_LEVEL_LABELS[rule.approvalLevel]}</td>
                        <td className="py-2.5 px-3 text-center">
                          <button
                            type="button"
                            onClick={() => {
                              setDesignerRule(rule);
                              setPreviewResult(null);
                              setValidationReport(null);
                              setActiveTab('designer');
                            }}
                            className="p-1.5 text-slate-500 hover:text-teal-800 hover:bg-teal-50 rounded-md"
                            title="ویرایش در طراح سند"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Section 4 & 5: Designer and Pre-activation Validation */}
      {(activeTab === 'designer' || activeTab === 'validation') && (
        <ConfigRuleDesignerTab
          rule={designerRule}
          onChange={setDesignerRule}
          accounts={effectiveAccounts}
          existingRules={rules}
          mode={activeTab}
          onPreview={handlePreviewRule}
          onValidate={handleValidateRule}
          onSaveRule={handleSaveRule}
          previewResult={previewResult}
          validationReport={validationReport}
          sqlConnected={sqlConnected}
        />
      )}

      {/* PROMPT 09: Accounting Simulation Tab */}
      {activeTab === 'simulation' && (
        <ConfigSimulationTab
          companyId={generalConfig.companyId}
          branchId={generalConfig.branchId}
          defaultInventoryMethod={generalConfig.inventoryMethod}
          defaultCostingMethod={generalConfig.costingMethod}
          accounts={effectiveAccounts}
          sqlConnected={sqlConnected}
          onNotify={notify}
        />
      )}

      {/* PROMPT 09: Accounting Reconciliation Tab */}
      {activeTab === 'reconciliation' && (
        <ConfigReconciliationTab
          companyId={generalConfig.companyId}
          branchId={generalConfig.branchId}
          inventoryMethod={generalConfig.inventoryMethod}
          onNotify={notify}
          onChanged={() => void loadControlMetrics()}
        />
      )}

      {/* Section 6 + PROMPT 09: Rule Version History Report (8 required columns) & Actions */}
      {activeTab === 'versions' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100">
              <h3 className="text-sm font-bold text-slate-900">گزارش تاریخچه تغییرات و نسخه‌بندی قوانین حسابداری</h3>
            </div>
            {ruleHistory.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                هنوز نسخه جدیدی از قوانین حسابداری ثبت نشده است.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-right">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="py-2.5 px-3">نام عملیات</th>
                      <th className="py-2.5 px-3">نسخه قبلی</th>
                      <th className="py-2.5 px-3">نسخه جدید</th>
                      <th className="py-2.5 px-3">تغییرات انجام‌شده</th>
                      <th className="py-2.5 px-3">کاربر</th>
                      <th className="py-2.5 px-3">تاریخ تغییر</th>
                      <th className="py-2.5 px-3">دلیل تغییر</th>
                      <th className="py-2.5 px-3">وضعیت تأیید</th>
                      <th className="py-2.5 px-3">عملیات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {ruleHistory.map((row, idx) => {
                      const ver = ruleVersions[idx];
                      return (
                        <tr key={`${row.ruleCode}-${row.newVersion}-${idx}`} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-nowrap">{row.operationName}</td>
                          <td className="py-2.5 px-3 font-mono text-slate-500">{row.previousVersion}</td>
                          <td className="py-2.5 px-3 font-mono font-bold text-teal-800">{row.newVersion}</td>
                          <td className="py-2.5 px-3 text-slate-600 max-w-[260px]">{row.changesMade}</td>
                          <td className="py-2.5 px-3 text-slate-800 whitespace-nowrap">{row.changedBy}</td>
                          <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">{row.changeDate}</td>
                          <td className="py-2.5 px-3 text-slate-600">{row.reason}</td>
                          <td className={`py-2.5 px-3 font-semibold whitespace-nowrap ${row.approvalStatus === 'active' ? 'text-emerald-700' : row.approvalStatus === 'pending_approval' ? 'text-amber-700' : 'text-slate-600'}`}>
                            {row.approvalStatusLabel}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap space-x-1 space-x-reverse">
                            {ver && ver.RuleStatus === 'pending_approval' && (
                              <button
                                type="button"
                                onClick={() => void handleApproveRuleVersion(ver.RuleID)}
                                className="px-2 py-1 text-[11px] font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded"
                              >
                                تأیید
                              </button>
                            )}
                            {ver && (
                              <button
                                type="button"
                                onClick={() => void handleRollbackRuleVersion(ver.RuleID)}
                                className="px-2 py-1 text-[11px] text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded"
                              >
                                بازگشت
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100">
              <h3 className="text-sm font-bold text-slate-900">تاریخچه نسخه‌های پیکربندی دیتابیس</h3>
            </div>
            {versions.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                {sqlConnected
                  ? 'هنوز هیچ تاریخچه تغییری ثبت نشده است.'
                  : 'تاریخچه نسخه‌ها پس از اتصال به SQL Server و اجرای مهاجرت‌های ۱۰ و ۱۱ نمایش داده می‌شود.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-right">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="py-2.5 px-3">نوع موجودیت</th>
                      <th className="py-2.5 px-3">شماره نسخه</th>
                      <th className="py-2.5 px-3">نسخه قبلی</th>
                      <th className="py-2.5 px-3">تاریخ ایجاد</th>
                      <th className="py-2.5 px-3">تاریخ اجرا</th>
                      <th className="py-2.5 px-3">کاربر ایجادکننده</th>
                      <th className="py-2.5 px-3">دلیل تغییر</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {versions.map((v) => (
                      <tr key={v.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                          {v.entityType === 'general_config'
                            ? 'تنظیمات عمومی'
                            : v.entityType === 'operation_rule'
                              ? 'الگوی عملیات'
                              : 'حساب کدینگ'}
                        </td>
                        <td className="py-2.5 px-3 font-mono font-bold text-teal-800">{v.versionNumber}</td>
                        <td className="py-2.5 px-3 font-mono text-slate-500">{v.previousVersion ?? '—'}</td>
                        <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">{v.createdAt.slice(0, 10)}</td>
                        <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">{v.effectiveDate ?? '—'}</td>
                        <td className="py-2.5 px-3 text-slate-800 whitespace-nowrap">{v.createdBy}</td>
                        <td className="py-2.5 px-3 text-slate-600">{v.changeReason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
