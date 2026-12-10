/**
 * app.js — پوسته برنامه: ورود، مسیریابی، منو (دسکتاپ و موبایل)، جست‌وجو، تم و نشانگر همگام‌سازی.
 */

import { api, auth, store } from './data.js';
import { $, closeDrawer, confirmDialog, icon, openDrawer, toast } from './ui.js';
import { debounce, esc, faNum } from './core.js';
import { bulk, dashboard, invoices, products } from './views-sales.js';
import { accounts, budgets, cheques, contacts, docs, money_, reports, settings } from './views-finance.js';
import { chat } from './views-chat.js';
import { orders } from './views-shop.js';
import { runChequeReminder } from './notify.js';

/* ------------------------------- تعریف صفحات ------------------------------- */

const VIEWS = {
  dashboard, chat, invoices, products, bulk,
  money: money_, accounts, contacts, orders, cheques, budgets, docs, reports, settings,
};

const NAV = [
  {
    label: 'مرور',
    items: [
      { key: 'dashboard', label: 'داشبورد', icon: 'dashboard' },
      { key: 'chat', label: 'دستیار هوشمند', icon: 'sparkle' },
      { key: 'reports', label: 'گزارش‌ها', icon: 'report' },
    ],
  },
  {
    label: 'فروش و انبار',
    items: [
      { key: 'invoices', label: 'فاکتورها', icon: 'invoice' },
      { key: 'products', label: 'کالاها', icon: 'box' },
      { key: 'contacts', label: 'طرف حساب‌ها', icon: 'users' },
      { key: 'orders', label: 'سفارش‌های سایت', icon: 'cart', badge: (state) => (state.orders || []).filter((o) => (o.status || 'جدید') === 'جدید').length },
    ],
  },
  {
    label: 'مالی',
    items: [
      { key: 'money', label: 'درآمد و هزینه', icon: 'swap' },
      { key: 'accounts', label: 'حساب‌ها', icon: 'wallet' },
      { key: 'cheques', label: 'چک‌ها', icon: 'cheque', badge: (state) => state.cheques.filter((c) => c.status === 'در جریان').length },
      { key: 'budgets', label: 'بودجه', icon: 'budget' },
      { key: 'docs', label: 'اسناد و مالیات', icon: 'doc' },
    ],
  },
  {
    label: 'تنظیمات',
    items: [{ key: 'settings', label: 'تنظیمات', icon: 'settings' }],
  },
];

const MOBILE_PRIMARY_TABS = ['dashboard', 'invoices', 'products', 'chat'];

/* --------------------------------- وضعیت --------------------------------- */

const ui = { route: 'dashboard', params: {}, query: '' };

const readHash = () => {
  const [route, qs] = (location.hash.replace(/^#\/?/, '') || 'dashboard').split('?');
  ui.route = VIEWS[route] ? route : 'dashboard';
  ui.params = Object.fromEntries(new URLSearchParams(qs || ''));
};

const writeHash = (route, params = {}) => {
  const qs = new URLSearchParams(params).toString();
  location.hash = `/${route}${qs ? `?${qs}` : ''}`;
};

const ctx = {
  get state() { return store.state; },
  store,
  get params() { return ui.params; },
  get query() { return ui.query; },
  go: (route, params) => writeHash(route, params),
  setParams: (patch) => writeHash(ui.route, { ...ui.params, ...patch }),
  refresh: () => render(),
};

/* ------------------------------- منوی موبایل ------------------------------- */

function openMobileMenu() {
  const state = store.state;
  const body = NAV.map((group) => `
    <div class="mobile-menu-group">
      <div class="mobile-menu-label">${esc(group.label)}</div>
      <div class="mobile-menu-grid">
        ${group.items.map((item) => {
          const count = item.badge?.(state) || 0;
          return `<button type="button" class="mobile-menu-item${item.key === ui.route ? ' is-active' : ''}" data-menu-route="${item.key}">
            <span class="ico">${icon(item.icon, 20)}</span>
            <span class="txt">${esc(item.label)}</span>
            ${count ? `<span class="badge">${faNum(count)}</span>` : ''}
          </button>`;
        }).join('')}
      </div>
    </div>`).join('');

  openDrawer({
    title: 'همهٔ بخش‌های برنامه',
    body,
    onMount(form) {
      form.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-menu-route]');
        if (!btn) return;
        closeDrawer();
        writeHash(btn.dataset.menuRoute);
      });
    },
  });
}

/* ------------------------------- رندر پوسته ------------------------------- */

function renderNav() {
  const state = store.state;
  const allItems = NAV.flatMap((g) => g.items);

  $('#nav').innerHTML = NAV.map((group) => `
    <div class="nav-group">
      <div class="label">${esc(group.label)}</div>
      ${group.items.map((item) => {
        const count = item.badge?.(state) || 0;
        return `<button type="button" class="nav-item" data-route="${item.key}"${item.key === ui.route ? ' aria-current="page"' : ''} title="${esc(item.label)}">
          <span class="ico">${icon(item.icon, 19)}</span>
          <span class="txt">${esc(item.label)}</span>
          ${count ? `<span class="badge">${faNum(count)}</span>` : ''}
        </button>`;
      }).join('')}
    </div>`).join('');

  const moreBadge = allItems
    .filter((i) => !MOBILE_PRIMARY_TABS.includes(i.key))
    .reduce((sum, i) => sum + (i.badge?.(state) || 0), 0);
  const moreActive = !MOBILE_PRIMARY_TABS.includes(ui.route);

  $('#tabbar').innerHTML = MOBILE_PRIMARY_TABS.map((key) => {
    const item = allItems.find((i) => i.key === key);
    return `<button type="button" data-route="${key}"${key === ui.route ? ' aria-current="page"' : ''}>
      <span class="ico">${icon(item.icon, 19)}</span><span>${esc(item.label)}</span></button>`;
  }).join('') + `<button type="button" data-more-menu${moreActive ? ' aria-current="page"' : ''}>
    <span class="ico">${icon('menu', 19)}${moreBadge ? `<span class="tab-badge">${faNum(moreBadge)}</span>` : ''}</span>
    <span>منو</span>
  </button>`;

  $('#brand-name').textContent = state.settings.shop || 'حساب‌یار';
  $('#brand-sub').textContent = state.settings.owner || 'حسابداری مغازه';
}

function render() {
  const view = VIEWS[ui.route];
  const page = $('#page');
  const subtitle = typeof view.subtitle === 'function' ? view.subtitle(ctx) : '';

  page.innerHTML = `
    <div class="page-inner">
      <div class="page-head">
        <div>
          <h1>${esc(view.title)}</h1>
          ${subtitle ? `<div class="title-sub">${esc(subtitle)}</div>` : ''}
        </div>
        <div class="actions">${view.actions ? view.actions(ctx) : ''}</div>
      </div>
      <div id="view-root">${view.render(ctx)}</div>
    </div>`;

  view.mount?.($('.page-inner', page), ctx);

  renderNav();
  document.title = `${view.title} — ${store.state.settings.shop || 'حساب‌یار'}`;
}

/* ------------------------------ نشانگر همگام ------------------------------ */

/* اعلان لحظه‌ای سفارش تازهٔ سایت */
let seenOrderIds = null;

function announceNewOrders() {
  const ids = new Set((store.state.orders || []).map((o) => o.id));
  if (seenOrderIds === null) { seenOrderIds = ids; return; }
  const fresh = [...ids].filter((id) => !seenOrderIds.has(id));
  seenOrderIds = ids;
  if (!fresh.length) return;
  toast(`${faNum(fresh.length)} سفارش تازه از سایت رسید`, 'green');
}

function renderSync(status) {
  const chip = $('#sync-chip');
  const label = $('#sync-text');
  if (!chip) return;
  if (status.syncing) { chip.dataset.state = 'syncing'; label.textContent = 'در حال همگام‌سازی'; return; }
  if (!status.online) { chip.dataset.state = 'offline'; label.textContent = status.pending ? `آفلاین — ${faNum(status.pending)} در صف` : 'آفلاین'; return; }
  if (status.error) { chip.dataset.state = 'error'; label.textContent = 'خطای اتصال'; return; }
  chip.dataset.state = 'ok';
  if (status.pending) { label.textContent = `${faNum(status.pending)} در صف`; return; }
  label.textContent = status.lastSync ? 'همگام' : 'آماده';
}

/* --------------------------------- ورود --------------------------------- */

function showGate(message = '') {
  $('#app').classList.add('is-hidden');
  $('#gate').classList.remove('is-hidden');
  $('#gate-error').textContent = message;
  $('#gate-pass').focus();
}

async function showApp({ skipSync = false } = {}) {
  $('#gate').classList.add('is-hidden');
  $('#app').classList.remove('is-hidden');
  render();
  if (!skipSync) {
    await store.sync({ full: !store.state.products.length && !store.state.invoices.length });
    render();
  }
  seenOrderIds = new Set((store.state.orders || []).map((o) => o.id));
  runChequeReminder(store.state);
}

/* --------------------------------- راه‌اندازی --------------------------------- */

function bindShell() {
  document.addEventListener('click', (e) => {
    const nav = e.target.closest('[data-route]');
    if (nav) writeHash(nav.dataset.route);
    if (e.target.closest('[data-more-menu]')) openMobileMenu();
  });

  // رفتارهای مشترک صفحه — یک‌بار ثبت می‌شود، نه در هر رندر
  document.addEventListener('click', (e) => {
    const go = e.target.closest('[data-go]');
    if (go) writeHash(go.dataset.go);
    const inv = e.target.closest('[data-new-invoice]');
    if (inv) invoices.openForm(ctx, null);
    const qs = e.target.closest('[data-quick-sale]');
    if (qs) products.quickSale(ctx);
  });

  window.addEventListener('hashchange', () => { readHash(); render(); $('#page').focus(); });

  $('#theme-btn').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    localStorage.setItem('hesabyar.theme', next);
  });

  $('#lock-btn').addEventListener('click', async () => {
    // خروج، کش و صف ارسال‌نشده را پاک می‌کند؛ اگر چیزی در صف مانده باشد هشدار می‌دهیم
    if (store.status.pending) {
      const ok = await confirmDialog({
        title: 'تغییرات ارسال‌نشده دارید',
        message: `${faNum(store.status.pending)} تغییر هنوز روی سرور ذخیره نشده است. اگر خارج شوید این تغییرات از بین می‌رود.`,
        confirmLabel: 'خروج و پاک کردن',
      });
      if (!ok) { store.sync(); return; }
    }
    auth.token = '';
    seenOrderIds = null;
    store.clearLocal();
    showGate('از حساب خارج شدید.');
  });

  $('#sync-chip').addEventListener('click', () => store.sync());

  $('#global-search').addEventListener('input', debounce((e) => {
    ui.query = e.target.value.trim();
    render();
  }, 250));

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      $('#global-search').focus();
    }
  });

  store.addEventListener('status', (e) => renderSync(e.detail));
  // با هر تغییر داده، صفحه فعلی هم تازه می‌شود (دیباونس برای عملیات گروهی)
  store.addEventListener('change', debounce(() => {
    if ($('#app').classList.contains('is-hidden')) return;
    announceNewOrders();
    // هنگام باز بودن کشو یا در میانهٔ اجرای ابزارهای دستیار، DOM صفحه بازنویسی نمی‌شود
    if ($('.scrim') || $('.dialog-scrim') || (ui.route === 'chat' && chat.isBusy?.())) {
      renderNav();
      return;
    }
    render();
  }, 120));
  store.addEventListener('unauthorized', () => { auth.token = ''; seenOrderIds = null; showGate('ورود منقضی شده است؛ دوباره وارد شوید.'); });
}

function bindGate() {
  $('#gate-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const button = $('#gate-submit');
    const password = $('#gate-pass').value;
    if (!password) { $('#gate-error').textContent = 'رمز عبور را وارد کنید.'; return; }
    button.disabled = true;
    button.textContent = 'در حال ورود…';
    try {
      const res = await api.login(password);
      auth.token = res.token;
      $('#gate-pass').value = '';
      $('#gate-error').textContent = '';
      await store.bootstrap();
      await showApp({ skipSync: true });
      toast('خوش آمدید', 'green');
    } catch (err) {
      $('#gate-error').textContent = err.status === 401 ? 'رمز عبور نادرست است.' : (err.message || 'خطا در اتصال به سرور.');
    } finally {
      button.disabled = false;
      button.textContent = 'ورود';
    }
  });
}

async function boot() {
  await store.ready;
  readHash();
  bindShell();
  bindGate();
  renderSync(store.status);
  store.startAutoSync();

  if (!auth.token) { showGate(); return; }
  try {
    await api.session();
    await showApp();
  } catch (err) {
    if (err.status === 401) { auth.token = ''; showGate('برای ادامه، دوباره وارد شوید.'); }
    else { await showApp(); } // آفلاین: با کش محلی ادامه می‌دهیم
  }
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}

boot();
