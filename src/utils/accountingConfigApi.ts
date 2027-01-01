export type ConfigInventoryMethod = 'perpetual' | 'periodic';
export type ConfigCostingMethod = 'fifo' | 'weighted_avg' | 'moving_avg' | 'specific_id' | 'standard';
export type ConfigApprovalLevel = 'none' | 'accountant' | 'manager' | 'dual';
export type ConfigRuleInventoryMethod = 'perpetual' | 'periodic' | 'both';
export type ConfigRuleStatus = 'active' | 'inactive';
export type ConfigModule = 'purchases' | 'sales' | 'receipts' | 'payments' | 'contacts' | 'inventory';

export interface AutoPostPolicy {
  purchases: boolean;
  sales: boolean;
  receipts: boolean;
  payments: boolean;
  inventory: boolean;
  periodEndClosing: boolean;
}

export interface GeneralAccountingConfig {
  id: string;
  companyId: string;
  branchId: string;
  inventoryMethod: ConfigInventoryMethod;
  costingMethod: ConfigCostingMethod;
  defaultAccounts: Record<string, string>;
  autoPostPolicy: AutoPostPolicy;
  approvalLevel: ConfigApprovalLevel;
  versionNumber: number;
  changeReason?: string | null;
  effectiveDate?: string | null;
  updatedBy?: string | null;
  updatedAt?: string | null;
}

export interface OperationRuleLineDto {
  id?: string;
  lineOrder: number;
  debitAccountCode: string;
  creditAccountCode: string;
  amountSource: string;
  conditionExpr?: string;
  formulaExpr: string;
  descriptionTemplate?: string;
}

export interface OperationRuleDto {
  id: string;
  operationCode: string;
  title: string;
  module: ConfigModule;
  inventoryMethod: ConfigRuleInventoryMethod;
  status: ConfigRuleStatus;
  approvalLevel: ConfigApprovalLevel;
  versionNumber: number;
  previousVersion: number | null;
  changeReason?: string | null;
  effectiveDate?: string | null;
  createdBy?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  lines: OperationRuleLineDto[];
}

export interface ConfigAccountDto {
  id: string;
  code: string;
  name: string;
  level: number;
  category: string;
  nature: string;
  parentId: string | null;
  isSystem: boolean;
  isActive: boolean;
  description?: string;
}

export interface ConfigVersionDto {
  id: string;
  entityType: 'general_config' | 'operation_rule' | 'account';
  entityId: string;
  versionNumber: number;
  previousVersion: number | null;
  changeReason: string;
  effectiveDate: string | null;
  createdBy: string;
  createdAt: string;
  snapshotJson: string;
}

export interface AccountingStatusDashboardDto {
  autoPostedCount: number;
  failedCount: number;
  missingRuleOperationsCount: number;
  pendingApprovalCount: number;
  adjustingVouchersCount: number;
  inactiveRulesCount: number;
  totalActiveRulesCount: number;
  totalAccountsCount: number;
  inactiveAccountsCount: number;
}

export interface RulePreviewLine {
  lineOrder: number;
  accountCode: string;
  accountName: string;
  debit: string;
  credit: string;
  description: string;
  sourceFormula: string;
}

export interface RulePreviewResult {
  ok: boolean;
  balanced: boolean;
  totalDebit: string;
  totalCredit: string;
  difference: string;
  lines: RulePreviewLine[];
  error?: string;
}

export interface RuleValidationReport {
  ok: boolean;
  checks: Array<{
    id: string;
    title: string;
    passed: boolean;
    detail: string;
  }>;
  samplePreview: RulePreviewResult;
}

export const MODULE_LABELS: Record<ConfigModule, string> = {
  purchases: 'خرید',
  sales: 'فروش',
  receipts: 'دریافت',
  payments: 'پرداخت و انتقال',
  contacts: 'اشخاص',
  inventory: 'انبار',
};

export const APPROVAL_LEVEL_LABELS: Record<ConfigApprovalLevel, string> = {
  none: 'بدون نیاز به تأیید',
  accountant: 'تأیید حسابدار ارشد',
  manager: 'تأیید مدیر مالی',
  dual: 'تأیید دوامضایی (حسابدار + مدیر)',
};

export const INVENTORY_METHOD_LABELS: Record<ConfigRuleInventoryMethod, string> = {
  perpetual: 'دائمی',
  periodic: 'ادواری',
  both: 'مشترک (دائمی و ادواری)',
};

export const COSTING_METHOD_LABELS: Record<ConfigCostingMethod, string> = {
  fifo: 'FIFO (اولین صادره از اولین وارده)',
  weighted_avg: 'میانگین موزون',
  moving_avg: 'میانگین متحرک',
  specific_id: 'شناسایی ویژه / سریال',
  standard: 'بهای استاندارد',
};

async function reqJson<T>(url: string, init?: RequestInit): Promise<T> {
  const token = typeof window !== 'undefined' ? window.localStorage.getItem('mizan_auth_token') : null;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init?.headers as Record<string, string>) ?? {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, { ...init, headers, credentials: 'include' });
  const data = await res.json().catch(() => ({ ok: false, error: 'پاسخ نامعتبر از سرور دریافت شد.' }));
  if (!res.ok || data.ok === false) {
    const err = new Error(data.error || `خطا در ارتباط با سرور (${res.status})`) as Error & { code?: string; status?: number };
    err.code = data.code;
    err.status = res.status;
    throw err;
  }
  return data as T;
}

export const accountingConfigApi = {
  getGeneralConfig: (companyId = 'default', branchId = 'default') =>
    reqJson<{ ok: true; config: GeneralAccountingConfig }>(
      `/api/accounting/config/general?companyId=${encodeURIComponent(companyId)}&branchId=${encodeURIComponent(branchId)}`
    ),
  saveGeneralConfig: (config: GeneralAccountingConfig) =>
    reqJson<{ ok: true; config: GeneralAccountingConfig }>('/api/accounting/config/general', {
      method: 'PUT',
      body: JSON.stringify(config),
    }),
  listAccounts: () => reqJson<{ ok: true; accounts: ConfigAccountDto[] }>('/api/accounting/config/accounts'),
  createAccount: (payload: Omit<ConfigAccountDto, 'id' | 'isSystem'>) =>
    reqJson<{ ok: true; account: ConfigAccountDto }>('/api/accounting/config/accounts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateAccount: (id: string, payload: { name: string; nature?: string; description?: string }) =>
    reqJson<{ ok: true }>(`/api/accounting/config/accounts/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  toggleAccount: (id: string, isActive: boolean, reason: string) =>
    reqJson<{ ok: true }>(`/api/accounting/config/accounts/${encodeURIComponent(id)}/toggle`, {
      method: 'POST',
      body: JSON.stringify({ isActive, reason }),
    }),
  listRules: () => reqJson<{ ok: true; offlineFallback?: boolean; rules: OperationRuleDto[] }>('/api/accounting/config/rules'),
  saveRule: (rule: OperationRuleDto) =>
    reqJson<{ ok: true; rule: OperationRuleDto }>('/api/accounting/config/rules', {
      method: 'POST',
      body: JSON.stringify(rule),
    }),
  validateRule: (rule: OperationRuleDto, accounts: ConfigAccountDto[], existingRules: OperationRuleDto[]) =>
    reqJson<{ ok: true; report: RuleValidationReport }>('/api/accounting/config/rules/validate', {
      method: 'POST',
      body: JSON.stringify({ rule, accounts, existingRules }),
    }),
  previewRule: (rule: OperationRuleDto, vars: Record<string, number>, accounts: ConfigAccountDto[]) =>
    reqJson<{ ok: true; preview: RulePreviewResult }>('/api/accounting/config/rules/preview', {
      method: 'POST',
      body: JSON.stringify({ rule, vars, accounts }),
    }),
  listVersions: (limit = 100) =>
    reqJson<{ ok: true; versions: ConfigVersionDto[] }>(`/api/accounting/config/versions?limit=${limit}`),
  getStatusDashboard: () =>
    reqJson<{ ok: true; dashboard: AccountingStatusDashboardDto }>('/api/accounting/config/status-dashboard'),

  // PROMPT 09 — Advanced Accounting Control & Audit
  simulatePosting: (payload: SimulationRequestDto) =>
    reqJson<{ ok: boolean; result: SimulationResultDto }>('/api/accounting/control/simulate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  compareSimulationMethods: (payload: Omit<SimulationRequestDto, 'inventoryMethod'>) =>
    reqJson<{ ok: true; comparison: SimulationComparisonDto }>('/api/accounting/control/simulate/compare', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listScenarios: (limit = 50) =>
    reqJson<{ ok: true; scenarios: SavedScenarioDto[] }>(`/api/accounting/control/scenarios?limit=${limit}`),
  saveScenario: (title: string, input: SimulationRequestDto, result: SimulationResultDto) =>
    reqJson<{ ok: true; scenario: SavedScenarioDto }>('/api/accounting/control/scenarios', {
      method: 'POST',
      body: JSON.stringify({ title, input, result }),
    }),
  listRuleVersions: (companyId?: string) =>
    reqJson<{ ok: true; versions: VersionedRuleDto[]; history: RuleChangeHistoryRowDto[] }>(
      `/api/accounting/control/rule-versions${companyId ? `?companyId=${encodeURIComponent(companyId)}` : ''}`
    ),
  approveRuleVersion: (id: string) =>
    reqJson<{ ok: true; record: VersionedRuleDto }>(
      `/api/accounting/control/rule-versions/${encodeURIComponent(id)}/approve`,
      { method: 'POST' }
    ),
  rollbackRuleVersion: (id: string, effectiveFrom: string, reason: string, accounts: ConfigAccountDto[]) =>
    reqJson<{ ok: true; record: VersionedRuleDto }>(
      `/api/accounting/control/rule-versions/${encodeURIComponent(id)}/rollback`,
      { method: 'POST', body: JSON.stringify({ effectiveFrom, reason, accounts }) }
    ),
  runReconciliation: (payload: RunReconciliationRequestDto) =>
    reqJson<{
      ok: true;
      persisted: boolean;
      duplicateCount: number;
      insertedCount: number;
      results: ReconciliationResultDto[];
    }>('/api/accounting/control/reconcile/run', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listReconciliations: (params?: { companyId?: string; branchId?: string; search?: string; status?: string }) => {
    const qs = new URLSearchParams();
    if (params?.companyId) qs.set('companyId', params.companyId);
    if (params?.branchId) qs.set('branchId', params.branchId);
    if (params?.search) qs.set('search', params.search);
    if (params?.status) qs.set('status', params.status);
    const s = qs.toString();
    return reqJson<{ ok: true; persisted: boolean; results: ReconciliationResultDto[] }>(
      `/api/accounting/control/reconcile/results${s ? `?${s}` : ''}`
    );
  },
  resolveReconciliation: (
    id: string,
    payload: {
      resolutionType: 'adjusting_entry' | 'source_corrected' | 'timing_difference_accepted' | 'note_only';
      note: string;
      explicitlyApproved: boolean;
    }
  ) =>
    reqJson<{ ok: boolean; error?: string; record?: ReconciliationResultDto }>(
      `/api/accounting/control/reconcile/${encodeURIComponent(id)}/resolve`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  getControlDashboard: (params?: { companyId?: string; branchId?: string; fiscalPeriodId?: string }) => {
    const qs = new URLSearchParams();
    if (params?.companyId) qs.set('companyId', params.companyId);
    if (params?.branchId) qs.set('branchId', params.branchId);
    if (params?.fiscalPeriodId) qs.set('fiscalPeriodId', params.fiscalPeriodId);
    const s = qs.toString();
    return reqJson<{ ok: true; summary: ControlDashboardSummaryDto }>(
      `/api/accounting/control/dashboard${s ? `?${s}` : ''}`
    );
  },
};

export interface SimulationRequestDto {
  companyId?: string;
  branchId?: string;
  fiscalPeriodId?: string;
  sourceModule: ConfigModule;
  operation: string;
  postingDate: string;
  inventoryMethod: ConfigInventoryMethod;
  costingMethod?: ConfigCostingMethod;
  goodsAmount?: number;
  discountAmount?: number;
  freightAmount?: number;
  incidentalAmount?: number;
  vatAmount?: number;
  costOfGoodsSold?: number;
  amount?: number;
  contactName?: string;
  description?: string;
  accounts?: ConfigAccountDto[];
}

export interface SimulationLineDto {
  rowNo: number;
  accountCode: string;
  accountName: string;
  detail: string;
  description: string;
  debit: string;
  credit: string;
  calculationSource: string;
  ruleVersion: string;
}

export interface SimulationResultDto {
  ok: boolean;
  isolated: boolean;
  mutatedRealData: boolean;
  consumedVoucherNumber: boolean;
  alteredInventory: boolean;
  companyId: string;
  branchId: string;
  fiscalPeriodId: string;
  sourceModule: ConfigModule;
  operation: string;
  inventoryMethod: ConfigInventoryMethod;
  costingMethod: ConfigCostingMethod;
  ruleVersion: string;
  rows: SimulationLineDto[];
  totalDebit: string;
  totalCredit: string;
  difference: string;
  isBalanced: boolean;
  deferredCogsForPeriodEnd: boolean;
  warnings: string[];
  errors: string[];
}

export interface SimulationComparisonDto {
  ok: boolean;
  operation: string;
  sourceModule: ConfigModule;
  perpetual: SimulationResultDto;
  periodic: SimulationResultDto;
  differences: Array<{
    aspect: string;
    perpetualValue: string;
    periodicValue: string;
    explanation: string;
  }>;
}

export interface SavedScenarioDto {
  id: string;
  title: string;
  sourceModule: ConfigModule;
  operationCode: string;
  inventoryMethod: ConfigInventoryMethod;
  costingMethod: ConfigCostingMethod;
  ruleVersion: string;
  input: SimulationRequestDto;
  result: SimulationResultDto;
  createdBy: string;
  createdAt: string;
}

export interface VersionedRuleDto {
  RuleID: string;
  RuleCode: string;
  RuleName: string;
  Module: ConfigModule;
  VersionNumber: number;
  CompanyID: string;
  InventoryMethod: ConfigRuleInventoryMethod;
  EffectiveFrom: string;
  EffectiveTo: string | null;
  CreatedBy: string;
  CreatedAt: string;
  ApprovedBy: string | null;
  ApprovedAt: string | null;
  ChangeReason: string;
  PreviousVersionID: string | null;
  RuleStatus: 'draft' | 'pending_approval' | 'active' | 'deprecated' | 'rolled_back';
  IsUsedByPostedVoucher: boolean;
  Lines: OperationRuleLineDto[];
}

export interface RuleChangeHistoryRowDto {
  operationName: string;
  ruleCode: string;
  previousVersion: string;
  newVersion: string;
  changesMade: string;
  changedBy: string;
  changeDate: string;
  reason: string;
  approvalStatus: string;
  approvalStatusLabel: string;
  approvedBy: string | null;
}

export type ReconciliationStatusDto =
  | 'matched'
  | 'mismatched'
  | 'investigating'
  | 'resolved'
  | 'pending_approval'
  | 'unresolved';

export const RECON_STATUS_LABELS: Record<ReconciliationStatusDto | 'not_run', string> = {
  matched: 'بدون مغایرت',
  mismatched: 'دارای مغایرت',
  investigating: 'در حال بررسی',
  resolved: 'اصلاح‌شده',
  pending_approval: 'نیازمند تأیید',
  unresolved: 'مغایرت حل‌نشده',
  not_run: 'اجرا نشده',
};

export interface ReconciliationResultDto {
  ReconciliationID: string;
  CompanyID: string;
  BranchID: string;
  ReconciliationType: 'contacts' | 'inventory' | 'cash' | 'bank' | 'notes_receivable' | 'notes_payable';
  AccountID: string;
  SourceModule: string;
  SourceBalance: string;
  AccountingBalance: string;
  DifferenceAmount: string;
  ReconciliationDate: string;
  Status: ReconciliationStatusDto;
  StatusLabel: string;
  Description: string;
  ResolutionType: string | null;
  ResolvedBy: string | null;
  ResolvedAt: string | null;
  accountantNote?: string;
  diffClassification: string;
  isDuplicate: boolean;
  correctionVoucherId?: string | null;
  sourceRefs: string[];
  breakdown?: {
    externalStatementBalance?: string;
    externalStatementDiff?: string;
    internalPostingDiff?: string;
    expectedEndingInventory?: string;
    inventoryMethod?: ConfigInventoryMethod;
  };
}

export interface RunReconciliationRequestDto {
  companyId: string;
  branchId: string;
  reconciliationDate: string;
  inventoryMethod: ConfigInventoryMethod;
  contacts?: {
    customerSubledgerBalance: number;
    supplierSubledgerBalance: number;
    customerControlGlBalance: number;
    supplierControlGlBalance: number;
  };
  inventory?: {
    warehouseValuation: number;
    inventoryGlBalance: number;
    periodEndExpectedEndingInventory?: number;
  };
  cash?: {
    registerBalance: number;
    cashGlBalance: number;
  };
  bank?: {
    internalOperationalBankBalance: number;
    bankGlBalance: number;
    externalBankStatementBalance?: number;
  };
  notesReceivable?: {
    activeChecksTotal: number;
    notesReceivableGlBalance: number;
  };
  notesPayable?: {
    activeIssuedChecksTotal: number;
    notesPayableGlBalance: number;
  };
}

export interface ControlDashboardSummaryDto {
  companyId: string;
  branchId: string;
  fiscalPeriodId: string;
  simulatedOperationsCount: number;
  activeRulesCount: number;
  newRuleVersionsCount: number;
  failedVouchersCount: number;
  openReconciliationsCount: number;
  totalDiscrepancyValue: string;
  unmappedOperationsCount: number;
  inventoryReconciliationStatus: ReconciliationStatusDto | 'not_run';
  contactsReconciliationStatus: ReconciliationStatusDto | 'not_run';
  cashBankReconciliationStatus: ReconciliationStatusDto | 'not_run';
}
