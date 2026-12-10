/**
 * =============================================================================
 *  حساب‌یار | API سمت سرور — Cloudflare Workers / Pages Functions + D1
 * =============================================================================
 *  مسیرها:
 *    POST /api/auth/login    { password }            -> { token, expiresAt }
 *    GET  /api/auth/session                          -> { ok, expiresAt }
 *    GET  /api/state?since=<ms>                      -> { serverTime, records[] }
 *    POST /api/sync          { since, ops[] }        -> { serverTime, records[], applied }
 *    GET  /api/export                                -> خروجی کامل JSON
 *    POST /api/reset         { confirm: "DELETE" }   -> خالی کردن دیتابیس
 *    GET  /api/shop/catalog                          -> فهرست عمومی کالاها
 *    POST /api/shop/order                            -> ثبت سفارش عمومی با کنترل موجودی
 *    POST /api/chat                                  -> پروکسی دستیار هوشمند
 * =============================================================================
 */

import { handleChat } from './chat.js';

const TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 30; // ۳۰ روز
const MAX_OPS_PER_SYNC = 500;
const MAX_CLOCK_AHEAD_MS = 60_000; // حداکثر ۱ دقیقه جلوتر بودن ساعت کلاینت پذیرفته می‌شود
const LOGIN_LIMIT = 10;
const LOGIN_WINDOW_MS = 15 * 60 * 1000; // ۱۵ دقیقه
const ORDER_LIMIT = 12;
const ORDER_WINDOW_MS = 15 * 60 * 1000; // ۱۵ دقیقه
const ALLOWED_TYPES = new Set([
  'settings', 'account', 'contact', 'product',
  'invoice', 'txn', 'cheque', 'budget', 'doc', 'order',
]);

/** کش وضعیت مایگریشن خودکار به ازای هر نمونه D1 */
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

/** بازگرداندن padding به base64url تا atob همیشه کار کند */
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

/** مقایسه امن دو رشته (جلوگیری از timing attack) */
function safeEqual(a = '', b = '') {
  const x = enc.encode(a), y = enc.encode(b);
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}

async function issueToken(env) {
  const now = Date.now();
  const expiresAt = now + TOKEN_TTL_MS;
  const payload = b64url(enc.encode(JSON.stringify({
    sub: 'shop',
    iat: now,
    exp: expiresAt,
  })));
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

function randomHex(bytes = 4) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * ارتقای خودکار و بی‌خطر دیتابیس‌های موجود به اسکیمای نسخه ۲:
 * - افزودن ستون synced_at برای کرسر همگام‌سازی مستقل از ساعت کلاینت
 * - ساخت جدول rate_limits برای محدودسازی تلاش‌های ورود و سفارش
 */
async function ensureSchema(env) {
  if (!env.DB || migratedDbs.has(env.DB)) return;
  try {
    await env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS rate_limits (
        key      TEXT    PRIMARY KEY,
        count    INTEGER NOT NULL DEFAULT 0,
        reset_at INTEGER NOT NULL
      )`,
    ).run();

    const { results } = await env.DB.prepare('PRAGMA table_info(records)').all();
    const hasSyncedAt = (results || []).some((col) => col.name === 'synced_at');
    if (!hasSyncedAt) {
      await env.DB.prepare('ALTER TABLE records ADD COLUMN synced_at INTEGER NOT NULL DEFAULT 0').run();
      await env.DB.prepare('UPDATE records SET synced_at = updated_at WHERE synced_at = 0').run();
      await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_records_synced ON records (synced_at)').run();
    }
    migratedDbs.add(env.DB);
  } catch {
    // اگر در محیط تست یا دیتابیس محدود PRAGMA پشتیبانی نشود، درخواست را نمی‌اندازیم
  }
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
  } catch { /* دفترچه رویداد نباید درخواست را زمین بزند */ }
}

const rowToRecord = (r) => ({
  id: r.id,
  type: r.type,
  data: r.deleted ? null : JSON.parse(r.data),
  updatedAt: r.updated_at,
  syncedAt: r.synced_at || r.updated_at,
  deleted: !!r.deleted,
  rev: r.rev,
});

async function changesSince(env, since) {
  const { results } = await env.DB
    .prepare('SELECT * FROM records WHERE synced_at > ? ORDER BY synced_at ASC LIMIT 50000')
    .bind(Number(since) || 0)
    .all();
  return (results || []).map(rowToRecord);
}

/* ------------------------------- routes ----------------------------------- */

async function handleLogin(request, env) {
  if (!env.APP_PASSWORD || !env.AUTH_SECRET) {
    return fail(500, 'not_configured', 'APP_PASSWORD یا AUTH_SECRET تنظیم نشده است.');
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
  if (!safeEqual(String(body.password || ''), String(env.APP_PASSWORD))) {
    await hitRateLimit(env, key, LOGIN_WINDOW_MS, now);
    await audit(env, 'login_failed', null, null, request);
    await new Promise((r) => setTimeout(r, 400));
    return fail(401, 'bad_password', 'رمز عبور نادرست است.');
  }

  await clearRateLimit(env, key);
  await audit(env, 'login', null, null, request);
  return json(await issueToken(env));
}

async function handleState(request, env, url) {
  const since = Number(url.searchParams.get('since') || 0);
  return json({ serverTime: Date.now(), records: await changesSince(env, since) });
}

/**
 * همگام‌سازی دوطرفه.
 * - حل تعارض: Last-Write-Wins بر اساس updated_at (با محدودسازی جلو بودن ساعت کلاینت).
 * - کرسر همگام‌سازی: synced_at که همیشه با ساعت سرور نوشته می‌شود تا اختلاف ساعت
 *   دستگاه‌ها باعث جا افتادن تغییرات در دستگاه‌های دیگر نشود.
 */
async function handleSync(request, env) {
  const body = await request.json().catch(() => ({}));
  const ops = Array.isArray(body.ops) ? body.ops : [];
  if (ops.length > MAX_OPS_PER_SYNC) {
    return fail(413, 'too_many_ops', `حداکثر ${MAX_OPS_PER_SYNC} تغییر در هر درخواست.`);
  }

  const now = Date.now();
  const statements = [];

  for (const op of ops) {
    if (!op || typeof op.id !== 'string' || !ALLOWED_TYPES.has(op.type)) continue;
    // جلوگیری از قفل شدن رکوردها توسط دستگاهی که ساعتش جلوتر از واقعیت است
    const rawTs = Number(op.updatedAt);
    const updatedAt = Number.isFinite(rawTs) && rawTs > 0
      ? Math.min(rawTs, now + MAX_CLOCK_AHEAD_MS)
      : now;

    if (op.deleted) {
      statements.push(env.DB.prepare(
        `INSERT INTO records (id, type, data, updated_at, synced_at, deleted, rev)
         VALUES (?1, ?2, '{}', ?3, ?4, 1, 1)
         ON CONFLICT(id) DO UPDATE SET
           data = '{}', deleted = 1, updated_at = ?3, synced_at = ?4, rev = rev + 1
         WHERE records.updated_at <= ?3`,
      ).bind(op.id, op.type, updatedAt, now));
    } else {
      const payload = JSON.stringify(op.data ?? {});
      if (payload.length > 200_000) continue; // محافظت از رکوردهای غیرعادی
      statements.push(env.DB.prepare(
        `INSERT INTO records (id, type, data, updated_at, synced_at, deleted, rev)
         VALUES (?1, ?2, ?3, ?4, ?5, 0, 1)
         ON CONFLICT(id) DO UPDATE SET
           type = ?2, data = ?3, deleted = 0, updated_at = ?4, synced_at = ?5, rev = rev + 1
         WHERE records.updated_at <= ?4`,
      ).bind(op.id, op.type, payload, updatedAt, now));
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
    records: await changesSince(env, Number(body.since) || 0),
  });
}

async function handleExport(env) {
  const { results } = await env.DB
    .prepare('SELECT * FROM records WHERE deleted = 0 ORDER BY type, updated_at')
    .all();
  const grouped = {};
  for (const row of results || []) {
    (grouped[row.type] ||= []).push(JSON.parse(row.data));
  }
  return json({ exportedAt: Date.now(), version: 2, appVersion: '2.0.1-beta', data: grouped }, 200, {
    'content-disposition': 'attachment; filename="hesabyar-server-backup.json"',
  });
}

async function handleReset(request, env) {
  const body = await request.json().catch(() => ({}));
  if (body.confirm !== 'DELETE') return fail(400, 'confirm_required', 'تأیید لازم است.');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM records'),
    env.DB.prepare('DELETE FROM audit_log'),
  ]);
  await audit(env, 'reset', null, null, request);
  return json({ ok: true });
}

/* ---------------------------- shop (public) ------------------------------- */

const onlyDigits = (v) => String(v ?? '').replace(/[^\d+]/g, '');

/** فهرست عمومی کالاها برای صفحهٔ ویترین (بدون قیمت خرید و بدون دادهٔ مالی) */
async function handleShopCatalog(env) {
  const { results } = await env.DB
    .prepare("SELECT type, data FROM records WHERE type IN ('product', 'settings') AND deleted = 0")
    .all();

  let shop = { name: 'فروشگاه', phone: '', address: '' };
  const products = [];

  for (const row of results || []) {
    let data;
    try { data = JSON.parse(row.data); } catch { continue; }
    if (row.type === 'settings') {
      shop = {
        name: String(data.shop || shop.name),
        phone: String(data.phone || ''),
        address: String(data.address || ''),
      };
      continue;
    }
    if (data.shopHidden) continue;
    products.push({
      id: String(data.id || ''),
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

/** ثبت سفارش مشتری از ویترین؛ قیمت‌ها و موجودی همیشه سمت سرور اعتبارسنجی می‌شوند */
async function handleShopOrder(request, env) {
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
  const name = String(body.name || '').trim().slice(0, 80);
  const phone = onlyDigits(body.phone).slice(0, 20);
  const rawItems = Array.isArray(body.items) ? body.items.slice(0, 50) : [];

  if (name.length < 2) return fail(400, 'bad_name', 'نام را کامل وارد کنید.');
  if (phone.replace(/\D/g, '').length < 8) return fail(400, 'bad_phone', 'شمارهٔ تماس معتبر نیست.');

  // تجمیع ردیف‌های دارای شناسهٔ یکسان تا دور زدن موجودی با تکرار کالا ممکن نباشد
  const qtyById = new Map();
  for (const it of rawItems) {
    const pid = String(it && it.id ? it.id : '').trim();
    const qty = Math.max(0, Math.round(Number(it && it.qty) || 0));
    if (!pid || qty <= 0) continue;
    qtyById.set(pid, Math.min(9999, (qtyById.get(pid) || 0) + qty));
  }

  const ids = [...qtyById.keys()];
  if (!ids.length) return fail(400, 'empty_cart', 'سبد سفارش خالی است.');

  const placeholders = ids.map((_, i) => `?${i + 1}`).join(', ');
  const { results } = await env.DB
    .prepare(`SELECT id, type, data, rev FROM records WHERE deleted = 0
      AND (type = 'settings' OR (type = 'product' AND id IN (${placeholders})))`)
    .bind(...ids)
    .all();

  const catalog = new Map();
  let shopSettings = {};
  for (const row of results || []) {
    try {
      const parsed = JSON.parse(row.data);
      if (row.type === 'settings') shopSettings = parsed;
      else catalog.set(String(parsed.id || row.id), { data: parsed, rev: Number(row.rev) || 1 });
    } catch { /* رکورد خراب */ }
  }

  // پیش‌فرض: موجودی همان لحظهٔ ثبت سفارش کم می‌شود
  const reserve = shopSettings.shopReserveStock !== false;

  const lines = [];
  for (const [pid, qty] of qtyById.entries()) {
    const entry = catalog.get(pid);
    if (!entry || entry.data.shopHidden) {
      return fail(400, 'item_unavailable', 'برخی کالاهای انتخابی دیگر در فهرست فروشگاه نیستند.');
    }
    const product = entry.data;
    const available = Math.max(0, Math.floor(Number(product.stock) || 0));
    if (available <= 0) {
      return fail(409, 'out_of_stock', `کالای «${product.name || ''}» در حال حاضر ناموجود است.`);
    }
    if (qty > available) {
      return fail(409, 'insufficient_stock', `موجودی «${product.name || ''}» فقط ${available} ${product.unit || 'عدد'} است.`);
    }
    lines.push({
      productId: String(product.id || pid),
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

  // کسر خوش‌بینانهٔ موجودی با بررسی rev برای جلوگیری از فروش هم‌زمان بیش از موجودی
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
         WHERE id = ?1 AND type = 'product' AND deleted = 0 AND rev = ?4`,
      ).bind(line.productId, JSON.stringify(updated), now, entry.rev);
    });

    const updateResults = await env.DB.batch(stockStatements);
    const allUpdated = (updateResults || []).every((r) => (Number(r?.meta?.changes) || 0) === 1);
    if (!allUpdated) {
      // برگرداندن کالاهایی که در این درخواست کم شده بودند
      const rollback = [];
      (updateResults || []).forEach((r, idx) => {
        if ((Number(r?.meta?.changes) || 0) === 1) {
          const line = lines[idx];
          const entry = catalog.get(line.productId);
          rollback.push(env.DB.prepare(
            `UPDATE records SET data = ?2, synced_at = ?3, rev = rev + 1
             WHERE id = ?1 AND type = 'product' AND deleted = 0`,
          ).bind(line.productId, JSON.stringify(entry.data), Date.now()));
        }
      });
      if (rollback.length) await env.DB.batch(rollback);
      return fail(409, 'stock_changed', 'موجودی برخی کالاها هم‌زمان تغییر کرد. لطفاً دوباره تلاش کنید.');
    }
  }

  await env.DB.prepare(
    `INSERT INTO records (id, type, data, updated_at, synced_at, deleted, rev)
     VALUES (?1, 'order', ?2, ?3, ?3, 0, 1)`,
  ).bind(id, JSON.stringify(record), now).run();

  await hitRateLimit(env, rateKey, ORDER_WINDOW_MS, now);
  await audit(env, 'shop_order', 'order', id, request);

  return json({ ok: true, no: record.no, total: record.total, stockTaken: reserve });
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

    if (path === 'auth/login' && method === 'POST') return await handleLogin(request, env);

    // مسیرهای عمومی ویترین فروشگاه (بدون نیاز به ورود)
    if (path === 'shop/catalog' && method === 'GET') return await handleShopCatalog(env);
    if (path === 'shop/order' && method === 'POST') return await handleShopOrder(request, env);

    // از اینجا به بعد همه مسیرها نیاز به توکن معتبر دارند
    if (!env.AUTH_SECRET) {
      return fail(500, 'not_configured', 'متغیر AUTH_SECRET تنظیم نشده است.');
    }
    const session = await verifyToken(env, bearer(request));
    if (!session) return fail(401, 'unauthorized', 'نشست معتبر نیست. دوباره وارد شوید.');

    if (path === 'auth/session' && method === 'GET') return json({ ok: true, expiresAt: session.exp });
    if (path === 'state' && method === 'GET') return await handleState(request, env, url);
    if (path === 'sync' && method === 'POST') return await handleSync(request, env);
    if (path === 'export' && method === 'GET') return await handleExport(env);
    if (path === 'reset' && method === 'POST') return await handleReset(request, env);
    if (path === 'chat' && method === 'POST') return await handleChat(request, env);

    return fail(404, 'not_found', 'مسیر یافت نشد.');
  } catch (err) {
    return fail(500, 'server_error', String(err && err.message ? err.message : err));
  }
}
