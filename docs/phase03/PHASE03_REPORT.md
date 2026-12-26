# گزارش فاز ۳ — محاسبات دقیق Decimal، اسناد معکوس/اصلاحی و قفل اسنپ‌شات مالیات

**وضعیت:** تکمیل‌شده و تأییدشده با تست خودکار  
**مرجع:** Master Prompt — فاز ۳ (یکپارچگی محاسبات مالی، اصلاح رسمی اسناد و عدم تغییر گذشته)

---

## ۱. اقلام تحویل‌شده در فاز ۳

### ۱.۱ ماژول قفل اسنپ‌شات تنظیمات و کنترل دوره مالی (`server/documentSettingsSnapshot.ts`)
- حل‌کننده `resolveAndSnapshotTaxContext` برای انتخاب نرخ مالیات مؤثر تاریخ‌دار از `dbo.tax_rule_versions` (یا حفظ مقدار صریح ورودی با ثبت مرجع قاعده مؤثر).
- تولید اسنپ‌شات تغییرناپذیر `settings_snapshot_json` شامل `schemaVersion`، `capturedAt`، `documentDateIso`، `currency`، `roundingMode`، `allowNegativeStock`، `effectiveTaxRule`، `appliedTaxPercent` و `taxSource`.
- توابع تراکنشی `loadActiveTaxRulesInTx` و `checkFiscalPeriodInTx` برای کنترل دوره مالی (`open | soft_closed | closed`) درون همان تراکنش SQL.

### ۱.۲ ارتقای ثبت تراکنشی سند (`server/documentCommitService.ts`)
- جایگزینی کامل محاسبات ممیز شناور (`Float` / `Math.round`) با هسته دقیق `Decimal` (`shared/decimal.ts`) برای اقلام، تخفیف سطر و فاکتور، مالیات، ارزش تمام‌شده انبار، مانده پرداخت، و آرتیکل‌های حسابداری.
- تابع محاسباتی خالص و تست‌پذیر `computeExactInvoiceAmountsForCommit`.
- بررسی تراز اسناد دستی و خودکار با `assertJournalBalanced` (قانون ۸).
- بررسی قفل دوره مالی پیش از تخصیص شماره و ثبت سند (قانون ۱۰).
- ذخیره ستون‌های `document_status = 'posted'`، `fiscal_period_id`، `settings_snapshot_json`، `correlation_id` و `client_id` در فاکتورها، اسناد حسابداری و حواله/رسید انبار.

### ۱.۳ ارتقای پردازشگر صف آفلاین (`server/syncQueueProcessor.ts`)
- جایگزینی محاسبات ممیز شناور در `invoice_create` با هسته دقیق `Decimal` (`computeExactSyncInvoiceTotals`) — همسان با ثبت سند اصلی.
- بررسی قفل دوره مالی و ثبت اسنپ‌شات تنظیمات/مالیات روی فاکتورهای همگام‌سازی‌شده از کلاینت آفلاین.

### ۱.۴ سرویس رسمی سند معکوس و اصلاحی (`server/documentReversalService.ts`)
- **عدم حذف فیزیکی و عدم ویرایش مستقیم اسناد قطعی** (قوانین ۱، ۲، ۵ و ۶).
- **عدم استفاده مجدد از شماره‌ها** (قانون ۳) — همیشه شماره رسمی جدید از شمارنده یکتا تخصیص داده می‌شود.
- عملیات پشتیبانی‌شده:
  - `reverseJournalVoucher`: ایجاد سند معکوس تراز جدید (`reversal_of_id`) و تغییر وضعیت سند مبدأ به `reversed`.
  - `adjustJournalVoucher`: ایجاد سند اصلاحی تراز جدید (`adjustment_of_id`) با حفظ وضعیت سند مبدأ.
  - `reverseInvoice`: صدور فاکتور معکوس جدید، رسید/حواله برگشت جدید و ثبت ردیف‌های افزایشی جدید در `stock_movements` (بدون دست‌کاری گردش قبلی)، سند حسابداری معکوس تراز و کپی اسنپ‌شات مالیاتی مبدأ.
- کنترل مجوز (`RBAC`)، الزام ثبت علت (حداقل ۵ کاراکتر)، بررسی قفل دوره مالی و درج رکورد ممیزی زنجیره‌شده با `SHA-256` (`prev_hash` / `entry_hash` + `before_json` / `after_json`) درون همان تراکنش SQL.

### ۱.۵ اتصال مسیرهای API محافظت‌شده (`server/sqlConnection.ts` و `server.ts`)
- `POST /api/documents/reverse-journal`
- `POST /api/documents/adjust-journal`
- `POST /api/documents/reverse-invoice`
- همگی پشت احراز هویت `requireMizanAuth` و کنترل دسترسی دقیق در سرویس، همراه با پخش رویداد زنده `broadcastDataChanged`.

---

## ۲. راستی‌آزمایی و تست‌ها
- تست جدید: `tests/phase03-decimal-reversal-snapshot.test.ts` (۷ تست).
- تست‌های رگرسیون هم‌اجرا:
  - `tests/document-commit-pipeline.test.ts`
  - `tests/client-server-offline.test.ts`
  - `tests/stage1-financial-kernel.test.ts`
  - `tests/phase02-db-tenant-audit.test.ts`
- نتیجه مجموع: **۴۵ از ۴۵ تست موفق**.

---

## ۳. موارد باقی‌مانده برای فاز ۴ (پس از تأیید شما)
1. صفحه مدیریت **دوره‌های مالی و نرخ‌های مالیاتی تاریخ‌دار** (باز کردن، بستن موقت، بستن قطعی، مشاهده اسنپ‌شات مالیات اسناد).
2. نمایش دکمه‌های **صدور سند معکوس و اصلاحی** و زنجیره پیوند (`reversal_of_id` / `adjustment_of_id`) در رابط کاربری کنترل روند اسناد.
3. نمایش و راستی‌آزمایی زنده **زنجیره هش ممیزی (Audit Log Hash-Chain)** برای مدیر سیستم.
4. یکپارچه‌سازی پنل مدیریت چندشرکتی (`Mizan_MasterDB` و `TenantPoolManager`) در لایه API و تنظیمات مدیر ارشد.
