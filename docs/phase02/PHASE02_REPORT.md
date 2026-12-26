# گزارش فاز ۲ — سخت‌سازی SQL Server، رجیستری چندشرکتی و زنجیره ممیزی

**وضعیت:** تکمیل‌شده و تأییدشده با تست خودکار  
**مرجع:** Master Prompt — فاز ۲ (زیرساخت داده، جداسازی شرکت‌ها و تغییرناپذیری اسناد)

---

## ۱. اقلام تحویل‌شده در فاز ۲

### ۱.۱ Migration کنترل‌شده نسخه ۶ (`server/sqlMigrations.ts`)
- نسخه‌های قبلی (`1` تا `5`) و چک‌سام‌های ثبت‌شده در `dbo.schema_migrations` **بدون هیچ تغییری** حفظ شدند.
- نسخه جدید **`6` (`006_enterprise_immutability_fiscal_audit`)** اضافه شد شامل:
  - جدول `dbo.fiscal_periods` با وضعیت‌های `open | soft_closed | closed`، بررسی بازه تاریخ و کلید خارجی به کاربر بستن دوره.
  - جدول `dbo.tax_rule_versions` برای نگهداری نرخ‌های مالیات بر ارزش افزوده تاریخ‌دار (`effective_from`, `effective_to`, `vat_percent`, `verified_by_admin`).
  - ستون‌های چرخه عمر و ردیابی روی `dbo.invoices` و `dbo.journal_vouchers`:
    `document_status`, `reversal_of_id`, `adjustment_of_id`, `fiscal_period_id`, `settings_snapshot_json`, `correlation_id`, `client_id`.
  - ستون‌های چرخه عمر روی `dbo.inventory_vouchers`:
    `document_status`, `reversal_of_id`, `correlation_id`.
  - ارتقای جدول `dbo.audit_logs` با `company_id`, `branch_id`, `client_id`, `correlation_id`, `before_json`, `after_json`, `prev_hash`, `entry_hash`.

### ۱.۲ تریگرهای تغییرناپذیری و قفل دوره مالی (۹ تریگر در دیتابیس شرکت + ۱ تریگر مرکزی)
تمام تریگرها به‌صورت `IF OBJECT_ID(...) IS NULL EXEC(N'CREATE TRIGGER ...');` نوشته شده‌اند تا هم idempotent باشند و هم در تراکنش Migration نسخه ۶ (به‌عنوان اولین دستور batch) بدون خطای SQL Server اجرا شوند.

| نام تریگر | جدول | کد خطا | رفتار |
| :--- | :--- | :---: | :--- |
| `TR_audit_logs_immutable` | `dbo.audit_logs` | `51001` | جلوگیری از `UPDATE` و `DELETE` (فقط افزایشی) |
| `TR_stock_movements_immutable` | `dbo.stock_movements` | `51002` | جلوگیری از `UPDATE` و `DELETE` گردش انبار |
| `TR_invoices_no_delete` | `dbo.invoices` | `51003` | منع حذف فیزیکی فاکتور غیردرَفت (قطعی/معکوس/ابطال) |
| `TR_invoices_immutable` | `dbo.invoices` | `51004` | منع تغییر شماره، تاریخ یا مبالغ فاکتور قطعی |
| `TR_journal_vouchers_no_delete` | `dbo.journal_vouchers` | `51005` | منع حذف فیزیکی سند حسابداری غیردرَفت |
| `TR_journal_vouchers_immutable` | `dbo.journal_vouchers` | `51006` | منع تغییر شماره، تاریخ یا جمع بدهکار/بستانکار سند قطعی |
| `TR_inventory_vouchers_no_delete` | `dbo.inventory_vouchers` | `51007` | منع حذف فیزیکی حواله/رسید انبار قطعی |
| `TR_journal_vouchers_period_lock` | `dbo.journal_vouchers` | `51008` | منع ثبت سند در دوره مالی بسته‌شده (`closed`) |
| `TR_invoices_period_lock` | `dbo.invoices` | `51009` | منع ثبت فاکتور در دوره مالی بسته‌شده (`closed`) |
| `TR_master_audit_logs_immutable` | `dbo.master_audit_logs` | `52001` | جلوگیری از `UPDATE` و `DELETE` گزارش ممیزی مرکزی |

### ۱.۳ رجیستری مرکزی `Mizan_MasterDB` (`server/masterRegistry.ts`)
- جداول: `companies`, `company_databases` (همراه با `CK_company_databases_no_sa`), `global_users`, `user_company_branches`, `master_audit_logs`.
- تولید نام دیتابیس استاندارد برای هر شرکت (`Mizan_Co_<CODE>` و برای محیط تست `Mizan_Sandbox_<CODE>`) با اعتبارسنجی دقیق و مسدودسازی دیتابیس‌های سیستمی SQL Server.
- رمزنگاری و رمزگشایی گذرواژه اتصال دیتابیس هر شرکت با `AES-256-GCM` (`MIZAN_MASTER_KEY` / `MIZAN_CONFIG_KEY` / `.mizan-dev-key`).
- اجرای idempotent و کنترل checksum با `runMasterMigrations`.

### ۱.۴ مدیر اتصال ایزوله هر شرکت (`server/tenantPoolManager.ts`)
- کش مستقل Pool به‌ازای هر `companyId` بدون اشتراک‌گذاری زمینه دیتابیس بین شرکت‌ها.
- بررسی اجباری مجوز شرکت/شعبه (`authorizeCompanyBranchScope`) **پیش از** خواندن مشخصات دیتابیس یا باز کردن اتصال (برگشت خطای `403`).
- ادغام درخواست‌های هم‌زمان (`inFlight`) و پاک‌سازی امن با `evictCompany` و `closeAll`.

### ۱.۵ سرویس زنجیره هش ممیزی (`server/auditChainService.ts`)
- تولید JSON قطعی با مرتب‌سازی کلیدها و پشتیبانی از `BigInt` و `Date`.
- پاک‌سازی خودکار (`[REDACTED]`) فیلدهای حساس شامل رمز، توکن، کلید، رشته اتصال، `salt`، `hash` و `authorization`.
- زنجیره‌سازی `SHA-256` هر رکورد به هش رکورد قبلی و کشف دستکاری (`ENTRY_HASH_MISMATCH`)، حذف یا جابه‌جایی (`PREV_HASH_MISMATCH`).

---

## ۲. راستی‌آزمایی و تست‌ها
- تست جدید: `tests/phase02-db-tenant-audit.test.ts` (۱۲ تست) — **موفق**.
- تست رگرسیون مرتبط: `tests/section-a-sql-auth.test.ts` (۶ تست؛ مقدار مورد انتظار `getLatestSchemaVersion()` از ۵ به ۶ به‌روزرسانی شد) — **موفق**.
- مجموع: **۱۸ از ۱۸ تست موفق**.

---

## ۳. موارد باقی‌مانده برای فاز ۳ (پس از تأیید شما)
فاز ۳ تا پیش از تأیید صریح آغاز نمی‌شود و شامل موارد زیر خواهد بود:
1. جایگزینی محاسبات اعشاری شناور (`Float`) با هسته دقیق `Decimal` (`shared/decimal.ts`) در `documentCommitService.ts` و `syncQueueProcessor.ts`.
2. سرویس رسمی صدور سند معکوس و اصلاحی (اتصال `reversal_of_id` و `adjustment_of_id` به تراکنش‌های SQL).
3. ثبت قطعی اسنپ‌شات تنظیمات و نرخ مالیات مؤثر (`settings_snapshot_json`) هنگام قطعی‌سازی اسناد.
4. یکپارچه‌سازی `TenantPoolManager` و `auditChainService` در مسیرهای اجرایی سرور و نمایش وضعیت دوره مالی / ممیزی در رابط کاربری.
