-- =============================================================
--  حساب‌یار | ساختار دیتابیس Cloudflare D1 (نسخه چندکاربره SaaS)
--  اجرا:  npx wrangler d1 execute hesabyar2 --file=./schema.sql --remote
-- =============================================================

-- جدول رکوردهای دامنه (ایزوله‌شده به تفکیک هر مستأجر با tenant_id)
CREATE TABLE IF NOT EXISTS records (
  id          TEXT    PRIMARY KEY,
  tenant_id   TEXT    NOT NULL DEFAULT 'default',
  type        TEXT    NOT NULL,
  data        TEXT    NOT NULL,
  updated_at  INTEGER NOT NULL,
  synced_at   INTEGER NOT NULL DEFAULT 0,
  deleted     INTEGER NOT NULL DEFAULT 0,
  rev         INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_records_updated        ON records (updated_at);
CREATE INDEX IF NOT EXISTS idx_records_synced         ON records (synced_at);
CREATE INDEX IF NOT EXISTS idx_records_tenant_synced  ON records (tenant_id, synced_at);
CREATE INDEX IF NOT EXISTS idx_records_type           ON records (type, updated_at);

-- جدول کاربران / مغازه‌ها (Multi-Tenant)
CREATE TABLE IF NOT EXISTS tenants (
  id              TEXT    PRIMARY KEY,
  username        TEXT    NOT NULL UNIQUE,
  password_hash   TEXT    NOT NULL,
  name            TEXT    NOT NULL,
  shop_name       TEXT    NOT NULL,
  email           TEXT    NOT NULL DEFAULT '',
  phone           TEXT    NOT NULL DEFAULT '',
  email_verified  INTEGER NOT NULL DEFAULT 0,
  slug            TEXT    NOT NULL UNIQUE,
  plan            TEXT    NOT NULL DEFAULT 'trial',     -- trial | starter | pro | vip
  features        TEXT    NOT NULL DEFAULT '{}',        -- JSON overrides توسط ادمین
  status          TEXT    NOT NULL DEFAULT 'active',    -- active | suspended
  expires_at      INTEGER NOT NULL DEFAULT 0,           -- 0 = نامحدود
  ai_used         INTEGER NOT NULL DEFAULT 0,
  ai_month        TEXT    NOT NULL DEFAULT '',
  created_at      INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tenants_email ON tenants (email);
CREATE INDEX IF NOT EXISTS idx_tenants_slug  ON tenants (slug);

-- کدهای تأیید ایمیل (OTP) برای ثبت‌نام رایگان ۷ روزه
CREATE TABLE IF NOT EXISTS email_codes (
  email       TEXT    PRIMARY KEY,
  code_hash   TEXT    NOT NULL,
  expires_at  INTEGER NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0,
  payload     TEXT    NOT NULL,
  created_at  INTEGER NOT NULL
);

-- درخواست‌های دریافت پنل از صفحه اصلی (مدیریت در پنل ادمین)
CREATE TABLE IF NOT EXISTS panel_requests (
  id          TEXT    PRIMARY KEY,
  name        TEXT    NOT NULL,
  shop_name   TEXT    NOT NULL,
  phone       TEXT    NOT NULL,
  email       TEXT    NOT NULL DEFAULT '',
  plan        TEXT    NOT NULL DEFAULT 'pro',
  note        TEXT    NOT NULL DEFAULT '',
  status      TEXT    NOT NULL DEFAULT 'new',           -- new | approved | rejected
  created_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_requests_status ON panel_requests (status, created_at);

-- متادیتای سرور
CREATE TABLE IF NOT EXISTS meta (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- محدودسازی نرخ درخواست (Rate Limit)
CREATE TABLE IF NOT EXISTS rate_limits (
  key      TEXT    PRIMARY KEY,
  count    INTEGER NOT NULL DEFAULT 0,
  reset_at INTEGER NOT NULL
);

-- دفترچه رویدادها
CREATE TABLE IF NOT EXISTS audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  at         INTEGER NOT NULL,
  action     TEXT    NOT NULL,
  entity     TEXT,
  entity_id  TEXT,
  device     TEXT,
  ip         TEXT
);

CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log (at);

-- همکاران و کاربران زیرمجموعه هر فروشگاه (صندوقدار / انباردار / مدیر)
CREATE TABLE IF NOT EXISTS staff (
  id             TEXT    PRIMARY KEY,
  tenant_id      TEXT    NOT NULL,
  username       TEXT    NOT NULL UNIQUE,
  password_hash  TEXT    NOT NULL,
  name           TEXT    NOT NULL,
  role           TEXT    NOT NULL DEFAULT 'cashier',      -- manager | cashier | storekeeper
  active         INTEGER NOT NULL DEFAULT 1,
  created_at     INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_staff_tenant ON staff (tenant_id);

-- تراکنش‌های پرداخت آنلاین اشتراک (زرین‌پال / زیبال)
CREATE TABLE IF NOT EXISTS payments (
  id          TEXT    PRIMARY KEY,
  tenant_id   TEXT    NOT NULL,
  plan        TEXT    NOT NULL,
  period      TEXT    NOT NULL DEFAULT 'monthly',         -- monthly | yearly
  amount      INTEGER NOT NULL,                           -- مبلغ به تومان
  authority   TEXT    NOT NULL DEFAULT '',
  status      TEXT    NOT NULL DEFAULT 'pending',         -- pending | paid | failed
  ref_id      TEXT    NOT NULL DEFAULT '',
  card_pan    TEXT    NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL,
  paid_at     INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_payments_tenant ON payments (tenant_id, created_at);

INSERT OR IGNORE INTO meta (key, value, updated_at)
VALUES ('schema_version', '4', 0);
