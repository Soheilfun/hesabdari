**HesabYar — Version 2.0 Beta**

Hardware Store Accounting Software — A cross-platform web app (mobile and desktop) powered by Cloudflare D1. Features offline-first data entry, automated syncing, and an AI assistant capable of issuing invoices, logging inventory, and generating reports.

* Persian (Solar Hijri) calendar, Persian numerals, Toman currency, and RTL layout
* Server-side database (D1); browser storage acts solely as an offline cache
* 
* Offline-ready with auto-sync; pending entries queue automatically whenever the network drops
* Installable as a mobile PWA, dark mode support, fully mobile-optimized

<<<<<<< HEAD
---
=======
## تازه‌های ۲.۰.۱ بتا — ورود گروهی پیشرفته و اصلاحات جامع

- **ورود گروهی کالا با دو حالت کامل**:
  - **حالت لیست سریع**: انتخاب دلخواه ستون‌های ورودی (نام، قیمت فروش، خرید، موجودی، حداقل، واحد، محل) و حرکت سریع با کلید **Space** (اسپیس هوشمند در فیلد متنی / یک اسپیس در همه خانه‌ها) و ساخت خودکار ردیف بعدی.
  - **فایل اکسل واقعی (`.xlsx`)**: خواندن مستقیم فایل اکسل بدون نیاز به تبدیل دستی به CSV، تشخیص خودکار و نگاشت ستون‌ها، دانلود فایل نمونه اکسل منظم راست‌به‌چپ (`.xlsx`) و امکان انتقال ردیف‌های اکسل به حالت لیست برای ویرایش.
- **منوی کامل موبایل**: دکمهٔ «منو» در نوار پایین موبایل برای دسترسی به همهٔ ۱۳ بخش برنامه همراه با نشانگر سفارش‌های سایت و چک‌ها.
- **امنیت و همگام‌سازی**: محدودسازی نرخ درخواست (Rate Limit) روی ورود و ثبت سفارش عمومی، کنترل موجودی و `shopHidden` سمت سرور، جلوگیری از فروش هم‌زمان بیش از موجودی، و حل کامل باگ اختلاف ساعت دستگاه‌ها (`synced_at`) به همراه پشتیبان IndexedDB.
- **اصلاحات حسابداری و پایداری**: اصلاح پاس کردن چک متصل به فاکتور، همگام‌سازی `accrual` هنگام ویرایش فاکتور، کسر مرجوعی فروش در سود ماهانه و گزارش‌ها، هماهنگی `receivable`/`payable` با علی‌الحساب، همگام‌سازی کامل ابزارهای دستیار هوشمند، لغو و برگشت موجودی سفارش‌های سایت، قابلیت بازیابی پشتیبان JSON و فعال‌سازی یادآور نوتیفیکیشن چک.

## تازه‌های ۲.۰ بتا — طراحی تازه
>>>>>>> 83698d1 (>> >> vorod gorohi fixed)

**What's New in 2.0 Beta — Design Refresh**

* Fully responsive mobile-first architecture: Base styles scale using fluid breakpoints (640 / 768 / 1024 / 1180 / 1600).
* Vazirmatn font family (weights 400 to 900) featuring bold titles and fluid sizing via CSS `clamp()`.
* Modern palette: Brand blue accented with cool grays and gold highlights, subtle shadows, and rounded contours.
* Custom accounting line-icon suite (receipts, ledgers, checks, wallets, coins, calculators, percentages, banks).
* 24px rounded cards with diffused elevation; high-contrast gradient CTA buttons.
* Frosted glass bottom navigation on mobile, vertical icon rail on tablets, and expanded sidebar on desktop.
* Responsive tables: Fluid card views on mobile; sticky-header tables on wide screens.
* Mobile bottom sheets with grab handles and sticky save actions.
* Redesigned online storefront matching the new visual language with automated dark mode.

---

**What's New in 1.9 Beta**

* Automated transaction logging under "Income & Expenses"; credit sales labeled as "Credit" without affecting cash registers.
* Direct settlement and supplier/customer payments from the Accounts module (automatic FIFO allocation to open invoices, plus on-account entries).
* Comprehensive counterparty profile views: unified history of invoices, payments, transactions, and checks.
* Counterparty selector integrated into credit invoice generation.
* Safeguards when deleting or editing invoices: prompts to restore inventory counts.
* Direct linkage between return invoices and base online orders or invoices (auto-populates line items).
* Multi-line rapid sales terminal with persistent draft states across all tender types (cash, POS terminal, transfer, check, store credit).
* Refreshed dashboard: Real-time "Today's Sales" card and daily income/expense trends for the active month.

---

**What's New in 1.8.2 Beta**

* Resolved mobile "Checkout" issues: cart drawer converted into an accessible bottom sheet with fixed action targets.
* Form inputs set to 16px to prevent iOS Safari auto-zooming.
* Retained contact form state across validation errors and quantity changes; added Enter-key submission.
* Strict inventory guards: prevents over-ordering and blocks out-of-stock items from cart addition.
* Automated cart reconciliation against active warehouse stock, clearing dropped items.
* Integrated "View Storefront" deep link within the installed PWA.
* Hard limits against negative stock; auto-refreshing catalog listings upon page return.

---

**What's New in 1.8.1 Beta**

* Real-time stock reservation: incoming web orders deduct D1 stock immediately, synchronizing app and catalog views (toggleable in settings).
* Live order notifications: push badges and status indicators trigger when new orders arrive.
* Auto-sync and manual refresh triggers inside the Web Orders dashboard.
* Resolved double-deduction bug when converting pending orders to final sales invoices.
* Disabled `/api/shop/catalog` edge caching to guarantee real-time customer pricing and availability.

<<<<<<< HEAD
---
=======
## تازه‌های ۱.۷ بتا (دستیار هوشمند و موبایل)
>>>>>>> 83698d1 (>> >> vorod gorohi fixed)

**What's New in 1.8 Beta**

* Public storefront catalog available at `/shop.html`: clean text-based inventory, live prices, and stock indicators served directly from HesabYar storage without auth.
* Interactive cart and contact collection with local browser persistence.
* Placeholder payment gateway option (online payment labeled as coming soon).
* "Web Orders" portal under Inventory & Sales: view order alerts, trigger phone calls, update fulfillment status, and execute 1-click invoice conversions (auto-deducts stock and creates customer records).
* Dual public API endpoints: `GET /api/shop/catalog` and `POST /api/shop/order` with server-side rate limits and validation.

---

**What's New in 1.7.2 Beta**

* Inventory filtering tabs: All, Low Stock, and Out of Stock.
* Rapid checkout tool from dashboard and inline stock rows without full invoice overhead.
* Streamlined navigation: "Batch Import" moved from sidebar into dedicated stock view action.
* Multi-device synchronization: 7-second active polling (30 seconds background) plus on-focus refresh.
* Inventory deduction patch: exact and name-matched sales deductions.
* Smart payment breakdown: Cash to Register, POS to Terminal IDs, Wire/Card Transfer to Accounts with reference codes, Checks to Ledger, Credit to Accounts Receivable.
* Account balances: automated AR/AP calculation per party and global net balance displays.

---

**Core Platform Highlights**

* Smart assistant running 13 read tools and 15 transactional tools with confirmation dialogues prior to state mutation.
* LLM provider compatibility: OpenAI API format (Mistral, 9Router, OpenRouter, AvalAI, GapGPT, Liara) and Google Gemini.
* Built-in backoff/retry orchestration for rate limits (HTTP 429) and upstream gateway faults (5xx).
* Mobile optimization: 44px touch targets, sticky headers, zero horizontal page overflow.

---

**System Features**

| Module | Core Functionality |
| --- | --- |
| **Dashboard** | Monthly turnover and profit, cash liquidity, AR/AP balances, low-stock warnings, approaching check maturities. |
| **Smart Assistant** | Natural language queries and ledger writes in Persian; requires explicit user authorization before execution. |
| **Invoicing** | Sales, purchases, returns, tax calculations, tiered discounts, multi-tender transactions, print formats. |
| **Inventory** | Cost/retail tracking, units on hand, reorder points, percentage markups. |
| **Batch Import** | Copy-paste mass entry directly from spreadsheet software (Excel/Sheets). |
| **Financials** | Revenues, expenditures, inter-account transfers, ledgers, checks, monthly budget allocations. |
| **Documents & Tax** | Audit trail entries, associated transaction values, and value-added tax figures. |
| **Analytics** | Period-over-period financial comparisons, velocity rankings, margin reports, JSON data dumps. |

---

**Project Structure**

```text
├─ public/                    ← Static client assets
│  ├─ index.html              ← Shell and auth landing
│  ├─ manifest.webmanifest    ← PWA manifest configuration
│  ├─ sw.js                   ← Service worker offline asset cache
│  ├─ assets/app.css          ← Core design tokens, layout, print styles
│  └─ js/
<<<<<<< HEAD
│     ├─ core.js             ← Jalali date utils, number formatting, ledger logic
│     ├─ data.js             ← API fetch wrapper, offline queue, sync loop
│     ├─ ui.js               ← Modals, sheets, notifications, UI components
│     ├─ agent.js            ← Tool definitions and conversational agent state
│     ├─ views-chat.js       ← AI assistant interface
│     ├─ views-sales.js      ← Dashboard, invoice builders, catalog views
│     ├─ views-finance.js    ← Banking, accounts, checkbooks, reports
│     └─ app.js              ← Router, lifecycle events, search, theme toggles
=======
│     ├─ core.js             ← تقویم شمسی، قالب اعداد، منطق حسابداری
│     ├─ data.js             ← کلاینت API، مخزن داده، صف آفلاین، موتور سینک
│     ├─ ui.js               ← کارت، جدول، کشو، دیالوگ، اعلان
│     ├─ agent.js            ← ابزارهای دستیار و حلقه گفت‌وگو
│     ├─ views-chat.js       ← صفحه دستیار هوشمند
│     ├─ views-sales.js      ← داشبورد، فاکتورها، کالاها، ورود گروهی
│     ├─ views-finance.js    ← مالی، چک، بودجه، اسناد، گزارش، تنظیمات
│     ├─ views-shop.js       ← سفارش‌های ویترین سایت
│     ├─ xlsx.js             ← خواندن و ساخت فایل واقعی اکسل (.xlsx)
│     ├─ notify.js           ← یادآور نوتیفیکیشن چک‌ها
│     └─ app.js              ← ورود، مسیریابی، منو، جست‌وجو، تم
>>>>>>> 83698d1 (>> >> vorod gorohi fixed)
├─ src/
│  ├─ worker.js               ← Cloudflare Worker entry point
│  ├─ api.js                 ← Authentication, batch sync, backup exports
│  └─ chat.js                ← LLM gateway proxy (isolates API secrets)
├─ functions/api/[[route]].js  ← Cloudflare Pages fallback proxy
├─ schema.sql                 ← Relational SQLite schema for Cloudflare D1
└─ wrangler.toml              ← Deployment configuration

```

---

**Setup & Deployment**

**1) Database Provisioning**

```bash
npm i -g wrangler
wrangler login
npx wrangler d1 create hesabyar

```

Copy the generated `database_id` value and insert it into `wrangler.toml` under the `database_id` key.

> Note: Error `D1 binding 'DB' references database ... [code: 10181]` indicates the ID does not match an accessible D1 database under your account.

**2) Schema Execution**

```bash
<<<<<<< HEAD
npx wrangler d1 execute hesabyar --remote --file=./schema.sql

```

**3) Environment Variables**
=======
npx wrangler d1 execute hesabyar2 --remote --file=./schema.sql
```

### ۳) تنظیم متغیرها
>>>>>>> 83698d1 (>> >> vorod gorohi fixed)

Configure via Cloudflare Dashboard → Workers & Pages → hesabyar → Settings → Variables and Secrets:

| Variable | Type | Description |
| --- | --- | --- |
| `APP_PASSWORD` | Secret | Access key for app authentication. |
| `AUTH_SECRET` | Secret | High-entropy string used for session signing. |
| `AI_API_KEY` | Secret | Upstream API key (e.g., Mistral, OpenRouter). |
| `AI_MODEL` | Text | Model slug (e.g., `mistral-medium-3-5`, `mistral-large-2512`). |
| `AI_BASE_URL` | Text | Optional endpoint URL; defaults to `[https://api.mistral.ai/v1](https://api.mistral.ai/v1)`. |

To run Google Gemini, provide `GEMINI_API_KEY` (and optionally `GEMINI_MODEL`, defaulting to `gemini-3.5-flash`).

**4) Deploy**

```bash
npx wrangler deploy

```

*Tip: Connect your GitHub repository to Cloudflare Workers Builds for automated CI/CD deployments on git push.*

---

**AI Assistant Architecture**

<<<<<<< HEAD
Prompt examples:
=======
- «۱۰ عدد پیچ خودکار ۴۰ فروختم به رضایی، فاکتور بزن»
- «قیمت فروش کالاهای پیچ و مهره را ۱۰ درصد زیاد کن»
- «این ماه چقدر سود کردم؟»
- «چک‌های دو هفته آینده»
>>>>>>> 83698d1 (>> >> vorod gorohi fixed)

* "Sold 10 units of 40mm sheet metal screws to Rezaei; issue an invoice."
* "Increase the retail price of nuts and bolts by 10%."
* "What is my net profit for this month?"
* "List all checks maturing in the next two weeks."

System guardrails:

* Computation is derived using strict application business logic rather than raw LLM generation to prevent hallucinations.
* Destructive or state-altering tool calls surface a diff preview modal requiring manual user clearance.
* Upstream API keys remain isolated server-side; interactions route through the `POST /api/chat` Worker boundary.
* The assistant requires an active internet connection; standard accounting modules remain fully operational offline.

---

**API Reference**

<<<<<<< HEAD
| Endpoint | Method | Description |
| --- | --- | --- |
| `/api/auth/login` | POST | Authenticate via shared secret and issue a 30-day session token. |
| `/api/auth/session` | GET | Validate active session health. |
| `/api/state?since=` | GET | Incremental change-data-capture feed based on timestamp. |
| `/api/sync` | POST | Ingest batched offline write operations. |
| `/api/chat` | POST | Secure proxy to downstream LLM backends (authenticated). |
| `/api/export` | GET | Generate a raw JSON dump of the entire tenant database. |
| `/api/reset` | POST | Database wipe endpoint; requires payload `{"confirm":"DELETE"}`. |
=======
تنظیمات → «دانلود پشتیبان کامل» یک فایل JSON از همه داده‌ها می‌گیرد (و با «بازیابی از پشتیبان» می‌توانید آن را برگردانید). پیشنهاد: روزی یک بار قبل از بستن مغازه
.
>>>>>>> 83698d1 (>> >> vorod gorohi fixed)

---

**Backups & Beta Limitations**

* Backups: Generate a complete JSON archive anytime via Settings → "Download Full Backup". Recommended at the end of each business day.
* Assistant tool calls are constrained to a maximum of 6 recursive executions per turn; message retention caps at the last 40 entries.
* Authentication uses a shared store credential model; role-based access control (RBAC) and individual user profiles are not supported.
* Synchronization payloads are throttled to 500 records per operation (the client automatically buffers and uploads in batches of 200).
