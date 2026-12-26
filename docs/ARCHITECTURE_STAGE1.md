# معماری پایه و گزارش مرحله ۱ — نرم‌افزار حسابداری و ERP حرفه‌ای «میزان»

**تاریخ:** ۱۴۰۵/۱۰/۰۵ (2026-12-26)  
**وضعیت مرحله ۱:** تکمیل‌شده و تست‌شده — منتظر تأیید برای ورود به مرحله ۲  

---

## ۱. بررسی وضعیت فعلی پروژه (Audit)

پروژه فعلی «میزان» بر پایه **React 19 + TypeScript + Vite 8 + Express + SQL Server (`mssql`) + WebSocket + IndexedDB/PWA** پیاده‌سازی شده و دارای ماژول‌های زیر است:

- **اسکیمای رابطه‌ای SQL Server** (`server/sqlMigrations.ts`, نسخه‌های ۱ تا ۵):
  - پایه و امنیت: `branches`, `warehouses`, `user_groups`, `users` (`scrypt`), `user_sessions`, `app_settings`, `document_counters`, `audit_logs`
  - دامنه مالی و انبار: `contacts`, `products`, `warehouse_stock`, `financial_accounts`, `invoices`, `invoice_items`, `inventory_vouchers`, `inventory_voucher_items`, `warehouse_transfers`, `warehouse_transfer_items`, `stock_movements`, `treasury_transactions`, `checks`, `journal_vouchers` (با قید `CK_journal_balanced`), `journal_voucher_lines`
  - کلاینت-سرور و همگام‌سازی: `registered_clients`, `sync_operations`, `rejected_queue_deletions`, `document_commit_receipts`, `error_logs`
- **موتور ثبت تراکنشی و Idempotent** (`server/documentCommitService.ts`): ثبت ۸ مرحله‌ای درون تراکنش SQL، Rollback کامل، خواندن مجدد از SQL برای تأیید نهایی.
- **صف آفلاین مقاوم به قطعی و اسکن بارکد WASM آفلاین** (`src/utils/offlineQueueDb.ts`, `src/components/CameraBarcodeScanner.tsx`, `src/workers/barcodeDecoder.worker.ts`).
- **مدیریت خطای یکپارچه** (`shared/mizanErrors.ts`, `server/errorLogService.ts`) با فایل پشتیبان در زمان قطعی SQL.
- **ورود اطلاعات هوشمند** (صوت/تصویر و ربات بله/تلگرام با توکن رمزشده و گردش‌کار پیش‌نویس).

---

## ۲. ماتریس انطباق با ۲۰ قانون غیرقابل‌تخطی

| # | قانون | وضعیت فعلی | اقدام / مرحله |
|---|---|---|---|
| 1 | عدم حذف فیزیکی سند مالی قطعی | ناقص (در لایه SQL Trigger اعمال نشده) | مرحله ۲ (Migration v6 + Trigger) |
| 2 | عدم تغییر شماره اسناد قطعی | ناقص (فقط در UI رعایت شده) | مرحله ۲ (SQL Trigger + `validateDocumentMutation`) |
| 3 | عدم استفاده مجدد از شماره ابطالی | نسبی (`document_counters` افزایشی) | مرحله ۲ (شماره‌گذار بدون برگشت + UNIQUE) |
| 4 | جداسازی مرتب‌سازی نمایشی از شماره واقعی | رعایت‌شده در `order`/`sort` نمایشی | حفظ در کل مراحل |
| 5 | ممنوعیت ویرایش مستقیم سند قطعی | هسته منطقی در مرحله ۱ آماده شد | مرحله ۲ (اجبار در Backend و Trigger) |
| 6 | اصلاح از طریق سند اصلاحی/معکوس | تابع `buildReversingJournalLines` آماده شد | مرحله ۳ (سرویس صدور سند معکوس تراکنشی) |
| 7 | Audit Log برای عملیات حساس | جدول `audit_logs` موجود، فاقد قبل/بعد و زنجیره هش | مرحله ۲ (ارتقای `audit_logs` با زنجیره هش) |
| 8 | تراز بودن تمام اسناد مالی | `CK_journal_balanced` + `assertJournalBalanced` | مرحله ۱ تکمیل، مرحله ۲ جمع سطرها در Trigger |
| 9 | جداسازی دسترسی شرکت و شعبه | فقط شعبه وجود دارد؛ شرکت مستقل پیاده نشده | مرحله ۲ (Control Plane + `company_id`/`branch_id`) |
| 10 | قفل دوره مالی بسته‌شده | فقط تابع دامنه آماده شد | مرحله ۲ (جدول `fiscal_periods` + Trigger) |
| 11 | اجرای عملیات مالی در Transaction | پیاده‌شده در `documentCommitService.ts` | تعمیم به تمام سرویس‌های مالی (مرحله ۳) |
| 12 | کنترل دسترسی حذف/اصلاح/ابطال | پیاده‌شده در authService | تعمیم به سطح شرکت/شعبه (مرحله ۲ و ۴) |
| 13 | ثبت Before/After تغییرات مهم | پیاده‌نشده در SQL | مرحله ۲ (`before_json`, `after_json`) |
| 14 | ثبت و گزارش تمام خطاهای مالی | پیاده‌شده (`error_logs` + file fallback) | حفظ و اتصال به تمام رویدادها |
| 15 | محاسبات مالی فقط با Decimal (نه Float) | **`shared/decimal.ts` در مرحله ۱ ساخته شد** | مرحله ۳ (جایگزینی در `documentCommitService` و `syncQueueProcessor`) |
| 16 | قابلیت ردیابی کامل عملیات | نسبی (`document_commit_receipts`) | مرحله ۲ (`correlation_id`, `client_id`, `source_doc_id`) |
| 17 | عدم تغییر اطلاعات دوره‌های قبلی با تنظیمات جدید | تابع `resolveEffectiveTaxRule` آماده شد | مرحله ۲ و ۳ (Snapshot در هر سند) |
| 18 | کنترل تکرار با Idempotency | پیاده‌شده (`operation_id`) | استانداردسازی با `isValidIdempotencyKey` |
| 19 | اعمال امنیت در Backend و Database | پیاده‌شده در Auth/API؛ نیاز به DB Triggers | مرحله ۲ (DB Triggers + Tenant Enforcement) |
| 20 | جلوگیری از خروج غیرمجاز اطلاعات بدون لاگ | پیاده‌شده برای مسیرهای API | مرحله ۵ (Audit خروجی‌های Excel/PDF/API) |

---

## ۳. طراحی فنی معماری چندشرکتی و چندشعبه‌ای (Database-per-Company)

### الگوی پایه پیشنهادی: **کنترل‌سرور مرکزی + دیتابیس مستقل برای هر شرکت**

```text
[Web / Windows / Android Clients]
              │  HTTPS / TLS + Bearer/HttpOnly Session + Idempotency-Key
              ▼
    ┌─────────────────────────────────┐
    │   Central API Server (Node/TS)  │
    │  - Auth & RBAC (Company/Branch) │
    │  - Tenant Pool Manager          │
    │  - Decimal Accounting Engine    │
    │  - Sync & WebSocket Hub         │
    │  - Audit Hash-Chain Logger      │
    └───────┬────────────────┬────────┘
            │                │
            ▼                ▼
   ┌──────────────────┐   ┌────────────────────┐   ┌────────────────────┐
   │  Mizan_MasterDB  │   │  Mizan_Co_ACME     │   │  Mizan_Co_PARS     │
   │  - companies     │   │  (شرکت ۱ - مستقل)  │   │  (شرکت ۲ - مستقل)  │
   │  - company_dbs   │   │  - branches        │   │  - branches        │
   │  - global_users  │   │  - fiscal_periods  │   │  - fiscal_periods  │
   │  - user_members  │   │  - journals/inv... │   │  - journals/inv... │
   │  - api_clients   │   │  - audit_logs      │   │  - audit_logs      │
   │  - tax_rules     │   │  - tax_snapshots   │   │  - tax_snapshots   │
   └──────────────────┘   └────────────────────┘   └────────────────────┘
```

**مزایای کلیدی دیتابیس مستقل به ازای هر شرکت:**
1. **ایزولاسیون قطعی (Zero Cross-Tenant Leak):** حتی یک خطای `WHERE` در کوئری نمی‌تواند داده شرکت A را به شرکت B نشان دهد.
2. **پشتیبان‌گیری، بازیابی و آرشیو مستقل:** برای هر شرکت می‌توان بدون توقف سایر شرکت‌ها Backup/Restore یا آرشیو سال مالی گرفت.
3. **مقیاس‌پذیری و استقرار:** قابلیت انتقال دیتابیس یک شرکت پرتراکنش به سرور SQL جداگانه با تغییر فقط یک رکورد در `company_dbs` (با رمز عبور رمزشده با DPAPI/AES-256-GCM).
4. **جداسازی کامل اطلاعات آزمایشی از واقعی:** پرچم `is_sandbox BIT` در `companies` و نام‌گذاری مجزا (`Mizan_Sandbox_*`).
5. **ارتباط بین شعب هر شرکت:** تمام شعب یک شرکت از طریق سرویس مرکزی به همان `Mizan_Co_<code>` متصل می‌شوند و `branch_id` روی اسناد، انبارها، صندوق‌ها و مجوزهای کاربر اعمال می‌شود.

### پیش‌نویس ساختار `Migration v6` (برای اجرا در مرحله ۲ پس از تأیید شما)
- افزودن جداول `fiscal_periods`, `tax_rule_versions`, `document_status` (`draft | posted | reversed | voided`), `reversal_of_id`, `settings_snapshot_json`.
- ارتقای `audit_logs` با ستون‌های `company_id`, `branch_id`, `client_id`, `correlation_id`, `before_json`, `after_json`, `prev_hash`, `entry_hash`.
- ایجاد **SQL Server Triggers** (`INSTEAD OF DELETE`, `AFTER UPDATE`) روی `invoices`, `journal_vouchers`, `inventory_vouchers`, `stock_movements`, `audit_logs` جهت مسدودسازی حذف فیزیکی، ویرایش مستقیم اسناد قطعی و تغییر شماره اسناد در سطح دیتابیس.

---

## ۴. استانداردهای مرجع و انعطاف‌پذیری قانونی
- طراحی کدینگ حسابداری، اسناد تعدیلی/معکوس و گزارش‌های مالی منطبق با **IFRS/IAS** و **استانداردهای حسابداری ایران**.
- تمام نرخ‌های مالیاتی (از جمله ارزش افزوده و الگوی **سامانه مؤدیان**) به‌صورت **Effective-Dated** (`effectiveFrom`, `effectiveTo`, `verifiedByAdmin`) ذخیره می‌شوند و هرگز در کد به‌عنوان قانون قطعی و غیرقابل‌تغییر Hardcode نمی‌شوند.
- اصول امنیتی و کنترلی هم‌راستا با **COSO**, **ISO 27001/27002**, **OWASP ASVS / Top 10**, **NIST CSF**, **ACID** و **RBAC**.

---

## ۵. نقشه راه مرحله‌به‌مرحله

1. **مرحله ۱ (فعلی — تکمیل‌شده):** ممیزی وضعیت موجود + طراحی معماری چندشرکتی/دیتابیس مستقل + پیاده‌سازی هسته محاسبات دقیق `Decimal` (`shared/decimal.ts`) و قراردادهای تغییرناپذیری/دوره مالی/دسترسی/مالیات (`shared/accountingInvariants.ts`) + تست خودکار.
2. **مرحله ۲:** پیاده‌سازی Migration v6 (دوره مالی، نرخ مالیات قابل تنظیم، ستون‌های چرخه عمر سند، ارتقای `audit_logs` با زنجیره هش و SQL Triggers ضدحذف/ضدویرایش) + کنترل‌سرور `Mizan_MasterDB` و Tenant Pool Manager.
3. **مرحله ۳:** جایگزینی کامل محاسبات Float با `Decimal` در `documentCommitService.ts` و `syncQueueProcessor.ts` + پیاده‌سازی سرویس رسمی **سند اصلاحی و معکوس** با Transaction و Idempotency.
4. **مرحله ۴:** اعمال RBAC سطح شرکت و شعبه در تمام مسیرهای API و رابط انتخاب شرکت/شعبه فعال + مدیریت دوره‌های مالی و بستن حساب‌ها.
5. **مرحله ۵:** لاگ و کنترل مجوز برای تمام خروجی‌های داده (Excel/PDF/چاپ/API) + گزارش کامل ممیزی Before/After و کنترل سلامت زنجیره هش.
6. **مرحله ۶:** آداپتور قابل تنظیم سامانه مؤدیان (قابل روشن/خاموش و قابل به‌روزرسانی پس از تأیید مقررات جاری) + گزارش‌های استاندارد IFRS/ایران.
7. **مرحله ۷:** تست‌های جامع یکپارچه‌سازی، نفوذ/کنترل دسترسی متقاطع (Cross-Tenant)، بازیابی پس از قطعی و آماده‌سازی بسته استقرار Web/Windows/Android.

---

## ۶. خلاصه مرحله ۱: تکمیل‌شده vs باقی‌مانده

- **تکمیل‌شده در مرحله ۱:**
  - ممیزی دقیق کدبیس فعلی و انطباق با ۲۰ قانون
  - سند معماری `docs/ARCHITECTURE_STAGE1.md` و طراحی دیتابیس مستقل به ازای هر شرکت
  - هسته محاسبات دقیق `BigInt Decimal` (`shared/decimal.ts`) بدون Float (شامل گرد کردن کنترل‌شده، تقسیم وزنی بدون خطای رندشدن، محاسبه دقیق فاکتور و مالیات)
  - ماژول قوانین تغییرناپذیری سند، تراز حسابداری، سند معکوس، قفل دوره مالی، کنترل دسترسی شرکت/شعبه، قوانین مالیاتی دارای تاریخ اعتبار و اعتبارسنجی Idempotency (`shared/accountingInvariants.ts`)
  - مجموعه تست خودکار (`tests/stage1-financial-kernel.test.ts`)
- **باقی‌مانده (مراحل ۲ تا ۷):** تا تأیید شما وارد مرحله ۲ نخواهیم شد.
