import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

import {
  accountBalance,
  accountSummary,
  breakdownByCategory,
  canActor,
  contactBalance,
  distributeShippingCost,
  formatCardNumber,
  formatWhatsappUrl,
  installmentStatusOf,
  invoiceBalance,
  invoiceShareText,
  invoiceStatus,
  invoiceTotal,
  isLedgerExpense,
  monthExpense,
  monthIncome,
  monthSalesProfit,
  payable,
  productKardex,
  productPriceForTier,
  receivable,
  tsToLocalIso,
} from '../public/js/core.js';
import { buildXlsx, parseXlsx } from '../public/js/xlsx.js';
import { onRequest } from '../src/api.js';
import { handleChat } from '../src/chat.js';

/* --------------------------- کمکی ساخت Mock D1 --------------------------- */

function createD1Mock(sqlInit) {
  const sqlite = new DatabaseSync(':memory:');
  if (sqlInit) sqlite.exec(sqlInit);

  return {
    sqlite,
    prepare(sql) {
      let params = [];
      const stmtObj = {
        bind(...args) {
          params = args;
          return stmtObj;
        },
        async all() {
          const stmt = sqlite.prepare(sql);
          const results = stmt.all(...params);
          return { results, meta: { changes: 0 } };
        },
        async first() {
          const stmt = sqlite.prepare(sql);
          return stmt.get(...params) || null;
        },
        async run() {
          const stmt = sqlite.prepare(sql);
          const info = stmt.run(...params);
          return { success: true, meta: { changes: Number(info.changes || 0) } };
        },
      };
      return stmtObj;
    },
    async batch(statements) {
      const out = [];
      sqlite.exec('BEGIN');
      try {
        for (const s of statements) out.push(await s.run());
        sqlite.exec('COMMIT');
        return out;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
  };
}

const makeReq = (path, { method = 'GET', body, token, ip = '1.2.3.4' } = {}) =>
  new Request(`https://hesabyar.test/api/${path}`, {
    method,
    headers: {
      'cf-connecting-ip': ip,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

/* ========================== ۱. تست‌های حسابداری core.js ========================== */

test('accountBalance ignores accrual transactions even when accountId is set', () => {
  const state = {
    accounts: [{ id: 'acc1', opening: 1000 }],
    txns: [
      { id: 't1', type: 'درآمد', amount: 500, accountId: 'acc1', accrual: false },
      { id: 't2', type: 'درآمد', amount: 900, accountId: 'acc1', accrual: true },
      { id: 't3', type: 'هزینه', amount: 200, accountId: 'acc1', accrual: false },
    ],
  };
  assert.equal(accountBalance('acc1', state), 1300);
});

test('monthSalesProfit subtracts sales returns (مرجوعی فروش)', () => {
  const state = {
    products: [{ id: 'p1', buy: 60, sell: 100 }],
    invoices: [
      { id: 'i1', kind: 'فروش', date: '2026-08-05', discount: 0, taxRate: 0, items: [{ productId: 'p1', qty: 10, price: 100, cost: 60 }] },
      { id: 'i2', kind: 'مرجوعی فروش', date: '2026-08-06', discount: 0, taxRate: 0, items: [{ productId: 'p1', qty: 3, price: 100, cost: 60 }] },
    ],
    txns: [],
  };
  // سود فروش = 10*(100-60) = 400؛ برگشت = 3*(100-60) = 120؛ خالص = 280
  assert.equal(monthSalesProfit(state, '1405-05'), 280);
});

test('receivable & payable stay consistent with contactBalance including advance settlements', () => {
  const state = {
    contacts: [
      { id: 'c1', name: 'رضایی' },
      { id: 'c2', name: 'احمدی' },
    ],
    invoices: [
      { id: 'i1', kind: 'فروش', contactId: 'c1', date: '2026-08-05', discount: 0, taxRate: 0, openingPaid: 0, items: [{ qty: 1, price: 1000 }] },
      { id: 'i2', kind: 'فروش', contactId: '', date: '2026-08-05', discount: 0, taxRate: 0, openingPaid: 0, items: [{ qty: 1, price: 250 }] },
    ],
    txns: [
      // علی‌الحساب ۳۰۰ از رضایی (مانده رضایی می‌شود ۷۰۰)
      { id: 't1', type: 'درآمد', amount: 300, contactId: 'c1', invoiceId: '', settle: true },
      // علی‌الحساب ۴۰۰ از احمدی بدون فاکتور (بستانکار می‌شود: بدهی ما = ۴۰۰)
      { id: 't2', type: 'درآمد', amount: 400, contactId: 'c2', invoiceId: '', settle: true },
    ],
  };

  assert.equal(contactBalance(state, 'c1'), 700);
  assert.equal(contactBalance(state, 'c2'), -400);
  // طلب کل = ۷۰۰ (رضایی) + ۲۵۰ (متفرقه) = ۹۵۰
  assert.equal(receivable(state), 950);
  // بدهی کل = ۴۰۰ (بستانکاری احمدی)
  assert.equal(payable(state), 400);
});

test('cheque settlement linked to invoice clears balance without double-counting income', () => {
  const inv = { id: 'i1', kind: 'فروش', date: '2026-08-05', discount: 0, taxRate: 0, openingPaid: 0, items: [{ qty: 2, price: 500 }] };
  const txns = [
    // ثبت خودکار نسیه/چک در زمان صدور فاکتور
    { id: 't_acc', date: '2026-08-05', type: 'درآمد', amount: 1000, accountId: '', invoiceId: 'i1', accrual: true },
    // پاس شدن چک با invoiceId و settle: true
    { id: 't_chk', date: '2026-08-10', type: 'درآمد', amount: 1000, accountId: 'acc1', invoiceId: 'i1', settle: true },
  ];
  const state = { accounts: [{ id: 'acc1', opening: 0 }], invoices: [inv], txns };

  assert.equal(invoiceTotal(inv), 1000);
  assert.equal(invoiceBalance(inv, txns), 0);
  assert.equal(monthIncome(state, '1405-05'), 1000); // فقط یک بار شمرده می‌شود!
  assert.equal(monthExpense(state, '1405-05'), 0);
  assert.equal(accountBalance('acc1', state), 1000);
});

test('tsToLocalIso formats timestamp in local timezone', () => {
  const localMidnight = new Date(2026, 7, 15, 0, 30, 0).getTime();
  assert.equal(tsToLocalIso(localMidnight), '2026-08-15');
});

test('formatCardNumber, accountSummary, and breakdownByCategory compute card and expense analytics accurately', () => {
  assert.equal(formatCardNumber('۶۰۳۷۹۹۱۸۱۲۳۴۵۶۷۸'), '6037-9918-1234-5678');

  const state = {
    accounts: [
      { id: 'melli', name: 'کارت بانک ملی من', bank: 'بانک ملی', opening: 1_000_000 },
      { id: 'mellat', name: 'کارت بانک ملت', bank: 'بانک ملت', opening: 500_000 },
    ],
    txns: [
      { id: 't1', type: 'هزینه', cat: 'حمل و نقل', amount: 200_000, accountId: 'melli' },
      { id: 't2', type: 'هزینه', cat: 'حمل و نقل', amount: 300_000, accountId: 'melli' },
      { id: 't3', type: 'هزینه', cat: 'اجاره مغازه', amount: 500_000, accountId: 'mellat' },
      { id: 't4', type: 'درآمد', cat: 'فروش کالا', amount: 800_000, accountId: 'melli' },
      { id: 't5', type: 'انتقال', amount: 250_000, accountId: 'melli', toAccountId: 'mellat' },
      { id: 't6', type: 'هزینه', cat: 'پرداخت بدهی', amount: 400_000, accountId: 'melli', settle: true },
    ],
  };

  const brk = breakdownByCategory(state.txns, isLedgerExpense);
  // تسویه بدهی (settle: true) در هزینهٔ واقعی شمرده نمی‌شود -> ۵۰۰ حمل و نقل + ۵۰۰ اجاره = ۱٬۰۰۰٬۰۰۰
  assert.equal(brk.total, 1_000_000);
  assert.equal(brk.items.length, 2);
  assert.equal(brk.items[0].amount, 500_000);
  assert.equal(Math.round(brk.items[0].share), 50);

  const melliSum = accountSummary('melli', state);
  assert.equal(melliSum.inTotal, 800_000);
  assert.equal(melliSum.outTotal, 1_150_000); // 200 + 300 + 250 (انتقال) + 400 (تسویه)
  assert.equal(melliSum.balance, 650_000); // 1,000,000 + 800,000 - 1,150,000

  const mellatSum = accountSummary('mellat', state);
  assert.equal(mellatSum.inTotal, 250_000);
  assert.equal(mellatSum.outTotal, 500_000);
  assert.equal(mellatSum.balance, 250_000);
});

/* ========================== ۲. تست‌های اکسل (.xlsx) ========================== */

test('buildXlsx and parseXlsx round-trip Persian headers and numbers cleanly', async () => {
  const input = [
    ['نام کالا', 'قیمت فروش', 'قیمت خرید', 'موجودی', 'واحد'],
    ['دریل چکشی ۸۰۰ وات', 4200000, 3350000, 5, 'عدد'],
    ['پیچ خودکار ۴۰ میلی', 65000, 48000, 40, 'بسته'],
  ];
  const bytes = buildXlsx(input, 'کالاها');
  // امضای ZIP
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4b);

  const parsed = await parseXlsx(bytes);
  assert.deepEqual(parsed, [
    ['نام کالا', 'قیمت فروش', 'قیمت خرید', 'موجودی', 'واحد'],
    ['دریل چکشی ۸۰۰ وات', '4200000', '3350000', '5', 'عدد'],
    ['پیچ خودکار ۴۰ میلی', '65000', '48000', '40', 'بسته'],
  ]);
});

test('parseXlsx reads deflate-compressed xlsx with sharedStrings.xml', async () => {
  // ساخت یک فایل اکسل فشرده‌شده با Deflate و جدول sharedStrings (مشابه خروجی واقعی Microsoft Excel)
  const enc = new TextEncoder();
  const deflate = async (str) => {
    const stream = new Blob([enc.encode(str)]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  };

  const sharedStringsXml = `<?xml version="1.0" encoding="UTF-8"?>
    <sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="2" uniqueCount="2">
      <si><t>نام کالا</t></si>
      <si><t>آچار فرانسه ۱۰ اینچ</t></si>
    </sst>`;
  const sheetXml = `<?xml version="1.0" encoding="UTF-8"?>
    <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
      <sheetData>
        <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="str"><v>قیمت فروش</v></c><c r="D1" t="str"><v>موجودی</v></c></row>
        <row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2"><v>350000</v></c><c r="D2"><v>12</v></c></row>
      </sheetData>
    </worksheet>`;

  const entries = [
    { name: 'xl/sharedStrings.xml', data: await deflate(sharedStringsXml) },
    { name: 'xl/worksheets/sheet1.xml', data: await deflate(sheetXml) },
  ];

  // مونتاژ ZIP با method = 8 (Deflate)
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const e of entries) {
    const nb = enc.encode(e.name);
    const lh = new Uint8Array(30 + nb.length);
    const lhv = new DataView(lh.buffer);
    lhv.setUint32(0, 0x04034b50, true);
    lhv.setUint16(4, 20, true);
    lhv.setUint16(8, 8, true); // Deflate
    lhv.setUint32(18, e.data.length, true);
    lhv.setUint32(22, e.data.length, true);
    lhv.setUint16(26, nb.length, true);
    lh.set(nb, 30);
    locals.push(lh, e.data);

    const cd = new Uint8Array(46 + nb.length);
    const cdv = new DataView(cd.buffer);
    cdv.setUint32(0, 0x02014b50, true);
    cdv.setUint16(10, 8, true);
    cdv.setUint32(20, e.data.length, true);
    cdv.setUint16(28, nb.length, true);
    cdv.setUint32(42, offset, true);
    cd.set(nb, 46);
    centrals.push(cd);
    offset += lh.length + e.data.length;
  }
  const cdStart = offset;
  const cdSize = centrals.reduce((s, c) => s + c.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, cdStart, true);

  const zip = new Uint8Array(cdStart + cdSize + 22);
  let pos = 0;
  for (const p of [...locals, ...centrals, eocd]) { zip.set(p, pos); pos += p.length; }

  const rows = await parseXlsx(zip);
  assert.deepEqual(rows, [
    ['نام کالا', 'قیمت فروش', '', 'موجودی'],
    ['آچار فرانسه ۱۰ اینچ', '350000', '', '12'],
  ]);
});

/* ========================== ۳. تست‌های API سرور ========================== */

const SCHEMA_SQL = fs.readFileSync(new URL('../schema.sql', import.meta.url), 'utf8');

test('API sync handles clock skew cleanly via server synced_at', async () => {
  const DB = createD1Mock(SCHEMA_SQL);
  const env = { DB, APP_PASSWORD: 'secret', AUTH_SECRET: 'super-secret-key-123456' };

  const loginRes = await onRequest({ request: makeReq('auth/login', { method: 'POST', body: { password: 'secret' } }), env });
  assert.equal(loginRes.status, 200);
  const { token } = await loginRes.json();

  // دستگاه B قبلاً تا لحظهٔ اکنون سینک کرده است
  const deviceBCursor = Date.now() - 1000;

  // دستگاه A با ساعتی ۵ دقیقه عقب‌تر یک کالا ثبت می‌کند
  const skewedTs = Date.now() - 5 * 60 * 1000;
  const syncRes = await onRequest({
    request: makeReq('sync', {
      method: 'POST',
      token,
      body: {
        since: 0,
        ops: [{ id: 'p_skew', type: 'product', data: { id: 'p_skew', name: 'انبردست', sell: 150000, stock: 5 }, updatedAt: skewedTs }],
      },
    }),
    env,
  });
  assert.equal(syncRes.status, 200);
  const syncBody = await syncRes.json();
  assert.equal(syncBody.applied, 1);

  // دستگاه B با کرسر جدید خود درخواست می‌دهد و باید کالای دستگاه A را دریافت کند
  const pullRes = await onRequest({ request: makeReq(`state?since=${deviceBCursor}`, { token }), env });
  assert.equal(pullRes.status, 200);
  const pullBody = await pullRes.json();
  assert.equal(pullBody.records.some((r) => r.id === 'p_skew'), true);
});

test('API shop/order validates stock, shopHidden, duplicate IDs, and rate limits', async () => {
  const DB = createD1Mock(SCHEMA_SQL);
  const env = { DB, APP_PASSWORD: 'secret', AUTH_SECRET: 'super-secret-key-123456' };

  const now = Date.now();
  await DB.prepare(
    `INSERT INTO records (id, type, data, updated_at, synced_at, deleted, rev) VALUES (?1, 'product', ?2, ?3, ?3, 0, 1)`,
  ).bind('p1', JSON.stringify({ id: 'p1', name: 'دریل', sell: 1000, stock: 5 }), now).run();
  await DB.prepare(
    `INSERT INTO records (id, type, data, updated_at, synced_at, deleted, rev) VALUES (?1, 'product', ?2, ?3, ?3, 0, 1)`,
  ).bind('p_hidden', JSON.stringify({ id: 'p_hidden', name: 'محرمانه', sell: 500, stock: 10, shopHidden: true }), now).run();

  // ۱) کالای مخفی باید رد شود
  const hiddenRes = await onRequest({
    request: makeReq('shop/order', {
      method: 'POST',
      body: { name: 'علی رضایی', phone: '09121234567', items: [{ id: 'p_hidden', qty: 1 }] },
    }),
    env,
  });
  assert.equal(hiddenRes.status, 400);

  // ۲) دور زدن موجودی با تکرار یک کالا در سبد (۳ + ۳ = ۶ > ۵) باید رد شود
  const dupExceedRes = await onRequest({
    request: makeReq('shop/order', {
      method: 'POST',
      body: { name: 'علی رضایی', phone: '09121234567', items: [{ id: 'p1', qty: 3 }, { id: 'p1', qty: 3 }] },
    }),
    env,
  });
  assert.equal(dupExceedRes.status, 409);

  // ۳) تکرار مجاز (۲ + ۲ = ۴ <= ۵) باید ۴ عدد کم کند و موجودی به ۱ برسد
  const dupOkRes = await onRequest({
    request: makeReq('shop/order', {
      method: 'POST',
      body: { name: 'علی رضایی', phone: '09121234567', items: [{ id: 'p1', qty: 2 }, { id: 'p1', qty: 2 }] },
    }),
    env,
  });
  assert.equal(dupOkRes.status, 200);
  const okData = await dupOkRes.json();
  assert.equal(okData.total, 4000);

  const prodRow = await DB.prepare('SELECT data FROM records WHERE id = ?1').bind('p1').first();
  assert.equal(JSON.parse(prodRow.data).stock, 1);
});

test('API login enforces brute-force rate limit', async () => {
  const DB = createD1Mock(SCHEMA_SQL);
  const env = { DB, APP_PASSWORD: 'correct', AUTH_SECRET: 'super-secret-key-123456' };

  // برای سریع بودن تست، setTimeout را کوتاه می‌کنیم
  const origSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn) => origSetTimeout(fn, 0);
  try {
    for (let i = 0; i < 10; i++) {
      const r = await onRequest({
        request: makeReq('auth/login', { method: 'POST', body: { password: 'wrong' }, ip: '9.9.9.9' }),
        env,
      });
      assert.equal(r.status, 401);
    }
    const blocked = await onRequest({
      request: makeReq('auth/login', { method: 'POST', body: { password: 'correct' }, ip: '9.9.9.9' }),
      env,
    });
    assert.equal(blocked.status, 429);
  } finally {
    globalThis.setTimeout = origSetTimeout;
  }
});

test('API auto-migrates legacy v1 schema (without synced_at or rate_limits)', async () => {
  const legacySql = `
    CREATE TABLE records (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      data TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      deleted INTEGER NOT NULL DEFAULT 0,
      rev INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, action TEXT NOT NULL, entity TEXT, entity_id TEXT, device TEXT, ip TEXT);
    INSERT INTO records (id, type, data, updated_at, deleted, rev) VALUES ('old1', 'product', '{"id":"old1","name":"قدیمی","sell":100,"stock":3}', 1700000000000, 0, 1);
  `;
  const DB = createD1Mock(legacySql);
  const env = { DB, APP_PASSWORD: 'secret', AUTH_SECRET: 'super-secret-key-123456' };

  const catRes = await onRequest({ request: makeReq('shop/catalog'), env });
  assert.equal(catRes.status, 200);
  const catData = await catRes.json();
  assert.equal(catData.products.length, 1);
  assert.equal(catData.products[0].id, 'old1');

  const loginRes = await onRequest({ request: makeReq('auth/login', { method: 'POST', body: { password: 'secret' } }), env });
  const { token } = await loginRes.json();
  const stateRes = await onRequest({ request: makeReq('state?since=0', { token }), env });
  const stateData = await stateRes.json();
  assert.equal(stateData.records.length, 1);
  assert.equal(stateData.records[0].syncedAt, 1700000000000);
});

/* ========================== ۴. تست chat.js (فرمت Mistral) ========================== */

test('handleChat generates 9-char alphanumeric tool_call_id compatible with Mistral', async () => {
  let capturedBody = null;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    capturedBody = JSON.parse(init.body);
    return new Response(JSON.stringify({
      choices: [{ message: { content: 'انجام شد' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  try {
    const req = new Request('https://hesabyar.test/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        contents: [
          { role: 'user', parts: [{ text: 'موجودی پیچ را بگو' }] },
          { role: 'model', parts: [{ functionCall: { name: 'find_products', args: { query: 'پیچ' } } }] },
          { role: 'user', parts: [{ functionResponse: { name: 'find_products', response: { total: 1 } } }] },
        ],
      }),
    });
    const res = await handleChat(req, { AI_API_KEY: 'test-key' });
    assert.equal(res.status, 200);
    const assistantMsg = capturedBody.messages.find((m) => m.role === 'assistant');
    const toolMsg = capturedBody.messages.find((m) => m.role === 'tool');
    assert.match(assistantMsg.tool_calls[0].id, /^[a-zA-Z0-9]{9}$/);
    assert.equal(toolMsg.tool_call_id, assistantMsg.tool_calls[0].id);
  } finally {
    globalThis.fetch = origFetch;
  }
});

/* ========================== ۵. تست‌های چندکاربره (SaaS)، OTP و پنل مدیریت ========================== */

test('7-day trial registration sends OTP via Resend, validates code, and creates isolated trial tenant', async () => {
  const DB = createD1Mock(SCHEMA_SQL);
  const env = {
    DB,
    AUTH_SECRET: 'super-secret-key-123456',
    RESEND_API_KEY: 're_test_123',
    EMAIL_FROM: 'HesabYar <noreply@hesabyar.test>',
  };

  let sentEmail = null;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).includes('api.resend.com')) {
      sentEmail = JSON.parse(init.body);
      return new Response(JSON.stringify({ id: 'email_1' }), { status: 200 });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  try {
    const sendRes = await onRequest({
      request: makeReq('auth/register/send-code', {
        method: 'POST',
        body: {
          name: 'حسین کریمی',
          shopName: 'ابزار کریمی',
          username: 'karimi_tools',
          password: 'password123',
          email: 'karimi@example.com',
          phone: '09123456789',
        },
      }),
      env,
    });
    assert.equal(sendRes.status, 200);
    const sendData = await sendRes.json();
    assert.equal(sendData.ok, true);
    assert.equal(sendData.sent, true);
    assert.equal(sendData.devCode, undefined);
    assert.ok(sentEmail);
    assert.deepEqual(sentEmail.to, ['karimi@example.com']);

    const codeMatch = sentEmail.html.match(/\b(\d{6})\b/);
    assert.ok(codeMatch, '6-digit OTP must be present in email HTML');
    const code = codeMatch[1];

    // کد اشتباه باید رد شود
    const badRes = await onRequest({
      request: makeReq('auth/register/verify', {
        method: 'POST',
        body: { email: 'karimi@example.com', code: '000000' },
      }),
      env,
    });
    assert.equal(badRes.status, 400);

    // کد صحیح باید پنل ۷ روزه بسازد و توکن بدهد
    const okRes = await onRequest({
      request: makeReq('auth/register/verify', {
        method: 'POST',
        body: { email: 'karimi@example.com', code },
      }),
      env,
    });
    assert.equal(okRes.status, 200);
    const okData = await okRes.json();
    assert.ok(okData.token);
    assert.equal(okData.tenant.username, 'karimi_tools');
    assert.equal(okData.tenant.plan, 'trial');
    assert.equal(okData.tenant.daysLeft, 7);

    // ورود با نام کاربری و رمز عبور باید کار کند
    const loginRes = await onRequest({
      request: makeReq('auth/login', {
        method: 'POST',
        body: { username: 'karimi_tools', password: 'password123' },
      }),
      env,
    });
    assert.equal(loginRes.status, 200);
    const loginData = await loginRes.json();
    assert.equal(loginData.tenant.username, 'karimi_tools');

    // ثبت‌نام مجدد با همان نام کاربری باید 409 بدهد
    const dupRes = await onRequest({
      request: makeReq('auth/register/send-code', {
        method: 'POST',
        body: {
          name: 'شخص دوم',
          shopName: 'مغازه دوم',
          username: 'karimi_tools',
          password: 'password123',
          email: 'other@example.com',
          phone: '09120000000',
        },
      }),
      env,
    });
    assert.equal(dupRes.status, 409);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Multi-tenant isolation, feature gating, plan limits, admin panel & tenant storefront', async () => {
  const DB = createD1Mock(SCHEMA_SQL);
  const env = {
    DB,
    APP_PASSWORD: 'owner-pass',
    ADMIN_PASSWORD: 'admin-super-pass',
    AUTH_SECRET: 'super-secret-key-123456',
  };

  // ۱) ثبت درخواست پنل از صفحه اصلی
  const reqRes = await onRequest({
    request: makeReq('request-panel', {
      method: 'POST',
      body: { name: 'مهدی نادری', shopName: 'فروشگاه نادری', phone: '09121112233', email: 'n@example.com', plan: 'pro', note: 'نیاز به فروشگاه آنلاین' },
    }),
    env,
  });
  assert.equal(reqRes.status, 200);
  const { id: requestId } = await reqRes.json();

  // ۲) ورود ادمین و مشاهده درخواست
  const admLogin = await onRequest({
    request: makeReq('admin/login', { method: 'POST', body: { password: 'admin-super-pass' } }),
    env,
  });
  assert.equal(admLogin.status, 200);
  const { token: adminToken } = await admLogin.json();

  const ovRes = await onRequest({ request: makeReq('admin/overview', { token: adminToken }), env });
  assert.equal(ovRes.status, 200);
  const ov = await ovRes.json();
  assert.equal(ov.stats.newRequests, 1);
  assert.equal(ov.requests[0].id, requestId);

  // ۳) ساخت دو مستأجر: Tenant A (پلن حرفه‌ای با فروشگاه) و Tenant B (پلن پایه بدون فروشگاه و AI و سقف ۲ کالا)
  const createA = await onRequest({
    request: makeReq('admin/tenants', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'مهدی نادری', shopName: 'فروشگاه نادری', username: 'naderi',
        password: 'passA123', phone: '09121112233', plan: 'pro', durationDays: 30, requestId,
      },
    }),
    env,
  });
  assert.equal(createA.status, 201);
  const tenantA = (await createA.json()).tenant;

  const createB = await onRequest({
    request: makeReq('admin/tenants', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'رضا شریفی', shopName: 'مغازه شریفی', username: 'sharifi',
        password: 'passB123', phone: '09124445566', plan: 'starter', durationDays: 30,
        features: { maxProducts: 2 },
      },
    }),
    env,
  });
  assert.equal(createB.status, 201);
  const tenantB = (await createB.json()).tenant;

  // بررسی اینکه درخواست پنل A خودکار approved شده باشد
  const ov2 = await (await onRequest({ request: makeReq('admin/overview', { token: adminToken }), env })).json();
  assert.equal(ov2.requests.find((r) => r.id === requestId).status, 'approved');

  // ۴) ورود هر دو کاربر و همگام‌سازی رکورد با شناسه یکسان ('settings' و 'p1') — بدون تداخل
  const tokA = (await (await onRequest({
    request: makeReq('auth/login', { method: 'POST', body: { username: 'naderi', password: 'passA123' } }),
    env,
  })).json()).token;
  const tokB = (await (await onRequest({
    request: makeReq('auth/login', { method: 'POST', body: { username: 'sharifi', password: 'passB123' } }),
    env,
  })).json()).token;

  const now = Date.now();
  await onRequest({
    request: makeReq('sync', {
      method: 'POST',
      token: tokA,
      body: {
        since: 0,
        ops: [
          { id: 'settings', type: 'settings', data: { id: 'settings', shop: 'فروشگاه نادری' }, updatedAt: now },
          { id: 'p1', type: 'product', data: { id: 'p1', name: 'دریل نادری', sell: 2000000, stock: 4 }, updatedAt: now },
        ],
      },
    }),
    env,
  });

  await onRequest({
    request: makeReq('sync', {
      method: 'POST',
      token: tokB,
      body: {
        since: 0,
        ops: [
          { id: 'settings', type: 'settings', data: { id: 'settings', shop: 'مغازه شریفی' }, updatedAt: now },
          { id: 'p1', type: 'product', data: { id: 'p1', name: 'آچار شریفی', sell: 300000, stock: 10 }, updatedAt: now },
          { id: 'p2', type: 'product', data: { id: 'p2', name: 'پیچ شریفی', sell: 50000, stock: 20 }, updatedAt: now },
        ],
      },
    }),
    env,
  });

  // ایزولاسیون کامل: A فقط کالای خودش را می‌بیند
  const stateA = await (await onRequest({ request: makeReq('state?since=0', { token: tokA }), env })).json();
  const prodA = stateA.records.filter((r) => r.type === 'product');
  assert.equal(prodA.length, 1);
  assert.equal(prodA[0].id, 'p1');
  assert.equal(prodA[0].data.name, 'دریل نادری');

  // ۵) محدودیت سقف کالا در پلن B (سقف ۲ پر شده -> کالای ۳ باید 403 plan_limit بدهد)
  const limitRes = await onRequest({
    request: makeReq('sync', {
      method: 'POST',
      token: tokB,
      body: {
        since: 0,
        ops: [{ id: 'p3', type: 'product', data: { id: 'p3', name: 'کالای سوم', sell: 1000, stock: 1 }, updatedAt: now }],
      },
    }),
    env,
  });
  assert.equal(limitRes.status, 403);
  assert.equal((await limitRes.json()).error.code, 'plan_limit');

  // ۶) Feature Gating: دستیار هوشمند و فروشگاه آنلاین برای B قفل است
  const chatLocked = await onRequest({
    request: makeReq('chat', { method: 'POST', token: tokB, body: { contents: [] } }),
    env,
  });
  assert.equal(chatLocked.status, 403);
  assert.equal((await chatLocked.json()).error.code, 'feature_locked');

  const shopBLocked = await onRequest({
    request: makeReq(`shop/catalog?s=${tenantB.slug}`),
    env,
  });
  assert.equal(shopBLocked.status, 403);
  assert.equal((await shopBLocked.json()).error.code, 'shop_disabled');

  // ۷) ویترین فروشگاه اختصاصی A کار می‌کند و سفارش مشتری از موجودی A کم می‌کند
  const shopACat = await onRequest({ request: makeReq(`shop/catalog?s=${tenantA.slug}`), env });
  assert.equal(shopACat.status, 200);
  const catA = await shopACat.json();
  assert.equal(catA.shop.name, 'فروشگاه نادری');
  assert.equal(catA.products.length, 1);
  assert.equal(catA.products[0].id, 'p1');

  const orderA = await onRequest({
    request: makeReq('shop/order', {
      method: 'POST',
      body: { slug: tenantA.slug, name: 'خریدار تست', phone: '09129998877', items: [{ id: 'p1', qty: 2 }] },
    }),
    env,
  });
  assert.equal(orderA.status, 200);

  // موجودی p1 برای A باید ۲ شده باشد، ولی برای B همچنان ۱۰ باشد
  const stateA2 = await (await onRequest({ request: makeReq('state?since=0', { token: tokA }), env })).json();
  assert.equal(stateA2.records.find((r) => r.id === 'p1').data.stock, 2);
  assert.equal(stateA2.records.filter((r) => r.type === 'order').length, 1);

  const stateB2 = await (await onRequest({ request: makeReq('state?since=0', { token: tokB }), env })).json();
  assert.equal(stateB2.records.find((r) => r.id === 'p1').data.stock, 10);

  // ۸) مسدودسازی B توسط ادمین باید دسترسی B را فوراً قطع کند
  await onRequest({
    request: makeReq(`admin/tenants/${tenantB.id}`, {
      method: 'PUT',
      token: adminToken,
      body: { status: 'suspended' },
    }),
    env,
  });
  const suspRes = await onRequest({ request: makeReq('state?since=0', { token: tokB }), env });
  assert.equal(suspRes.status, 403);
  assert.equal((await suspRes.json()).error.code, 'account_suspended');

  // ۹) انقضای اشتراک A باید 403 subscription_expired بدهد
  await onRequest({
    request: makeReq(`admin/tenants/${tenantA.id}`, {
      method: 'PUT',
      token: adminToken,
      body: { expiresAt: Date.now() - 10000 },
    }),
    env,
  });
  const expRes = await onRequest({ request: makeReq('state?since=0', { token: tokA }), env });
  assert.equal(expRes.status, 403);
  assert.equal((await expRes.json()).error.code, 'subscription_expired');

  // ۱۰) حذف کامل B توسط ادمین
  const delB = await onRequest({
    request: makeReq(`admin/tenants/${tenantB.id}`, { method: 'DELETE', token: adminToken }),
    env,
  });
  assert.equal(delB.status, 200);
});

/* ========================== ۶. تست‌های نسخه ۲.۲ (امکانات ۱ تا ۱۰) ========================== */

test('Proforma, multi-tier pricing, shipping cost distribution, kardex, installments & WhatsApp helpers', () => {
  // ۱) پیش‌فاکتور روی طلب و سود اثر نمی‌گذارد
  const proforma = { id: 'pf1', no: '1005', kind: 'پیش‌فاکتور', date: '2026-08-05', contactId: 'c1', items: [{ productId: 'p1', desc: 'دریل', qty: 2, price: 1000, cost: 600 }] };
  assert.equal(invoiceStatus(proforma, []).key, 'proforma');
  const st = {
    settings: { shop: 'ابزار رضایی', phone: '09121112222' },
    accounts: [{ id: 'a1', name: 'کارت ملی', cardNo: '6037-9918-1111-2222' }],
    contacts: [{ id: 'c1', name: 'مشتری تست', phone: '09123456789' }],
    products: [{ id: 'p1', name: 'دریل', buy: 600, sell: 1000, sellWholesale: 850, sellPartner: 780, stock: 7 }],
    invoices: [
      proforma,
      { id: 'i_buy', no: '1001', kind: 'خرید', date: '2026-08-01', items: [{ productId: 'p1', desc: 'دریل', qty: 10, price: 600 }] },
      { id: 'i_sell', no: '1002', kind: 'فروش', date: '2026-08-03', contactId: 'c1', items: [{ productId: 'p1', desc: 'دریل', qty: 4, price: 1000, cost: 600 }] },
    ],
    txns: [],
    adjusts: [{ id: 'adj1', productId: 'p1', date: '2026-08-04', reason: 'انبارگردانی', delta: 1, unitCost: 600 }],
  };
  assert.equal(receivable(st), 4000); // فقط i_sell، نه proforma!
  assert.equal(monthSalesProfit(st, '1405-05'), 1600);

  // ۲) چندنرخی کالا (تک / عمده / همکار)
  assert.equal(productPriceForTier(st.products[0], 'retail'), 1000);
  assert.equal(productPriceForTier(st.products[0], 'wholesale'), 850);
  assert.equal(productPriceForTier(st.products[0], 'partner'), 780);

  // ۳) سرشکن کرایه حمل روی قیمت تمام‌شده خرید
  const dist = distributeShippingCost([
    { desc: 'کالا الف', qty: 2, price: 1000 }, // ارزش ۲۰۰۰ (۱/۳)
    { desc: 'کالا ب', qty: 4, price: 1000 },   // ارزش ۴۰۰۰ (۲/۳)
  ], 600);
  assert.equal(dist[0].shippingShare, 200);
  assert.equal(dist[0].landedUnitCost, 1100);
  assert.equal(dist[1].shippingShare, 400);
  assert.equal(dist[1].landedUnitCost, 1100);

  // ۴) کاردکس کالا (خرید ۱۰، فروش ۴، تعدیل +۱ = مانده ۷)
  const k = productKardex(st, 'p1');
  assert.equal(k.totalIn, 11);
  assert.equal(k.totalOut, 4);
  assert.equal(k.totalProfit, 1600);
  assert.equal(k.moves[0].balance, 7);

  // ۵) اقساط و واتساپ
  assert.equal(installmentStatusOf({ status: 'در انتظار', due: '2020-01-01' }, '2026-08-05').key, 'overdue');
  assert.equal(installmentStatusOf({ status: 'پرداخت شده', due: '2020-01-01' }, '2026-08-05').key, 'paid');
  const wa = formatWhatsappUrl('09123456789', invoiceShareText(st, st.invoices[2]));
  assert.ok(wa.startsWith('https://wa.me/989123456789?text='));

  // ۶) دسترسی نقش‌ها
  assert.equal(canActor({ kind: 'staff', role: 'cashier' }, 'seeCost'), false);
  assert.equal(canActor({ kind: 'staff', role: 'cashier' }, 'sell'), true);
  assert.equal(canActor({ kind: 'owner', role: 'owner' }, 'seeCost'), true);
});

test('Staff RBAC (cashier login & server-side restrictions) and ZarinPal online payment flow', async () => {
  const DB = createD1Mock(SCHEMA_SQL);
  const env = {
    DB,
    ADMIN_PASSWORD: 'admin-pass',
    AUTH_SECRET: 'super-secret-key-123456',
    ZARINPAL_MERCHANT_ID: '00000000-0000-0000-0000-000000000000',
    PAYMENT_SANDBOX: 'true',
  };

  // ساخت یک مستأجر آزمایشی توسط ادمین
  const admTok = (await (await onRequest({
    request: makeReq('admin/login', { method: 'POST', body: { password: 'admin-pass' } }),
    env,
  })).json()).token;

  const tenantRes = await onRequest({
    request: makeReq('admin/tenants', {
      method: 'POST',
      token: admTok,
      body: { name: 'سارا', shopName: 'فروشگاه سارا', username: 'sara_shop', password: 'ownerPass1', plan: 'trial', durationDays: 7 },
    }),
    env,
  });
  assert.equal(tenantRes.status, 201);
  const { tenant } = await tenantRes.json();

  const ownerTok = (await (await onRequest({
    request: makeReq('auth/login', { method: 'POST', body: { username: 'sara_shop', password: 'ownerPass1' } }),
    env,
  })).json()).token;

  // ۱) ساخت صندوقدار توسط مالک
  const stRes = await onRequest({
    request: makeReq('staff', {
      method: 'POST',
      token: ownerTok,
      body: { name: 'علی صندوقدار', username: 'ali_cashier', password: 'cashierPass1', role: 'cashier' },
    }),
    env,
  });
  assert.equal(stRes.status, 201);

  // ورود صندوقدار به همان پنل فروشگاه سارا
  const cLogin = await onRequest({
    request: makeReq('auth/login', { method: 'POST', body: { username: 'ali_cashier', password: 'cashierPass1' } }),
    env,
  });
  assert.equal(cLogin.status, 200);
  const cData = await cLogin.json();
  assert.equal(cData.actor.kind, 'staff');
  assert.equal(cData.actor.role, 'cashier');
  assert.equal(cData.tenant.id, tenant.id);

  // صندوقدار نباید بتواند تنظیمات بنویسد یا داده‌ها را پاک کند یا همکار بسازد
  const now = Date.now();
  await onRequest({
    request: makeReq('sync', {
      method: 'POST',
      token: cData.token,
      body: {
        since: 0,
        ops: [
          { id: 'settings', type: 'settings', data: { shop: 'تغییر غیرمجاز' }, updatedAt: now + 5000 },
          { id: 'inv_c1', type: 'invoice', data: { no: '1001', kind: 'فروش', items: [] }, updatedAt: now },
        ],
      },
    }),
    env,
  });
  const stState = await (await onRequest({ request: makeReq('state?since=0', { token: ownerTok }), env })).json();
  assert.equal(stState.records.find((r) => r.id === 'settings').data.shop, 'فروشگاه سارا'); // تغییر غیرمجاز رد شد!
  assert.ok(stState.records.find((r) => r.id === 'inv_c1')); // ثبت فاکتور فروش مجاز بود!

  const resetDenied = await onRequest({
    request: makeReq('reset', { method: 'POST', token: cData.token, body: { confirm: 'DELETE' } }),
    env,
  });
  assert.equal(resetDenied.status, 403);

  // ۲) پرداخت آنلاین زرین‌پال (شروع + کال‌بک + ارتقای خودکار پلن به VIP سالانه)
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/payment/request.json')) {
      return new Response(JSON.stringify({ data: { code: 100, authority: 'A00000000000000000000000000000123456' } }), { status: 200 });
    }
    if (u.includes('/payment/verify.json')) {
      return new Response(JSON.stringify({ data: { code: 100, ref_id: 987654321, card_pan: '603799******1234' } }), { status: 200 });
    }
    throw new Error(`Unexpected fetch: ${u}`);
  };

  try {
    const startRes = await onRequest({
      request: makeReq('payment/start', {
        method: 'POST',
        token: ownerTok,
        body: { plan: 'vip', period: 'yearly' },
      }),
      env,
    });
    assert.equal(startRes.status, 200);
    const started = await startRes.json();
    assert.ok(started.payUrl.includes('sandbox.zarinpal.com/pg/StartPay/A000'));

    const cbRes = await onRequest({
      request: new Request(`https://hesabyar.test/api/payment/callback?pid=${started.paymentId}&Authority=A00000000000000000000000000000123456&Status=OK`),
      env,
    });
    assert.equal(cbRes.status, 200);
    const html = await cbRes.text();
    assert.ok(html.includes('987654321'));

    // بررسی اینکه پلن کاربر خودکار به VIP و بیش از ۳۶۵ روز ارتقا یافته باشد
    const sess = await (await onRequest({ request: makeReq('auth/session', { token: ownerTok }), env })).json();
    assert.equal(sess.tenant.plan, 'vip');
    assert.ok(sess.tenant.daysLeft >= 365);

    // بررسی ثبت درآمد آنلاین در پنل مدیریت
    const ov = await (await onRequest({ request: makeReq('admin/overview', { token: admTok }), env })).json();
    assert.equal(ov.payments.length, 1);
    assert.equal(ov.payments[0].status, 'paid');
    assert.equal(ov.stats.paidRevenue, 5_490_000);
  } finally {
    globalThis.fetch = origFetch;
  }
});
