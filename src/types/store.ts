export type ContactRole = 'buyer' | 'seller' | 'both';

export interface Contact {
  id: string;
  code: string;
  name: string;
  role: ContactRole;
  phone: string;
  nationalId?: string;
  address?: string;
  /** Positive = contact owes store (بدهکار), Negative = store owes contact (بستانکار) */
  openingBalance: number;
  notes?: string;
  createdAt: string;
}

export type ProductUnit = 'عدد' | 'بسته' | 'باکس' | 'کارتن' | 'کیلوگرم' | 'گرم' | 'متر' | 'دستگاه';

export type CustomerTier = 'all' | 'excellent' | 'vip' | 'wholesale' | 'retail' | 'partner';

export type PriceRuleBasis = 'unit' | 'box' | 'carton' | 'pack' | 'quantity';

export interface ProductPriceRule {
  id: string;
  basis: PriceRuleBasis;
  minQuantity: number;
  customerTier: CustomerTier;
  price: number;
  discountPercent?: number;
  note?: string;
}

export type ProductSerialStatus = 'in_stock' | 'sold';

export interface ProductSerialRecord {
  serial: string;
  size?: string;
  color?: string;
  status: ProductSerialStatus;
  purchasePrice?: number;
  purchaseInvoiceNumber?: string;
  purchaseDate?: string;
  salePrice?: number;
  saleInvoiceNumber?: string;
  saleDate?: string;
  customerName?: string;
  note?: string;
}

export interface ProductVariantStock {
  id: string;
  size?: string;
  color?: string;
  stock: number;
  barcode?: string;
  priceOverride?: number;
}

/**
 * سری/بچ قیمتی برای کالاهای چندقیمتی (نگهداری هم‌زمان موجودی قدیم و جدید با قیمت مصرف‌کننده و فروش مجزا)
 */
export interface ProductPriceBatch {
  id: string;
  label?: string;
  purchasePrice: number;
  salePrice: number;
  consumerPrice: number;
  initialQty: number;
  remainingQty: number;
  purchaseDate?: string; // YYYY-MM-DD
  purchaseInvoiceNumber?: string;
  note?: string;
}

export interface Product {
  id: string;
  sku: string;
  barcode?: string;
  alternateBarcodes?: string[];
  name: string;
  category: string;
  subCategory?: string;
  unit: ProductUnit; // واحد جز (واحد پایه)
  majorUnit?: ProductUnit; // واحد کل
  unitConversionRatio?: number; // نسبت تبدیل (هر واحد کل چند واحد جز است)
  isActive?: boolean;
  isWeighted?: boolean;
  pluCode?: string; // کد ترازو برای کالاهای وزنی
  purchasePrice: number;
  salePrice: number;
  /** قیمت مصرف‌کننده پایه (درج‌شده روی کالا) */
  consumerPrice?: number;
  stock: number;
  minStock: number;
  // کنترل سریال، سایز و رنگ
  trackSerial?: boolean;
  trackSizeColor?: boolean;
  sizes?: string[];
  colors?: string[];
  serialNumbers?: ProductSerialRecord[];
  variantStocks?: ProductVariantStock[];
  // سری‌های قیمتی برای شناسایی و مدیریت موجودی چندقیمتی (قدیم و جدید)
  priceBatches?: ProductPriceBatch[];
  // اطلاعات مالیاتی
  isTaxable?: boolean;
  taxRate?: number;
  taxProductId?: string; // شناسه ۱۳ رقمی کالا (سامانه مودیان)
  // قیمت‌گذاری شرطی، بسته‌بندی و سطح مشتری
  priceRules?: ProductPriceRule[];
  // آدرس‌دهی انبار
  warehouseNumber?: string;
  aisleNumber?: string; // شماره لاین
  shelfNumber?: string; // شماره قفسه
  /** موجودی تفکیک‌شده بر اساس کلید `${warehouseId}::${locationId || 'root'}` */
  locationStock?: Record<string, number>;
  imageUrl?: string; // تصویر کالا / غذا (URL یا Data URL)
  notes?: string;
  createdAt: string;
}

export type InvoiceType = 'sale' | 'purchase';

export interface InvoiceItem {
  productId: string;
  productName: string;
  sku: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  /** Purchase cost snapshot at time of sale for accurate gross profit calculation */
  unitCost: number;
  lineDiscount: number;
  lineTotal: number;
  /** سریال‌ها، سایز و رنگ ثبت‌شده در سطر فاکتور */
  serialNumbers?: string[];
  size?: string;
  color?: string;
  /** اطلاعات کالای چندقیمتی: قیمت مصرف‌کننده و سری انتخاب‌شده/ایجادشده */
  consumerPrice?: number;
  salePrice?: number;
  priceBatchId?: string;
  priceBatchLabel?: string;
  priceBatchVerified?: boolean;
}

export type SalesScreenMode = 'simple' | 'restaurant' | 'hypermarket';
export type RestaurantOrderType = 'dine_in' | 'takeaway' | 'delivery';

export interface InvoiceSettlementLine {
  id: string;
  method: PaymentMethod;
  amount: number;
  financialAccountId?: string;
  financialAccountName?: string;
  referenceNumber?: string;
  dueDate?: string;
}

export interface Invoice {
  id: string;
  invoiceNumber: string;
  type: InvoiceType;
  date: string; // YYYY-MM-DD
  contactId: string;
  contactName: string;
  items: InvoiceItem[];
  subtotal: number;
  discount: number;
  taxPercent: number;
  taxAmount: number;
  serviceFee?: number;
  hourlyFee?: number;
  packagingFee?: number;
  deliveryFee?: number;
  totalAmount: number;
  paidAmount: number;
  cashReceived?: number;
  changeAmount?: number;
  paymentMethod?: PaymentMethod;
  financialAccountId?: string;
  financialAccountName?: string;
  settlementLines?: InvoiceSettlementLine[];
  journalVoucherId?: string;
  journalVoucherNumber?: string;
  inventoryVoucherId?: string;
  inventoryVoucherNumber?: string;
  screenMode?: SalesScreenMode;
  orderType?: RestaurantOrderType;
  tableNumber?: number;
  guestCount?: number;
  waiterName?: string;
  pickupNumber?: string;
  cashierId?: string;
  cashierName?: string;
  notes?: string;
  attachments?: DocumentAttachment[];
  auditHistory?: InvoiceChangeLogEntry[];
  updatedAt?: string;
  createdAt: string;
}

export interface DocumentAttachment {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  dataUrl: string;
  uploadedAt: string;
  uploadedBy?: string;
}

export interface InvoiceFieldDiff {
  field: string;
  label: string;
  before: string;
  after: string;
}

export interface InvoiceChangeLogEntry {
  id: string;
  invoiceId: string;
  invoiceNumber: string;
  invoiceType: InvoiceType;
  action: 'created' | 'updated' | 'deleted';
  changedAt: string;
  changedBy: string;
  clientId?: string;
  stationName?: string;
  summary: string;
  diffs: InvoiceFieldDiff[];
}

export type TransactionType = 'receipt' | 'payment';

export type PaymentMethod =
  | 'cash'
  | 'pos'
  | 'card_to_card'
  | 'bank_transfer'
  | 'barter'
  | 'check';

export type AccountFund = 'cash_register' | 'bank_account';

export interface Transaction {
  id: string;
  voucherNumber: string;
  type: TransactionType;
  date: string; // YYYY-MM-DD
  contactId: string;
  contactName: string;
  amount: number;
  method: PaymentMethod;
  fund: AccountFund;
  financialAccountId?: string;
  financialAccountName?: string;
  referenceNumber?: string;
  dueDate?: string; // For checks
  bankName?: string;
  branchName?: string;
  sayadId?: string;
  linkedInvoiceId?: string;
  linkedInvoiceNumber?: string;
  linkedCheckId?: string;
  journalVoucherId?: string;
  journalVoucherNumber?: string;
  cashierId?: string;
  cashierName?: string;
  description: string;
  createdAt: string;
}

export type StockMovementType =
  | 'sale'
  | 'purchase'
  | 'adjustment_in'
  | 'adjustment_out'
  | 'opening'
  | 'transfer_in'
  | 'transfer_out'
  | 'waste'
  | 'theft_loss'
  | 'supplier_return'
  | 'customer_return';

export interface StockMovement {
  id: string;
  date: string;
  productId: string;
  productName: string;
  type: StockMovementType;
  quantityDelta: number; // + for in, - for out
  unitPrice: number;
  referenceNumber?: string;
  sourceDocumentId?: string;
  sourceDocumentType?: 'invoice' | 'inventory_voucher' | 'warehouse_transfer';
  journalVoucherId?: string;
  journalVoucherNumber?: string;
  serialNumbers?: string[];
  size?: string;
  color?: string;
  note: string;
  createdAt: string;
}

export interface StoreSettings {
  // تنظیمات کلی
  storeName: string;
  storePhone: string;
  storeAddress: string;
  postalCode?: string;
  fiscalYear?: string;
  currencyLabel?: string;
  openingCash: number;
  openingBank: number;

  // تنظیمات فروش
  salesScreenMode?: SalesScreenMode;
  salesPrefix?: string;
  salesStartNumber?: number;
  defaultSaleSettlement?: 'full' | 'partial' | 'credit';
  allowNegativeStock?: boolean;
  allowLineDiscount?: boolean;
  saleDuplicateItemPolicy?: 'merge' | 'separate';
  autoPrintInvoice?: boolean;
  invoiceFooterNote?: string;
  // تنظیمات اختصاصی فروش ساده
  simpleShowSku?: boolean;
  simpleShowDescription?: boolean;
  // تنظیمات اختصاصی فروش رستورانی
  restaurantTableCount?: number;
  restaurantDefaultOrderType?: RestaurantOrderType;
  restaurantServiceEnabled?: boolean;
  restaurantServiceMode?: 'percent' | 'fixed' | 'per_guest';
  restaurantServicePercent?: number;
  restaurantServiceFixedAmount?: number;
  restaurantServiceApplyTo?: 'dine_in' | 'all';
  restaurantPackagingFee?: number;
  restaurantDeliveryFee?: number;
  restaurantPrintKitchenSlip?: boolean;
  restaurantAutoRevisionSlip?: boolean;
  restaurantKitchenNotePresets?: string[];
  restaurantAutoExpandKitchenNotes?: boolean;
  restaurantShowProductImages?: boolean;
  // محاسبه ساعتی بعد از زمان ثابت
  restaurantHourlyEnabled?: boolean;
  restaurantBaseMinutes?: number;
  restaurantHourlyRate?: number;
  restaurantHourlyRoundMode?: 'per_minute' | 'half_hour' | 'full_hour';
  // کالر آی‌دی و اعلام شماره سفارش تحویل
  restaurantCallerIdEnabled?: boolean;
  restaurantCallerIdAutoOpen?: boolean;
  restaurantPickupCalloutEnabled?: boolean;
  restaurantPickupPrefix?: string;
  restaurantPickupStartNumber?: number;
  // تنظیمات اختصاصی فروش هایپرمارکتی
  hyperAutoFocusBarcode?: boolean;
  hyperDefaultWalkIn?: boolean;
  hyperMergeDuplicates?: boolean;
  hyperBeepOnScan?: boolean;
  hyperShowChangeCalculator?: boolean;
  hyperThermalReceipt?: boolean;

  // تنظیمات خرید
  purchasePrefix?: string;
  purchaseStartNumber?: number;
  updateCostOnPurchase?: boolean;
  defaultPurchaseMethod?: PaymentMethod;
  defaultPurchaseSettlement?: 'full' | 'partial' | 'credit';
  purchaseDuplicateItemPolicy?: 'merge' | 'separate';
  requirePurchaseRef?: boolean;

  // تنظیمات مالی
  defaultCashAccountName?: string;
  defaultBankAccountName?: string;
  checkReminderDays?: number;
  roundInvoiceAmounts?: boolean;
  autoCreateTreasuryVoucher?: boolean;

  // تنظیمات مالیاتی
  taxEnabled?: boolean;
  defaultTaxPercent?: number;
  economicCode?: string;
  nationalId?: string;
  taxMemoryId?: string;
  sendToMoadian?: boolean;

  // تنظیمات پوز و ترازو
  posEnabled?: boolean;
  posProvider?: string;
  posConnectionType?: 'lan' | 'usb' | 'serial';
  posIpAddress?: string;
  posPort?: string;
  scaleEnabled?: boolean;
  scaleBrand?: string;
  scaleBarcodePrefix?: string;
  scaleBarcodeMode?: 'weight' | 'price';
  scaleWeightDigits?: number;

  // تنظیمات پیامک
  smsEnabled?: boolean;
  smsProvider?: string;
  smsSenderLine?: string;
  smsPanelCode?: string;
  smsSendOnSale?: boolean;
  smsSendOnReceipt?: boolean;
  smsSendOnCheckDue?: boolean;
  smsSaleTemplate?: string;
  smsReceiptTemplate?: string;
  smsReminderTemplate?: string;

  // تنظیمات نمایش یادآوری‌ها و یادداشت‌ها در پیشخوان
  reminderDashboardSettings?: ReminderDashboardSettings;

  // لوگو و لایوت‌های دلخواه چاپی در همه بخش‌ها
  storeLogoUrl?: string;
  showLogoInSystem?: boolean;
  customLayouts?: CustomPrintLayout[];
  activeLayoutIds?: Partial<Record<PrintLayoutModule, string>>;

  // تنظیمات قالب‌های چاپی فاکتور
  printSettings?: InvoicePrintSettings;

  // تنظیمات چاپگرها و تخصیص ایستگاه‌های چاپ (صندوق، کانتر، آشپزخانه، کافه)
  printerSettings?: PrinterRoutingSettings;

  // تنظیمات ارسال لینک و پیام‌رسان‌ها
  sharingSettings?: InvoiceSharingSettings;

  // تنظیمات اختیاری پشتیبان‌گیری ابری (گوگل درایو و دراپ‌باکس)
  backupSettings?: CloudBackupSettings;

  // تنظیمات بررسی و اعمال خودکار آپدیت از گیت‌هاب
  githubUpdateRepo?: string;
  githubUpdateBranch?: string;
  githubAutoCheckUpdates?: boolean;
  appVersion?: string;
  lastInstalledReleaseTag?: string;
  lastUpdateCheckedAt?: string;
  updateHistory?: AppUpdateLogEntry[];

  // تنظیمات جدید انبارگردانی و روش قیمت‌گذاری، کدینگ سند خودکار، قالب لیبل/تگ و ماژول‌های تخصصی
  inventoryConfig?: InventoryConfigSettings;
  accountingCodingConfig?: AccountingCodingSettings;
  labelPrintConfig?: LabelPrintSettings;
  industryConfig?: IndustryModulesConfig;
  wordpressConfig?: WordPressStoreConfig;
}

export interface AppUpdateLogEntry {
  id: string;
  version: string;
  previousVersion?: string;
  releaseName: string;
  sourceType: 'release' | 'commit';
  installedAt: string;
  backupFilename: string;
  backupSizeBytes?: number;
  backupChecksum?: string;
  backupVerified?: boolean;
  preUpdateTotalRecords?: number;
  integrityVerifiedAfterUpdate?: boolean;
  changelog: string[];
  htmlUrl?: string;
}

export interface CloudBackupSettings {
  backupFilePrefix?: string;
  googleDriveEnabled: boolean;
  googleDriveFolderName?: string;
  googleDriveAccountHint?: string;
  dropboxEnabled: boolean;
  dropboxFolderPath?: string;
  dropboxAccountHint?: string;
}

export type PrintConnectionType = 'network_lan' | 'usb' | 'bluetooth' | 'browser';

export type PrintStationRole = 'cashier' | 'counter' | 'kitchen' | 'cafe';

export type PrinterPaperSize = 'roll_80mm' | 'roll_58mm' | 'a5' | 'a4';

export interface PrinterDevice {
  id: string;
  name: string;
  connectionType: PrintConnectionType;
  ipAddress?: string;
  port?: number;
  paperSize: PrinterPaperSize;
  copies: number;
  isActive: boolean;
  bridgeUrl?: string;
  notes?: string;
}

export interface StationPrinterAssignment {
  station: PrintStationRole;
  printerId: string | null;
  copies: number;
  autoPrint: boolean;
  showPrices?: boolean;
  categories?: string[];
}

export interface PrinterRoutingSettings {
  printers: PrinterDevice[];
  assignments: StationPrinterAssignment[];
}

export type InvoicePrintTemplate = 'roll_80mm' | 'a5' | 'a4';

export type InvoiceActionMode = 'print_only' | 'send_only' | 'print_and_send';

export type MessengerChannelId =
  | 'bale'
  | 'telegram'
  | 'eitaa'
  | 'rubika'
  | 'soroush'
  | 'whatsapp'
  | 'sms';

export interface MessengerChannelConfig {
  id: MessengerChannelId;
  label: string;
  enabled: boolean;
  allowSalesUsers: boolean;
  senderHandle?: string;
  customGatewayUrl?: string;
  notes?: string;
}

export interface InvoicePrintSettings {
  defaultTemplate: InvoicePrintTemplate;
  defaultActionMode: InvoiceActionMode;
  rollWidthMm: number;
  fontScale: 'sm' | 'md' | 'lg';
  showStoreAddress: boolean;
  showStorePhone: boolean;
  showTaxInfo: boolean;
  showCustomerInfo: boolean;
  showSkuColumn: boolean;
  showDiscountColumn: boolean;
  showSettlementDetails: boolean;
  showVoucherRef: boolean;
  showSignatures: boolean;
  showShareLinkBox: boolean;
  showFooterNote: boolean;
  showLogo?: boolean;
  logoPosition?: 'right' | 'center' | 'left';
  logoSize?: 'sm' | 'md' | 'lg';
  accentColor?: PrintAccentColor;
  showDateTime?: boolean;
  headerTitleOverride?: string;
  headerSubtitle?: string;
  signatureRightLabel?: string;
  signatureLeftLabel?: string;
  customFooterText?: string;
}

export type PrintAccentColor = 'teal' | 'slate' | 'indigo' | 'emerald' | 'amber' | 'rose';

export type PrintLayoutModule =
  | 'invoice_sale'
  | 'invoice_purchase'
  | 'journal_voucher'
  | 'report'
  | 'treasury'
  | 'check'
  | 'label';

export type PrintLayoutSectionId =
  | 'logo_header'
  | 'document_meta'
  | 'party_info'
  | 'items_table'
  | 'totals_summary'
  | 'settlement_info'
  | 'notes'
  | 'signatures'
  | 'footer'
  | 'share_link';

export interface CustomPrintLayout {
  id: string;
  name: string;
  module: PrintLayoutModule;
  paperSize: 'roll_80mm' | 'a5' | 'a4' | 'a4_landscape' | 'custom';
  accentColor: PrintAccentColor;
  fontScale: 'sm' | 'md' | 'lg';
  showLogo: boolean;
  logoPosition: 'right' | 'center' | 'left';
  logoSize: 'sm' | 'md' | 'lg';
  headerTitle?: string;
  headerSubtitle?: string;
  footerText?: string;
  showStoreAddress: boolean;
  showStorePhone: boolean;
  showTaxInfo: boolean;
  showDateTime: boolean;
  showSignatures: boolean;
  signatureRightLabel?: string;
  signatureCenterLabel?: string;
  signatureLeftLabel?: string;
  showBorders: boolean;
  stripedRows: boolean;
  compactPadding: boolean;
  visibleColumns?: string[];
  sectionOrder: PrintLayoutSectionId[];
  enabledSections: PrintLayoutSectionId[];
  createdAt: string;
  updatedAt: string;
  isDefault?: boolean;
}

export interface InvoiceSharingSettings {
  enabled: boolean;
  baseUrl?: string;
  allowForAllUsers: boolean;
  includeItemsSummary: boolean;
  messageTemplate: string;
  channels: MessengerChannelConfig[];
}

export type AccountCategory = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
export type AccountLevel =
  | 'group'
  | 'general'
  | 'subsidiary'
  | 'detail1'
  | 'detail2'
  | 'detail3';

export interface AccountNode {
  id: string;
  code: string;
  name: string;
  level: AccountLevel;
  category: AccountCategory;
  parentId: string | null;
  nature: 'debit' | 'credit' | 'both';
  isSystem?: boolean;
  description?: string;
}

export type WarehouseType =
  | 'main'
  | 'shop'
  | 'branch'
  | 'waste'
  | 'in_transit'
  | 'supplier_return'
  | 'theft_loss'
  | 'quarantine'
  | 'customer_return'
  | 'sample'
  | 'virtual';

export type WarehouseLocationType =
  | 'storage'
  | 'waste'
  | 'in_transit'
  | 'supplier_return'
  | 'theft_loss'
  | 'quarantine'
  | 'customer_return'
  | 'sample';

export interface WarehouseLocation {
  id: string;
  code: string;
  name: string;
  type: WarehouseLocationType;
  isActive: boolean;
  notes?: string;
}

export interface Branch {
  id: string;
  code: string;
  name: string;
  manager?: string;
  phone?: string;
  address?: string;
  isActive: boolean;
  isMain?: boolean;
  notes?: string;
  createdAt: string;
}

export interface Warehouse {
  id: string;
  code: string;
  name: string;
  type: WarehouseType;
  branchId?: string;
  locations?: WarehouseLocation[];
  manager?: string;
  phone?: string;
  address?: string;
  isActive: boolean;
  isDefault?: boolean;
  notes?: string;
  createdAt: string;
}

export type WarehouseTransferStatus = 'completed' | 'in_transit' | 'cancelled';

export type WarehouseTransferReason =
  | 'restock'
  | 'transit'
  | 'waste'
  | 'theft_loss'
  | 'supplier_return'
  | 'quarantine'
  | 'customer_return'
  | 'sample'
  | 'other';

export interface WarehouseTransferItem {
  productId: string;
  productName: string;
  sku: string;
  unit: string;
  quantity: number;
  unitCost: number;
  lineValue: number;
}

export interface WarehouseTransfer {
  id: string;
  transferNumber: string;
  date: string; // YYYY-MM-DD
  fromBranchId?: string;
  fromWarehouseId: string;
  fromWarehouseName: string;
  fromLocationId?: string;
  fromLocationName?: string;
  toBranchId?: string;
  toWarehouseId: string;
  toWarehouseName: string;
  toLocationId?: string;
  toLocationName?: string;
  status: WarehouseTransferStatus;
  reason: WarehouseTransferReason;
  items: WarehouseTransferItem[];
  totalValue: number;
  affectsSellableStock?: boolean;
  driverOrCourier?: string;
  notes?: string;
  journalVoucherId?: string;
  journalVoucherNumber?: string;
  createdAt: string;
}

export type CheckType = 'received' | 'paid';

export type CheckStatus =
  | 'in_hand'
  | 'in_transit'
  | 'cleared'
  | 'bounced'
  | 'endorsed'
  | 'cancelled';

export interface CheckRecord {
  id: string;
  serialNumber: string;
  sayadId?: string;
  type: CheckType;
  status: CheckStatus;
  bankName: string;
  branchName?: string;
  accountNumber?: string;
  amount: number;
  issueDate: string; // YYYY-MM-DD
  dueDate: string; // YYYY-MM-DD
  contactId?: string;
  contactName: string;
  endorsedTo?: string;
  description?: string;
  isOpening?: boolean;
  linkedTransactionId?: string;
  linkedInvoiceId?: string;
  linkedInvoiceNumber?: string;
  journalVoucherId?: string;
  journalVoucherNumber?: string;
  /** Physical paper check vs electronic digital Sayad check */
  checkFormat?: 'paper' | 'digital';
  /** Electronic signature / digital Sayad tracking code */
  digitalAuthCode?: string;
  approvalStatus?: DocumentApprovalStatus;
  approvedBy?: string;
  approvedAt?: string;
  approvalNote?: string;
  createdAt: string;
}

export type FinancialAccountType = 'cash' | 'pos_bank' | 'card_to_card_bank';

export interface FinancialAccount {
  id: string;
  code: string;
  name: string;
  type: FinancialAccountType;
  bankName?: string;
  accountNumber?: string;
  cardNumber?: string;
  terminalId?: string;
  isActive: boolean;
  isDefault?: boolean;
  notes?: string;
  createdAt: string;
}

export type UserPermissionKey =
  | 'dashboard_view'
  | 'reports_profit'
  | 'sales_view'
  | 'sales_create'
  | 'sales_discount'
  | 'sales_credit'
  | 'sales_edit_price'
  | 'sales_delete'
  | 'purchases_view'
  | 'purchases_create'
  | 'purchases_delete'
  | 'inventory_view'
  | 'inventory_edit_product'
  | 'inventory_adjust_stock'
  | 'inventory_import'
  | 'treasury_view'
  | 'treasury_receipt'
  | 'treasury_payment'
  | 'treasury_delete'
  | 'checks_view'
  | 'checks_manage'
  | 'contacts_view'
  | 'contacts_manage'
  | 'contacts_ledger'
  | 'master_overview'
  | 'settings_manage'
  | 'accounting_coding'
  | 'warehouses_manage'
  | 'opening_balances'
  | 'users_manage';

export type PermissionMap = Record<UserPermissionKey, boolean>;

export interface UserGroup {
  id: string;
  name: string;
  description?: string;
  isSystem?: boolean;
  permissions: PermissionMap;
  createdAt: string;
}

export type UserPermissionMode = 'group' | 'custom';
export type UserDeviceMode = 'desktop' | 'mobile';

export interface AppUser {
  id: string;
  code: string;
  username: string;
  fullName: string;
  phone: string;
  email?: string;
  groupId: string;
  deviceMode?: UserDeviceMode;
  isActive: boolean;
  // دسترسی به حساب‌های مالی
  allowedCashAccountIds: string[];
  allowedPosBankIds: string[];
  allowedCardToCardBankIds: string[];
  defaultCashAccountId?: string;
  defaultPosBankId?: string;
  defaultCardToCardBankId?: string;
  // حالت دسترسی: بر اساس گروه یا تنظیم دستی
  permissionMode: UserPermissionMode;
  customPermissions: PermissionMap;
  notes?: string;
  createdAt: string;
}

export type JournalVoucherSource =
  | 'sale_invoice'
  | 'purchase_invoice'
  | 'sale_return'
  | 'purchase_return'
  | 'receipt'
  | 'payment'
  | 'check'
  | 'stock_adjustment'
  | 'manual';

export interface JournalEntryLine {
  id: string;
  accountCode: string;
  accountName: string;
  description: string;
  debit: number;
  credit: number;
}

export interface JournalVoucher {
  id: string;
  voucherNumber: string;
  date: string; // ISO YYYY-MM-DD
  source: JournalVoucherSource;
  linkedInvoiceId?: string;
  linkedInvoiceNumber?: string;
  linkedTransactionId?: string;
  linkedTransactionNumber?: string;
  linkedCheckId?: string;
  linkedCheckSerial?: string;
  linkedStockMovementId?: string;
  contactId?: string;
  contactName?: string;
  description: string;
  lines: JournalEntryLine[];
  totalDebit: number;
  totalCredit: number;
  isBalanced: boolean;
  isHidden?: boolean;
  hiddenAt?: string;
  hiddenReason?: string;
  approvalStatus?: DocumentApprovalStatus;
  approvedBy?: string;
  approvedAt?: string;
  approvalNote?: string;
  createdAt: string;
}

export type DocumentApprovalStatus = 'draft' | 'in_review' | 'approved' | 'rejected';

export type CashierShiftStatus = 'open' | 'closed';

export type CashierShiftScopeMode = 'cashier_only' | 'all_in_window';

export interface CashierShift {
  id: string;
  shiftNumber: string;
  cashierId: string;
  cashierName: string;
  registerAccountId?: string;
  registerAccountName?: string;
  date: string; // YYYY-MM-DD (open date)
  openedAt: string; // ISO
  closedAt?: string; // ISO
  status: CashierShiftStatus;
  openingFloat: number;
  scopeMode: CashierShiftScopeMode;
  expectedCash?: number;
  expectedPos?: number;
  expectedCardToCard?: number;
  expectedBankTransfer?: number;
  expectedCredit?: number;
  expectedCheck?: number;
  expectedBarter?: number;
  totalSales?: number;
  invoiceCount?: number;
  totalDiscount?: number;
  cashReceipts?: number;
  cashPayments?: number;
  countedCash?: number;
  countedPos?: number;
  countedCardToCard?: number;
  countedBankTransfer?: number;
  cashDifference?: number;
  posDifference?: number;
  cardToCardDifference?: number;
  bankTransferDifference?: number;
  totalDifference?: number;
  handoverToName?: string;
  notes?: string;
  approvedByAdmin?: boolean;
  approvedByName?: string;
  approvedAt?: string;
}

export interface DocumentCounters {
  sale_invoice?: number;
  purchase_invoice?: number;
  inventory_voucher_in?: number;
  inventory_voucher_out?: number;
  warehouse_transfer?: number;
}

export interface StoreState {
  settings: StoreSettings;
  accounts: AccountNode[];
  branches?: Branch[];
  warehouses: Warehouse[];
  warehouseTransfers?: WarehouseTransfer[];
  checks: CheckRecord[];
  financialAccounts: FinancialAccount[];
  userGroups: UserGroup[];
  users: AppUser[];
  journalVouchers: JournalVoucher[];
  contacts: Contact[];
  products: Product[];
  invoices: Invoice[];
  transactions: Transaction[];
  stockMovements: StockMovement[];
  cashierShifts?: CashierShift[];
  inventoryVouchers?: InventoryVoucher[];
  stocktakingSessions?: StocktakingSession[];
  productionBoms?: ProductionBom[];
  productionOrders?: ProductionOrder[];
  invoiceAuditLogs?: InvoiceChangeLogEntry[];
  invoiceReturns?: InvoiceReturn[];
  userActivityLogs?: UserActivityLogEntry[];
  pendingDeletions?: PendingDeletionRecord[];
  networkEvents?: NetworkAuditLogItem[];
  wordpressOrders?: WordPressOrderRecord[];
  reminders?: ReminderItem[];
  documentCounters?: DocumentCounters;
}

export type DeletionEntityType =
  | 'contact'
  | 'product'
  | 'invoice'
  | 'secondary_db'
  | 'inventory_voucher'
  | 'stocktaking_session'
  | 'production_bom'
  | 'production_order'
  | 'transaction'
  | 'journal_voucher'
  | 'reminder'
  | 'account'
  | 'branch'
  | 'warehouse'
  | 'warehouse_location'
  | 'warehouse_transfer'
  | 'check'
  | 'financial_account'
  | 'user_group'
  | 'user'
  | 'cashier_shift';

export type PendingDeletionStatus = 'pending_approval' | 'approved' | 'rejected';

export interface PendingDeletionRecord {
  id: string;
  entityType: DeletionEntityType;
  entityId: string;
  parentId?: string;
  entityLabel: string;
  summary?: string;
  snapshot?: Record<string, string | number | boolean | null | undefined>;
  status: PendingDeletionStatus;
  requestedBy: string;
  requestedByUserId?: string;
  requestedAt: string;
  reason?: string;
  reviewedBy?: string;
  reviewedByUserId?: string;
  reviewedAt?: string;
  reviewNote?: string;
}

export interface InvoiceReturnItem {
  productId: string;
  productName: string;
  sku: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  lineDiscount: number;
  lineTotal: number;
}

export interface InvoiceReturn {
  id: string;
  returnNumber: string;
  type: 'sale_return' | 'purchase_return';
  mode: 'full' | 'partial';
  date: string; // YYYY-MM-DD
  sourceInvoiceId: string;
  sourceInvoiceNumber: string;
  contactId: string;
  contactName: string;
  items: InvoiceReturnItem[];
  subtotal: number;
  discount: number;
  taxPercent: number;
  taxAmount: number;
  totalAmount: number;
  settlementMode: 'credit_account' | 'immediate_refund';
  refundMethod?: PaymentMethod;
  financialAccountId?: string;
  financialAccountName?: string;
  refundTransactionId?: string;
  journalVoucherId?: string;
  journalVoucherNumber?: string;
  inventoryVoucherId?: string;
  inventoryVoucherNumber?: string;
  reason?: string;
  createdBy?: string;
  createdAt: string;
}

export interface UserActivityDiff {
  field: string;
  label: string;
  before: string;
  after: string;
}

export interface UserActivityLogEntry {
  id: string;
  timestamp: string;
  userId: string;
  userName: string;
  action: 'create' | 'update' | 'delete' | 'return' | 'transfer' | 'settings' | 'security';
  module:
    | 'sales'
    | 'purchases'
    | 'returns'
    | 'inventory'
    | 'treasury'
    | 'checks'
    | 'journal'
    | 'contacts'
    | 'users'
    | 'settings'
    | 'secondary_db';
  entityId?: string;
  entityRef?: string;
  summary: string;
  diffs: UserActivityDiff[];
}

// ==================== Reminders, Notes & Follow-ups ====================

export type ReminderKind = 'reminder' | 'note';
export type ReminderPriority = 'low' | 'normal' | 'high' | 'urgent';
export type ReminderStatus = 'pending' | 'in_progress' | 'done' | 'cancelled';

export interface ReminderFollowUpLog {
  id: string;
  note: string;
  statusAfter?: ReminderStatus;
  createdAt: string;
  authorName?: string;
}

export interface ReminderSmsLog {
  id: string;
  phone: string;
  message: string;
  provider?: string;
  status: 'sent' | 'not_configured' | 'failed';
  detail?: string;
  sentAt: string;
}

export interface ReminderItem {
  id: string;
  kind: ReminderKind;
  title: string;
  content: string;
  /** Gregorian ISO date YYYY-MM-DD */
  date: string;
  /** 24-hour local time HH:MM */
  time: string;
  priority: ReminderPriority;
  status: ReminderStatus;
  showOnDashboard: boolean;
  contactId?: string;
  contactName?: string;
  recipientPhone?: string;
  linkedRef?: string;
  followUps?: ReminderFollowUpLog[];
  smsLogs?: ReminderSmsLog[];
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface ReminderDashboardSettings {
  enabled: boolean;
  showNotes: boolean;
  windowMode: 'overdue_and_today' | 'upcoming_days' | 'all_active';
  upcomingDays: number;
  maxItems: number;
  autoHighlightMinutesBefore: number;
}

// ==================== Inventory Valuation, Vouchers & Stocktaking ====================

export type InventoryValuationMethod =
  | 'weighted_avg'
  | 'moving_avg'
  | 'fifo'
  | 'lifo'
  | 'specific_id'
  | 'last_purchase'
  | 'standard';

export interface InventoryConfigSettings {
  valuationMethod: InventoryValuationMethod;
  /** Optional per-warehouse valuation method override keyed by warehouseId */
  warehouseValuationMethods?: Record<string, InventoryValuationMethod>;
  autoSyncValuationCost: boolean;
  requireStocktakeApproval: boolean;
  defaultBranchId?: string;
}

export type InventoryVoucherKind =
  | 'receipt'
  | 'issue'
  | 'waste'
  | 'stocktake_surplus'
  | 'stocktake_shortage'
  | 'production_consume'
  | 'production_output'
  | 'return_in'
  | 'return_out';

export interface InventoryVoucherItem {
  productId: string;
  productName: string;
  sku: string;
  unit: string;
  quantity: number;
  unitCost: number;
  lineValue: number;
  serialNumbers?: string[];
  size?: string;
  color?: string;
  note?: string;
}

export interface InventoryVoucher {
  id: string;
  voucherNumber: string;
  kind: InventoryVoucherKind;
  date: string; // YYYY-MM-DD
  branchId?: string;
  warehouseId: string;
  warehouseName: string;
  items: InventoryVoucherItem[];
  totalValue: number;
  valuationMethod: InventoryValuationMethod;
  reference?: string;
  journalVoucherId?: string;
  journalVoucherNumber?: string;
  notes?: string;
  attachments?: DocumentAttachment[];
  createdBy?: string;
  createdAt: string;
}

export type StocktakingStatus = 'draft' | 'counting' | 'reconciled' | 'closed';

export interface StocktakingLine {
  productId: string;
  productName: string;
  sku: string;
  unit: string;
  tagNumber: string;
  aisle?: string;
  shelf?: string;
  systemQty: number;
  countedQty: number | null;
  varianceQty: number;
  unitCost: number;
  varianceValue: number;
  note?: string;
}

export interface StocktakingSession {
  id: string;
  sessionNumber: string;
  title: string;
  date: string; // YYYY-MM-DD
  branchId?: string;
  branchName?: string;
  warehouseId: string;
  warehouseName: string;
  valuationMethod: InventoryValuationMethod;
  status: StocktakingStatus;
  lines: StocktakingLine[];
  surplusQtyTotal: number;
  shortageQtyTotal: number;
  surplusValueTotal: number;
  shortageValueTotal: number;
  surplusVoucherId?: string;
  shortageVoucherId?: string;
  journalVoucherId?: string;
  journalVoucherNumber?: string;
  counterName?: string;
  supervisorName?: string;
  notes?: string;
  attachments?: DocumentAttachment[];
  createdBy?: string;
  createdAt: string;
  reconciledAt?: string;
}

// ==================== Printable Labels, Price Tags & Stocktaking Tags ====================

export type LabelPrintKind = 'product_label' | 'price_tag' | 'stocktake_tag';

export interface LabelTemplateConfig {
  widthMm: number;
  heightMm: number;
  columnsPerRow: number;
  gapMm: number;
  fontSizeScale: 'xs' | 'sm' | 'md' | 'lg';
  primaryColor: string;
  borderColor: string;
  borderStyle: 'solid' | 'dashed' | 'none';
  showStoreName: boolean;
  showProductName: boolean;
  showSku: boolean;
  showBarcode: boolean;
  showPrice: boolean;
  showOldPrice: boolean;
  showUnit: boolean;
  showCategory: boolean;
  showSizeColor: boolean;
  showSerial: boolean;
  showWarehouseLocation: boolean;
  showDate: boolean;
  showTagNumber: boolean;
  showSystemQty: boolean;
  showCountBox: boolean;
  showSignatures: boolean;
  headerText: string;
  footerText: string;
}

export interface SavedLabelPreset {
  id: string;
  name: string;
  kind: LabelPrintKind;
  template: LabelTemplateConfig;
}

export interface LabelPrintSettings {
  activeKind: LabelPrintKind;
  templates: Record<LabelPrintKind, LabelTemplateConfig>;
  savedPresets: SavedLabelPreset[];
}

// ==================== Accounting Coding Mapping Settings ====================

export type AccountingOperationKey =
  | 'sale'
  | 'sale_return'
  | 'sale_discount'
  | 'sale_tax'
  | 'purchase'
  | 'purchase_return'
  | 'receipt_cash'
  | 'receipt_bank'
  | 'payment_cash'
  | 'payment_bank'
  | 'check_received'
  | 'check_paid'
  | 'inventory_in'
  | 'inventory_out'
  | 'inventory_waste'
  | 'stocktake_surplus'
  | 'stocktake_shortage'
  | 'production_consume'
  | 'production_output';

export interface AccountingCodingRule {
  operation: AccountingOperationKey;
  label: string;
  category: 'sales_purchase' | 'treasury' | 'inventory' | 'production';
  autoCreateVoucher: boolean;
  autoCreateInventoryVoucher?: boolean;
  debitAccountCode: string;
  creditAccountCode: string;
  descriptionTemplate: string;
}

export interface AccountingCodingSettings {
  autoPostInvoices: boolean;
  autoPostTreasury: boolean;
  autoPostInventory: boolean;
  autoPostProduction: boolean;
  rules: AccountingCodingRule[];
}

// ==================== Manufacturing (BOM & Production Orders) ====================

export interface ProductionBomMaterial {
  productId: string;
  productName: string;
  sku: string;
  unit: string;
  quantity: number;
  wastePercent?: number;
}

export interface ProductionBom {
  id: string;
  code: string;
  name: string;
  outputProductId: string;
  outputProductName: string;
  outputQty: number;
  laborCost: number;
  overheadCost: number;
  materials: ProductionBomMaterial[];
  notes?: string;
  createdAt: string;
}

export type ProductionOrderStatus = 'planned' | 'in_progress' | 'completed' | 'cancelled';

export interface ProductionOrder {
  id: string;
  orderNumber: string;
  date: string;
  bomId: string;
  bomName: string;
  outputProductId: string;
  outputProductName: string;
  plannedQty: number;
  actualQty: number;
  wasteQty: number;
  rawWarehouseId: string;
  finishedWarehouseId: string;
  status: ProductionOrderStatus;
  materialCost: number;
  laborCost: number;
  overheadCost: number;
  totalCost: number;
  unitCost: number;
  batchNumber?: string;
  operator?: string;
  consumeVoucherId?: string;
  outputVoucherId?: string;
  journalVoucherId?: string;
  journalVoucherNumber?: string;
  notes?: string;
  createdAt: string;
  completedAt?: string;
}

// ==================== Industry Modules Config ====================

export type IndustryModuleId = 'retail' | 'hypermarket' | 'restaurant' | 'manufacturing';

export interface RestaurantSalonTable {
  id: string;
  number: number;
  zone: string;
  capacity: number;
  status: 'free' | 'occupied' | 'reserved' | 'billing';
  waiterName?: string;
  guestCount?: number;
  openedAt?: string;
  items: Array<{
    productId: string;
    productName: string;
    quantity: number;
    unitPrice: number;
    note?: string;
  }>;
  notes?: string;
}

export interface ProductExpiryBatch {
  id: string;
  productId: string;
  productName: string;
  batchNumber: string;
  expiryDate: string; // YYYY-MM-DD
  quantity: number;
  warehouseId?: string;
  shelfCode?: string;
  note?: string;
}

export interface RetailPromoRule {
  id: string;
  name: string;
  category?: string;
  discountPercent: number;
  minCartAmount: number;
  isActive: boolean;
  validUntil?: string;
}

export interface IndustryModulesConfig {
  activeModule: IndustryModuleId;
  loyaltyRatePer100k: number;
  expiryWarnDays: number;
  restaurantZones: string[];
  salonTables: RestaurantSalonTable[];
  expiryBatches: ProductExpiryBatch[];
  retailPromos: RetailPromoRule[];
  loyaltyAdjustments: Record<string, number>;
}

export type ReportCategory =
  | 'sales'
  | 'purchases'
  | 'products'
  | 'contacts'
  | 'accounting'
  | 'tax'
  | 'performance'
  | 'management'
  | 'smart'
  | 'other'
  | 'builder';

export type ViewTab =
  | 'dashboard'
  | 'sales'
  | 'offline_pos'
  | 'purchases'
  | 'inventory'
  | 'stocktaking'
  | 'labels_studio'
  | 'industry_modules'
  | 'treasury'
  | 'journal_vouchers'
  | 'document_flow'
  | 'voucher_coding'
  | 'cashier_control'
  | 'reports'
  | 'contacts'
  | 'master_overview'
  | 'settings'
  | 'accounting_coding'
  | 'warehouses'
  | 'checks'
  | 'opening_balances'
  | 'users'
  | 'wordpress_store'
  | 'bot_integration'
  | 'reminders'
  | 'enterprise_governance'
  | 'secondary_db'
  | 'user_audit'
  | 'deletion_approvals'
  | 'document_cartable'
  | 'system_control'
  | 'user_guide';

export interface NetworkAuditLogItem {
  id: string;
  clientId: string;
  stationName: string;
  userFullName: string;
  kind:
    | 'connected'
    | 'disconnected'
    | 'reconnected'
    | 'heartbeat_timeout'
    | 'offline_queue_enqueued'
    | 'offline_queue_flushed'
    | 'sync_error'
    | 'admin_command'
    | 'user_switched'
    | 'wp_sync'
    | 'wp_order_received';
  severity: 'info' | 'warning' | 'critical' | 'ok';
  title: string;
  detail?: string;
  operator?: string;
  pendingOps?: number;
  ipAddress?: string;
  timestamp: string;
}

export interface WordPressProductLink {
  wpProductId: number;
  permalink?: string;
  lastSyncedPrice: number;
  lastSyncedStock: number;
  lastSyncedAt: string;
  lastError?: string;
}

export interface WordPressStoreConfig {
  siteUrl?: string;
  priceMarkupPercent: number;
  roundToThousands: boolean;
  syncStock: boolean;
  defaultStatus: 'publish' | 'draft';
  warehouseId?: string;
  autoImportOrders: boolean;
  currencyUnit: 'toman' | 'rial';
  productLinks?: Record<string, WordPressProductLink>;
  lastCatalogSyncAt?: string;
  lastOrderSyncAt?: string;
}

export interface WordPressOrderItem {
  wpProductId?: number;
  sku: string;
  name: string;
  quantity: number;
  unitPrice: number;
  total: number;
}

export interface WordPressOrderRecord {
  id: string;
  wpOrderId: number;
  orderNumber: string;
  status: string;
  currency: string;
  totalAmount: number;
  discountTotal: number;
  shippingTotal: number;
  paymentMethodTitle?: string;
  customerName: string;
  customerPhone?: string;
  customerEmail?: string;
  customerAddress?: string;
  customerNote?: string;
  dateCreated: string;
  items: WordPressOrderItem[];
  importedInvoiceId?: string;
  importedInvoiceNumber?: string;
  importedAt?: string;
}

export interface ContactLedgerRow {
  id: string;
  date: string;
  reference: string;
  description: string;
  debit: number; // بدهکار (increases what contact owes us)
  credit: number; // بستانکار (increases what we owe contact / payments received)
  runningBalance: number;
}
