/**
 * =============================================================================
 *  حساب‌یار | API سمت سرور — Cloudflare Workers / Pages Functions + D1 (SaaS)
 * =============================================================================
 *  مسیرهای عمومی:
 *    GET  /api/plans                                -> فهرست پلن‌ها و قیمت‌گذاری
 *    POST /api/auth/login       { username?, password }
 *    POST /api/auth/register/send-code              -> ارسال کد تأیید ایمیل برای تست ۷ روزه
 *    POST /api/auth/register/verify                 -> تأیید کد و ساخت پنل ۷ روزه رایگان
 *    POST /api/request-panel                        -> ثبت درخواست پنل برای بررسی ادمین
 *    GET  /api/shop/catalog?s=<slug>                -> فهرست عمومی فروشگاه هر مستأجر
 *    POST /api/shop/order                           -> ثبت سفارش فروشگاه
 *
 *  مسیرهای کاربر (نیازمند توکن مستأجر):
 *    GET  /api/auth/session
 *    GET  /api/state?since=<ms>
 *    POST /api/sync             { since, ops[] }
 *    GET  /api/export
 *    POST /api/reset            { confirm: "DELETE" }
 *    POST /api/chat
 *
 *  مسیرهای پنل مدیریت (نیازمند توکن ادمین):
 *    POST   /api/admin/login    { password }
 *    GET    /api/admin/overview
 *    POST   /api/admin/tenants
 *    PUT    /api/admin/tenants/:id
 *    DELETE /api/admin/tenants/:id
 *    PUT    /api/admin/requests/:id
 *    DELETE /api/admin/requests/:id
 * =============================================================================
 */

import { handleChat } from './chat.js';
import { emailProviderStatus, sendVerificationEmail } from './email.js';
import { paymentGatewayStatus, requestGatewayPayment, verifyGatewayPayment } from './payment.js';
import { FEATURE_LABELS, PLANS, PLAN_LIST, TRIAL_DAYS, daysRemaining, isExpired, resolveFeatures } from './plans.js';

const TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 30; // ۳۰ روز
const OTP_TTL_MS = 1000 * 60 * 10; // ۱۰ دقیقه
const MAX_OPS_PER_SYNC = 500;
const MAX_CLOCK_AHEAD_MS = 60_000;
const LOGIN_LIMIT = 10;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const ORDER_LIMIT = 12;
const ORDER_WINDOW_MS = 15 * 60 * 1000;
const OTP_SEND_LIMIT = 5;
const OTP_WINDOW_MS = 15 * 60 * 1000;
const REQ_PANEL_LIMIT = 5;
const REQ_PANEL_WINDOW_MS = 60 * 60 * 1000;
const ALLOWED_TYPES = new Set([
  'settings', 'account', 'contact', 'product',
  'invoice', 'txn', 'cheque', 'budget', 'doc', 'order', 'adjust', 'installment',
]);
const STAFF_ROLES = new Set(['manager', 'cashier', 'storekeeper']);
/** نوع رکوردهایی که کاربر غیرمدیر (صندوقدار/انباردار) اجازهٔ نوشتن روی آن‌ها را ندارد */
const STAFF_READONLY_TYPES = new Set(['settings', 'account', 'budget', 'doc']);
const RESERVED_USERNAMES = new Set(['admin', 'root', 'default', 'system', 'support', 'api', 'app', 'shop']);

const migratedDbs = new WeakSet();

/* ------------------------------ helpers ---------------------------------- */

const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extra,
    },
  });

const fail = (status, code, message, extra = {}) => json({ error: { code, message } }, status, extra);
const enc = new TextEncoder();

const b64url = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const b64urlDecode = (str) => {
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/');
  return b64 + '='.repeat((4 - (b64.length % 4)) % 4);
};

async function hmac(secret, message) {
  const key = await crypto.subtle.importKey(
    'raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  return b64url(await crypto.subtle.sign('HMAC', key, enc.encode(message)));
}

function safeEqual(a = '', b = '') {
  const x = enc.encode(a), y = enc.encode(b);
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}

function randomHex(bytes = 4) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

function randomDigits(len = 6) {
  const arr = new Uint32Array(len);
  crypto.getRandomValues(arr);
  return Array.from(arr, (n) => String(n % 10)).join('');
}

/** هش امن رمز عبور کاربران با PBKDF2-SHA256 و salt تصادفی */
async function hashPassword(password) {
  const salt = randomHex(16);
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: enc.encode(salt), iterations: 60_000, hash: 'SHA-256' },
    baseKey,
    256,
  );
  return `pbkdf2$${salt}$${b64url(bits)}`;
}

async function verifyPassword(password, stored) {
  if (!stored || !stored.startsWith('pbkdf2$')) return false;
  const [, salt, hash] = stored.split('$');
  if (!salt || !hash) return false;
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: enc.encode(salt), iterations: 60_000, hash: 'SHA-256' },
    baseKey,
    256,
  );
  return safeEqual(b64url(bits), hash);
}

async function issueToken(env, claims) {
  const now = Date.now();
  const expiresAt = now + TOKEN_TTL_MS;
  const payload = b64url(enc.encode(JSON.stringify({ ...claims, iat: now, exp: expiresAt })));
  const sig = await hmac(env.AUTH_SECRET, payload);
  return { token: `${payload}.${sig}`, expiresAt };
}

async function verifyToken(env, token) {
  if (!env.AUTH_SECRET || !token || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = await hmac(env.AUTH_SECRET, payload);
  if (!safeEqual(sig, expected)) return null;
  try {
    const body = JSON.parse(atob(b64urlDecode(payload)));
    if (!body.exp || body.exp < Date.now()) return null;
    return body;
  } catch {
    return null;
  }
}

function bearer(request) {
  const h = request.headers.get('authorization') || '';
  return h.toLowerCase().startsWith('bearer ') ? h.slice(7).trim() : '';
}

function clientIp(request) {
  return (
    request.headers.get('cf-connecting-ip')
    || (request.headers.get('x-forwarded-for') || '').split(',')[0].trim()
    || 'unknown'
  ).slice(0, 64);
}

const cleanUsername = (v) => String(v || '').trim().toLowerCase().replace(/[^a-z0-9_.-]/g, '');
const cleanEmail = (v) => String(v || '').trim().toLowerCase();
const onlyDigits = (v) => String(v ?? '').replace(/[^\d+]/g, '');
const cleanSlug = (v) => String(v || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
const currentYm = () => new Date().toISOString().slice(0, 7);

/* ------------------------- ایزوله‌سازی کلید رکوردها ------------------------- */

const dbKey = (tenantId, clientId) => (tenantId === 'default' ? clientId : `${tenantId}::${clientId}`);
const clientKey = (tenantId, storedId) => (
  tenantId !== 'default' && storedId.startsWith(`${tenantId}::`)
    ? storedId.slice(tenantId.length + 2)
    : storedId
);

/* ------------------------- ارتقای خودکار دیتابیس ------------------------- */

async function ensureSchema(env) {
  if (!env.DB || migratedDbs.has(env.DB)) return;
  try {
    await env.DB.batch([
      env.DB.prepare(
        `CREATE TABLE IF NOT EXISTS records (
          id          TEXT    PRIMARY KEY,
          tenant_id   TEXT    NOT NULL DEFAULT 'default',
          type        TEXT    NOT NULL,
          data        TEXT    NOT NULL,
          updated_at  INTEGER NOT NULL,
          synced_at   INTEGER NOT NULL DEFAULT 0,
          deleted     INTEGER NOT NULL DEFAULT 0,
          rev         INTEGER NOT NULL DEFAULT 1
        )`,
      ),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_records_updated ON records (updated_at)'),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_records_type ON records (type, updated_at)'),
      env.DB.prepare(
        `CREATE TABLE IF NOT EXISTS tenants (
          id              TEXT    PRIMARY KEY,
          username        TEXT    NOT NULL UNIQUE,
          password_hash   TEXT    NOT NULL,
          name            TEXT    NOT NULL,
          shop_name       TEXT    NOT NULL,
          email           TEXT    NOT NULL DEFAULT '',
          phone           TEXT    NOT NULL DEFAULT '',
          email_verified  INTEGER NOT NULL DEFAULT 0,
          slug            TEXT    NOT NULL UNIQUE,
          plan            TEXT    NOT NULL DEFAULT 'trial',
          features        TEXT    NOT NULL DEFAULT '{}',
          status          TEXT    NOT NULL DEFAULT 'active',
          expires_at      INTEGER NOT NULL DEFAULT 0,
          ai_used         INTEGER NOT NULL DEFAULT 0,
          ai_month        TEXT    NOT NULL DEFAULT '',
          created_at      INTEGER NOT NULL
        )`,
      ),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_tenants_email ON tenants (email)'),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_tenants_slug ON tenants (slug)'),
      env.DB.prepare(
        `CREATE TABLE IF NOT EXISTS email_codes (
          email       TEXT    PRIMARY KEY,
          code_hash   TEXT    NOT NULL,
          expires_at  INTEGER NOT NULL,
          attempts    INTEGER NOT NULL DEFAULT 0,
          payload     TEXT    NOT NULL,
          created_at  INTEGER NOT NULL
        )`,
      ),
      env.DB.prepare(
        `CREATE TABLE IF NOT EXISTS panel_requests (
          id          TEXT    PRIMARY KEY,
          name        TEXT    NOT NULL,
          shop_name   TEXT    NOT NULL,
          phone       TEXT    NOT NULL,
          email       TEXT    NOT NULL DEFAULT '',
          plan        TEXT    NOT NULL DEFAULT 'pro',
          note        TEXT    NOT NULL DEFAULT '',
          status      TEXT    NOT NULL DEFAULT 'new',
          created_at  INTEGER NOT NULL
        )`,
      ),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_requests_status ON panel_requests (status, created_at)'),
      env.DB.prepare(
        `CREATE TABLE IF NOT EXISTS meta (
          key        TEXT PRIMARY KEY,
          value      TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        )`,
      ),
      env.DB.prepare(
        `CREATE TABLE IF NOT EXISTS rate_limits (
          key      TEXT    PRIMARY KEY,
          count    INTEGER NOT NULL DEFAULT 0,
          reset_at INTEGER NOT NULL
        )`,
      ),
      env.DB.prepare(
        `CREATE TABLE IF NOT EXISTS audit_log (
          id         INTEGER PRIMARY KEY AUTOINCREMENT,
          at         INTEGER NOT NULL,
          action     TEXT    NOT NULL,
          entity     TEXT,
          entity_id  TEXT,
          device     TEXT,
          ip         TEXT
        )`,
      ),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log (at)'),
      env.DB.prepare(
        `CREATE TABLE IF NOT EXISTS staff (
          id             TEXT    PRIMARY KEY,
          tenant_id      TEXT    NOT NULL,
          username       TEXT    NOT NULL UNIQUE,
          password_hash  TEXT    NOT NULL,
          name           TEXT    NOT NULL,
          role           TEXT    NOT NULL DEFAULT 'cashier',
          active         INTEGER NOT NULL DEFAULT 1,
          created_at     INTEGER NOT NULL
        )`,
      ),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_staff_tenant ON staff (tenant_id)'),
      env.DB.prepare(
        `CREATE TABLE IF NOT EXISTS payments (
          id          TEXT    PRIMARY KEY,
          tenant_id   TEXT    NOT NULL,
          plan        TEXT    NOT NULL,
          period      TEXT    NOT NULL DEFAULT 'monthly',
          amount      INTEGER NOT NULL,
          authority   TEXT    NOT NULL DEFAULT '',
          status      TEXT    NOT NULL DEFAULT 'pending',
          ref_id      TEXT    NOT NULL DEFAULT '',
          card_pan    TEXT    NOT NULL DEFAULT '',
          created_at  INTEGER NOT NULL,
          paid_at     INTEGER NOT NULL DEFAULT 0
        )`,
      ),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_payments_tenant ON payments (tenant_id, created_at)'),
    ]);

    const { results } = await env.DB.prepare('PRAGMA table_info(records)').all();
    const cols = new Set((results || []).map((c) => c.name));
    if (!cols.has('synced_at')) {
      await env.DB.prepare('ALTER TABLE records ADD COLUMN synced_at INTEGER NOT NULL DEFAULT 0').run();
      await env.DB.prepare('UPDATE records SET synced_at = updated_at WHERE synced_at = 0').run();
    }
    if (!cols.has('tenant_id')) {
      await env.DB.prepare("ALTER TABLE records ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'default'").run();
    }
    await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_records_synced ON records (synced_at)').run();
    await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_records_tenant_synced ON records (tenant_id, synced_at)').run();
    migratedDbs.add(env.DB);
  } catch { /* بی‌اهمیت */ }
}

/* ----------------------------- rate limiting ------------------------------ */

async function getRateState(env, key, now) {
  try {
    const row = await env.DB.prepare('SELECT count, reset_at FROM rate_limits WHERE key = ?1')
      .bind(key).first();
    if (!row || row.reset_at <= now) return { count: 0, resetAt: 0 };
    return { count: Number(row.count) || 0, resetAt: Number(row.reset_at) || 0 };
  } catch {
    return { count: 0, resetAt: 0 };
  }
}

async function hitRateLimit(env, key, windowMs, now) {
  try {
    const state = await getRateState(env, key, now);
    const nextCount = state.count + 1;
    const resetAt = state.resetAt > now ? state.resetAt : now + windowMs;
    await env.DB.prepare(
      `INSERT INTO rate_limits (key, count, reset_at) VALUES (?1, ?2, ?3)
       ON CONFLICT(key) DO UPDATE SET count = ?2, reset_at = ?3`,
    ).bind(key, nextCount, resetAt).run();
    return { count: nextCount, resetAt };
  } catch {
    return { count: 1, resetAt: now + windowMs };
  }
}

async function clearRateLimit(env, key) {
  try {
    await env.DB.prepare('DELETE FROM rate_limits WHERE key = ?1').bind(key).run();
  } catch { /* بی‌اهمیت */ }
}

async function audit(env, action, entity, entityId, request) {
  try {
    await env.DB.prepare(
      'INSERT INTO audit_log (at, action, entity, entity_id, device, ip) VALUES (?, ?, ?, ?, ?, ?)',
    ).bind(
      Date.now(), action, entity || null, entityId || null,
      (request.headers.get('user-agent') || '').slice(0, 180),
      request.headers.get('cf-connecting-ip') || null,
    ).run();
  } catch { /* بی‌اهمیت */ }
}

/* ----------------------------- tenant helpers ----------------------------- */

function serializeTenant(row) {
  if (!row) return null;
  const planObj = PLANS[row.plan] || PLANS.trial;
  const features = resolveFeatures(row.plan, row.features);
  const overrides = typeof row.features === 'string'
    ? (() => { try { return JSON.parse(row.features || '{}'); } catch { return {}; } })()
    : (row.features || {});
  const ym = currentYm();
  const aiUsed = row.ai_month === ym ? (Number(row.ai_used) || 0) : 0;
  return {
    id: row.id,
    username: row.username,
    name: row.name,
    shopName: row.shop_name,
    email: row.email || '',
    phone: row.phone || '',
    emailVerified: !!row.email_verified,
    slug: row.slug || row.username,
    plan: row.plan,
    planName: planObj.name,
    status: row.status,
    expiresAt: Number(row.expires_at) || 0,
    daysLeft: daysRemaining(row.expires_at),
    expired: isExpired(row.expires_at),
    features,
    featureOverrides: overrides,
    aiUsed,
    createdAt: Number(row.created_at) || 0,
  };
}

function defaultOwnerTenant() {
  return {
    id: 'default',
    username: 'owner',
    name: 'مدیر اصلی',
    shopName: 'مغازه من',
    email: '',
    phone: '',
    emailVerified: true,
    slug: '',
    plan: 'vip',
    planName: PLANS.vip.name,
    status: 'active',
    expiresAt: 0,
    daysLeft: null,
    expired: false,
    features: { ...PLANS.vip.features, aiMonthlyLimit: 99999 },
    featureOverrides: {},
    aiUsed: 0,
    createdAt: 0,
    isLegacyOwner: true,
  };
}

function ownerActor(tenant) {
  return { kind: 'owner', role: 'owner', name: tenant?.name || 'مالک', username: tenant?.username || 'owner', id: '' };
}

function staffActor(row) {
  return { kind: 'staff', role: row.role, name: row.name, username: row.username, id: row.id };
}

async function resolveSessionTenant(env, session) {
  const tid = session.tid || 'default';
  let tenant;
  if (tid === 'default') {
    tenant = defaultOwnerTenant();
  } else {
    const row = await env.DB.prepare('SELECT * FROM tenants WHERE id = ?1').bind(tid).first();
    if (!row) return { tenant: null, actor: null, error: fail(401, 'unauthorized', 'حساب کاربری یافت نشد. دوباره وارد شوید.') };
    if (row.status === 'suspended') {
      return { tenant: null, actor: null, error: fail(403, 'account_suspended', 'حساب کاربری شما موقتاً غیرفعال شده است. با پشتیبانی تماس بگیرید.') };
    }
    if (isExpired(row.expires_at)) {
      return { tenant: null, actor: null, error: fail(403, 'subscription_expired', 'مهلت اشتراک یا دورهٔ آزمایشی شما به پایان رسیده است. لطفاً پلن خود را تمدید کنید.') };
    }
    tenant = serializeTenant(row);
  }

  if (session.role === 'staff') {
    const st = await env.DB.prepare('SELECT * FROM staff WHERE id = ?1 AND tenant_id = ?2').bind(session.sid || '', tid).first();
    if (!st) return { tenant: null, actor: null, error: fail(401, 'unauthorized', 'کاربر یافت نشد. دوباره وارد شوید.') };
    if (!Number(st.active)) return { tenant: null, actor: null, error: fail(403, 'account_suspended', 'دسترسی این کاربر توسط مدیر فروشگاه غیرفعال شده است.') };
    return { tenant, actor: staffActor(st), error: null };
  }
  return { tenant, actor: ownerActor(tenant), error: null };
}

/** آیا نام کاربری در هیچ پنل یا کاربر زیرمجموعه‌ای استفاده نشده است؟ */
async function usernameTaken(env, username) {
  const t = await env.DB.prepare('SELECT id FROM tenants WHERE username = ?1').bind(username).first();
  if (t) return true;
  const s = await env.DB.prepare('SELECT id FROM staff WHERE username = ?1').bind(username).first();
  return !!s;
}

async function seedTenantSettings(env, tenantId, { shopName, name, phone }) {
  const now = Date.now();
  const settingsData = {
    id: 'settings',
    shop: shopName || 'مغازه من',
    owner: name || '',
    phone: phone || '',
    address: '',
    taxRate: 10,
    buyMarkup: 25,
    autoMargin: 20,
    addNewFromPurchase: true,
    shopReserveStock: true,
    lowStockDays: 7,
  };
  await env.DB.prepare(
    `INSERT OR IGNORE INTO records (id, tenant_id, type, data, updated_at, synced_at, deleted, rev)
     VALUES (?1, ?2, 'settings', ?3, ?4, ?4, 0, 1)`,
  ).bind(dbKey(tenantId, 'settings'), tenantId, JSON.stringify(settingsData), now).run();
}

async function generateUniqueSlug(env, base) {
  const root = cleanSlug(base) || `shop-${randomHex(3)}`;
  const hit = await env.DB.prepare('SELECT id FROM tenants WHERE slug = ?1').bind(root).first();
  if (!hit) return root;
  return `${root.slice(0, 32)}-${randomHex(2)}`;
}

const rowToRecord = (tenantId) => (r) => {
  const cid = clientKey(tenantId, r.id);
  const parsed = r.deleted ? null : JSON.parse(r.data);
  if (parsed && typeof parsed === 'object') parsed.id = cid;
  return {
    id: cid,
    type: r.type,
    data: parsed,
    updatedAt: r.updated_at,
    syncedAt: r.synced_at || r.updated_at,
    deleted: !!r.deleted,
    rev: r.rev,
  };
};

async function changesSince(env, tenantId, since) {
  const s = Number(since) || 0;
  const stmt = s > 0
    ? env.DB.prepare('SELECT * FROM records WHERE tenant_id = ?1 AND synced_at > ?2 ORDER BY synced_at ASC LIMIT 50000').bind(tenantId, s)
    : env.DB.prepare('SELECT * FROM records WHERE tenant_id = ?1 ORDER BY synced_at ASC LIMIT 50000').bind(tenantId);
  const { results } = await stmt.all();
  return (results || []).map(rowToRecord(tenantId));
}

/* ------------------------------- auth routes ------------------------------ */

async function handleLogin(request, env) {
  if (!env.AUTH_SECRET) {
    return fail(500, 'not_configured', 'متغیر AUTH_SECRET تنظیم نشده است.');
  }

  const now = Date.now();
  const key = `login:${clientIp(request)}`;
  const rate = await getRateState(env, key, now);
  if (rate.count >= LOGIN_LIMIT) {
    const retrySec = Math.max(1, Math.ceil((rate.resetAt - now) / 1000));
    return fail(429, 'rate_limited', 'تعداد تلاش‌های ناموفق زیاد است. چند دقیقه بعد دوباره امتحان کنید.', {
      'retry-after': String(retrySec),
    });
  }

  const body = await request.json().catch(() => ({}));
  const rawUser = String(body.username || '').trim();
  const password = String(body.password || '');
  if (!password) return fail(400, 'bad_password', 'رمز عبور را وارد کنید.');

  // ورود کاربر چندمستأجره یا همکار (صندوقدار/انباردار/مدیر) با نام کاربری یا ایمیل
  if (rawUser) {
    const uClean = cleanUsername(rawUser);
    const eClean = cleanEmail(rawUser);
    const row = await env.DB.prepare(
      "SELECT * FROM tenants WHERE username = ?1 OR (email != '' AND email = ?2) LIMIT 1",
    ).bind(uClean, eClean).first();

    if (row) {
      if (!(await verifyPassword(password, row.password_hash))) {
        await hitRateLimit(env, key, LOGIN_WINDOW_MS, now);
        await audit(env, 'login_failed', 'tenant', rawUser, request);
        await new Promise((r) => setTimeout(r, 350));
        return fail(401, 'bad_credentials', 'نام کاربری یا رمز عبور نادرست است.');
      }
      if (row.status === 'suspended') {
        return fail(403, 'account_suspended', 'حساب کاربری شما غیرفعال شده است. با پشتیبانی تماس بگیرید.');
      }
      if (isExpired(row.expires_at)) {
        return fail(403, 'subscription_expired', 'مهلت دورهٔ آزمایشی یا اشتراک شما به پایان رسیده است. برای تمدید با پشتیبانی تماس بگیرید.');
      }
      await clearRateLimit(env, key);
      await audit(env, 'login', 'tenant', row.id, request);
      const tenant = serializeTenant(row);
      const issued = await issueToken(env, { sub: row.username, tid: row.id, role: 'tenant' });
      return json({ ...issued, tenant, actor: ownerActor(tenant) });
    }

    // جست‌وجو در جدول همکاران (صندوقدار / انباردار / مدیر داخلی)
    const st = await env.DB.prepare('SELECT * FROM staff WHERE username = ?1 LIMIT 1').bind(uClean).first();
    if (!st || !(await verifyPassword(password, st.password_hash))) {
      await hitRateLimit(env, key, LOGIN_WINDOW_MS, now);
      await audit(env, 'login_failed', 'staff', rawUser, request);
      await new Promise((r) => setTimeout(r, 350));
      return fail(401, 'bad_credentials', 'نام کاربری یا رمز عبور نادرست است.');
    }
    if (!Number(st.active)) {
      return fail(403, 'account_suspended', 'دسترسی این کاربر توسط مدیر فروشگاه غیرفعال شده است.');
    }

    let parentTenant;
    if (st.tenant_id === 'default') {
      parentTenant = defaultOwnerTenant();
    } else {
      const prow = await env.DB.prepare('SELECT * FROM tenants WHERE id = ?1').bind(st.tenant_id).first();
      if (!prow) return fail(401, 'bad_credentials', 'فروشگاه مرتبط با این کاربر یافت نشد.');
      if (prow.status === 'suspended') return fail(403, 'account_suspended', 'پنل این فروشگاه غیرفعال شده است.');
      if (isExpired(prow.expires_at)) return fail(403, 'subscription_expired', 'اشتراک این فروشگاه به پایان رسیده است.');
      parentTenant = serializeTenant(prow);
    }

    await clearRateLimit(env, key);
    await audit(env, 'staff_login', 'staff', st.id, request);
    const issued = await issueToken(env, { sub: st.username, tid: st.tenant_id, sid: st.id, role: 'staff', staffRole: st.role });
    return json({ ...issued, tenant: parentTenant, actor: staffActor(st) });
  }

  // سازگاری با رمز مشترک قدیمی (مالک اصلی) وقتی نام کاربری خالی است
  if (!env.APP_PASSWORD) {
    return fail(400, 'username_required', 'نام کاربری و رمز عبور را وارد کنید.');
  }
  if (!safeEqual(password, String(env.APP_PASSWORD))) {
    await hitRateLimit(env, key, LOGIN_WINDOW_MS, now);
    await audit(env, 'login_failed', null, null, request);
    await new Promise((r) => setTimeout(r, 350));
    return fail(401, 'bad_password', 'رمز عبور نادرست است.');
  }

  await clearRateLimit(env, key);
  await audit(env, 'login', 'owner', 'default', request);
  const owner = defaultOwnerTenant();
  const issued = await issueToken(env, { sub: 'owner', tid: 'default', role: 'owner' });
  return json({ ...issued, tenant: owner, actor: ownerActor(owner) });
}

/* --------------------- ثبت‌نام رایگان ۷ روزه + کد ایمیل --------------------- */

async function handleSendOtp(request, env) {
  if (!env.AUTH_SECRET) return fail(500, 'not_configured', 'متغیر AUTH_SECRET تنظیم نشده است.');

  const now = Date.now();
  const ipKey = `otp_ip:${clientIp(request)}`;
  const ipRate = await getRateState(env, ipKey, now);
  if (ipRate.count >= OTP_SEND_LIMIT) {
    return fail(429, 'rate_limited', 'تعداد درخواست کد تأیید زیاد است. کمی بعد دوباره تلاش کنید.');
  }

  const body = await request.json().catch(() => ({}));
  const name = String(body.name || '').trim().slice(0, 80);
  const shopName = String(body.shopName || '').trim().slice(0, 80);
  const username = cleanUsername(body.username);
  const password = String(body.password || '');
  const email = cleanEmail(body.email);
  const phone = onlyDigits(body.phone).slice(0, 20);

  if (name.length < 2) return fail(400, 'bad_name', 'نام و نام خانوادگی را کامل وارد کنید.');
  if (shopName.length < 2) return fail(400, 'bad_shop', 'نام مغازه یا کسب‌وکار را وارد کنید.');
  if (!/^[a-z0-9_.-]{3,30}$/.test(username) || RESERVED_USERNAMES.has(username)) {
    return fail(400, 'bad_username', 'نام کاربری باید بین ۳ تا ۳۰ کاراکتر انگلیسی (حروف، عدد یا _) باشد.');
  }
  if (password.length < 6) return fail(400, 'bad_password', 'رمز عبور باید حداقل ۶ کاراکتر باشد.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return fail(400, 'bad_email', 'نشانی ایمیل معتبر نیست.');
  }
  if (phone.replace(/\D/g, '').length < 10) {
    return fail(400, 'bad_phone', 'شماره موبایل معتبر نیست (مثلاً 09123456789).');
  }

  if (await usernameTaken(env, username)) return fail(409, 'username_taken', 'این نام کاربری قبلاً انتخاب شده است.');

  const existingEmail = await env.DB.prepare('SELECT id FROM tenants WHERE email = ?1').bind(email).first();
  if (existingEmail) return fail(409, 'email_taken', 'با این ایمیل قبلاً حسابی ساخته شده است. از بخش ورود وارد شوید.');

  const code = randomDigits(6);
  const codeHash = await hmac(env.AUTH_SECRET, `${email}:${code}`);
  const passwordHash = await hashPassword(password);
  const payload = JSON.stringify({ name, shopName, username, passwordHash, email, phone });

  const emailStatus = emailProviderStatus(env);
  if (emailStatus.configured) {
    try {
      await sendVerificationEmail(env, { to: email, name, code });
    } catch (err) {
      return fail(502, 'email_failed', `ارسال ایمیل با خطا مواجه شد: ${err.message || err}`);
    }
  } else if (String(env.ALLOW_DEV_OTP || '').toLowerCase() !== 'true') {
    return fail(
      503,
      'email_not_configured',
      'سرویس ارسال ایمیل هنوز روی سرور فعال نشده است. می‌توانید فرم «درخواست پنل» را پر کنید تا ادمین سریع پنل شما را فعال کند.',
    );
  }

  await env.DB.prepare(
    `INSERT INTO email_codes (email, code_hash, expires_at, attempts, payload, created_at)
     VALUES (?1, ?2, ?3, 0, ?4, ?5)
     ON CONFLICT(email) DO UPDATE SET
       code_hash = ?2, expires_at = ?3, attempts = 0, payload = ?4, created_at = ?5`,
  ).bind(email, codeHash, now + OTP_TTL_MS, payload, now).run();

  await hitRateLimit(env, ipKey, OTP_WINDOW_MS, now);
  await audit(env, 'otp_sent', 'email', email, request);

  return json({
    ok: true,
    sent: emailStatus.configured,
    expiresInSec: Math.round(OTP_TTL_MS / 1000),
    ...(emailStatus.configured ? {} : { devCode: code }),
  });
}

async function handleVerifyOtp(request, env) {
  if (!env.AUTH_SECRET) return fail(500, 'not_configured', 'متغیر AUTH_SECRET تنظیم نشده است.');

  const body = await request.json().catch(() => ({}));
  const email = cleanEmail(body.email);
  const code = onlyDigits(body.code).replace(/\D/g, '');
  if (!email || code.length !== 6) {
    return fail(400, 'bad_code', 'کد تأیید ۶ رقمی را کامل وارد کنید.');
  }

  const row = await env.DB.prepare('SELECT * FROM email_codes WHERE email = ?1').bind(email).first();
  if (!row) return fail(400, 'code_not_found', 'کد تأییدی برای این ایمیل یافت نشد. دوباره درخواست کد بدهید.');
  if (Number(row.expires_at) < Date.now()) {
    await env.DB.prepare('DELETE FROM email_codes WHERE email = ?1').bind(email).run();
    return fail(400, 'code_expired', 'کد تأیید منقضی شده است. کد جدید دریافت کنید.');
  }
  if (Number(row.attempts) >= 5) {
    return fail(429, 'too_many_attempts', 'تعداد تلاش‌های اشتباه بیش از حد است. دوباره کد بگیرید.');
  }

  const expectedHash = await hmac(env.AUTH_SECRET, `${email}:${code}`);
  if (!safeEqual(row.code_hash, expectedHash)) {
    await env.DB.prepare('UPDATE email_codes SET attempts = attempts + 1 WHERE email = ?1').bind(email).run();
    return fail(400, 'wrong_code', 'کد تأیید نادرست است.');
  }

  const data = JSON.parse(row.payload);
  const dup = await env.DB.prepare('SELECT id FROM tenants WHERE username = ?1 OR email = ?2')
    .bind(data.username, email).first();
  if (dup) return fail(409, 'already_exists', 'این نام کاربری یا ایمیل قبلاً ثبت شده است.');

  const now = Date.now();
  const id = `t_${now.toString(36)}_${randomHex(3)}`;
  const slug = await generateUniqueSlug(env, data.username);
  const expiresAt = now + TRIAL_DAYS * 24 * 60 * 60 * 1000;

  await env.DB.prepare(
    `INSERT INTO tenants
     (id, username, password_hash, name, shop_name, email, phone, email_verified, slug, plan, features, status, expires_at, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1, ?8, 'trial', '{}', 'active', ?9, ?10)`,
  ).bind(id, data.username, data.passwordHash, data.name, data.shopName, email, data.phone, slug, expiresAt, now).run();

  await seedTenantSettings(env, id, data);
  await env.DB.prepare('DELETE FROM email_codes WHERE email = ?1').bind(email).run();
  await audit(env, 'tenant_trial_registered', 'tenant', id, request);

  const created = await env.DB.prepare('SELECT * FROM tenants WHERE id = ?1').bind(id).first();
  const issued = await issueToken(env, { sub: created.username, tid: created.id, role: 'tenant' });
  return json({ ok: true, ...issued, tenant: serializeTenant(created) });
}

/* ------------------------- درخواست پنل از صفحه اصلی ------------------------ */

async function handlePanelRequest(request, env) {
  const now = Date.now();
  const key = `req_panel:${clientIp(request)}`;
  const rate = await getRateState(env, key, now);
  if (rate.count >= REQ_PANEL_LIMIT) {
    return fail(429, 'rate_limited', 'درخواست شما قبلاً ثبت شده است. کمی بعد دوباره امتحان کنید.');
  }

  const body = await request.json().catch(() => ({}));
  const name = String(body.name || '').trim().slice(0, 80);
  const shopName = String(body.shopName || '').trim().slice(0, 80);
  const phone = onlyDigits(body.phone).slice(0, 20);
  const email = cleanEmail(body.email).slice(0, 120);
  const plan = PLANS[body.plan] ? body.plan : 'pro';
  const note = String(body.note || '').trim().slice(0, 500);

  if (name.length < 2) return fail(400, 'bad_name', 'نام خود را وارد کنید.');
  if (shopName.length < 2) return fail(400, 'bad_shop', 'نام مغازه یا کسب‌وکار را وارد کنید.');
  if (phone.replace(/\D/g, '').length < 8) return fail(400, 'bad_phone', 'شماره تماس معتبر نیست.');

  const id = `req_${now.toString(36)}_${randomHex(3)}`;
  await env.DB.prepare(
    `INSERT INTO panel_requests (id, name, shop_name, phone, email, plan, note, status, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'new', ?8)`,
  ).bind(id, name, shopName, phone, email, plan, note, now).run();

  await hitRateLimit(env, key, REQ_PANEL_WINDOW_MS, now);
  await audit(env, 'panel_request', 'panel_request', id, request);
  return json({ ok: true, id });
}

/* -------------------------- tenant data routes ---------------------------- */

async function handleState(env, tenant, url) {
  const since = Number(url.searchParams.get('since') || 0);
  return json({ serverTime: Date.now(), records: await changesSince(env, tenant.id, since) });
}

async function handleSync(request, env, tenant, actor) {
  const body = await request.json().catch(() => ({}));
  const ops = Array.isArray(body.ops) ? body.ops : [];
  if (ops.length > MAX_OPS_PER_SYNC) {
    return fail(413, 'too_many_ops', `حداکثر ${MAX_OPS_PER_SYNC} تغییر در هر درخواست.`);
  }
  const restrictedStaff = actor && actor.kind === 'staff' && actor.role !== 'manager';

  // بررسی محدودیت تعداد کالا/فاکتور پلن برای ثبت‌های جدید
  const maxProducts = Number(tenant.features?.maxProducts ?? -1);
  const maxInvoices = Number(tenant.features?.maxInvoices ?? -1);
  if (maxProducts > 0 || maxInvoices > 0) {
    const { results: countRows } = await env.DB.prepare(
      "SELECT type, COUNT(*) AS cnt FROM records WHERE tenant_id = ?1 AND deleted = 0 AND type IN ('product','invoice') GROUP BY type",
    ).bind(tenant.id).all();
    const counts = Object.fromEntries((countRows || []).map((r) => [r.type, Number(r.cnt) || 0]));
    const newProdCount = ops.filter((o) => o && !o.deleted && o.type === 'product').length;
    const newInvCount = ops.filter((o) => o && !o.deleted && o.type === 'invoice').length;
    if (maxProducts > 0 && newProdCount > 0 && (counts.product || 0) >= maxProducts) {
      const existing = await env.DB.prepare("SELECT id FROM records WHERE tenant_id = ?1 AND type = 'product' AND deleted = 0")
        .bind(tenant.id).all();
      const existingIds = new Set((existing.results || []).map((r) => clientKey(tenant.id, r.id)));
      const addingNew = ops.some((o) => o && !o.deleted && o.type === 'product' && !existingIds.has(o.id));
      if (addingNew) {
        return fail(403, 'plan_limit', `سقف ${maxProducts} کالا در پلن فعلی پر شده است. برای ثبت کالای بیشتر پلن خود را ارتقا دهید.`);
      }
    }
    if (maxInvoices > 0 && newInvCount > 0 && (counts.invoice || 0) >= maxInvoices) {
      const existing = await env.DB.prepare("SELECT id FROM records WHERE tenant_id = ?1 AND type = 'invoice' AND deleted = 0")
        .bind(tenant.id).all();
      const existingIds = new Set((existing.results || []).map((r) => clientKey(tenant.id, r.id)));
      const addingNew = ops.some((o) => o && !o.deleted && o.type === 'invoice' && !existingIds.has(o.id));
      if (addingNew) {
        return fail(403, 'plan_limit', `سقف ${maxInvoices} فاکتور در پلن فعلی پر شده است. برای ادامه پلن خود را ارتقا دهید.`);
      }
    }
  }

  const now = Date.now();
  const statements = [];

  for (const op of ops) {
    if (!op || typeof op.id !== 'string' || !ALLOWED_TYPES.has(op.type)) continue;
    // محدودیت دسترسی سمت سرور برای صندوقدار و انباردار
    if (restrictedStaff) {
      if (STAFF_READONLY_TYPES.has(op.type)) continue;
      if (op.deleted && (op.type === 'invoice' || op.type === 'txn')) continue;
    }
    const storedId = dbKey(tenant.id, op.id);
    const rawTs = Number(op.updatedAt);
    const updatedAt = Number.isFinite(rawTs) && rawTs > 0
      ? Math.min(rawTs, now + MAX_CLOCK_AHEAD_MS)
      : now;

    if (op.deleted) {
      statements.push(env.DB.prepare(
        `INSERT INTO records (id, tenant_id, type, data, updated_at, synced_at, deleted, rev)
         VALUES (?1, ?2, ?3, '{}', ?4, ?5, 1, 1)
         ON CONFLICT(id) DO UPDATE SET
           data = '{}', deleted = 1, updated_at = ?4, synced_at = ?5, rev = rev + 1
         WHERE records.tenant_id = ?2 AND records.updated_at <= ?4`,
      ).bind(storedId, tenant.id, op.type, updatedAt, now));
    } else {
      const payload = JSON.stringify(op.data ?? {});
      if (payload.length > 200_000) continue;
      statements.push(env.DB.prepare(
        `INSERT INTO records (id, tenant_id, type, data, updated_at, synced_at, deleted, rev)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, 1)
         ON CONFLICT(id) DO UPDATE SET
           type = ?3, data = ?4, deleted = 0, updated_at = ?5, synced_at = ?6, rev = rev + 1
         WHERE records.tenant_id = ?2 AND records.updated_at <= ?5`,
      ).bind(storedId, tenant.id, op.type, payload, updatedAt, now));
    }
  }

  let applied = 0;
  if (statements.length) {
    const results = await env.DB.batch(statements);
    applied = (results || []).reduce((sum, r) => sum + (Number(r?.meta?.changes) || 0), 0);
  }

  const serverTime = Math.max(Date.now(), now);
  return json({
    serverTime,
    applied,
    records: await changesSince(env, tenant.id, Number(body.since) || 0),
  });
}

async function handleExport(env, tenant) {
  const { results } = await env.DB
    .prepare('SELECT * FROM records WHERE tenant_id = ?1 AND deleted = 0 ORDER BY type, updated_at')
    .bind(tenant.id)
    .all();
  const grouped = {};
  for (const row of results || []) {
    const data = JSON.parse(row.data);
    data.id = clientKey(tenant.id, row.id);
    (grouped[row.type] ||= []).push(data);
  }
  return json({ exportedAt: Date.now(), version: 3, appVersion: '2.1.0-saas', data: grouped }, 200, {
    'content-disposition': 'attachment; filename="hesabyar-server-backup.json"',
  });
}

async function handleReset(request, env, tenant) {
  const body = await request.json().catch(() => ({}));
  if (body.confirm !== 'DELETE') return fail(400, 'confirm_required', 'تأیید لازم است.');
  await env.DB.prepare('DELETE FROM records WHERE tenant_id = ?1').bind(tenant.id).run();
  await audit(env, 'reset', 'tenant', tenant.id, request);
  return json({ ok: true });
}

async function handleTenantChat(request, env, tenant) {
  if (!tenant.features?.aiChat) {
    return fail(403, 'feature_locked', 'دستیار هوشمند در پلن فعلی شما فعال نیست. برای استفاده پلن خود را به «هوشمند (VIP)» ارتقا دهید.');
  }
  const limit = Number(tenant.features?.aiMonthlyLimit || 0);
  if (tenant.id !== 'default' && limit > 0) {
    const ym = currentYm();
    const used = tenant.aiUsed || 0;
    if (used >= limit) {
      return fail(429, 'ai_quota_exceeded', `سقف ${limit} پیام ماهانه دستیار هوشمند در پلن شما تکمیل شده است.`);
    }
    await env.DB.prepare(
      `UPDATE tenants
       SET ai_used = CASE WHEN ai_month = ?2 THEN ai_used + 1 ELSE 1 END,
           ai_month = ?2
       WHERE id = ?1`,
    ).bind(tenant.id, ym).run();
  }
  return handleChat(request, env);
}

/* ---------------------------- shop (public) ------------------------------- */

async function resolveShopTenant(env, slugParam) {
  const slug = cleanSlug(slugParam);
  if (!slug) return { tenant: defaultOwnerTenant(), error: null };
  const row = await env.DB.prepare('SELECT * FROM tenants WHERE slug = ?1 OR username = ?1 LIMIT 1').bind(slug).first();
  if (!row) return { tenant: null, error: fail(404, 'shop_not_found', 'فروشگاه مورد نظر یافت نشد.') };
  const tenant = serializeTenant(row);
  if (tenant.status !== 'active' || tenant.expired) {
    return { tenant: null, error: fail(403, 'shop_inactive', 'این فروشگاه در حال حاضر غیرفعال است.') };
  }
  if (!tenant.features.shop) {
    return { tenant: null, error: fail(403, 'shop_disabled', 'امکان فروشگاه آنلاین در پلن این مغازه فعال نیست.') };
  }
  return { tenant, error: null };
}

async function handleShopCatalog(env, url) {
  const { tenant, error } = await resolveShopTenant(env, url.searchParams.get('s'));
  if (error) return error;

  const { results } = await env.DB
    .prepare("SELECT id, type, data FROM records WHERE tenant_id = ?1 AND type IN ('product', 'settings') AND deleted = 0")
    .bind(tenant.id)
    .all();

  let shop = { name: tenant.shopName || 'فروشگاه', phone: tenant.phone || '', address: '' };
  const products = [];

  for (const row of results || []) {
    let data;
    try { data = JSON.parse(row.data); } catch { continue; }
    if (row.type === 'settings') {
      shop = {
        name: String(data.shop || shop.name),
        phone: String(data.phone || shop.phone),
        address: String(data.address || ''),
      };
      continue;
    }
    if (data.shopHidden) continue;
    products.push({
      id: clientKey(tenant.id, row.id),
      name: String(data.name || ''),
      sku: String(data.sku || ''),
      unit: String(data.unit || ''),
      price: Number(data.sell) || 0,
      stock: Number(data.stock) || 0,
    });
  }

  products.sort((a, b) => a.name.localeCompare(b.name, 'fa'));
  return json({ shop, products }, 200, { 'cache-control': 'no-store' });
}

async function handleShopOrder(request, env, url) {
  const now = Date.now();
  const rateKey = `shop_order:${clientIp(request)}`;
  const rate = await getRateState(env, rateKey, now);
  if (rate.count >= ORDER_LIMIT) {
    const retrySec = Math.max(1, Math.ceil((rate.resetAt - now) / 1000));
    return fail(429, 'rate_limited', 'تعداد سفارش‌های ثبت‌شده از حد مجاز گذشته است. کمی بعد دوباره تلاش کنید.', {
      'retry-after': String(retrySec),
    });
  }

  const body = await request.json().catch(() => ({}));
  const { tenant, error } = await resolveShopTenant(env, body.slug || url.searchParams.get('s'));
  if (error) return error;

  const name = String(body.name || '').trim().slice(0, 80);
  const phone = onlyDigits(body.phone).slice(0, 20);
  const rawItems = Array.isArray(body.items) ? body.items.slice(0, 50) : [];

  if (name.length < 2) return fail(400, 'bad_name', 'نام را کامل وارد کنید.');
  if (phone.replace(/\D/g, '').length < 8) return fail(400, 'bad_phone', 'شمارهٔ تماس معتبر نیست.');

  const qtyById = new Map();
  for (const it of rawItems) {
    const pid = String(it && it.id ? it.id : '').trim();
    const qty = Math.max(0, Math.round(Number(it && it.qty) || 0));
    if (!pid || qty <= 0) continue;
    qtyById.set(pid, Math.min(9999, (qtyById.get(pid) || 0) + qty));
  }

  const clientIds = [...qtyById.keys()];
  if (!clientIds.length) return fail(400, 'empty_cart', 'سبد سفارش خالی است.');

  const dbIds = clientIds.map((id) => dbKey(tenant.id, id));
  const placeholders = dbIds.map((_, i) => `?${i + 2}`).join(', ');
  const { results } = await env.DB
    .prepare(`SELECT id, type, data, rev FROM records WHERE tenant_id = ?1 AND deleted = 0
      AND (type = 'settings' OR (type = 'product' AND id IN (${placeholders})))`)
    .bind(tenant.id, ...dbIds)
    .all();

  const catalog = new Map();
  let shopSettings = {};
  for (const row of results || []) {
    try {
      const parsed = JSON.parse(row.data);
      if (row.type === 'settings') shopSettings = parsed;
      else catalog.set(clientKey(tenant.id, row.id), { dbId: row.id, data: parsed, rev: Number(row.rev) || 1 });
    } catch { /* رکورد خراب */ }
  }

  const reserve = shopSettings.shopReserveStock !== false;
  const lines = [];
  for (const [pid, qty] of qtyById.entries()) {
    const entry = catalog.get(pid);
    if (!entry || entry.data.shopHidden) {
      return fail(400, 'item_unavailable', 'برخی کالاهای انتخابی دیگر در فهرست فروشگاه نیستند.');
    }
    const product = entry.data;
    const available = Math.max(0, Math.floor(Number(product.stock) || 0));
    if (available <= 0) return fail(409, 'out_of_stock', `کالای «${product.name || ''}» در حال حاضر ناموجود است.`);
    if (qty > available) {
      return fail(409, 'insufficient_stock', `موجودی «${product.name || ''}» فقط ${available} ${product.unit || 'عدد'} است.`);
    }
    lines.push({
      productId: pid,
      desc: String(product.name || ''),
      unit: String(product.unit || ''),
      qty,
      price: Number(product.sell) || 0,
    });
  }
  if (!lines.length) return fail(400, 'empty_cart', 'کالاهای انتخابی معتبر نیستند.');

  const id = `order_${now.toString(36)}_${randomHex(4)}`;
  const orderNo = `S-${String(now).slice(-5)}${randomHex(1).toUpperCase()}`;
  const record = {
    id,
    no: orderNo,
    name,
    phone,
    address: String(body.address || '').slice(0, 400),
    note: String(body.note || '').slice(0, 400),
    payMethod: String(body.payMethod || 'هماهنگی تلفنی').slice(0, 40),
    items: lines,
    total: lines.reduce((sum, l) => sum + l.qty * l.price, 0),
    status: 'جدید',
    createdAt: now,
    source: 'سایت',
    stockTaken: reserve,
  };

  if (reserve) {
    const stockStatements = lines.map((line) => {
      const entry = catalog.get(line.productId);
      const updated = { ...entry.data, stock: Math.max(0, (Number(entry.data.stock) || 0) - line.qty) };
      return env.DB.prepare(
        `UPDATE records
         SET data = ?2,
             updated_at = CASE WHEN updated_at >= ?3 THEN updated_at + 1 ELSE ?3 END,
             synced_at = ?3,
             rev = rev + 1
         WHERE id = ?1 AND tenant_id = ?5 AND type = 'product' AND deleted = 0 AND rev = ?4`,
      ).bind(entry.dbId, JSON.stringify(updated), now, entry.rev, tenant.id);
    });

    const updateResults = await env.DB.batch(stockStatements);
    const allUpdated = (updateResults || []).every((r) => (Number(r?.meta?.changes) || 0) === 1);
    if (!allUpdated) {
      const rollback = [];
      (updateResults || []).forEach((r, idx) => {
        if ((Number(r?.meta?.changes) || 0) === 1) {
          const entry = catalog.get(lines[idx].productId);
          rollback.push(env.DB.prepare(
            `UPDATE records SET data = ?2, synced_at = ?3, rev = rev + 1
             WHERE id = ?1 AND tenant_id = ?4 AND type = 'product' AND deleted = 0`,
          ).bind(entry.dbId, JSON.stringify(entry.data), Date.now(), tenant.id));
        }
      });
      if (rollback.length) await env.DB.batch(rollback);
      return fail(409, 'stock_changed', 'موجودی برخی کالاها هم‌زمان تغییر کرد. لطفاً دوباره تلاش کنید.');
    }
  }

  await env.DB.prepare(
    `INSERT INTO records (id, tenant_id, type, data, updated_at, synced_at, deleted, rev)
     VALUES (?1, ?2, 'order', ?3, ?4, ?4, 0, 1)`,
  ).bind(dbKey(tenant.id, id), tenant.id, JSON.stringify(record), now).run();

  await hitRateLimit(env, rateKey, ORDER_WINDOW_MS, now);
  await audit(env, 'shop_order', 'order', `${tenant.id}:${id}`, request);

  return json({ ok: true, no: record.no, total: record.total, stockTaken: reserve });
}

/* ------------------------------ admin routes ------------------------------ */

async function handleAdminLogin(request, env) {
  const adminSecret = env.ADMIN_PASSWORD || env.APP_PASSWORD || '';
  if (!adminSecret || !env.AUTH_SECRET) {
    return fail(500, 'not_configured', 'متغیر ADMIN_PASSWORD (یا APP_PASSWORD) و AUTH_SECRET تنظیم نشده است.');
  }

  const now = Date.now();
  const key = `admin_login:${clientIp(request)}`;
  const rate = await getRateState(env, key, now);
  if (rate.count >= LOGIN_LIMIT) {
    return fail(429, 'rate_limited', 'تعداد تلاش‌های ناموفق زیاد است. چند دقیقه بعد دوباره امتحان کنید.');
  }

  const body = await request.json().catch(() => ({}));
  if (!safeEqual(String(body.password || ''), String(adminSecret))) {
    await hitRateLimit(env, key, LOGIN_WINDOW_MS, now);
    await audit(env, 'admin_login_failed', null, null, request);
    await new Promise((r) => setTimeout(r, 400));
    return fail(401, 'bad_password', 'رمز ورود مدیریت نادرست است.');
  }

  await clearRateLimit(env, key);
  await audit(env, 'admin_login', null, null, request);
  return json(await issueToken(env, { sub: 'admin', role: 'admin' }));
}

async function handleAdminOverview(env) {
  const { results: tenantRows } = await env.DB.prepare('SELECT * FROM tenants ORDER BY created_at DESC').all();
  const { results: reqRows } = await env.DB.prepare('SELECT * FROM panel_requests ORDER BY created_at DESC LIMIT 200').all();
  const { results: payRows } = await env.DB.prepare('SELECT * FROM payments ORDER BY created_at DESC LIMIT 100').all();
  const tenants = (tenantRows || []).map(serializeTenant);
  const tenantById = Object.fromEntries(tenants.map((t) => [t.id, t]));
  const requests = (reqRows || []).map((r) => ({
    id: r.id, name: r.name, shopName: r.shop_name, phone: r.phone,
    email: r.email, plan: r.plan, note: r.note, status: r.status, createdAt: r.created_at,
  }));
  const payments = (payRows || []).map((p) => ({
    id: p.id,
    tenantId: p.tenant_id,
    shopName: tenantById[p.tenant_id]?.shopName || p.tenant_id,
    username: tenantById[p.tenant_id]?.username || '',
    plan: p.plan,
    planName: PLANS[p.plan]?.name || p.plan,
    period: p.period,
    amount: Number(p.amount) || 0,
    status: p.status,
    refId: p.ref_id || '',
    cardPan: p.card_pan || '',
    createdAt: Number(p.created_at) || 0,
    paidAt: Number(p.paid_at) || 0,
  }));

  return json({
    stats: {
      totalTenants: tenants.length,
      activeTenants: tenants.filter((t) => t.status === 'active' && !t.expired).length,
      trialTenants: tenants.filter((t) => t.plan === 'trial' && !t.expired).length,
      expiredTenants: tenants.filter((t) => t.expired).length,
      newRequests: requests.filter((r) => r.status === 'new').length,
      paidRevenue: payments.filter((p) => p.status === 'paid').reduce((s, p) => s + p.amount, 0),
    },
    tenants,
    requests,
    payments,
    plans: PLAN_LIST,
    featureLabels: FEATURE_LABELS,
    emailStatus: emailProviderStatus(env),
    paymentStatus: paymentGatewayStatus(env),
  });
}

async function handleAdminCreateTenant(request, env) {
  const body = await request.json().catch(() => ({}));
  const name = String(body.name || '').trim().slice(0, 80);
  const shopName = String(body.shopName || '').trim().slice(0, 80);
  const username = cleanUsername(body.username);
  const password = String(body.password || '');
  const email = cleanEmail(body.email).slice(0, 120);
  const phone = onlyDigits(body.phone).slice(0, 20);
  const plan = PLANS[body.plan] ? body.plan : 'pro';
  const durationDays = Number(body.durationDays ?? PLANS[plan].durationDays);
  const features = body.features && typeof body.features === 'object' ? body.features : {};

  if (name.length < 2) return fail(400, 'bad_name', 'نام کاربر را وارد کنید.');
  if (shopName.length < 2) return fail(400, 'bad_shop', 'نام مغازه را وارد کنید.');
  if (!/^[a-z0-9_.-]{3,30}$/.test(username) || RESERVED_USERNAMES.has(username)) {
    return fail(400, 'bad_username', 'نام کاربری نامعتبر است (حروف و عدد انگلیسی، ۳ تا ۳۰ کاراکتر).');
  }
  if (password.length < 6) return fail(400, 'bad_password', 'رمز عبور حداقل ۶ کاراکتر باشد.');

  if (await usernameTaken(env, username)) return fail(409, 'username_taken', 'این نام کاربری قبلاً استفاده شده است.');

  const now = Date.now();
  const id = `t_${now.toString(36)}_${randomHex(3)}`;
  const slug = await generateUniqueSlug(env, body.slug || username);
  const passwordHash = await hashPassword(password);
  const expiresAt = durationDays > 0 ? now + durationDays * 24 * 60 * 60 * 1000 : 0;

  await env.DB.prepare(
    `INSERT INTO tenants
     (id, username, password_hash, name, shop_name, email, phone, email_verified, slug, plan, features, status, expires_at, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1, ?8, ?9, ?10, 'active', ?11, ?12)`,
  ).bind(id, username, passwordHash, name, shopName, email, phone, slug, plan, JSON.stringify(features), expiresAt, now).run();

  await seedTenantSettings(env, id, { shopName, name, phone });

  if (body.requestId) {
    await env.DB.prepare("UPDATE panel_requests SET status = 'approved' WHERE id = ?1")
      .bind(String(body.requestId)).run();
  }
  await audit(env, 'admin_create_tenant', 'tenant', id, request);

  const created = await env.DB.prepare('SELECT * FROM tenants WHERE id = ?1').bind(id).first();
  return json({ ok: true, tenant: serializeTenant(created) }, 201);
}

async function handleAdminUpdateTenant(request, env, id) {
  const existing = await env.DB.prepare('SELECT * FROM tenants WHERE id = ?1').bind(id).first();
  if (!existing) return fail(404, 'not_found', 'کاربر یافت نشد.');

  const body = await request.json().catch(() => ({}));
  const name = body.name !== undefined ? String(body.name).trim().slice(0, 80) : existing.name;
  const shopName = body.shopName !== undefined ? String(body.shopName).trim().slice(0, 80) : existing.shop_name;
  const email = body.email !== undefined ? cleanEmail(body.email).slice(0, 120) : existing.email;
  const phone = body.phone !== undefined ? onlyDigits(body.phone).slice(0, 20) : existing.phone;
  const plan = body.plan && PLANS[body.plan] ? body.plan : existing.plan;
  const status = body.status === 'suspended' ? 'suspended' : (body.status === 'active' ? 'active' : existing.status);
  const features = body.features !== undefined
    ? JSON.stringify(body.features && typeof body.features === 'object' ? body.features : {})
    : existing.features;

  let expiresAt = Number(existing.expires_at) || 0;
  if (body.unlimited === true) {
    expiresAt = 0;
  } else if (Number(body.addDays) > 0) {
    const base = Math.max(Date.now(), expiresAt);
    expiresAt = base + Number(body.addDays) * 24 * 60 * 60 * 1000;
  } else if (body.expiresAt !== undefined) {
    expiresAt = Math.max(0, Number(body.expiresAt) || 0);
  }

  let passwordHash = existing.password_hash;
  if (body.password && String(body.password).length >= 6) {
    passwordHash = await hashPassword(String(body.password));
  }

  await env.DB.prepare(
    `UPDATE tenants
     SET name = ?2, shop_name = ?3, email = ?4, phone = ?5, plan = ?6,
         features = ?7, status = ?8, expires_at = ?9, password_hash = ?10
     WHERE id = ?1`,
  ).bind(id, name, shopName, email, phone, plan, features, status, expiresAt, passwordHash).run();

  await audit(env, 'admin_update_tenant', 'tenant', id, request);
  const fresh = await env.DB.prepare('SELECT * FROM tenants WHERE id = ?1').bind(id).first();
  return json({ ok: true, tenant: serializeTenant(fresh) });
}

async function handleAdminDeleteTenant(request, env, id) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM records WHERE tenant_id = ?1').bind(id),
    env.DB.prepare('DELETE FROM staff WHERE tenant_id = ?1').bind(id),
    env.DB.prepare('DELETE FROM payments WHERE tenant_id = ?1').bind(id),
    env.DB.prepare('DELETE FROM tenants WHERE id = ?1').bind(id),
  ]);
  await audit(env, 'admin_delete_tenant', 'tenant', id, request);
  return json({ ok: true });
}

/* --------------------- همکاران فروشگاه (صندوقدار/انباردار) --------------------- */

const canManageStaff = (actor) => actor && (actor.kind === 'owner' || actor.role === 'manager');

async function handleStaffList(env, tenant, actor) {
  if (!canManageStaff(actor)) return fail(403, 'forbidden', 'فقط مالک یا مدیر فروشگاه به بخش همکاران دسترسی دارد.');
  const { results } = await env.DB.prepare(
    'SELECT id, username, name, role, active, created_at FROM staff WHERE tenant_id = ?1 ORDER BY created_at DESC',
  ).bind(tenant.id).all();
  return json({
    staff: (results || []).map((r) => ({
      id: r.id, username: r.username, name: r.name, role: r.role, active: !!r.active, createdAt: r.created_at,
    })),
    maxStaff: Number(tenant.features?.maxStaff ?? 10),
  });
}

async function handleStaffCreate(request, env, tenant, actor) {
  if (!canManageStaff(actor)) return fail(403, 'forbidden', 'فقط مالک یا مدیر فروشگاه می‌تواند کاربر جدید بسازد.');
  const body = await request.json().catch(() => ({}));
  const name = String(body.name || '').trim().slice(0, 60);
  const username = cleanUsername(body.username);
  const password = String(body.password || '');
  const role = STAFF_ROLES.has(body.role) ? body.role : 'cashier';

  if (name.length < 2) return fail(400, 'bad_name', 'نام همکار را وارد کنید.');
  if (!/^[a-z0-9_.-]{3,30}$/.test(username) || RESERVED_USERNAMES.has(username)) {
    return fail(400, 'bad_username', 'نام کاربری باید ۳ تا ۳۰ کاراکتر انگلیسی باشد.');
  }
  if (password.length < 6) return fail(400, 'bad_password', 'رمز عبور حداقل ۶ کاراکتر باشد.');

  const maxStaff = Number(tenant.features?.maxStaff ?? 10);
  const cntRow = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM staff WHERE tenant_id = ?1').bind(tenant.id).first();
  if (maxStaff > 0 && Number(cntRow?.cnt || 0) >= maxStaff) {
    return fail(403, 'staff_limit', `سقف ${maxStaff} همکار در پلن فعلی شما تکمیل است. برای افزودن کاربر بیشتر پلن خود را ارتقا دهید.`);
  }
  if (await usernameTaken(env, username)) {
    return fail(409, 'username_taken', 'این نام کاربری قبلاً انتخاب شده است.');
  }

  const id = `st_${Date.now().toString(36)}_${randomHex(3)}`;
  const passwordHash = await hashPassword(password);
  await env.DB.prepare(
    'INSERT INTO staff (id, tenant_id, username, password_hash, name, role, active, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, ?7)',
  ).bind(id, tenant.id, username, passwordHash, name, role, Date.now()).run();

  await audit(env, 'staff_create', 'staff', id, request);
  return json({ ok: true, member: { id, username, name, role, active: true } }, 201);
}

async function handleStaffUpdate(request, env, tenant, actor, staffId) {
  if (!canManageStaff(actor)) return fail(403, 'forbidden', 'دسترسی مجاز نیست.');
  const existing = await env.DB.prepare('SELECT * FROM staff WHERE id = ?1 AND tenant_id = ?2').bind(staffId, tenant.id).first();
  if (!existing) return fail(404, 'not_found', 'کاربر یافت نشد.');

  const body = await request.json().catch(() => ({}));
  const name = body.name !== undefined ? String(body.name).trim().slice(0, 60) : existing.name;
  const role = body.role && STAFF_ROLES.has(body.role) ? body.role : existing.role;
  const active = body.active !== undefined ? (body.active ? 1 : 0) : existing.active;
  const passwordHash = body.password && String(body.password).length >= 6
    ? await hashPassword(String(body.password))
    : existing.password_hash;

  await env.DB.prepare(
    'UPDATE staff SET name = ?3, role = ?4, active = ?5, password_hash = ?6 WHERE id = ?1 AND tenant_id = ?2',
  ).bind(staffId, tenant.id, name, role, active, passwordHash).run();
  await audit(env, 'staff_update', 'staff', staffId, request);
  return json({ ok: true });
}

async function handleStaffDelete(request, env, tenant, actor, staffId) {
  if (!canManageStaff(actor)) return fail(403, 'forbidden', 'دسترسی مجاز نیست.');
  await env.DB.prepare('DELETE FROM staff WHERE id = ?1 AND tenant_id = ?2').bind(staffId, tenant.id).run();
  await audit(env, 'staff_delete', 'staff', staffId, request);
  return json({ ok: true });
}

/* --------------------- درگاه پرداخت آنلاین (زرین‌پال / زیبال) --------------------- */

function paymentResultHtml({ ok, title, message, refId }) {
  const color = ok ? '#0E9E68' : '#E04747';
  const badge = ok ? '✓' : '✕';
  return new Response(`<!doctype html>
<html lang="fa" dir="rtl"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${title} — حساب‌یار</title>
<style>body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:20px;background:#F5F6FB;font-family:Tahoma,sans-serif;color:#0E1526}
.box{width:min(440px,100%);background:#fff;border:1px solid #E5E8F1;border-radius:22px;padding:30px 24px;text-align:center;box-shadow:0 20px 44px -22px rgba(14,21,38,.25)}
.ic{width:60px;height:60px;border-radius:50%;margin:0 auto 14px;display:grid;place-items:center;font-size:28px;font-weight:bold;color:#fff;background:${color}}
.ref{margin:14px 0;padding:10px;border-radius:12px;background:#F5F6FB;font-family:monospace;font-size:15px}
a{display:inline-block;margin-top:16px;padding:12px 24px;border-radius:12px;background:#2B59FF;color:#fff;text-decoration:none;font-weight:bold}</style>
</head><body><div class="box"><div class="ic">${badge}</div><h2>${title}</h2><p style="color:#59637C;line-height:1.8">${message}</p>
${refId ? `<div class="ref">کد پیگیری: ${refId}</div>` : ''}
<a href="/app.html">ورود به پنل حساب‌یار</a></div></body></html>`, {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  });
}

async function handlePaymentStart(request, env, tenant, url) {
  if (tenant.id === 'default') {
    return fail(400, 'owner_account', 'حساب مالک اصلی نیاز به خرید اشتراک ندارد.');
  }
  const gw = paymentGatewayStatus(env);
  if (!gw.configured) {
    return fail(503, 'gateway_not_configured', 'درگاه پرداخت آنلاین هنوز روی سرور فعال نشده است.');
  }

  const body = await request.json().catch(() => ({}));
  const planKey = ['starter', 'pro', 'vip'].includes(body.plan) ? body.plan : 'pro';
  const period = body.period === 'yearly' ? 'yearly' : 'monthly';
  const planObj = PLANS[planKey];
  const amount = period === 'yearly' ? planObj.priceYearly : planObj.priceMonthly;
  if (!amount || amount <= 0) return fail(400, 'bad_plan', 'پلن انتخاب‌شده معتبر نیست.');

  const id = `pay_${Date.now().toString(36)}_${randomHex(4)}`;
  const callbackUrl = `${url.origin}/api/payment/callback?pid=${encodeURIComponent(id)}`;
  const description = `اشتراک ${period === 'yearly' ? 'سالانه' : 'ماهانه'} پلن ${planObj.name} حساب‌یار — ${tenant.shopName || tenant.username}`;

  const started = await requestGatewayPayment(env, {
    amountToman: amount,
    description,
    callbackUrl,
    email: tenant.email,
    mobile: tenant.phone,
    orderId: id,
  });

  await env.DB.prepare(
    `INSERT INTO payments (id, tenant_id, plan, period, amount, authority, status, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'pending', ?7)`,
  ).bind(id, tenant.id, planKey, period, amount, started.authority, Date.now()).run();

  await audit(env, 'payment_start', 'payment', id, request);
  return json({ ok: true, paymentId: id, payUrl: started.payUrl, gateway: started.gateway });
}

async function handlePaymentCallback(request, env, url) {
  const pid = url.searchParams.get('pid') || '';
  const authority = url.searchParams.get('Authority') || url.searchParams.get('trackId') || '';
  const statusParam = url.searchParams.get('Status') || '';
  const successParam = url.searchParams.get('success');

  const row = pid
    ? await env.DB.prepare('SELECT * FROM payments WHERE id = ?1').bind(pid).first()
    : (authority ? await env.DB.prepare('SELECT * FROM payments WHERE authority = ?1').bind(authority).first() : null);

  if (!row) {
    return paymentResultHtml({ ok: false, title: 'تراکنش یافت نشد', message: 'اطلاعات پرداخت در سیستم یافت نشد.' });
  }
  if (row.status === 'paid') {
    return paymentResultHtml({ ok: true, title: 'اشتراک شما فعال است', message: 'این پرداخت قبلاً تأیید شده و اشتراک شما فعال شده است.', refId: row.ref_id });
  }

  const cancelled = (statusParam && statusParam !== 'OK') || (successParam !== null && successParam !== '1');
  if (cancelled) {
    await env.DB.prepare("UPDATE payments SET status = 'failed' WHERE id = ?1").bind(row.id).run();
    return paymentResultHtml({ ok: false, title: 'پرداخت لغو شد', message: 'پرداخت توسط شما لغو شد یا تکمیل نشد. هیچ مبلغی از حساب شما کسر نشده است.' });
  }

  const verified = await verifyGatewayPayment(env, { authority: authority || row.authority, amountToman: row.amount });
  if (!verified.ok) {
    await env.DB.prepare("UPDATE payments SET status = 'failed' WHERE id = ?1").bind(row.id).run();
    return paymentResultHtml({ ok: false, title: 'پرداخت تأیید نشد', message: verified.message || 'تأیید تراکنش از سوی بانک ناموفق بود.' });
  }

  const days = row.period === 'yearly' ? 365 : 30;
  const now = Date.now();
  const tenantRow = await env.DB.prepare('SELECT expires_at FROM tenants WHERE id = ?1').bind(row.tenant_id).first();
  const base = Math.max(now, Number(tenantRow?.expires_at) || 0);
  const newExpires = base + days * 24 * 60 * 60 * 1000;

  await env.DB.batch([
    env.DB.prepare("UPDATE payments SET status = 'paid', ref_id = ?2, card_pan = ?3, paid_at = ?4 WHERE id = ?1")
      .bind(row.id, verified.refId, verified.cardPan, now),
    env.DB.prepare("UPDATE tenants SET plan = ?2, status = 'active', expires_at = ?3 WHERE id = ?1")
      .bind(row.tenant_id, row.plan, newExpires),
  ]);

  await audit(env, 'payment_paid', 'payment', `${row.tenant_id}:${row.id}`, request);
  const planName = PLANS[row.plan]?.name || row.plan;
  return paymentResultHtml({
    ok: true,
    title: 'پرداخت موفق — اشتراک فعال شد',
    message: `پلن «${planName}» به مدت ${days} روز روی پنل شما فعال شد. می‌توانید وارد برنامه شوید.`,
    refId: verified.refId,
  });
}

async function handleAdminUpdateRequest(request, env, id) {
  const body = await request.json().catch(() => ({}));
  const status = ['new', 'approved', 'rejected'].includes(body.status) ? body.status : 'approved';
  await env.DB.prepare('UPDATE panel_requests SET status = ?2 WHERE id = ?1').bind(id, status).run();
  return json({ ok: true });
}

/* ------------------------------ entrypoint -------------------------------- */

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/?/, '').replace(/\/$/, '');
  const method = request.method.toUpperCase();

  if (method === 'OPTIONS') return new Response(null, { status: 204 });
  if (!env.DB) return fail(500, 'no_database', 'اتصال D1 (بایندینگ DB) تنظیم نشده است.');

  try {
    await ensureSchema(env);

    // مسیرهای عمومی
    if (path === 'plans' && method === 'GET') {
      return json({
        plans: PLAN_LIST,
        featureLabels: FEATURE_LABELS,
        emailConfigured: emailProviderStatus(env).configured,
        paymentGateway: paymentGatewayStatus(env),
      });
    }
    if (path === 'payment/status' && method === 'GET') return json(paymentGatewayStatus(env));
    if (path === 'payment/callback' && method === 'GET') return await handlePaymentCallback(request, env, url);
    if (path === 'auth/login' && method === 'POST') return await handleLogin(request, env);
    if (path === 'auth/register/send-code' && method === 'POST') return await handleSendOtp(request, env);
    if (path === 'auth/register/verify' && method === 'POST') return await handleVerifyOtp(request, env);
    if (path === 'request-panel' && method === 'POST') return await handlePanelRequest(request, env);
    if (path === 'shop/catalog' && method === 'GET') return await handleShopCatalog(env, url);
    if (path === 'shop/order' && method === 'POST') return await handleShopOrder(request, env, url);

    // مسیرهای پنل مدیریت (Admin)
    if (path === 'admin/login' && method === 'POST') return await handleAdminLogin(request, env);
    if (path === 'admin' || path.startsWith('admin/')) {
      if (!env.AUTH_SECRET) return fail(500, 'not_configured', 'متغیر AUTH_SECRET تنظیم نشده است.');
      const adminSession = await verifyToken(env, bearer(request));
      if (!adminSession || adminSession.role !== 'admin') {
        return fail(401, 'admin_unauthorized', 'نشست مدیریت معتبر نیست. دوباره وارد شوید.');
      }
      if (path === 'admin/overview' && method === 'GET') return await handleAdminOverview(env);
      if (path === 'admin/tenants' && method === 'POST') return await handleAdminCreateTenant(request, env);
      const tenantMatch = path.match(/^admin\/tenants\/([^/]+)$/);
      if (tenantMatch && method === 'PUT') return await handleAdminUpdateTenant(request, env, tenantMatch[1]);
      if (tenantMatch && method === 'DELETE') return await handleAdminDeleteTenant(request, env, tenantMatch[1]);
      const reqMatch = path.match(/^admin\/requests\/([^/]+)$/);
      if (reqMatch && method === 'PUT') return await handleAdminUpdateRequest(request, env, reqMatch[1]);
      if (reqMatch && method === 'DELETE') {
        await env.DB.prepare('DELETE FROM panel_requests WHERE id = ?1').bind(reqMatch[1]).run();
        return json({ ok: true });
      }
      return fail(404, 'not_found', 'مسیر مدیریت یافت نشد.');
    }

    // از اینجا به بعد همه مسیرها نیاز به توکن کاربر/مستأجر دارند
    if (!env.AUTH_SECRET) {
      return fail(500, 'not_configured', 'متغیر AUTH_SECRET تنظیم نشده است.');
    }
    const session = await verifyToken(env, bearer(request));
    if (!session || session.role === 'admin') {
      return fail(401, 'unauthorized', 'نشست معتبر نیست. دوباره وارد شوید.');
    }

    const { tenant, actor, error } = await resolveSessionTenant(env, session);
    if (error) return error;

    if (path === 'auth/session' && method === 'GET') {
      return json({ ok: true, expiresAt: session.exp, tenant, actor });
    }
    if (path === 'state' && method === 'GET') return await handleState(env, tenant, url);
    if (path === 'sync' && method === 'POST') return await handleSync(request, env, tenant, actor);
    if (path === 'export' && method === 'GET') {
      if (actor.kind === 'staff' && actor.role !== 'manager') return fail(403, 'forbidden', 'دسترسی به خروجی کامل مجاز نیست.');
      return await handleExport(env, tenant);
    }
    if (path === 'reset' && method === 'POST') {
      if (actor.kind === 'staff') return fail(403, 'forbidden', 'فقط مالک پنل می‌تواند داده‌ها را پاک کند.');
      return await handleReset(request, env, tenant);
    }
    if (path === 'chat' && method === 'POST') return await handleTenantChat(request, env, tenant);

    // مدیریت همکاران فروشگاه (صندوقدار/انباردار/مدیر)
    if (path === 'staff' && method === 'GET') return await handleStaffList(env, tenant, actor);
    if (path === 'staff' && method === 'POST') return await handleStaffCreate(request, env, tenant, actor);
    const staffMatch = path.match(/^staff\/([^/]+)$/);
    if (staffMatch && method === 'PUT') return await handleStaffUpdate(request, env, tenant, actor, staffMatch[1]);
    if (staffMatch && method === 'DELETE') return await handleStaffDelete(request, env, tenant, actor, staffMatch[1]);

    // شروع پرداخت آنلاین اشتراک (زرین‌پال / زیبال)
    if (path === 'payment/start' && method === 'POST') return await handlePaymentStart(request, env, tenant, url);

    return fail(404, 'not_found', 'مسیر یافت نشد.');
  } catch (err) {
    return fail(500, 'server_error', String(err && err.message ? err.message : err));
  }
}
