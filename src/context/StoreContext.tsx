import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import type {
  AccountFund,
  AccountNode,
  AppUser,
  CheckRecord,
  CheckStatus,
  Contact,
  FinancialAccount,
  Invoice,
  InvoiceItem,
  InvoiceSettlementLine,
  InvoiceType,
  JournalVoucher,
  PaymentMethod,
  Product,
  RestaurantOrderType,
  SalesScreenMode,
  StockMovement,
  StoreSettings,
  StoreState,
  Transaction,
  TransactionType,
  UserGroup,
  Warehouse,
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
  buildInvoiceJournalLines,
  buildVouchersForExistingInvoices,
  getDefaultAccountForMethod,
} from '../utils/journal';
import { resolvePrintSettings, resolveSharingSettings } from '../utils/printAndShare';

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
  notes?: string;
}

export interface CreateTransactionInput {
  type: TransactionType;
  date: string;
  contactId: string;
  amount: number;
  method: PaymentMethod;
  referenceNumber?: string;
  dueDate?: string;
  description: string;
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
  deleteInvoice: (id: string) => void;

  // Treasury
  addTransaction: (input: CreateTransactionInput) => Transaction | null;
  deleteTransaction: (id: string) => void;

  // Settings & Master Data
  updateSettings: (input: Partial<StoreSettings>) => void;
  addAccount: (input: Omit<AccountNode, 'id'>) => { ok: boolean; error?: string };
  updateAccount: (id: string, input: Partial<Omit<AccountNode, 'id'>>) => { ok: boolean; error?: string };
  deleteAccount: (id: string) => boolean;
  addWarehouse: (input: Omit<Warehouse, 'id' | 'createdAt'>) => { ok: boolean; error?: string };
  updateWarehouse: (id: string, input: Partial<Omit<Warehouse, 'id' | 'createdAt'>>) => { ok: boolean; error?: string };
  deleteWarehouse: (id: string) => boolean;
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

  // Backup / Reset
  exportBackup: () => void;
  importBackup: (jsonText: string) => boolean;
  resetSampleData: () => void;
}

const StoreContext = createContext<StoreContextValue | null>(null);

function generateId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function resolveFund(method: PaymentMethod): AccountFund {
  return method === 'cash' ? 'cash_register' : 'bank_account';
}

function loadInitialState(): StoreState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as StoreState;
      if (parsed && Array.isArray(parsed.contacts) && Array.isArray(parsed.products)) {
        return {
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
          warehouses:
            Array.isArray(parsed.warehouses) && parsed.warehouses.length > 0
              ? parsed.warehouses
              : createDefaultWarehouses(),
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
          journalVouchers: (() => {
            if (Array.isArray(parsed.journalVouchers) && parsed.journalVouchers.length > 0) {
              return parsed.journalVouchers;
            }
            const finAccounts =
              Array.isArray(parsed.financialAccounts) && parsed.financialAccounts.length > 0
                ? parsed.financialAccounts
                : createDefaultFinancialAccounts();
            return buildVouchersForExistingInvoices(parsed.invoices ?? [], finAccounts);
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
      }
    }
  } catch {
    // Fallback to seed data if storage is unavailable or corrupted
  }
  return createSeedData();
}

export const StoreProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, setState] = useState<StoreState>(loadInitialState);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors
    }
  }, [state]);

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
      setState((prev) => ({
        ...prev,
        contacts: prev.contacts.filter((c) => c.id !== id),
      }));
      notify('طرف‌حساب حذف شد.', 'info');
      return true;
    },
    [state.invoices, state.transactions, notify]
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
      setState((prev) => ({
        ...prev,
        products: prev.products.filter((p) => p.id !== id),
        stockMovements: prev.stockMovements.filter((m) => m.productId !== id),
      }));
      notify('کالا از فهرست انبار حذف شد.', 'info');
      return true;
    },
    [state.invoices, notify]
  );

  const adjustStock = useCallback(
    (productId: string, delta: number, note: string, date = todayISODate()): boolean => {
      const product = state.products.find((p) => p.id === productId);
      if (!product || delta === 0) return false;
      if (product.stock + delta < 0) {
        notify('موجودی انبار نمی‌تواند منفی شود.', 'error');
        return false;
      }
      const movement: StockMovement = {
        id: generateId('sm'),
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
      setState((prev) => ({
        ...prev,
        products: prev.products.map((p) =>
          p.id === productId ? { ...p, stock: p.stock + delta } : p
        ),
        stockMovements: [...prev.stockMovements, movement],
      }));
      notify(`موجودی «${product.name}» با موفقیت تعدیل شد.`);
      return true;
    },
    [state.products, notify]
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

      for (const row of input.items) {
        const prod = state.products.find((p) => p.id === row.productId);
        if (!prod) return { ok: false, error: 'کالای انتخابی یافت نشد.' };
        if (row.quantity <= 0) return { ok: false, error: 'تعداد کالا باید بزرگتر از صفر باشد.' };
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

      const sameTypeCount = state.invoices.filter((i) => i.type === input.type).length;
      const prefix =
        input.type === 'sale'
          ? state.settings.salesPrefix?.trim() || 'ف-۱۴۰۵'
          : state.settings.purchasePrefix?.trim() || 'خ-۱۴۰۵';
      const baseSeq =
        input.type === 'sale'
          ? state.settings.salesStartNumber || 2001
          : state.settings.purchaseStartNumber || 1001;
      const invoiceNumber = `${prefix}-${toPersianDigits(baseSeq + sameTypeCount)}`;
      const nowIso = new Date().toISOString();
      const invoiceId = generateId(input.type === 'sale' ? 'inv-s' : 'inv-p');

      // Generate balanced double-entry accounting journal voucher atomically
      const voucherId = generateId('jv');
      const voucherNumber = `س-${toPersianDigits(1001 + state.journalVouchers.length)}`;
      const journalBuilt = buildInvoiceJournalLines({
        invoiceType: input.type,
        invoiceNumber,
        contactName: contact.name,
        subtotal,
        discount,
        taxAmount,
        serviceFee,
        hourlyFee,
        packagingFee,
        deliveryFee,
        settlementLines: normalizedSettlements,
        financialAccounts: state.financialAccounts,
      });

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
          input.type === 'sale'
            ? `سند اتوماتیک فاکتور فروش ${invoiceNumber} — ${contact.name}`
            : `سند اتوماتیک فاکتور خرید ${invoiceNumber} — ${contact.name}`,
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
        screenMode: input.screenMode,
        orderType: input.orderType,
        tableNumber: input.tableNumber,
        notes: input.notes?.trim() || undefined,
        createdAt: nowIso,
      };

      const newMovements: StockMovement[] = invoiceItems.map((item) => ({
        id: generateId('sm'),
        date: input.date,
        productId: item.productId,
        productName: item.productName,
        type: input.type === 'sale' ? 'sale' : 'purchase',
        quantityDelta: input.type === 'sale' ? -item.quantity : item.quantity,
        unitPrice: item.unitPrice,
        referenceNumber: invoiceNumber,
        note:
          input.type === 'sale'
            ? `فروش به ${contact.name}`
            : `خرید از ${contact.name}`,
        createdAt: nowIso,
      }));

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
        description:
          st.method === 'barter'
            ? `تسویه تهاتری بابت فاکتور ${invoiceNumber}`
            : paidAmount === totalAmount && normalizedSettlements.length === 1
              ? `تسویه کامل فاکتور ${invoiceNumber}${st.financialAccountName ? ` (${st.financialAccountName})` : ''}`
              : `پرداخت بخشی از فاکتور ${invoiceNumber}${st.financialAccountName ? ` (${st.financialAccountName})` : ''}`,
        createdAt: nowIso,
      }));

      setState((prev) => {
        const qtyDeltaByProduct = new Map<string, number>();
        const latestPurchasePrice = new Map<string, number>();
        for (const item of invoiceItems) {
          const delta = input.type === 'sale' ? -item.quantity : item.quantity;
          qtyDeltaByProduct.set(item.productId, (qtyDeltaByProduct.get(item.productId) ?? 0) + delta);
          if (input.type === 'purchase') {
            latestPurchasePrice.set(item.productId, item.unitPrice);
          }
        }

        const updatedProducts = prev.products.map((prod) => {
          const delta = qtyDeltaByProduct.get(prod.id);
          if (delta === undefined) return prod;
          return {
            ...prod,
            stock: Math.max(0, prod.stock + delta),
            purchasePrice: latestPurchasePrice.get(prod.id) ?? prod.purchasePrice,
          };
        });

        return {
          ...prev,
          products: updatedProducts,
          invoices: [invoice, ...prev.invoices],
          stockMovements: [...prev.stockMovements, ...newMovements],
          transactions: [...linkedTransactions, ...prev.transactions],
          journalVouchers: [voucher, ...prev.journalVouchers],
        };
      });

      notify(
        `${input.type === 'sale' ? 'فاکتور فروش' : 'فاکتور خرید'} ${invoiceNumber} و سند حسابداری ${voucherNumber} با موفقیت صادر شد.`
      );
      return { ok: true, invoice, voucher };
    },
    [
      state.contacts,
      state.products,
      state.invoices,
      state.transactions,
      state.financialAccounts,
      state.journalVouchers.length,
      state.settings,
      notify,
    ]
  );

  const deleteInvoice = useCallback(
    (id: string) => {
      const target = state.invoices.find((inv) => inv.id === id);
      if (!target) return;

      setState((prev) => {
        const reverseDelta = new Map<string, number>();
        for (const item of target.items) {
          const delta = target.type === 'sale' ? item.quantity : -item.quantity;
          reverseDelta.set(item.productId, (reverseDelta.get(item.productId) ?? 0) + delta);
        }

        const updatedProducts = prev.products.map((prod) => {
          const delta = reverseDelta.get(prod.id);
          if (delta === undefined) return prod;
          return {
            ...prod,
            stock: Math.max(0, prod.stock + delta),
          };
        });

        return {
          ...prev,
          products: updatedProducts,
          invoices: prev.invoices.filter((inv) => inv.id !== id),
          stockMovements: prev.stockMovements.filter(
            (m) => m.referenceNumber !== target.invoiceNumber
          ),
          transactions: prev.transactions.filter((tx) => tx.linkedInvoiceId !== id),
          journalVouchers: prev.journalVouchers.filter((jv) => jv.linkedInvoiceId !== id),
        };
      });

      notify(`فاکتور ${target.invoiceNumber} و سند حسابداری مرتبط ابطال و موجودی اصلاح شد.`, 'info');
    },
    [state.invoices, notify]
  );

  const addTransaction = useCallback(
    (input: CreateTransactionInput): Transaction | null => {
      const contact = state.contacts.find((c) => c.id === input.contactId);
      if (!contact || input.amount <= 0) return null;

      const sameCount = state.transactions.filter((t) => t.type === input.type).length;
      const prefix = input.type === 'receipt' ? 'د' : 'پ';
      const base = input.type === 'receipt' ? 2001 : 1001;

      const tx: Transaction = {
        id: generateId('tx'),
        voucherNumber: `${prefix}-${toPersianDigits(base + sameCount)}`,
        type: input.type,
        date: input.date,
        contactId: contact.id,
        contactName: contact.name,
        amount: input.amount,
        method: input.method,
        fund: resolveFund(input.method),
        referenceNumber: input.referenceNumber?.trim() || undefined,
        dueDate: input.dueDate || undefined,
        description:
          input.description.trim() ||
          (input.type === 'receipt'
            ? `دریافت وجه از ${contact.name}`
            : `پرداخت وجه به ${contact.name}`),
        createdAt: new Date().toISOString(),
      };

      setState((prev) => ({
        ...prev,
        transactions: [tx, ...prev.transactions],
      }));
      notify(
        `${input.type === 'receipt' ? 'سند دریافت' : 'سند پرداخت'} شماره ${tx.voucherNumber} ثبت شد.`
      );
      return tx;
    },
    [state.contacts, state.transactions, notify]
  );

  const deleteTransaction = useCallback(
    (id: string) => {
      const target = state.transactions.find((t) => t.id === id);
      if (!target) return;

      setState((prev) => ({
        ...prev,
        transactions: prev.transactions.filter((t) => t.id !== id),
        invoices: target.linkedInvoiceId
          ? prev.invoices.map((inv) =>
              inv.id === target.linkedInvoiceId
                ? { ...inv, paidAmount: Math.max(0, inv.paidAmount - target.amount) }
                : inv
            )
          : prev.invoices,
      }));
      notify(`سند ${target.voucherNumber} حذف شد.`, 'info');
    },
    [state.transactions, notify]
  );

  const updateSettings = useCallback(
    (input: Partial<StoreSettings>) => {
      setState((prev) => ({
        ...prev,
        settings: { ...prev.settings, ...input },
      }));
      notify('تنظیمات نرم‌افزار با موفقیت ذخیره شد.');
    },
    [notify]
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
      setState((prev) => ({
        ...prev,
        accounts: prev.accounts.filter((a) => a.id !== id),
      }));
      notify(`حساب «${target.name}» حذف شد.`, 'info');
      return true;
    },
    [state.accounts, notify]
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
      setState((prev) => ({
        ...prev,
        warehouses: prev.warehouses.filter((w) => w.id !== id),
      }));
      notify(`انبار «${target.name}» حذف شد.`, 'info');
      return true;
    },
    [state.warehouses, state.products, notify]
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

      const newCheck: CheckRecord = {
        ...input,
        id: generateId('chk'),
        serialNumber: serial,
        bankName: bank,
        contactName,
        sayadId: input.sayadId?.trim() || undefined,
        branchName: input.branchName?.trim() || undefined,
        accountNumber: input.accountNumber?.trim() || undefined,
        endorsedTo: input.endorsedTo?.trim() || undefined,
        description: input.description?.trim() || undefined,
        createdAt: new Date().toISOString(),
      };

      setState((prev) => ({
        ...prev,
        checks: [newCheck, ...(prev.checks ?? [])],
      }));
      notify(
        `${input.type === 'received' ? 'چک دریافتی' : 'چک پرداختی'} به شماره ${serial} ثبت شد.`
      );
      return { ok: true };
    },
    [notify]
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
      setState((prev) => ({
        ...prev,
        checks: (prev.checks ?? []).map((c) => (c.id === id ? { ...c, status } : c)),
      }));
      notify(`وضعیت چک به «${labels[status]}» تغییر یافت.`, 'info');
    },
    [notify]
  );

  const deleteCheck = useCallback(
    (id: string) => {
      const target = (state.checks ?? []).find((c) => c.id === id);
      if (!target) return;
      setState((prev) => ({
        ...prev,
        checks: (prev.checks ?? []).filter((c) => c.id !== id),
      }));
      notify(`چک شماره ${target.serialNumber} حذف شد.`, 'info');
    },
    [state.checks, notify]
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
      notify(`حساب «${target.name}» حذف شد.`, 'info');
      return true;
    },
    [state.financialAccounts, notify]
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
      setState((prev) => ({
        ...prev,
        userGroups: prev.userGroups.filter((g) => g.id !== id),
      }));
      notify(`گروه کاربری «${target.name}» حذف شد.`, 'info');
      return true;
    },
    [state.userGroups, state.users, notify]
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
      setState((prev) => ({ ...prev, users: prev.users.filter((u) => u.id !== id) }));
      notify(`کاربر «${target.fullName}» حذف شد.`, 'info');
      return true;
    },
    [state.users, notify]
  );

  const exportBackup = useCallback(() => {
    const blob = new Blob([JSON.stringify(state, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `mizan-backup-${todayISODate()}.json`;
    link.click();
    URL.revokeObjectURL(url);
    notify('فایل پشتیبان اطلاعات فروشگاه با موفقیت دانلود شد.');
  }, [state, notify]);

  const importBackup = useCallback(
    (jsonText: string): boolean => {
      try {
        const parsed = JSON.parse(jsonText) as StoreState;
        if (
          !parsed ||
          !Array.isArray(parsed.contacts) ||
          !Array.isArray(parsed.products) ||
          !Array.isArray(parsed.invoices) ||
          !Array.isArray(parsed.transactions)
        ) {
          notify('ساختار فایل پشتیبان نامعتبر است.', 'error');
          return false;
        }
        setState(parsed);
        notify('اطلاعات پشتیبان با موفقیت بازیابی شد.');
        return true;
      } catch {
        notify('خطا در خواندن فایل پشتیبان.', 'error');
        return false;
      }
    },
    [notify]
  );

  const resetSampleData = useCallback(() => {
    setState(createSeedData());
    notify('داده‌های نمونه فروشگاه بازنشانی شد.', 'info');
  }, [notify]);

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
        deleteInvoice,
        addTransaction,
        deleteTransaction,
        updateSettings,
        addAccount,
        updateAccount,
        deleteAccount,
        addWarehouse,
        updateWarehouse,
        deleteWarehouse,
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
        exportBackup,
        importBackup,
        resetSampleData,
      }}
    >
      {children}
    </StoreContext.Provider>
  );
};

export function useStore(): StoreContextValue {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used within StoreProvider');
  return ctx;
}
