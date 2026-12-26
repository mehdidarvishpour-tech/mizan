import type {
  DocumentCounters,
  InventoryVoucher,
  Invoice,
  StockMovement,
  StoreState,
  WarehouseTransfer,
} from '../types/store';

export type DocumentCounterKey = keyof DocumentCounters;

const PERSIAN_DIGIT_MAP: Record<string, string> = {
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
};

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

export function toLatinDigits(value: string): string {
  return value.replace(/[۰-۹٠-٩]/g, (ch) => PERSIAN_DIGIT_MAP[ch] ?? ch);
}

export function formatPersianDigits(value: number | string): string {
  return String(value).replace(/\d/g, (d) => PERSIAN_DIGITS[Number(d)] ?? d);
}

/**
 * Extracts the trailing numeric sequence from a document number.
 * Supports Persian, Arabic-Indic, and Latin digits.
 * Example: "ف-۱۴۰۵-۲۰۰۴" -> 2004, "ح-1012" -> 1012, "ر-١٠٠٣" -> 1003
 */
export function extractTrailingDocumentSequence(docNumber: string | undefined | null): number | null {
  if (!docNumber) return null;
  const normalized = toLatinDigits(String(docNumber).trim());
  const matches = normalized.match(/\d+/g);
  if (!matches || matches.length === 0) return null;
  const last = Number(matches[matches.length - 1]);
  if (!Number.isSafeInteger(last) || last < 0) return null;
  return last;
}

/**
 * Computes the initial monotonic next sequence value:
 * max(defaultStart, maxExisting + 1).
 */
export function computeInitialCounter(
  existingNumbers: Array<string | undefined | null>,
  defaultStart: number
): number {
  let maxExisting = 0;
  for (const num of existingNumbers) {
    const seq = extractTrailingDocumentSequence(num);
    if (seq !== null && seq > maxExisting) {
      maxExisting = seq;
    }
  }
  return Math.max(defaultStart, maxExisting + 1);
}

export function ensureDocumentCounters(
  source: Pick<
    Partial<StoreState>,
    'invoices' | 'inventoryVouchers' | 'warehouseTransfers' | 'settings' | 'documentCounters'
  >
): Required<DocumentCounters> {
  const stored = source.documentCounters ?? {};
  const invoices = Array.isArray(source.invoices) ? source.invoices : [];
  const inventoryVouchers = Array.isArray(source.inventoryVouchers) ? source.inventoryVouchers : [];
  const warehouseTransfers = Array.isArray(source.warehouseTransfers)
    ? source.warehouseTransfers
    : [];

  const saleStart = source.settings?.salesStartNumber || 2001;
  const purchaseStart = source.settings?.purchaseStartNumber || 1001;

  const saleInit = computeInitialCounter(
    invoices.filter((i) => i.type === 'sale').map((i) => i.invoiceNumber),
    saleStart
  );
  const purchaseInit = computeInitialCounter(
    invoices.filter((i) => i.type === 'purchase').map((i) => i.invoiceNumber),
    purchaseStart
  );
  const voucherInInit = computeInitialCounter(
    inventoryVouchers
      .filter((v) => v.voucherNumber && /^(ر|IN|REC)/i.test(toLatinDigits(v.voucherNumber).trim()))
      .map((v) => v.voucherNumber),
    1001
  );
  const voucherOutInit = computeInitialCounter(
    inventoryVouchers
      .filter((v) => v.voucherNumber && /^(ح|OUT|ISS)/i.test(toLatinDigits(v.voucherNumber).trim()))
      .map((v) => v.voucherNumber),
    1001
  );
  const transferInit = computeInitialCounter(
    warehouseTransfers.map((t) => t.transferNumber),
    1001
  );

  const safeStored = (val: unknown): number =>
    typeof val === 'number' && Number.isSafeInteger(val) && val > 0 ? val : 0;

  return {
    sale_invoice: Math.max(safeStored(stored.sale_invoice), saleInit),
    purchase_invoice: Math.max(safeStored(stored.purchase_invoice), purchaseInit),
    inventory_voucher_in: Math.max(safeStored(stored.inventory_voucher_in), voucherInInit),
    inventory_voucher_out: Math.max(safeStored(stored.inventory_voucher_out), voucherOutInit),
    warehouse_transfer: Math.max(safeStored(stored.warehouse_transfer), transferInit),
  };
}

export function allocateNextDocumentNumber(
  source: Pick<
    Partial<StoreState>,
    'invoices' | 'inventoryVouchers' | 'warehouseTransfers' | 'settings' | 'documentCounters'
  >,
  key: DocumentCounterKey,
  prefix: string
): { seq: number; number: string; nextCounters: Required<DocumentCounters> } {
  const current = ensureDocumentCounters(source);
  const seq = current[key];
  const number = `${prefix}-${formatPersianDigits(seq)}`;
  return {
    seq,
    number,
    nextCounters: {
      ...current,
      [key]: seq + 1,
    },
  };
}

/**
 * Matches stock movements belonging to a specific document using document ID first.
 * Falls back to referenceNumber ONLY for legacy movements lacking sourceDocumentId
 * AND only when the document number is not duplicated.
 */
export function isMovementLinkedToDocument(
  movement: Pick<StockMovement, 'sourceDocumentId' | 'referenceNumber'>,
  documentId: string,
  legacyReferenceNumber?: string,
  isNumberDuplicated = false
): boolean {
  if (movement.sourceDocumentId) {
    return movement.sourceDocumentId === documentId;
  }
  if (!legacyReferenceNumber || isNumberDuplicated) {
    return false;
  }
  return movement.referenceNumber === legacyReferenceNumber;
}

export function findDuplicateValues(values: Array<string | undefined | null>): string[] {
  const counts = new Map<string, number>();
  for (const raw of values) {
    const clean = toLatinDigits(String(raw ?? '').trim());
    if (!clean) continue;
    counts.set(clean, (counts.get(clean) ?? 0) + 1);
  }
  const dups: string[] = [];
  for (const [val, count] of counts.entries()) {
    if (count > 1) dups.push(val);
  }
  return dups;
}

export interface DuplicateDocumentsReport {
  invoiceNumbers: string[];
  inventoryVoucherNumbers: string[];
  warehouseTransferNumbers: string[];
  totalDuplicates: number;
}

/**
 * Read-only detector that reports existing duplicate document numbers without altering any record.
 */
export function findDuplicateDocumentNumbers(source: {
  invoices?: Array<Pick<Invoice, 'invoiceNumber'>>;
  inventoryVouchers?: Array<Pick<InventoryVoucher, 'voucherNumber'>>;
  warehouseTransfers?: Array<Pick<WarehouseTransfer, 'transferNumber'>>;
}): DuplicateDocumentsReport {
  const invoiceNumbers = findDuplicateValues((source.invoices ?? []).map((i) => i.invoiceNumber));
  const inventoryVoucherNumbers = findDuplicateValues(
    (source.inventoryVouchers ?? []).map((v) => v.voucherNumber)
  );
  const warehouseTransferNumbers = findDuplicateValues(
    (source.warehouseTransfers ?? []).map((t) => t.transferNumber)
  );
  return {
    invoiceNumbers,
    inventoryVoucherNumbers,
    warehouseTransferNumbers,
    totalDuplicates:
      invoiceNumbers.length + inventoryVoucherNumbers.length + warehouseTransferNumbers.length,
  };
}
