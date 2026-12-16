/**
 * data.js — لایه داده: کلاینت API، مخزن حافظه، صف خروجی آفلاین و موتور همگام‌سازی.
 *
 * مدل ذخیره‌سازی:
 *   منبع حقیقت (source of truth) همیشه سرور است.
 *   مرورگر کش خواندنی + صف تغییرات ارسال‌نشده را در IndexedDB (و آینه در localStorage)
 *   نگه می‌دارد تا هم در قطعی اینترنت و هم با رشد حجم داده‌ها (بیش از ۵ مگابایت)
 *   هیچ تغییری از دست نرود.
 */

import { uid } from './core.js';

const LS = {
  token: 'hesabyar.token',
  tenant: 'hesabyar.tenant.v2',
  actor: 'hesabyar.actor.v2',
  cache: 'hesabyar.cache.v2',
  outbox: 'hesabyar.outbox.v2',
  cursor: 'hesabyar.cursor.v2',
  theme: 'hesabyar.theme',
};

const IDB_NAME = 'hesabyar_offline_v1';
const IDB_STORE = 'kv';

export const COLLECTIONS = {
  account: 'accounts',
  contact: 'contacts',
  product: 'products',
  invoice: 'invoices',
  txn: 'txns',
  cheque: 'cheques',
  budget: 'budgets',
  doc: 'docs',
  order: 'orders',
  adjust: 'adjusts',
  installment: 'installments',
};

export const DEFAULT_SETTINGS = {
  id: 'settings',
  shop: 'مغازه من',
  owner: '',
  phone: '',
  address: '',
  taxRate: 10,
  buyMarkup: 25,
  autoMargin: 20,
  addNewFromPurchase: true,
  shopReserveStock: true,
  lowStockDays: 7,
  chequeNotify: true,
  chequeNotifyDays: 7,
};

const emptyState = () => ({
  settings: { ...DEFAULT_SETTINGS },
  accounts: [], contacts: [], products: [], invoices: [],
  txns: [], cheques: [], budgets: [], docs: [], orders: [],
  adjusts: [], installments: [],
});

const readJson = (key, fallback) => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch { return fallback; }
};

const writeJson = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false; // محدودیت ۵ مگابایتی localStorage — IndexedDB پشتیبان است
  }
};

/* ============================= IndexedDB ================================= */

let idbPromise = null;
function openIdb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (idbPromise) return idbPromise;
  idbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return idbPromise;
}

async function idbGet(key) {
  const db = await openIdb();
  if (!db) return undefined;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(undefined);
    } catch { resolve(undefined); }
  });
}

async function idbPutMany(entries) {
  const db = await openIdb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const os = tx.objectStore(IDB_STORE);
      for (const [k, v] of entries) os.put(v, k);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch { resolve(); }
  });
}

async function idbClear() {
  const db = await openIdb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch { resolve(); }
  });
}

/* ================================ API ==================================== */

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const auth = {
  get token() { return localStorage.getItem(LS.token) || ''; },
  set token(value) {
    if (value) localStorage.setItem(LS.token, value);
    else localStorage.removeItem(LS.token);
  },
};

async function request(path, { method = 'GET', body, timeout = 15000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(`/api/${path}`, {
      method,
      signal: controller.signal,
      headers: {
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(auth.token ? { authorization: `Bearer ${auth.token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = payload.error || {};
      throw new ApiError(res.status, err.code || 'http_error', err.message || `خطای ${res.status}`);
    }
    return payload;
  } finally {
    clearTimeout(timer);
  }
}

export const api = {
  login: (username, password) => request('auth/login', { method: 'POST', body: { username, password } }),
  session: () => request('auth/session'),
  plans: () => request('plans'),
  requestPanel: (body) => request('request-panel', { method: 'POST', body }),
  paymentStatus: () => request('payment/status'),
  paymentStart: (body) => request('payment/start', { method: 'POST', body }),
  staffList: () => request('staff'),
  staffCreate: (body) => request('staff', { method: 'POST', body }),
  staffUpdate: (id, body) => request(`staff/${encodeURIComponent(id)}`, { method: 'PUT', body }),
  staffDelete: (id) => request(`staff/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  pull: (since) => request(`state?since=${since || 0}`),
  sync: (since, ops) => request('sync', { method: 'POST', body: { since: since || 0, ops } }),
  exportAll: () => request('export'),
  reset: () => request('reset', { method: 'POST', body: { confirm: 'DELETE' } }),
  chat: (payload) => request('chat', { method: 'POST', body: payload, timeout: 60000 }),
};

/* =============================== Store =================================== */

const sameRecord = (a, b) => {
  if (!a || !b) return false;
  if (a.updatedAt === b.updatedAt && a.rev !== undefined && b.rev !== undefined && a.rev === b.rev) return true;
  try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; }
};

class Store extends EventTarget {
  constructor() {
    super();
    this.state = emptyState();
    this.tenant = readJson(LS.tenant, null);
    this.actor = readJson(LS.actor, null);
    this.outbox = readJson(LS.outbox, []);
    this.cursor = Number(localStorage.getItem(LS.cursor) || 0);
    this.status = { online: typeof navigator === 'undefined' ? true : navigator.onLine, syncing: false, lastSync: 0, error: '', pending: this.outbox.length };
    this._syncTimer = null;
    this._batchDepth = 0;
    this._batchDirty = false;
    this._resyncRequested = false;
    this._hydrateFromCache();
    // حداکثر ۱.۵ ثانیه منتظر IndexedDB می‌ماند تا در مرورگرهای محدود صفحه هرگز قفل نشود
    this.ready = Promise.race([
      this._hydrateFromIdb(),
      new Promise((r) => setTimeout(r, 1500)),
    ]);
  }

  /* ------------------------------ وضعیت ------------------------------ */

  setStatus(patch) {
    this.status = { ...this.status, ...patch, pending: this.outbox.length };
    this.dispatchEvent(new CustomEvent('status', { detail: this.status }));
  }

  emitChange() {
    this.dispatchEvent(new CustomEvent('change', { detail: this.state }));
  }

  /* ------------------------------- کش -------------------------------- */

  _hydrateFromCache() {
    const cached = readJson(LS.cache, null);
    if (cached && cached.settings) {
      this.state = { ...emptyState(), ...cached, settings: { ...DEFAULT_SETTINGS, ...cached.settings, id: 'settings' } };
    }
  }

  async _hydrateFromIdb() {
    try {
      const [idbCache, idbOutbox, idbCursor] = await Promise.all([
        idbGet('cache'), idbGet('outbox'), idbGet('cursor'),
      ]);
      // اگر localStorage به‌خاطر محدودیت فضا پر یا خالی بوده، نسخه کامل‌تر IndexedDB بازیابی می‌شود
      const curCount = Object.values(COLLECTIONS).reduce((acc, k) => acc + (this.state[k]?.length || 0), 0);
      const idbCount = idbCache
        ? Object.values(COLLECTIONS).reduce((acc, k) => acc + (idbCache[k]?.length || 0), 0)
        : 0;
      if (idbCache && idbCache.settings && (curCount === 0 || idbCount > curCount)) {
        this.state = { ...emptyState(), ...idbCache, settings: { ...DEFAULT_SETTINGS, ...idbCache.settings, id: 'settings' } };
      }
      if (Array.isArray(idbOutbox) && idbOutbox.length > this.outbox.length) {
        this.outbox = idbOutbox;
        this.setStatus({});
      }
      if (typeof idbCursor === 'number' && idbCursor > this.cursor) {
        this.cursor = idbCursor;
      }
    } catch { /* بی‌اهمیت */ }
  }

  _persistCache() {
    writeJson(LS.cache, this.state);
    writeJson(LS.outbox, this.outbox);
    try { localStorage.setItem(LS.cursor, String(this.cursor)); } catch { /* بی‌اهمیت */ }
    void idbPutMany([
      ['cache', this.state],
      ['outbox', this.outbox],
      ['cursor', this.cursor],
    ]);
  }

  setTenant(tenant) {
    this.tenant = tenant || null;
    if (this.tenant) writeJson(LS.tenant, this.tenant);
    else { try { localStorage.removeItem(LS.tenant); } catch { /* بی‌اهمیت */ } }
  }

  setActor(actor) {
    this.actor = actor || null;
    if (this.actor) writeJson(LS.actor, this.actor);
    else { try { localStorage.removeItem(LS.actor); } catch { /* بی‌اهمیت */ } }
  }

  clearLocal() {
    [LS.cache, LS.outbox, LS.cursor, LS.tenant, LS.actor].forEach((k) => {
      try { localStorage.removeItem(k); } catch { /* بی‌اهمیت */ }
    });
    void idbClear();
    this.state = emptyState();
    this.tenant = null;
    this.actor = null;
    this.outbox = [];
    this.cursor = 0;
    this.setStatus({ lastSync: 0, error: '' });
  }

  /* ---------------------------- خواندن داده ---------------------------- */

  list(type) { return this.state[COLLECTIONS[type]] || []; }
  find(type, id) { return this.list(type).find((x) => x.id === id) || null; }
  get settings() { return this.state.settings; }

  /* ---------------------------- نوشتن داده ---------------------------- */

  /** ایجاد یا به‌روزرسانی یک رکورد (ادغام کامل در کلاینت و صف سرور تا فیلدی پاک نشود) */
  put(type, record) {
    const collection = COLLECTIONS[type];
    const now = Date.now();
    // updatedAt و rev فراداده هستند و نباید داخل بدنه رکورد ارسال شوند
    const { updatedAt: _drop, rev: _dropRev, ...clean } = record || {};
    const id = type === 'settings' ? 'settings' : (clean.id || uid(type));

    let payload;
    let stored;
    if (type === 'settings') {
      const merged = { ...this.state.settings, ...clean, id: 'settings' };
      this.state.settings = merged;
      payload = merged;
      stored = merged;
    } else {
      const list = this.state[collection];
      const index = list.findIndex((x) => x.id === id);
      const existing = index >= 0 ? list[index] : null;
      const { updatedAt: _eu, rev: _er, ...existingClean } = existing || {};
      payload = { ...existingClean, ...clean, id };
      stored = { ...payload, updatedAt: now };
      if (index >= 0) list[index] = stored;
      else list.unshift(stored);
    }

    this._queue({ id, type, data: payload, updatedAt: now });
    if (this._batchDepth > 0) this._batchDirty = true;
    else this._afterMutation();
    return stored;
  }

  /** حذف نرم — حذف هم بین دستگاه‌ها همگام می‌شود */
  remove(type, id) {
    const collection = COLLECTIONS[type];
    this.state[collection] = this.state[collection].filter((x) => x.id !== id);
    this._queue({ id, type, deleted: true, updatedAt: Date.now() });
    if (this._batchDepth > 0) this._batchDirty = true;
    else this._afterMutation();
  }

  /**
   * اجرای چند تغییر در یک دسته واقعی:
   * ذخیره در کش، رندر UI و زمان‌بندی همگام‌سازی فقط یک‌بار در پایان انجام می‌شود.
   */
  batch(fn) {
    this._batchDepth += 1;
    const handle = { put: (t, r) => this.put(t, r), remove: (t, id) => this.remove(t, id) };
    try {
      return fn(handle);
    } finally {
      this._batchDepth -= 1;
      if (this._batchDepth === 0 && this._batchDirty) {
        this._batchDirty = false;
        this._afterMutation();
      }
    }
  }

  /** بازیابی نسخه پشتیبان JSON (فرمت سرور یا فرمت کش محلی) */
  restoreBackup(raw) {
    const parsed = typeof raw === 'string'
      ? JSON.parse(raw.replace(/^\ufeff/, ''))
      : raw;
    if (!parsed || typeof parsed !== 'object') throw new Error('ساختار فایل پشتیبان معتبر نیست.');

    let count = 0;
    this.batch((tx) => {
      // فرمت خروجی سرور: { version: 2, data: { product: [...], settings: [...] } }
      if (parsed.data && typeof parsed.data === 'object') {
        for (const [type, items] of Object.entries(parsed.data)) {
          if (!Array.isArray(items)) continue;
          if (type === 'settings') {
            if (items[0]) { tx.put('settings', items[0]); count += 1; }
            continue;
          }
          if (!COLLECTIONS[type]) continue;
          for (const item of items) {
            if (item && typeof item === 'object') { tx.put(type, item); count += 1; }
          }
        }
        return;
      }

      // فرمت کش محلی: { settings: {...}, products: [...], ... }
      if (parsed.settings && typeof parsed.settings === 'object') {
        tx.put('settings', parsed.settings);
        count += 1;
      }
      for (const [type, col] of Object.entries(COLLECTIONS)) {
        const items = parsed[col];
        if (!Array.isArray(items)) continue;
        for (const item of items) {
          if (item && typeof item === 'object') { tx.put(type, item); count += 1; }
        }
      }
    });

    if (!count) throw new Error('هیچ رکورد قابل بازیابی در این فایل پیدا نشد.');
    return count;
  }

  _queue(op) {
    // اگر همان رکورد در صف هست، جایگزین می‌شود تا صف رشد بی‌رویه نکند
    this.outbox = this.outbox.filter((o) => o.id !== op.id);
    this.outbox.push(op);
  }

  _afterMutation() {
    this._persistCache();
    this.emitChange();
    this.setStatus({});
    this.scheduleSync(400);
  }

  /* --------------------------- همگام‌سازی --------------------------- */

  _applyPendingOn(targetState) {
    for (const op of this.outbox) {
      if (op.type === 'settings') {
        if (!op.deleted && op.data) {
          targetState.settings = { ...DEFAULT_SETTINGS, ...op.data, id: 'settings' };
        }
        continue;
      }
      const col = COLLECTIONS[op.type];
      if (!col) continue;
      const list = targetState[col];
      const idx = list.findIndex((x) => x.id === op.id);
      if (op.deleted) {
        if (idx >= 0) list.splice(idx, 1);
      } else if (op.data) {
        const next = { ...op.data, id: op.id, updatedAt: op.updatedAt };
        if (idx >= 0) list[idx] = next;
        else list.unshift(next);
      }
    }
  }

  _merge(records, { replace = false } = {}) {
    if (replace) {
      const fresh = emptyState();
      for (const rec of records || []) {
        if (rec.deleted) continue;
        if (rec.type === 'settings') {
          fresh.settings = { ...DEFAULT_SETTINGS, ...rec.data, id: 'settings' };
          continue;
        }
        const col = COLLECTIONS[rec.type];
        if (!col) continue;
        fresh[col].push({ ...rec.data, id: rec.id, updatedAt: rec.updatedAt, rev: rec.rev });
      }
      this._applyPendingOn(fresh);
      this.state = fresh;
      return true;
    }

    if (!records?.length) return false;
    let touched = false;

    for (const rec of records) {
      // تغییر محلی‌ای که هنوز ارسال نشده باشد را بازنویسی نمی‌کنیم
      const pending = this.outbox.some((o) => o.id === rec.id);

      if (rec.type === 'settings') {
        if (!rec.deleted && !pending) {
          const nextSettings = { ...DEFAULT_SETTINGS, ...rec.data, id: 'settings' };
          if (!sameRecord(this.state.settings, nextSettings)) {
            this.state.settings = nextSettings;
            touched = true;
          }
        }
        continue;
      }
      const collection = COLLECTIONS[rec.type];
      if (!collection) continue;
      const list = this.state[collection];
      const index = list.findIndex((x) => x.id === rec.id);

      if (rec.deleted) {
        if (index >= 0 && !pending) { list.splice(index, 1); touched = true; }
        continue;
      }
      if (pending) continue;
      const incoming = { ...rec.data, id: rec.id, updatedAt: rec.updatedAt, rev: rec.rev };
      if (index >= 0) {
        if (!sameRecord(list[index], incoming)) {
          list[index] = incoming;
          touched = true;
        }
      } else {
        list.push(incoming);
        touched = true;
      }
    }
    return touched;
  }

  scheduleSync(delay = 1500) {
    clearTimeout(this._syncTimer);
    this._syncTimer = setTimeout(() => this.sync(), delay);
  }

  async sync({ full = false, replace = false } = {}) {
    if (!auth.token) return;
    if (this.status.syncing) {
      this._resyncRequested = true;
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      this.setStatus({ online: false });
      return;
    }

    this.setStatus({ syncing: true, error: '' });
    const sending = [...this.outbox];
    try {
      let since = full ? 0 : this.cursor;
      let res;
      let changed = false;

      if (!sending.length) {
        res = await api.pull(since);
        changed = this._merge(res.records || [], { replace });
      } else {
        const CHUNK = 200;
        let lastServerTime = since;
        for (let i = 0; i < sending.length; i += CHUNK) {
          const part = sending.slice(i, i + CHUNK);
          const isFirst = i === 0;
          res = await api.sync(isFirst ? since : lastServerTime, part);
          const partKeys = new Set(part.map((o) => `${o.id}:${o.updatedAt}`));
          this.outbox = this.outbox.filter((o) => !partKeys.has(`${o.id}:${o.updatedAt}`));
          this._persistCache();
          this.setStatus({ syncing: true });
          if (this._merge(res.records || [], { replace: replace && isFirst })) changed = true;
          lastServerTime = res.serverTime || lastServerTime;
        }
      }

      // ۳ ثانیه هم‌پوشانی بر اساس ساعت سرور (synced_at) تا هیچ تغییری در مرز زمانی جا نماند
      this.cursor = Math.max(0, (res.serverTime || Date.now()) - 3000);
      this._persistCache();
      this.setStatus({ syncing: false, online: true, lastSync: Date.now(), error: '' });
      if (changed || full) this.emitChange();
    } catch (err) {
      const offline = err.name === 'AbortError' || err.message === 'Failed to fetch';
      this.setStatus({
        syncing: false,
        online: !offline,
        error: offline ? '' : err.message || 'خطای همگام‌سازی',
      });
      if (err instanceof ApiError && (err.status === 401 || err.code === 'subscription_expired' || err.code === 'account_suspended')) {
        this.dispatchEvent(new CustomEvent('unauthorized', { detail: err.message }));
      }
    } finally {
      if (this._resyncRequested) {
        this._resyncRequested = false;
        this.scheduleSync(300);
      }
    }
  }

  /**
   * بارگیری کامل از سرور (پس از ورود یا همگام‌سازی مجدد).
   * تا قبل از پاسخ موفق سرور، کش محلی پاک نمی‌شود تا در حالت آفلاین داده نپرد.
   */
  async bootstrap() {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      this.setStatus({ online: false });
      return false;
    }
    await this.sync({ full: true, replace: true });
    return true;
  }

  startAutoSync() {
    window.addEventListener('online', () => { this.setStatus({ online: true }); this.sync(); });
    window.addEventListener('offline', () => this.setStatus({ online: false }));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') this.sync();
      this._scheduleTick(400);
    });
    window.addEventListener('focus', () => this.sync());
    this._scheduleTick(1500);
  }

  /** نظرسنجی زنده: وقتی برنامه باز است هر ۷ ثانیه، در پس‌زمینه هر ۳۰ ثانیه */
  _scheduleTick(delay = 7000) {
    clearTimeout(this._pollTimer);
    this._pollTimer = setTimeout(async () => {
      await this.sync();
      const visible = typeof document === 'undefined' || document.visibilityState === 'visible';
      this._scheduleTick(visible ? 7000 : 30000);
    }, delay);
  }
}

export const store = new Store();
