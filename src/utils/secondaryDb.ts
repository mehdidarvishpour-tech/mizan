import type { StoreState } from '../types/store';

export const SECONDARY_DB_INDEX_KEY = 'mizan_secondary_dbs_index_v1';
export const ACTIVE_DB_ID_KEY = 'mizan_active_db_id_v1';
export const SECONDARY_DB_DATA_PREFIX = 'mizan_secondary_db_data_v1_';

export interface SecondaryDbMeta {
  id: string;
  name: string;
  description: string;
  purpose: 'tax' | 'audit' | 'sandbox';
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  mode: 'full_clone' | 'structure_only';
  invoiceCount: number;
  voucherCount: number;
  transactionCount: number;
}

export interface TransferToSecondaryResult {
  copiedInvoices: number;
  copiedVouchers: number;
  copiedTransactions: number;
  copiedInventoryVouchers: number;
  copiedReturns: number;
  copiedProducts: number;
  copiedContacts: number;
}

function getStorage(): Storage | null {
  return typeof window !== 'undefined' ? window.localStorage : null;
}

export function getActiveDbId(): string {
  const storage = getStorage();
  if (!storage) return 'main';
  const raw = storage.getItem(ACTIVE_DB_ID_KEY)?.trim();
  return raw && raw !== '' ? raw : 'main';
}

export function setActiveDbId(id: string): void {
  const storage = getStorage();
  if (!storage) return;
  storage.setItem(ACTIVE_DB_ID_KEY, id || 'main');
}

export function listSecondaryDatabases(): SecondaryDbMeta[] {
  const storage = getStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(SECONDARY_DB_INDEX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveSecondaryIndex(list: SecondaryDbMeta[]): void {
  const storage = getStorage();
  if (!storage) return;
  storage.setItem(SECONDARY_DB_INDEX_KEY, JSON.stringify(list));
}

export function getSecondaryDbStorageKey(id: string): string {
  return `${SECONDARY_DB_DATA_PREFIX}${id}`;
}

export function loadSecondaryDbState(id: string): StoreState | null {
  const storage = getStorage();
  if (!storage || !id || id === 'main') return null;
  try {
    const raw = storage.getItem(getSecondaryDbStorageKey(id));
    if (!raw) return null;
    return JSON.parse(raw) as StoreState;
  } catch {
    return null;
  }
}

export function saveSecondaryDbState(id: string, state: StoreState): void {
  const storage = getStorage();
  if (!storage || !id || id === 'main') return;
  storage.setItem(getSecondaryDbStorageKey(id), JSON.stringify(state));
  const index = listSecondaryDatabases();
  const next = index.map((meta) =>
    meta.id === id
      ? {
          ...meta,
          updatedAt: new Date().toISOString(),
          invoiceCount: state.invoices.length,
          voucherCount: state.journalVouchers.length,
          transactionCount: state.transactions.length,
        }
      : meta
  );
  saveSecondaryIndex(next);
}

export function createSecondaryDatabase(params: {
  name: string;
  description?: string;
  purpose?: 'tax' | 'audit' | 'sandbox';
  mode: 'full_clone' | 'structure_only';
  sourceState: StoreState;
  createdBy: string;
}): SecondaryDbMeta {
  const id = `sec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const now = new Date().toISOString();
  const cloned: StoreState = JSON.parse(JSON.stringify(params.sourceState));

  const targetState: StoreState =
    params.mode === 'full_clone'
      ? cloned
      : {
          ...cloned,
          invoices: [],
          journalVouchers: [],
          transactions: [],
          checks: [],
          stockMovements: [],
          inventoryVouchers: [],
          warehouseTransfers: [],
          stocktakingSessions: [],
          invoiceReturns: [],
          invoiceAuditLogs: [],
          userActivityLogs: [],
          reminders: [],
          cashierShifts: [],
          documentCounters: {},
        };

  const meta: SecondaryDbMeta = {
    id,
    name: params.name.trim(),
    description: params.description?.trim() || '',
    purpose: params.purpose ?? 'tax',
    createdAt: now,
    updatedAt: now,
    createdBy: params.createdBy,
    mode: params.mode,
    invoiceCount: targetState.invoices.length,
    voucherCount: targetState.journalVouchers.length,
    transactionCount: targetState.transactions.length,
  };

  const storage = getStorage();
  if (storage) {
    storage.setItem(getSecondaryDbStorageKey(id), JSON.stringify(targetState));
  }
  const index = listSecondaryDatabases();
  saveSecondaryIndex([meta, ...index]);
  return meta;
}

export function deleteSecondaryDatabase(id: string): void {
  const storage = getStorage();
  if (storage) {
    storage.removeItem(getSecondaryDbStorageKey(id));
  }
  const index = listSecondaryDatabases().filter((m) => m.id !== id);
  saveSecondaryIndex(index);
  if (getActiveDbId() === id) {
    setActiveDbId('main');
  }
}

export function transferRecordsToSecondaryDb(params: {
  targetDbId: string;
  sourceState: StoreState;
  invoiceIds?: string[];
  voucherIds?: string[];
  transactionIds?: string[];
  includeRelatedProductsAndContacts?: boolean;
}): { ok: boolean; error?: string; result?: TransferToSecondaryResult } {
  const target = loadSecondaryDbState(params.targetDbId);
  if (!target) {
    return { ok: false, error: 'بانک دوم انتخاب‌شده یافت نشد.' };
  }

  const next: StoreState = JSON.parse(JSON.stringify(target));
  const invIdSet = new Set(params.invoiceIds ?? []);
  const voucherIdSet = new Set(params.voucherIds ?? []);
  const txIdSet = new Set(params.transactionIds ?? []);

  const existingInvIds = new Set(next.invoices.map((x) => x.id));
  const existingVoucherIds = new Set(next.journalVouchers.map((x) => x.id));
  const existingTxIds = new Set(next.transactions.map((x) => x.id));
  const existingInvVoucherIds = new Set((next.inventoryVouchers ?? []).map((x) => x.id));
  const existingReturnIds = new Set((next.invoiceReturns ?? []).map((x) => x.id));
  const existingProductIds = new Set(next.products.map((x) => x.id));
  const existingContactIds = new Set(next.contacts.map((x) => x.id));

  let copiedInvoices = 0;
  let copiedVouchers = 0;
  let copiedTransactions = 0;
  let copiedInventoryVouchers = 0;
  let copiedReturns = 0;
  let copiedProducts = 0;
  let copiedContacts = 0;

  const neededProductIds = new Set<string>();
  const neededContactIds = new Set<string>();

  for (const inv of params.sourceState.invoices) {
    if (!invIdSet.has(inv.id)) continue;
    neededContactIds.add(inv.contactId);
    inv.items.forEach((it) => neededProductIds.add(it.productId));
    if (inv.journalVoucherId) voucherIdSet.add(inv.journalVoucherId);
    if (!existingInvIds.has(inv.id)) {
      next.invoices.unshift(JSON.parse(JSON.stringify(inv)));
      existingInvIds.add(inv.id);
      copiedInvoices += 1;
    }
    // Also bring linked transactions, inventory vouchers & returns for full audit continuity
    for (const tx of params.sourceState.transactions) {
      if (tx.linkedInvoiceId === inv.id && !existingTxIds.has(tx.id)) {
        next.transactions.unshift(JSON.parse(JSON.stringify(tx)));
        existingTxIds.add(tx.id);
        copiedTransactions += 1;
        if (tx.journalVoucherId) voucherIdSet.add(tx.journalVoucherId);
      }
    }
    for (const iv of params.sourceState.inventoryVouchers ?? []) {
      if (
        (iv.id === inv.inventoryVoucherId || iv.reference === inv.invoiceNumber) &&
        !existingInvVoucherIds.has(iv.id)
      ) {
        next.inventoryVouchers = [JSON.parse(JSON.stringify(iv)), ...(next.inventoryVouchers ?? [])];
        existingInvVoucherIds.add(iv.id);
        copiedInventoryVouchers += 1;
      }
    }
    for (const ret of params.sourceState.invoiceReturns ?? []) {
      if (ret.sourceInvoiceId === inv.id && !existingReturnIds.has(ret.id)) {
        next.invoiceReturns = [JSON.parse(JSON.stringify(ret)), ...(next.invoiceReturns ?? [])];
        existingReturnIds.add(ret.id);
        copiedReturns += 1;
        if (ret.journalVoucherId) voucherIdSet.add(ret.journalVoucherId);
      }
    }
  }

  for (const tx of params.sourceState.transactions) {
    if (!txIdSet.has(tx.id)) continue;
    neededContactIds.add(tx.contactId);
    if (tx.journalVoucherId) voucherIdSet.add(tx.journalVoucherId);
    if (!existingTxIds.has(tx.id)) {
      next.transactions.unshift(JSON.parse(JSON.stringify(tx)));
      existingTxIds.add(tx.id);
      copiedTransactions += 1;
    }
  }

  for (const jv of params.sourceState.journalVouchers) {
    if (!voucherIdSet.has(jv.id)) continue;
    if (!existingVoucherIds.has(jv.id)) {
      next.journalVouchers.unshift(JSON.parse(JSON.stringify(jv)));
      existingVoucherIds.add(jv.id);
      copiedVouchers += 1;
    }
  }

  if (params.includeRelatedProductsAndContacts !== false) {
    for (const prod of params.sourceState.products) {
      if (neededProductIds.has(prod.id) && !existingProductIds.has(prod.id)) {
        next.products.push(JSON.parse(JSON.stringify(prod)));
        existingProductIds.add(prod.id);
        copiedProducts += 1;
      }
    }
    for (const contact of params.sourceState.contacts) {
      if (neededContactIds.has(contact.id) && !existingContactIds.has(contact.id)) {
        next.contacts.push(JSON.parse(JSON.stringify(contact)));
        existingContactIds.add(contact.id);
        copiedContacts += 1;
      }
    }
  }

  saveSecondaryDbState(params.targetDbId, next);
  return {
    ok: true,
    result: {
      copiedInvoices,
      copiedVouchers,
      copiedTransactions,
      copiedInventoryVouchers,
      copiedReturns,
      copiedProducts,
      copiedContacts,
    },
  };
}
