import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Building2,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  Lock,
  Percent,
  Plus,
  Power,
  RefreshCw,
  Send,
  ShieldCheck,
  Unlock,
} from 'lucide-react';
import { getAuthHeaders } from '../utils/sqlApiClient';
import { useFormCrashDraft } from '../context/CrashRecoveryContext';
import { formatJalaliDate, toPersianDigits } from '../utils/format';
import { JalaliDatePicker } from './JalaliDatePicker';
import { Modal } from './Modal';
import { ExactFinancialReportsPanel } from './ExactFinancialReportsPanel';
import { MoadianAndBackupPanel } from './MoadianAndBackupPanel';

type GovernanceTab = 'fiscal_periods' | 'tax_rules' | 'exact_reports' | 'tax_ops' | 'audit_chain' | 'multi_company';
type FiscalPeriodStatus = 'open' | 'soft_closed' | 'closed';

interface FiscalPeriodItem {
  id: string;
  code: string;
  title: string;
  startDate: string;
  endDate: string;
  status: FiscalPeriodStatus;
  closedBy?: string | null;
  closedAt?: string | null;
  reopenAuditId?: string | null;
  createdAt: string;
}

interface TaxRuleItem {
  id: string;
  ruleCode: string;
  effectiveFrom: string;
  effectiveTo?: string | null;
  vatPercent: string;
  verifiedByAdmin: boolean;
  referenceNote?: string | null;
  createdBy?: string | null;
  createdAt: string;
}

interface AuditVerificationSummary {
  ok: boolean;
  checkedCount: number;
  brokenAtIndex?: number;
  reason?: string;
}

interface AuditEntryItem {
  id: number;
  action: string;
  entityType: string;
  entityId: string | null;
  actorUserId: string | null;
  clientId: string | null;
  summary: string;
  beforeJson: string | null;
  afterJson: string | null;
  prevHash: string;
  entryHash: string;
  createdAt: string;
}

interface CompanyPreviewResult {
  ok: boolean;
  databaseName?: string;
  companyCodeNormalized?: string;
  isSandbox?: boolean;
  error?: string;
}

interface RegisteredCompanyItem {
  id: string;
  code: string;
  name: string;
  isSandbox: boolean;
  isActive: boolean;
  databaseName: string;
  serverHost: string;
  port: number;
  sqlUsername: string;
  schemaVersion: number;
  createdAt: string;
}

export interface EnterpriseGovernanceViewProps {
  isAdmin?: boolean;
}

const PERIOD_STATUS_META: Record<FiscalPeriodStatus, { label: string; className: string }> = {
  open: { label: 'باز', className: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  soft_closed: { label: 'بسته موقت', className: 'bg-amber-50 text-amber-900 border-amber-200' },
  closed: { label: 'بسته قطعی', className: 'bg-slate-100 text-slate-700 border-slate-300' },
};

function formatDateTimeFa(iso?: string | null): string {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('fa-IR', {
      dateStyle: 'short',
      timeStyle: 'short',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function truncateHash(hash: string): string {
  if (!hash) return '—';
  if (hash.length <= 18) return hash;
  return `${hash.slice(0, 10)}…${hash.slice(-6)}`;
}

function prettyJson(raw: string | null): string {
  if (!raw) return '—';
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

function todayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export const EnterpriseGovernanceView: React.FC<EnterpriseGovernanceViewProps> = ({
  isAdmin = false,
}) => {
  const [activeTab, setActiveTab] = useState<GovernanceTab>('fiscal_periods');
  const [loading, setLoading] = useState(false);
  const [sqlOffline, setSqlOffline] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [fiscalPeriods, setFiscalPeriods] = useState<FiscalPeriodItem[]>([]);
  const [taxRules, setTaxRules] = useState<TaxRuleItem[]>([]);
  const [auditSummary, setAuditSummary] = useState<AuditVerificationSummary | null>(null);

  // Fiscal period creation
  const [showCreatePeriod, setShowCreatePeriod] = useState(false);
  const [periodCode, setPeriodCode] = useState('');
  const [periodTitle, setPeriodTitle] = useState('');
  const [periodStart, setPeriodStart] = useState(() => todayIso());
  const [periodEnd, setPeriodEnd] = useState(() => todayIso());
  const [savingPeriod, setSavingPeriod] = useState(false);

  // Fiscal period transition modal
  const [transitionTarget, setTransitionTarget] = useState<{
    period: FiscalPeriodItem;
    targetStatus: FiscalPeriodStatus;
  } | null>(null);
  const [transitionReason, setTransitionReason] = useState('');
  const [transitioning, setTransitioning] = useState(false);

  // Tax rule creation
  const [showCreateTax, setShowCreateTax] = useState(false);
  const [ruleCode, setRuleCode] = useState('VAT_STD');
  const [effectiveFrom, setEffectiveFrom] = useState(() => todayIso());
  const [effectiveTo, setEffectiveTo] = useState('');
  const [vatPercent, setVatPercent] = useState('10');
  const [referenceNote, setReferenceNote] = useState('');
  const [verifiedByAdmin, setVerifiedByAdmin] = useState(false);
  const [savingTax, setSavingTax] = useState(false);

  // Audit chain verification
  const [verifyingChain, setVerifyingChain] = useState(false);
  const [auditEntries, setAuditEntries] = useState<AuditEntryItem[]>([]);
  const [chainResult, setChainResult] = useState<AuditVerificationSummary | null>(null);
  const [expandedAuditId, setExpandedAuditId] = useState<number | null>(null);

  // Multi-company DB provisioning preview
  const [coCode, setCoCode] = useState('');
  const [coName, setCoName] = useState('');
  const [coIsSandbox, setCoIsSandbox] = useState(false);
  const [coHost, setCoHost] = useState('sql.internal.local');
  const [coPort, setCoPort] = useState('1433');
  const [coSqlUser, setCoSqlUser] = useState('mizan_app');
  const [coSqlPass, setCoSqlPass] = useState('');
  const [coEncryptTls, setCoEncryptTls] = useState(true);
  const [coTrustCert, setCoTrustCert] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewResult, setPreviewResult] = useState<CompanyPreviewResult | null>(null);

  const periodDraftPayload = useMemo(
    () => ({ periodCode, periodTitle, periodStart, periodEnd }),
    [periodCode, periodTitle, periodStart, periodEnd]
  );

  useFormCrashDraft<typeof periodDraftPayload>({
    formId: 'fiscal_period_create_form',
    view: 'enterprise_governance',
    label: 'فرم تعریف دوره مالی',
    summary: periodTitle.trim() || periodCode.trim() || undefined,
    isDirty: showCreatePeriod && (periodCode.trim().length > 0 || periodTitle.trim().length > 0),
    data: periodDraftPayload,
    onRestore: (d) => {
      if (!d) return;
      setPeriodCode(d.periodCode || '');
      setPeriodTitle(d.periodTitle || '');
      setPeriodStart(d.periodStart || todayIso());
      setPeriodEnd(d.periodEnd || todayIso());
      setShowCreatePeriod(true);
    },
  });

  const taxRuleDraftPayload = useMemo(
    () => ({ ruleCode, effectiveFrom, effectiveTo, vatPercent, referenceNote, verifiedByAdmin }),
    [ruleCode, effectiveFrom, effectiveTo, vatPercent, referenceNote, verifiedByAdmin]
  );

  useFormCrashDraft<typeof taxRuleDraftPayload>({
    formId: 'tax_rule_create_form',
    view: 'enterprise_governance',
    label: 'فرم تعریف قاعده مالیاتی',
    summary: referenceNote.trim().slice(0, 32) || ruleCode || undefined,
    isDirty: showCreateTax && (referenceNote.trim().length > 0 || effectiveTo.trim().length > 0),
    data: taxRuleDraftPayload,
    onRestore: (d) => {
      if (!d) return;
      if (d.ruleCode) setRuleCode(d.ruleCode);
      if (d.effectiveFrom) setEffectiveFrom(d.effectiveFrom);
      setEffectiveTo(d.effectiveTo || '');
      if (d.vatPercent) setVatPercent(d.vatPercent);
      setReferenceNote(d.referenceNote || '');
      setVerifiedByAdmin(Boolean(d.verifiedByAdmin));
      setShowCreateTax(true);
    },
  });

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    setSqlOffline(false);
    try {
      const res = await fetch('/api/governance/overview', {
        headers: getAuthHeaders(),
        credentials: 'include',
      });
      if (res.status === 503) {
        setSqlOffline(true);
        setFiscalPeriods([]);
        setTaxRules([]);
        setAuditSummary(null);
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error || 'خطا در دریافت اطلاعات حاکمیت سازمانی.');
        return;
      }
      setFiscalPeriods(Array.isArray(data.fiscalPeriods) ? data.fiscalPeriods : []);
      setTaxRules(Array.isArray(data.taxRules) ? data.taxRules : []);
      setAuditSummary(data.auditSummary ?? null);
    } catch {
      setErrorMsg('امکان برقراری ارتباط با سرور مرکزی وجود ندارد.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleCreatePeriod = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    setSavingPeriod(true);
    try {
      const res = await fetch('/api/governance/fiscal-periods', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'include',
        body: JSON.stringify({
          code: periodCode,
          title: periodTitle,
          startDate: periodStart,
          endDate: periodEnd,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error || 'ثبت دوره مالی ناموفق بود.');
        return;
      }
      setSuccessMsg('دوره مالی جدید با موفقیت ثبت شد.');
      setPeriodCode('');
      setPeriodTitle('');
      setShowCreatePeriod(false);
      await loadOverview();
    } catch {
      setErrorMsg('خطا در ارسال درخواست ثبت دوره مالی.');
    } finally {
      setSavingPeriod(false);
    }
  };

  const handleConfirmTransition = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transitionTarget) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setTransitioning(true);
    try {
      const res = await fetch(
        `/api/governance/fiscal-periods/${encodeURIComponent(transitionTarget.period.id)}/status`,
        {
          method: 'POST',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          credentials: 'include',
          body: JSON.stringify({
            targetStatus: transitionTarget.targetStatus,
            reason: transitionReason,
          }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error || 'تغییر وضعیت دوره مالی ناموفق بود.');
        return;
      }
      setSuccessMsg(
        `وضعیت دوره «${transitionTarget.period.title}» به «${PERIOD_STATUS_META[transitionTarget.targetStatus].label}» تغییر کرد و در زنجیره ممیزی ثبت شد.`
      );
      setTransitionTarget(null);
      setTransitionReason('');
      await loadOverview();
    } catch {
      setErrorMsg('خطا در تغییر وضعیت دوره مالی.');
    } finally {
      setTransitioning(false);
    }
  };

  const handleCreateTaxRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    setSavingTax(true);
    try {
      const res = await fetch('/api/governance/tax-rules', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'include',
        body: JSON.stringify({
          ruleCode,
          effectiveFrom,
          effectiveTo: effectiveTo || undefined,
          vatPercent,
          verifiedByAdmin,
          referenceNote: referenceNote || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error || 'ثبت نرخ مالیات جدید ناموفق بود.');
        return;
      }
      setSuccessMsg('نسخه جدید نرخ مالیات ثبت شد. اسناد گذشته بدون تغییر باقی می‌مانند.');
      setReferenceNote('');
      setVerifiedByAdmin(false);
      setShowCreateTax(false);
      await loadOverview();
    } catch {
      setErrorMsg('خطا در ارسال درخواست نرخ مالیات.');
    } finally {
      setSavingTax(false);
    }
  };

  const handleVerifyAuditChain = async () => {
    setErrorMsg(null);
    setVerifyingChain(true);
    try {
      const res = await fetch('/api/governance/audit-chain/verify?limit=500', {
        headers: getAuthHeaders(),
        credentials: 'include',
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 503) {
        setSqlOffline(true);
        setErrorMsg('برای راستی‌آزمایی زنجیره ممیزی، اتصال SQL Server باید برقرار باشد.');
        return;
      }
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error || 'راستی‌آزمایی زنجیره ممیزی ناموفق بود.');
        return;
      }
      setChainResult(data.verification ?? null);
      setAuditSummary(data.verification ?? null);
      setAuditEntries(Array.isArray(data.entries) ? data.entries : []);
    } catch {
      setErrorMsg('خطا در ارتباط با سرور برای بررسی زنجیره ممیزی.');
    } finally {
      setVerifyingChain(false);
    }
  };

  const handlePreviewCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setPreviewResult(null);
    setPreviewLoading(true);
    try {
      const res = await fetch('/api/governance/companies/preview', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'include',
        body: JSON.stringify({
          companyCode: coCode,
          companyName: coName,
          isSandbox: coIsSandbox,
          serverHost: coHost,
          port: Number(coPort) || 1433,
          sqlUsername: coSqlUser,
          sqlPassword: coSqlPass,
          encryptTls: coEncryptTls,
          trustServerCert: coTrustCert,
        }),
      });
      const data = await res.json().catch(() => ({}));
      setPreviewResult({
        ok: Boolean(data.ok),
        databaseName: data.databaseName,
        companyCodeNormalized: data.companyCodeNormalized,
        isSandbox: data.isSandbox,
        error: data.error,
      });
    } catch {
      setPreviewResult({ ok: false, error: 'خطا در ارتباط با سرور برای اعتبارسنجی مشخصات.' });
    } finally {
      setPreviewLoading(false);
    }
  };

  // Registered multi-company DB list & real provisioning (Phase 05)
  const [companies, setCompanies] = useState<RegisteredCompanyItem[]>([]);
  const [companiesLoading, setCompaniesLoading] = useState(false);
  const [runPhysicalProvision, setRunPhysicalProvision] = useState(false);
  const [provisioningCompany, setProvisioningCompany] = useState(false);
  const [companyStatusTarget, setCompanyStatusTarget] = useState<{
    company: RegisteredCompanyItem;
    nextActive: boolean;
  } | null>(null);
  const [companyStatusReason, setCompanyStatusReason] = useState('');
  const [companyStatusSaving, setCompanyStatusSaving] = useState(false);

  const loadCompanies = useCallback(async () => {
    if (!isAdmin) return;
    setCompaniesLoading(true);
    try {
      const res = await fetch('/api/governance/companies', {
        headers: getAuthHeaders(),
        credentials: 'include',
      });
      if (res.status === 503) {
        setCompanies([]);
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok && Array.isArray(data.companies)) {
        setCompanies(data.companies as RegisteredCompanyItem[]);
      }
    } catch {
      // Ignore transient error; preview remains usable
    } finally {
      setCompaniesLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    if (activeTab === 'multi_company' && isAdmin && !sqlOffline) {
      void loadCompanies();
    }
  }, [activeTab, isAdmin, sqlOffline, loadCompanies]);

  const handleProvisionCompany = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setProvisioningCompany(true);
    try {
      const res = await fetch('/api/governance/companies/provision', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'include',
        body: JSON.stringify({
          companyCode: coCode,
          companyName: coName,
          isSandbox: coIsSandbox,
          serverHost: coHost,
          port: Number(coPort) || 1433,
          sqlUsername: coSqlUser,
          sqlPassword: coSqlPass,
          encryptTls: coEncryptTls,
          trustServerCert: coTrustCert,
          runPhysicalProvision,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error || 'ثبت یا راه‌اندازی دیتابیس مستقل ناموفق بود.');
        return;
      }
      setSuccessMsg(
        `شرکت «${data.record?.name || coName}» با دیتابیس «${data.record?.databaseName || ''}» در رجیستری مرکزی ثبت شد.`
      );
      setCoSqlPass('');
      setPreviewResult(null);
      await loadCompanies();
    } catch {
      setErrorMsg('خطا در ارتباط با سرور برای ثبت شرکت جدید.');
    } finally {
      setProvisioningCompany(false);
    }
  };

  const handleConfirmCompanyStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!companyStatusTarget) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setCompanyStatusSaving(true);
    try {
      const res = await fetch(
        `/api/governance/companies/${encodeURIComponent(companyStatusTarget.company.id)}/status`,
        {
          method: 'POST',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          credentials: 'include',
          body: JSON.stringify({
            isActive: companyStatusTarget.nextActive,
            reason: companyStatusReason,
          }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setErrorMsg(data.error || 'تغییر وضعیت شرکت ناموفق بود.');
        return;
      }
      setSuccessMsg(
        `وضعیت شرکت «${companyStatusTarget.company.name}» به «${companyStatusTarget.nextActive ? 'فعال' : 'تعلیق‌شده'}» تغییر کرد و در ممیزی مرکزی ثبت شد.`
      );
      setCompanyStatusTarget(null);
      setCompanyStatusReason('');
      await loadCompanies();
    } catch {
      setErrorMsg('خطا در تغییر وضعیت شرکت.');
    } finally {
      setCompanyStatusSaving(false);
    }
  };

  const openPeriodCount = fiscalPeriods.filter((p) => p.status === 'open').length;

  return (
    <div className="space-y-5" dir="rtl">
      {/* Page Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1.5 min-w-0">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-teal-700 shrink-0" />
            <h1 className="text-lg font-extrabold text-slate-900">حاکمیت سازمانی و کنترل‌های مالی</h1>
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
            <span className="tabular-nums">{toPersianDigits(fiscalPeriods.length)} دوره مالی</span>
            <span className="text-slate-300">·</span>
            <span className="tabular-nums">{toPersianDigits(openPeriodCount)} دوره باز</span>
            <span className="text-slate-300">·</span>
            <span className="tabular-nums">{toPersianDigits(taxRules.length)} نسخه نرخ مالیات</span>
            {auditSummary && (
              <>
                <span className="text-slate-300">·</span>
                <span className={auditSummary.ok ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold'}>
                  {auditSummary.ok
                    ? `زنجیره ممیزی سالم (${toPersianDigits(auditSummary.checkedCount)} رکورد)`
                    : 'مغایرت در زنجیره ممیزی'}
                </span>
              </>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 whitespace-nowrap shrink-0 disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>بروزرسانی</span>
        </button>
      </div>

      {/* Offline / SQL Disconnected Notice */}
      {sqlOffline && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-start gap-3 text-xs text-amber-950">
          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div className="space-y-1 leading-6">
            <strong className="block font-bold">اتصال SQL Server در دسترس نیست</strong>
            <p className="text-amber-900">
              مدیریت دوره‌های مالی، نرخ‌های مالیات و راستی‌آزمایی زنجیره ممیزی نیازمند اتصال فعال به پایگاه داده مرکزی است.
              بخش «چندشرکتی و دیتابیس مستقل» در حالت پیش‌نمایش و اعتبارسنجی همچنان قابل استفاده است.
            </p>
          </div>
        </div>
      )}

      {/* Alerts */}
      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3 text-xs text-rose-900 flex items-center justify-between gap-3">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-rose-700 font-bold hover:underline whitespace-nowrap shrink-0"
          >
            بستن
          </button>
        </div>
      )}
      {successMsg && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 text-xs text-emerald-900 flex items-center justify-between gap-3">
          <span>{successMsg}</span>
          <button
            type="button"
            onClick={() => setSuccessMsg(null)}
            className="text-emerald-700 font-bold hover:underline whitespace-nowrap shrink-0"
          >
            بستن
          </button>
        </div>
      )}

      {/* Tabs */}
      <div className="flex items-center gap-1 border-b border-slate-200 overflow-x-auto pb-px">
        {(
          [
            { id: 'fiscal_periods', label: 'دوره‌های مالی', icon: CalendarClock },
            { id: 'tax_rules', label: 'نرخ‌های مالیات تاریخ‌دار', icon: Percent },
            { id: 'exact_reports', label: 'گزارش‌های دقیق مالی و مالیات', icon: BarChart3 },
            { id: 'tax_ops', label: 'مؤدیان و پشتیبان', icon: Send },
            { id: 'audit_chain', label: 'راستی‌آزمایی زنجیره ممیزی', icon: ShieldCheck },
            { id: 'multi_company', label: 'چندشرکتی و دیتابیس مستقل', icon: Building2 },
          ] as Array<{ id: GovernanceTab; label: string; icon: React.FC<{ className?: string }> }>
        ).map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'border-teal-700 text-teal-800 bg-teal-50/50'
                  : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* Tab 1: Fiscal Periods */}
      {activeTab === 'fiscal_periods' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h2 className="text-sm font-bold text-slate-900">مدیریت دوره‌های مالی</h2>
              <p className="text-xs text-slate-500">
                دوره‌های بسته موقت یا قطعی اجازه ثبت سند جدید نمی‌دهند؛ بازگشایی مجاز فقط با ثبت علت در زنجیره ممیزی انجام می‌شود.
              </p>
            </div>
            {isAdmin && !sqlOffline && (
              <button
                type="button"
                onClick={() => setShowCreatePeriod((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-teal-800 hover:bg-teal-900 text-white text-xs font-bold whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>دوره مالی جدید</span>
              </button>
            )}
          </div>

          {showCreatePeriod && isAdmin && (
            <form onSubmit={handleCreatePeriod} className="p-4 bg-slate-50 border-b border-slate-200 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <label className="space-y-1 block text-xs">
                  <span className="font-bold text-slate-700">کد دوره</span>
                  <input
                    type="text"
                    required
                    value={periodCode}
                    onChange={(e) => setPeriodCode(e.target.value)}
                    placeholder="FY1405"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
                  />
                </label>
                <label className="space-y-1 block text-xs">
                  <span className="font-bold text-slate-700">عنوان دوره</span>
                  <input
                    type="text"
                    required
                    value={periodTitle}
                    onChange={(e) => setPeriodTitle(e.target.value)}
                    placeholder="سال مالی ۱۴۰۵"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
                  />
                </label>
                <div className="space-y-1 text-xs">
                  <span className="font-bold text-slate-700 block">تاریخ شروع</span>
                  <JalaliDatePicker value={periodStart} onChange={setPeriodStart} />
                </div>
                <div className="space-y-1 text-xs">
                  <span className="font-bold text-slate-700 block">تاریخ پایان</span>
                  <JalaliDatePicker value={periodEnd} onChange={setPeriodEnd} />
                </div>
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreatePeriod(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  انصراف
                </button>
                <button
                  type="submit"
                  disabled={savingPeriod}
                  className="px-4 py-2 rounded-lg bg-teal-800 hover:bg-teal-900 text-white text-xs font-bold disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {savingPeriod ? 'در حال ثبت...' : 'ثبت دوره مالی'}
                </button>
              </div>
            </form>
          )}

          {loading ? (
            <div className="p-8 text-center text-xs text-slate-500">در حال بارگذاری دوره‌های مالی...</div>
          ) : fiscalPeriods.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              {sqlOffline ? 'پس از اتصال به SQL Server فهرست دوره‌ها نمایش داده می‌شود.' : 'هنوز دوره مالی ثبت نشده است.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-4 py-3 font-bold">کد</th>
                    <th className="px-4 py-3 font-bold">عنوان</th>
                    <th className="px-4 py-3 font-bold">بازه زمانی</th>
                    <th className="px-4 py-3 font-bold">وضعیت</th>
                    <th className="px-4 py-3 font-bold">آخرین تغییر</th>
                    {isAdmin && <th className="px-4 py-3 font-bold">عملیات</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {fiscalPeriods.map((fp) => {
                    const meta = PERIOD_STATUS_META[fp.status];
                    return (
                      <tr key={fp.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 font-bold text-slate-900 tabular-nums whitespace-nowrap">{fp.code}</td>
                        <td className="px-4 py-3 text-slate-800 font-medium">{fp.title}</td>
                        <td className="px-4 py-3 text-slate-600 tabular-nums whitespace-nowrap">
                          {formatJalaliDate(fp.startDate)} تا {formatJalaliDate(fp.endDate)}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className={`inline-flex px-2.5 py-0.5 rounded-md border text-[11px] font-bold ${meta.className}`}>
                            {meta.label}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-500 text-[11px] tabular-nums">
                          {fp.closedAt ? (
                            <span>بستن: {formatDateTimeFa(fp.closedAt)}</span>
                          ) : fp.reopenAuditId ? (
                            <span title={fp.reopenAuditId}>بازگشایی: {truncateHash(fp.reopenAuditId)}</span>
                          ) : (
                            <span>ایجاد: {formatDateTimeFa(fp.createdAt)}</span>
                          )}
                        </td>
                        {isAdmin && (
                          <td className="px-4 py-3 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              {fp.status === 'open' && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setTransitionReason('');
                                      setTransitionTarget({ period: fp, targetStatus: 'soft_closed' });
                                    }}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-[11px] font-bold whitespace-nowrap shrink-0"
                                  >
                                    <Lock className="w-3 h-3" />
                                    <span>بستن موقت</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setTransitionReason('');
                                      setTransitionTarget({ period: fp, targetStatus: 'closed' });
                                    }}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-bold whitespace-nowrap shrink-0"
                                  >
                                    <Lock className="w-3 h-3" />
                                    <span>بستن قطعی</span>
                                  </button>
                                </>
                              )}
                              {fp.status === 'soft_closed' && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setTransitionReason('');
                                      setTransitionTarget({ period: fp, targetStatus: 'closed' });
                                    }}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-bold whitespace-nowrap shrink-0"
                                  >
                                    <Lock className="w-3 h-3" />
                                    <span>بستن قطعی</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setTransitionReason('');
                                      setTransitionTarget({ period: fp, targetStatus: 'open' });
                                    }}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-[11px] font-bold whitespace-nowrap shrink-0"
                                  >
                                    <Unlock className="w-3 h-3" />
                                    <span>بازگشایی مجاز</span>
                                  </button>
                                </>
                              )}
                              {fp.status === 'closed' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setTransitionReason('');
                                    setTransitionTarget({ period: fp, targetStatus: 'open' });
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-[11px] font-bold whitespace-nowrap shrink-0"
                                >
                                  <Unlock className="w-3 h-3" />
                                  <span>بازگشایی مجاز</span>
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Tax Rules */}
      {activeTab === 'tax_rules' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h2 className="text-sm font-bold text-slate-900">نسخه‌های تاریخ‌دار نرخ مالیات</h2>
              <p className="text-xs text-slate-500">
                هر سند هنگام قطعی‌سازی، نسخه نرخ مالیات تاریخ خود را ذخیره می‌کند؛ افزودن نرخ جدید هیچ تغییری روی اسناد گذشته ایجاد نمی‌کند.
              </p>
            </div>
            {isAdmin && !sqlOffline && (
              <button
                type="button"
                onClick={() => setShowCreateTax((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-teal-800 hover:bg-teal-900 text-white text-xs font-bold whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>نسخه نرخ جدید</span>
              </button>
            )}
          </div>

          {showCreateTax && isAdmin && (
            <form onSubmit={handleCreateTaxRule} className="p-4 bg-slate-50 border-b border-slate-200 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <label className="space-y-1 block text-xs">
                  <span className="font-bold text-slate-700">کد قاعده</span>
                  <input
                    type="text"
                    required
                    value={ruleCode}
                    onChange={(e) => setRuleCode(e.target.value)}
                    placeholder="VAT_STD"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
                  />
                </label>
                <label className="space-y-1 block text-xs">
                  <span className="font-bold text-slate-700">درصد مالیات (۰ تا ۱۰۰)</span>
                  <input
                    type="text"
                    required
                    inputMode="decimal"
                    value={vatPercent}
                    onChange={(e) => setVatPercent(e.target.value)}
                    placeholder="10"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 tabular-nums focus:outline-none focus:border-teal-600"
                  />
                </label>
                <div className="space-y-1 text-xs">
                  <span className="font-bold text-slate-700 block">تاریخ شروع اعتبار</span>
                  <JalaliDatePicker value={effectiveFrom} onChange={setEffectiveFrom} />
                </div>
                <div className="space-y-1 text-xs">
                  <span className="font-bold text-slate-700 block">تاریخ پایان اعتبار (اختیاری)</span>
                  <JalaliDatePicker value={effectiveTo} onChange={setEffectiveTo} allowClear />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                <label className="space-y-1 block text-xs">
                  <span className="font-bold text-slate-700">مستند / یادداشت قانونی</span>
                  <input
                    type="text"
                    value={referenceNote}
                    onChange={(e) => setReferenceNote(e.target.value)}
                    placeholder="مثال: قانون مالیات بر ارزش افزوده سال ۱۴۰۵"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
                  />
                </label>
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 pt-4 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={verifiedByAdmin}
                    onChange={(e) => setVerifiedByAdmin(e.target.checked)}
                    className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                  />
                  <span>نرخ فوق مطابق بخشنامه معتبر تأیید شده است</span>
                </label>
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreateTax(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  انصراف
                </button>
                <button
                  type="submit"
                  disabled={savingTax}
                  className="px-4 py-2 rounded-lg bg-teal-800 hover:bg-teal-900 text-white text-xs font-bold disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {savingTax ? 'در حال ثبت...' : 'ثبت نرخ جدید'}
                </button>
              </div>
            </form>
          )}

          {loading ? (
            <div className="p-8 text-center text-xs text-slate-500">در حال بارگذاری نرخ‌های مالیات...</div>
          ) : taxRules.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              {sqlOffline ? 'پس از اتصال به SQL Server فهرست نسخه‌های مالیاتی نمایش داده می‌شود.' : 'هنوز نسخه نرخ مالیاتی ثبت نشده است.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-4 py-3 font-bold">کد قاعده</th>
                    <th className="px-4 py-3 font-bold">نرخ مالیات</th>
                    <th className="px-4 py-3 font-bold">شروع اعتبار</th>
                    <th className="px-4 py-3 font-bold">پایان اعتبار</th>
                    <th className="px-4 py-3 font-bold">تأیید مدیر</th>
                    <th className="px-4 py-3 font-bold">یادداشت</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {taxRules.map((tr) => (
                    <tr key={tr.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-bold text-slate-900 tabular-nums whitespace-nowrap">{tr.ruleCode}</td>
                      <td className="px-4 py-3 font-extrabold text-teal-800 tabular-nums whitespace-nowrap">
                        {toPersianDigits(tr.vatPercent)}٪
                      </td>
                      <td className="px-4 py-3 text-slate-700 tabular-nums whitespace-nowrap">
                        {formatJalaliDate(tr.effectiveFrom)}
                      </td>
                      <td className="px-4 py-3 text-slate-500 tabular-nums whitespace-nowrap">
                        {tr.effectiveTo ? formatJalaliDate(tr.effectiveTo) : 'بدون تاریخ پایان'}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded-md border text-[11px] font-bold ${
                            tr.verifiedByAdmin
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-amber-50 text-amber-900 border-amber-200'
                          }`}
                        >
                          {tr.verifiedByAdmin ? 'تأییدشده' : 'نیاز به بررسی'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-600">{tr.referenceNote || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab 2.5: Exact Decimal Financial & Locked VAT Reports */}
      {activeTab === 'exact_reports' && (
        <ExactFinancialReportsPanel sqlOffline={sqlOffline} />
      )}

      {/* Tab 2.6: Moadian E-Invoicing, Company Switcher & Backup Drill */}
      {activeTab === 'tax_ops' && (
        <MoadianAndBackupPanel isAdmin={isAdmin} sqlOffline={sqlOffline} />
      )}

      {/* Tab 3: Audit Chain Verification */}
      {activeTab === 'audit_chain' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h2 className="text-sm font-bold text-slate-900">راستی‌آزمایی زنجیره ممیزی غیرقابل دستکاری</h2>
              <p className="text-xs text-slate-500">
                هر رویداد حساس با هش SHA-256 به رویداد قبلی زنجیر می‌شود تا هرگونه تغییر یا حذف غیرمجاز بلافاصله آشکار شود.
              </p>
            </div>
            {isAdmin ? (
              <button
                type="button"
                onClick={() => void handleVerifyAuditChain()}
                disabled={verifyingChain || sqlOffline}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-teal-800 hover:bg-teal-900 text-white text-xs font-bold disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>{verifyingChain ? 'در حال بررسی...' : 'شروع راستی‌آزمایی'}</span>
              </button>
            ) : (
              <span className="text-xs text-slate-500">فقط مدیر سیستم به بررسی کامل زنجیره دسترسی دارد.</span>
            )}
          </div>

          {chainResult && (
            <div
              className={`mx-4 mt-4 p-4 rounded-xl border flex items-start gap-3 text-xs ${
                chainResult.ok
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                  : 'bg-rose-50 border-rose-200 text-rose-950'
              }`}
            >
              {chainResult.ok ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
              )}
              <div className="space-y-1">
                <strong className="block font-bold">
                  {chainResult.ok
                    ? 'تمام زنجیره ممیزی سالم و دست‌نخورده است'
                    : 'ناهماهنگی یا دستکاری در زنجیره ممیزی شناسایی شد'}
                </strong>
                <p className="tabular-nums">
                  تعداد رکورد بررسی‌شده: {toPersianDigits(chainResult.checkedCount)}
                  {!chainResult.ok && chainResult.brokenAtIndex !== undefined
                    ? ` · اندیس محل گسست: ${toPersianDigits(chainResult.brokenAtIndex)}`
                    : ''}
                  {chainResult.reason ? ` · علت: ${chainResult.reason}` : ''}
                </p>
              </div>
            </div>
          )}

          {auditEntries.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              {chainResult
                ? 'رکورد زنجیره‌ای در گزارش ممیزی ثبت نشده است.'
                : 'برای مشاهده وضعیت یکپارچگی و جزئیات تغییر قبل و بعد، روی «شروع راستی‌آزمایی» کلیک کنید.'}
            </div>
          ) : (
            <div className="p-4 space-y-2">
              {auditEntries.map((entry) => {
                const isExpanded = expandedAuditId === entry.id;
                return (
                  <div key={entry.id} className="border border-slate-200 rounded-lg overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setExpandedAuditId(isExpanded ? null : entry.id)}
                      className="w-full px-4 py-3 text-right hover:bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="font-bold text-slate-900 tabular-nums">#{toPersianDigits(entry.id)}</span>
                        <span className="font-bold text-teal-800">{entry.action}</span>
                        <span className="text-slate-300">·</span>
                        <span className="text-slate-700 truncate">{entry.summary}</span>
                      </div>
                      <div className="flex items-center gap-3 text-[11px] text-slate-500 shrink-0">
                        <span className="tabular-nums">{formatDateTimeFa(entry.createdAt)}</span>
                        <span className="font-mono text-slate-600" dir="ltr" title={entry.entryHash}>
                          {truncateHash(entry.entryHash)}
                        </span>
                        {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      </div>
                    </button>
                    {isExpanded && (
                      <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 space-y-3 text-[11px]">
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-600">
                          <span>نوع موجودیت: <strong className="text-slate-800">{entry.entityType}</strong></span>
                          {entry.entityId && <span>شناسه: <strong className="text-slate-800">{entry.entityId}</strong></span>}
                          {entry.actorUserId && <span>کاربر: <strong className="text-slate-800">{entry.actorUserId}</strong></span>}
                          {entry.clientId && <span>ایستگاه: <strong className="text-slate-800">{entry.clientId}</strong></span>}
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <span className="font-bold text-slate-700 block">وضعیت قبل (ماسک‌شده)</span>
                            <pre
                              dir="ltr"
                              className="p-2.5 rounded-lg bg-white border border-slate-200 text-[11px] text-slate-800 overflow-x-auto max-h-48"
                            >
                              {prettyJson(entry.beforeJson)}
                            </pre>
                          </div>
                          <div className="space-y-1">
                            <span className="font-bold text-slate-700 block">وضعیت بعد (ماسک‌شده)</span>
                            <pre
                              dir="ltr"
                              className="p-2.5 rounded-lg bg-white border border-slate-200 text-[11px] text-slate-800 overflow-x-auto max-h-48"
                            >
                              {prettyJson(entry.afterJson)}
                            </pre>
                          </div>
                        </div>
                        <div className="text-slate-500 font-mono text-[10px] space-y-0.5 break-all" dir="ltr">
                          <div>prevHash: {entry.prevHash}</div>
                          <div>entryHash: {entry.entryHash}</div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Tab 4: Multi-Company Independent DB Preview */}
      {activeTab === 'multi_company' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 space-y-0.5">
            <h2 className="text-sm font-bold text-slate-900">پیش‌نمایش و اعتبارسنجی دیتابیس مستقل شرکت‌ها</h2>
            <p className="text-xs text-slate-500">
              هر شرکت پایگاه داده مجزا با نام استاندارد <span dir="ltr" className="font-mono text-slate-700">Mizan_Co_&lt;CODE&gt;</span> یا{' '}
              <span dir="ltr" className="font-mono text-slate-700">Mizan_Sandbox_&lt;CODE&gt;</span> دارد و استفاده از کاربر{' '}
              <span dir="ltr" className="font-mono text-slate-700">sa</span> و دیتابیس‌های سیستمی مسدود است.
            </p>
          </div>

          <form onSubmit={handlePreviewCompany} className="p-4 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              <label className="space-y-1 block">
                <span className="font-bold text-slate-700">کد شرکت (انگلیسی)</span>
                <input
                  type="text"
                  required
                  dir="ltr"
                  value={coCode}
                  onChange={(e) => setCoCode(e.target.value)}
                  placeholder="ACME"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
                />
              </label>
              <label className="space-y-1 block">
                <span className="font-bold text-slate-700">نام شرکت</span>
                <input
                  type="text"
                  value={coName}
                  onChange={(e) => setCoName(e.target.value)}
                  placeholder="شرکت نمونه"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
                />
              </label>
              <label className="space-y-1 block">
                <span className="font-bold text-slate-700">نشانی سرور SQL</span>
                <input
                  type="text"
                  required
                  dir="ltr"
                  value={coHost}
                  onChange={(e) => setCoHost(e.target.value)}
                  placeholder="sql.internal.local"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
                />
              </label>
              <label className="space-y-1 block">
                <span className="font-bold text-slate-700">پورت</span>
                <input
                  type="number"
                  required
                  dir="ltr"
                  value={coPort}
                  onChange={(e) => setCoPort(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 tabular-nums focus:outline-none focus:border-teal-600"
                />
              </label>
              <label className="space-y-1 block">
                <span className="font-bold text-slate-700">نام کاربری SQL (غیر از sa)</span>
                <input
                  type="text"
                  required
                  dir="ltr"
                  value={coSqlUser}
                  onChange={(e) => setCoSqlUser(e.target.value)}
                  placeholder="mizan_app"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
                />
              </label>
              <label className="space-y-1 block">
                <span className="font-bold text-slate-700">رمز عبور آزمایشی (ذخیره نمی‌شود)</span>
                <input
                  type="password"
                  required
                  dir="ltr"
                  autoComplete="new-password"
                  value={coSqlPass}
                  onChange={(e) => setCoSqlPass(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-5 text-xs text-slate-700">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={coIsSandbox}
                  onChange={(e) => setCoIsSandbox(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700"
                />
                <span>محیط آزمایشی (Sandbox)</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={coEncryptTls}
                  onChange={(e) => setCoEncryptTls(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700"
                />
                <span>رمزنگاری ارتباط (TLS)</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={coTrustCert}
                  onChange={(e) => setCoTrustCert(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700"
                />
                <span>پذیرش گواهی داخلی سرور</span>
              </label>
            </div>

            {isAdmin ? (
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={runPhysicalProvision}
                    onChange={(e) => setRunPhysicalProvision(e.target.checked)}
                    className="rounded border-slate-300 text-teal-700"
                  />
                  <span>ایجاد فیزیکی دیتابیس روی SQL Server و اجرای مهاجرت‌های نسخه ۶</span>
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    disabled={previewLoading}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <Database className="w-3.5 h-3.5" />
                    <span>{previewLoading ? 'در حال بررسی...' : 'اعتبارسنجی و پیش‌نمایش'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={provisioningCompany || sqlOffline || !coCode.trim() || !coName.trim() || !coSqlPass}
                    onClick={() => void handleProvisionCompany()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-800 hover:bg-teal-900 text-white text-xs font-bold disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{provisioningCompany ? 'در حال ثبت...' : 'ثبت و راه‌اندازی شرکت'}</span>
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-500">این بخش فقط برای مدیر سیستم فعال است.</p>
            )}
          </form>

          {previewResult && (
            <div className="px-4 pb-4">
              <div
                className={`p-4 rounded-xl border text-xs flex items-start gap-3 ${
                  previewResult.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                    : 'bg-rose-50 border-rose-200 text-rose-950'
                }`}
              >
                {previewResult.ok ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
                )}
                {previewResult.ok ? (
                  <div className="space-y-1">
                    <strong className="block font-bold">پیکربندی دیتابیس مستقل معتبر است</strong>
                    <p>
                      نام پایگاه داده پیشنهادی:{' '}
                      <span dir="ltr" className="font-mono font-bold text-emerald-900">
                        {previewResult.databaseName}
                      </span>
                      {' · '}
                      نوع محیط: {previewResult.isSandbox ? 'آزمایشی (Sandbox)' : 'عملیاتی (Production)'}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-1">
                    <strong className="block font-bold">پیکربندی رد شد</strong>
                    <p>{previewResult.error || 'مشخصات واردشده معتبر نیست.'}</p>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Registered Companies List (Mizan_MasterDB) */}
          {isAdmin && (
            <div className="border-t border-slate-200">
              <div className="px-4 py-3 bg-slate-50 flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold text-slate-800">شرکت‌های ثبت‌شده در رجیستری مرکزی</h3>
                <button
                  type="button"
                  onClick={() => void loadCompanies()}
                  disabled={companiesLoading || sqlOffline}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-teal-800 hover:underline disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`w-3 h-3 ${companiesLoading ? 'animate-spin' : ''}`} />
                  <span>بروزرسانی</span>
                </button>
              </div>
              {companies.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  {sqlOffline
                    ? 'پس از اتصال به SQL Server فهرست شرکت‌های ثبت‌شده نمایش داده می‌شود.'
                    : 'هنوز شرکتی در رجیستری مرکزی ثبت نشده است.'}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-right text-xs">
                    <thead className="bg-white border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="px-4 py-2.5 font-bold">کد</th>
                        <th className="px-4 py-2.5 font-bold">نام شرکت</th>
                        <th className="px-4 py-2.5 font-bold">دیتابیس مستقل</th>
                        <th className="px-4 py-2.5 font-bold">نسخه اسکیما</th>
                        <th className="px-4 py-2.5 font-bold">وضعیت</th>
                        <th className="px-4 py-2.5 font-bold">عملیات</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {companies.map((c) => (
                        <tr key={c.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-2.5 font-bold text-slate-900 tabular-nums whitespace-nowrap">{c.code}</td>
                          <td className="px-4 py-2.5 text-slate-800 font-medium">{c.name}</td>
                          <td className="px-4 py-2.5 font-mono text-[11px] text-slate-700 whitespace-nowrap" dir="ltr">
                            {c.databaseName}
                          </td>
                          <td className="px-4 py-2.5 text-slate-600 tabular-nums whitespace-nowrap">
                            v{toPersianDigits(c.schemaVersion)}
                          </td>
                          <td className="px-4 py-2.5 whitespace-nowrap">
                            <span
                              className={`inline-flex px-2 py-0.5 rounded-md border text-[11px] font-bold ${
                                c.isActive
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                  : 'bg-slate-100 text-slate-700 border-slate-300'
                              }`}
                            >
                              {c.isActive ? 'فعال' : 'تعلیق‌شده'}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => {
                                setCompanyStatusReason('');
                                setCompanyStatusTarget({ company: c, nextActive: !c.isActive });
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-bold text-slate-700 whitespace-nowrap shrink-0"
                            >
                              <Power className="w-3 h-3" />
                              <span>{c.isActive ? 'تعلیق' : 'فعال‌سازی'}</span>
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Modal: Company Active/Suspended Transition */}
      {companyStatusTarget && (
        <Modal
          open
          title={`${companyStatusTarget.nextActive ? 'فعال‌سازی' : 'تعلیق'} شرکت «${companyStatusTarget.company.name}»`}
          onClose={() => setCompanyStatusTarget(null)}
          size="md"
        >
          <form onSubmit={handleConfirmCompanyStatus} className="space-y-4 text-xs">
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-950 leading-6">
              دیتابیس مستقل{' '}
              <span dir="ltr" className="font-mono font-bold">
                {companyStatusTarget.company.databaseName}
              </span>{' '}
              هرگز حذف نمی‌شود و این تغییر در ممیزی زنجیره‌ای مرکزی ثبت خواهد شد.
            </div>
            <label className="space-y-1.5 block">
              <span className="font-bold text-slate-800">علت تغییر وضعیت (حداقل ۵ کاراکتر)</span>
              <textarea
                required
                minLength={5}
                rows={3}
                value={companyStatusReason}
                onChange={(e) => setCompanyStatusReason(e.target.value)}
                placeholder="علت تعلیق یا فعال‌سازی مجدد شرکت را بنویسید..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
              />
            </label>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setCompanyStatusTarget(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-bold hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                انصراف
              </button>
              <button
                type="submit"
                disabled={companyStatusSaving || companyStatusReason.trim().length < 5}
                className="px-4 py-2 rounded-lg bg-teal-800 hover:bg-teal-900 text-white font-bold disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {companyStatusSaving ? 'در حال ثبت...' : 'تأیید و ثبت'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Modal: Fiscal Period Status Transition */}
      {transitionTarget && (
        <Modal
          open
          title={`تغییر وضعیت دوره «${transitionTarget.period.title}»`}
          onClose={() => setTransitionTarget(null)}
          size="md"
        >
          <form onSubmit={handleConfirmTransition} className="space-y-4 text-xs">
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-950 leading-6">
              وضعیت جدید:{' '}
              <strong>{PERIOD_STATUS_META[transitionTarget.targetStatus].label}</strong>.
              این اقدام به‌صورت اتمیک در گزارش ممیزی زنجیره‌ای ثبت می‌شود.
            </div>
            <label className="space-y-1.5 block">
              <span className="font-bold text-slate-800">علت تغییر وضعیت (حداقل ۵ کاراکتر)</span>
              <textarea
                required
                minLength={5}
                rows={3}
                value={transitionReason}
                onChange={(e) => setTransitionReason(e.target.value)}
                placeholder="علت بستن یا بازگشایی دوره مالی را بنویسید..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 focus:outline-none focus:border-teal-600"
              />
            </label>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setTransitionTarget(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 font-bold hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                انصراف
              </button>
              <button
                type="submit"
                disabled={transitioning || transitionReason.trim().length < 5}
                className="px-4 py-2 rounded-lg bg-teal-800 hover:bg-teal-900 text-white font-bold disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {transitioning ? 'در حال ثبت...' : 'تأیید و ثبت'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
};
