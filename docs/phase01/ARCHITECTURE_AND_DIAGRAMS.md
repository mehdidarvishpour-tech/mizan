# معماری سیستم، نمودارها و جریان اطلاعات — فاز ۰۱: «میزان»

**نسخه:** 1.0 (فاز ۰۱ — تحلیل و معماری)

---

## ۱. نمودار معماری کلان سیستم (Central Server + DB-per-Company)

```mermaid
flowchart TB
    subgraph CLIENTS["لایه کلاینت‌ها (Online + Defined Offline Queue)"]
        WEB["وب (React SPA + PWA)"]
        WIN["ویندوز (Desktop Shell / WebView2)"]
        AND["اندروید (PWA / Capacitor Wrapper)"]
        BOT["ربات بله و تلگرام (پیش‌نویس‌ها)"]
        EXT["سیستم‌های خارجی (وردپرس / API)"]
    end

    subgraph EDGE["لایه امنیتی و دسترسی اینترنتی"]
        RP["Reverse Proxy + TLS 1.3 + Rate Limit + WAF"]
        VPN["گزینه شبکه داخلی / VPN سازمانی"]
    end

    subgraph SERVER["سرور مرکزی میزان (Node.js + Express + WebSocket)"]
        AUTH["Auth & Tenant RBAC Middleware\n(Company + Branch + Permissions)"]
        POOL["Tenant DB Pool Manager\n(اتصال امن و مجزا به هر شرکت)"]
        CORE["Financial Domain Core\n(Decimal + Invariants + Idempotency)"]
        SYNC["Sync & Conflict Engine\n(WebSocket + IndexedDB Queue)"]
        AUDIT["Audit Hash-Chain & Error Logger\n(Before/After + File Fallback)"]
        INTG["Integration Adapters\n(Bale / Telegram / Moadian / WP / AI)"]
    end

    subgraph SQL["لایه پایگاه داده — Microsoft SQL Server"]
        MASTER[("Mizan_MasterDB\nشرکت‌ها، شعب ثبت‌شده، کاربران،\nمجوز شرکت/شعبه، نرخ مالیات")]
        CO1[("Mizan_Co_001\n(دیتابیس مستقل شرکت ۱)")]
        CO2[("Mizan_Co_002\n(دیتابیس مستقل شرکت ۲)")]
        SBX[("Mizan_Sandbox_001\n(محیط آزمایشی جدا)")]
    end

    WEB & WIN & AND --> RP
    WEB & WIN --> VPN
    BOT & EXT --> INTG
    RP & VPN --> AUTH
    AUTH --> CORE & SYNC & INTG
    CORE --> AUDIT
    CORE & SYNC --> POOL
    POOL --> MASTER
    POOL --> CO1
    POOL --> CO2
    POOL --> SBX
```

### اصول معماری لایه‌ها
- **Frontend:** رابط کاربری فقط مسئول نمایش، اعتبارسنجی اولیه UX، کش محلی و صف آفلاین مجاز است. **هیچ تصمیم مالی یا امنیتی نهایی در Frontend گرفته نمی‌شود.**
- **Backend (API محور):** تمام منطق مالی (`Decimal`)، کنترل تراز، شماره‌گذاری، کنترل دوره مالی، Idempotency و RBAC شرکت/شعبه در سرور مرکزی اجرا می‌شود (`/api/v1/*`).
- **Database (SQL Server):** آخرین خط دفاع — قیدهای `CHECK`, `UNIQUE`, `FOREIGN KEY`, `ROWVERSION` و **SQL Triggers** ضدحذف، ضدویرایش سند قطعی و ضدتغییر `audit_logs`.

---

## ۲. نمودار ارتباط و وابستگی ماژول‌ها

```mermaid
flowchart LR
    M1["مدیریت شرکت‌ها و شعب"] --> M2["کاربران و امنیت (RBAC)"]
    M2 --> M18["تنظیمات و قوانین تاریخ‌دار"]
    M18 --> M3["هسته حسابداری و دوره مالی"]
    M3 --> M4["کدینگ حساب‌ها"]
    M4 --> M5["اسناد حسابداری"]

    M6["اشخاص و طرف‌حساب‌ها"] --> M7["خرید و فروش"]
    M8["انبار و کالا"] --> M7
    M7 --> M5
    M7 --> M8

    M6 --> M9["خزانه‌داری"]
    M10["صندوق و بانک"] --> M9
    M11["چک‌ها"] --> M9
    M9 --> M5

    M12["هزینه و درآمد"] --> M5
    M13["دارایی ثابت"] --> M5
    M14["حقوق و دستمزد"] --> M5
    M15["مالیات و مؤدیان"] --> M5

    M5 --> M16["گزارش‌های مالی"]
    M5 --> M17["داشبورد مدیریتی"]

    M19["Audit Log و خطاها"] -. ثبت همه .-> M5 & M7 & M9 & M2
    M20["پشتیبان‌گیری مستقل شرکت"] -.-> M1
    M21["API / ربات / وب‌هوک"] -. فقط پیش‌نویس یا API مجاز .-> M7 & M9 & M8
```

---

## ۳. نمودار جریان اطلاعات (Online Commit + Offline Queue + Bot Draft)

```mermaid
sequenceDiagram
    participant C as کلاینت (وب/ویندوز/اندروید)
    participant API as سرور مرکزی میزان
    participant DB as SQL Server (Mizan_Co_X)
    participant WS as WebSocket Hub

    Note over C,DB: مسیر الف: ثبت آنلاین تراکنشی با Idempotency
    C->>API: POST /api/v1/documents/commit (operationId, companyId, branchId)
    API->>API: بررسی JWT/Session + مجوز شرکت/شعبه + دوره مالی
    API->>DB: BEGIN TRANSACTION
    API->>DB: بررسی operationId (جلوگیری از تکرار)
    API->>API: محاسبه دقیق Decimal و کنترل تراز
    API->>DB: تخصیص شماره قطعی (UPDLOCK, HOLDLOCK)
    API->>DB: ثبت فاکتور + حواله انبار + سند حسابداری + دریافت/پرداخت + Audit Before/After
    API->>DB: COMMIT TRANSACTION
    API->>DB: بازخوانی رکوردها جهت تأیید نهایی
    API-->>C: پاسخ قطعی + شماره‌ها + زمان + کاربر
    API->>WS: broadcast data:changed (فقط برای کاربران همان شرکت)

    Note over C,DB: مسیر ب: ثبت آفلاین تعریف‌شده (فروش موبایل / POS)
    C->>C: ذخیره در IndexedDB با operationId یکتا + شماره موقت TMP-...
    C->>C: چاپ با برچسب «در انتظار ارسال»
    C->>API: پس از اتصال: ارسال FIFO به ترتیب seq
    API-->>C: confirmed (شماره اصلی) | duplicate | rejected (با دلیل، هرگز حذف بی‌صدا)
```

---

## ۴. معماری چندشرکتی و چندشعبه‌ای (جداسازی کامل)

| مؤلفه | محل نگهداری | منطق جداسازی |
|---|---|---|
| فهرست شرکت‌ها و نوع (`real` / `sandbox`) | `Mizan_MasterDB.dbo.companies` | کلید `company_id`، پرچم `is_sandbox` |
| رشته اتصال و رمز دیتابیس هر شرکت | `Mizan_MasterDB.dbo.company_databases` | رمزنگاری‌شده با DPAPI (ویندوز) / AES-256-GCM (لینوکس) |
| کاربران مرکزی و عضویت شرکت/شعبه | `Mizan_MasterDB.dbo.global_users` & `user_company_branches` | کاربر در هر نشست فقط یک `activeCompanyId` دارد |
| اطلاعات مالی، کالا، اسناد، Audit Log | `Mizan_Co_<CODE>` | **دیتابیس مستقل**؛ صفر امکان نشت متقاطع با اشتباه کوئری |
| شعب یک شرکت | `Mizan_Co_<CODE>.dbo.branches` | تمام شعب از طریق API مرکزی متصل و با `branch_id` کنترل می‌شوند |

---

## ۵. معماری سرور مرکزی و دسترسی اینترنتی

- **لایه انتقال:** تمام ارتباطات اینترنتی فقط از طریق **HTTPS (TLS 1.2/1.3)** با Reverse Proxy (مثل **Nginx** یا **Caddy** با گواهی Let's Encrypt یا گواهی داخلی).
- **دسترسی شبکه‌ای ایمن:**
  - سرور SQL Server **هرگز** مستقیماً روی اینترنت باز نمی‌شود (پورت `1433` فقط روی `localhost` یا شبکه خصوصی بین API و SQL).
  - برای سازمان‌های حساس، دسترسی از طریق **WireGuard / VPN سازمانی** یا فایروال مبتنی بر IP مجاز پشتیبانی می‌شود.
- **سخت‌سازی ورودی:** Rate Limiting روی Login/API، تایید دستگاه (Client Approval موجود در میزان)، Timeout مشخص، محافظت CSRF برای نشست‌های کوکی و ممنوعیت CORS باز (`*`).

---

## ۶. پروتکل همگام‌سازی آنلاین و آفلاین

1. **عملیات مجاز آفلاین:** فقط عملیات تعریف‌شده فروش/پیش‌نویس، اسکن بارکد WASM محلی و مشاهده کاتالوگ کش‌شده (قیمت، موجودی، طرف‌حساب با نمایش زمان آخرین به‌روزرسانی).
2. **عملیات فقط آنلاین:** مدیریت کاربران، تغییر تنظیمات، مدیریت دوره مالی، سند اصلاحی/معکوس، پشتیبان‌گیری و بازیابی.
3. **قواعد ارسال:** صف مقاوم در `IndexedDB`، ارسال FIFO پس از تأیید سلامت همزمان سرور و SQL، `operationId` یکتا، صدور شماره موقت سمت کلاینت (`TMP-CLIENT-DATE-SEQ`) و صدور شماره اصلی فقط پس از `COMMIT` سرور.
4. **مدیریت تداخل:** در صورت تغییر هم‌زمان (`ROWVERSION` mismatch)، کمبود موجودی یا بسته‌شدن دوره مالی، آیتم به وضعیت **`rejected`** با علت و راه‌حل منتقل می‌شود و **هرگز بی‌صدا حذف یا بازنویسی نمی‌شود**.

---

## ۷. ساختار دسترسی وب، ویندوز و اندروید

| پلتفرم | ساختار استقرار پیشنهادی | دلیل |
|---|---|---|
| **وب (Web)** | React 19 + TypeScript + Vite SPA/PWA | یک کدبیس مشترک، به‌روزرسانی آنی، پشتیبانی آفلاین PWA و WASM |
| **ویندوز (Windows Desktop)** | بسته دسکتاپ **Tauri 2 (WebView2)** یا **Electron** روی همان رابط وب + درایور چاپ مستقیم حرارتی/فیش‌پرینتر | سبک، نصب آسان روی صندوق‌های ویندوزی، دسترسی امن به پرینتر، ترازو و بارکدخوان |
| **اندروید (Android)** | **PWA قابل نصب** در فاز اول؛ **Capacitor** (در صورت نیاز به سخت‌افزار خاص مثل چاپگر بلوتوثی یا اسکنر صنعتی) در فاز بعدی | استفاده از همان اسکنر بارکد WASM آفلاین، بدون تکرار کد UI و منطق |

---

## ۸. سیاست امنیتی چندلایه

- **احراز هویت:** `scrypt`/Argon2id + قفل حساب + نشست سرور قابل ابطال + قابلیت افزودن 2FA (TOTP) در فاز پیشرفته.
- **کنترل دسترسی:** بررسی همزمان `company_id` → `branch_id` → `permission_key` در Backend، و جداسازی دیتابیس شرکت‌ها در SQL Server.
- **مدیریت اسرار:** هیچ کلید/رمز/رشته اتصال در کد یا کلاینت نگهداری نمی‌شود؛ روی سرور با DPAPI/AES-256-GCM و متغیر محیطی.
- **ردیابی خروج اطلاعات:** هر دانلود Excel/PDF/Backup/API export در جدول `audit_logs` ثبت می‌شود.
