import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import type {
  AccountFund,
  AccountNode,
  AppUser,
  Branch,
  CashierShift,
  CashierShiftScopeMode,
  CheckRecord,
  CheckStatus,
  Contact,
  DeletionEntityType,
  DocumentApprovalStatus,
  DocumentAttachment,
  FinancialAccount,
  InventoryVoucher,
  InventoryVoucherItem,
  InventoryVoucherKind,
  Invoice,
  InvoiceChangeLogEntry,
  InvoiceItem,
  InvoiceReturn,
  InvoiceReturnItem,
  InvoiceSettlementLine,
  InvoiceType,
  JournalVoucher,
  PaymentMethod,
  PendingDeletionRecord,
  Product,
  ProductionBom,
  ProductionOrder,
  ProductionOrderStatus,
  ReminderFollowUpLog,
  ReminderItem,
  ReminderSmsLog,
  ReminderStatus,
  RestaurantOrderType,
  SalesScreenMode,
  StockMovement,
  StockMovementType,
  StocktakingLine,
  StocktakingSession,
  StoreSettings,
  StoreState,
  Transaction,
  TransactionType,
  UserActivityDiff,
  UserActivityLogEntry,
  UserGroup,
  Warehouse,
  WarehouseLocation,
  WarehouseTransfer,
  WarehouseTransferReason,
  WarehouseTransferStatus,
} from '../types/store';
import {
  createDefaultAccounts,
  createDefaultChecks,
  createDefaultFinancialAccounts,
  createDefaultUserGroups,
  createDefaultUsers,
  createDefaultWarehouses,
  createSeedData,
  DEFAULT_SETTINGS_EXTENDED,
} from '../data/seedData';
import { todayISODate, toPersianDigits } from '../utils/format';
import {
  buildCheckEventJournalLines,
  buildInvoiceJournalLines,
  buildInvoiceReturnJournalLines,
  buildStockAdjustmentJournalLines,
  buildTransactionJournalLines,
  buildVouchersForExistingInvoices,
  buildVouchersForUnlinkedTransactions,
  getDefaultAccountForMethod,
  getNextJournalVoucherNumber,
  resolveTreasuryAccountCodeName,
} from '../utils/journal';
import { resolvePrintSettings, resolveSharingSettings } from '../utils/printAndShare';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import { auth, testConnection } from '../firebase';
import { loadActiveSession, setUserPassword } from '../utils/authSession';
import { isAdminUser, resolveUserPermissions } from '../utils/accessControl';
import { computeShiftSummary } from '../utils/cashierShift';
import {
  buildFingerprints,
  clearCloudOutbox,
  type CloudSyncSnapshot,
  connectServerSyncDevice,
  diffStateIntoOutbox,
  disconnectServerSyncDevice,
  enqueueFullWorkspace,
  flushOutboxToFirestore,
  getSyncMetaSnapshot,
  listCloudOutboxItems,
  type RemoteDelta,
  subscribeWorkspaceCollections,
} from '../utils/cloudSync';
import { recordSaveFailure, recordSaveSuccess, recordTableSavesBatch } from '../utils/systemDiagnostics';
import {
  isNonSellableDestination,
  makeLocationKey,
  normalizeBranchesAndWarehouses,
  resolveProductWarehouse,
  WAREHOUSE_TRANSFER_REASON_LABELS,
} from '../utils/warehouse';
import {
  applyInvoiceItemsToProductVariants,
  formatInvoiceItemVariants,
  normalizeVariantToken,
  reverseInvoiceItemsFromProductVariants,
} from '../utils/productVariants';
import {
  SQL_STATUS_CHANGED_EVENT,
  type SqlSyncSnapshot,
  buildSqlFingerprints,
  clearSqlOutbox,
  clearSqlSyncError,
  diffStateIntoSqlOutbox,
  enqueueFullSqlWorkspace,
  flushSqlOutbox,
  getSqlSyncMetaSnapshot,
  pullSqlSnapshot,
} from '../utils/sqlAutoSync';
import { SQL_COLLECTION_TABLES, type SqlConnectionStatus } from '../../shared/sqlSchema';
import {
  type ResetCategoryId,
  normalizeResetCategorySelection,
} from '../../shared/resetCategories';
import {
  extractStoreStateJson,
  serializeStoreSqlBackup,
} from '../utils/backupDestinations';
import {
  buildInvoiceCreatedLog,
  buildInvoiceDeletedLog,
  buildInvoiceUpdatedLog,
} from '../utils/invoiceAudit';
import {
  INVENTORY_VOUCHER_KIND_META,
  computeProductUnitCostByMethod,
} from '../utils/inventoryValuation';
import {
  renderCodingDescription,
  resolveAccountingCodingSettings,
  resolveRuleAccounts,
} from '../utils/accountingCoding';
import {
  allocateNextDocumentNumber,
  ensureDocumentCounters,
  findDuplicateValues,
  isMovementLinkedToDocument,
  toLatinDigits,
} from '../utils/documentCounters';
import { loadRawStoreStateSafely } from '../utils/storageGuard';
import { createTabEditLock, type TabEditLockController } from '../utils/tabLock';
import { computeInvoiceDeleteStockPlan } from '../utils/invoiceInventory';
import {
  applyInvoiceItemsToPriceBatches,
  reverseInvoiceItemsFromPriceBatches,
} from '../utils/multiPriceBatches';
import { DataRecoveryScreen } from '../components/DataRecoveryScreen';
import {
  type SecondaryDbMeta,
  type TransferToSecondaryResult,
  createSecondaryDatabase,
  deleteSecondaryDatabase,
  getActiveDbId,
  listSecondaryDatabases,
  loadSecondaryDbState,
  saveSecondaryDbState,
  setActiveDbId,
  transferRecordsToSecondaryDb,
} from '../utils/secondaryDb';
import {
  type StoreIntegrityManifest,
  collectRecordCounts,
  computePayloadChecksum,
  loadPreUpdateBackupSnapshotJson,
  savePreUpdateBackupSnapshot,
} from '../utils/updateIntegrity';

const STORAGE_KEY = 'mizan_store_accounting_v1';

export interface ToastMessage {
  id: string;
  text: string;
  tone: 'success' | 'error' | 'info';
}

export interface CreateInvoiceInput {
  type: InvoiceType;
  date: string;
  contactId: string;
  items: {
    productId: string;
    quantity: number;
    unitPrice: number;
    lineDiscount: number;
    serialNumbers?: string[];
    size?: string;
    color?: string;
    consumerPrice?: number;
    salePrice?: number;
    priceBatchId?: string;
    priceBatchLabel?: string;
    priceBatchVerified?: boolean;
  }[];
  discount: number;
  taxPercent: number;
  serviceFee?: number;
  hourlyFee?: number;
  packagingFee?: number;
  deliveryFee?: number;
  guestCount?: number;
  waiterName?: string;
  pickupNumber?: string;
  paidAmount: number;
  cashReceived?: number;
  changeAmount?: number;
  paymentMethod: PaymentMethod;
  financialAccountId?: string;
  financialAccountName?: string;
  settlementLines?: InvoiceSettlementLine[];
  screenMode?: SalesScreenMode;
  orderType?: RestaurantOrderType;
  tableNumber?: number;
  cashierId?: string;
  cashierName?: string;
  notes?: string;
  attachments?: DocumentAttachment[];
}

export interface CreateTransactionInput {
  type: TransactionType;
  date: string;
  contactId: string;
  amount: number;
  method: PaymentMethod;
  financialAccountId?: string;
  financialAccountName?: string;
  referenceNumber?: string;
  dueDate?: string;
  bankName?: string;
  branchName?: string;
  sayadId?: string;
  linkedInvoiceId?: string;
  linkedInvoiceNumber?: string;
  description: string;
  autoRegisterCheck?: boolean;
}

export interface SplitTransactionLineInput {
  method: PaymentMethod;
  amount: number;
  financialAccountId?: string;
  financialAccountName?: string;
  referenceNumber?: string;
  dueDate?: string;
  bankName?: string;
  branchName?: string;
  sayadId?: string;
}

export interface ImportTransactionRowInput {
  type: TransactionType;
  date: string;
  contactName: string;
  contactPhone?: string;
  amount: number;
  method: PaymentMethod;
  financialAccountName?: string;
  referenceNumber?: string;
  dueDate?: string;
  bankName?: string;
  sayadId?: string;
  linkedInvoiceNumber?: string;
  description: string;
  voucherNumber?: string;
}

export interface CreateManualVoucherInput {
  date: string;
  description: string;
  contactId?: string;
  lines: {
    accountCode: string;
    accountName: string;
    description: string;
    debit: number;
    credit: number;
  }[];
}

export interface QaBotPurgeInput {
  runTag?: string;
  contactIds?: string[];
  productIds?: string[];
  warehouseIds?: string[];
  invoiceIds?: string[];
  inventoryVoucherIds?: string[];
  warehouseTransferIds?: string[];
  stocktakingIds?: string[];
  transactionIds?: string[];
  checkIds?: string[];
  journalVoucherIds?: string[];
  reminderIds?: string[];
  sweepAllQaMarkers?: boolean;
}

export interface QaBotPurgeResult {
  totalRemoved: number;
  counts: {
    reminders: number;
    journalVouchers: number;
    checks: number;
    transactions: number;
    stocktakingSessions: number;
    warehouseTransfers: number;
    inventoryVouchers: number;
    invoices: number;
    stockMovements: number;
    invoiceAuditLogs: number;
    products: number;
    contacts: number;
    warehouses: number;
  };
  remainingTaggedCount: number;
}

interface StoreContextValue {
  state: StoreState;
  toasts: ToastMessage[];
  dismissToast: (id: string) => void;
  notify: (text: string, tone?: ToastMessage['tone']) => void;

  // Contacts
  addContact: (input: Omit<Contact, 'id' | 'code' | 'createdAt'>) => Contact;
  updateContact: (id: string, input: Partial<Omit<Contact, 'id' | 'createdAt'>>) => void;
  deleteContact: (id: string) => boolean;

  // Inventory
  addProduct: (input: Omit<Product, 'id' | 'createdAt'>) => Product;
  updateProduct: (id: string, input: Partial<Omit<Product, 'id' | 'createdAt'>>) => void;
  deleteProduct: (id: string) => boolean;
  adjustStock: (
    productId: string,
    delta: number,
    note: string,
    date?: string
  ) => boolean;

  // Invoices
  createInvoice: (input: CreateInvoiceInput) => {
    ok: boolean;
    error?: string;
    invoice?: Invoice;
    voucher?: JournalVoucher;
  };
  updateInvoice: (
    id: string,
    input: CreateInvoiceInput
  ) => {
    ok: boolean;
    error?: string;
    invoice?: Invoice;
    changeLog?: InvoiceChangeLogEntry | null;
  };
  updateInvoiceAttachments: (id: string, attachments: DocumentAttachment[]) => void;
  deleteInvoice: (id: string) => { ok: boolean; error?: string };
  createInvoiceReturn: (input: {
    sourceInvoiceId: string;
    date: string;
    mode: 'full' | 'partial';
    items: Array<{ productId: string; quantity: number }>;
    settlementMode: 'credit_account' | 'immediate_refund';
    refundMethod?: PaymentMethod;
    financialAccountId?: string;
    reason?: string;
  }) => { ok: boolean; error?: string; invoiceReturn?: InvoiceReturn };
  logUserActivity: (entry: {
    action: UserActivityLogEntry['action'];
    module: UserActivityLogEntry['module'];
    entityId?: string;
    entityRef?: string;
    summary: string;
    diffs?: UserActivityDiff[];
  }) => void;
  pendingDeletions: PendingDeletionRecord[];
  approvePendingDeletion: (
    requestId: string,
    reviewNote?: string
  ) => { ok: boolean; error?: string };
  rejectPendingDeletion: (
    requestId: string,
    reviewNote?: string
  ) => { ok: boolean; error?: string };
  setJournalVoucherApprovalStatus: (
    voucherId: string,
    status: DocumentApprovalStatus,
    note?: string
  ) => { ok: boolean; error?: string };
  setCheckApprovalStatus: (
    checkId: string,
    status: DocumentApprovalStatus,
    note?: string
  ) => { ok: boolean; error?: string };
  createInitialSetupUser: (input: {
    username: string;
    fullName: string;
    password: string;
    phone?: string;
    deviceMode: 'desktop' | 'mobile';
    isFirstSetup: boolean;
  }) => Promise<{ ok: boolean; error?: string; userId?: string }>;
  activeDbId: string;
  activeDbMeta: SecondaryDbMeta | null;
  secondaryDbs: SecondaryDbMeta[];
  switchToDatabase: (id: string) => { ok: boolean; error?: string };
  createSecondaryDb: (params: {
    name: string;
    description?: string;
    purpose?: 'tax' | 'audit' | 'sandbox';
    mode: 'full_clone' | 'structure_only';
  }) => SecondaryDbMeta;
  deleteSecondaryDb: (id: string) => void;
  transferToSecondaryDb: (params: {
    targetDbId: string;
    invoiceIds?: string[];
    voucherIds?: string[];
    transactionIds?: string[];
    includeRelatedProductsAndContacts?: boolean;
  }) => { ok: boolean; error?: string; result?: TransferToSecondaryResult };

  // Inventory Vouchers & Stocktaking
  createInventoryVoucher: (input: {
    kind: InventoryVoucherKind;
    date: string;
    warehouseId: string;
    items: Array<{
      productId: string;
      quantity: number;
      unitCost?: number;
      serialNumbers?: string[];
      size?: string;
      color?: string;
      note?: string;
    }>;
    reference?: string;
    notes?: string;
    attachments?: DocumentAttachment[];
    createJournalEntry?: boolean;
  }) => { ok: boolean; error?: string; voucher?: InventoryVoucher };
  deleteInventoryVoucher: (id: string) => void;
  createStocktakingSession: (input: {
    title: string;
    date: string;
    warehouseId: string;
    counterName?: string;
    supervisorName?: string;
    notes?: string;
    productIds?: string[];
  }) => { ok: boolean; error?: string; session?: StocktakingSession };
  updateStocktakingSession: (
    id: string,
    patch: Partial<Omit<StocktakingSession, 'id' | 'sessionNumber' | 'createdAt'>>
  ) => void;
  reconcileStocktakingSession: (id: string) => {
    ok: boolean;
    error?: string;
    surplusVoucherId?: string;
    shortageVoucherId?: string;
    journalVoucherNumber?: string;
  };
  deleteStocktakingSession: (id: string) => void;

  // Manufacturing (BOM & Production Orders)
  addProductionBom: (
    input: Omit<ProductionBom, 'id' | 'createdAt'>
  ) => { ok: boolean; error?: string; bom?: ProductionBom };
  updateProductionBom: (
    id: string,
    patch: Partial<Omit<ProductionBom, 'id' | 'createdAt'>>
  ) => void;
  deleteProductionBom: (id: string) => void;
  createProductionOrder: (input: {
    date: string;
    bomId: string;
    plannedQty: number;
    rawWarehouseId: string;
    finishedWarehouseId: string;
    batchNumber?: string;
    operator?: string;
    notes?: string;
  }) => { ok: boolean; error?: string; order?: ProductionOrder };
  updateProductionOrderStatus: (id: string, status: ProductionOrderStatus) => void;
  completeProductionOrder: (
    id: string,
    input: { actualQty: number; wasteQty: number; laborCost?: number; overheadCost?: number }
  ) => { ok: boolean; error?: string };
  deleteProductionOrder: (id: string) => void;

  // Treasury
  addTransaction: (input: CreateTransactionInput) => Transaction | null;
  addSplitTransactions: (params: {
    type: TransactionType;
    date: string;
    contactId: string;
    linkedInvoiceId?: string;
    linkedInvoiceNumber?: string;
    description: string;
    lines: SplitTransactionLineInput[];
  }) => { ok: boolean; error?: string; transactions?: Transaction[]; voucher?: JournalVoucher };
  importTransactionsBatch: (
    rows: ImportTransactionRowInput[],
    options: { skipDuplicates: boolean; autoCreateContacts: boolean }
  ) => { added: number; skipped: number; failed: number };
  deleteTransaction: (id: string) => void;

  // Journal Vouchers & Traceability
  addManualJournalVoucher: (
    input: CreateManualVoucherInput
  ) => { ok: boolean; error?: string; voucher?: JournalVoucher };
  updateJournalVoucher: (
    id: string,
    input: CreateManualVoucherInput
  ) => { ok: boolean; error?: string; voucher?: JournalVoucher };
  deleteManualJournalVoucher: (id: string) => boolean;
  hideJournalVouchers: (ids: string[], reason?: string) => number;
  restoreJournalVouchers: (ids: string[]) => number;
  permanentlyDeleteJournalVouchers: (ids: string[]) => number;
  duplicateJournalVoucher: (
    id: string
  ) => { ok: boolean; error?: string; voucher?: JournalVoucher };
  transferAccountCoding: (input: {
    fromCode: string;
    toCode: string;
    dateFrom?: string;
    dateTo?: string;
    voucherIds?: string[];
  }) => { ok: boolean; error?: string; count: number; affectedVouchers: number };
  mergeJournalVouchers: (input: {
    voucherIds: string[];
    date: string;
    description: string;
    consolidateByAccount: boolean;
    originalAction: 'hide' | 'delete';
  }) => { ok: boolean; error?: string; voucher?: JournalVoucher };
  renumberJournalVouchers: (input: {
    sortBy: 'date' | 'voucherNumber' | 'totalDebit' | 'source';
    direction: 'asc' | 'desc';
    startNumber?: number;
  }) => { ok: boolean; count: number };
  syncMissingJournalVouchers: () => { created: number; linked: number };

  // Settings & Master Data
  updateSettings: (input: Partial<StoreSettings>) => void;

  // Reminders & Notes
  addReminder: (
    input: Omit<ReminderItem, 'id' | 'createdAt' | 'updatedAt' | 'followUps' | 'smsLogs'>
  ) => ReminderItem;
  updateReminder: (
    id: string,
    input: Partial<Omit<ReminderItem, 'id' | 'createdAt'>>
  ) => void;
  deleteReminder: (id: string) => void;
  addReminderFollowUp: (
    id: string,
    note: string,
    statusAfter?: ReminderStatus,
    authorName?: string
  ) => void;
  logReminderSms: (
    id: string,
    entry: Omit<ReminderSmsLog, 'id' | 'sentAt'>
  ) => void;
  addAccount: (input: Omit<AccountNode, 'id'>) => { ok: boolean; error?: string };
  updateAccount: (id: string, input: Partial<Omit<AccountNode, 'id'>>) => { ok: boolean; error?: string };
  deleteAccount: (id: string) => boolean;
  addBranch: (input: Omit<Branch, 'id' | 'createdAt'>) => { ok: boolean; error?: string; branch?: Branch };
  updateBranch: (id: string, input: Partial<Omit<Branch, 'id' | 'createdAt'>>) => { ok: boolean; error?: string };
  deleteBranch: (id: string) => boolean;
  addWarehouse: (input: Omit<Warehouse, 'id' | 'createdAt'>) => { ok: boolean; error?: string };
  updateWarehouse: (id: string, input: Partial<Omit<Warehouse, 'id' | 'createdAt'>>) => { ok: boolean; error?: string };
  deleteWarehouse: (id: string) => boolean;
  addWarehouseLocation: (warehouseId: string, input: Omit<WarehouseLocation, 'id'>) => { ok: boolean; error?: string };
  updateWarehouseLocation: (warehouseId: string, locationId: string, input: Partial<Omit<WarehouseLocation, 'id'>>) => { ok: boolean; error?: string };
  deleteWarehouseLocation: (warehouseId: string, locationId: string) => boolean;
  createWarehouseTransfer: (input: {
    date: string;
    fromWarehouseId: string;
    fromLocationId?: string;
    toWarehouseId: string;
    toLocationId?: string;
    reason: WarehouseTransferReason;
    status: WarehouseTransferStatus;
    items: { productId: string; quantity: number }[];
    affectsSellableStock?: boolean;
    createJournalEntry?: boolean;
    driverOrCourier?: string;
    notes?: string;
  }) => { ok: boolean; error?: string; transfer?: WarehouseTransfer };
  completeWarehouseTransfer: (transferId: string) => { ok: boolean; error?: string };
  cancelWarehouseTransfer: (transferId: string) => { ok: boolean; error?: string };
  deleteWarehouseTransfer: (transferId: string) => void;
  addCheck: (input: Omit<CheckRecord, 'id' | 'createdAt'>) => { ok: boolean; error?: string };
  updateCheck: (id: string, input: Partial<Omit<CheckRecord, 'id' | 'createdAt'>>) => { ok: boolean; error?: string };
  updateCheckStatus: (id: string, status: CheckStatus) => void;
  deleteCheck: (id: string) => void;
  updateOpeningContactBalance: (contactId: string, openingBalance: number) => void;
  updateOpeningProductStock: (productId: string, openingQty: number, purchasePrice: number) => void;

  // Financial Accounts (Cash / POS / Card-to-Card)
  addFinancialAccount: (
    input: Omit<FinancialAccount, 'id' | 'createdAt'>
  ) => { ok: boolean; error?: string; account?: FinancialAccount };
  updateFinancialAccount: (
    id: string,
    input: Partial<Omit<FinancialAccount, 'id' | 'createdAt'>>
  ) => { ok: boolean; error?: string };
  deleteFinancialAccount: (id: string) => boolean;

  // User Groups & Permissions
  addUserGroup: (
    input: Omit<UserGroup, 'id' | 'createdAt'>
  ) => { ok: boolean; error?: string; group?: UserGroup };
  updateUserGroup: (
    id: string,
    input: Partial<Omit<UserGroup, 'id' | 'createdAt'>>
  ) => { ok: boolean; error?: string };
  deleteUserGroup: (id: string) => boolean;

  // App Users
  addUser: (
    input: Omit<AppUser, 'id' | 'code' | 'createdAt'>
  ) => { ok: boolean; error?: string; user?: AppUser };
  updateUser: (
    id: string,
    input: Partial<Omit<AppUser, 'id' | 'createdAt'>>
  ) => { ok: boolean; error?: string };
  deleteUser: (id: string) => boolean;

  // Batch Excel Import
  importContactsBatch: (
    rows: Omit<Contact, 'id' | 'code' | 'createdAt'>[],
    mode: 'skip_existing' | 'update_existing'
  ) => { added: number; updated: number; skipped: number };
  importProductsBatch: (
    rows: Omit<Product, 'id' | 'createdAt'>[],
    mode: 'skip_existing' | 'update_existing'
  ) => { added: number; updated: number; skipped: number };
  importAccountsBatch: (
    rows: (Omit<AccountNode, 'id'> & { parentCode?: string })[],
    mode: 'skip_existing' | 'update_existing'
  ) => { added: number; updated: number; skipped: number };
  importWarehousesBatch: (
    rows: Omit<Warehouse, 'id' | 'createdAt'>[],
    mode: 'skip_existing' | 'update_existing'
  ) => { added: number; updated: number; skipped: number };
  importChecksBatch: (
    rows: Omit<CheckRecord, 'id' | 'createdAt'>[],
    mode: 'skip_existing' | 'update_existing'
  ) => { added: number; updated: number; skipped: number };

  // Cashier Shifts & Handover
  openCashierShift: (input: {
    cashierId: string;
    cashierName: string;
    registerAccountId?: string;
    registerAccountName?: string;
    date: string;
    openingFloat: number;
    scopeMode: CashierShiftScopeMode;
    notes?: string;
  }) => { ok: boolean; error?: string; shift?: CashierShift };
  closeCashierShift: (
    shiftId: string,
    input: {
      countedCash: number;
      countedPos: number;
      countedCardToCard: number;
      countedBankTransfer: number;
      handoverToName?: string;
      notes?: string;
    }
  ) => { ok: boolean; error?: string; shift?: CashierShift };
  approveCashierShift: (shiftId: string, approverName: string) => void;
  deleteCashierShift: (shiftId: string) => void;

  // Server Sync & Offline Queue (Multi-user Firestore)
  cloudSync: CloudSyncSnapshot;
  connectServerDevice: () => Promise<{ ok: boolean; error?: string }>;
  disconnectServerDevice: () => Promise<void>;
  flushCloudOutboxNow: () => Promise<{ flushed: number; remaining: number; error?: string }>;
  pushFullWorkspaceToServer: () => Promise<{ ok: boolean; queued: number; flushed: number; error?: string }>;

  // Automatic Self-Hosted SQL Persistence & Offline Queue
  sqlSync: SqlSyncSnapshot;
  pushAllToSqlNow: () => Promise<{ ok: boolean; queued: number; flushed: number; error?: string }>;
  pullAllFromSqlNow: () => Promise<{ ok: boolean; totalRecords: number; error?: string }>;
  flushSqlOutboxNow: () => Promise<{ flushed: number; remaining: number; error?: string }>;

  // Single-Tab Editor Lock
  tabLock: { isEditor: boolean; takeOver: () => void };

  // Backup / Reset
  exportBackup: () => void;
  exportNamedBackup: (filenamePrefix?: string) => { filename: string; bytes: number };
  createVerifiedPreUpdateBackup: (targetVersion: string) => Promise<{
    ok: boolean;
    manifest?: StoreIntegrityManifest;
    error?: string;
  }>;
  restoreLastPreUpdateBackup: () => Promise<{ ok: boolean; error?: string }>;
  importBackup: (jsonText: string) => boolean;
  resetSampleData: () => void;
  resetSelectedData: (categoryIds: ResetCategoryId[]) => {
    appliedCategories: ResetCategoryId[];
    removedCount: number;
  };
  purgeQaBotRecords: (input: QaBotPurgeInput) => QaBotPurgeResult;
}

const StoreContext = createContext<StoreContextValue | null>(null);

function generateId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function resolveFund(method: PaymentMethod): AccountFund {
  return method === 'cash' ? 'cash_register' : 'bank_account';
}

interface InitialLoadResult {
  state: StoreState;
  corrupted: { raw: string; reason: string } | null;
}

function hydrateParsedStoreState(parsed: StoreState): StoreState {
  const hydrated: StoreState = {
    ...parsed,
    settings: {
      ...DEFAULT_SETTINGS_EXTENDED,
      ...parsed.settings,
      printSettings: resolvePrintSettings({
        ...DEFAULT_SETTINGS_EXTENDED,
        ...parsed.settings,
      }),
      sharingSettings: resolveSharingSettings({
        ...DEFAULT_SETTINGS_EXTENDED,
        ...parsed.settings,
      }),
    },
    ...(() => {
      const rawWh =
        Array.isArray(parsed.warehouses) && parsed.warehouses.length > 0
          ? parsed.warehouses
          : createDefaultWarehouses();
      const normalized = normalizeBranchesAndWarehouses(parsed.branches, rawWh);
      return {
        branches: normalized.branches,
        warehouses: normalized.warehouses,
        warehouseTransfers: Array.isArray(parsed.warehouseTransfers)
          ? parsed.warehouseTransfers
          : [],
      };
    })(),
    checks: Array.isArray(parsed.checks) ? parsed.checks : createDefaultChecks(),
    financialAccounts:
      Array.isArray(parsed.financialAccounts) && parsed.financialAccounts.length > 0
        ? parsed.financialAccounts
        : createDefaultFinancialAccounts(),
    userGroups:
      Array.isArray(parsed.userGroups) && parsed.userGroups.length > 0
        ? parsed.userGroups
        : createDefaultUserGroups(),
    users:
      Array.isArray(parsed.users) && parsed.users.length > 0
        ? parsed.users
        : createDefaultUsers(),
    cashierShifts: Array.isArray(parsed.cashierShifts) ? parsed.cashierShifts : [],
    inventoryVouchers: Array.isArray(parsed.inventoryVouchers) ? parsed.inventoryVouchers : [],
    stocktakingSessions: Array.isArray(parsed.stocktakingSessions)
      ? parsed.stocktakingSessions
      : [],
    productionBoms: Array.isArray(parsed.productionBoms) ? parsed.productionBoms : [],
    productionOrders: Array.isArray(parsed.productionOrders) ? parsed.productionOrders : [],
    invoiceAuditLogs: Array.isArray(parsed.invoiceAuditLogs) ? parsed.invoiceAuditLogs : [],
    ...(() => {
      const finAccounts =
        Array.isArray(parsed.financialAccounts) && parsed.financialAccounts.length > 0
          ? parsed.financialAccounts
          : createDefaultFinancialAccounts();
      const baseVouchers =
        Array.isArray(parsed.journalVouchers) && parsed.journalVouchers.length > 0
          ? parsed.journalVouchers
          : buildVouchersForExistingInvoices(parsed.invoices ?? [], finAccounts);
      const { newVouchers, txLinks } = buildVouchersForUnlinkedTransactions(
        parsed.transactions ?? [],
        baseVouchers,
        finAccounts
      );
      const allVouchers = [...newVouchers, ...baseVouchers];
      const patchedInvoices = (parsed.invoices ?? []).map((inv) => {
        if (inv.journalVoucherId) return inv;
        const match = allVouchers.find((v) => v.linkedInvoiceId === inv.id);
        return match
          ? { ...inv, journalVoucherId: match.id, journalVoucherNumber: match.voucherNumber }
          : inv;
      });
      const patchedTransactions = (parsed.transactions ?? []).map((tx) => {
        if (tx.journalVoucherId) return tx;
        const direct = txLinks.get(tx.id);
        if (direct) {
          return { ...tx, journalVoucherId: direct.id, journalVoucherNumber: direct.number };
        }
        if (tx.linkedInvoiceId) {
          const invVoucher = allVouchers.find((v) => v.linkedInvoiceId === tx.linkedInvoiceId);
          if (invVoucher) {
            return {
              ...tx,
              journalVoucherId: invVoucher.id,
              journalVoucherNumber: invVoucher.voucherNumber,
            };
          }
        }
        return tx;
      });
      return {
        invoices: patchedInvoices,
        transactions: patchedTransactions,
        journalVouchers: allVouchers,
      };
    })(),
    accounts: (() => {
      if (!Array.isArray(parsed.accounts) || parsed.accounts.length === 0) {
        return createDefaultAccounts();
      }
      const migrated: AccountNode[] = parsed.accounts.map((acc) => {
        const rawLevel = acc.level as string;
        if (rawLevel === 'detail') {
          return { ...acc, level: 'detail1' as const };
        }
        return acc;
      });
      const hasMultiDetail = migrated.some(
        (a) => a.level === 'detail2' || a.level === 'detail3'
      );
      if (!hasMultiDetail) {
        const existingIds = new Set(migrated.map((a) => a.id));
        const extras = createDefaultAccounts().filter(
          (a) =>
            (a.level === 'detail2' || a.level === 'detail3') &&
            !existingIds.has(a.id) &&
            (a.parentId === null ||
              existingIds.has(a.parentId) ||
              createDefaultAccounts().some((d) => d.id === a.parentId))
        );
        return [...migrated, ...extras];
      }
      return migrated;
    })(),
  };

  return {
    ...hydrated,
    documentCounters: ensureDocumentCounters(hydrated),
  };
}

function loadInitialStateResult(): InitialLoadResult {
  const activeDb = getActiveDbId();
  if (activeDb !== 'main') {
    const secState = loadSecondaryDbState(activeDb);
    if (secState) {
      return {
        state: hydrateParsedStoreState(secState),
        corrupted: null,
      };
    }
    setActiveDbId('main');
  }
  const storage = typeof window !== 'undefined' ? window.localStorage : null;
  const loaded = loadRawStoreStateSafely(storage, STORAGE_KEY);
  if (loaded.status === 'ok') {
    return {
      state: hydrateParsedStoreState(loaded.parsed),
      corrupted: null,
    };
  }
  if (loaded.status === 'corrupted') {
    // Keep inert seed state in memory ONLY so hooks remain stable; persistence is strictly blocked until recovery.
    return {
      state: createSeedData(),
      corrupted: { raw: loaded.raw, reason: loaded.reason },
    };
  }
  const seeded = createSeedData();
  return {
    state: {
      ...seeded,
      documentCounters: ensureDocumentCounters(seeded),
    },
    corrupted: null,
  };
}

export const StoreProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [initialLoad] = useState<InitialLoadResult>(loadInitialStateResult);
  const [state, setState] = useState<StoreState>(initialLoad.state);
  const [corruptedData, setCorruptedData] = useState<{ raw: string; reason: string } | null>(
    initialLoad.corrupted
  );
  const [isTabEditor, setIsTabEditor] = useState<boolean>(true);
  const tabLockRef = React.useRef<TabEditLockController | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [activeDbId, setActiveDbIdState] = useState<string>(() => getActiveDbId());
  const [secondaryDbs, setSecondaryDbs] = useState<SecondaryDbMeta[]>(() =>
    listSecondaryDatabases()
  );
  const activeDbIdRef = React.useRef<string>(activeDbId);
  activeDbIdRef.current = activeDbId;

  useEffect(() => {
    const controller = createTabEditLock((isEditor) => {
      setIsTabEditor(isEditor);
    });
    tabLockRef.current = controller;
    return () => {
      controller.dispose();
      tabLockRef.current = null;
    };
  }, []);

  const lastSaveErrorToastAt = React.useRef<number>(0);
  const stateRef = React.useRef<StoreState>(state);
  stateRef.current = state;

  // Offline-first multi-user Firestore sync state
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSyncError, setLastSyncError] = useState<string | null>(null);
  const [syncMetaTick, setSyncMetaTick] = useState(0);
  const [activeListeners, setActiveListeners] = useState(0);
  const [remoteUpdatesReceived, setRemoteUpdatesReceived] = useState(0);

  const prevFingerprintsRef = React.useRef<Map<string, string> | null>(null);
  const applyingRemoteRef = React.useRef<boolean>(false);
  const knownRemoteKeysRef = React.useRef<Set<string>>(new Set());
  const flushTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushingRef = React.useRef<boolean>(false);

  // Automatic SQL outbox sync state
  const [sqlStatus, setSqlStatus] = useState<SqlConnectionStatus>({ connected: false });
  const sqlStatusRef = React.useRef<SqlConnectionStatus>({ connected: false });
  sqlStatusRef.current = sqlStatus;
  const [sqlIsSyncing, setSqlIsSyncing] = useState(false);
  const [sqlLastError, setSqlLastError] = useState<string | null>(null);
  const [sqlMetaTick, setSqlMetaTick] = useState(0);
  const prevSqlFpRef = React.useRef<Map<string, string> | null>(null);
  const sqlFlushTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const sqlFlushingRef = React.useRef<boolean>(false);
  const sqlLegacySessionRef = React.useRef<boolean>(false);
  const sqlAnyConnectedRef = React.useRef<boolean>(false);
  const sqlHydratedRef = React.useRef<boolean>(false);
  const sqlHydratingRef = React.useRef<boolean>(false);
  const skipNextSqlDiffRef = React.useRef<boolean>(false);

  const getOperatorName = useCallback((): string => {
    const sess = loadActiveSession();
    if (!sess) return 'اپراتور سیستم';
    const user = stateRef.current.users.find((u) => u.id === sess.userId);
    return user?.fullName || user?.username || 'اپراتور سیستم';
  }, []);

  const isApprovalBypassRef = React.useRef<boolean>(false);

  const isCurrentOperatorAdmin = useCallback((): boolean => {
    const sess = loadActiveSession();
    if (!sess) return false;
    const user = stateRef.current.users.find((u) => u.id === sess.userId);
    if (!user) return false;
    const perms = resolveUserPermissions(user, stateRef.current.userGroups);
    return isAdminUser(user, perms);
  }, []);

  const enqueuePendingDeletion = useCallback(
    (params: {
      entityType: DeletionEntityType;
      entityId: string;
      parentId?: string;
      entityLabel: string;
      summary?: string;
      snapshot?: Record<string, string | number | boolean | null | undefined>;
      reason?: string;
    }): boolean => {
      const existingPending = (stateRef.current.pendingDeletions ?? []).some(
        (r) =>
          r.status === 'pending_approval' &&
          r.entityType === params.entityType &&
          r.entityId === params.entityId &&
          (r.parentId ?? '') === (params.parentId ?? '')
      );
      if (existingPending) {
        const toastId = generateId('toast');
        setToasts((prev) => [
          ...prev.slice(-3),
          {
            id: toastId,
            text: `درخواست حذف اولیه «${params.entityLabel}» قبلاً ثبت شده و در صف تأیید مدیریت است.`,
            tone: 'info',
          },
        ]);
        setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== toastId)), 3600);
        return false;
      }
      const sess = loadActiveSession();
      const operator = sess
        ? stateRef.current.users.find((u) => u.id === sess.userId)
        : undefined;
      const nowIso = new Date().toISOString();
      const record: PendingDeletionRecord = {
        id: generateId('del'),
        entityType: params.entityType,
        entityId: params.entityId,
        parentId: params.parentId,
        entityLabel: params.entityLabel,
        summary: params.summary,
        snapshot: params.snapshot,
        status: 'pending_approval',
        requestedBy: operator?.fullName || operator?.username || 'کاربر سیستم',
        requestedByUserId: operator?.id ?? sess?.userId,
        requestedAt: nowIso,
        reason: params.reason,
      };
      const activity: UserActivityLogEntry = {
        id: generateId('ual'),
        timestamp: nowIso,
        userId: operator?.id ?? sess?.userId ?? 'system',
        userName: record.requestedBy,
        action: 'delete',
        module:
          params.entityType === 'invoice'
            ? 'sales'
            : params.entityType === 'product'
              ? 'inventory'
              : params.entityType === 'contact'
                ? 'contacts'
                : params.entityType === 'transaction' || params.entityType === 'check'
                  ? 'treasury'
                  : params.entityType === 'journal_voucher'
                    ? 'journal'
                    : params.entityType === 'user' || params.entityType === 'user_group'
                      ? 'users'
                      : params.entityType === 'secondary_db'
                        ? 'secondary_db'
                        : 'settings',
        entityId: params.entityId,
        entityRef: params.entityLabel,
        summary: `مرحله اول (حذف اولیه): درخواست حذف «${params.entityLabel}» — منتظر تأیید نهایی مدیریت`,
        diffs: [
          {
            field: 'deletionStage',
            label: 'وضعیت حذف',
            before: 'فعال',
            after: 'در انتظار تأیید مدیریت',
          },
        ],
      };
      setState((prev) => ({
        ...prev,
        journalVouchers:
          params.entityType === 'journal_voucher'
            ? prev.journalVouchers.map((jv) =>
                jv.id === params.entityId
                  ? {
                      ...jv,
                      isHidden: true,
                      hiddenAt: nowIso,
                      hiddenReason: 'مرحله اول حذف — مخفی‌شده تا تأیید نهایی مدیریت',
                    }
                  : jv
              )
            : prev.journalVouchers,
        pendingDeletions: [record, ...(prev.pendingDeletions ?? [])].slice(0, 500),
        userActivityLogs: [activity, ...(prev.userActivityLogs ?? [])].slice(0, 500),
      }));
      const toastId = generateId('toast');
      setToasts((prev) => [
        ...prev.slice(-3),
        {
          id: toastId,
          text: `حذف اولیه «${params.entityLabel}» ثبت شد — برای حذف نهایی منتظر تأیید مدیریت در بخش «تأیید حذف‌ها» است.`,
          tone: 'info',
        },
      ]);
      setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== toastId)), 4200);
      return true;
    },
    []
  );

  const buildUserActivityEntry = useCallback(
    (entry: {
      action: UserActivityLogEntry['action'];
      module: UserActivityLogEntry['module'];
      entityId?: string;
      entityRef?: string;
      summary: string;
      diffs?: UserActivityDiff[];
    }): UserActivityLogEntry => {
      const sess = loadActiveSession();
      const user = sess ? stateRef.current.users.find((u) => u.id === sess.userId) : undefined;
      return {
        id: generateId('ual'),
        timestamp: new Date().toISOString(),
        userId: user?.id ?? sess?.userId ?? 'system',
        userName: user?.fullName || user?.username || 'مدیر سیستم',
        action: entry.action,
        module: entry.module,
        entityId: entry.entityId,
        entityRef: entry.entityRef,
        summary: entry.summary,
        diffs: entry.diffs ?? [],
      };
    },
    []
  );

  const logUserActivity = useCallback(
    (entry: {
      action: UserActivityLogEntry['action'];
      module: UserActivityLogEntry['module'];
      entityId?: string;
      entityRef?: string;
      summary: string;
      diffs?: UserActivityDiff[];
    }) => {
      const log = buildUserActivityEntry(entry);
      setState((prev) => ({
        ...prev,
        userActivityLogs: [log, ...(prev.userActivityLogs ?? [])].slice(0, 500),
      }));
    },
    [buildUserActivityEntry]
  );

  const runFlushInternal = useCallback(
    async (user: FirebaseUser | null) => {
      if (!user || !navigator.onLine || flushingRef.current) return { flushed: 0, remaining: getSyncMetaSnapshot().pendingCount };
      flushingRef.current = true;
      setIsSyncing(true);
      setLastSyncError(null);
      try {
        const res = await flushOutboxToFirestore(
          user,
          stateRef.current.settings.storeName,
          knownRemoteKeysRef.current
        );
        if (res.error) setLastSyncError(res.error);
        setSyncMetaTick((t) => t + 1);
        return res;
      } finally {
        flushingRef.current = false;
        setIsSyncing(false);
      }
    },
    []
  );

  const scheduleFlush = useCallback(
    (user: FirebaseUser | null) => {
      if (!user || !navigator.onLine) return;
      if (flushTimerRef.current) clearTimeout(flushTimerRef.current);
      flushTimerRef.current = setTimeout(() => {
        void runFlushInternal(user);
      }, 1200);
    },
    [runFlushInternal]
  );

  // Track Firebase Auth readiness (separate from private username/password login)
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setFirebaseUser(u);
      setAuthReady(true);
      if (u && navigator.onLine) {
        void runFlushInternal(u);
      }
    });
    return unsub;
  }, [runFlushInternal]);

  const runSqlFlushInternal = useCallback(async (options?: { keepalive?: boolean }) => {
    if (!sqlAnyConnectedRef.current || !navigator.onLine || sqlFlushingRef.current) {
      return { flushed: 0, remaining: getSqlSyncMetaSnapshot().pendingCount };
    }
    sqlFlushingRef.current = true;
    setSqlIsSyncing(true);
    setSqlLastError(null);
    try {
      const res = await flushSqlOutbox(options);
      if (res.error && res.status !== 401) {
        setSqlLastError(res.error);
      }
      setSqlMetaTick((t) => t + 1);
      return { flushed: res.flushed, remaining: res.remaining, status: res.status, error: res.error };
    } finally {
      sqlFlushingRef.current = false;
      setSqlIsSyncing(false);
    }
  }, []);

  const scheduleSqlFlush = useCallback(() => {
    if (!sqlAnyConnectedRef.current || !navigator.onLine) return;
    if (sqlFlushTimerRef.current) clearTimeout(sqlFlushTimerRef.current);
    sqlFlushTimerRef.current = setTimeout(() => {
      void runSqlFlushInternal();
    }, 350);
  }, [runSqlFlushInternal]);

  const applySqlSnapshotToState = useCallback((data: Record<string, unknown>) => {
    applyingRemoteRef.current = true;
    setState((prev) => {
      const next: StoreState = { ...prev };
      const nextMap = next as unknown as Record<string, unknown>;
      for (const def of SQL_COLLECTION_TABLES) {
        const key = def.collectionKey;
        if (!(key in data)) continue;
        const incoming = data[key];
        if (key === 'settings' && incoming && typeof incoming === 'object' && !Array.isArray(incoming)) {
          next.settings = { ...prev.settings, ...(incoming as Partial<StoreSettings>) };
        } else if (
          key === 'documentCounters' &&
          incoming &&
          typeof incoming === 'object' &&
          !Array.isArray(incoming)
        ) {
          next.documentCounters = {
            ...(prev.documentCounters ?? {}),
            ...(incoming as NonNullable<StoreState['documentCounters']>),
          } as StoreState['documentCounters'];
        } else if (Array.isArray(incoming)) {
          nextMap[key] = incoming;
        }
      }
      return next;
    });
  }, []);

  const hydrateFromSqlOnConnect = useCallback(
    async (force = false) => {
      if (activeDbIdRef.current !== 'main') {
        return { ok: false, totalRecords: 0 };
      }
      if (!sqlAnyConnectedRef.current || !navigator.onLine || sqlHydratingRef.current) {
        return { ok: false, totalRecords: 0 };
      }
      if (sqlHydratedRef.current && !force) {
        return { ok: true, totalRecords: 0 };
      }
      sqlHydratingRef.current = true;
      setSqlIsSyncing(true);
      try {
        // 1. Always push any unsent local changes first so offline edits made prior to restart are never lost
        if (getSqlSyncMetaSnapshot().pendingCount > 0) {
          const flushRes = await runSqlFlushInternal();
          if (flushRes.status === 401) {
            return { ok: false, totalRecords: 0 };
          }
        }

        // 2. Pull the authoritative workspace snapshot from SQL Server
        const pulled = await pullSqlSnapshot();
        if (pulled.status === 401) {
          // Wait until user authenticates; LoginView dispatches mizan:auth-changed
          return { ok: false, totalRecords: 0 };
        }
        if (!pulled.ok) {
          if (pulled.error) setSqlLastError(pulled.error);
          return { ok: false, totalRecords: 0, error: pulled.error };
        }

        if (pulled.totalRecords > 0 && pulled.data) {
          applySqlSnapshotToState(pulled.data);
          setSqlLastError(null);
          sqlHydratedRef.current = true;
          setSqlMetaTick((t) => t + 1);
          return { ok: true, totalRecords: pulled.totalRecords };
        }

        // 3. SQL database is connected & empty: seed it immediately with current local workspace
        const queued = enqueueFullSqlWorkspace(stateRef.current, getOperatorName());
        if (queued > 0) {
          await runSqlFlushInternal();
        }
        sqlHydratedRef.current = true;
        setSqlMetaTick((t) => t + 1);
        return { ok: true, totalRecords: queued };
      } finally {
        sqlHydratingRef.current = false;
        setSqlIsSyncing(false);
      }
    },
    [applySqlSnapshotToState, getOperatorName, runSqlFlushInternal]
  );

  // Probe active SQL server connection (both persistent /api/setup/status and session /api/sql/status)
  useEffect(() => {
    let active = true;
    const probeCombinedSqlStatus = async () => {
      try {
        const [setupResp, legacyResp] = await Promise.allSettled([
          fetch('/api/setup/status', { credentials: 'include' }),
          fetch('/api/sql/status', { credentials: 'include' }),
        ]);

        let resolved: SqlConnectionStatus | null = null;
        if (setupResp.status === 'fulfilled' && setupResp.value.ok) {
          const setupData = (await setupResp.value.json().catch(() => null)) as {
            connected?: boolean;
            config?: {
              server?: string;
              port?: number;
              database?: string;
              username?: string;
            } | null;
          } | null;
          if (setupData?.connected) {
            resolved = {
              connected: true,
              engine: 'mssql',
              serverName: setupData.config?.server,
              port: setupData.config?.port,
              databaseName: setupData.config?.database,
              username: setupData.config?.username,
            };
          }
        }

        let legacyData: SqlConnectionStatus | null = null;
        if (legacyResp.status === 'fulfilled' && legacyResp.value.ok) {
          legacyData = (await legacyResp.value.json().catch(() => null)) as SqlConnectionStatus | null;
        }
        const legacyConnected = Boolean(legacyData?.connected);
        sqlLegacySessionRef.current = legacyConnected;

        if (!resolved && legacyData) {
          resolved = legacyData;
        }

        if (!active || !resolved) return;
        const wasConnected = sqlAnyConnectedRef.current;
        sqlStatusRef.current = resolved;
        sqlAnyConnectedRef.current = Boolean(resolved.connected);
        setSqlStatus(resolved);

        if (!resolved.connected) {
          sqlHydratedRef.current = false;
        }

        setSqlMetaTick((t) => t + 1);
        if (resolved.connected && navigator.onLine) {
          if (!sqlHydratedRef.current || !wasConnected) {
            void hydrateFromSqlOnConnect();
          } else if (getSqlSyncMetaSnapshot().pendingCount > 0) {
            void runSqlFlushInternal();
          }
        }
      } catch {
        // Offline or backend unavailable
      }
    };

    void probeCombinedSqlStatus();
    const pollTimer = window.setInterval(() => {
      void probeCombinedSqlStatus();
    }, 25_000);

    const handleSqlStatusEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<SqlConnectionStatus>).detail;
      if (!detail) return;
      sqlStatusRef.current = detail;
      sqlAnyConnectedRef.current = Boolean(detail.connected);
      setSqlStatus(detail);
      if (!detail.connected) {
        sqlLegacySessionRef.current = false;
        sqlHydratedRef.current = false;
        setSqlLastError(null);
      } else {
        clearSqlSyncError();
        setSqlLastError(null);
      }
      setSqlMetaTick((t) => t + 1);
      if (detail.connected && navigator.onLine) {
        if (!sqlHydratedRef.current) {
          void hydrateFromSqlOnConnect();
        } else if (getSqlSyncMetaSnapshot().pendingCount > 0) {
          void runSqlFlushInternal();
        }
      }
    };

    const handleAuthChanged = () => {
      if (sqlAnyConnectedRef.current && navigator.onLine) {
        void hydrateFromSqlOnConnect(true);
      }
    };

    const handleOutboxesCleared = () => {
      setSqlLastError(null);
      setSyncMetaTick((t) => t + 1);
      setSqlMetaTick((t) => t + 1);
    };

    window.addEventListener(SQL_STATUS_CHANGED_EVENT, handleSqlStatusEvent);
    window.addEventListener('mizan:auth-changed', handleAuthChanged);
    window.addEventListener('mizan:outboxes-cleared', handleOutboxesCleared);
    return () => {
      active = false;
      window.clearInterval(pollTimer);
      window.removeEventListener(SQL_STATUS_CHANGED_EVENT, handleSqlStatusEvent);
      window.removeEventListener('mizan:auth-changed', handleAuthChanged);
      window.removeEventListener('mizan:outboxes-cleared', handleOutboxesCleared);
    };
  }, [hydrateFromSqlOnConnect, runSqlFlushInternal]);

  // Track network online/offline & auto-flush pending queues upon reconnect or tab exit
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      setSyncMetaTick((t) => t + 1);
      setSqlMetaTick((t) => t + 1);
      if (auth.currentUser) {
        void runFlushInternal(auth.currentUser);
      }
      if (sqlAnyConnectedRef.current) {
        if (!sqlHydratedRef.current) {
          void hydrateFromSqlOnConnect();
        } else {
          void runSqlFlushInternal();
        }
      }
    };
    const handleOffline = () => {
      setIsOnline(false);
      setSyncMetaTick((t) => t + 1);
      setSqlMetaTick((t) => t + 1);
    };
    const handleFlushOnLeave = () => {
      if (sqlAnyConnectedRef.current && navigator.onLine && getSqlSyncMetaSnapshot().pendingCount > 0) {
        void runSqlFlushInternal({ keepalive: true });
      }
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        handleFlushOnLeave();
      }
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('pagehide', handleFlushOnLeave);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('pagehide', handleFlushOnLeave);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (flushTimerRef.current) clearTimeout(flushTimerRef.current);
      if (sqlFlushTimerRef.current) clearTimeout(sqlFlushTimerRef.current);
    };
  }, [hydrateFromSqlOnConnect, runFlushInternal, runSqlFlushInternal]);

  // Persist locally immediately AND enqueue diffs into durable offline outbox
  useEffect(() => {
    // Never overwrite corrupted stored data or write from a secondary read-only tab
    if (corruptedData || !isTabEditor) return;

    // When operating in an isolated Secondary / Tax database, NEVER touch main localStorage or SQL/Firebase!
    if (activeDbId !== 'main') {
      try {
        saveSecondaryDbState(activeDbId, state);
        setSecondaryDbs(listSecondaryDatabases());
      } catch (err) {
        console.error('[Secondary DB save error]:', err);
      }
      prevFingerprintsRef.current = buildFingerprints(state);
      prevSqlFpRef.current = buildSqlFingerprints(state);
      return;
    }

    const t0 = performance.now();
    let payloadBytes = 0;
    try {
      const serialized = JSON.stringify(state);
      payloadBytes = serialized.length * 2;
      localStorage.setItem(STORAGE_KEY, serialized);
      recordSaveSuccess(performance.now() - t0, payloadBytes);
    } catch (err) {
      recordSaveFailure(err, performance.now() - t0, payloadBytes);
      const now = Date.now();
      if (now - lastSaveErrorToastAt.current > 15_000) {
        lastSaveErrorToastAt.current = now;
        const id = generateId('toast');
        setToasts((prev) => [
          ...prev.slice(-3),
          {
            id,
            text: 'هشدار: ذخیره اطلاعات با خطا مواجه شد. علت دقیق در «اتاق کنترل نرم‌افزار» ثبت گردید.',
            tone: 'error',
          },
        ]);
      }
    }

    // Initialize fingerprint baselines on first mount without writing to servers
    if (!prevFingerprintsRef.current) {
      prevFingerprintsRef.current = buildFingerprints(state);
      prevSqlFpRef.current = buildSqlFingerprints(state);
      return;
    }

    // Skip echoing remote updates back to outboxes
    if (applyingRemoteRef.current) {
      applyingRemoteRef.current = false;
      prevFingerprintsRef.current = buildFingerprints(state);
      prevSqlFpRef.current = buildSqlFingerprints(state);
      return;
    }

    // Only queue into Firebase cloud outbox when this device is linked to Firebase Auth.
    // Otherwise SQL/standalone users accumulate phantom "pending server changes" with no target.
    if (firebaseUser) {
      const { nextFp, queuedChanges } = diffStateIntoOutbox(
        prevFingerprintsRef.current,
        state,
        getOperatorName()
      );
      prevFingerprintsRef.current = nextFp;
      if (queuedChanges > 0) {
        setSyncMetaTick((t) => t + 1);
        scheduleFlush(firebaseUser);
      }
    } else {
      prevFingerprintsRef.current = buildFingerprints(state);
    }

    // Compute per-table diff summary for the Control Room audit log & SQL outbox
    const operatorName = getOperatorName();
    const prevBase = prevSqlFpRef.current ?? buildSqlFingerprints(state);
    const nextBase = buildSqlFingerprints(state);
    const rawStateMap = state as unknown as Record<string, unknown>;
    const tableDeltas = new Map<string, { upserts: number; deletes: number }>();

    for (const [k, hash] of nextBase.entries()) {
      if (prevBase.get(k) !== hash) {
        const sep = k.indexOf('::');
        if (sep > 0) {
          const col = k.slice(0, sep);
          const cur = tableDeltas.get(col) ?? { upserts: 0, deletes: 0 };
          cur.upserts += 1;
          tableDeltas.set(col, cur);
        }
      }
    }
    for (const k of prevBase.keys()) {
      if (!nextBase.has(k)) {
        const sep = k.indexOf('::');
        if (sep > 0) {
          const col = k.slice(0, sep);
          const cur = tableDeltas.get(col) ?? { upserts: 0, deletes: 0 };
          cur.deletes += 1;
          tableDeltas.set(col, cur);
        }
      }
    }

    if (tableDeltas.size > 0) {
      const logEntries: Array<{
        collectionKey: string;
        operation: 'upsert' | 'delete';
        destination: 'localStorage';
        changedCount: number;
        recordCount: number;
        bytes: number;
        operator: string;
      }> = [];
      tableDeltas.forEach((delta, collectionKey) => {
        const val = rawStateMap[collectionKey];
        const recordCount = Array.isArray(val) ? val.length : val ? 1 : 0;
        let bytes = 0;
        try {
          bytes = JSON.stringify(val ?? '').length * 2;
        } catch {
          bytes = 0;
        }
        logEntries.push({
          collectionKey,
          operation: delta.upserts > 0 ? 'upsert' : 'delete',
          destination: 'localStorage',
          changedCount: delta.upserts + delta.deletes,
          recordCount,
          bytes,
          operator: operatorName,
        });
      });
      recordTableSavesBatch(logEntries);
    }

    // Mirror changes into durable SQL outbox whenever SQL Server (persistent or session) is connected
    if (skipNextSqlDiffRef.current) {
      skipNextSqlDiffRef.current = false;
      prevFingerprintsRef.current = buildFingerprints(state);
      prevSqlFpRef.current = buildSqlFingerprints(state);
    } else if (!prevSqlFpRef.current) {
      prevSqlFpRef.current = nextBase;
    } else if (sqlAnyConnectedRef.current) {
      const sqlDiff = diffStateIntoSqlOutbox(prevSqlFpRef.current, state, operatorName);
      prevSqlFpRef.current = sqlDiff.nextFp;
      if (sqlDiff.queuedChanges > 0) {
        setSqlMetaTick((t) => t + 1);
        scheduleSqlFlush();
      }
    } else {
      prevSqlFpRef.current = nextBase;
    }
  }, [state, firebaseUser, getOperatorName, scheduleFlush, scheduleSqlFlush, corruptedData, isTabEditor]);

  // Live multi-user listeners (active only when device has verified Firebase Auth session)
  useEffect(() => {
    if (!authReady || !firebaseUser) {
      setActiveListeners(0);
      return;
    }
    void testConnection();
    const handleRemoteDelta = (delta: RemoteDelta) => {
      applyingRemoteRef.current = true;
      setRemoteUpdatesReceived((c) => c + delta.upserts.size + delta.deletes.length);
      setState((prev) => {
        if (delta.collectionName === 'settings') {
          const remoteSettings = delta.upserts.get('main');
          if (!remoteSettings) return prev;
          return {
            ...prev,
            settings: { ...prev.settings, ...(remoteSettings as Partial<StoreSettings>) },
          };
        }
        const currentArr = ((prev[delta.collectionName] as unknown as Array<{ id: string }>) ?? []);
        const deleteSet = new Set(delta.deletes);
        const byId = new Map<string, { id: string }>();
        for (const item of currentArr) {
          if (item && item.id && !deleteSet.has(item.id)) {
            byId.set(item.id, item);
          }
        }
        delta.upserts.forEach((payload, id) => {
          byId.set(id, payload as unknown as { id: string });
        });
        return {
          ...prev,
          [delta.collectionName]: Array.from(byId.values()),
        };
      });
    };

    const unsubs = subscribeWorkspaceCollections(
      handleRemoteDelta,
      knownRemoteKeysRef.current,
      (errMsg) => setLastSyncError(errMsg)
    );
    setActiveListeners(unsubs.length);
    return () => {
      unsubs.forEach((u) => u());
      setActiveListeners(0);
    };
  }, [authReady, firebaseUser]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback((text: string, tone: ToastMessage['tone'] = 'success') => {
    const id = generateId('toast');
    setToasts((prev) => [...prev.slice(-3), { id, text, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  const addContact = useCallback(
    (input: Omit<Contact, 'id' | 'code' | 'createdAt'>): Contact => {
      const nextNum = 101 + state.contacts.length;
      const newContact: Contact = {
        ...input,
        id: generateId('cnt'),
        code: toPersianDigits(nextNum),
        createdAt: new Date().toISOString(),
      };
      setState((prev) => ({
        ...prev,
        contacts: [newContact, ...prev.contacts],
      }));
      notify(`طرف‌حساب «${newContact.name}» با موفقیت ثبت شد.`);
      return newContact;
    },
    [state.contacts.length, notify]
  );

  const updateContact = useCallback(
    (id: string, input: Partial<Omit<Contact, 'id' | 'createdAt'>>) => {
      setState((prev) => {
        const updatedContacts = prev.contacts.map((c) => (c.id === id ? { ...c, ...input } : c));
        const newName = input.name;
        return {
          ...prev,
          contacts: updatedContacts,
          invoices: newName
            ? prev.invoices.map((inv) =>
                inv.contactId === id ? { ...inv, contactName: newName } : inv
              )
            : prev.invoices,
          transactions: newName
            ? prev.transactions.map((tx) =>
                tx.contactId === id ? { ...tx, contactName: newName } : tx
              )
            : prev.transactions,
          checks: newName
            ? (prev.checks ?? []).map((chk) =>
                chk.contactId === id ? { ...chk, contactName: newName } : chk
              )
            : prev.checks,
          journalVouchers: newName
            ? prev.journalVouchers.map((jv) =>
                jv.contactId === id ? { ...jv, contactName: newName } : jv
              )
            : prev.journalVouchers,
        };
      });
      notify('اطلاعات طرف‌حساب بروزرسانی شد.');
    },
    [notify]
  );

  const deleteContact = useCallback(
    (id: string): boolean => {
      const hasInvoices = state.invoices.some((i) => i.contactId === id);
      const hasTransactions = state.transactions.some((t) => t.contactId === id);
      if (hasInvoices || hasTransactions) {
        notify(
          'امکان حذف این طرف‌حساب وجود ندارد زیرا دارای فاکتور یا سند دریافت/پرداخت ثبت‌شده است.',
          'error'
        );
        return false;
      }
      if (!isApprovalBypassRef.current) {
        const target = stateRef.current.contacts.find((c) => c.id === id);
        if (!target) return false;
        enqueuePendingDeletion({
          entityType: 'contact',
          entityId: id,
          entityLabel: target.name,
          summary: `طرف‌حساب — ${target.phone || 'بدون تلفن'}`,
          snapshot: { نقش: target.role, تلفن: target.phone || '—' },
        });
        return true;
      }
      setState((prev) => ({
        ...prev,
        contacts: prev.contacts.filter((c) => c.id !== id),
      }));
      notify('طرف‌حساب با تأیید مدیریت حذف نهایی شد.', 'info');
      return true;
    },
    [state.invoices, state.transactions, enqueuePendingDeletion, notify]
  );

  const addProduct = useCallback(
    (input: Omit<Product, 'id' | 'createdAt'>): Product => {
      const nowIso = new Date().toISOString();
      const newProduct: Product = {
        ...input,
        id: generateId('prd'),
        createdAt: nowIso,
      };
      const openingMovement: StockMovement | null =
        newProduct.stock > 0
          ? {
              id: generateId('sm'),
              date: todayISODate(),
              productId: newProduct.id,
              productName: newProduct.name,
              type: 'opening',
              quantityDelta: newProduct.stock,
              unitPrice: newProduct.purchasePrice,
              referenceNumber: 'افتتاحیه',
              note: 'ثبت موجودی اولیه کالا',
              createdAt: nowIso,
            }
          : null;

      setState((prev) => ({
        ...prev,
        products: [newProduct, ...prev.products],
        stockMovements: openingMovement
          ? [...prev.stockMovements, openingMovement]
          : prev.stockMovements,
      }));
      notify(`کالای «${newProduct.name}» در انبار تعریف شد.`);
      return newProduct;
    },
    [notify]
  );

  const updateProduct = useCallback(
    (id: string, input: Partial<Omit<Product, 'id' | 'createdAt'>>) => {
      setState((prev) => ({
        ...prev,
        products: prev.products.map((p) => (p.id === id ? { ...p, ...input } : p)),
      }));
      notify('مشخصات کالا بروزرسانی شد.');
    },
    [notify]
  );

  const deleteProduct = useCallback(
    (id: string): boolean => {
      const usedInInvoice = state.invoices.some((inv) =>
        inv.items.some((item) => item.productId === id)
      );
      if (usedInInvoice) {
        notify('این کالا در فاکتورهای ثبت‌شده استفاده شده و قابل حذف نیست.', 'error');
        return false;
      }
      if (!isApprovalBypassRef.current) {
        const target = stateRef.current.products.find((p) => p.id === id);
        if (!target) return false;
        enqueuePendingDeletion({
          entityType: 'product',
          entityId: id,
          entityLabel: target.name,
          summary: `کد کالا: ${target.sku} · موجودی: ${toPersianDigits(target.stock)} ${target.unit}`,
          snapshot: { کد: target.sku, موجودی: target.stock, واحد: target.unit },
        });
        return true;
      }
      setState((prev) => ({
        ...prev,
        products: prev.products.filter((p) => p.id !== id),
        stockMovements: prev.stockMovements.filter((m) => m.productId !== id),
      }));
      notify('کالا با تأیید مدیریت از فهرست انبار حذف نهایی شد.', 'info');
      return true;
    },
    [state.invoices, enqueuePendingDeletion, notify]
  );

  const adjustStock = useCallback(
    (productId: string, delta: number, note: string, date = todayISODate()): boolean => {
      const product = state.products.find((p) => p.id === productId);
      if (!product || delta === 0) return false;
      if (product.stock + delta < 0) {
        notify('موجودی انبار نمی‌تواند منفی شود.', 'error');
        return false;
      }
      const movementId = generateId('sm');
      const movement: StockMovement = {
        id: movementId,
        date,
        productId: product.id,
        productName: product.name,
        type: delta > 0 ? 'adjustment_in' : 'adjustment_out',
        quantityDelta: delta,
        unitPrice: product.purchasePrice,
        referenceNumber: 'تعدیل',
        note: note || (delta > 0 ? 'افزایش موجودی انبارگردانی' : 'کسر موجودی انبارگردانی'),
        createdAt: new Date().toISOString(),
      };
      const builtVoucher = buildStockAdjustmentJournalLines({ movement });
      const voucherId = builtVoucher ? generateId('jv') : undefined;
      const voucherNumber = builtVoucher
        ? getNextJournalVoucherNumber(state.journalVouchers)
        : undefined;
      const movementWithLink: StockMovement = {
        ...movement,
        journalVoucherId: voucherId,
        journalVoucherNumber: voucherNumber,
      };
      const newVoucher: JournalVoucher | null =
        builtVoucher && voucherId && voucherNumber
          ? {
              id: voucherId,
              voucherNumber,
              date,
              source: 'stock_adjustment',
              linkedStockMovementId: movementId,
              description: note?.trim() ? `${builtVoucher.description} (${note.trim()})` : builtVoucher.description,
              lines: builtVoucher.lines,
              totalDebit: builtVoucher.totalDebit,
              totalCredit: builtVoucher.totalCredit,
              isBalanced: builtVoucher.isBalanced,
              createdAt: movement.createdAt,
            }
          : null;
      setState((prev) => ({
        ...prev,
        products: prev.products.map((p) =>
          p.id === productId ? { ...p, stock: p.stock + delta } : p
        ),
        stockMovements: [...prev.stockMovements, movementWithLink],
        journalVouchers: newVoucher ? [newVoucher, ...prev.journalVouchers] : prev.journalVouchers,
      }));
      notify(
        newVoucher
          ? `موجودی «${product.name}» تعدیل و سند حسابداری ${newVoucher.voucherNumber} صادر شد.`
          : `موجودی «${product.name}» با موفقیت تعدیل شد.`
      );
      return true;
    },
    [state.products, state.journalVouchers, notify]
  );

  const createInvoice = useCallback(
    (
      input: CreateInvoiceInput
    ): { ok: boolean; error?: string; invoice?: Invoice; voucher?: JournalVoucher } => {
      const contact = state.contacts.find((c) => c.id === input.contactId);
      if (!contact) return { ok: false, error: 'طرف‌حساب انتخاب‌شده معتبر نیست.' };
      if (!input.items.length) return { ok: false, error: 'حداقل یک قلم کالا به فاکتور اضافه کنید.' };

      // Aggregate quantities per product to validate stock cleanly on sale (respecting allowNegativeStock)
      if (input.type === 'sale' && !state.settings.allowNegativeStock) {
        const qtyMap = new Map<string, number>();
        for (const row of input.items) {
          qtyMap.set(row.productId, (qtyMap.get(row.productId) ?? 0) + row.quantity);
        }
        for (const [productId, requestedQty] of qtyMap.entries()) {
          const prod = state.products.find((p) => p.id === productId);
          if (!prod) return { ok: false, error: 'کالای انتخابی در انبار یافت نشد.' };
          if (requestedQty <= 0) return { ok: false, error: 'تعداد کالا باید بیشتر از صفر باشد.' };
          if (prod.stock < requestedQty) {
            return {
              ok: false,
              error: `موجودی کالای «${prod.name}» کافی نیست (موجودی فعلی: ${toPersianDigits(prod.stock)} ${prod.unit}).`,
            };
          }
        }
      }

      const invoiceItems: InvoiceItem[] = [];
      let subtotal = 0;
      const seenSerialsInInvoice = new Set<string>();

      for (const row of input.items) {
        const prod = state.products.find((p) => p.id === row.productId);
        if (!prod) return { ok: false, error: 'کالای انتخابی یافت نشد.' };
        if (row.quantity <= 0) return { ok: false, error: 'تعداد کالا باید بزرگتر از صفر باشد.' };

        const cleanedSerials = Array.from(
          new Map(
            (row.serialNumbers ?? [])
              .map((s) => s.trim())
              .filter(Boolean)
              .map((s) => [normalizeVariantToken(s), s])
          ).values()
        );
        const cleanedSize = row.size?.trim() || undefined;
        const cleanedColor = row.color?.trim() || undefined;

        if (cleanedSerials.length > 0) {
          if (cleanedSerials.length !== row.quantity) {
            return {
              ok: false,
              error: `تعداد شماره سریال‌های «${prod.name}» (${toPersianDigits(cleanedSerials.length)}) باید با تعداد کالا (${toPersianDigits(row.quantity)}) برابر باشد.`,
            };
          }
          for (const ser of cleanedSerials) {
            const norm = normalizeVariantToken(ser);
            const invoiceSerKey = `${prod.id}::${norm}`;
            if (seenSerialsInInvoice.has(invoiceSerKey)) {
              return {
                ok: false,
                error: `شماره سریال «${ser}» برای کالای «${prod.name}» تکراری در این فاکتور وارد شده است.`,
              };
            }
            seenSerialsInInvoice.add(invoiceSerKey);

            const existingRec = (prod.serialNumbers ?? []).find(
              (r) => normalizeVariantToken(r.serial) === norm
            );
            if (input.type === 'sale' && existingRec?.status === 'sold') {
              return {
                ok: false,
                error: `شماره سریال «${ser}» برای کالای «${prod.name}» قبلاً فروخته شده است.`,
              };
            }
            if (input.type === 'purchase' && existingRec?.status === 'in_stock') {
              return {
                ok: false,
                error: `شماره سریال «${ser}» برای کالای «${prod.name}» هم‌اکنون در انبار موجود است.`,
              };
            }
          }
        }

        const rawLine = row.quantity * row.unitPrice;
        const lineDiscount = Math.min(Math.max(0, row.lineDiscount), rawLine);
        const lineTotal = rawLine - lineDiscount;
        subtotal += lineTotal;

        invoiceItems.push({
          productId: prod.id,
          productName: prod.name,
          sku: prod.sku,
          unit: prod.unit,
          quantity: row.quantity,
          unitPrice: row.unitPrice,
          unitCost: input.type === 'sale' ? prod.purchasePrice : row.unitPrice,
          lineDiscount,
          lineTotal,
          serialNumbers: cleanedSerials.length > 0 ? cleanedSerials : undefined,
          size: cleanedSize,
          color: cleanedColor,
          consumerPrice: row.consumerPrice && row.consumerPrice > 0 ? Math.round(row.consumerPrice) : undefined,
          salePrice: row.salePrice && row.salePrice > 0 ? Math.round(row.salePrice) : undefined,
          priceBatchId: row.priceBatchId || undefined,
          priceBatchLabel: row.priceBatchLabel?.trim() || undefined,
          priceBatchVerified: row.priceBatchVerified || undefined,
        });
      }

      const discount = Math.min(Math.max(0, input.discount), subtotal);
      const afterDiscount = subtotal - discount;
      const taxAmount = Math.round((afterDiscount * input.taxPercent) / 100);
      const serviceFee = Math.max(0, Math.round(input.serviceFee ?? 0));
      const hourlyFee = Math.max(0, Math.round(input.hourlyFee ?? 0));
      const packagingFee = Math.max(0, Math.round(input.packagingFee ?? 0));
      const deliveryFee = Math.max(0, Math.round(input.deliveryFee ?? 0));
      const totalAmount =
        afterDiscount + taxAmount + serviceFee + hourlyFee + packagingFee + deliveryFee;

      // Normalize settlement lines (supports both split multi-account and single-method calls)
      let normalizedSettlements: InvoiceSettlementLine[] = [];
      if (input.settlementLines && input.settlementLines.length > 0) {
        let cap = totalAmount;
        normalizedSettlements = input.settlementLines
          .filter((s) => s.amount > 0)
          .map((s) => {
            const amt = Math.min(Math.max(0, Math.round(s.amount)), cap);
            cap -= amt;
            const resolvedAccount = s.financialAccountId
              ? state.financialAccounts.find((a) => a.id === s.financialAccountId)
              : getDefaultAccountForMethod(s.method, state.financialAccounts);
            return {
              ...s,
              amount: amt,
              financialAccountId: resolvedAccount?.id ?? s.financialAccountId,
              financialAccountName: resolvedAccount?.name ?? s.financialAccountName,
            };
          })
          .filter((s) => s.amount > 0);
      } else if (input.paidAmount > 0) {
        const capped = Math.min(Math.max(0, Math.round(input.paidAmount)), totalAmount);
        const resolvedAccount = input.financialAccountId
          ? state.financialAccounts.find((a) => a.id === input.financialAccountId)
          : getDefaultAccountForMethod(input.paymentMethod, state.financialAccounts);
        normalizedSettlements = [
          {
            id: generateId('sl'),
            method: input.paymentMethod,
            amount: capped,
            financialAccountId: resolvedAccount?.id,
            financialAccountName: resolvedAccount?.name ?? input.financialAccountName,
          },
        ];
      }

      const paidAmount = normalizedSettlements.reduce((sum, s) => sum + s.amount, 0);
      const primarySettlement = normalizedSettlements[0];

      const prefix =
        input.type === 'sale'
          ? state.settings.salesPrefix?.trim() || 'ف-۱۴۰۵'
          : state.settings.purchasePrefix?.trim() || 'خ-۱۴۰۵';
      const counterKey = input.type === 'sale' ? 'sale_invoice' : 'purchase_invoice';
      const allocatedInv = allocateNextDocumentNumber(state, counterKey, prefix);
      const invoiceNumber = allocatedInv.number;
      const nowIso = new Date().toISOString();
      const invoiceId = generateId(input.type === 'sale' ? 'inv-s' : 'inv-p');

      // Generate balanced double-entry accounting journal voucher atomically
      const voucherId = generateId('jv');
      const voucherNumber = getNextJournalVoucherNumber(state.journalVouchers);
      const journalBuilt = buildInvoiceJournalLines({
        invoiceType: input.type,
        invoiceNumber,
        contactName: contact.name,
        subtotal,
        discount,
        taxPercent: input.taxPercent,
        taxAmount,
        serviceFee,
        hourlyFee,
        packagingFee,
        deliveryFee,
        settlementLines: normalizedSettlements,
        financialAccounts: state.financialAccounts,
      });

      const qaInvoiceSuffix =
        input.notes?.trim() && /(?:عملیات تست|QA-\d{6})/i.test(input.notes)
          ? ` — ${input.notes.trim()}`
          : '';
      const voucher: JournalVoucher = {
        id: voucherId,
        voucherNumber,
        date: input.date,
        source: input.type === 'sale' ? 'sale_invoice' : 'purchase_invoice',
        linkedInvoiceId: invoiceId,
        linkedInvoiceNumber: invoiceNumber,
        contactId: contact.id,
        contactName: contact.name,
        description:
          (input.type === 'sale'
            ? `سند اتوماتیک فاکتور فروش ${invoiceNumber} — ${contact.name}`
            : `سند اتوماتیک فاکتور خرید ${invoiceNumber} — ${contact.name}`) + qaInvoiceSuffix,
        lines: journalBuilt.lines,
        totalDebit: journalBuilt.totalDebit,
        totalCredit: journalBuilt.totalCredit,
        isBalanced: journalBuilt.isBalanced,
        createdAt: nowIso,
      };

      const invoice: Invoice = {
        id: invoiceId,
        invoiceNumber,
        type: input.type,
        date: input.date,
        contactId: contact.id,
        contactName: contact.name,
        items: invoiceItems,
        subtotal,
        discount,
        taxPercent: input.taxPercent,
        taxAmount,
        serviceFee: serviceFee > 0 ? serviceFee : undefined,
        hourlyFee: hourlyFee > 0 ? hourlyFee : undefined,
        packagingFee: packagingFee > 0 ? packagingFee : undefined,
        deliveryFee: deliveryFee > 0 ? deliveryFee : undefined,
        guestCount: input.guestCount,
        waiterName: input.waiterName?.trim() || undefined,
        pickupNumber: input.pickupNumber?.trim() || undefined,
        totalAmount,
        paidAmount,
        cashReceived: input.cashReceived,
        changeAmount: input.changeAmount,
        paymentMethod: primarySettlement?.method,
        financialAccountId: primarySettlement?.financialAccountId,
        financialAccountName:
          normalizedSettlements.length > 1
            ? 'چندحسابی / ترکیبی'
            : primarySettlement?.financialAccountName,
        settlementLines: normalizedSettlements.length > 0 ? normalizedSettlements : undefined,
        journalVoucherId: voucher.id,
        journalVoucherNumber: voucher.voucherNumber,
        inventoryVoucherId: `iv-auto-${invoiceId}`,
        inventoryVoucherNumber: `${input.type === 'purchase' ? 'ر' : 'ح'}-${invoiceNumber}`,
        screenMode: input.screenMode,
        orderType: input.orderType,
        tableNumber: input.tableNumber,
        ...(() => {
          if (input.cashierId) {
            return { cashierId: input.cashierId, cashierName: input.cashierName };
          }
          const sess = loadActiveSession();
          const activeUser = sess ? state.users.find((u) => u.id === sess.userId) : undefined;
          return activeUser
            ? { cashierId: activeUser.id, cashierName: activeUser.fullName }
            : {};
        })(),
        notes: input.notes?.trim() || undefined,
        attachments: input.attachments && input.attachments.length > 0 ? input.attachments : undefined,
        createdAt: nowIso,
      };
      const operatorName =
        invoice.cashierName ||
        (() => {
          const sess = loadActiveSession();
          return sess ? state.users.find((u) => u.id === sess.userId)?.fullName : undefined;
        })() ||
        'کاربر سیستم';
      const createdAudit = buildInvoiceCreatedLog(invoice, operatorName);
      invoice.auditHistory = [createdAudit];

      const newMovements: StockMovement[] = invoiceItems.map((item) => {
        const variantSummary = formatInvoiceItemVariants(item);
        const baseNote =
          input.type === 'sale'
            ? `فروش به ${contact.name}`
            : `خرید از ${contact.name}`;
        return {
          id: generateId('sm'),
          date: input.date,
          productId: item.productId,
          productName: item.productName,
          type: input.type === 'sale' ? 'sale' : 'purchase',
          quantityDelta: input.type === 'sale' ? -item.quantity : item.quantity,
          unitPrice: item.unitPrice,
          referenceNumber: invoiceNumber,
          sourceDocumentId: invoiceId,
          sourceDocumentType: 'invoice',
          serialNumbers: item.serialNumbers,
          size: item.size,
          color: item.color,
          note: variantSummary ? `${baseNote} (${variantSummary})` : baseNote,
          createdAt: nowIso,
        };
      });

      // Create one treasury transaction per paid settlement line
      const txType: TransactionType = input.type === 'sale' ? 'receipt' : 'payment';
      const existingTxCount = state.transactions.filter((t) => t.type === txType).length;
      const txPrefix = txType === 'receipt' ? 'د' : 'پ';
      const txBase = txType === 'receipt' ? 2001 : 1001;
      const linkedTransactions: Transaction[] = normalizedSettlements.map((st, idx) => ({
        id: generateId('tx'),
        voucherNumber: `${txPrefix}-${toPersianDigits(txBase + existingTxCount + idx)}`,
        type: txType,
        date: input.date,
        contactId: contact.id,
        contactName: contact.name,
        amount: st.amount,
        method: st.method,
        fund: resolveFund(st.method),
        financialAccountId: st.financialAccountId,
        financialAccountName: st.financialAccountName,
        referenceNumber: st.referenceNumber,
        dueDate: st.dueDate,
        linkedInvoiceId: invoice.id,
        linkedInvoiceNumber: invoiceNumber,
        journalVoucherId: voucher.id,
        journalVoucherNumber: voucher.voucherNumber,
        description:
          (st.method === 'barter'
            ? `تسویه تهاتری بابت فاکتور ${invoiceNumber}`
            : paidAmount === totalAmount && normalizedSettlements.length === 1
              ? `تسویه کامل فاکتور ${invoiceNumber}${st.financialAccountName ? ` (${st.financialAccountName})` : ''}`
              : `پرداخت بخشی از فاکتور ${invoiceNumber}${st.financialAccountName ? ` (${st.financialAccountName})` : ''}`) + qaInvoiceSuffix,
        createdAt: nowIso,
      }));

      setState((prev) => {
        const qtyDeltaByProduct = new Map<string, number>();
        const latestPurchasePrice = new Map<string, number>();
        const itemsByProduct = new Map<string, InvoiceItem[]>();
        for (const item of invoiceItems) {
          const delta = input.type === 'sale' ? -item.quantity : item.quantity;
          qtyDeltaByProduct.set(item.productId, (qtyDeltaByProduct.get(item.productId) ?? 0) + delta);
          if (input.type === 'purchase') {
            latestPurchasePrice.set(item.productId, item.unitPrice);
          }
          const arr = itemsByProduct.get(item.productId) ?? [];
          arr.push(item);
          itemsByProduct.set(item.productId, arr);
        }

        const updatedProducts = prev.products.map((prod) => {
          const delta = qtyDeltaByProduct.get(prod.id);
          if (delta === undefined) return prod;
          const itemsForProd = itemsByProduct.get(prod.id) ?? [];
          const variantPatch = applyInvoiceItemsToProductVariants(
            prod,
            input.type,
            itemsForProd,
            {
              invoiceNumber,
              date: input.date,
              contactName: contact.name,
            }
          );
          const batchPatch = applyInvoiceItemsToPriceBatches(
            prod,
            input.type,
            itemsForProd,
            {
              invoiceNumber,
              date: input.date,
            }
          );
          return {
            ...prod,
            stock: prod.stock + delta,
            purchasePrice: latestPurchasePrice.get(prod.id) ?? prod.purchasePrice,
            ...variantPatch,
            ...batchPatch,
          };
        });

        const nextCounters = ensureDocumentCounters({
          ...prev,
          documentCounters: {
            ...(prev.documentCounters ?? {}),
            [counterKey]: Math.max(
              prev.documentCounters?.[counterKey] ?? 0,
              allocatedInv.nextCounters[counterKey]
            ),
          },
        });

        const defaultWh = state.warehouses[0];
        const autoInvVoucher: InventoryVoucher = {
          id: `iv-auto-${invoiceId}`,
          voucherNumber: `${input.type === 'purchase' ? 'ر' : 'ح'}-${invoiceNumber}`,
          kind: input.type === 'purchase' ? 'receipt' : 'issue',
          date: input.date,
          branchId: defaultWh?.branchId,
          warehouseId: defaultWh?.id ?? 'wh-main',
          warehouseName: defaultWh?.name ?? 'انبار مرکزی',
          items: invoiceItems.map((it) => ({
            productId: it.productId,
            productName: it.productName,
            sku: it.sku,
            unit: it.unit,
            quantity: it.quantity,
            unitCost: it.unitPrice,
            lineValue: it.lineTotal,
            serialNumbers: it.serialNumbers,
            size: it.size,
            color: it.color,
          })),
          totalValue: subtotal - discount,
          valuationMethod: state.settings.inventoryConfig?.valuationMethod ?? 'weighted_avg',
          reference: invoiceNumber,
          journalVoucherId: voucher.id,
          journalVoucherNumber: voucher.voucherNumber,
          notes:
            (input.type === 'purchase'
              ? `رسید اتوماتیک انبار بابت فاکتور خرید ${invoiceNumber} — ${contact.name}`
              : `حواله اتوماتیک انبار بابت فاکتور فروش ${invoiceNumber} — ${contact.name}`) +
            qaInvoiceSuffix,
          createdBy: getOperatorName(),
          createdAt: nowIso,
        };

        const activityEntry = buildUserActivityEntry({
          action: 'create',
          module: input.type === 'sale' ? 'sales' : 'purchases',
          entityId: invoice.id,
          entityRef: invoiceNumber,
          summary: `${input.type === 'sale' ? 'صدور فاکتور فروش' : 'ثبت فاکتور خرید'} ${invoiceNumber} — ${contact.name} (سند ${voucherNumber} / ${input.type === 'purchase' ? 'رسید' : 'حواله'} ${autoInvVoucher.voucherNumber})`,
          diffs: [
            { field: 'totalAmount', label: 'مبلغ کل', before: '—', after: `${toPersianDigits(totalAmount)} تومان` },
            { field: 'taxAmount', label: `مالیات بر ارزش افزوده (${input.taxPercent}٪)`, before: '—', after: `${toPersianDigits(taxAmount)} تومان` },
            { field: 'paidAmount', label: 'مبلغ تسویه‌شده', before: '—', after: `${toPersianDigits(paidAmount)} تومان` },
          ],
        });

        return {
          ...prev,
          products: updatedProducts,
          invoices: [invoice, ...prev.invoices],
          inventoryVouchers: [autoInvVoucher, ...(prev.inventoryVouchers ?? [])],
          stockMovements: [...prev.stockMovements, ...newMovements],
          transactions: [...linkedTransactions, ...prev.transactions],
          journalVouchers: [voucher, ...prev.journalVouchers],
          invoiceAuditLogs: [createdAudit, ...(prev.invoiceAuditLogs ?? [])].slice(0, 500),
          userActivityLogs: [activityEntry, ...(prev.userActivityLogs ?? [])].slice(0, 500),
          documentCounters: nextCounters,
        };
      });

      notify(
        `${input.type === 'sale' ? 'فاکتور فروش' : 'فاکتور خرید'} ${invoiceNumber}، سند حسابداری ${voucherNumber} و ${input.type === 'purchase' ? 'رسید' : 'حواله'} انبار با موفقیت صادر شد.`
      );
      return { ok: true, invoice, voucher };
    },
    [
      state.contacts,
      state.products,
      state.invoices,
      state.inventoryVouchers,
      state.warehouseTransfers,
      state.documentCounters,
      state.transactions,
      state.financialAccounts,
      state.journalVouchers.length,
      state.settings,
      notify,
    ]
  );

  const updateInvoice = useCallback(
    (
      id: string,
      input: CreateInvoiceInput
    ): {
      ok: boolean;
      error?: string;
      invoice?: Invoice;
      changeLog?: InvoiceChangeLogEntry | null;
    } => {
      const existing = state.invoices.find((inv) => inv.id === id);
      if (!existing) return { ok: false, error: 'فاکتور مورد نظر یافت نشد.' };
      const contact = state.contacts.find((c) => c.id === input.contactId);
      if (!contact) return { ok: false, error: 'طرف‌حساب انتخاب‌شده یافت نشد.' };
      if (input.items.length === 0) {
        return { ok: false, error: 'حداقل یک قلم کالا در فاکتور لازم است.' };
      }

      const nowIso = new Date().toISOString();
      const productMap = new Map(state.products.map((p) => [p.id, p]));
      const invoiceItems: InvoiceItem[] = [];
      let subtotal = 0;

      for (const raw of input.items) {
        const prod = productMap.get(raw.productId);
        if (!prod) continue;
        if (raw.quantity <= 0) return { ok: false, error: `تعداد کالای «${prod.name}» باید مثبت باشد.` };
        const cleanDiscount = Math.max(0, Math.min(raw.lineDiscount, raw.unitPrice * raw.quantity));
        const lineTotal = Math.round(raw.unitPrice * raw.quantity - cleanDiscount);
        subtotal += lineTotal;
        invoiceItems.push({
          productId: prod.id,
          productName: prod.name,
          sku: prod.sku,
          unit: prod.unit,
          quantity: raw.quantity,
          unitPrice: Math.round(raw.unitPrice),
          unitCost: prod.purchasePrice,
          lineDiscount: Math.round(cleanDiscount),
          lineTotal,
          serialNumbers: raw.serialNumbers?.length ? raw.serialNumbers : undefined,
          size: normalizeVariantToken(raw.size) || undefined,
          color: normalizeVariantToken(raw.color) || undefined,
          consumerPrice: raw.consumerPrice && raw.consumerPrice > 0 ? Math.round(raw.consumerPrice) : undefined,
          salePrice: raw.salePrice && raw.salePrice > 0 ? Math.round(raw.salePrice) : undefined,
          priceBatchId: raw.priceBatchId || undefined,
          priceBatchLabel: raw.priceBatchLabel?.trim() || undefined,
          priceBatchVerified: raw.priceBatchVerified || undefined,
        });
      }

      if (invoiceItems.length === 0) return { ok: false, error: 'هیچ قلم کالای معتبری یافت نشد.' };

      const discount = Math.max(0, Math.min(Math.round(input.discount), subtotal));
      const taxableBase = Math.max(0, subtotal - discount);
      const taxAmount = Math.round((taxableBase * Math.max(0, input.taxPercent)) / 100);
      const serviceFee = Math.max(0, Math.round(input.serviceFee ?? 0));
      const hourlyFee = Math.max(0, Math.round(input.hourlyFee ?? 0));
      const packagingFee = Math.max(0, Math.round(input.packagingFee ?? 0));
      const deliveryFee = Math.max(0, Math.round(input.deliveryFee ?? 0));
      const totalAmount = taxableBase + taxAmount + serviceFee + hourlyFee + packagingFee + deliveryFee;

      const normalizedSettlements: InvoiceSettlementLine[] = (input.settlementLines ?? [])
        .filter((l) => l.amount > 0)
        .map((l) => ({ ...l, amount: Math.round(l.amount) }));
      const paidAmount =
        normalizedSettlements.length > 0
          ? Math.min(
              totalAmount,
              normalizedSettlements.reduce((s, l) => s + l.amount, 0)
            )
          : Math.min(totalAmount, Math.max(0, Math.round(input.paidAmount)));

      const primarySettlement = normalizedSettlements[0];
      const sess = loadActiveSession();
      const operatorName =
        (sess ? state.users.find((u) => u.id === sess.userId)?.fullName : undefined) ||
        existing.cashierName ||
        'کاربر سیستم';

      const updated: Invoice = {
        ...existing,
        date: input.date,
        contactId: contact.id,
        contactName: contact.name,
        items: invoiceItems,
        subtotal,
        discount,
        taxPercent: input.taxPercent,
        taxAmount,
        serviceFee: serviceFee > 0 ? serviceFee : undefined,
        hourlyFee: hourlyFee > 0 ? hourlyFee : undefined,
        packagingFee: packagingFee > 0 ? packagingFee : undefined,
        deliveryFee: deliveryFee > 0 ? deliveryFee : undefined,
        totalAmount,
        paidAmount,
        paymentMethod: primarySettlement?.method ?? input.paymentMethod,
        financialAccountId: primarySettlement?.financialAccountId ?? input.financialAccountId,
        financialAccountName:
          normalizedSettlements.length > 1
            ? 'چندحسابی / ترکیبی'
            : primarySettlement?.financialAccountName ?? input.financialAccountName,
        settlementLines:
          normalizedSettlements.length > 0 ? normalizedSettlements : existing.settlementLines,
        notes: input.notes?.trim() || undefined,
        attachments: input.attachments !== undefined ? input.attachments : existing.attachments,
        updatedAt: nowIso,
      };

      const changeLog = buildInvoiceUpdatedLog(existing, updated, operatorName);
      updated.auditHistory = changeLog
        ? [changeLog, ...(existing.auditHistory ?? [])]
        : existing.auditHistory ?? [];

      const journalBuilt = buildInvoiceJournalLines({
        invoiceType: updated.type,
        invoiceNumber: updated.invoiceNumber,
        contactName: contact.name,
        subtotal,
        discount,
        taxPercent: input.taxPercent,
        taxAmount,
        serviceFee,
        hourlyFee,
        packagingFee,
        deliveryFee,
        settlementLines: updated.settlementLines ?? [],
        financialAccounts: state.financialAccounts,
      });

      setState((prev) => {
        // Reverse previous invoice stock/variants, then apply updated invoice
        const deltaMap = new Map<string, number>();
        const oldByProd = new Map<string, InvoiceItem[]>();
        const newByProd = new Map<string, InvoiceItem[]>();
        for (const it of existing.items) {
          const rev = existing.type === 'sale' ? it.quantity : -it.quantity;
          deltaMap.set(it.productId, (deltaMap.get(it.productId) ?? 0) + rev);
          const arr = oldByProd.get(it.productId) ?? [];
          arr.push(it);
          oldByProd.set(it.productId, arr);
        }
        for (const it of updated.items) {
          const app = updated.type === 'sale' ? -it.quantity : it.quantity;
          deltaMap.set(it.productId, (deltaMap.get(it.productId) ?? 0) + app);
          const arr = newByProd.get(it.productId) ?? [];
          arr.push(it);
          newByProd.set(it.productId, arr);
        }

        const updatedProducts = prev.products.map((prod) => {
          const delta = deltaMap.get(prod.id);
          if (delta === undefined) return prod;
          let patched = prod;
          const oldItems = oldByProd.get(prod.id);
          if (oldItems?.length) {
            patched = {
              ...patched,
              ...reverseInvoiceItemsFromProductVariants(
                patched,
                existing.type,
                existing.invoiceNumber,
                oldItems
              ),
              ...reverseInvoiceItemsFromPriceBatches(
                patched,
                existing.type,
                existing.invoiceNumber,
                oldItems
              ),
            };
          }
          const newItems = newByProd.get(prod.id);
          if (newItems?.length) {
            patched = {
              ...patched,
              ...applyInvoiceItemsToProductVariants(patched, updated.type, newItems, {
                invoiceNumber: updated.invoiceNumber,
                date: updated.date,
                contactName: contact.name,
              }),
              ...applyInvoiceItemsToPriceBatches(patched, updated.type, newItems, {
                invoiceNumber: updated.invoiceNumber,
                date: updated.date,
              }),
            };
          }
          return {
            ...patched,
            stock: patched.stock + delta,
          };
        });

        const nextMovements: StockMovement[] = updated.items.map((item) => {
          const vSum = formatInvoiceItemVariants(item);
          return {
            id: generateId('sm'),
            date: updated.date,
            productId: item.productId,
            productName: item.productName,
            type: updated.type === 'sale' ? 'sale' : 'purchase',
            quantityDelta: updated.type === 'sale' ? -item.quantity : item.quantity,
            unitPrice: item.unitPrice,
            referenceNumber: updated.invoiceNumber,
            sourceDocumentId: updated.id,
            sourceDocumentType: 'invoice',
            serialNumbers: item.serialNumbers,
            size: item.size,
            color: item.color,
            note: `ویرایش ${updated.type === 'sale' ? 'فروش به' : 'خرید از'} ${contact.name}${vSum ? ` (${vSum})` : ''}`,
            createdAt: nowIso,
          };
        });

        const nextVouchers = prev.journalVouchers.map((jv) =>
          jv.linkedInvoiceId === updated.id
            ? {
                ...jv,
                date: updated.date,
                contactId: contact.id,
                contactName: contact.name,
                lines: journalBuilt.lines,
                totalDebit: journalBuilt.totalDebit,
                totalCredit: journalBuilt.totalCredit,
                isBalanced: journalBuilt.isBalanced,
              }
            : jv
        );

        const dupInvoiceNums = new Set(findDuplicateValues(prev.invoices.map((i) => i.invoiceNumber)));
        const isExistingNumDup = dupInvoiceNums.has(toLatinDigits(existing.invoiceNumber.trim()));

        const activityEntry = changeLog
          ? buildUserActivityEntry({
              action: 'update',
              module: updated.type === 'sale' ? 'sales' : 'purchases',
              entityId: updated.id,
              entityRef: updated.invoiceNumber,
              summary: `ویرایش ${updated.type === 'sale' ? 'فاکتور فروش' : 'فاکتور خرید'} ${updated.invoiceNumber} — ${contact.name}`,
              diffs: changeLog.diffs,
            })
          : null;

        return {
          ...prev,
          products: updatedProducts,
          invoices: prev.invoices.map((inv) => (inv.id === id ? updated : inv)),
          stockMovements: [
            ...prev.stockMovements.filter(
              (m) => !isMovementLinkedToDocument(m, existing.id, existing.invoiceNumber, isExistingNumDup)
            ),
            ...nextMovements,
          ],
          journalVouchers: nextVouchers,
          invoiceAuditLogs: changeLog
            ? [changeLog, ...(prev.invoiceAuditLogs ?? [])].slice(0, 500)
            : prev.invoiceAuditLogs ?? [],
          userActivityLogs: activityEntry
            ? [activityEntry, ...(prev.userActivityLogs ?? [])].slice(0, 500)
            : prev.userActivityLogs,
        };
      });

      notify(
        changeLog
          ? `فاکتور ${updated.invoiceNumber} ویرایش و ${toPersianDigits(changeLog.diffs.length)} تغییر در لاگ ثبت شد.`
          : `فاکتور ${updated.invoiceNumber} بدون تغییر جدید ذخیره شد.`
      );
      return { ok: true, invoice: updated, changeLog };
    },
    [state.invoices, state.contacts, state.products, state.financialAccounts, state.users, buildUserActivityEntry, notify]
  );

  const updateInvoiceAttachments = useCallback(
    (id: string, attachments: DocumentAttachment[]) => {
      const existing = state.invoices.find((inv) => inv.id === id);
      if (!existing) return;
      const sess = loadActiveSession();
      const operatorName =
        (sess ? state.users.find((u) => u.id === sess.userId)?.fullName : undefined) ||
        'کاربر سیستم';
      const updated: Invoice = {
        ...existing,
        attachments: attachments.length > 0 ? attachments : undefined,
        updatedAt: new Date().toISOString(),
      };
      const log = buildInvoiceUpdatedLog(existing, updated, operatorName);
      if (log) updated.auditHistory = [log, ...(existing.auditHistory ?? [])];

      setState((prev) => ({
        ...prev,
        invoices: prev.invoices.map((inv) => (inv.id === id ? updated : inv)),
        invoiceAuditLogs: log
          ? [log, ...(prev.invoiceAuditLogs ?? [])].slice(0, 500)
          : prev.invoiceAuditLogs ?? [],
      }));
      notify('پیوست‌های فاکتور به‌روزرسانی شد.');
    },
    [state.invoices, state.users, notify]
  );

  const deleteInvoice = useCallback(
    (id: string): { ok: boolean; error?: string } => {
      const target = state.invoices.find((inv) => inv.id === id);
      if (!target) return { ok: false, error: 'فاکتور مورد نظر یافت نشد.' };

      const plan = computeInvoiceDeleteStockPlan({
        invoice: target,
        products: state.products,
        allowNegativeStock: Boolean(state.settings.allowNegativeStock),
      });
      if (!plan.ok) {
        notify(plan.error, 'error');
        return { ok: false, error: plan.error };
      }

      if (!isApprovalBypassRef.current) {
        enqueuePendingDeletion({
          entityType: 'invoice',
          entityId: id,
          entityLabel: `${target.type === 'sale' ? 'فاکتور فروش' : 'فاکتور خرید'} ${target.invoiceNumber}`,
          summary: `${target.contactName} — مبلغ کل: ${toPersianDigits(target.totalAmount.toLocaleString('en-US'))} تومان`,
          snapshot: {
            شماره: target.invoiceNumber,
            طرف‌حساب: target.contactName,
            تاریخ: target.date,
            مبلغ: target.totalAmount,
          },
        });
        return { ok: true };
      }

      const sess = loadActiveSession();
      const operatorName =
        (sess ? state.users.find((u) => u.id === sess.userId)?.fullName : undefined) ||
        'کاربر سیستم';
      const deletedLog = buildInvoiceDeletedLog(target, operatorName);

      setState((prev) => {
        const prevPlan = computeInvoiceDeleteStockPlan({
          invoice: target,
          products: prev.products,
          allowNegativeStock: Boolean(prev.settings.allowNegativeStock),
        });
        if (!prevPlan.ok) return prev;

        const updatedProducts = prev.products.map((prod) => {
          const nextStock = prevPlan.nextStockByProduct.get(prod.id);
          if (nextStock === undefined) return prod;
          const itemsForProd = prevPlan.itemsByProduct.get(prod.id) ?? [];
          const variantPatch = reverseInvoiceItemsFromProductVariants(
            prod,
            target.type,
            target.invoiceNumber,
            itemsForProd
          );
          const batchPatch = reverseInvoiceItemsFromPriceBatches(
            prod,
            target.type,
            target.invoiceNumber,
            itemsForProd
          );
          return {
            ...prod,
            stock: nextStock,
            ...variantPatch,
            ...batchPatch,
          };
        });

        const dupInvoiceNums = new Set(findDuplicateValues(prev.invoices.map((i) => i.invoiceNumber)));
        const isTargetNumDup = dupInvoiceNums.has(toLatinDigits(target.invoiceNumber.trim()));

        const activityEntry = buildUserActivityEntry({
          action: 'delete',
          module: target.type === 'sale' ? 'sales' : 'purchases',
          entityId: target.id,
          entityRef: target.invoiceNumber,
          summary: `ابطال و حذف ${target.type === 'sale' ? 'فاکتور فروش' : 'فاکتور خرید'} ${target.invoiceNumber} — ${target.contactName}`,
          diffs: deletedLog.diffs,
        });

        return {
          ...prev,
          products: updatedProducts,
          invoices: prev.invoices.filter((inv) => inv.id !== id),
          inventoryVouchers: (prev.inventoryVouchers ?? []).filter(
            (iv) => iv.id !== target.inventoryVoucherId && iv.reference !== target.invoiceNumber
          ),
          stockMovements: prev.stockMovements.filter(
            (m) => !isMovementLinkedToDocument(m, id, target.invoiceNumber, isTargetNumDup)
          ),
          transactions: prev.transactions.filter((tx) => tx.linkedInvoiceId !== id),
          journalVouchers: prev.journalVouchers.filter((jv) => jv.linkedInvoiceId !== id),
          invoiceAuditLogs: [deletedLog, ...(prev.invoiceAuditLogs ?? [])].slice(0, 500),
          userActivityLogs: [activityEntry, ...(prev.userActivityLogs ?? [])].slice(0, 500),
        };
      });

      notify(`فاکتور ${target.invoiceNumber}، رسید/حواله و سند حسابداری مرتبط با تأیید مدیریت ابطال و حذف نهایی شد.`, 'info');
      return { ok: true };
    },
    [state.invoices, state.products, state.settings.allowNegativeStock, state.users, buildUserActivityEntry, enqueuePendingDeletion, notify]
  );

  // ==================== Sales & Purchase Returns (Invoice / Item level) ====================

  const createInvoiceReturn = useCallback(
    (input: {
      sourceInvoiceId: string;
      date: string;
      mode: 'full' | 'partial';
      items: Array<{ productId: string; quantity: number }>;
      settlementMode: 'credit_account' | 'immediate_refund';
      refundMethod?: PaymentMethod;
      financialAccountId?: string;
      reason?: string;
    }): { ok: boolean; error?: string; invoiceReturn?: InvoiceReturn } => {
      const source = state.invoices.find((inv) => inv.id === input.sourceInvoiceId);
      if (!source) return { ok: false, error: 'فاکتور مرجع یافت نشد.' };

      const priorReturns = (state.invoiceReturns ?? []).filter(
        (r) => r.sourceInvoiceId === source.id
      );
      const returnedQtyByProduct = new Map<string, number>();
      for (const pr of priorReturns) {
        for (const it of pr.items) {
          returnedQtyByProduct.set(
            it.productId,
            (returnedQtyByProduct.get(it.productId) ?? 0) + it.quantity
          );
        }
      }

      const sourceQtyByProduct = new Map<string, { item: InvoiceItem; totalQty: number; lineDiscTotal: number }>();
      for (const it of source.items) {
        const cur = sourceQtyByProduct.get(it.productId);
        if (cur) {
          cur.totalQty += it.quantity;
          cur.lineDiscTotal += it.lineDiscount ?? 0;
        } else {
          sourceQtyByProduct.set(it.productId, {
            item: it,
            totalQty: it.quantity,
            lineDiscTotal: it.lineDiscount ?? 0,
          });
        }
      }

      const rawSelection =
        input.mode === 'full'
          ? Array.from(sourceQtyByProduct.entries()).map(([productId, info]) => ({
              productId,
              quantity: Math.max(0, Number((info.totalQty - (returnedQtyByProduct.get(productId) ?? 0)).toFixed(3))),
            }))
          : input.items;

      const returnItems: InvoiceReturnItem[] = [];
      let subtotal = 0;
      let lineDiscSum = 0;
      for (const sel of rawSelection) {
        if (sel.quantity <= 0) continue;
        const info = sourceQtyByProduct.get(sel.productId);
        if (!info) continue;
        const already = returnedQtyByProduct.get(sel.productId) ?? 0;
        const maxAllowed = Math.max(0, Number((info.totalQty - already).toFixed(3)));
        if (sel.quantity > maxAllowed + 0.0001) {
          return {
            ok: false,
            error: `تعداد برگشتی برای «${info.item.productName}» از مقدار قابل برگشت (${toPersianDigits(maxAllowed)}) بیشتر است.`,
          };
        }
        const unitPrice = info.item.unitPrice;
        const lineGross = Math.round(sel.quantity * unitPrice);
        const proportionalDisc =
          info.totalQty > 0 ? Math.round((info.lineDiscTotal * sel.quantity) / info.totalQty) : 0;
        const lineTotal = Math.max(0, lineGross - proportionalDisc);
        subtotal += lineGross;
        lineDiscSum += proportionalDisc;
        returnItems.push({
          productId: sel.productId,
          productName: info.item.productName,
          sku: info.item.sku,
          unit: info.item.unit,
          quantity: sel.quantity,
          unitPrice,
          lineDiscount: proportionalDisc,
          lineTotal,
        });
      }

      if (returnItems.length === 0) {
        return { ok: false, error: 'هیچ قلم معتبری برای ثبت برگشت انتخاب نشده یا کل فاکتور قبلاً برگشت خورده است.' };
      }

      const ratio = source.subtotal > 0 ? Math.min(1, subtotal / source.subtotal) : 0;
      const headerDiscountShare = Math.round(source.discount * ratio);
      const totalDiscount = Math.min(subtotal, Math.max(lineDiscSum, headerDiscountShare));
      const taxableBase = Math.max(0, subtotal - totalDiscount);
      const taxAmount = Math.round((taxableBase * (source.taxPercent || 0)) / 100);
      const totalAmount = taxableBase + taxAmount;

      const returnType: 'sale_return' | 'purchase_return' =
        source.type === 'sale' ? 'sale_return' : 'purchase_return';
      const returnCount = (state.invoiceReturns ?? []).filter((r) => r.type === returnType).length;
      const returnNumber = `${returnType === 'sale_return' ? 'بف' : 'بخ'}-${toPersianDigits(1001 + returnCount)}`;
      const nowIso = new Date().toISOString();
      const returnId = generateId('ret');

      const voucherId = generateId('jv');
      const voucherNumber = getNextJournalVoucherNumber(state.journalVouchers);
      const builtJournal = buildInvoiceReturnJournalLines({
        returnType,
        returnNumber,
        sourceInvoiceNumber: source.invoiceNumber,
        contactName: source.contactName,
        subtotal,
        discount: totalDiscount,
        taxPercent: source.taxPercent,
        taxAmount,
        settlementMode: input.settlementMode,
        refundMethod: input.refundMethod,
        financialAccountId: input.financialAccountId,
        financialAccounts: state.financialAccounts,
      });

      const voucher: JournalVoucher = {
        id: voucherId,
        voucherNumber,
        date: input.date,
        source: returnType,
        linkedInvoiceId: source.id,
        linkedInvoiceNumber: source.invoiceNumber,
        contactId: source.contactId,
        contactName: source.contactName,
        description: `${returnType === 'sale_return' ? 'سند برگشت از فروش' : 'سند برگشت از خرید'} ${returnNumber} بابت فاکتور ${source.invoiceNumber} — ${source.contactName}`,
        lines: builtJournal.lines,
        totalDebit: builtJournal.totalDebit,
        totalCredit: builtJournal.totalCredit,
        isBalanced: builtJournal.isBalanced,
        createdAt: nowIso,
      };

      const defaultWh = state.warehouses[0];
      const ivKind: InventoryVoucherKind = returnType === 'sale_return' ? 'return_in' : 'return_out';
      const ivId = generateId('iv');
      const ivNumber = `${returnType === 'sale_return' ? 'رب' : 'حب'}-${returnNumber}`;
      const invVoucher: InventoryVoucher = {
        id: ivId,
        voucherNumber: ivNumber,
        kind: ivKind,
        date: input.date,
        branchId: defaultWh?.branchId,
        warehouseId: defaultWh?.id ?? 'wh-main',
        warehouseName: defaultWh?.name ?? 'انبار مرکزی',
        items: returnItems.map((it) => ({
          productId: it.productId,
          productName: it.productName,
          sku: it.sku,
          unit: it.unit,
          quantity: it.quantity,
          unitCost: it.unitPrice,
          lineValue: it.lineTotal,
        })),
        totalValue: taxableBase,
        valuationMethod: state.settings.inventoryConfig?.valuationMethod ?? 'weighted_avg',
        reference: `${source.invoiceNumber} / ${returnNumber}`,
        journalVoucherId: voucher.id,
        journalVoucherNumber: voucher.voucherNumber,
        notes: `${returnType === 'sale_return' ? 'رسید برگشت از فروش' : 'حواله برگشت از خرید'} بابت فاکتور ${source.invoiceNumber}${input.reason ? ` — ${input.reason}` : ''}`,
        createdBy: getOperatorName(),
        createdAt: nowIso,
      };

      let refundTx: Transaction | undefined;
      let resolvedAcct: FinancialAccount | undefined;
      if (input.settlementMode === 'immediate_refund' && input.refundMethod && totalAmount > 0) {
        resolvedAcct = input.financialAccountId
          ? state.financialAccounts.find((a) => a.id === input.financialAccountId)
          : getDefaultAccountForMethod(input.refundMethod, state.financialAccounts);
        refundTx = {
          id: generateId('tx'),
          voucherNumber: `${returnType === 'sale_return' ? 'پ' : 'د'}-${returnNumber}`,
          type: returnType === 'sale_return' ? 'payment' : 'receipt',
          date: input.date,
          contactId: source.contactId,
          contactName: source.contactName,
          amount: totalAmount,
          method: input.refundMethod,
          fund: input.refundMethod === 'cash' ? 'cash_register' : 'bank_account',
          financialAccountId: resolvedAcct?.id,
          financialAccountName: resolvedAcct?.name,
          linkedInvoiceId: source.id,
          linkedInvoiceNumber: source.invoiceNumber,
          journalVoucherId: voucher.id,
          journalVoucherNumber: voucher.voucherNumber,
          description: `${returnType === 'sale_return' ? 'استرداد وجه برگشت از فروش' : 'دریافت وجه برگشت از خرید'} ${returnNumber} (فاکتور ${source.invoiceNumber})`,
          createdAt: nowIso,
        };
      }

      const invoiceReturn: InvoiceReturn = {
        id: returnId,
        returnNumber,
        type: returnType,
        mode: input.mode,
        date: input.date,
        sourceInvoiceId: source.id,
        sourceInvoiceNumber: source.invoiceNumber,
        contactId: source.contactId,
        contactName: source.contactName,
        items: returnItems,
        subtotal,
        discount: totalDiscount,
        taxPercent: source.taxPercent,
        taxAmount,
        totalAmount,
        settlementMode: input.settlementMode,
        refundMethod: input.refundMethod,
        financialAccountId: resolvedAcct?.id,
        financialAccountName: resolvedAcct?.name,
        refundTransactionId: refundTx?.id,
        journalVoucherId: voucher.id,
        journalVoucherNumber: voucher.voucherNumber,
        inventoryVoucherId: invVoucher.id,
        inventoryVoucherNumber: invVoucher.voucherNumber,
        reason: input.reason?.trim() || undefined,
        createdBy: getOperatorName(),
        createdAt: nowIso,
      };

      const newMovements: StockMovement[] = returnItems.map((it) => {
        const delta = returnType === 'sale_return' ? it.quantity : -it.quantity;
        return {
          id: generateId('mv'),
          date: input.date,
          productId: it.productId,
          productName: it.productName,
          type: returnType === 'sale_return' ? 'customer_return' : 'supplier_return',
          quantityDelta: delta,
          unitPrice: it.unitPrice,
          reference: `${returnNumber} (فاکتور ${source.invoiceNumber})`,
          warehouseId: defaultWh?.id,
          note: `${returnType === 'sale_return' ? 'برگشت از فروش' : 'برگشت از خرید'}${input.reason ? ` — ${input.reason}` : ''}`,
          createdAt: nowIso,
        };
      });

      const auditEntry: InvoiceChangeLogEntry = {
        id: generateId('ial'),
        invoiceId: source.id,
        invoiceNumber: source.invoiceNumber,
        invoiceType: source.type,
        action: 'updated',
        changedAt: nowIso,
        changedBy: getOperatorName(),
        summary: `ثبت ${returnType === 'sale_return' ? 'برگشت از فروش' : 'برگشت از خرید'} ${returnNumber} (${input.mode === 'full' ? 'کل فاکتور' : 'گزینشی'})`,
        diffs: [
          {
            field: 'return',
            label: 'مبلغ برگشتی (با مالیات)',
            before: '۰ تومان',
            after: `${toPersianDigits(totalAmount)} تومان`,
          },
          {
            field: 'voucher',
            label: 'سند حسابداری و انبار',
            before: '—',
            after: `سند ${voucherNumber} / ${invVoucher.voucherNumber}`,
          },
        ],
      };

      const activityEntry = buildUserActivityEntry({
        action: 'return',
        module: 'returns',
        entityId: returnId,
        entityRef: returnNumber,
        summary: `${returnType === 'sale_return' ? 'برگشت از فروش' : 'برگشت از خرید'} ${returnNumber} بابت فاکتور ${source.invoiceNumber} — ${source.contactName}`,
        diffs: auditEntry.diffs,
      });

      setState((prev) => {
        const deltaMap = new Map<string, number>();
        for (const it of returnItems) {
          const d = returnType === 'sale_return' ? it.quantity : -it.quantity;
          deltaMap.set(it.productId, (deltaMap.get(it.productId) ?? 0) + d);
        }
        const updatedProducts = prev.products.map((p) => {
          const d = deltaMap.get(p.id);
          return d === undefined ? p : { ...p, stock: Number((p.stock + d).toFixed(3)) };
        });

        const updatedInvoices = prev.invoices.map((inv) =>
          inv.id === source.id
            ? {
                ...inv,
                auditHistory: [auditEntry, ...(inv.auditHistory ?? [])],
                updatedAt: nowIso,
              }
            : inv
        );

        return {
          ...prev,
          products: updatedProducts,
          invoices: updatedInvoices,
          invoiceReturns: [invoiceReturn, ...(prev.invoiceReturns ?? [])],
          inventoryVouchers: [invVoucher, ...(prev.inventoryVouchers ?? [])],
          journalVouchers: [voucher, ...prev.journalVouchers],
          transactions: refundTx ? [refundTx, ...prev.transactions] : prev.transactions,
          stockMovements: [...prev.stockMovements, ...newMovements],
          invoiceAuditLogs: [auditEntry, ...(prev.invoiceAuditLogs ?? [])].slice(0, 500),
          userActivityLogs: [activityEntry, ...(prev.userActivityLogs ?? [])].slice(0, 500),
        };
      });

      notify(
        `${returnType === 'sale_return' ? 'برگشت از فروش' : 'برگشت از خرید'} ${returnNumber} بابت فاکتور ${source.invoiceNumber} همراه با سند حسابداری و ${returnType === 'sale_return' ? 'رسید' : 'حواله'} انبار ثبت شد.`
      );
      return { ok: true, invoiceReturn };
    },
    [
      state.invoices,
      state.invoiceReturns,
      state.journalVouchers,
      state.financialAccounts,
      state.warehouses,
      state.settings.inventoryConfig,
      buildUserActivityEntry,
      getOperatorName,
      notify,
    ]
  );

  // ==================== Secondary / Tax Database Actions ====================

  const switchToDatabase = useCallback(
    (id: string): { ok: boolean; error?: string } => {
      if (id === 'main') {
        const storage = typeof window !== 'undefined' ? window.localStorage : null;
        const loaded = loadRawStoreStateSafely(storage, STORAGE_KEY);
        const nextMain =
          loaded.status === 'ok' ? hydrateParsedStoreState(loaded.parsed) : createSeedData();
        setActiveDbId('main');
        activeDbIdRef.current = 'main';
        setActiveDbIdState('main');
        skipNextSqlDiffRef.current = true;
        prevFingerprintsRef.current = buildFingerprints(nextMain);
        prevSqlFpRef.current = buildSqlFingerprints(nextMain);
        setState(nextMain);
        notify('به بانک اطلاعاتی اصلی بازگشتید.', 'info');
        return { ok: true };
      }
      const secState = loadSecondaryDbState(id);
      if (!secState) {
        return { ok: false, error: 'بانک دوم انتخاب‌شده یافت نشد یا خراب است.' };
      }
      const hydrated = hydrateParsedStoreState(secState);
      setActiveDbId(id);
      activeDbIdRef.current = id;
      setActiveDbIdState(id);
      skipNextSqlDiffRef.current = true;
      prevFingerprintsRef.current = buildFingerprints(hydrated);
      prevSqlFpRef.current = buildSqlFingerprints(hydrated);
      setState(hydrated);
      const meta = listSecondaryDatabases().find((m) => m.id === id);
      notify(`بانک دوم «${meta?.name ?? id}» فعال شد. تغییرات هیچ اثری روی بانک اصلی ندارد.`, 'info');
      return { ok: true };
    },
    [notify]
  );

  const createSecondaryDb = useCallback(
    (params: {
      name: string;
      description?: string;
      purpose?: 'tax' | 'audit' | 'sandbox';
      mode: 'full_clone' | 'structure_only';
    }): SecondaryDbMeta => {
      const sourceState =
        activeDbIdRef.current === 'main'
          ? stateRef.current
          : (() => {
              const storage = typeof window !== 'undefined' ? window.localStorage : null;
              const loaded = loadRawStoreStateSafely(storage, STORAGE_KEY);
              return loaded.status === 'ok' ? hydrateParsedStoreState(loaded.parsed) : stateRef.current;
            })();
      const meta = createSecondaryDatabase({
        ...params,
        sourceState,
        createdBy: getOperatorName(),
      });
      setSecondaryDbs(listSecondaryDatabases());
      notify(`بانک دوم «${meta.name}» با موفقیت ایجاد شد.`);
      return meta;
    },
    [getOperatorName, notify]
  );

  const deleteSecondaryDb = useCallback(
    (id: string) => {
      if (!isApprovalBypassRef.current) {
        const meta = secondaryDbs.find((d) => d.id === id);
        enqueuePendingDeletion({
          entityType: 'secondary_db',
          entityId: id,
          entityLabel: meta ? `بانک دوم: ${meta.name}` : `بانک دوم (${id})`,
          summary: meta?.description || 'حذف کامل بانک اطلاعاتی دوم (بانک اصلی دست‌نخورده است)',
        });
        return;
      }
      const wasActive = activeDbIdRef.current === id;
      deleteSecondaryDatabase(id);
      setSecondaryDbs(listSecondaryDatabases());
      if (wasActive) {
        switchToDatabase('main');
      }
      notify('بانک دوم با تأیید مدیریت حذف نهایی شد. بانک اطلاعاتی اصلی دست‌نخورده است.', 'info');
    },
    [secondaryDbs, enqueuePendingDeletion, notify, switchToDatabase]
  );

  const transferToSecondaryDb = useCallback(
    (params: {
      targetDbId: string;
      invoiceIds?: string[];
      voucherIds?: string[];
      transactionIds?: string[];
      includeRelatedProductsAndContacts?: boolean;
    }): { ok: boolean; error?: string; result?: TransferToSecondaryResult } => {
      const storage = typeof window !== 'undefined' ? window.localStorage : null;
      const loaded = loadRawStoreStateSafely(storage, STORAGE_KEY);
      const sourceState =
        activeDbIdRef.current === 'main'
          ? stateRef.current
          : loaded.status === 'ok'
            ? hydrateParsedStoreState(loaded.parsed)
            : stateRef.current;
      const res = transferRecordsToSecondaryDb({ ...params, sourceState });
      if (res.ok && res.result) {
        setSecondaryDbs(listSecondaryDatabases());
        notify(
          `${toPersianDigits(res.result.copiedInvoices)} فاکتور، ${toPersianDigits(res.result.copiedVouchers)} سند حسابداری و ${toPersianDigits(res.result.copiedTransactions)} تراکنش به بانک دوم کپی شد.`
        );
      } else if (res.error) {
        notify(res.error, 'error');
      }
      return res;
    },
    [notify]
  );

  // ==================== Inventory Vouchers & Stocktaking ====================

  const createInventoryVoucher = useCallback(
    (input: {
      kind: InventoryVoucherKind;
      date: string;
      warehouseId: string;
      items: Array<{
        productId: string;
        quantity: number;
        unitCost?: number;
        serialNumbers?: string[];
        size?: string;
        color?: string;
        note?: string;
      }>;
      reference?: string;
      notes?: string;
      attachments?: DocumentAttachment[];
      createJournalEntry?: boolean;
    }): { ok: boolean; error?: string; voucher?: InventoryVoucher } => {
      const wh = state.warehouses.find((w) => w.id === input.warehouseId);
      if (!wh) return { ok: false, error: 'انبار انتخاب‌شده یافت نشد.' };
      const validRaw = input.items.filter((it) => it.quantity > 0);
      if (validRaw.length === 0) return { ok: false, error: 'حداقل یک قلم کالا با تعداد مثبت وارد کنید.' };

      const valuationMethod = state.settings.inventoryConfig?.valuationMethod ?? 'weighted_avg';
      const codingCfg = resolveAccountingCodingSettings(state.settings);
      const kindMeta = INVENTORY_VOUCHER_KIND_META[input.kind];
      const nowIso = new Date().toISOString();
      const ivCounterKey =
        kindMeta.direction === 'in' ? 'inventory_voucher_in' : 'inventory_voucher_out';
      const ivPrefix = kindMeta.direction === 'in' ? 'ر' : 'ح';
      const allocatedIv = allocateNextDocumentNumber(state, ivCounterKey, ivPrefix);
      const voucherNumber = allocatedIv.number;

      const items: InventoryVoucherItem[] = [];
      let totalValue = 0;
      for (const raw of validRaw) {
        const prod = state.products.find((p) => p.id === raw.productId);
        if (!prod) continue;
        const unitCost =
          raw.unitCost !== undefined && raw.unitCost > 0
            ? Math.round(raw.unitCost)
            : computeProductUnitCostByMethod(prod, valuationMethod, state.invoices, state.stockMovements);
        const lineValue = Math.round(unitCost * raw.quantity);
        totalValue += lineValue;
        items.push({
          productId: prod.id,
          productName: prod.name,
          sku: prod.sku,
          unit: prod.unit,
          quantity: raw.quantity,
          unitCost,
          lineValue,
          serialNumbers: raw.serialNumbers?.length ? raw.serialNumbers : undefined,
          size: raw.size,
          color: raw.color,
          note: raw.note,
        });
      }

      if (items.length === 0) return { ok: false, error: 'کالای معتبری در حواله یافت نشد.' };

      const sess = loadActiveSession();
      const operatorName =
        (sess ? state.users.find((u) => u.id === sess.userId)?.fullName : undefined) ||
        'کاربر سیستم';

      const opKey =
        input.kind === 'receipt' || input.kind === 'return_in'
          ? 'inventory_in'
          : input.kind === 'waste'
            ? 'inventory_waste'
            : input.kind === 'stocktake_surplus'
              ? 'stocktake_surplus'
              : input.kind === 'stocktake_shortage'
                ? 'stocktake_shortage'
                : input.kind === 'production_consume'
                  ? 'production_consume'
                  : input.kind === 'production_output'
                    ? 'production_output'
                    : 'inventory_out';

      const { rule, debitCode, debitName, creditCode, creditName } = resolveRuleAccounts(
        opKey,
        state.settings,
        state.accounts
      );

      const shouldPostJv =
        (input.createJournalEntry ?? (codingCfg.autoPostInventory && rule.autoCreateVoucher)) &&
        totalValue > 0;

      let jv: JournalVoucher | undefined;
      if (shouldPostJv) {
        const desc = renderCodingDescription(rule.descriptionTemplate, {
          ref: voucherNumber,
          warehouse: wh.name,
        });
        jv = {
          id: generateId('jv'),
          voucherNumber: getNextJournalVoucherNumber(state.journalVouchers),
          date: input.date,
          source: 'stock_adjustment',
          description: desc || `${kindMeta.label} ${voucherNumber}`,
          lines: [
            {
              id: 'jel-1',
              accountCode: debitCode,
              accountName: debitName,
              description: desc || kindMeta.label,
              debit: totalValue,
              credit: 0,
            },
            {
              id: 'jel-2',
              accountCode: creditCode,
              accountName: creditName,
              description: desc || kindMeta.label,
              debit: 0,
              credit: totalValue,
            },
          ],
          totalDebit: totalValue,
          totalCredit: totalValue,
          isBalanced: true,
          createdAt: nowIso,
        };
      }

      const voucherId = generateId('iv');
      const voucher: InventoryVoucher = {
        id: voucherId,
        voucherNumber,
        kind: input.kind,
        date: input.date,
        branchId: wh.branchId,
        warehouseId: wh.id,
        warehouseName: wh.name,
        items,
        totalValue,
        valuationMethod,
        reference: input.reference?.trim() || undefined,
        journalVoucherId: jv?.id,
        journalVoucherNumber: jv?.voucherNumber,
        notes: input.notes?.trim() || undefined,
        attachments: input.attachments?.length ? input.attachments : undefined,
        createdBy: operatorName,
        createdAt: nowIso,
      };

      const sign = kindMeta.direction === 'in' ? 1 : -1;
      const moveType: StockMovementType =
        input.kind === 'waste'
          ? 'waste'
          : input.kind === 'return_out'
            ? 'supplier_return'
            : sign > 0
              ? 'adjustment_in'
              : 'adjustment_out';

      const newMoves: StockMovement[] = items.map((it) => ({
        id: generateId('sm'),
        date: input.date,
        productId: it.productId,
        productName: it.productName,
        type: moveType,
        quantityDelta: sign * it.quantity,
        unitPrice: it.unitCost,
        referenceNumber: voucherNumber,
        sourceDocumentId: voucherId,
        sourceDocumentType: 'inventory_voucher',
        journalVoucherId: jv?.id,
        journalVoucherNumber: jv?.voucherNumber,
        note: `${kindMeta.label} — ${wh.name}${input.notes ? ` (${input.notes})` : ''}`,
        createdAt: nowIso,
      }));

      setState((prev) => {
        const deltaByProd = new Map<string, number>();
        for (const it of items) {
          deltaByProd.set(it.productId, (deltaByProd.get(it.productId) ?? 0) + sign * it.quantity);
        }
        const locKey = makeLocationKey(wh.id);
        const nextCounters = ensureDocumentCounters({
          ...prev,
          documentCounters: {
            ...(prev.documentCounters ?? {}),
            [ivCounterKey]: Math.max(
              prev.documentCounters?.[ivCounterKey] ?? 0,
              allocatedIv.nextCounters[ivCounterKey]
            ),
          },
        });
        return {
          ...prev,
          products: prev.products.map((p) => {
            const d = deltaByProd.get(p.id);
            if (d === undefined) return p;
            const prevLoc = p.locationStock?.[locKey] ?? 0;
            return {
              ...p,
              stock: Math.max(0, p.stock + d),
              locationStock: { ...(p.locationStock ?? {}), [locKey]: Math.max(0, prevLoc + d) },
            };
          }),
          inventoryVouchers: [voucher, ...(prev.inventoryVouchers ?? [])],
          stockMovements: [...prev.stockMovements, ...newMoves],
          journalVouchers: jv ? [jv, ...prev.journalVouchers] : prev.journalVouchers,
          documentCounters: nextCounters,
        };
      });

      notify(
        `${kindMeta.label} شماره ${voucherNumber}${jv ? ` همراه با سند ${jv.voucherNumber}` : ''} ثبت شد.`
      );
      return { ok: true, voucher };
    },
    [
      state.warehouses,
      state.products,
      state.settings,
      state.invoices,
      state.stockMovements,
      state.inventoryVouchers,
      state.warehouseTransfers,
      state.documentCounters,
      state.journalVouchers,
      state.accounts,
      state.users,
      notify,
    ]
  );

  const deleteInventoryVoucher = useCallback(
    (id: string) => {
      const target = (state.inventoryVouchers ?? []).find((v) => v.id === id);
      if (!target) return;
      if (!isApprovalBypassRef.current) {
        enqueuePendingDeletion({
          entityType: 'inventory_voucher',
          entityId: id,
          entityLabel: `حواله/رسید ${target.voucherNumber}`,
          summary: `تاریخ: ${target.date} · تعداد اقلام: ${toPersianDigits(target.items.length)}`,
        });
        return;
      }
      const meta = INVENTORY_VOUCHER_KIND_META[target.kind];
      const reverseSign = meta.direction === 'in' ? -1 : 1;
      const locKey = makeLocationKey(target.warehouseId);

      setState((prev) => {
        const revMap = new Map<string, number>();
        for (const it of target.items) {
          revMap.set(it.productId, (revMap.get(it.productId) ?? 0) + reverseSign * it.quantity);
        }
        const dupVoucherNums = new Set(
          findDuplicateValues((prev.inventoryVouchers ?? []).map((v) => v.voucherNumber))
        );
        const isDup = dupVoucherNums.has(toLatinDigits(target.voucherNumber.trim()));
        return {
          ...prev,
          products: prev.products.map((p) => {
            const d = revMap.get(p.id);
            if (d === undefined) return p;
            const curLoc = p.locationStock?.[locKey] ?? 0;
            return {
              ...p,
              stock: Math.max(0, p.stock + d),
              locationStock: { ...(p.locationStock ?? {}), [locKey]: Math.max(0, curLoc + d) },
            };
          }),
          inventoryVouchers: (prev.inventoryVouchers ?? []).filter((v) => v.id !== id),
          stockMovements: prev.stockMovements.filter(
            (m) => !isMovementLinkedToDocument(m, id, target.voucherNumber, isDup)
          ),
          journalVouchers: target.journalVoucherId
            ? prev.journalVouchers.filter((jv) => jv.id !== target.journalVoucherId)
            : prev.journalVouchers,
        };
      });
      notify(`حواله ${target.voucherNumber} با تأیید مدیریت حذف نهایی و موجودی انبار اصلاح شد.`, 'info');
    },
    [state.inventoryVouchers, enqueuePendingDeletion, notify]
  );

  const createStocktakingSession = useCallback(
    (input: {
      title: string;
      date: string;
      warehouseId: string;
      counterName?: string;
      supervisorName?: string;
      notes?: string;
      productIds?: string[];
    }): { ok: boolean; error?: string; session?: StocktakingSession } => {
      const wh = state.warehouses.find((w) => w.id === input.warehouseId);
      if (!wh) return { ok: false, error: 'انبار انتخاب‌شده یافت نشد.' };
      const branch = wh.branchId ? state.branches?.find((b) => b.id === wh.branchId) : undefined;
      const valuationMethod = state.settings.inventoryConfig?.valuationMethod ?? 'weighted_avg';
      const nowIso = new Date().toISOString();
      const seq = (state.stocktakingSessions?.length ?? 0) + 101;
      const sessionNumber = `اگ-${toPersianDigits(seq)}`;

      const selectedProducts =
        input.productIds && input.productIds.length > 0
          ? state.products.filter((p) => input.productIds!.includes(p.id))
          : state.products.filter((p) => {
              const prodWh = resolveProductWarehouse(p, state.warehouses);
              return !prodWh || prodWh.id === wh.id;
            });
      const finalProducts = selectedProducts.length > 0 ? selectedProducts : state.products;

      const lines: StocktakingLine[] = finalProducts.map((p, idx) => {
        const locKey = makeLocationKey(wh.id);
        const sysQty =
          p.locationStock && Object.prototype.hasOwnProperty.call(p.locationStock, locKey)
            ? p.locationStock[locKey]
            : p.stock;
        const unitCost = computeProductUnitCostByMethod(
          p,
          valuationMethod,
          state.invoices,
          state.stockMovements
        );
        return {
          productId: p.id,
          productName: p.name,
          sku: p.sku,
          unit: p.unit,
          tagNumber: `${seq}-${String(idx + 1).padStart(3, '0')}`,
          aisle: p.aisleNumber,
          shelf: p.shelfNumber,
          systemQty: sysQty,
          countedQty: null,
          varianceQty: 0,
          unitCost,
          varianceValue: 0,
        };
      });

      const sess = loadActiveSession();
      const creator =
        (sess ? state.users.find((u) => u.id === sess.userId)?.fullName : undefined) ||
        'کاربر سیستم';

      const session: StocktakingSession = {
        id: generateId('stk'),
        sessionNumber,
        title: input.title.trim() || `انبارگردانی ${wh.name}`,
        date: input.date,
        branchId: branch?.id,
        branchName: branch?.name,
        warehouseId: wh.id,
        warehouseName: wh.name,
        valuationMethod,
        status: 'counting',
        lines,
        surplusQtyTotal: 0,
        shortageQtyTotal: 0,
        surplusValueTotal: 0,
        shortageValueTotal: 0,
        counterName: input.counterName?.trim() || undefined,
        supervisorName: input.supervisorName?.trim() || undefined,
        notes: input.notes?.trim() || undefined,
        createdBy: creator,
        createdAt: nowIso,
      };

      setState((prev) => ({
        ...prev,
        stocktakingSessions: [session, ...(prev.stocktakingSessions ?? [])],
      }));
      notify(`جلسه انبارگردانی ${sessionNumber} برای «${wh.name}» با ${toPersianDigits(lines.length)} تگ ایجاد شد.`);
      return { ok: true, session };
    },
    [state.warehouses, state.branches, state.settings, state.products, state.invoices, state.stockMovements, state.stocktakingSessions, state.users, notify]
  );

  const updateStocktakingSession = useCallback(
    (
      id: string,
      patch: Partial<Omit<StocktakingSession, 'id' | 'sessionNumber' | 'createdAt'>>
    ) => {
      setState((prev) => ({
        ...prev,
        stocktakingSessions: (prev.stocktakingSessions ?? []).map((s) => {
          if (s.id !== id) return s;
          const nextLines = (patch.lines ?? s.lines).map((ln) => {
            if (ln.countedQty === null || ln.countedQty === undefined) {
              return { ...ln, varianceQty: 0, varianceValue: 0 };
            }
            const diff = ln.countedQty - ln.systemQty;
            return {
              ...ln,
              varianceQty: diff,
              varianceValue: Math.round(diff * ln.unitCost),
            };
          });
          let surplusQtyTotal = 0;
          let shortageQtyTotal = 0;
          let surplusValueTotal = 0;
          let shortageValueTotal = 0;
          for (const ln of nextLines) {
            if (ln.varianceQty > 0) {
              surplusQtyTotal += ln.varianceQty;
              surplusValueTotal += ln.varianceValue;
            } else if (ln.varianceQty < 0) {
              shortageQtyTotal += Math.abs(ln.varianceQty);
              shortageValueTotal += Math.abs(ln.varianceValue);
            }
          }
          return {
            ...s,
            ...patch,
            lines: nextLines,
            surplusQtyTotal,
            shortageQtyTotal,
            surplusValueTotal,
            shortageValueTotal,
          };
        }),
      }));
    },
    []
  );

  const reconcileStocktakingSession = useCallback(
    (
      id: string
    ): {
      ok: boolean;
      error?: string;
      surplusVoucherId?: string;
      shortageVoucherId?: string;
      journalVoucherNumber?: string;
    } => {
      const session = (state.stocktakingSessions ?? []).find((s) => s.id === id);
      if (!session) return { ok: false, error: 'جلسه انبارگردانی یافت نشد.' };
      if (session.status === 'reconciled' || session.status === 'closed') {
        return { ok: false, error: 'این جلسه قبلاً تسویه و تعدیل شده است.' };
      }

      const counted = session.lines.filter((ln) => ln.countedQty !== null);
      if (counted.length === 0) {
        return { ok: false, error: 'حداقل مقدار شمارش‌شده یک کالا را وارد کنید.' };
      }

      const surplusItems = counted
        .filter((ln) => ln.varianceQty > 0)
        .map((ln) => ({
          productId: ln.productId,
          quantity: ln.varianceQty,
          unitCost: ln.unitCost,
          note: `تگ ${ln.tagNumber} — اضافی انبارگردانی ${session.sessionNumber}`,
        }));
      const shortageItems = counted
        .filter((ln) => ln.varianceQty < 0)
        .map((ln) => ({
          productId: ln.productId,
          quantity: Math.abs(ln.varianceQty),
          unitCost: ln.unitCost,
          note: `تگ ${ln.tagNumber} — کسری انبارگردانی ${session.sessionNumber}`,
        }));

      let surplusVoucherId: string | undefined;
      let shortageVoucherId: string | undefined;
      let journalVoucherNumber: string | undefined;

      if (surplusItems.length > 0) {
        const res = createInventoryVoucher({
          kind: 'stocktake_surplus',
          date: session.date,
          warehouseId: session.warehouseId,
          items: surplusItems,
          reference: session.sessionNumber,
          notes: `تعدیل اضافی جلسه ${session.sessionNumber}`,
        });
        surplusVoucherId = res.voucher?.id;
        journalVoucherNumber = res.voucher?.journalVoucherNumber;
      }

      if (shortageItems.length > 0) {
        const res = createInventoryVoucher({
          kind: 'stocktake_shortage',
          date: session.date,
          warehouseId: session.warehouseId,
          items: shortageItems,
          reference: session.sessionNumber,
          notes: `تعدیل کسری جلسه ${session.sessionNumber}`,
        });
        shortageVoucherId = res.voucher?.id;
        if (!journalVoucherNumber) journalVoucherNumber = res.voucher?.journalVoucherNumber;
      }

      updateStocktakingSession(id, {
        status: 'reconciled',
        surplusVoucherId,
        shortageVoucherId,
        journalVoucherNumber,
        reconciledAt: new Date().toISOString(),
      });

      notify(`انبارگردانی ${session.sessionNumber} نهایی شد و حواله‌های تعدیل و اسناد حسابداری صادر گردید.`);
      return { ok: true, surplusVoucherId, shortageVoucherId, journalVoucherNumber };
    },
    [state.stocktakingSessions, createInventoryVoucher, updateStocktakingSession, notify]
  );

  const deleteStocktakingSession = useCallback(
    (id: string) => {
      if (!isApprovalBypassRef.current) {
        const target = (stateRef.current.stocktakingSessions ?? []).find((s) => s.id === id);
        enqueuePendingDeletion({
          entityType: 'stocktaking_session',
          entityId: id,
          entityLabel: target ? `انبارگردانی: ${target.title}` : `جلسه انبارگردانی ${id}`,
        });
        return;
      }
      setState((prev) => ({
        ...prev,
        stocktakingSessions: (prev.stocktakingSessions ?? []).filter((s) => s.id !== id),
      }));
      notify('جلسه انبارگردانی با تأیید مدیریت حذف نهایی شد.', 'info');
    },
    [enqueuePendingDeletion, notify]
  );

  // ==================== Manufacturing (BOM & Production Orders) ====================

  const addProductionBom = useCallback(
    (input: Omit<ProductionBom, 'id' | 'createdAt'>) => {
      if (!input.name.trim()) return { ok: false, error: 'نام فرمول تولید الزامی است.' };
      if (!input.outputProductId) return { ok: false, error: 'محصول خروجی را انتخاب کنید.' };
      if (input.materials.length === 0) return { ok: false, error: 'حداقل یک ماده اولیه لازم است.' };
      const bom: ProductionBom = {
        ...input,
        id: generateId('bom'),
        createdAt: new Date().toISOString(),
      };
      setState((prev) => ({
        ...prev,
        productionBoms: [bom, ...(prev.productionBoms ?? [])],
      }));
      notify(`فرمول ساخت «${bom.name}» ثبت شد.`);
      return { ok: true, bom };
    },
    [notify]
  );

  const updateProductionBom = useCallback(
    (id: string, patch: Partial<Omit<ProductionBom, 'id' | 'createdAt'>>) => {
      setState((prev) => ({
        ...prev,
        productionBoms: (prev.productionBoms ?? []).map((b) =>
          b.id === id ? { ...b, ...patch } : b
        ),
      }));
      notify('فرمول ساخت به‌روزرسانی شد.');
    },
    [notify]
  );

  const deleteProductionBom = useCallback(
    (id: string) => {
      if (!isApprovalBypassRef.current) {
        const target = (stateRef.current.productionBoms ?? []).find((b) => b.id === id);
        enqueuePendingDeletion({
          entityType: 'production_bom',
          entityId: id,
          entityLabel: target ? `فرمول ساخت: ${target.name}` : `فرمول ساخت ${id}`,
        });
        return;
      }
      setState((prev) => ({
        ...prev,
        productionBoms: (prev.productionBoms ?? []).filter((b) => b.id !== id),
      }));
      notify('فرمول ساخت با تأیید مدیریت حذف نهایی شد.', 'info');
    },
    [enqueuePendingDeletion, notify]
  );

  const createProductionOrder = useCallback(
    (input: {
      date: string;
      bomId: string;
      plannedQty: number;
      rawWarehouseId: string;
      finishedWarehouseId: string;
      batchNumber?: string;
      operator?: string;
      notes?: string;
    }) => {
      const bom = (state.productionBoms ?? []).find((b) => b.id === input.bomId);
      if (!bom) return { ok: false, error: 'فرمول ساخت انتخاب‌شده یافت نشد.' };
      if (input.plannedQty <= 0) return { ok: false, error: 'تعداد برنامه‌ریزی تولید باید مثبت باشد.' };

      const ratio = input.plannedQty / Math.max(1, bom.outputQty);
      const valuationMethod = state.settings.inventoryConfig?.valuationMethod ?? 'weighted_avg';
      let estMatCost = 0;
      for (const m of bom.materials) {
        const prod = state.products.find((p) => p.id === m.productId);
        const unitCost = prod
          ? computeProductUnitCostByMethod(prod, valuationMethod, state.invoices, state.stockMovements)
          : 0;
        const wasteFactor = 1 + (m.wastePercent ?? 0) / 100;
        estMatCost += unitCost * m.quantity * ratio * wasteFactor;
      }
      const laborCost = Math.round(bom.laborCost * ratio);
      const overheadCost = Math.round(bom.overheadCost * ratio);
      const materialCost = Math.round(estMatCost);
      const totalCost = materialCost + laborCost + overheadCost;
      const unitCost = Math.round(totalCost / Math.max(1, input.plannedQty));
      const seq = (state.productionOrders?.length ?? 0) + 501;

      const order: ProductionOrder = {
        id: generateId('po'),
        orderNumber: `ت-${toPersianDigits(seq)}`,
        date: input.date,
        bomId: bom.id,
        bomName: bom.name,
        outputProductId: bom.outputProductId,
        outputProductName: bom.outputProductName,
        plannedQty: input.plannedQty,
        actualQty: input.plannedQty,
        wasteQty: 0,
        rawWarehouseId: input.rawWarehouseId,
        finishedWarehouseId: input.finishedWarehouseId,
        status: 'planned',
        materialCost,
        laborCost,
        overheadCost,
        totalCost,
        unitCost,
        batchNumber: input.batchNumber?.trim() || undefined,
        operator: input.operator?.trim() || undefined,
        notes: input.notes?.trim() || undefined,
        createdAt: new Date().toISOString(),
      };

      setState((prev) => ({
        ...prev,
        productionOrders: [order, ...(prev.productionOrders ?? [])],
      }));
      notify(`دستور تولید ${order.orderNumber} ثبت شد.`);
      return { ok: true, order };
    },
    [state.productionBoms, state.products, state.settings, state.invoices, state.stockMovements, state.productionOrders, notify]
  );

  const updateProductionOrderStatus = useCallback(
    (id: string, status: ProductionOrderStatus) => {
      setState((prev) => ({
        ...prev,
        productionOrders: (prev.productionOrders ?? []).map((o) =>
          o.id === id ? { ...o, status } : o
        ),
      }));
    },
    []
  );

  const completeProductionOrder = useCallback(
    (
      id: string,
      input: { actualQty: number; wasteQty: number; laborCost?: number; overheadCost?: number }
    ) => {
      const order = (state.productionOrders ?? []).find((o) => o.id === id);
      if (!order) return { ok: false, error: 'دستور تولید یافت نشد.' };
      if (order.status === 'completed') return { ok: false, error: 'این دستور قبلاً تکمیل شده است.' };
      const bom = (state.productionBoms ?? []).find((b) => b.id === order.bomId);
      if (!bom) return { ok: false, error: 'فرمول ساخت مرتبط یافت نشد.' };
      if (input.actualQty <= 0) return { ok: false, error: 'مقدار تولید واقعی باید مثبت باشد.' };

      const ratio = (input.actualQty + Math.max(0, input.wasteQty)) / Math.max(1, bom.outputQty);
      const valuationMethod = state.settings.inventoryConfig?.valuationMethod ?? 'weighted_avg';
      const consumeItems = bom.materials.map((m) => {
        const prod = state.products.find((p) => p.id === m.productId);
        const unitCost = prod
          ? computeProductUnitCostByMethod(prod, valuationMethod, state.invoices, state.stockMovements)
          : 0;
        const wasteFactor = 1 + (m.wastePercent ?? 0) / 100;
        return {
          productId: m.productId,
          quantity: Math.round(m.quantity * ratio * wasteFactor * 100) / 100,
          unitCost,
          note: `مصرف دستور تولید ${order.orderNumber}`,
        };
      });

      const materialCost = Math.round(
        consumeItems.reduce((s, it) => s + it.quantity * it.unitCost, 0)
      );
      const laborCost = Math.round(input.laborCost ?? order.laborCost);
      const overheadCost = Math.round(input.overheadCost ?? order.overheadCost);
      const totalCost = materialCost + laborCost + overheadCost;
      const unitCost = Math.round(totalCost / Math.max(1, input.actualQty));

      const consumeRes = createInventoryVoucher({
        kind: 'production_consume',
        date: order.date,
        warehouseId: order.rawWarehouseId,
        items: consumeItems,
        reference: order.orderNumber,
        notes: `مصرف مواد اولیه دستور ${order.orderNumber}`,
      });

      const outputRes = createInventoryVoucher({
        kind: 'production_output',
        date: order.date,
        warehouseId: order.finishedWarehouseId,
        items: [
          {
            productId: order.outputProductId,
            quantity: input.actualQty,
            unitCost,
            note: `دریافت محصول ساخته شده دستور ${order.orderNumber}`,
          },
        ],
        reference: order.orderNumber,
        notes: `خروجی خط تولید دستور ${order.orderNumber}`,
      });

      setState((prev) => ({
        ...prev,
        productionOrders: (prev.productionOrders ?? []).map((o) =>
          o.id === id
            ? {
                ...o,
                status: 'completed',
                actualQty: input.actualQty,
                wasteQty: Math.max(0, input.wasteQty),
                materialCost,
                laborCost,
                overheadCost,
                totalCost,
                unitCost,
                consumeVoucherId: consumeRes.voucher?.id,
                outputVoucherId: outputRes.voucher?.id,
                journalVoucherId: outputRes.voucher?.journalVoucherId,
                journalVoucherNumber: outputRes.voucher?.journalVoucherNumber,
                completedAt: new Date().toISOString(),
              }
            : o
        ),
      }));

      notify(`دستور تولید ${order.orderNumber} تکمیل شد و حواله‌های مصرف و دریافت محصول صادر گردید.`);
      return { ok: true };
    },
    [state.productionOrders, state.productionBoms, state.products, state.settings, state.invoices, state.stockMovements, createInventoryVoucher, notify]
  );

  const deleteProductionOrder = useCallback(
    (id: string) => {
      if (!isApprovalBypassRef.current) {
        const target = (stateRef.current.productionOrders ?? []).find((o) => o.id === id);
        enqueuePendingDeletion({
          entityType: 'production_order',
          entityId: id,
          entityLabel: target ? `دستور تولید ${target.orderNumber}` : `دستور تولید ${id}`,
        });
        return;
      }
      setState((prev) => ({
        ...prev,
        productionOrders: (prev.productionOrders ?? []).filter((o) => o.id !== id),
      }));
      notify('دستور تولید با تأیید مدیریت حذف نهایی شد.', 'info');
    },
    [enqueuePendingDeletion, notify]
  );

  const addTransaction = useCallback(
    (input: CreateTransactionInput): Transaction | null => {
      const contact = state.contacts.find((c) => c.id === input.contactId);
      if (!contact || input.amount <= 0) return null;

      const nowIso = new Date().toISOString();
      const sameCount = state.transactions.filter((t) => t.type === input.type).length;
      const prefix = input.type === 'receipt' ? 'د' : 'پ';
      const base = input.type === 'receipt' ? 2001 : 1001;
      const txId = generateId('tx');
      const voucherNumber = `${prefix}-${toPersianDigits(base + sameCount)}`;

      const resolvedAccount = input.financialAccountId
        ? state.financialAccounts.find((a) => a.id === input.financialAccountId)
        : input.financialAccountName
          ? state.financialAccounts.find((a) => a.name === input.financialAccountName)
          : getDefaultAccountForMethod(input.method, state.financialAccounts);

      const desc =
        input.description.trim() ||
        (input.type === 'receipt'
          ? `دریافت وجه از ${contact.name}${input.linkedInvoiceNumber ? ` بابت فاکتور ${input.linkedInvoiceNumber}` : ''}`
          : `پرداخت وجه به ${contact.name}${input.linkedInvoiceNumber ? ` بابت فاکتور ${input.linkedInvoiceNumber}` : ''}`);

      const jvId = generateId('jv');
      const jvNumber = getNextJournalVoucherNumber(state.journalVouchers);
      const built = buildTransactionJournalLines({
        txType: input.type,
        voucherNumber,
        contactName: contact.name,
        amount: input.amount,
        method: input.method,
        financialAccounts: state.financialAccounts,
        financialAccountId: resolvedAccount?.id ?? input.financialAccountId,
        financialAccountName: resolvedAccount?.name ?? input.financialAccountName,
        referenceNumber: input.referenceNumber,
        linkedInvoiceNumber: input.linkedInvoiceNumber,
        description: desc,
      });

      const shouldAddCheck = input.method === 'check' && input.autoRegisterCheck !== false;
      const checkId = shouldAddCheck ? generateId('chk') : undefined;

      const tx: Transaction = {
        id: txId,
        voucherNumber,
        type: input.type,
        date: input.date,
        contactId: contact.id,
        contactName: contact.name,
        amount: Math.round(input.amount),
        method: input.method,
        fund: resolveFund(input.method),
        financialAccountId: resolvedAccount?.id ?? input.financialAccountId,
        financialAccountName: resolvedAccount?.name ?? input.financialAccountName,
        referenceNumber: input.referenceNumber?.trim() || undefined,
        dueDate: input.dueDate || undefined,
        bankName: input.bankName?.trim() || undefined,
        branchName: input.branchName?.trim() || undefined,
        sayadId: input.sayadId?.trim() || undefined,
        linkedInvoiceId: input.linkedInvoiceId || undefined,
        linkedInvoiceNumber: input.linkedInvoiceNumber || undefined,
        linkedCheckId: checkId,
        journalVoucherId: jvId,
        journalVoucherNumber: jvNumber,
        ...(() => {
          const sess = loadActiveSession();
          const activeUser = sess ? state.users.find((u) => u.id === sess.userId) : undefined;
          return activeUser
            ? { cashierId: activeUser.id, cashierName: activeUser.fullName }
            : {};
        })(),
        description: desc,
        createdAt: nowIso,
      };

      const journalVoucher: JournalVoucher = {
        id: jvId,
        voucherNumber: jvNumber,
        date: input.date,
        source: input.type === 'receipt' ? 'receipt' : 'payment',
        linkedTransactionId: txId,
        linkedTransactionNumber: voucherNumber,
        linkedInvoiceId: input.linkedInvoiceId || undefined,
        linkedInvoiceNumber: input.linkedInvoiceNumber || undefined,
        linkedCheckId: checkId,
        linkedCheckSerial: shouldAddCheck ? input.referenceNumber?.trim() || voucherNumber : undefined,
        contactId: contact.id,
        contactName: contact.name,
        description:
          input.type === 'receipt'
            ? `سند اتوماتیک دریافت وجه ${voucherNumber} — ${contact.name}`
            : `سند اتوماتیک پرداخت وجه ${voucherNumber} — ${contact.name}`,
        lines: built.lines,
        totalDebit: built.totalDebit,
        totalCredit: built.totalCredit,
        isBalanced: built.isBalanced,
        createdAt: nowIso,
      };

      const newCheck: CheckRecord | null =
        shouldAddCheck && checkId
          ? {
              id: checkId,
              serialNumber: input.referenceNumber?.trim() || voucherNumber,
              sayadId: input.sayadId?.trim() || undefined,
              type: input.type === 'receipt' ? 'received' : 'paid',
              status: 'in_hand',
              bankName: input.bankName?.trim() || 'بانک نامشخص',
              branchName: input.branchName?.trim() || undefined,
              amount: Math.round(input.amount),
              issueDate: input.date,
              dueDate: input.dueDate || input.date,
              contactId: contact.id,
              contactName: contact.name,
              description: desc,
              linkedTransactionId: txId,
              linkedInvoiceId: input.linkedInvoiceId || undefined,
              linkedInvoiceNumber: input.linkedInvoiceNumber || undefined,
              journalVoucherId: jvId,
              journalVoucherNumber: jvNumber,
              createdAt: nowIso,
            }
          : null;

      setState((prev) => ({
        ...prev,
        transactions: [tx, ...prev.transactions],
        journalVouchers: [journalVoucher, ...prev.journalVouchers],
        checks: newCheck ? [newCheck, ...(prev.checks ?? [])] : prev.checks,
        invoices: input.linkedInvoiceId
          ? prev.invoices.map((inv) =>
              inv.id === input.linkedInvoiceId
                ? { ...inv, paidAmount: Math.min(inv.totalAmount, inv.paidAmount + Math.round(input.amount)) }
                : inv
            )
          : prev.invoices,
      }));
      notify(
        `${input.type === 'receipt' ? 'سند دریافت' : 'سند پرداخت'} ${tx.voucherNumber} و سند حسابداری ${jvNumber} ثبت شد.`
      );
      return tx;
    },
    [state.contacts, state.transactions, state.financialAccounts, state.journalVouchers, notify]
  );

  const addSplitTransactions = useCallback(
    (params: {
      type: TransactionType;
      date: string;
      contactId: string;
      linkedInvoiceId?: string;
      linkedInvoiceNumber?: string;
      description: string;
      lines: SplitTransactionLineInput[];
    }): { ok: boolean; error?: string; transactions?: Transaction[]; voucher?: JournalVoucher } => {
      const contact = state.contacts.find((c) => c.id === params.contactId);
      if (!contact) return { ok: false, error: 'طرف‌حساب انتخاب‌شده معتبر نیست.' };
      const validLines = params.lines.filter((l) => Math.round(l.amount) > 0);
      if (validLines.length === 0) {
        return { ok: false, error: 'حداقل یک ردیف با مبلغ بزرگتر از صفر وارد کنید.' };
      }

      const nowIso = new Date().toISOString();
      const sameCount = state.transactions.filter((t) => t.type === params.type).length;
      const prefix = params.type === 'receipt' ? 'د' : 'پ';
      const base = params.type === 'receipt' ? 2001 : 1001;
      const jvId = generateId('jv');
      const jvNumber = getNextJournalVoucherNumber(state.journalVouchers);
      const totalAmount = validLines.reduce((s, l) => s + Math.round(l.amount), 0);

      const createdTxs: Transaction[] = [];
      const createdChecks: CheckRecord[] = [];
      const jvLines: JournalVoucher['lines'] = [];

      validLines.forEach((line, idx) => {
        const amt = Math.round(line.amount);
        const txId = generateId('tx');
        const voucherNumber = `${prefix}-${toPersianDigits(base + sameCount + idx)}`;
        const resolvedAccount = line.financialAccountId
          ? state.financialAccounts.find((a) => a.id === line.financialAccountId)
          : getDefaultAccountForMethod(line.method, state.financialAccounts);

        const acctCodeName = resolveTreasuryAccountCodeName(
          line.method,
          params.type,
          contact.name,
          state.financialAccounts,
          resolvedAccount?.id ?? line.financialAccountId,
          resolvedAccount?.name ?? line.financialAccountName
        );
        const checkId = line.method === 'check' ? generateId('chk') : undefined;
        const lineDesc =
          params.description.trim() ||
          `${params.type === 'receipt' ? 'دریافت ترکیبی از' : 'پرداخت ترکیبی به'} ${contact.name}${params.linkedInvoiceNumber ? ` — فاکتور ${params.linkedInvoiceNumber}` : ''}`;

        createdTxs.push({
          id: txId,
          voucherNumber,
          type: params.type,
          date: params.date,
          contactId: contact.id,
          contactName: contact.name,
          amount: amt,
          method: line.method,
          fund: resolveFund(line.method),
          financialAccountId: resolvedAccount?.id ?? line.financialAccountId,
          financialAccountName: resolvedAccount?.name ?? line.financialAccountName,
          referenceNumber: line.referenceNumber?.trim() || undefined,
          dueDate: line.dueDate || undefined,
          bankName: line.bankName?.trim() || undefined,
          branchName: line.branchName?.trim() || undefined,
          sayadId: line.sayadId?.trim() || undefined,
          linkedInvoiceId: params.linkedInvoiceId || undefined,
          linkedInvoiceNumber: params.linkedInvoiceNumber || undefined,
          linkedCheckId: checkId,
          journalVoucherId: jvId,
          journalVoucherNumber: jvNumber,
          ...(() => {
            const sess = loadActiveSession();
            const activeUser = sess ? state.users.find((u) => u.id === sess.userId) : undefined;
            return activeUser
              ? { cashierId: activeUser.id, cashierName: activeUser.fullName }
              : {};
          })(),
          description: lineDesc,
          createdAt: nowIso,
        });

        if (checkId) {
          createdChecks.push({
            id: checkId,
            serialNumber: line.referenceNumber?.trim() || voucherNumber,
            sayadId: line.sayadId?.trim() || undefined,
            type: params.type === 'receipt' ? 'received' : 'paid',
            status: 'in_hand',
            bankName: line.bankName?.trim() || 'بانک نامشخص',
            branchName: line.branchName?.trim() || undefined,
            amount: amt,
            issueDate: params.date,
            dueDate: line.dueDate || params.date,
            contactId: contact.id,
            contactName: contact.name,
            description: lineDesc,
            linkedTransactionId: txId,
            linkedInvoiceId: params.linkedInvoiceId || undefined,
            linkedInvoiceNumber: params.linkedInvoiceNumber || undefined,
            journalVoucherId: jvId,
            journalVoucherNumber: jvNumber,
            createdAt: nowIso,
          });
        }

        const refSuffix = line.referenceNumber ? ` (پیگیری: ${line.referenceNumber})` : '';
        jvLines.push({
          id: `jel-sp-${idx + 1}`,
          accountCode: acctCodeName.accountCode,
          accountName: acctCodeName.accountName,
          description: `${params.type === 'receipt' ? 'دریافت' : 'پرداخت'} ${voucherNumber}${refSuffix}`,
          debit: params.type === 'receipt' ? amt : 0,
          credit: params.type === 'payment' ? amt : 0,
        });
      });

      // Counterparty line balancing the compound journal entry
      jvLines.push({
        id: `jel-sp-cp`,
        accountCode: params.type === 'receipt' ? '۱۱۲۱۰۱' : '۲۱۱۲۰۱',
        accountName:
          params.type === 'receipt'
            ? `بدهکاران تجاری — ${contact.name}`
            : `بستانکاران تجاری — ${contact.name}`,
        description:
          params.description.trim() ||
          `${params.type === 'receipt' ? 'دریافت ترکیبی از' : 'پرداخت ترکیبی به'} ${contact.name}`,
        debit: params.type === 'payment' ? totalAmount : 0,
        credit: params.type === 'receipt' ? totalAmount : 0,
      });

      const journalVoucher: JournalVoucher = {
        id: jvId,
        voucherNumber: jvNumber,
        date: params.date,
        source: params.type === 'receipt' ? 'receipt' : 'payment',
        linkedTransactionId: createdTxs[0].id,
        linkedTransactionNumber:
          createdTxs.length > 1
            ? `${createdTxs[0].voucherNumber} (+${toPersianDigits(createdTxs.length - 1)})`
            : createdTxs[0].voucherNumber,
        linkedInvoiceId: params.linkedInvoiceId || undefined,
        linkedInvoiceNumber: params.linkedInvoiceNumber || undefined,
        linkedCheckId: createdChecks[0]?.id,
        linkedCheckSerial: createdChecks[0]?.serialNumber,
        contactId: contact.id,
        contactName: contact.name,
        description:
          params.description.trim() ||
          `سند مرکب ${params.type === 'receipt' ? 'دریافت' : 'پرداخت'} ترکیبی (${toPersianDigits(createdTxs.length)} ردیف) — ${contact.name}`,
        lines: jvLines,
        totalDebit: totalAmount,
        totalCredit: totalAmount,
        isBalanced: totalAmount > 0,
        createdAt: nowIso,
      };

      setState((prev) => ({
        ...prev,
        transactions: [...createdTxs, ...prev.transactions],
        checks: createdChecks.length > 0 ? [...createdChecks, ...(prev.checks ?? [])] : prev.checks,
        journalVouchers: [journalVoucher, ...prev.journalVouchers],
        invoices: params.linkedInvoiceId
          ? prev.invoices.map((inv) =>
              inv.id === params.linkedInvoiceId
                ? { ...inv, paidAmount: Math.min(inv.totalAmount, inv.paidAmount + totalAmount) }
                : inv
            )
          : prev.invoices,
      }));

      notify(
        `${toPersianDigits(createdTxs.length)} ردیف ${params.type === 'receipt' ? 'دریافت' : 'پرداخت'} و سند حسابداری ${jvNumber} ثبت شد.`
      );
      return { ok: true, transactions: createdTxs, voucher: journalVoucher };
    },
    [state.contacts, state.transactions, state.financialAccounts, state.journalVouchers, notify]
  );

  const importTransactionsBatch = useCallback(
    (
      rows: ImportTransactionRowInput[],
      options: { skipDuplicates: boolean; autoCreateContacts: boolean }
    ) => {
      let added = 0;
      let skipped = 0;
      let failed = 0;

      setState((prev) => {
        const nextContacts = [...prev.contacts];
        const nextTxs = [...prev.transactions];
        const nextChecks = [...(prev.checks ?? [])];
        const nextVouchers = [...prev.journalVouchers];
        let voucherOffset = 0;

        for (const row of rows) {
          const amt = Math.round(row.amount);
          if (!row.contactName.trim() || amt <= 0) {
            failed += 1;
            continue;
          }

          if (options.skipDuplicates) {
            const dup = nextTxs.find(
              (t) =>
                (row.referenceNumber &&
                  t.referenceNumber &&
                  t.referenceNumber === row.referenceNumber.trim()) ||
                (t.date === row.date &&
                  t.amount === amt &&
                  t.type === row.type &&
                  t.contactName.trim().toLowerCase() === row.contactName.trim().toLowerCase())
            );
            if (dup) {
              skipped += 1;
              continue;
            }
          }

          let contact = nextContacts.find(
            (c) =>
              c.name.trim().toLowerCase() === row.contactName.trim().toLowerCase() ||
              (row.contactPhone && c.phone && c.phone.replace(/\D/g, '') === row.contactPhone.replace(/\D/g, ''))
          );
          if (!contact) {
            if (!options.autoCreateContacts) {
              failed += 1;
              continue;
            }
            const nextCode = toPersianDigits(101 + nextContacts.length);
            contact = {
              id: generateId('cnt'),
              code: nextCode,
              name: row.contactName.trim(),
              role: row.type === 'receipt' ? 'buyer' : 'seller',
              phone: row.contactPhone?.trim() || '',
              openingBalance: 0,
              notes: 'ایجاد خودکار از ایمپورت اکسل دریافت و پرداخت',
              createdAt: new Date().toISOString(),
            };
            nextContacts.unshift(contact);
          }

          const resolvedAcc = row.financialAccountName
            ? prev.financialAccounts.find((a) =>
                a.name.toLowerCase().includes(row.financialAccountName!.trim().toLowerCase())
              )
            : getDefaultAccountForMethod(row.method, prev.financialAccounts);

          const sameCount = nextTxs.filter((t) => t.type === row.type).length;
          const prefix = row.type === 'receipt' ? 'د' : 'پ';
          const base = row.type === 'receipt' ? 2001 : 1001;
          const txId = generateId('tx');
          const voucherNumber =
            row.voucherNumber?.trim() || `${prefix}-${toPersianDigits(base + sameCount)}`;

          const linkedInv = row.linkedInvoiceNumber
            ? prev.invoices.find((inv) => inv.invoiceNumber === row.linkedInvoiceNumber?.trim())
            : undefined;

          const jvId = generateId('jv');
          const jvNumber = getNextJournalVoucherNumber(prev.journalVouchers, voucherOffset++);
          const nowIso = new Date().toISOString();
          const desc =
            row.description.trim() ||
            `${row.type === 'receipt' ? 'دریافت از' : 'پرداخت به'} ${contact.name} (ایمپورت اکسل)`;

          const built = buildTransactionJournalLines({
            txType: row.type,
            voucherNumber,
            contactName: contact.name,
            amount: amt,
            method: row.method,
            financialAccounts: prev.financialAccounts,
            financialAccountId: resolvedAcc?.id,
            financialAccountName: resolvedAcc?.name ?? row.financialAccountName,
            referenceNumber: row.referenceNumber,
            linkedInvoiceNumber: linkedInv?.invoiceNumber ?? row.linkedInvoiceNumber,
            description: desc,
          });

          const checkId = row.method === 'check' ? generateId('chk') : undefined;

          nextTxs.unshift({
            id: txId,
            voucherNumber,
            type: row.type,
            date: row.date,
            contactId: contact.id,
            contactName: contact.name,
            amount: amt,
            method: row.method,
            fund: resolveFund(row.method),
            financialAccountId: resolvedAcc?.id,
            financialAccountName: resolvedAcc?.name ?? row.financialAccountName,
            referenceNumber: row.referenceNumber?.trim() || undefined,
            dueDate: row.dueDate || undefined,
            bankName: row.bankName?.trim() || undefined,
            sayadId: row.sayadId?.trim() || undefined,
            linkedInvoiceId: linkedInv?.id,
            linkedInvoiceNumber: linkedInv?.invoiceNumber ?? row.linkedInvoiceNumber,
            linkedCheckId: checkId,
            journalVoucherId: jvId,
            journalVoucherNumber: jvNumber,
            description: desc,
            createdAt: nowIso,
          });

          if (checkId) {
            nextChecks.unshift({
              id: checkId,
              serialNumber: row.referenceNumber?.trim() || voucherNumber,
              sayadId: row.sayadId?.trim() || undefined,
              type: row.type === 'receipt' ? 'received' : 'paid',
              status: 'in_hand',
              bankName: row.bankName?.trim() || 'بانک نامشخص',
              amount: amt,
              issueDate: row.date,
              dueDate: row.dueDate || row.date,
              contactId: contact.id,
              contactName: contact.name,
              description: desc,
              linkedTransactionId: txId,
              linkedInvoiceId: linkedInv?.id,
              linkedInvoiceNumber: linkedInv?.invoiceNumber,
              journalVoucherId: jvId,
              journalVoucherNumber: jvNumber,
              createdAt: nowIso,
            });
          }

          nextVouchers.unshift({
            id: jvId,
            voucherNumber: jvNumber,
            date: row.date,
            source: row.type === 'receipt' ? 'receipt' : 'payment',
            linkedTransactionId: txId,
            linkedTransactionNumber: voucherNumber,
            linkedInvoiceId: linkedInv?.id,
            linkedInvoiceNumber: linkedInv?.invoiceNumber ?? row.linkedInvoiceNumber,
            linkedCheckId: checkId,
            contactId: contact.id,
            contactName: contact.name,
            description: `${row.type === 'receipt' ? 'سند اتوماتیک دریافت' : 'سند اتوماتیک پرداخت'} ${voucherNumber} — ${contact.name}`,
            lines: built.lines,
            totalDebit: built.totalDebit,
            totalCredit: built.totalCredit,
            isBalanced: built.isBalanced,
            createdAt: nowIso,
          });

          added += 1;
        }

        return {
          ...prev,
          contacts: nextContacts,
          transactions: nextTxs,
          checks: nextChecks,
          journalVouchers: nextVouchers,
        };
      });

      notify(
        `ایمپورت تکمیل شد: ${toPersianDigits(added)} سند و سند حسابداری ثبت، ${toPersianDigits(skipped)} تکراری رد و ${toPersianDigits(failed)} نامعتبر.`
      );
      return { added, skipped, failed };
    },
    [notify]
  );

  const deleteTransaction = useCallback(
    (id: string) => {
      const target = state.transactions.find((t) => t.id === id);
      if (!target) return;
      if (!isApprovalBypassRef.current) {
        enqueuePendingDeletion({
          entityType: 'transaction',
          entityId: id,
          entityLabel: `تراکنش ${target.voucherNumber}`,
          summary: `${target.type === 'receipt' ? 'دریافت' : 'پرداخت'} — ${target.contactName} — ${toPersianDigits(target.amount.toLocaleString('en-US'))} تومان`,
        });
        return;
      }

      setState((prev) => ({
        ...prev,
        transactions: prev.transactions.filter((t) => t.id !== id),
        checks: target.linkedCheckId
          ? (prev.checks ?? []).filter((c) => c.id !== target.linkedCheckId)
          : prev.checks,
        journalVouchers: target.journalVoucherId
          ? prev.journalVouchers.filter(
              (jv) =>
                jv.id !== target.journalVoucherId ||
                jv.source === 'sale_invoice' ||
                jv.source === 'purchase_invoice'
            )
          : prev.journalVouchers,
        invoices: target.linkedInvoiceId
          ? prev.invoices.map((inv) =>
              inv.id === target.linkedInvoiceId
                ? { ...inv, paidAmount: Math.max(0, inv.paidAmount - target.amount) }
                : inv
            )
          : prev.invoices,
      }));
      notify(`سند ${target.voucherNumber} و سند حسابداری مرتبط با تأیید مدیریت حذف نهایی شد.`, 'info');
    },
    [state.transactions, enqueuePendingDeletion, notify]
  );

  const addManualJournalVoucher = useCallback(
    (
      input: CreateManualVoucherInput
    ): { ok: boolean; error?: string; voucher?: JournalVoucher } => {
      const validLines = input.lines
        .filter((l) => l.accountCode.trim() && l.accountName.trim() && (l.debit > 0 || l.credit > 0))
        .map((l, idx) => ({
          id: `jel-m-${idx + 1}`,
          accountCode: l.accountCode.trim(),
          accountName: l.accountName.trim(),
          description: l.description.trim() || input.description.trim(),
          debit: Math.max(0, Math.round(l.debit)),
          credit: Math.max(0, Math.round(l.credit)),
        }));
      if (validLines.length < 2) {
        return { ok: false, error: 'سند دستی باید حداقل شامل دو سطر (بدهکار و بستانکار) باشد.' };
      }
      const totalDebit = validLines.reduce((s, l) => s + l.debit, 0);
      const totalCredit = validLines.reduce((s, l) => s + l.credit, 0);
      if (totalDebit <= 0 || totalDebit !== totalCredit) {
        return {
          ok: false,
          error: `سند تراز نیست (اختلاف: ${toPersianDigits(Math.abs(totalDebit - totalCredit))} تومان).`,
        };
      }
      const contact = input.contactId
        ? state.contacts.find((c) => c.id === input.contactId)
        : undefined;
      const voucher: JournalVoucher = {
        id: generateId('jv-man'),
        voucherNumber: getNextJournalVoucherNumber(state.journalVouchers),
        date: input.date,
        source: 'manual',
        contactId: contact?.id,
        contactName: contact?.name,
        description: input.description.trim() || 'سند حسابداری دستی',
        lines: validLines,
        totalDebit,
        totalCredit,
        isBalanced: true,
        createdAt: new Date().toISOString(),
      };
      setState((prev) => ({
        ...prev,
        journalVouchers: [voucher, ...prev.journalVouchers],
      }));
      notify(`سند حسابداری دستی ${voucher.voucherNumber} ثبت شد.`);
      return { ok: true, voucher };
    },
    [state.contacts, state.journalVouchers, notify]
  );

  const updateJournalVoucher = useCallback(
    (
      id: string,
      input: CreateManualVoucherInput
    ): { ok: boolean; error?: string; voucher?: JournalVoucher } => {
      const target = state.journalVouchers.find((v) => v.id === id);
      if (!target) return { ok: false, error: 'سند مورد نظر یافت نشد.' };
      const validLines = input.lines
        .filter((l) => l.accountCode.trim() && l.accountName.trim() && (l.debit > 0 || l.credit > 0))
        .map((l, idx) => ({
          id: `jel-e-${Date.now()}-${idx + 1}`,
          accountCode: l.accountCode.trim(),
          accountName: l.accountName.trim(),
          description: l.description.trim() || input.description.trim(),
          debit: Math.max(0, Math.round(l.debit)),
          credit: Math.max(0, Math.round(l.credit)),
        }));
      if (validLines.length < 2) {
        return { ok: false, error: 'سند باید حداقل شامل دو سطر (بدهکار و بستانکار) باشد.' };
      }
      const totalDebit = validLines.reduce((s, l) => s + l.debit, 0);
      const totalCredit = validLines.reduce((s, l) => s + l.credit, 0);
      if (totalDebit <= 0 || totalDebit !== totalCredit) {
        return {
          ok: false,
          error: `سند تراز نیست (اختلاف: ${toPersianDigits(Math.abs(totalDebit - totalCredit))} تومان).`,
        };
      }
      const contact = input.contactId
        ? state.contacts.find((c) => c.id === input.contactId)
        : undefined;
      const updated: JournalVoucher = {
        ...target,
        date: input.date,
        contactId: contact?.id,
        contactName: contact?.name,
        description: input.description.trim() || target.description,
        lines: validLines,
        totalDebit,
        totalCredit,
        isBalanced: true,
      };
      setState((prev) => ({
        ...prev,
        journalVouchers: prev.journalVouchers.map((v) => (v.id === id ? updated : v)),
      }));
      notify(`سند حسابداری ${updated.voucherNumber} ویرایش و کدینگ آن به‌روزرسانی شد.`);
      return { ok: true, voucher: updated };
    },
    [state.journalVouchers, state.contacts, notify]
  );

  const deleteManualJournalVoucher = useCallback(
    (id: string): boolean => {
      const target = state.journalVouchers.find((v) => v.id === id);
      if (!target) return false;
      if (target.source !== 'manual') {
        notify('فقط اسناد دستی از این بخش قابل حذف مستقیم هستند؛ از مخفی‌سازی یا حذف در ماژول مبدأ استفاده کنید.', 'error');
        return false;
      }
      if (!isApprovalBypassRef.current) {
        enqueuePendingDeletion({
          entityType: 'journal_voucher',
          entityId: id,
          entityLabel: `سند حسابداری ${target.voucherNumber}`,
          summary: target.description,
          snapshot: { بدهکار: target.totalDebit, بستانکار: target.totalCredit, تاریخ: target.date },
        });
        return true;
      }
      setState((prev) => ({
        ...prev,
        journalVouchers: prev.journalVouchers.filter((v) => v.id !== id),
      }));
      notify(`سند دستی ${target.voucherNumber} با تأیید مدیریت حذف نهایی شد.`, 'info');
      return true;
    },
    [state.journalVouchers, enqueuePendingDeletion, notify]
  );

  const hideJournalVouchers = useCallback(
    (ids: string[], reason?: string): number => {
      const idSet = new Set(ids);
      if (idSet.size === 0) return 0;
      const now = new Date().toISOString();
      const trimmedReason = reason?.trim() || 'حذف موقت و مخفی‌سازی از بخش مدیریت اسناد';
      let count = 0;
      state.journalVouchers.forEach((v) => {
        if (idSet.has(v.id) && !v.isHidden) count += 1;
      });
      if (count === 0) return 0;
      setState((prev) => ({
        ...prev,
        journalVouchers: prev.journalVouchers.map((v) =>
          idSet.has(v.id) && !v.isHidden
            ? { ...v, isHidden: true, hiddenAt: now, hiddenReason: trimmedReason }
            : v
        ),
      }));
      notify(`${toPersianDigits(count)} سند مخفی شد و از تمام گزارش‌ها و دفاتر مالیاتی حذف گردید.`, 'info');
      return count;
    },
    [state.journalVouchers, notify]
  );

  const restoreJournalVouchers = useCallback(
    (ids: string[]): number => {
      const idSet = new Set(ids);
      if (idSet.size === 0) return 0;
      let count = 0;
      state.journalVouchers.forEach((v) => {
        if (idSet.has(v.id) && v.isHidden) count += 1;
      });
      if (count === 0) return 0;
      setState((prev) => ({
        ...prev,
        journalVouchers: prev.journalVouchers.map((v) =>
          idSet.has(v.id) && v.isHidden
            ? { ...v, isHidden: false, hiddenAt: undefined, hiddenReason: undefined }
            : v
        ),
      }));
      notify(`${toPersianDigits(count)} سند مجدداً فعال شد و در لیست اسناد و گزارش‌ها نمایش داده می‌شود.`);
      return count;
    },
    [state.journalVouchers, notify]
  );

  const permanentlyDeleteJournalVouchers = useCallback(
    (ids: string[]): number => {
      const idSet = new Set(ids);
      if (idSet.size === 0) return 0;
      const targets = state.journalVouchers.filter((v) => idSet.has(v.id));
      if (targets.length === 0) return 0;
      if (!isApprovalBypassRef.current) {
        let queued = 0;
        for (const t of targets) {
          const ok = enqueuePendingDeletion({
            entityType: 'journal_voucher',
            entityId: t.id,
            entityLabel: `سند حسابداری ${t.voucherNumber}`,
            summary: t.description,
            snapshot: { بدهکار: t.totalDebit, بستانکار: t.totalCredit, تاریخ: t.date },
          });
          if (ok) queued += 1;
        }
        return queued;
      }
      const count = targets.length;
      setState((prev) => ({
        ...prev,
        journalVouchers: prev.journalVouchers.filter((v) => !idSet.has(v.id)),
        invoices: prev.invoices.map((inv) =>
          inv.journalVoucherId && idSet.has(inv.journalVoucherId)
            ? { ...inv, journalVoucherId: undefined, journalVoucherNumber: undefined }
            : inv
        ),
        transactions: prev.transactions.map((tx) =>
          tx.journalVoucherId && idSet.has(tx.journalVoucherId)
            ? { ...tx, journalVoucherId: undefined, journalVoucherNumber: undefined }
            : tx
        ),
        checks: prev.checks.map((chk) =>
          chk.journalVoucherId && idSet.has(chk.journalVoucherId)
            ? { ...chk, journalVoucherId: undefined, journalVoucherNumber: undefined }
            : chk
        ),
        stockMovements: prev.stockMovements.map((m) =>
          m.journalVoucherId && idSet.has(m.journalVoucherId)
            ? { ...m, journalVoucherId: undefined, journalVoucherNumber: undefined }
            : m
        ),
      }));
      notify(`${toPersianDigits(count)} سند به صورت دائم حذف شد.`, 'info');
      return count;
    },
    [state.journalVouchers, notify]
  );

  const duplicateJournalVoucher = useCallback(
    (id: string): { ok: boolean; error?: string; voucher?: JournalVoucher } => {
      const sourceVoucher = state.journalVouchers.find((v) => v.id === id);
      if (!sourceVoucher) return { ok: false, error: 'سند مورد نظر یافت نشد.' };
      const copy: JournalVoucher = {
        id: generateId('jv-copy'),
        voucherNumber: getNextJournalVoucherNumber(state.journalVouchers),
        date: sourceVoucher.date,
        source: 'manual',
        contactId: sourceVoucher.contactId,
        contactName: sourceVoucher.contactName,
        description: `${sourceVoucher.description} (کپی از ${sourceVoucher.voucherNumber})`,
        lines: sourceVoucher.lines.map((l, idx) => ({
          ...l,
          id: `jel-c-${Date.now()}-${idx + 1}`,
        })),
        totalDebit: sourceVoucher.totalDebit,
        totalCredit: sourceVoucher.totalCredit,
        isBalanced: sourceVoucher.isBalanced,
        isHidden: false,
        createdAt: new Date().toISOString(),
      };
      setState((prev) => ({
        ...prev,
        journalVouchers: [copy, ...prev.journalVouchers],
      }));
      notify(`کپی سند ${sourceVoucher.voucherNumber} با شماره ${copy.voucherNumber} ثبت شد.`);
      return { ok: true, voucher: copy };
    },
    [state.journalVouchers, notify]
  );

  const transferAccountCoding = useCallback(
    (input: {
      fromCode: string;
      toCode: string;
      dateFrom?: string;
      dateTo?: string;
      voucherIds?: string[];
    }): { ok: boolean; error?: string; count: number; affectedVouchers: number } => {
      const fromCode = input.fromCode.trim();
      const toCode = input.toCode.trim();
      if (!fromCode || !toCode) {
        return { ok: false, error: 'کد حساب مبدأ و مقصد را انتخاب کنید.', count: 0, affectedVouchers: 0 };
      }
      if (fromCode === toCode) {
        return { ok: false, error: 'کد حساب مبدأ و مقصد نمی‌توانند یکسان باشند.', count: 0, affectedVouchers: 0 };
      }
      const targetAcc = state.accounts.find((a) => a.code === toCode);
      if (!targetAcc) {
        return { ok: false, error: 'حساب مقصد در کدینگ یافت نشد.', count: 0, affectedVouchers: 0 };
      }
      const idFilter = input.voucherIds && input.voucherIds.length > 0 ? new Set(input.voucherIds) : null;
      let count = 0;
      let affectedVouchers = 0;

      const nextVouchers = state.journalVouchers.map((v) => {
        if (v.isHidden) return v;
        if (idFilter && !idFilter.has(v.id)) return v;
        if (input.dateFrom && v.date < input.dateFrom) return v;
        if (input.dateTo && v.date > input.dateTo) return v;
        let touched = false;
        const nextLines = v.lines.map((l) => {
          if (l.accountCode === fromCode) {
            count += 1;
            touched = true;
            return { ...l, accountCode: targetAcc.code, accountName: targetAcc.name };
          }
          return l;
        });
        if (!touched) return v;
        affectedVouchers += 1;
        return { ...v, lines: nextLines };
      });

      if (count === 0) {
        return { ok: false, error: 'هیچ سطری با کد مبدأ در محدوده انتخاب‌شده یافت نشد.', count: 0, affectedVouchers: 0 };
      }
      setState((prev) => ({ ...prev, journalVouchers: nextVouchers }));
      notify(
        `${toPersianDigits(count)} سطر در ${toPersianDigits(affectedVouchers)} سند از کد ${fromCode} به ${targetAcc.code} منتقل شد.`
      );
      return { ok: true, count, affectedVouchers };
    },
    [state.accounts, state.journalVouchers, notify]
  );

  const mergeJournalVouchers = useCallback(
    (input: {
      voucherIds: string[];
      date: string;
      description: string;
      consolidateByAccount: boolean;
      originalAction: 'hide' | 'delete';
    }): { ok: boolean; error?: string; voucher?: JournalVoucher } => {
      const idSet = new Set(input.voucherIds);
      const sources = state.journalVouchers.filter((v) => idSet.has(v.id) && !v.isHidden);
      if (sources.length < 2) {
        return { ok: false, error: 'برای ادغام، حداقل دو سند فعال باید انتخاب شود.' };
      }

      let mergedLines: JournalVoucher['lines'] = [];
      if (input.consolidateByAccount) {
        const grouped = new Map<
          string,
          { accountCode: string; accountName: string; debit: number; credit: number; descriptions: string[] }
        >();
        for (const v of sources) {
          for (const l of v.lines) {
            const key = l.accountCode || l.accountName;
            const cur = grouped.get(key) ?? {
              accountCode: l.accountCode,
              accountName: l.accountName,
              debit: 0,
              credit: 0,
              descriptions: [],
            };
            cur.debit += l.debit;
            cur.credit += l.credit;
            const desc = l.description || v.description;
            if (desc && cur.descriptions.length < 3 && !cur.descriptions.includes(desc)) {
              cur.descriptions.push(desc);
            }
            grouped.set(key, cur);
          }
        }
        let idx = 1;
        grouped.forEach((g) => {
          const lineDesc = g.descriptions.join(' | ') || input.description.trim();
          if (g.debit > 0) {
            mergedLines.push({
              id: `jel-mg-${Date.now()}-${idx++}`,
              accountCode: g.accountCode,
              accountName: g.accountName,
              description: lineDesc,
              debit: g.debit,
              credit: 0,
            });
          }
          if (g.credit > 0) {
            mergedLines.push({
              id: `jel-mg-${Date.now()}-${idx++}`,
              accountCode: g.accountCode,
              accountName: g.accountName,
              description: lineDesc,
              debit: 0,
              credit: g.credit,
            });
          }
        });
      } else {
        let idx = 1;
        for (const v of sources) {
          for (const l of v.lines) {
            mergedLines.push({
              id: `jel-mg-${Date.now()}-${idx++}`,
              accountCode: l.accountCode,
              accountName: l.accountName,
              description: `${l.description || v.description} (${v.voucherNumber})`,
              debit: l.debit,
              credit: l.credit,
            });
          }
        }
      }

      const totalDebit = mergedLines.reduce((s, l) => s + l.debit, 0);
      const totalCredit = mergedLines.reduce((s, l) => s + l.credit, 0);
      const nums = sources.map((s) => s.voucherNumber).join('، ');
      const mergedVoucher: JournalVoucher = {
        id: generateId('jv-merge'),
        voucherNumber: getNextJournalVoucherNumber(state.journalVouchers),
        date: input.date || sources[0].date,
        source: 'manual',
        description: input.description.trim() || `سند ادغامی از اسناد: ${nums}`,
        lines: mergedLines,
        totalDebit,
        totalCredit,
        isBalanced: totalDebit === totalCredit && totalDebit > 0,
        isHidden: false,
        createdAt: new Date().toISOString(),
      };

      const now = new Date().toISOString();
      setState((prev) => {
        const remaining =
          input.originalAction === 'delete'
            ? prev.journalVouchers.filter((v) => !idSet.has(v.id))
            : prev.journalVouchers.map((v) =>
                idSet.has(v.id)
                  ? {
                      ...v,
                      isHidden: true,
                      hiddenAt: now,
                      hiddenReason: `ادغام‌شده در سند ${mergedVoucher.voucherNumber}`,
                    }
                  : v
              );
        return {
          ...prev,
          journalVouchers: [mergedVoucher, ...remaining],
          ...(input.originalAction === 'delete'
            ? {
                invoices: prev.invoices.map((inv) =>
                  inv.journalVoucherId && idSet.has(inv.journalVoucherId)
                    ? { ...inv, journalVoucherId: mergedVoucher.id, journalVoucherNumber: mergedVoucher.voucherNumber }
                    : inv
                ),
                transactions: prev.transactions.map((tx) =>
                  tx.journalVoucherId && idSet.has(tx.journalVoucherId)
                    ? { ...tx, journalVoucherId: mergedVoucher.id, journalVoucherNumber: mergedVoucher.voucherNumber }
                    : tx
                ),
                checks: prev.checks.map((chk) =>
                  chk.journalVoucherId && idSet.has(chk.journalVoucherId)
                    ? { ...chk, journalVoucherId: mergedVoucher.id, journalVoucherNumber: mergedVoucher.voucherNumber }
                    : chk
                ),
                stockMovements: prev.stockMovements.map((m) =>
                  m.journalVoucherId && idSet.has(m.journalVoucherId)
                    ? { ...m, journalVoucherId: mergedVoucher.id, journalVoucherNumber: mergedVoucher.voucherNumber }
                    : m
                ),
              }
            : {}),
        };
      });

      notify(
        `${toPersianDigits(sources.length)} سند در سند ${mergedVoucher.voucherNumber} ادغام شد.`
      );
      return { ok: true, voucher: mergedVoucher };
    },
    [state.journalVouchers, notify]
  );

  const renumberJournalVouchers = useCallback(
    (input: {
      sortBy: 'date' | 'voucherNumber' | 'totalDebit' | 'source';
      direction: 'asc' | 'desc';
      startNumber?: number;
    }): { ok: boolean; count: number } => {
      const startNum = Math.max(1, Math.floor(input.startNumber ?? 1001));
      const active = state.journalVouchers.filter((v) => !v.isHidden);
      const hidden = state.journalVouchers.filter((v) => v.isHidden);
      const dir = input.direction === 'asc' ? 1 : -1;

      const parseNum = (s: string) => {
        const en = String(s ?? '').replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 1776));
        const m = en.match(/(\d+)/);
        return m ? Number(m[1]) : 0;
      };

      const sorted = [...active].sort((a, b) => {
        if (input.sortBy === 'date') {
          const cmp = a.date.localeCompare(b.date);
          return cmp !== 0 ? cmp * dir : (a.createdAt.localeCompare(b.createdAt)) * dir;
        }
        if (input.sortBy === 'totalDebit') {
          return (a.totalDebit - b.totalDebit) * dir;
        }
        if (input.sortBy === 'source') {
          const cmp = a.source.localeCompare(b.source);
          return cmp !== 0 ? cmp * dir : a.date.localeCompare(b.date) * dir;
        }
        return (parseNum(a.voucherNumber) - parseNum(b.voucherNumber)) * dir;
      });

      const numberById = new Map<string, string>();
      const renumbered = sorted.map((v, idx) => {
        const newNum = `س-${toPersianDigits(startNum + idx)}`;
        numberById.set(v.id, newNum);
        return { ...v, voucherNumber: newNum };
      });

      setState((prev) => ({
        ...prev,
        journalVouchers: [...renumbered, ...hidden],
        invoices: prev.invoices.map((inv) =>
          inv.journalVoucherId && numberById.has(inv.journalVoucherId)
            ? { ...inv, journalVoucherNumber: numberById.get(inv.journalVoucherId) }
            : inv
        ),
        transactions: prev.transactions.map((tx) =>
          tx.journalVoucherId && numberById.has(tx.journalVoucherId)
            ? { ...tx, journalVoucherNumber: numberById.get(tx.journalVoucherId) }
            : tx
        ),
        checks: prev.checks.map((chk) =>
          chk.journalVoucherId && numberById.has(chk.journalVoucherId)
            ? { ...chk, journalVoucherNumber: numberById.get(chk.journalVoucherId) }
            : chk
        ),
        stockMovements: prev.stockMovements.map((m) =>
          m.journalVoucherId && numberById.has(m.journalVoucherId)
            ? { ...m, journalVoucherNumber: numberById.get(m.journalVoucherId) }
            : m
        ),
      }));

      notify(`${toPersianDigits(renumbered.length)} سند مرتب‌سازی و مجدداً شماره‌گذاری شد.`);
      return { ok: true, count: renumbered.length };
    },
    [state.journalVouchers, notify]
  );

  const syncMissingJournalVouchers = useCallback((): { created: number; linked: number } => {
    let created = 0;
    let linked = 0;

    setState((prev) => {
      const nextVouchers = [...prev.journalVouchers];
      let offset = 0;

      // 1. Ensure all invoices have linked journal vouchers
      const nextInvoices = prev.invoices.map((inv) => {
        const existing = nextVouchers.find((v) => v.linkedInvoiceId === inv.id);
        if (existing) {
          if (inv.journalVoucherId !== existing.id) linked += 1;
          return {
            ...inv,
            journalVoucherId: existing.id,
            journalVoucherNumber: existing.voucherNumber,
          };
        }
        const jvId = generateId('jv');
        const jvNumber = getNextJournalVoucherNumber(prev.journalVouchers, offset++);
        const built = buildInvoiceJournalLines({
          invoiceType: inv.type,
          invoiceNumber: inv.invoiceNumber,
          contactName: inv.contactName,
          subtotal: inv.subtotal,
          discount: inv.discount,
          taxPercent: inv.taxPercent,
          taxAmount: inv.taxAmount,
          serviceFee: inv.serviceFee,
          hourlyFee: inv.hourlyFee,
          packagingFee: inv.packagingFee,
          deliveryFee: inv.deliveryFee,
          settlementLines: inv.settlementLines ?? [],
          financialAccounts: prev.financialAccounts,
        });
        nextVouchers.unshift({
          id: jvId,
          voucherNumber: jvNumber,
          date: inv.date,
          source: inv.type === 'sale' ? 'sale_invoice' : 'purchase_invoice',
          linkedInvoiceId: inv.id,
          linkedInvoiceNumber: inv.invoiceNumber,
          contactId: inv.contactId,
          contactName: inv.contactName,
          description: `سند اتوماتیک ${inv.type === 'sale' ? 'فاکتور فروش' : 'فاکتور خرید'} ${inv.invoiceNumber}`,
          lines: built.lines,
          totalDebit: built.totalDebit,
          totalCredit: built.totalCredit,
          isBalanced: built.isBalanced,
          createdAt: inv.createdAt,
        });
        created += 1;
        return { ...inv, journalVoucherId: jvId, journalVoucherNumber: jvNumber };
      });

      // 2. Ensure all standalone transactions have linked journal vouchers
      const { newVouchers: txVouchers, txLinks } = buildVouchersForUnlinkedTransactions(
        prev.transactions,
        nextVouchers,
        prev.financialAccounts
      );
      created += txVouchers.length;
      nextVouchers.unshift(...txVouchers);

      const nextTransactions = prev.transactions.map((tx) => {
        if (tx.journalVoucherId) return tx;
        const direct = txLinks.get(tx.id);
        if (direct) {
          linked += 1;
          return { ...tx, journalVoucherId: direct.id, journalVoucherNumber: direct.number };
        }
        if (tx.linkedInvoiceId) {
          const invJv = nextVouchers.find((v) => v.linkedInvoiceId === tx.linkedInvoiceId);
          if (invJv) {
            linked += 1;
            return { ...tx, journalVoucherId: invJv.id, journalVoucherNumber: invJv.voucherNumber };
          }
        }
        return tx;
      });

      // 3. Ensure non-opening, standalone checks have linked journal vouchers
      const nextChecks = (prev.checks ?? []).map((chk) => {
        if (chk.isOpening || chk.linkedTransactionId) return chk;
        const existing = nextVouchers.find((v) => v.linkedCheckId === chk.id);
        if (existing) {
          if (chk.journalVoucherId !== existing.id) linked += 1;
          return {
            ...chk,
            journalVoucherId: existing.id,
            journalVoucherNumber: existing.voucherNumber,
          };
        }
        const built = buildCheckEventJournalLines({
          check: chk,
          event: 'register',
          financialAccounts: prev.financialAccounts,
        });
        if (!built) return chk;
        const jvId = generateId('jv');
        const jvNumber = getNextJournalVoucherNumber(nextVouchers);
        nextVouchers.unshift({
          id: jvId,
          voucherNumber: jvNumber,
          date: chk.issueDate || todayISODate(),
          source: 'check',
          linkedCheckId: chk.id,
          linkedCheckSerial: chk.serialNumber,
          contactId: chk.contactId,
          contactName: chk.contactName,
          description: built.description,
          lines: built.lines,
          totalDebit: built.totalDebit,
          totalCredit: built.totalCredit,
          isBalanced: built.isBalanced,
          createdAt: chk.createdAt,
        });
        created += 1;
        return { ...chk, journalVoucherId: jvId, journalVoucherNumber: jvNumber };
      });

      // 4. Ensure stock adjustment movements have linked journal vouchers
      const nextMovements = prev.stockMovements.map((m) => {
        if (m.type !== 'adjustment_in' && m.type !== 'adjustment_out') return m;
        const existing = nextVouchers.find((v) => v.linkedStockMovementId === m.id);
        if (existing) {
          if (m.journalVoucherId !== existing.id) linked += 1;
          return {
            ...m,
            journalVoucherId: existing.id,
            journalVoucherNumber: existing.voucherNumber,
          };
        }
        const built = buildStockAdjustmentJournalLines({ movement: m });
        if (!built) return m;
        const jvId = generateId('jv');
        const jvNumber = getNextJournalVoucherNumber(nextVouchers);
        nextVouchers.unshift({
          id: jvId,
          voucherNumber: jvNumber,
          date: m.date,
          source: 'stock_adjustment',
          linkedStockMovementId: m.id,
          description: m.note ? `${built.description} (${m.note})` : built.description,
          lines: built.lines,
          totalDebit: built.totalDebit,
          totalCredit: built.totalCredit,
          isBalanced: built.isBalanced,
          createdAt: m.createdAt,
        });
        created += 1;
        return { ...m, journalVoucherId: jvId, journalVoucherNumber: jvNumber };
      });

      return {
        ...prev,
        invoices: nextInvoices,
        transactions: nextTransactions,
        checks: nextChecks,
        stockMovements: nextMovements,
        journalVouchers: nextVouchers,
      };
    });

    notify(
      created > 0 || linked > 0
        ? `همگام‌سازی انجام شد: ${toPersianDigits(created)} سند جدید صادر و ${toPersianDigits(linked)} ارتباط اصلاح شد.`
        : 'تمامی عملیات و فاکتورها دارای سند حسابداری معتبر و متصل هستند.',
      created > 0 || linked > 0 ? 'success' : 'info'
    );
    return { created, linked };
  }, [notify]);

  const updateSettings = useCallback(
    (input: Partial<StoreSettings>) => {
      setState((prev) => {
        const diffs: UserActivityDiff[] = [];
        for (const key of Object.keys(input) as Array<keyof StoreSettings>) {
          const beforeVal = prev.settings[key];
          const afterVal = input[key];
          if (JSON.stringify(beforeVal) !== JSON.stringify(afterVal)) {
            diffs.push({
              field: String(key),
              label: String(key),
              before: beforeVal === undefined ? '—' : typeof beforeVal === 'object' ? 'پیکربندی قبلی' : String(beforeVal),
              after: afterVal === undefined ? '—' : typeof afterVal === 'object' ? 'پیکربندی جدید' : String(afterVal),
            });
          }
        }
        const activity =
          diffs.length > 0
            ? buildUserActivityEntry({
                action: 'settings',
                module: 'settings',
                entityRef: 'store_settings',
                summary: `ویرایش تنظیمات نرم‌افزار (${toPersianDigits(diffs.length)} مورد)`,
                diffs: diffs.slice(0, 15),
              })
            : null;
        return {
          ...prev,
          settings: { ...prev.settings, ...input },
          userActivityLogs: activity
            ? [activity, ...(prev.userActivityLogs ?? [])].slice(0, 500)
            : prev.userActivityLogs,
        };
      });
      notify('تنظیمات نرم‌افزار با موفقیت ذخیره شد.');
    },
    [buildUserActivityEntry, notify]
  );

  const addReminder = useCallback(
    (
      input: Omit<ReminderItem, 'id' | 'createdAt' | 'updatedAt' | 'followUps' | 'smsLogs'>
    ): ReminderItem => {
      const now = new Date().toISOString();
      const created: ReminderItem = {
        ...input,
        id: `rem_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        followUps: [],
        smsLogs: [],
        createdAt: now,
        updatedAt: now,
        completedAt: input.status === 'done' ? now : undefined,
      };
      setState((prev) => ({
        ...prev,
        reminders: [created, ...(prev.reminders ?? [])],
      }));
      notify(input.kind === 'note' ? 'یادداشت جدید ثبت شد.' : 'یادآوری جدید ثبت شد.');
      return created;
    },
    [notify]
  );

  const updateReminder = useCallback(
    (id: string, input: Partial<Omit<ReminderItem, 'id' | 'createdAt'>>) => {
      const now = new Date().toISOString();
      setState((prev) => ({
        ...prev,
        reminders: (prev.reminders ?? []).map((item) => {
          if (item.id !== id) return item;
          const nextStatus = input.status ?? item.status;
          return {
            ...item,
            ...input,
            updatedAt: now,
            completedAt:
              nextStatus === 'done' ? item.completedAt || now : input.status ? undefined : item.completedAt,
          };
        }),
      }));
      notify('تغییرات با موفقیت ذخیره شد.');
    },
    [notify]
  );

  const deleteReminder = useCallback(
    (id: string) => {
      if (!isApprovalBypassRef.current) {
        const target = (stateRef.current.reminders ?? []).find((item) => item.id === id);
        enqueuePendingDeletion({
          entityType: 'reminder',
          entityId: id,
          entityLabel: target ? `یادآوری: ${target.title}` : `یادآوری ${id}`,
        });
        return;
      }
      setState((prev) => ({
        ...prev,
        reminders: (prev.reminders ?? []).filter((item) => item.id !== id),
      }));
      notify('مورد انتخاب‌شده با تأیید مدیریت حذف نهایی شد.', 'info');
    },
    [enqueuePendingDeletion, notify]
  );

  const addReminderFollowUp = useCallback(
    (id: string, note: string, statusAfter?: ReminderStatus, authorName?: string) => {
      const now = new Date().toISOString();
      const logEntry: ReminderFollowUpLog = {
        id: `fu_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        note: note.trim(),
        statusAfter,
        authorName,
        createdAt: now,
      };
      setState((prev) => ({
        ...prev,
        reminders: (prev.reminders ?? []).map((item) => {
          if (item.id !== id) return item;
          const nextStatus = statusAfter ?? item.status;
          return {
            ...item,
            status: nextStatus,
            followUps: [logEntry, ...(item.followUps ?? [])],
            updatedAt: now,
            completedAt:
              nextStatus === 'done' ? item.completedAt || now : statusAfter ? undefined : item.completedAt,
          };
        }),
      }));
      notify('گزارش پیگیری ثبت شد.');
    },
    [notify]
  );

  const logReminderSms = useCallback(
    (id: string, entry: Omit<ReminderSmsLog, 'id' | 'sentAt'>) => {
      const now = new Date().toISOString();
      const smsLog: ReminderSmsLog = {
        ...entry,
        id: `sms_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        sentAt: now,
      };
      setState((prev) => ({
        ...prev,
        reminders: (prev.reminders ?? []).map((item) =>
          item.id === id
            ? { ...item, smsLogs: [smsLog, ...(item.smsLogs ?? [])], updatedAt: now }
            : item
        ),
      }));
    },
    []
  );

  const addAccount = useCallback(
    (input: Omit<AccountNode, 'id'>): { ok: boolean; error?: string } => {
      const trimmedCode = input.code.trim();
      const trimmedName = input.name.trim();
      if (!trimmedCode || !trimmedName) {
        return { ok: false, error: 'کد و عنوان حساب الزامی است.' };
      }
      if (state.accounts.some((a) => a.code === trimmedCode)) {
        return { ok: false, error: 'این کد حساب قبلاً در کدینگ ثبت شده است.' };
      }
      const newAcc: AccountNode = {
        ...input,
        id: generateId('acc'),
        code: trimmedCode,
        name: trimmedName,
      };
      setState((prev) => ({
        ...prev,
        accounts: [...prev.accounts, newAcc].sort((a, b) => a.code.localeCompare(b.code)),
      }));
      notify(`حساب «${newAcc.name}» به کدینگ حسابداری اضافه شد.`);
      return { ok: true };
    },
    [state.accounts, notify]
  );

  const updateAccount = useCallback(
    (
      id: string,
      input: Partial<Omit<AccountNode, 'id'>>
    ): { ok: boolean; error?: string } => {
      if (input.code && state.accounts.some((a) => a.id !== id && a.code === input.code?.trim())) {
        return { ok: false, error: 'کد حساب تکراری است.' };
      }
      setState((prev) => ({
        ...prev,
        accounts: prev.accounts
          .map((a) => (a.id === id ? { ...a, ...input } : a))
          .sort((a, b) => a.code.localeCompare(b.code)),
      }));
      notify('اطلاعات حساب بروزرسانی شد.');
      return { ok: true };
    },
    [state.accounts, notify]
  );

  const deleteAccount = useCallback(
    (id: string): boolean => {
      const target = state.accounts.find((a) => a.id === id);
      if (!target) return false;
      if (target.isSystem) {
        notify('حساب‌های پایه‌ای سیستم قابل حذف نیستند.', 'error');
        return false;
      }
      if (state.accounts.some((a) => a.parentId === id)) {
        notify('ابتدا زیرمجموعه‌های این حساب را حذف کنید.', 'error');
        return false;
      }
      if (!isApprovalBypassRef.current) {
        enqueuePendingDeletion({
          entityType: 'account',
          entityId: id,
          entityLabel: `حساب ${target.code} — ${target.name}`,
        });
        return true;
      }
      setState((prev) => ({
        ...prev,
        accounts: prev.accounts.filter((a) => a.id !== id),
      }));
      notify(`حساب «${target.name}» با تأیید مدیریت حذف نهایی شد.`, 'info');
      return true;
    },
    [state.accounts, enqueuePendingDeletion, notify]
  );

  const addWarehouse = useCallback(
    (input: Omit<Warehouse, 'id' | 'createdAt'>): { ok: boolean; error?: string } => {
      const code = input.code.trim();
      const name = input.name.trim();
      if (!code || !name) {
        return { ok: false, error: 'کد و نام انبار الزامی است.' };
      }
      if (state.warehouses.some((w) => w.code.trim().toLowerCase() === code.toLowerCase())) {
        return { ok: false, error: 'این کد انبار قبلاً ثبت شده است.' };
      }
      const newWarehouse: Warehouse = {
        ...input,
        id: generateId('wh'),
        code,
        name,
        createdAt: new Date().toISOString(),
      };
      setState((prev) => ({
        ...prev,
        warehouses: [
          ...(input.isDefault
            ? prev.warehouses.map((w) => ({ ...w, isDefault: false }))
            : prev.warehouses),
          newWarehouse,
        ],
      }));
      notify(`انبار «${newWarehouse.name}» با موفقیت ایجاد شد.`);
      return { ok: true };
    },
    [state.warehouses, notify]
  );

  const updateWarehouse = useCallback(
    (
      id: string,
      input: Partial<Omit<Warehouse, 'id' | 'createdAt'>>
    ): { ok: boolean; error?: string } => {
      if (
        input.code &&
        state.warehouses.some(
          (w) => w.id !== id && w.code.trim().toLowerCase() === input.code?.trim().toLowerCase()
        )
      ) {
        return { ok: false, error: 'کد انبار تکراری است.' };
      }
      const oldWh = state.warehouses.find((w) => w.id === id);
      setState((prev) => {
        const updatedWarehouses = prev.warehouses.map((w) => {
          if (w.id === id) return { ...w, ...input };
          if (input.isDefault) return { ...w, isDefault: false };
          return w;
        });
        const newCode = input.code?.trim();
        return {
          ...prev,
          warehouses: updatedWarehouses,
          products:
            oldWh && newCode && oldWh.code !== newCode
              ? prev.products.map((p) =>
                  p.warehouseNumber === oldWh.code ? { ...p, warehouseNumber: newCode } : p
                )
              : prev.products,
        };
      });
      notify('اطلاعات انبار بروزرسانی شد.');
      return { ok: true };
    },
    [state.warehouses, notify]
  );

  const deleteWarehouse = useCallback(
    (id: string): boolean => {
      const target = state.warehouses.find((w) => w.id === id);
      if (!target) return false;
      if (target.isDefault) {
        notify('انبار پیش‌فرض سیستم قابل حذف نیست. ابتدا انبار دیگری را پیش‌فرض کنید.', 'error');
        return false;
      }
      const usedByProduct = state.products.some(
        (p) => p.warehouseNumber === target.code || p.warehouseNumber === target.name
      );
      if (usedByProduct) {
        notify('این انبار دارای کالاهای منتسب است و قابل حذف نیست.', 'error');
        return false;
      }
      if (!isApprovalBypassRef.current) {
        enqueuePendingDeletion({
          entityType: 'warehouse',
          entityId: id,
          entityLabel: `انبار ${target.name}`,
          summary: `کد انبار: ${target.code}`,
        });
        return true;
      }
      setState((prev) => ({
        ...prev,
        warehouses: prev.warehouses.filter((w) => w.id !== id),
      }));
      notify(`انبار «${target.name}» با تأیید مدیریت حذف نهایی شد.`, 'info');
      return true;
    },
    [state.warehouses, state.products, enqueuePendingDeletion, notify]
  );

  const addBranch = useCallback(
    (input: Omit<Branch, 'id' | 'createdAt'>): { ok: boolean; error?: string; branch?: Branch } => {
      const code = input.code.trim();
      const name = input.name.trim();
      if (!code || !name) {
        return { ok: false, error: 'کد و نام شعبه الزامی است.' };
      }
      const existing = state.branches ?? [];
      if (existing.some((b) => b.code.trim().toLowerCase() === code.toLowerCase())) {
        return { ok: false, error: 'این کد شعبه قبلاً ثبت شده است.' };
      }
      const newBranch: Branch = {
        ...input,
        id: generateId('br'),
        code,
        name,
        createdAt: new Date().toISOString(),
      };
      setState((prev) => ({
        ...prev,
        branches: [
          ...(input.isMain
            ? (prev.branches ?? []).map((b) => ({ ...b, isMain: false }))
            : (prev.branches ?? [])),
          newBranch,
        ],
      }));
      notify(`شعبه «${newBranch.name}» با موفقیت ایجاد شد.`);
      return { ok: true, branch: newBranch };
    },
    [state.branches, notify]
  );

  const updateBranch = useCallback(
    (
      id: string,
      input: Partial<Omit<Branch, 'id' | 'createdAt'>>
    ): { ok: boolean; error?: string } => {
      const existing = state.branches ?? [];
      if (
        input.code &&
        existing.some(
          (b) => b.id !== id && b.code.trim().toLowerCase() === input.code?.trim().toLowerCase()
        )
      ) {
        return { ok: false, error: 'کد شعبه تکراری است.' };
      }
      setState((prev) => ({
        ...prev,
        branches: (prev.branches ?? []).map((b) => {
          if (b.id === id) return { ...b, ...input };
          if (input.isMain) return { ...b, isMain: false };
          return b;
        }),
      }));
      notify('اطلاعات شعبه بروزرسانی شد.');
      return { ok: true };
    },
    [state.branches, notify]
  );

  const deleteBranch = useCallback(
    (id: string): boolean => {
      const branches = state.branches ?? [];
      const target = branches.find((b) => b.id === id);
      if (!target) return false;
      if (target.isMain) {
        notify('شعبه مرکزی قابل حذف نیست. ابتدا شعبه دیگری را اصلی کنید.', 'error');
        return false;
      }
      const hasWarehouses = state.warehouses.some((w) => w.branchId === id);
      if (hasWarehouses) {
        notify('این شعبه دارای انبارهای زیرمجموعه است و قابل حذف نیست.', 'error');
        return false;
      }
      if (!isApprovalBypassRef.current) {
        enqueuePendingDeletion({
          entityType: 'branch',
          entityId: id,
          entityLabel: `شعبه ${target.name}`,
          summary: `کد شعبه: ${target.code}`,
        });
        return true;
      }
      setState((prev) => ({
        ...prev,
        branches: (prev.branches ?? []).filter((b) => b.id !== id),
      }));
      notify(`شعبه «${target.name}» با تأیید مدیریت حذف نهایی شد.`, 'info');
      return true;
    },
    [state.branches, state.warehouses, enqueuePendingDeletion, notify]
  );

  const addWarehouseLocation = useCallback(
    (
      warehouseId: string,
      input: Omit<WarehouseLocation, 'id'>
    ): { ok: boolean; error?: string } => {
      const code = input.code.trim();
      const name = input.name.trim();
      if (!code || !name) {
        return { ok: false, error: 'کد و نام لوکیشن الزامی است.' };
      }
      const wh = state.warehouses.find((w) => w.id === warehouseId);
      if (!wh) return { ok: false, error: 'انبار انتخاب‌شده یافت نشد.' };
      const existingLocs = wh.locations ?? [];
      if (existingLocs.some((l) => l.code.trim().toLowerCase() === code.toLowerCase())) {
        return { ok: false, error: 'کد لوکیشن در این انبار تکراری است.' };
      }
      const newLoc: WarehouseLocation = {
        ...input,
        id: generateId('loc'),
        code,
        name,
      };
      setState((prev) => ({
        ...prev,
        warehouses: prev.warehouses.map((w) =>
          w.id === warehouseId ? { ...w, locations: [...(w.locations ?? []), newLoc] } : w
        ),
      }));
      notify(`لوکیشن «${newLoc.name}» در انبار «${wh.name}» ثبت شد.`);
      return { ok: true };
    },
    [state.warehouses, notify]
  );

  const updateWarehouseLocation = useCallback(
    (
      warehouseId: string,
      locationId: string,
      input: Partial<Omit<WarehouseLocation, 'id'>>
    ): { ok: boolean; error?: string } => {
      const wh = state.warehouses.find((w) => w.id === warehouseId);
      if (!wh) return { ok: false, error: 'انبار یافت نشد.' };
      if (
        input.code &&
        (wh.locations ?? []).some(
          (l) =>
            l.id !== locationId &&
            l.code.trim().toLowerCase() === input.code?.trim().toLowerCase()
        )
      ) {
        return { ok: false, error: 'کد لوکیشن تکراری است.' };
      }
      setState((prev) => ({
        ...prev,
        warehouses: prev.warehouses.map((w) =>
          w.id === warehouseId
            ? {
                ...w,
                locations: (w.locations ?? []).map((l) =>
                  l.id === locationId ? { ...l, ...input } : l
                ),
              }
            : w
        ),
      }));
      notify('اطلاعات لوکیشن بروزرسانی شد.');
      return { ok: true };
    },
    [state.warehouses, notify]
  );

  const deleteWarehouseLocation = useCallback(
    (warehouseId: string, locationId: string): boolean => {
      const key = makeLocationKey(warehouseId, locationId);
      const hasStock = state.products.some((p) => (p.locationStock?.[key] ?? 0) > 0);
      if (hasStock) {
        notify('این لوکیشن دارای موجودی کالا است. ابتدا موجودی آن را منتقل کنید.', 'error');
        return false;
      }
      if (!isApprovalBypassRef.current) {
        const wh = stateRef.current.warehouses.find((w) => w.id === warehouseId);
        const loc = wh?.locations?.find((l) => l.id === locationId);
        enqueuePendingDeletion({
          entityType: 'warehouse_location',
          entityId: locationId,
          parentId: warehouseId,
          entityLabel: `لوکیشن ${loc?.name || locationId} (${wh?.name || ''})`,
        });
        return true;
      }
      setState((prev) => ({
        ...prev,
        warehouses: prev.warehouses.map((w) =>
          w.id === warehouseId
            ? { ...w, locations: (w.locations ?? []).filter((l) => l.id !== locationId) }
            : w
        ),
      }));
      notify('لوکیشن با تأیید مدیریت حذف نهایی شد.', 'info');
      return true;
    },
    [state.products, enqueuePendingDeletion, notify]
  );

  const createWarehouseTransfer = useCallback(
    (input: {
      date: string;
      fromWarehouseId: string;
      fromLocationId?: string;
      toWarehouseId: string;
      toLocationId?: string;
      reason: WarehouseTransferReason;
      status: WarehouseTransferStatus;
      items: { productId: string; quantity: number }[];
      affectsSellableStock?: boolean;
      createJournalEntry?: boolean;
      driverOrCourier?: string;
      notes?: string;
    }): { ok: boolean; error?: string; transfer?: WarehouseTransfer } => {
      const fromWh = state.warehouses.find((w) => w.id === input.fromWarehouseId);
      const toWh = state.warehouses.find((w) => w.id === input.toWarehouseId);
      if (!fromWh || !toWh) {
        return { ok: false, error: 'انبار مبدأ یا مقصد نامعتبر است.' };
      }
      const fromLoc = input.fromLocationId
        ? fromWh.locations?.find((l) => l.id === input.fromLocationId)
        : undefined;
      const toLoc = input.toLocationId
        ? toWh.locations?.find((l) => l.id === input.toLocationId)
        : undefined;

      if (
        fromWh.id === toWh.id &&
        (fromLoc?.id ?? 'root') === (toLoc?.id ?? 'root')
      ) {
        return { ok: false, error: 'مبدأ و مقصد انتقال نمی‌توانند کاملاً یکسان باشند.' };
      }

      const validItems = input.items.filter((it) => it.productId && it.quantity > 0);
      if (validItems.length === 0) {
        return { ok: false, error: 'حداقل یک کالا با مقدار معتبر برای انتقال انتخاب کنید.' };
      }

      const transferId = generateId('trf');
      const nowIso = new Date().toISOString();
      const allocatedTrf = allocateNextDocumentNumber(state, 'warehouse_transfer', 'ح');
      const transferNumber = allocatedTrf.number;
      const fromKey = makeLocationKey(fromWh.id, fromLoc?.id);
      const toKey = makeLocationKey(toWh.id, toLoc?.id);

      const destIsLoss = isNonSellableDestination(toWh, toLoc);
      const shouldDeductSellable =
        input.affectsSellableStock !== undefined ? input.affectsSellableStock : destIsLoss;

      const builtItems: WarehouseTransfer['items'] = [];
      let totalValue = 0;
      for (const line of validItems) {
        const prod = state.products.find((p) => p.id === line.productId);
        if (!prod) continue;
        const unitCost = prod.purchasePrice;
        const lineValue = unitCost * line.quantity;
        totalValue += lineValue;
        builtItems.push({
          productId: prod.id,
          productName: prod.name,
          sku: prod.sku,
          unit: prod.unit,
          quantity: line.quantity,
          unitCost,
          lineValue,
        });
      }

      if (builtItems.length === 0) {
        return { ok: false, error: 'کالاهای انتخاب‌شده در سیستم یافت نشدند.' };
      }

      let journalVoucher: JournalVoucher | undefined;
      if (input.createJournalEntry && destIsLoss && totalValue > 0) {
        const voucherNumber = getNextJournalVoucherNumber(state.journalVouchers);
        const destKind = toLoc?.type ?? toWh.type;
        const debitAccount =
          destKind === 'waste'
            ? { code: '۵۲۴', name: 'هزینه ضایعات و خرابی کالا' }
            : destKind === 'theft_loss'
              ? { code: '۵۲۵', name: 'هزینه کسری، سرقت و مفقودی انبار' }
              : { code: '۲۱۱۲۰۱', name: 'حساب‌های پرداختنی / برگشت به تأمین‌کننده' };

        const voucherLines = [
          {
            id: generateId('jl'),
            accountCode: debitAccount.code,
            accountName: debitAccount.name,
            description: `${WAREHOUSE_TRANSFER_REASON_LABELS[input.reason]} — حواله ${transferNumber}`,
            debit: totalValue,
            credit: 0,
          },
          {
            id: generateId('jl'),
            accountCode: '۱۱۳',
            accountName: 'موجودی کالا',
            description: `خروج از ${fromWh.name}${fromLoc ? ` (${fromLoc.name})` : ''} به ${toWh.name}${toLoc ? ` (${toLoc.name})` : ''}`,
            debit: 0,
            credit: totalValue,
          },
        ];
        journalVoucher = {
          id: generateId('jv'),
          voucherNumber,
          date: input.date,
          source: 'stock_adjustment',
          description: `حواله انتقال بین انبار ${transferNumber} — ${WAREHOUSE_TRANSFER_REASON_LABELS[input.reason]}`,
          lines: voucherLines,
          totalDebit: totalValue,
          totalCredit: totalValue,
          isBalanced: true,
          createdAt: nowIso,
        };
      }

      const transfer: WarehouseTransfer = {
        id: transferId,
        transferNumber,
        date: input.date,
        fromBranchId: fromWh.branchId,
        fromWarehouseId: fromWh.id,
        fromWarehouseName: fromWh.name,
        fromLocationId: fromLoc?.id,
        fromLocationName: fromLoc?.name,
        toBranchId: toWh.branchId,
        toWarehouseId: toWh.id,
        toWarehouseName: toWh.name,
        toLocationId: toLoc?.id,
        toLocationName: toLoc?.name,
        status: input.status,
        reason: input.reason,
        items: builtItems,
        totalValue,
        affectsSellableStock: shouldDeductSellable,
        driverOrCourier: input.driverOrCourier?.trim() || undefined,
        notes: input.notes?.trim() || undefined,
        journalVoucherId: journalVoucher?.id,
        journalVoucherNumber: journalVoucher?.voucherNumber,
        createdAt: nowIso,
      };

      const movementType: StockMovementType =
        input.reason === 'waste'
          ? 'waste'
          : input.reason === 'theft_loss'
            ? 'theft_loss'
            : input.reason === 'supplier_return'
              ? 'supplier_return'
              : 'transfer_out';

      const newMovements: StockMovement[] = builtItems.map((it) => ({
        id: generateId('sm'),
        date: input.date,
        productId: it.productId,
        productName: it.productName,
        type: movementType,
        quantityDelta: shouldDeductSellable ? -it.quantity : it.quantity,
        unitPrice: it.unitCost,
        referenceNumber: transferNumber,
        sourceDocumentId: transferId,
        sourceDocumentType: 'warehouse_transfer',
        journalVoucherId: journalVoucher?.id,
        journalVoucherNumber: journalVoucher?.voucherNumber,
        note: `انتقال از ${fromWh.name}${fromLoc ? ` / ${fromLoc.name}` : ''} به ${toWh.name}${toLoc ? ` / ${toLoc.name}` : ''} (${WAREHOUSE_TRANSFER_REASON_LABELS[input.reason]})`,
        createdAt: nowIso,
      }));

      setState((prev) => {
        const qtyMap = new Map<string, number>();
        for (const it of builtItems) {
          qtyMap.set(it.productId, (qtyMap.get(it.productId) ?? 0) + it.quantity);
        }
        const nextCounters = ensureDocumentCounters({
          ...prev,
          documentCounters: {
            ...(prev.documentCounters ?? {}),
            warehouse_transfer: Math.max(
              prev.documentCounters?.warehouse_transfer ?? 0,
              allocatedTrf.nextCounters.warehouse_transfer
            ),
          },
        });
        return {
          ...prev,
          warehouseTransfers: [transfer, ...(prev.warehouseTransfers ?? [])],
          stockMovements: [...newMovements, ...prev.stockMovements],
          journalVouchers: journalVoucher
            ? [journalVoucher, ...prev.journalVouchers]
            : prev.journalVouchers,
          documentCounters: nextCounters,
          products: prev.products.map((prod) => {
            const delta = qtyMap.get(prod.id);
            if (!delta) return prod;
            const currentLocStock: Record<string, number> = { ...(prod.locationStock ?? {}) };
            if (Object.keys(currentLocStock).length === 0) {
              const homeWh = resolveProductWarehouse(prod, prev.warehouses);
              if (homeWh) {
                const defaultLoc = homeWh.locations?.find((l) => l.type === 'storage' && l.isActive);
                const homeKey = makeLocationKey(homeWh.id, defaultLoc?.id);
                currentLocStock[homeKey] = prod.stock;
              }
            }
            currentLocStock[fromKey] = Math.max(0, (currentLocStock[fromKey] ?? 0) - delta);
            currentLocStock[toKey] = (currentLocStock[toKey] ?? 0) + delta;
            const nextStock = shouldDeductSellable ? Math.max(0, prod.stock - delta) : prod.stock;
            return {
              ...prod,
              stock: nextStock,
              locationStock: currentLocStock,
            };
          }),
        };
      });

      notify(`حواله انتقال ${transferNumber} با موفقیت ثبت شد.`);
      return { ok: true, transfer };
    },
    [
      state.warehouses,
      state.products,
      state.invoices,
      state.inventoryVouchers,
      state.warehouseTransfers,
      state.documentCounters,
      state.settings,
      state.journalVouchers,
      notify,
    ]
  );

  const completeWarehouseTransfer = useCallback(
    (transferId: string): { ok: boolean; error?: string } => {
      const target = (state.warehouseTransfers ?? []).find((t) => t.id === transferId);
      if (!target) return { ok: false, error: 'حواله انتقال یافت نشد.' };
      if (target.status !== 'in_transit') {
        return { ok: false, error: 'فقط حواله‌های در حال ارسال (بین راهی) قابل تأیید دریافت هستند.' };
      }
      setState((prev) => ({
        ...prev,
        warehouseTransfers: (prev.warehouseTransfers ?? []).map((t) =>
          t.id === transferId ? { ...t, status: 'completed' } : t
        ),
      }));
      notify(`دریافت حواله ${target.transferNumber} در مقصد تأیید شد.`);
      return { ok: true };
    },
    [state.warehouseTransfers, notify]
  );

  const cancelWarehouseTransfer = useCallback(
    (transferId: string): { ok: boolean; error?: string } => {
      const target = (state.warehouseTransfers ?? []).find((t) => t.id === transferId);
      if (!target) return { ok: false, error: 'حواله انتقال یافت نشد.' };
      if (target.status === 'cancelled') {
        return { ok: false, error: 'این حواله قبلاً لغو شده است.' };
      }
      const fromKey = makeLocationKey(target.fromWarehouseId, target.fromLocationId);
      const toKey = makeLocationKey(target.toWarehouseId, target.toLocationId);

      setState((prev) => {
        const qtyMap = new Map<string, number>();
        for (const it of target.items) {
          qtyMap.set(it.productId, (qtyMap.get(it.productId) ?? 0) + it.quantity);
        }
        return {
          ...prev,
          warehouseTransfers: (prev.warehouseTransfers ?? []).map((t) =>
            t.id === transferId ? { ...t, status: 'cancelled' } : t
          ),
          products: prev.products.map((prod) => {
            const delta = qtyMap.get(prod.id);
            if (!delta) return prod;
            const currentLocStock: Record<string, number> = { ...(prod.locationStock ?? {}) };
            currentLocStock[toKey] = Math.max(0, (currentLocStock[toKey] ?? 0) - delta);
            currentLocStock[fromKey] = (currentLocStock[fromKey] ?? 0) + delta;
            return {
              ...prod,
              stock: target.affectsSellableStock ? prod.stock + delta : prod.stock,
              locationStock: currentLocStock,
            };
          }),
        };
      });
      notify(`حواله انتقال ${target.transferNumber} لغو و موجودی بازگردانده شد.`, 'info');
      return { ok: true };
    },
    [state.warehouseTransfers, notify]
  );

  const deleteWarehouseTransfer = useCallback(
    (transferId: string) => {
      if (!isApprovalBypassRef.current) {
        const target = (stateRef.current.warehouseTransfers ?? []).find((t) => t.id === transferId);
        enqueuePendingDeletion({
          entityType: 'warehouse_transfer',
          entityId: transferId,
          entityLabel: target ? `انتقال انبار ${target.transferNumber}` : `انتقال انبار ${transferId}`,
        });
        return;
      }
      setState((prev) => ({
        ...prev,
        warehouseTransfers: (prev.warehouseTransfers ?? []).filter((t) => t.id !== transferId),
      }));
      notify('رکورد حواله انتقال با تأیید مدیریت حذف نهایی شد.', 'info');
    },
    [enqueuePendingDeletion, notify]
  );

  const addCheck = useCallback(
    (input: Omit<CheckRecord, 'id' | 'createdAt'>): { ok: boolean; error?: string } => {
      const serial = input.serialNumber.trim();
      const bank = input.bankName.trim();
      const contactName = input.contactName.trim();
      if (!serial) return { ok: false, error: 'شماره سریال چک الزامی است.' };
      if (!bank) return { ok: false, error: 'نام بانک صادرکننده الزامی است.' };
      if (!contactName) return { ok: false, error: 'نام طرف‌حساب مرتبط الزامی است.' };
      if (!input.amount || input.amount <= 0) return { ok: false, error: 'مبلغ چک باید بزرگتر از صفر باشد.' };
      if (!input.dueDate) return { ok: false, error: 'تاریخ سررسید چک الزامی است.' };

      const checkId = generateId('chk');
      const nowIso = new Date().toISOString();
      const newCheck: CheckRecord = {
        ...input,
        id: checkId,
        serialNumber: serial,
        bankName: bank,
        contactName,
        sayadId: input.sayadId?.trim() || undefined,
        branchName: input.branchName?.trim() || undefined,
        accountNumber: input.accountNumber?.trim() || undefined,
        endorsedTo: input.endorsedTo?.trim() || undefined,
        description: input.description?.trim() || undefined,
        createdAt: nowIso,
      };

      const builtVoucher =
        !input.isOpening && !input.linkedTransactionId
          ? buildCheckEventJournalLines({
              check: newCheck,
              event: 'register',
              financialAccounts: state.financialAccounts,
            })
          : null;
      const voucherId = builtVoucher ? generateId('jv') : undefined;
      const voucherNumber = builtVoucher
        ? getNextJournalVoucherNumber(state.journalVouchers)
        : undefined;
      if (voucherId && voucherNumber) {
        newCheck.journalVoucherId = voucherId;
        newCheck.journalVoucherNumber = voucherNumber;
      }

      const newVoucher: JournalVoucher | null =
        builtVoucher && voucherId && voucherNumber
          ? {
              id: voucherId,
              voucherNumber,
              date: input.issueDate || todayISODate(),
              source: 'check',
              linkedCheckId: checkId,
              linkedCheckSerial: serial,
              contactId: input.contactId,
              contactName,
              description: builtVoucher.description,
              lines: builtVoucher.lines,
              totalDebit: builtVoucher.totalDebit,
              totalCredit: builtVoucher.totalCredit,
              isBalanced: builtVoucher.isBalanced,
              createdAt: nowIso,
            }
          : null;

      setState((prev) => ({
        ...prev,
        checks: [newCheck, ...(prev.checks ?? [])],
        journalVouchers: newVoucher ? [newVoucher, ...prev.journalVouchers] : prev.journalVouchers,
      }));
      notify(
        newVoucher
          ? `${input.type === 'received' ? 'چک دریافتی' : 'چک پرداختی'} ${serial} و سند حسابداری ${newVoucher.voucherNumber} ثبت شد.`
          : `${input.type === 'received' ? 'چک دریافتی' : 'چک پرداختی'} به شماره ${serial} ثبت شد.`
      );
      return { ok: true };
    },
    [state.financialAccounts, state.journalVouchers, notify]
  );

  const updateCheck = useCallback(
    (
      id: string,
      input: Partial<Omit<CheckRecord, 'id' | 'createdAt'>>
    ): { ok: boolean; error?: string } => {
      if (input.serialNumber !== undefined && !input.serialNumber.trim()) {
        return { ok: false, error: 'شماره سریال چک نمی‌تواند خالی باشد.' };
      }
      if (input.amount !== undefined && input.amount <= 0) {
        return { ok: false, error: 'مبلغ چک باید بزرگتر از صفر باشد.' };
      }
      setState((prev) => ({
        ...prev,
        checks: (prev.checks ?? []).map((c) => (c.id === id ? { ...c, ...input } : c)),
      }));
      notify('اطلاعات چک بروزرسانی شد.');
      return { ok: true };
    },
    [notify]
  );

  const updateCheckStatus = useCallback(
    (id: string, status: CheckStatus) => {
      const labels: Record<CheckStatus, string> = {
        in_hand: 'در دست / صادرشده',
        in_transit: 'بین راهی (در جریان وصول)',
        cleared: 'وصول‌شده / پاس‌شده',
        bounced: 'برگشتی',
        endorsed: 'خرج‌شده',
        cancelled: 'باطل‌شده',
      };
      const target = (state.checks ?? []).find((c) => c.id === id);
      if (!target || target.status === status) return;

      const builtVoucher = buildCheckEventJournalLines({
        check: target,
        event: status,
        financialAccounts: state.financialAccounts,
      });
      const voucherId = builtVoucher ? generateId('jv') : undefined;
      const voucherNumber = builtVoucher
        ? getNextJournalVoucherNumber(state.journalVouchers)
        : undefined;
      const newVoucher: JournalVoucher | null =
        builtVoucher && voucherId && voucherNumber
          ? {
              id: voucherId,
              voucherNumber,
              date: todayISODate(),
              source: 'check',
              linkedCheckId: target.id,
              linkedCheckSerial: target.serialNumber,
              linkedTransactionId: target.linkedTransactionId,
              linkedInvoiceId: target.linkedInvoiceId,
              linkedInvoiceNumber: target.linkedInvoiceNumber,
              contactId: target.contactId,
              contactName: target.contactName,
              description:
                target.description?.trim() && /(?:عملیات تست|QA-\d{6})/i.test(target.description)
                  ? `${builtVoucher.description} — ${target.description.trim()}`
                  : builtVoucher.description,
              lines: builtVoucher.lines,
              totalDebit: builtVoucher.totalDebit,
              totalCredit: builtVoucher.totalCredit,
              isBalanced: builtVoucher.isBalanced,
              createdAt: new Date().toISOString(),
            }
          : null;

      setState((prev) => ({
        ...prev,
        checks: (prev.checks ?? []).map((c) =>
          c.id === id
            ? {
                ...c,
                status,
                journalVoucherId: voucherId ?? c.journalVoucherId,
                journalVoucherNumber: voucherNumber ?? c.journalVoucherNumber,
              }
            : c
        ),
        journalVouchers: newVoucher ? [newVoucher, ...prev.journalVouchers] : prev.journalVouchers,
      }));
      notify(
        newVoucher
          ? `وضعیت چک به «${labels[status]}» تغییر یافت و سند ${newVoucher.voucherNumber} صادر شد.`
          : `وضعیت چک به «${labels[status]}» تغییر یافت.`,
        'info'
      );
    },
    [state.checks, state.financialAccounts, state.journalVouchers, notify]
  );

  const deleteCheck = useCallback(
    (id: string) => {
      const target = (state.checks ?? []).find((c) => c.id === id);
      if (!target) return;
      if (!isApprovalBypassRef.current) {
        enqueuePendingDeletion({
          entityType: 'check',
          entityId: id,
          entityLabel: `چک شماره ${target.serialNumber}`,
          summary: `${target.bankName} — ${target.contactName} — ${toPersianDigits(target.amount.toLocaleString('en-US'))} تومان`,
        });
        return;
      }
      setState((prev) => ({
        ...prev,
        checks: (prev.checks ?? []).filter((c) => c.id !== id),
        journalVouchers: prev.journalVouchers.filter(
          (jv) => !(jv.source === 'check' && jv.linkedCheckId === id)
        ),
      }));
      notify(`چک شماره ${target.serialNumber} و اسناد حسابداری مرتبط با تأیید مدیریت حذف نهایی شد.`, 'info');
    },
    [state.checks, enqueuePendingDeletion, notify]
  );

  const updateOpeningContactBalance = useCallback(
    (contactId: string, openingBalance: number) => {
      setState((prev) => ({
        ...prev,
        contacts: prev.contacts.map((c) =>
          c.id === contactId ? { ...c, openingBalance } : c
        ),
      }));
      notify('مانده اول دوره طرف‌حساب ذخیره شد.');
    },
    [notify]
  );

  const updateOpeningProductStock = useCallback(
    (productId: string, newOpeningQty: number, purchasePrice: number) => {
      const safeQty = Math.max(0, Math.floor(newOpeningQty));
      const safeCost = Math.max(0, Math.floor(purchasePrice));

      setState((prev) => {
        const prod = prev.products.find((p) => p.id === productId);
        if (!prod) return prev;

        const nonOpeningMovements = prev.stockMovements.filter(
          (m) => !(m.productId === productId && m.type === 'opening')
        );
        const nonOpeningDelta = nonOpeningMovements
          .filter((m) => m.productId === productId)
          .reduce((sum, m) => sum + m.quantityDelta, 0);

        const nextStock = Math.max(0, safeQty + nonOpeningDelta);
        const openingMovement: StockMovement | null =
          safeQty > 0
            ? {
                id: generateId('sm'),
                date: prod.createdAt.slice(0, 10) || todayISODate(),
                productId: prod.id,
                productName: prod.name,
                type: 'opening',
                quantityDelta: safeQty,
                unitPrice: safeCost,
                referenceNumber: 'افتتاحیه',
                note: 'ثبت / اصلاح موجودی اول دوره کالا',
                createdAt: '0000-01-01T00:00:00Z',
              }
            : null;

        return {
          ...prev,
          products: prev.products.map((p) =>
            p.id === productId
              ? { ...p, stock: nextStock, purchasePrice: safeCost }
              : p
          ),
          stockMovements: openingMovement
            ? [...nonOpeningMovements, openingMovement]
            : nonOpeningMovements,
        };
      });
      notify('موجودی و ارزش اول دوره کالا بروزرسانی شد.');
    },
    [notify]
  );

  const importContactsBatch = useCallback(
    (
      rows: Omit<Contact, 'id' | 'code' | 'createdAt'>[],
      mode: 'skip_existing' | 'update_existing'
    ): { added: number; updated: number; skipped: number } => {
      let added = 0;
      let updated = 0;
      let skipped = 0;
      const nowIso = new Date().toISOString();

      setState((prev) => {
        const nextContacts = [...prev.contacts];
        let codeSeq = 101 + nextContacts.length;

        for (const row of rows) {
          const normName = row.name.trim().toLowerCase();
          if (!normName) {
            skipped++;
            continue;
          }
          const existingIdx = nextContacts.findIndex(
            (c) =>
              c.name.trim().toLowerCase() === normName ||
              (row.phone && c.phone.trim() === row.phone.trim())
          );

          if (existingIdx >= 0) {
            if (mode === 'update_existing') {
              nextContacts[existingIdx] = {
                ...nextContacts[existingIdx],
                ...row,
                name: row.name.trim(),
              };
              updated++;
            } else {
              skipped++;
            }
          } else {
            nextContacts.unshift({
              ...row,
              id: generateId('cnt'),
              code: toPersianDigits(codeSeq++),
              name: row.name.trim(),
              createdAt: nowIso,
            });
            added++;
          }
        }

        return { ...prev, contacts: nextContacts };
      });

      notify(
        `ایمپورت اشخاص انجام شد: ${toPersianDigits(added)} افزوده، ${toPersianDigits(updated)} بروزرسانی، ${toPersianDigits(skipped)} نادیده گرفته‌شده.`
      );
      return { added, updated, skipped };
    },
    [notify]
  );

  const importProductsBatch = useCallback(
    (
      rows: Omit<Product, 'id' | 'createdAt'>[],
      mode: 'skip_existing' | 'update_existing'
    ): { added: number; updated: number; skipped: number } => {
      let added = 0;
      let updated = 0;
      let skipped = 0;
      const nowIso = new Date().toISOString();
      const today = todayISODate();

      setState((prev) => {
        const nextProducts = [...prev.products];
        const newMovements: StockMovement[] = [];
        let skuSeq = 1001 + nextProducts.length;

        for (const row of rows) {
          const trimmedName = row.name.trim();
          if (!trimmedName) {
            skipped++;
            continue;
          }
          const sku = row.sku.trim() || `P-${skuSeq++}`;
          const existingIdx = nextProducts.findIndex(
            (p) =>
              p.sku.trim().toLowerCase() === sku.toLowerCase() ||
              p.name.trim().toLowerCase() === trimmedName.toLowerCase()
          );

          if (existingIdx >= 0) {
            if (mode === 'update_existing') {
              const prevProd = nextProducts[existingIdx];
              const delta = row.stock - prevProd.stock;
              nextProducts[existingIdx] = {
                ...prevProd,
                ...row,
                sku: prevProd.sku,
                name: trimmedName,
              };
              if (delta !== 0) {
                newMovements.push({
                  id: generateId('sm'),
                  date: today,
                  productId: prevProd.id,
                  productName: trimmedName,
                  type: delta > 0 ? 'adjustment_in' : 'adjustment_out',
                  quantityDelta: delta,
                  unitPrice: row.purchasePrice,
                  referenceNumber: 'اکسل',
                  note: 'تعدیل موجودی از طریق ایمپورت فایل اکسل',
                  createdAt: nowIso,
                });
              }
              updated++;
            } else {
              skipped++;
            }
          } else {
            const newId = generateId('prd');
            nextProducts.unshift({
              ...row,
              id: newId,
              sku,
              name: trimmedName,
              createdAt: nowIso,
            });
            if (row.stock > 0) {
              newMovements.push({
                id: generateId('sm'),
                date: today,
                productId: newId,
                productName: trimmedName,
                type: 'opening',
                quantityDelta: row.stock,
                unitPrice: row.purchasePrice,
                referenceNumber: 'اکسل',
                note: 'ثبت موجودی اولیه از طریق فایل اکسل',
                createdAt: nowIso,
              });
            }
            added++;
          }
        }

        return {
          ...prev,
          products: nextProducts,
          stockMovements:
            newMovements.length > 0
              ? [...prev.stockMovements, ...newMovements]
              : prev.stockMovements,
        };
      });

      notify(
        `ایمپورت کالاها انجام شد: ${toPersianDigits(added)} افزوده، ${toPersianDigits(updated)} بروزرسانی، ${toPersianDigits(skipped)} نادیده گرفته‌شده.`
      );
      return { added, updated, skipped };
    },
    [notify]
  );

  const importAccountsBatch = useCallback(
    (
      rows: (Omit<AccountNode, 'id'> & { parentCode?: string })[],
      mode: 'skip_existing' | 'update_existing'
    ): { added: number; updated: number; skipped: number } => {
      let added = 0;
      let updated = 0;
      let skipped = 0;

      setState((prev) => {
        const nextAccounts = [...prev.accounts];
        const findByCode = (c: string) =>
          nextAccounts.find((a) => a.code.trim() === c.trim());

        for (const row of rows) {
          const code = row.code.trim();
          const name = row.name.trim();
          if (!code || !name) {
            skipped++;
            continue;
          }
          const parentId = row.parentCode ? findByCode(row.parentCode)?.id ?? null : row.parentId;
          const existingIdx = nextAccounts.findIndex((a) => a.code.trim() === code);
          const { parentCode: _ignored, ...cleanRow } = row;
          void _ignored;

          if (existingIdx >= 0) {
            if (mode === 'update_existing') {
              nextAccounts[existingIdx] = {
                ...nextAccounts[existingIdx],
                ...cleanRow,
                code,
                name,
                parentId: parentId ?? nextAccounts[existingIdx].parentId,
              };
              updated++;
            } else {
              skipped++;
            }
          } else {
            nextAccounts.push({
              ...cleanRow,
              id: generateId('acc'),
              code,
              name,
              parentId,
            });
            added++;
          }
        }
        nextAccounts.sort((a, b) => a.code.localeCompare(b.code));
        return { ...prev, accounts: nextAccounts };
      });

      notify(
        `ایمپورت کدینگ حسابداری انجام شد: ${toPersianDigits(added)} افزوده، ${toPersianDigits(updated)} بروزرسانی، ${toPersianDigits(skipped)} نادیده گرفته‌شده.`
      );
      return { added, updated, skipped };
    },
    [notify]
  );

  const importWarehousesBatch = useCallback(
    (
      rows: Omit<Warehouse, 'id' | 'createdAt'>[],
      mode: 'skip_existing' | 'update_existing'
    ): { added: number; updated: number; skipped: number } => {
      let added = 0;
      let updated = 0;
      let skipped = 0;
      const nowIso = new Date().toISOString();

      setState((prev) => {
        const nextWarehouses = [...prev.warehouses];
        for (const row of rows) {
          const code = row.code.trim();
          const name = row.name.trim();
          if (!code || !name) {
            skipped++;
            continue;
          }
          const existingIdx = nextWarehouses.findIndex(
            (w) => w.code.trim().toLowerCase() === code.toLowerCase()
          );
          if (existingIdx >= 0) {
            if (mode === 'update_existing') {
              nextWarehouses[existingIdx] = {
                ...nextWarehouses[existingIdx],
                ...row,
                code,
                name,
              };
              updated++;
            } else {
              skipped++;
            }
          } else {
            nextWarehouses.push({
              ...row,
              id: generateId('wh'),
              code,
              name,
              isDefault: nextWarehouses.length === 0 ? true : row.isDefault,
              createdAt: nowIso,
            });
            added++;
          }
        }
        return { ...prev, warehouses: nextWarehouses };
      });

      notify(
        `ایمپورت انبارها انجام شد: ${toPersianDigits(added)} افزوده، ${toPersianDigits(updated)} بروزرسانی، ${toPersianDigits(skipped)} نادیده گرفته‌شده.`
      );
      return { added, updated, skipped };
    },
    [notify]
  );

  const importChecksBatch = useCallback(
    (
      rows: Omit<CheckRecord, 'id' | 'createdAt'>[],
      mode: 'skip_existing' | 'update_existing'
    ): { added: number; updated: number; skipped: number } => {
      let added = 0;
      let updated = 0;
      let skipped = 0;
      const nowIso = new Date().toISOString();

      setState((prev) => {
        const nextChecks = [...(prev.checks ?? [])];
        for (const row of rows) {
          const serial = row.serialNumber.trim();
          if (!serial || !row.bankName.trim() || !row.contactName.trim() || row.amount <= 0) {
            skipped++;
            continue;
          }
          const matchedContact = prev.contacts.find(
            (c) => c.name.trim().toLowerCase() === row.contactName.trim().toLowerCase()
          );
          const existingIdx = nextChecks.findIndex(
            (c) =>
              c.serialNumber.trim().toLowerCase() === serial.toLowerCase() ||
              (row.sayadId && c.sayadId === row.sayadId.trim())
          );

          if (existingIdx >= 0) {
            if (mode === 'update_existing') {
              nextChecks[existingIdx] = {
                ...nextChecks[existingIdx],
                ...row,
                serialNumber: serial,
                contactId: matchedContact?.id ?? nextChecks[existingIdx].contactId,
              };
              updated++;
            } else {
              skipped++;
            }
          } else {
            nextChecks.unshift({
              ...row,
              id: generateId('chk'),
              serialNumber: serial,
              contactId: matchedContact?.id,
              createdAt: nowIso,
            });
            added++;
          }
        }
        return { ...prev, checks: nextChecks };
      });

      notify(
        `ایمپورت چک‌ها انجام شد: ${toPersianDigits(added)} افزوده، ${toPersianDigits(updated)} بروزرسانی، ${toPersianDigits(skipped)} نادیده گرفته‌شده.`
      );
      return { added, updated, skipped };
    },
    [notify]
  );

  // Financial Accounts CRUD
  const addFinancialAccount = useCallback(
    (input: Omit<FinancialAccount, 'id' | 'createdAt'>) => {
      const code = input.code.trim();
      const name = input.name.trim();
      if (!code || !name) {
        return { ok: false, error: 'کد و عنوان حساب الزامی است.' };
      }
      if (state.financialAccounts.some((a) => a.code.trim() === code)) {
        return { ok: false, error: 'حساب دیگری با این کد وجود دارد.' };
      }
      const created: FinancialAccount = {
        ...input,
        id: generateId('fa'),
        code,
        name,
        createdAt: new Date().toISOString(),
      };
      setState((prev) => {
        const nextList = created.isDefault
          ? prev.financialAccounts.map((a) =>
              a.type === created.type ? { ...a, isDefault: false } : a
            )
          : prev.financialAccounts;
        return { ...prev, financialAccounts: [...nextList, created] };
      });
      notify(`حساب «${created.name}» با موفقیت ثبت شد.`);
      return { ok: true, account: created };
    },
    [state.financialAccounts, notify]
  );

  const updateFinancialAccount = useCallback(
    (id: string, input: Partial<Omit<FinancialAccount, 'id' | 'createdAt'>>) => {
      const existing = state.financialAccounts.find((a) => a.id === id);
      if (!existing) return { ok: false, error: 'حساب مورد نظر یافت نشد.' };
      const nextCode = (input.code ?? existing.code).trim();
      if (
        nextCode &&
        state.financialAccounts.some((a) => a.id !== id && a.code.trim() === nextCode)
      ) {
        return { ok: false, error: 'حساب دیگری با این کد وجود دارد.' };
      }
      const nextType = input.type ?? existing.type;
      setState((prev) => ({
        ...prev,
        financialAccounts: prev.financialAccounts.map((a) => {
          if (a.id === id) {
            return { ...a, ...input, code: nextCode };
          }
          if (input.isDefault && a.type === nextType) {
            return { ...a, isDefault: false };
          }
          return a;
        }),
      }));
      notify('اطلاعات حساب مالی بروزرسانی شد.');
      return { ok: true };
    },
    [state.financialAccounts, notify]
  );

  const deleteFinancialAccount = useCallback(
    (id: string): boolean => {
      const target = state.financialAccounts.find((a) => a.id === id);
      if (!target) return false;
      const sameTypeCount = state.financialAccounts.filter((a) => a.type === target.type).length;
      if (sameTypeCount <= 1) {
        notify('حداقل یک حساب از هر نوع باید در سامانه باقی بماند.', 'error');
        return false;
      }
      if (!isApprovalBypassRef.current) {
        enqueuePendingDeletion({
          entityType: 'financial_account',
          entityId: id,
          entityLabel: `حساب مالی: ${target.name}`,
          summary: `نوع: ${target.type}`,
        });
        return true;
      }
      setState((prev) => ({
        ...prev,
        financialAccounts: prev.financialAccounts.filter((a) => a.id !== id),
        users: prev.users.map((u) => ({
          ...u,
          allowedCashAccountIds: u.allowedCashAccountIds.filter((fid) => fid !== id),
          allowedPosBankIds: u.allowedPosBankIds.filter((fid) => fid !== id),
          allowedCardToCardBankIds: u.allowedCardToCardBankIds.filter((fid) => fid !== id),
          defaultCashAccountId: u.defaultCashAccountId === id ? undefined : u.defaultCashAccountId,
          defaultPosBankId: u.defaultPosBankId === id ? undefined : u.defaultPosBankId,
          defaultCardToCardBankId:
            u.defaultCardToCardBankId === id ? undefined : u.defaultCardToCardBankId,
        })),
      }));
      notify(`حساب «${target.name}» با تأیید مدیریت حذف نهایی شد.`, 'info');
      return true;
    },
    [state.financialAccounts, enqueuePendingDeletion, notify]
  );

  // User Groups CRUD
  const addUserGroup = useCallback(
    (input: Omit<UserGroup, 'id' | 'createdAt'>) => {
      const name = input.name.trim();
      if (!name) return { ok: false, error: 'عنوان گروه کاربری الزامی است.' };
      if (state.userGroups.some((g) => g.name.trim() === name)) {
        return { ok: false, error: 'گروه دیگری با این عنوان وجود دارد.' };
      }
      const created: UserGroup = {
        ...input,
        id: generateId('grp'),
        name,
        createdAt: new Date().toISOString(),
      };
      setState((prev) => ({ ...prev, userGroups: [...prev.userGroups, created] }));
      notify(`گروه کاربری «${created.name}» ایجاد شد.`);
      return { ok: true, group: created };
    },
    [state.userGroups, notify]
  );

  const updateUserGroup = useCallback(
    (id: string, input: Partial<Omit<UserGroup, 'id' | 'createdAt'>>) => {
      const existing = state.userGroups.find((g) => g.id === id);
      if (!existing) return { ok: false, error: 'گروه کاربری یافت نشد.' };
      const nextName = (input.name ?? existing.name).trim();
      if (state.userGroups.some((g) => g.id !== id && g.name.trim() === nextName)) {
        return { ok: false, error: 'گروه دیگری با این عنوان وجود دارد.' };
      }
      setState((prev) => ({
        ...prev,
        userGroups: prev.userGroups.map((g) =>
          g.id === id ? { ...g, ...input, name: nextName } : g
        ),
      }));
      notify(`دسترسی‌های گروه «${nextName}» ذخیره شد.`);
      return { ok: true };
    },
    [state.userGroups, notify]
  );

  const deleteUserGroup = useCallback(
    (id: string): boolean => {
      const target = state.userGroups.find((g) => g.id === id);
      if (!target) return false;
      if (target.isSystem) {
        notify('گروه‌های پیش‌فرض سیستم قابل حذف نیستند.', 'error');
        return false;
      }
      const assignedCount = state.users.filter((u) => u.groupId === id).length;
      if (assignedCount > 0) {
        notify(
          `ابتدا گروه ${toPersianDigits(assignedCount)} کاربر متصل به این گروه را تغییر دهید.`,
          'error'
        );
        return false;
      }
      if (!isApprovalBypassRef.current) {
        enqueuePendingDeletion({
          entityType: 'user_group',
          entityId: id,
          entityLabel: `گروه کاربری: ${target.name}`,
        });
        return true;
      }
      setState((prev) => ({
        ...prev,
        userGroups: prev.userGroups.filter((g) => g.id !== id),
      }));
      notify(`گروه کاربری «${target.name}» با تأیید مدیریت حذف نهایی شد.`, 'info');
      return true;
    },
    [state.userGroups, state.users, enqueuePendingDeletion, notify]
  );

  // App Users CRUD
  const addUser = useCallback(
    (input: Omit<AppUser, 'id' | 'code' | 'createdAt'>) => {
      const username = input.username.trim().toLowerCase();
      const fullName = input.fullName.trim();
      if (!username || !fullName) {
        return { ok: false, error: 'نام کاربری و نام کامل الزامی است.' };
      }
      if (state.users.some((u) => u.username.toLowerCase() === username)) {
        return { ok: false, error: 'این نام کاربری قبلاً ثبت شده است.' };
      }
      const nextNum = 101 + state.users.length;
      const created: AppUser = {
        ...input,
        id: generateId('usr'),
        code: `ک-${toPersianDigits(nextNum)}`,
        username,
        fullName,
        createdAt: new Date().toISOString(),
      };
      setState((prev) => ({ ...prev, users: [created, ...prev.users] }));
      notify(`کاربر «${created.fullName}» با موفقیت تعریف شد.`);
      return { ok: true, user: created };
    },
    [state.users, notify]
  );

  const updateUser = useCallback(
    (id: string, input: Partial<Omit<AppUser, 'id' | 'createdAt'>>) => {
      const existing = state.users.find((u) => u.id === id);
      if (!existing) return { ok: false, error: 'کاربر یافت نشد.' };
      const nextUsername = (input.username ?? existing.username).trim().toLowerCase();
      if (state.users.some((u) => u.id !== id && u.username.toLowerCase() === nextUsername)) {
        return { ok: false, error: 'کاربر دیگری با این نام کاربری ثبت شده است.' };
      }
      setState((prev) => ({
        ...prev,
        users: prev.users.map((u) =>
          u.id === id ? { ...u, ...input, username: nextUsername } : u
        ),
      }));
      notify('اطلاعات و سطح دسترسی کاربر ذخیره شد.');
      return { ok: true };
    },
    [state.users, notify]
  );

  const deleteUser = useCallback(
    (id: string): boolean => {
      const target = state.users.find((u) => u.id === id);
      if (!target) return false;
      if (state.users.length <= 1) {
        notify('حداقل یک کاربر باید در سیستم فعال بماند.', 'error');
        return false;
      }
      if (!isApprovalBypassRef.current) {
        enqueuePendingDeletion({
          entityType: 'user',
          entityId: id,
          entityLabel: `کاربر: ${target.fullName} (${target.username})`,
        });
        return true;
      }
      setState((prev) => ({ ...prev, users: prev.users.filter((u) => u.id !== id) }));
      notify(`کاربر «${target.fullName}» با تأیید مدیریت حذف نهایی شد.`, 'info');
      return true;
    },
    [state.users, enqueuePendingDeletion, notify]
  );

  const exportBackup = useCallback(() => {
    const engine = sqlStatusRef.current.engine ?? 'mssql';
    const dbName = sqlStatusRef.current.databaseName;
    const { filename, sql } = serializeStoreSqlBackup(stateRef.current, engine, dbName);
    const blob = new Blob([sql], {
      type: 'application/sql;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    notify(`فایل پشتیبان SQL («${filename}») با موفقیت دانلود شد.`);
  }, [notify]);

  const exportNamedBackup = useCallback(
    (filenamePrefix?: string): { filename: string; bytes: number } => {
      const engine = sqlStatusRef.current.engine ?? 'mssql';
      const dbName = sqlStatusRef.current.databaseName;
      const { filename, sql, sizeBytes } = serializeStoreSqlBackup(
        stateRef.current,
        engine,
        dbName,
        filenamePrefix
      );
      try {
        localStorage.setItem('mizan_pre_update_backup_latest', JSON.stringify(stateRef.current));
      } catch {
        // Best-effort snapshot; file download below still completes
      }
      const blob = new Blob([sql], {
        type: 'application/sql;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      notify(`نسخه پشتیبان SQL «${filename}» با موفقیت تهیه و دانلود شد.`);
      return { filename, bytes: sizeBytes };
    },
    [notify]
  );

  const createVerifiedPreUpdateBackup = useCallback(
    async (
      targetVersion: string
    ): Promise<{ ok: boolean; manifest?: StoreIntegrityManifest; error?: string }> => {
      try {
        const snapshotState = stateRef.current;
        const jsonSnapshot = JSON.stringify(snapshotState);
        if (!jsonSnapshot || jsonSnapshot.length < 10) {
          return {
            ok: false,
            error: 'داده قابل پشتیبان‌گیری خالی است؛ فرآیند به‌روزرسانی متوقف شد.',
          };
        }

        const engine = sqlStatusRef.current.engine ?? 'mssql';
        const dbName = sqlStatusRef.current.databaseName;
        const safePrefix = `mizan-pre-update-${String(targetVersion || 'latest').replace(/[^a-zA-Z0-9._-]/g, '-')}`;
        const { filename, sql, sizeBytes } = serializeStoreSqlBackup(
          snapshotState,
          engine,
          dbName,
          safePrefix
        );

        if (!sql || sizeBytes <= 0) {
          return {
            ok: false,
            error: 'فایل پشتیبان SQL خالی تولید شد؛ امکان ادامه به‌روزرسانی وجود ندارد.',
          };
        }

        // Round-trip integrity verification: extract JSON back from generated SQL and confirm counts match
        const extractedJson = extractStoreStateJson(sql);
        const reparsed = JSON.parse(extractedJson) as StoreState;
        const expected = collectRecordCounts(snapshotState);
        const actual = collectRecordCounts(reparsed);
        if (actual.totalRecords !== expected.totalRecords) {
          return {
            ok: false,
            error: `عدم تطابق تعداد رکوردها در بررسی سلامت پشتیبان (فعلی: ${expected.totalRecords}، داخل فایل پشتیبان: ${actual.totalRecords}). به‌روزرسانی لغو شد.`,
          };
        }

        const checksum = await computePayloadChecksum(sql);
        const manifest = await savePreUpdateBackupSnapshot(
          {
            capturedAt: new Date().toISOString(),
            targetVersion: String(targetVersion || 'unknown'),
            backupFilename: filename,
            backupSizeBytes: sizeBytes,
            checksum,
            totalRecords: expected.totalRecords,
            counts: expected.counts,
          },
          jsonSnapshot
        );

        // Download verified SQL backup file to user's disk
        const blob = new Blob([sql], { type: 'application/sql;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);

        notify(`نسخه پشتیبان اجباری «${filename}» تهیه، راستی‌آزمایی و دانلود شد.`);
        return { ok: true, manifest };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
          ok: false,
          error: `خطا در تهیه یا راستی‌آزمایی نسخه پشتیبان اجباری: ${msg}. هیچ تغییری اعمال نشد.`,
        };
      }
    },
    [notify]
  );

  const importBackup = useCallback(
    (rawText: string): boolean => {
      try {
        const jsonText = extractStoreStateJson(rawText);
        const parsed = JSON.parse(jsonText) as StoreState;
        if (
          !parsed ||
          !Array.isArray(parsed.contacts) ||
          !Array.isArray(parsed.products) ||
          !Array.isArray(parsed.invoices) ||
          !Array.isArray(parsed.transactions)
        ) {
          notify('ساختار فایل پشتیبان (SQL یا JSON) نامعتبر است.', 'error');
          return false;
        }
        const nextState = hydrateParsedStoreState(parsed);
        setCorruptedData(null);
        setState(nextState);
        if (sqlAnyConnectedRef.current) {
          enqueueFullSqlWorkspace(nextState, getOperatorName());
          setSqlMetaTick((t) => t + 1);
          if (navigator.onLine) {
            void runSqlFlushInternal();
          }
          notify('اطلاعات پشتیبان بازیابی شد و در حال ذخیره در دیتابیس SQL است.');
        } else {
          notify('اطلاعات پشتیبان با موفقیت بازیابی شد.');
        }
        return true;
      } catch {
        notify('خطا در خواندن فایل پشتیبان (SQL یا JSON).', 'error');
        return false;
      }
    },
    [getOperatorName, notify, runSqlFlushInternal]
  );

  const resetSampleData = useCallback(() => {
    setState(createSeedData());
    notify('داده‌های نمونه فروشگاه بازنشانی شد.', 'info');
  }, [notify]);

  const purgeQaBotRecords = useCallback(
    (input: QaBotPurgeInput): QaBotPurgeResult => {
      const tagNeedle = input.runTag ? `QA-${input.runTag}` : '';
      const sweepAll = Boolean(input.sweepAllQaMarkers);
      const markerRegex = /(?:\[?عملیات تست ربات|\[?QA-(?:WH-|CHK-)?\d{6}\]?|\[عملیات تست)/i;

      const hasMarker = (text?: string | null): boolean => {
        if (!text) return false;
        if (tagNeedle && text.includes(tagNeedle)) return true;
        if (sweepAll && markerRegex.test(text)) return true;
        return false;
      };

      const computePurge = (src: StoreState) => {
        const contactIds = new Set(input.contactIds ?? []);
        for (const c of src.contacts) {
          if (hasMarker(c.name) || hasMarker(c.notes)) contactIds.add(c.id);
        }

        const productIds = new Set(input.productIds ?? []);
        for (const p of src.products) {
          if (hasMarker(p.name) || hasMarker(p.sku) || hasMarker(p.notes)) {
            productIds.add(p.id);
          }
        }

        const warehouseIds = new Set(input.warehouseIds ?? []);
        for (const w of src.warehouses) {
          if (!w.isDefault && (hasMarker(w.name) || hasMarker(w.code) || hasMarker(w.notes))) {
            warehouseIds.add(w.id);
          }
        }

        const invoiceIds = new Set(input.invoiceIds ?? []);
        const invoiceNumbers = new Set<string>();
        for (const inv of src.invoices) {
          if (
            invoiceIds.has(inv.id) ||
            contactIds.has(inv.contactId) ||
            hasMarker(inv.notes) ||
            hasMarker(inv.contactName)
          ) {
            invoiceIds.add(inv.id);
          }
        }
        for (const inv of src.invoices) {
          if (invoiceIds.has(inv.id)) invoiceNumbers.add(inv.invoiceNumber);
        }

        const inventoryVoucherIds = new Set(input.inventoryVoucherIds ?? []);
        for (const iv of src.inventoryVouchers ?? []) {
          if (
            inventoryVoucherIds.has(iv.id) ||
            hasMarker(iv.reference) ||
            hasMarker(iv.notes) ||
            (iv.warehouseId && warehouseIds.has(iv.warehouseId))
          ) {
            inventoryVoucherIds.add(iv.id);
          }
        }

        const warehouseTransferIds = new Set(input.warehouseTransferIds ?? []);
        for (const tr of src.warehouseTransfers ?? []) {
          if (
            warehouseTransferIds.has(tr.id) ||
            hasMarker(tr.notes) ||
            warehouseIds.has(tr.fromWarehouseId) ||
            warehouseIds.has(tr.toWarehouseId)
          ) {
            warehouseTransferIds.add(tr.id);
          }
        }

        const stocktakingIds = new Set(input.stocktakingIds ?? []);
        for (const st of src.stocktakingSessions ?? []) {
          if (
            stocktakingIds.has(st.id) ||
            hasMarker(st.title) ||
            hasMarker(st.notes) ||
            warehouseIds.has(st.warehouseId)
          ) {
            stocktakingIds.add(st.id);
          }
        }

        const checkIds = new Set(input.checkIds ?? []);
        for (const chk of src.checks ?? []) {
          if (
            checkIds.has(chk.id) ||
            (chk.contactId && contactIds.has(chk.contactId)) ||
            (chk.linkedInvoiceId && invoiceIds.has(chk.linkedInvoiceId)) ||
            hasMarker(chk.serialNumber) ||
            hasMarker(chk.description) ||
            hasMarker(chk.contactName)
          ) {
            checkIds.add(chk.id);
          }
        }

        const transactionIds = new Set(input.transactionIds ?? []);
        for (const tx of src.transactions) {
          if (
            transactionIds.has(tx.id) ||
            contactIds.has(tx.contactId) ||
            (tx.linkedInvoiceId && invoiceIds.has(tx.linkedInvoiceId)) ||
            (tx.linkedCheckId && checkIds.has(tx.linkedCheckId)) ||
            hasMarker(tx.description) ||
            hasMarker(tx.contactName)
          ) {
            transactionIds.add(tx.id);
          }
        }

        const stockMovementIds = new Set<string>();
        const removedMovements: StockMovement[] = [];
        for (const m of src.stockMovements) {
          const hit =
            productIds.has(m.productId) ||
            (m.sourceDocumentId &&
              (invoiceIds.has(m.sourceDocumentId) ||
                inventoryVoucherIds.has(m.sourceDocumentId) ||
                warehouseTransferIds.has(m.sourceDocumentId))) ||
            hasMarker(m.note) ||
            hasMarker(m.productName);
          if (hit) {
            stockMovementIds.add(m.id);
            removedMovements.push(m);
          }
        }

        const linkedVoucherIdsFromDocs = new Set<string>();
        for (const inv of src.invoices) {
          if (invoiceIds.has(inv.id) && inv.journalVoucherId) {
            linkedVoucherIdsFromDocs.add(inv.journalVoucherId);
          }
        }
        for (const iv of src.inventoryVouchers ?? []) {
          if (inventoryVoucherIds.has(iv.id) && iv.journalVoucherId) {
            linkedVoucherIdsFromDocs.add(iv.journalVoucherId);
          }
        }
        for (const tr of src.warehouseTransfers ?? []) {
          if (warehouseTransferIds.has(tr.id) && tr.journalVoucherId) {
            linkedVoucherIdsFromDocs.add(tr.journalVoucherId);
          }
        }
        for (const tx of src.transactions) {
          if (transactionIds.has(tx.id) && tx.journalVoucherId) {
            linkedVoucherIdsFromDocs.add(tx.journalVoucherId);
          }
        }
        for (const chk of src.checks ?? []) {
          if (checkIds.has(chk.id) && chk.journalVoucherId) {
            linkedVoucherIdsFromDocs.add(chk.journalVoucherId);
          }
        }
        for (const m of removedMovements) {
          if (m.journalVoucherId) linkedVoucherIdsFromDocs.add(m.journalVoucherId);
        }

        const journalVoucherIds = new Set<string>([
          ...(input.journalVoucherIds ?? []),
          ...linkedVoucherIdsFromDocs,
        ]);
        for (const jv of src.journalVouchers) {
          if (
            journalVoucherIds.has(jv.id) ||
            (jv.contactId && contactIds.has(jv.contactId)) ||
            (jv.linkedInvoiceId && invoiceIds.has(jv.linkedInvoiceId)) ||
            (jv.linkedTransactionId && transactionIds.has(jv.linkedTransactionId)) ||
            (jv.linkedCheckId && checkIds.has(jv.linkedCheckId)) ||
            (jv.linkedStockMovementId && stockMovementIds.has(jv.linkedStockMovementId)) ||
            hasMarker(jv.description) ||
            hasMarker(jv.contactName) ||
            jv.lines.some((l) => hasMarker(l.description))
          ) {
            journalVoucherIds.add(jv.id);
          }
        }

        const reminderIds = new Set(input.reminderIds ?? []);
        for (const r of src.reminders ?? []) {
          if (
            reminderIds.has(r.id) ||
            hasMarker(r.title) ||
            hasMarker(r.content) ||
            (r.followUps ?? []).some((f) => hasMarker(f.note))
          ) {
            reminderIds.add(r.id);
          }
        }

        const auditLogIds = new Set<string>();
        for (const log of src.invoiceAuditLogs ?? []) {
          if (
            invoiceIds.has(log.invoiceId) ||
            invoiceNumbers.has(log.invoiceNumber) ||
            hasMarker(log.summary)
          ) {
            auditLogIds.add(log.id);
          }
        }

        // Reverse stock impact only for non-QA products touched by removed movements
        const stockReverseByProduct = new Map<string, number>();
        for (const m of removedMovements) {
          if (productIds.has(m.productId)) continue;
          stockReverseByProduct.set(
            m.productId,
            (stockReverseByProduct.get(m.productId) ?? 0) - m.quantityDelta
          );
        }

        // Safe warehouse deletion (never remove default or warehouses still used by non-QA products)
        const remainingProducts = src.products.filter((p) => !productIds.has(p.id));
        const safeWarehouseIds = new Set<string>();
        for (const w of src.warehouses) {
          if (!warehouseIds.has(w.id) || w.isDefault) continue;
          const used = remainingProducts.some(
            (p) => p.warehouseNumber === w.code || p.warehouseNumber === w.name
          );
          if (!used) safeWarehouseIds.add(w.id);
        }

        const nextProducts = remainingProducts.map((p) => {
          const rev = stockReverseByProduct.get(p.id);
          return rev ? { ...p, stock: Math.max(0, p.stock + rev) } : p;
        });

        const nextState: StoreState = {
          ...src,
          reminders: (src.reminders ?? []).filter((r) => !reminderIds.has(r.id)),
          journalVouchers: src.journalVouchers.filter((jv) => !journalVoucherIds.has(jv.id)),
          checks: (src.checks ?? []).filter((c) => !checkIds.has(c.id)),
          transactions: src.transactions.filter((tx) => !transactionIds.has(tx.id)),
          stocktakingSessions: (src.stocktakingSessions ?? []).filter(
            (st) => !stocktakingIds.has(st.id)
          ),
          warehouseTransfers: (src.warehouseTransfers ?? []).filter(
            (tr) => !warehouseTransferIds.has(tr.id)
          ),
          inventoryVouchers: (src.inventoryVouchers ?? []).filter(
            (iv) => !inventoryVoucherIds.has(iv.id)
          ),
          invoices: src.invoices.filter((inv) => !invoiceIds.has(inv.id)),
          stockMovements: src.stockMovements.filter((m) => !stockMovementIds.has(m.id)),
          invoiceAuditLogs: (src.invoiceAuditLogs ?? []).filter((l) => !auditLogIds.has(l.id)),
          products: nextProducts,
          contacts: src.contacts.filter((c) => !contactIds.has(c.id)),
          warehouses: src.warehouses.filter((w) => !safeWarehouseIds.has(w.id)),
        };

        const counts = {
          reminders: (src.reminders?.length ?? 0) - (nextState.reminders?.length ?? 0),
          journalVouchers: src.journalVouchers.length - nextState.journalVouchers.length,
          checks: (src.checks?.length ?? 0) - (nextState.checks?.length ?? 0),
          transactions: src.transactions.length - nextState.transactions.length,
          stocktakingSessions:
            (src.stocktakingSessions?.length ?? 0) - (nextState.stocktakingSessions?.length ?? 0),
          warehouseTransfers:
            (src.warehouseTransfers?.length ?? 0) - (nextState.warehouseTransfers?.length ?? 0),
          inventoryVouchers:
            (src.inventoryVouchers?.length ?? 0) - (nextState.inventoryVouchers?.length ?? 0),
          invoices: src.invoices.length - nextState.invoices.length,
          stockMovements: src.stockMovements.length - nextState.stockMovements.length,
          invoiceAuditLogs:
            (src.invoiceAuditLogs?.length ?? 0) - (nextState.invoiceAuditLogs?.length ?? 0),
          products: src.products.length - nextState.products.length,
          contacts: src.contacts.length - nextState.contacts.length,
          warehouses: src.warehouses.length - nextState.warehouses.length,
        };

        const totalRemoved = Object.values(counts).reduce((a, b) => a + b, 0);

        const remainingTaggedCount =
          nextState.contacts.filter((c) => hasMarker(c.name) || hasMarker(c.notes)).length +
          nextState.products.filter((p) => hasMarker(p.name) || hasMarker(p.notes)).length +
          nextState.invoices.filter((i) => hasMarker(i.notes) || hasMarker(i.contactName)).length +
          nextState.transactions.filter((t) => hasMarker(t.description)).length +
          (nextState.checks ?? []).filter((c) => hasMarker(c.description) || hasMarker(c.serialNumber)).length +
          nextState.journalVouchers.filter((j) => hasMarker(j.description)).length +
          (nextState.inventoryVouchers ?? []).filter((v) => hasMarker(v.notes) || hasMarker(v.reference)).length +
          (nextState.warehouseTransfers ?? []).filter((t) => hasMarker(t.notes)).length +
          (nextState.stocktakingSessions ?? []).filter((s) => hasMarker(s.title) || hasMarker(s.notes)).length +
          (nextState.reminders ?? []).filter((r) => hasMarker(r.title) || hasMarker(r.content)).length;

        return { nextState, counts, totalRemoved, remainingTaggedCount };
      };

      const preview = computePurge(stateRef.current);
      setState((prev) => computePurge(prev).nextState);
      return {
        totalRemoved: preview.totalRemoved,
        counts: preview.counts,
        remainingTaggedCount: preview.remainingTaggedCount,
      };
    },
    []
  );

  const resetSelectedData = useCallback(
    (categoryIds: ResetCategoryId[]) => {
      const normalized = normalizeResetCategorySelection(categoryIds);
      const selected = new Set<ResetCategoryId>(normalized);

      if (normalized.length === 0) {
        return { appliedCategories: [], removedCount: 0 };
      }

      const snap = stateRef.current;
      let removedCount = 0;
      if (selected.has('invoices')) removedCount += snap.invoices.length;
      if (selected.has('journalVouchers')) removedCount += snap.journalVouchers.length;
      if (selected.has('transactions')) removedCount += snap.transactions.length;
      if (selected.has('checks')) removedCount += snap.checks.length;
      if (selected.has('inventoryVouchers')) removedCount += (snap.inventoryVouchers ?? []).length;
      if (selected.has('warehouseTransfers')) removedCount += (snap.warehouseTransfers ?? []).length;
      if (selected.has('stockMovements')) removedCount += snap.stockMovements.length;
      if (selected.has('stocktakingSessions')) removedCount += (snap.stocktakingSessions ?? []).length;
      if (selected.has('cashierShifts')) removedCount += (snap.cashierShifts ?? []).length;
      if (selected.has('productionOrders')) removedCount += (snap.productionOrders ?? []).length;
      if (selected.has('productionBoms')) removedCount += (snap.productionBoms ?? []).length;
      if (selected.has('wordpressOrders')) removedCount += (snap.wordpressOrders ?? []).length;
      if (selected.has('invoiceAuditLogs')) removedCount += (snap.invoiceAuditLogs ?? []).length;
      if (selected.has('networkEvents')) removedCount += (snap.networkEvents ?? []).length;
      if (selected.has('contacts')) removedCount += snap.contacts.length;
      if (selected.has('products')) removedCount += snap.products.length;
      if (selected.has('financialAccounts')) removedCount += snap.financialAccounts.length;
      if (selected.has('warehouses')) removedCount += Math.max(0, snap.warehouses.length - 1);

      setState((prev) => {
        const next: StoreState = { ...prev };
        if (selected.has('invoices')) next.invoices = [];
        if (selected.has('journalVouchers')) next.journalVouchers = [];
        if (selected.has('transactions')) next.transactions = [];
        if (selected.has('checks')) next.checks = [];
        if (selected.has('inventoryVouchers')) next.inventoryVouchers = [];
        if (selected.has('warehouseTransfers')) next.warehouseTransfers = [];
        if (selected.has('stockMovements')) next.stockMovements = [];
        if (selected.has('stocktakingSessions')) next.stocktakingSessions = [];
        if (selected.has('cashierShifts')) next.cashierShifts = [];
        if (selected.has('productionOrders')) next.productionOrders = [];
        if (selected.has('productionBoms')) next.productionBoms = [];
        if (selected.has('wordpressOrders')) next.wordpressOrders = [];
        if (selected.has('invoiceAuditLogs')) next.invoiceAuditLogs = [];
        if (selected.has('networkEvents')) next.networkEvents = [];
        if (selected.has('contacts')) next.contacts = [];
        if (selected.has('products')) next.products = [];
        if (selected.has('financialAccounts')) {
          next.financialAccounts = [
            {
              id: 'acc-cash-main',
              code: '101',
              name: 'صندوق اصلی فروشگاه',
              type: 'cash',
              isDefault: true,
              isActive: true,
              createdAt: new Date().toISOString(),
            },
          ];
          next.settings = {
            ...next.settings,
            openingCash: 0,
            openingBank: 0,
          };
        }
        if (selected.has('warehouses')) {
          const defaultWh = createDefaultWarehouses();
          next.warehouses = defaultWh.slice(0, 1);
        }
        if (selected.has('accounts')) {
          next.accounts = createDefaultAccounts();
        }
        if (selected.has('documentCounters')) {
          next.documentCounters = undefined;
        }
        return next;
      });

      skipNextSqlDiffRef.current = true;
      clearSqlOutbox();
      clearCloudOutbox();
      setSqlLastError(null);
      setSqlMetaTick((t) => t + 1);
      setSyncMetaTick((t) => t + 1);
      notify(
        `خام کردن انتخابی انجام شد (${toPersianDigits(normalized.length)} بخش، ${toPersianDigits(removedCount)} رکورد).`,
        'success'
      );
      return { appliedCategories: normalized, removedCount };
    },
    [notify]
  );

  const openCashierShift = useCallback(
    (input: {
      cashierId: string;
      cashierName: string;
      registerAccountId?: string;
      registerAccountName?: string;
      date: string;
      openingFloat: number;
      scopeMode: CashierShiftScopeMode;
      notes?: string;
    }) => {
      const existingShifts = state.cashierShifts ?? [];
      const alreadyOpen = existingShifts.find(
        (s) => s.status === 'open' && s.cashierId === input.cashierId
      );
      if (alreadyOpen) {
        return {
          ok: false,
          error: `برای «${input.cashierName}» هم‌اکنون شیفت باز (${alreadyOpen.shiftNumber}) فعال است. ابتدا آن را تحویل دهید.`,
        };
      }
      const nextNum = 101 + existingShifts.length;
      const shift: CashierShift = {
        id: generateId('sh'),
        shiftNumber: `ش-${toPersianDigits(nextNum)}`,
        cashierId: input.cashierId,
        cashierName: input.cashierName,
        registerAccountId: input.registerAccountId,
        registerAccountName: input.registerAccountName,
        date: input.date,
        openedAt: new Date().toISOString(),
        status: 'open',
        openingFloat: Math.max(0, Math.round(input.openingFloat || 0)),
        scopeMode: input.scopeMode,
        notes: input.notes?.trim() || undefined,
      };
      setState((prev) => ({
        ...prev,
        cashierShifts: [shift, ...(prev.cashierShifts ?? [])],
      }));
      notify(`شیفت ${shift.shiftNumber} برای «${shift.cashierName}» افتتاح شد.`);
      return { ok: true, shift };
    },
    [state.cashierShifts, notify]
  );

  const closeCashierShift = useCallback(
    (
      shiftId: string,
      input: {
        countedCash: number;
        countedPos: number;
        countedCardToCard: number;
        countedBankTransfer: number;
        handoverToName?: string;
        notes?: string;
      }
    ) => {
      const existing = (state.cashierShifts ?? []).find((s) => s.id === shiftId);
      if (!existing) {
        return { ok: false, error: 'شیفت مورد نظر یافت نشد.' };
      }
      if (existing.status === 'closed') {
        return { ok: false, error: 'این شیفت قبلاً بسته و تحویل داده شده است.' };
      }
      const closedAt = new Date().toISOString();
      const summary = computeShiftSummary(
        { ...existing, closedAt },
        state.invoices,
        state.transactions
      );
      const countedCash = Math.max(0, Math.round(input.countedCash || 0));
      const countedPos = Math.max(0, Math.round(input.countedPos || 0));
      const countedCardToCard = Math.max(0, Math.round(input.countedCardToCard || 0));
      const countedBankTransfer = Math.max(0, Math.round(input.countedBankTransfer || 0));

      const cashDifference = countedCash - summary.expectedCash;
      const posDifference = countedPos - summary.expectedPos;
      const cardToCardDifference = countedCardToCard - summary.expectedCardToCard;
      const bankTransferDifference = countedBankTransfer - summary.expectedBankTransfer;
      const totalDifference =
        cashDifference + posDifference + cardToCardDifference + bankTransferDifference;

      const updated: CashierShift = {
        ...existing,
        closedAt,
        status: 'closed',
        expectedCash: summary.expectedCash,
        expectedPos: summary.expectedPos,
        expectedCardToCard: summary.expectedCardToCard,
        expectedBankTransfer: summary.expectedBankTransfer,
        expectedCredit: summary.expectedCredit,
        expectedCheck: summary.expectedCheck,
        expectedBarter: summary.expectedBarter,
        totalSales: summary.totalSales,
        invoiceCount: summary.invoiceCount,
        totalDiscount: summary.totalDiscount,
        cashReceipts: summary.cashReceipts,
        cashPayments: summary.cashPayments,
        countedCash,
        countedPos,
        countedCardToCard,
        countedBankTransfer,
        cashDifference,
        posDifference,
        cardToCardDifference,
        bankTransferDifference,
        totalDifference,
        handoverToName: input.handoverToName?.trim() || undefined,
        notes: input.notes?.trim() || existing.notes,
      };

      setState((prev) => ({
        ...prev,
        cashierShifts: (prev.cashierShifts ?? []).map((s) => (s.id === shiftId ? updated : s)),
      }));
      notify(`تحویل صندوق ${updated.shiftNumber} با موفقیت ثبت شد.`);
      return { ok: true, shift: updated };
    },
    [state.cashierShifts, state.invoices, state.transactions, notify]
  );

  const approveCashierShift = useCallback(
    (shiftId: string, approverName: string) => {
      setState((prev) => ({
        ...prev,
        cashierShifts: (prev.cashierShifts ?? []).map((s) =>
          s.id === shiftId
            ? {
                ...s,
                approvedByAdmin: true,
                approvedByName: approverName,
                approvedAt: new Date().toISOString(),
              }
            : s
        ),
      }));
      notify('صورت‌جلسه تحویل صندوق توسط مدیر تأیید شد.');
    },
    [notify]
  );

  const deleteCashierShift = useCallback(
    (shiftId: string) => {
      if (!isApprovalBypassRef.current) {
        const target = (stateRef.current.cashierShifts ?? []).find((s) => s.id === shiftId);
        enqueuePendingDeletion({
          entityType: 'cashier_shift',
          entityId: shiftId,
          entityLabel: target ? `شیفت صندوقدار ${target.cashierName}` : `شیفت ${shiftId}`,
        });
        return;
      }
      setState((prev) => ({
        ...prev,
        cashierShifts: (prev.cashierShifts ?? []).filter((s) => s.id !== shiftId),
      }));
      notify('رکورد شیفت صندوقدار با تأیید مدیریت حذف نهایی شد.', 'info');
    },
    [enqueuePendingDeletion, notify]
  );

  const approvePendingDeletion = useCallback(
    (requestId: string, reviewNote?: string): { ok: boolean; error?: string } => {
      if (!isCurrentOperatorAdmin()) {
        const err = 'تنها مدیر سیستم مجاز به تأیید مرحله دوم و حذف نهایی اطلاعات است.';
        notify(err, 'error');
        return { ok: false, error: err };
      }
      const req = (stateRef.current.pendingDeletions ?? []).find((r) => r.id === requestId);
      if (!req) return { ok: false, error: 'درخواست حذف یافت نشد.' };
      if (req.status !== 'pending_approval') {
        return { ok: false, error: 'این درخواست قبلاً بررسی شده است.' };
      }

      isApprovalBypassRef.current = true;
      let outcome: { ok: boolean; error?: string } = { ok: true };
      try {
        switch (req.entityType) {
          case 'contact':
            if (!deleteContact(req.entityId)) {
              outcome = { ok: false, error: 'شرایط حذف نهایی طرف‌حساب برقرار نیست.' };
            }
            break;
          case 'product':
            if (!deleteProduct(req.entityId)) {
              outcome = { ok: false, error: 'شرایط حذف نهایی کالا برقرار نیست.' };
            }
            break;
          case 'invoice':
            outcome = deleteInvoice(req.entityId);
            break;
          case 'secondary_db':
            deleteSecondaryDb(req.entityId);
            break;
          case 'inventory_voucher':
            deleteInventoryVoucher(req.entityId);
            break;
          case 'stocktaking_session':
            deleteStocktakingSession(req.entityId);
            break;
          case 'production_bom':
            deleteProductionBom(req.entityId);
            break;
          case 'production_order':
            deleteProductionOrder(req.entityId);
            break;
          case 'transaction':
            deleteTransaction(req.entityId);
            break;
          case 'journal_voucher': {
            const jv = stateRef.current.journalVouchers.find((v) => v.id === req.entityId);
            if (jv?.source === 'manual') {
              deleteManualJournalVoucher(req.entityId);
            } else {
              permanentlyDeleteJournalVouchers([req.entityId]);
            }
            break;
          }
          case 'reminder':
            deleteReminder(req.entityId);
            break;
          case 'account':
            if (!deleteAccount(req.entityId)) {
              outcome = { ok: false, error: 'شرایط حذف نهایی کد حسابداری برقرار نیست.' };
            }
            break;
          case 'branch':
            if (!deleteBranch(req.entityId)) {
              outcome = { ok: false, error: 'شرایط حذف نهایی شعبه برقرار نیست.' };
            }
            break;
          case 'warehouse':
            if (!deleteWarehouse(req.entityId)) {
              outcome = { ok: false, error: 'شرایط حذف نهایی انبار برقرار نیست.' };
            }
            break;
          case 'warehouse_location':
            if (!deleteWarehouseLocation(req.parentId || '', req.entityId)) {
              outcome = { ok: false, error: 'شرایط حذف نهایی لوکیشن برقرار نیست.' };
            }
            break;
          case 'warehouse_transfer':
            deleteWarehouseTransfer(req.entityId);
            break;
          case 'check':
            deleteCheck(req.entityId);
            break;
          case 'financial_account':
            if (!deleteFinancialAccount(req.entityId)) {
              outcome = { ok: false, error: 'شرایط حذف نهایی حساب مالی برقرار نیست.' };
            }
            break;
          case 'user_group':
            if (!deleteUserGroup(req.entityId)) {
              outcome = { ok: false, error: 'شرایط حذف نهایی گروه کاربری برقرار نیست.' };
            }
            break;
          case 'user':
            if (!deleteUser(req.entityId)) {
              outcome = { ok: false, error: 'شرایط حذف نهایی کاربر برقرار نیست.' };
            }
            break;
          case 'cashier_shift':
            deleteCashierShift(req.entityId);
            break;
        }
      } finally {
        isApprovalBypassRef.current = false;
      }

      if (!outcome.ok) return outcome;

      const sess = loadActiveSession();
      const reviewer = sess
        ? stateRef.current.users.find((u) => u.id === sess.userId)
        : undefined;
      const nowIso = new Date().toISOString();
      const activity: UserActivityLogEntry = {
        id: generateId('ual'),
        timestamp: nowIso,
        userId: reviewer?.id ?? sess?.userId ?? 'system',
        userName: reviewer?.fullName || reviewer?.username || 'مدیر سیستم',
        action: 'delete',
        module: 'settings',
        entityId: req.entityId,
        entityRef: req.entityLabel,
        summary: `مرحله دوم (حذف نهایی با تأیید مدیریت): «${req.entityLabel}»`,
        diffs: [
          {
            field: 'deletionStage',
            label: 'وضعیت حذف',
            before: 'در انتظار تأیید مدیریت',
            after: 'تأیید و حذف نهایی شد',
          },
        ],
      };

      setState((prev) => ({
        ...prev,
        pendingDeletions: (prev.pendingDeletions ?? []).map((r) =>
          r.id === requestId
            ? {
                ...r,
                status: 'approved',
                reviewedBy: reviewer?.fullName || reviewer?.username || 'مدیر سیستم',
                reviewedByUserId: reviewer?.id ?? sess?.userId,
                reviewedAt: nowIso,
                reviewNote,
              }
            : r
        ),
        userActivityLogs: [activity, ...(prev.userActivityLogs ?? [])].slice(0, 500),
      }));
      return { ok: true };
    },
    [
      isCurrentOperatorAdmin,
      deleteContact,
      deleteProduct,
      deleteInvoice,
      deleteSecondaryDb,
      deleteInventoryVoucher,
      deleteStocktakingSession,
      deleteProductionBom,
      deleteProductionOrder,
      deleteTransaction,
      deleteManualJournalVoucher,
      permanentlyDeleteJournalVouchers,
      deleteReminder,
      deleteAccount,
      deleteBranch,
      deleteWarehouse,
      deleteWarehouseLocation,
      deleteWarehouseTransfer,
      deleteCheck,
      deleteFinancialAccount,
      deleteUserGroup,
      deleteUser,
      deleteCashierShift,
      notify,
    ]
  );

  const rejectPendingDeletion = useCallback(
    (requestId: string, reviewNote?: string): { ok: boolean; error?: string } => {
      if (!isCurrentOperatorAdmin()) {
        const err = 'تنها مدیر سیستم مجاز به بررسی و رد درخواست‌های حذف است.';
        notify(err, 'error');
        return { ok: false, error: err };
      }
      const req = (stateRef.current.pendingDeletions ?? []).find((r) => r.id === requestId);
      if (!req) return { ok: false, error: 'درخواست حذف یافت نشد.' };
      if (req.status !== 'pending_approval') {
        return { ok: false, error: 'این درخواست قبلاً بررسی شده است.' };
      }
      const sess = loadActiveSession();
      const reviewer = sess
        ? stateRef.current.users.find((u) => u.id === sess.userId)
        : undefined;
      const nowIso = new Date().toISOString();
      const activity: UserActivityLogEntry = {
        id: generateId('ual'),
        timestamp: nowIso,
        userId: reviewer?.id ?? sess?.userId ?? 'system',
        userName: reviewer?.fullName || reviewer?.username || 'مدیر سیستم',
        action: 'update',
        module: 'settings',
        entityId: req.entityId,
        entityRef: req.entityLabel,
        summary: `رد درخواست حذف و حفظ داده: «${req.entityLabel}»`,
        diffs: [
          {
            field: 'deletionStage',
            label: 'وضعیت حذف',
            before: 'در انتظار تأیید مدیریت',
            after: 'رد شد — داده حفظ گردید',
          },
        ],
      };
      setState((prev) => ({
        ...prev,
        journalVouchers:
          req.entityType === 'journal_voucher'
            ? prev.journalVouchers.map((jv) =>
                jv.id === req.entityId
                  ? { ...jv, isHidden: false, hiddenAt: undefined, hiddenReason: undefined }
                  : jv
              )
            : prev.journalVouchers,
        pendingDeletions: (prev.pendingDeletions ?? []).map((r) =>
          r.id === requestId
            ? {
                ...r,
                status: 'rejected',
                reviewedBy: reviewer?.fullName || reviewer?.username || 'مدیر سیستم',
                reviewedByUserId: reviewer?.id ?? sess?.userId,
                reviewedAt: nowIso,
                reviewNote,
              }
            : r
        ),
        userActivityLogs: [activity, ...(prev.userActivityLogs ?? [])].slice(0, 500),
      }));
      notify(`درخواست حذف «${req.entityLabel}» رد شد و اطلاعات اصلی مجدداً نمایش داده می‌شود.`, 'info');
      return { ok: true };
    },
    [isCurrentOperatorAdmin, notify]
  );

  const setJournalVoucherApprovalStatus = useCallback(
    (
      voucherId: string,
      status: DocumentApprovalStatus,
      note?: string
    ): { ok: boolean; error?: string } => {
      if ((status === 'approved' || status === 'rejected') && !isCurrentOperatorAdmin()) {
        const err = 'تأیید نهایی یا رد سند در کارتابل فقط با دسترسی مدیریت مجاز است.';
        notify(err, 'error');
        return { ok: false, error: err };
      }
      const target = stateRef.current.journalVouchers.find((v) => v.id === voucherId);
      if (!target) return { ok: false, error: 'سند حسابداری یافت نشد.' };
      if (status === 'approved' && !target.isBalanced) {
        const err = 'امکان تأیید نهایی سند نامتوازن وجود ندارد؛ ابتدا بدهکار و بستانکار را تراز کنید.';
        notify(err, 'error');
        return { ok: false, error: err };
      }
      const sess = loadActiveSession();
      const actor = sess ? stateRef.current.users.find((u) => u.id === sess.userId) : undefined;
      const actorName = actor?.fullName || actor?.username || 'مدیر سیستم';
      const nowIso = new Date().toISOString();
      const statusLabel =
        status === 'approved'
          ? 'تأیید نهایی‌شده'
          : status === 'rejected'
            ? 'برگشت‌خورده برای اصلاح'
            : status === 'in_review'
              ? 'در کارتابل بررسی مدیریت'
              : 'پیش‌نویس';
      const activity: UserActivityLogEntry = {
        id: generateId('ual'),
        timestamp: nowIso,
        userId: actor?.id ?? sess?.userId ?? 'system',
        userName: actorName,
        action: 'update',
        module: 'journal',
        entityId: voucherId,
        entityRef: target.voucherNumber,
        summary: `تغییر وضعیت کارتابل سند ${target.voucherNumber} به «${statusLabel}»`,
        diffs: [
          {
            field: 'approvalStatus',
            label: 'وضعیت کارتابل',
            before: target.approvalStatus ?? 'draft',
            after: status,
          },
        ],
      };
      setState((prev) => ({
        ...prev,
        journalVouchers: prev.journalVouchers.map((v) =>
          v.id === voucherId
            ? {
                ...v,
                approvalStatus: status,
                approvedBy: status === 'approved' || status === 'rejected' ? actorName : v.approvedBy,
                approvedAt: status === 'approved' || status === 'rejected' ? nowIso : v.approvedAt,
                approvalNote: note?.trim() || v.approvalNote,
              }
            : v
        ),
        userActivityLogs: [activity, ...(prev.userActivityLogs ?? [])].slice(0, 500),
      }));
      notify(`وضعیت سند ${target.voucherNumber} به «${statusLabel}» تغییر یافت.`);
      return { ok: true };
    },
    [isCurrentOperatorAdmin, notify]
  );

  const setCheckApprovalStatus = useCallback(
    (
      checkId: string,
      status: DocumentApprovalStatus,
      note?: string
    ): { ok: boolean; error?: string } => {
      if ((status === 'approved' || status === 'rejected') && !isCurrentOperatorAdmin()) {
        const err = 'تأیید نهایی یا رد چک در کارتابل فقط با دسترسی مدیریت مجاز است.';
        notify(err, 'error');
        return { ok: false, error: err };
      }
      const target = (stateRef.current.checks ?? []).find((c) => c.id === checkId);
      if (!target) return { ok: false, error: 'چک موردنظر یافت نشد.' };
      const sess = loadActiveSession();
      const actor = sess ? stateRef.current.users.find((u) => u.id === sess.userId) : undefined;
      const actorName = actor?.fullName || actor?.username || 'مدیر سیستم';
      const nowIso = new Date().toISOString();
      const statusLabel =
        status === 'approved'
          ? 'تأیید نهایی‌شده'
          : status === 'rejected'
            ? 'برگشت‌خورده برای اصلاح'
            : status === 'in_review'
              ? 'در کارتابل بررسی'
              : 'پیش‌نویس';
      const activity: UserActivityLogEntry = {
        id: generateId('ual'),
        timestamp: nowIso,
        userId: actor?.id ?? sess?.userId ?? 'system',
        userName: actorName,
        action: 'update',
        module: 'treasury',
        entityId: checkId,
        entityRef: target.serialNumber,
        summary: `تغییر وضعیت کارتابل چک ${target.serialNumber} به «${statusLabel}»`,
        diffs: [
          {
            field: 'approvalStatus',
            label: 'وضعیت کارتابل چک',
            before: target.approvalStatus ?? 'draft',
            after: status,
          },
        ],
      };
      setState((prev) => ({
        ...prev,
        checks: (prev.checks ?? []).map((c) =>
          c.id === checkId
            ? {
                ...c,
                approvalStatus: status,
                approvedBy: status === 'approved' || status === 'rejected' ? actorName : c.approvedBy,
                approvedAt: status === 'approved' || status === 'rejected' ? nowIso : c.approvedAt,
                approvalNote: note?.trim() || c.approvalNote,
              }
            : c
        ),
        userActivityLogs: [activity, ...(prev.userActivityLogs ?? [])].slice(0, 500),
      }));
      notify(`وضعیت چک ${target.serialNumber} به «${statusLabel}» تغییر یافت.`);
      return { ok: true };
    },
    [isCurrentOperatorAdmin, notify]
  );

  const createInitialSetupUser = useCallback(
    async (input: {
      username: string;
      fullName: string;
      password: string;
      phone?: string;
      deviceMode: 'desktop' | 'mobile';
      isFirstSetup: boolean;
    }): Promise<{ ok: boolean; error?: string; userId?: string }> => {
      const cleanUsername = input.username.trim().toLowerCase();
      const cleanFullName = input.fullName.trim();
      if (!cleanUsername || cleanFullName.length < 2) {
        return { ok: false, error: 'نام کاربری و نام کامل الزامی است.' };
      }
      if (stateRef.current.users.some((u) => u.username.toLowerCase() === cleanUsername)) {
        return { ok: false, error: 'این نام کاربری قبلاً در سیستم ثبت شده است.' };
      }
      const assignedGroupId = input.isFirstSetup
        ? 'grp-admin'
        : stateRef.current.userGroups.find((g) => g.id === 'grp-cashier')?.id ??
          stateRef.current.userGroups.find((g) => g.id !== 'grp-admin')?.id ??
          'grp-cashier';
      const assignedGroup =
        stateRef.current.userGroups.find((g) => g.id === assignedGroupId) ??
        stateRef.current.userGroups[0];
      const defaultCash = stateRef.current.financialAccounts.find((a) => a.type === 'cash')?.id;
      const newUserId = generateId('usr');
      const nextNum = 101 + stateRef.current.users.length;
      const newUser: AppUser = {
        id: newUserId,
        code: `ک-${toPersianDigits(nextNum)}`,
        username: cleanUsername,
        fullName: cleanFullName,
        phone: input.phone?.trim() ?? '',
        groupId: assignedGroupId,
        deviceMode: input.deviceMode,
        permissionMode: 'group',
        customPermissions: { ...assignedGroup.permissions },
        allowedCashAccountIds: defaultCash ? [defaultCash] : [],
        allowedPosBankIds: [],
        allowedCardToCardBankIds: [],
        defaultCashAccountId: defaultCash,
        isActive: true,
        createdAt: new Date().toISOString(),
      };
      await setUserPassword(newUserId, input.password);
      const activity: UserActivityLogEntry = {
        id: generateId('ual'),
        timestamp: new Date().toISOString(),
        userId: newUserId,
        userName: cleanFullName,
        action: 'create',
        module: 'users',
        entityId: newUserId,
        entityRef: cleanUsername,
        summary: input.isFirstSetup
          ? `راه‌اندازی اولیه: ایجاد کاربر مدیر «${cleanFullName}»`
          : `ایجاد کاربر جدید از صفحه ورود: «${cleanFullName}» (دسترسی پایه)`,
        diffs: [],
      };
      setState((prev) => ({
        ...prev,
        users: [newUser, ...prev.users],
        userActivityLogs: [activity, ...(prev.userActivityLogs ?? [])].slice(0, 500),
      }));
      notify(`کاربر «${cleanFullName}» با موفقیت ایجاد شد.`);
      return { ok: true, userId: newUserId };
    },
    [notify]
  );

  return (
    <StoreContext.Provider
      value={{
        state,
        toasts,
        dismissToast,
        notify,
        addContact,
        updateContact,
        deleteContact,
        addProduct,
        updateProduct,
        deleteProduct,
        adjustStock,
        createInvoice,
        updateInvoice,
        updateInvoiceAttachments,
        deleteInvoice,
        createInvoiceReturn,
        logUserActivity,
        pendingDeletions: state.pendingDeletions ?? [],
        approvePendingDeletion,
        rejectPendingDeletion,
        setJournalVoucherApprovalStatus,
        setCheckApprovalStatus,
        createInitialSetupUser,
        activeDbId,
        activeDbMeta: secondaryDbs.find((d) => d.id === activeDbId) ?? null,
        secondaryDbs,
        switchToDatabase,
        createSecondaryDb,
        deleteSecondaryDb,
        transferToSecondaryDb,
        createInventoryVoucher,
        deleteInventoryVoucher,
        createStocktakingSession,
        updateStocktakingSession,
        reconcileStocktakingSession,
        deleteStocktakingSession,
        addProductionBom,
        updateProductionBom,
        deleteProductionBom,
        createProductionOrder,
        updateProductionOrderStatus,
        completeProductionOrder,
        deleteProductionOrder,
        addTransaction,
        addSplitTransactions,
        importTransactionsBatch,
        deleteTransaction,
        addManualJournalVoucher,
        updateJournalVoucher,
        deleteManualJournalVoucher,
        hideJournalVouchers,
        restoreJournalVouchers,
        permanentlyDeleteJournalVouchers,
        duplicateJournalVoucher,
        transferAccountCoding,
        mergeJournalVouchers,
        renumberJournalVouchers,
        syncMissingJournalVouchers,
        updateSettings,
        addReminder,
        updateReminder,
        deleteReminder,
        addReminderFollowUp,
        logReminderSms,
        addAccount,
        updateAccount,
        deleteAccount,
        addBranch,
        updateBranch,
        deleteBranch,
        addWarehouse,
        updateWarehouse,
        deleteWarehouse,
        addWarehouseLocation,
        updateWarehouseLocation,
        deleteWarehouseLocation,
        createWarehouseTransfer,
        completeWarehouseTransfer,
        cancelWarehouseTransfer,
        deleteWarehouseTransfer,
        addCheck,
        updateCheck,
        updateCheckStatus,
        deleteCheck,
        updateOpeningContactBalance,
        updateOpeningProductStock,
        importContactsBatch,
        importProductsBatch,
        importAccountsBatch,
        importWarehousesBatch,
        importChecksBatch,
        addFinancialAccount,
        updateFinancialAccount,
        deleteFinancialAccount,
        addUserGroup,
        updateUserGroup,
        deleteUserGroup,
        addUser,
        updateUser,
        deleteUser,
        openCashierShift,
        closeCashierShift,
        approveCashierShift,
        deleteCashierShift,
        exportBackup,
        exportNamedBackup,
        createVerifiedPreUpdateBackup,
        restoreLastPreUpdateBackup: async () => {
          const snap = await loadPreUpdateBackupSnapshotJson();
          if (!snap) {
            return {
              ok: false,
              error:
                'تصویر پشتیبان داخلی یافت نشد. لطفاً فایل پشتیبان دانلودشده (.sql) را از بخش بازیابی انتخاب کنید.',
            };
          }
          const ok = importBackup(snap);
          return ok
            ? { ok: true }
            : { ok: false, error: 'بازیابی از تصویر پشتیبان داخلی با خطا مواجه شد.' };
        },
        importBackup,
        resetSampleData,
        resetSelectedData,
        purgeQaBotRecords,
        cloudSync: (() => {
          void syncMetaTick;
          const meta = getSyncMetaSnapshot();
          const mode: CloudSyncSnapshot['mode'] = !isOnline
            ? 'offline'
            : !firebaseUser
              ? 'unlinked'
              : isSyncing
                ? 'syncing'
                : lastSyncError
                  ? 'error'
                  : meta.pendingCount > 0
                    ? 'pending'
                    : 'synced';
          return {
            mode,
            isOnline,
            firebaseUser: firebaseUser
              ? {
                  uid: firebaseUser.uid,
                  email: firebaseUser.email,
                  displayName: firebaseUser.displayName,
                }
              : null,
            pendingCount: firebaseUser ? meta.pendingCount : listCloudOutboxItems().length > 0 && sqlStatus.connected ? 0 : meta.pendingCount,
            lastSyncAt: meta.lastSyncAt,
            lastError: lastSyncError,
            activeListeners,
            remoteUpdatesReceived,
            recordsSyncedTotal: meta.recordsSyncedTotal,
          };
        })(),
        connectServerDevice: async () => {
          const res = await connectServerSyncDevice();
          if (res.ok) {
            setLastSyncError(null);
            notify('دستگاه با موفقیت به دیتابیس سرور متصل شد.');
            if (res.user && navigator.onLine) {
              void runFlushInternal(res.user);
            }
          } else if (res.error) {
            setLastSyncError(res.error);
            notify(res.error, 'error');
          }
          return { ok: res.ok, error: res.error };
        },
        disconnectServerDevice: async () => {
          await disconnectServerSyncDevice();
          knownRemoteKeysRef.current.clear();
          setLastSyncError(null);
          notify('اتصال دستگاه به دیتابیس سرور قطع شد؛ ثبت آفلاین همچنان فعال است.', 'info');
        },
        flushCloudOutboxNow: async () => {
          if (!firebaseUser) {
            return {
              flushed: 0,
              remaining: getSyncMetaSnapshot().pendingCount,
              error: 'ابتدا دستگاه را به دیتابیس سرور متصل کنید.',
            };
          }
          if (!navigator.onLine) {
            return {
              flushed: 0,
              remaining: getSyncMetaSnapshot().pendingCount,
              error: 'شبکه قطع است؛ تغییرات در صف آفلاین ذخیره مانده‌اند.',
            };
          }
          const res = await runFlushInternal(firebaseUser);
          if (res.flushed > 0) {
            notify(`${toPersianDigits(res.flushed)} تغییر با دیتابیس سرور همگام‌سازی شد.`);
          } else if (res.error) {
            notify(res.error, 'error');
          } else {
            notify('تمام تغییرات با سرور همگام است.', 'info');
          }
          return res;
        },
        pushFullWorkspaceToServer: async () => {
          if (!firebaseUser) {
            return {
              ok: false,
              queued: 0,
              flushed: 0,
              error: 'ابتدا دستگاه را به دیتابیس سرور متصل کنید.',
            };
          }
          const queued = enqueueFullWorkspace(stateRef.current, getOperatorName());
          setSyncMetaTick((t) => t + 1);
          if (!navigator.onLine) {
            notify(
              `${toPersianDigits(queued)} رکورد در صف آفلاین قرار گرفت و پس از اتصال شبکه ارسال می‌شود.`,
              'info'
            );
            return { ok: true, queued, flushed: 0 };
          }
          const res = await runFlushInternal(firebaseUser);
          if (!res.error) {
            notify(`${toPersianDigits(res.flushed)} رکورد به دیتابیس سرور ارسال شد.`);
          } else {
            notify(res.error, 'error');
          }
          return { ok: !res.error, queued, flushed: res.flushed, error: res.error };
        },
        sqlSync: (() => {
          void sqlMetaTick;
          const meta = getSqlSyncMetaSnapshot();
          return {
            connected: sqlStatus.connected,
            engine: sqlStatus.engine,
            serverName: sqlStatus.serverName,
            databaseName: sqlStatus.databaseName,
            pendingCount: sqlStatus.connected ? meta.pendingCount : 0,
            isSyncing: sqlStatus.connected ? sqlIsSyncing : false,
            lastSyncAt: meta.lastSyncAt || sqlStatus.lastSyncAt || null,
            lastError: sqlStatus.connected ? sqlLastError || meta.lastError : null,
            recordsSyncedTotal: meta.recordsSyncedTotal,
          };
        })(),
        pullAllFromSqlNow: async () => {
          if (!sqlAnyConnectedRef.current) {
            return { ok: false, totalRecords: 0, error: 'اتصال فعال به سرور SQL وجود ندارد.' };
          }
          const res = await hydrateFromSqlOnConnect(true);
          if (res.ok) {
            notify(`اطلاعات از دیتابیس SQL بارگذاری شد (${toPersianDigits(res.totalRecords)} رکورد).`);
          } else if (res.error) {
            notify(res.error, 'error');
          }
          return res;
        },
        pushAllToSqlNow: async () => {
          if (!sqlStatusRef.current.connected) {
            return {
              ok: false,
              queued: 0,
              flushed: 0,
              error: 'ابتدا اتصال به سرور SQL را برقرار کنید.',
            };
          }
          const queued = enqueueFullSqlWorkspace(stateRef.current, getOperatorName());
          setSqlMetaTick((t) => t + 1);
          if (!navigator.onLine) {
            notify(
              `${toPersianDigits(queued)} رکورد در صف ذخیره SQL قرار گرفت و پس از اتصال ارسال می‌شود.`,
              'info'
            );
            return { ok: true, queued, flushed: 0 };
          }
          const res = await runSqlFlushInternal();
          if (!res.error) {
            notify(`${toPersianDigits(res.flushed)} رکورد با موفقیت در دیتابیس SQL ذخیره شد.`);
          } else {
            notify(res.error, 'error');
          }
          return { ok: !res.error, queued, flushed: res.flushed, error: res.error };
        },
        flushSqlOutboxNow: async () => {
          if (!sqlStatusRef.current.connected) {
            return {
              flushed: 0,
              remaining: getSqlSyncMetaSnapshot().pendingCount,
              error: 'اتصال فعال به سرور SQL وجود ندارد.',
            };
          }
          if (!navigator.onLine) {
            return {
              flushed: 0,
              remaining: getSqlSyncMetaSnapshot().pendingCount,
              error: 'شبکه قطع است؛ تغییرات در صف ذخیره SQL باقی ماندند.',
            };
          }
          const res = await runSqlFlushInternal();
          if (res.flushed > 0) {
            notify(`${toPersianDigits(res.flushed)} تغییر در دیتابیس SQL ذخیره شد.`);
          } else if (res.error) {
            notify(res.error, 'error');
          }
          return res;
        },
        tabLock: {
          isEditor: isTabEditor,
          takeOver: () => {
            tabLockRef.current?.takeOver();
            notify('اجازه ویرایش به این تب منتقل شد.', 'info');
          },
        },
      }}
    >
      {corruptedData ? (
        <DataRecoveryScreen
          rawData={corruptedData.raw}
          reason={corruptedData.reason}
          onRestoreBackup={(jsonText) => {
            try {
              const parsed = JSON.parse(jsonText) as StoreState;
              if (
                !parsed ||
                !Array.isArray(parsed.contacts) ||
                !Array.isArray(parsed.products) ||
                !Array.isArray(parsed.invoices) ||
                !Array.isArray(parsed.transactions)
              ) {
                return false;
              }
              const hydrated = hydrateParsedStoreState(parsed);
              setCorruptedData(null);
              setState(hydrated);
              notify('اطلاعات پشتیبان با موفقیت بازیابی شد.');
              return true;
            } catch {
              return false;
            }
          }}
          onResetFresh={() => {
            const seeded = createSeedData();
            setCorruptedData(null);
            setState({
              ...seeded,
              documentCounters: ensureDocumentCounters(seeded),
            });
            notify('برنامه با داده‌های تازه راه‌اندازی شد.', 'info');
          }}
        />
      ) : (
        children
      )}
    </StoreContext.Provider>
  );
};

export function useStore(): StoreContextValue {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used within StoreProvider');
  return ctx;
}
