/**
 * app.js — پوسته برنامه: ورود، مسیریابی، منو (دسکتاپ و موبایل)، جست‌وجو، تم و نشانگر همگام‌سازی.
 */

import { api, auth, store } from './data.js';
import { $, banner, card, closeDrawer, confirmDialog, icon, openDrawer, select, text, textarea, toast } from './ui.js';
import { STAFF_ROLE_LABELS, canActor, debounce, esc, faNum, todayIso } from './core.js';
import { bulk, dashboard, invoices, products } from './views-sales.js';
import { accounts, budgets, cheques, contacts, docs, installments, money_, reports, settings } from './views-finance.js';
import { chat } from './views-chat.js';
import { orders } from './views-shop.js';
import { runChequeReminder } from './notify.js';

/* ------------------------------- تعریف صفحات ------------------------------- */

const VIEWS = {
  dashboard, chat, invoices, products, bulk,
  money: money_, accounts, contacts, orders, cheques, installments, budgets, docs, reports, settings,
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
      { key: 'accounts', label: 'کارت‌ها و حساب‌ها', icon: 'wallet' },
      { key: 'cheques', label: 'چک‌ها', icon: 'cheque', badge: (state) => state.cheques.filter((c) => c.status === 'در جریان').length },
      { key: 'installments', label: 'اقساط و نسیه', icon: 'calendar', badge: (state) => (state.installments || []).filter((q) => q.status !== 'پرداخت شده' && q.due && q.due <= todayIso()).length },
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

/* ------------------------- سطح دسترسی پلن‌ها ------------------------- */

const ROUTE_FEATURE = {
  cheques: 'financePro',
  installments: 'financePro',
  budgets: 'financePro',
  docs: 'financePro',
  reports: 'financePro',
  bulk: 'bulkExcel',
  orders: 'shop',
  chat: 'aiChat',
};

/** کنترل دسترسی صفحات بر اساس نقش همکار (صندوقدار / انباردار / مدیر) */
const ROUTE_ROLE_BLOCK = {
  cashier: new Set(['reports', 'money', 'accounts', 'cheques', 'budgets', 'docs', 'settings', 'bulk', 'chat']),
  storekeeper: new Set(['reports', 'money', 'accounts', 'cheques', 'installments', 'budgets', 'docs', 'settings', 'chat']),
};

function canVisitRoute(routeKey) {
  const actor = store.actor;
  if (!actor || actor.kind !== 'staff' || actor.role === 'manager') return true;
  const blocked = ROUTE_ROLE_BLOCK[actor.role];
  return !blocked || !blocked.has(routeKey);
}

const FEATURE_META = {
  financePro: {
    title: 'امکانات مالی پیشرفته',
    desc: 'مدیریت چک‌ها با یادآور سررسید، بودجه‌بندی ماهانه، اسناد مالیاتی و گزارش‌های سود و زیان در پلن «حرفه‌ای» به بالا فعال است.',
    plan: 'pro',
    planName: 'حرفه‌ای',
  },
  bulkExcel: {
    title: 'صفحهٔ اکسل ورود گروهی کالا',
    desc: 'ورود سریع کالاها با صفحهٔ اکسل داخل سایت و وارد کردن فایل‌های .xlsx در پلن «حرفه‌ای» به بالا فعال است.',
    plan: 'pro',
    planName: 'حرفه‌ای',
  },
  shop: {
    title: 'ویترین فروشگاه آنلاین و سفارش‌ها',
    desc: 'ساخت صفحهٔ اختصاصی فروشگاه متصل به موجودی انبار و دریافت آنلاین سفارش مشتری‌ها در پلن «حرفه‌ای» به بالا فعال است.',
    plan: 'pro',
    planName: 'حرفه‌ای',
  },
  aiChat: {
    title: 'دستیار هوشمند حسابداری (AI)',
    desc: 'ثبت فاکتور، تغییر قیمت‌ها و تحلیل سود و انبار با دستور فارسی در پلن «هوشمند (VIP)» فعال است.',
    plan: 'vip',
    planName: 'هوشمند (VIP)',
  },
};

function hasFeature(featureKey) {
  if (!featureKey) return true;
  const f = store.tenant?.features;
  if (!f) return true;
  return f[featureKey] !== false;
}

function openUpgradeDrawer(defaultPlan = 'pro') {
  const t = store.tenant || {};
  const s = store.state.settings || {};
  openDrawer({
    title: 'ارتقای پلن یا تمدید اشتراک',
    submitLabel: 'ارسال درخواست به پشتیبانی',
    body: `
      <div id="online-pay-box" class="panel" style="margin-bottom:var(--sp-4);display:none">
        <div style="font-weight:800;margin-bottom:8px">پرداخت آنلاین و فعال‌سازی آنی (<span id="gw-label">درگاه بانکی</span>)</div>
        <div class="form-grid">
          ${select('payPlan', 'انتخاب پلن', [
            { v: 'starter', t: 'پایه (۱۹۹ هزار/ماه — ۱٬۹۹۰ هزار/سال)' },
            { v: 'pro', t: 'حرفه‌ای (۳۴۹ هزار/ماه — ۳٬۴۹۰ هزار/سال)' },
            { v: 'vip', t: 'هوشمند VIP (۵۴۹ هزار/ماه — ۵٬۴۹۰ هزار/سال)' },
          ], defaultPlan)}
          ${select('payPeriod', 'دوره اشتراک', [
            { v: 'monthly', t: 'یک‌ماهه (۳۰ روز)' },
            { v: 'yearly', t: 'یک‌ساله (۳۶۵ روز — ۲ ماه هدیه)' },
          ], 'monthly')}
        </div>
        <button type="button" class="btn btn-primary btn-block" id="start-online-pay" style="margin-top:10px">پرداخت آنلاین و فعال‌سازی فوری</button>
      </div>

      <p class="small muted" style="margin-bottom:12px">یا درخواست خود را برای پشتیبانی ثبت کنید تا پلن یا امکانات دلخواهتان فعال شود:</p>
      <div class="form-grid">
        ${text('name', 'نام و نام خانوادگی', t.name || s.owner || '')}
        ${text('shopName', 'نام مغازه', t.shopName || s.shop || '')}
        ${text('phone', 'شماره تماس', t.phone || s.phone || '', { attrs: 'dir="ltr" inputmode="tel"' })}
        ${text('email', 'ایمیل (اختیاری)', t.email || '', { attrs: 'dir="ltr" inputmode="email"' })}
        ${select('plan', 'پلن مورد نظر', [
          { v: 'starter', t: 'پایه (۱۹۹ هزار تومان / ماه)' },
          { v: 'pro', t: 'حرفه‌ای (۳۴۹ هزار تومان / ماه)' },
          { v: 'vip', t: 'هوشمند VIP (۵۴۹ هزار تومان / ماه)' },
        ], defaultPlan, { span: true })}
        ${textarea('note', 'توضیحات یا ماژول‌های دلخواه (اختیاری)', t.username ? `نام کاربری فعلی: ${t.username}` : '')}
      </div>
      <div class="gate-error" id="upg-err" style="margin-top:8px"></div>`,
    onMount(form) {
      api.paymentStatus().then((gw) => {
        if (!gw?.configured || t.id === 'default') return;
        const box = $('#online-pay-box', form);
        if (box) box.style.display = '';
        const lbl = $('#gw-label', form);
        if (lbl) lbl.textContent = gw.label + (gw.sandbox ? ' — حالت تست' : '');
      }).catch(() => {});

      $('#start-online-pay', form)?.addEventListener('click', async () => {
        const payBtn = $('#start-online-pay', form);
        const errEl = $('#upg-err', form);
        if (errEl) errEl.textContent = '';
        payBtn.disabled = true;
        payBtn.textContent = 'در حال اتصال به درگاه بانکی…';
        try {
          const res = await api.paymentStart({
            plan: $('[name=payPlan]', form)?.value || defaultPlan,
            period: $('[name=payPeriod]', form)?.value || 'monthly',
          });
          if (res.payUrl) location.href = res.payUrl;
        } catch (err) {
          if (errEl) errEl.textContent = err.message || 'اتصال به درگاه ممکن نشد.';
          payBtn.disabled = false;
          payBtn.textContent = 'پرداخت آنلاین و فعال‌سازی فوری';
        }
      });
    },
    onSubmit(vals, { form, close }) {
      const errEl = $('#upg-err', form);
      if (errEl) errEl.textContent = '';
      const btn = form.closest('.drawer')?.querySelector('[data-submit]');
      if (btn) btn.disabled = true;
      api.requestPanel(vals)
        .then(() => {
          toast('درخواست ارتقا ثبت شد؛ به‌زودی با شما تماس می‌گیریم.', 'green');
          close();
        })
        .catch((err) => {
          if (errEl) errEl.textContent = err.message || 'خطا در ارسال درخواست';
        })
        .finally(() => {
          if (btn) btn.disabled = false;
        });
      return false;
    },
  });
}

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
          const locked = !hasFeature(ROUTE_FEATURE[item.key]);
          return `<button type="button" class="mobile-menu-item${item.key === ui.route ? ' is-active' : ''}" data-menu-route="${item.key}">
            <span class="ico">${icon(item.icon, 20)}</span>
            <span class="txt">${esc(item.label)}</span>
            ${locked ? '<span class="badge" style="opacity:.7">ارتقا</span>' : (count ? `<span class="badge">${faNum(count)}</span>` : '')}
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
      ${group.items.filter((i) => canVisitRoute(i.key)).map((item) => {
        const count = item.badge?.(state) || 0;
        const locked = !hasFeature(ROUTE_FEATURE[item.key]);
        return `<button type="button" class="nav-item" data-route="${item.key}"${item.key === ui.route ? ' aria-current="page"' : ''} title="${esc(item.label)}">
          <span class="ico">${icon(item.icon, 19)}</span>
          <span class="txt">${esc(item.label)}</span>
          ${locked ? '<span class="badge" style="opacity:.7">ارتقا</span>' : (count ? `<span class="badge">${faNum(count)}</span>` : '')}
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

  $('#brand-name').textContent = state.settings.shop || store.tenant?.shopName || 'حساب‌یار';
  $('#brand-sub').textContent = store.actor?.kind === 'staff'
    ? `${STAFF_ROLE_LABELS[store.actor.role] || store.actor.role}: ${store.actor.name}`
    : (state.settings.owner || store.tenant?.name || 'حسابداری مغازه');
  const verEl = $('#brand-ver');
  if (verEl) {
    if (store.tenant?.planName) {
      const daysTxt = store.tenant.daysLeft !== null && store.tenant.daysLeft !== undefined
        ? ` · ${faNum(store.tenant.daysLeft)} روز`
        : '';
      verEl.textContent = `${store.tenant.planName}${daysTxt}`;
    } else {
      verEl.textContent = 'نسخه ۲.۲';
    }
  }
}

function planNoticeHtml() {
  const t = store.tenant;
  if (!t || t.daysLeft === null || t.daysLeft === undefined) return '';
  if (t.plan !== 'trial' && t.daysLeft > 5) return '';
  const tone = t.daysLeft <= 2 ? 'orange' : 'blue';
  const msg = t.plan === 'trial'
    ? `دورهٔ آزمایشی رایگان شما فعال است — <b>${faNum(t.daysLeft)} روز</b> باقی مانده (سقف ${faNum(t.features?.maxProducts || 50)} کالا).`
    : `تنها <b>${faNum(t.daysLeft)} روز</b> تا پایان اعتبار اشتراک «${esc(t.planName || '')}» باقی مانده است.`;
  return `<div style="margin-bottom:var(--sp-4)">${banner(
    msg,
    tone,
    icon('clock'),
    '<button type="button" class="btn btn-sm btn-primary" data-open-upgrade="pro">ارتقا / تمدید</button>',
  )}</div>`;
}

function lockedViewHtml(featureKey) {
  const meta = FEATURE_META[featureKey] || {
    title: 'این بخش در پلن فعلی قفل است',
    desc: 'برای استفاده از این امکان، پلن خود را ارتقا دهید.',
    plan: 'pro',
    planName: 'حرفه‌ای',
  };
  return card({
    body: `
      <div class="empty" style="padding:36px 16px">
        <div class="ico" aria-hidden="true">${icon('sparkle', 32)}</div>
        <div class="t">${esc(meta.title)}</div>
        <div class="small" style="max-width:460px;margin:8px auto 18px;line-height:1.8">${esc(meta.desc)}</div>
        <div class="cluster" style="justify-content:center;gap:10px">
          <button type="button" class="btn btn-primary" data-open-upgrade="${esc(meta.plan)}">درخواست ارتقا به پلن ${esc(meta.planName)}</button>
          <a class="btn" href="/#pricing" target="_blank" rel="noopener">مقایسه پلن‌ها و قیمت</a>
        </div>
      </div>`,
  });
}

function render() {
  const view = VIEWS[ui.route];
  const page = $('#page');
  const subtitle = typeof view.subtitle === 'function' ? view.subtitle(ctx) : '';
  const reqFeature = ROUTE_FEATURE[ui.route];
  const roleDenied = !canVisitRoute(ui.route);
  const locked = !roleDenied && !hasFeature(reqFeature);

  const roleDeniedHtml = card({
    body: `<div class="empty" style="padding:36px 16px">
      <div class="ico" aria-hidden="true">${icon('alert', 30)}</div>
      <div class="t">دسترسی این بخش برای نقش «${esc(STAFF_ROLE_LABELS[store.actor?.role] || 'همکار')}» محدود شده است</div>
      <div class="small" style="margin:8px 0 16px">برای دسترسی به گزارش‌های مالی، کارت‌های بانکی یا تنظیمات با مدیر فروشگاه هماهنگ کنید.</div>
      <button type="button" class="btn btn-primary" data-go="dashboard">بازگشت به داشبورد</button>
    </div>`,
  });

  page.innerHTML = `
    <div class="page-inner">
      ${planNoticeHtml()}
      <div class="page-head">
        <div>
          <h1>${esc(view.title)}</h1>
          ${subtitle ? `<div class="title-sub">${esc(subtitle)}</div>` : ''}
        </div>
        <div class="actions">${!locked && !roleDenied && view.actions ? view.actions(ctx) : ''}</div>
      </div>
      <div id="view-root">${roleDenied ? roleDeniedHtml : (locked ? lockedViewHtml(reqFeature) : view.render(ctx))}</div>
    </div>`;

  if (!locked && !roleDenied) view.mount?.($('.page-inner', page), ctx);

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
  if (status.error) { chip.dataset.state = 'error'; chip.title = status.error; label.textContent = 'خطای اتصال'; return; }
  chip.title = 'همگام‌سازی دوباره';
  chip.dataset.state = 'ok';
  if (status.pending) { label.textContent = `${faNum(status.pending)} در صف`; return; }
  label.textContent = status.lastSync ? 'همگام' : 'آماده';
}

/* --------------------------------- ورود --------------------------------- */

function showGate(message = '') {
  $('#app').classList.add('is-hidden');
  $('#gate').classList.remove('is-hidden');
  $('#gate-error').textContent = message;
  ($('#gate-user') || $('#gate-pass'))?.focus();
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
    const upg = e.target.closest('[data-open-upgrade]');
    if (upg) openUpgradeDrawer(upg.dataset.openUpgrade || 'pro');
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

  $('#sync-chip').addEventListener('click', () => {
    if (store.status.error) toast(store.status.error, 'red');
    store.sync();
  });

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
  store.addEventListener('unauthorized', (e) => {
    auth.token = '';
    seenOrderIds = null;
    showGate(e.detail || 'ورود منقضی شده است؛ دوباره وارد شوید.');
  });
}

function bindGate() {
  $('#gate-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const button = $('#gate-submit');
    const username = ($('#gate-user')?.value || '').trim();
    const password = $('#gate-pass').value;
    if (!password) { $('#gate-error').textContent = 'رمز عبور را وارد کنید.'; return; }
    button.disabled = true;
    button.textContent = 'در حال ورود…';
    try {
      const prevTenantId = store.tenant?.id || '';
      const res = await api.login(username, password);
      if (prevTenantId && res.tenant?.id && prevTenantId !== res.tenant.id) {
        store.clearLocal();
      }
      auth.token = res.token;
      store.setTenant(res.tenant || null);
      store.setActor(res.actor || null);
      $('#gate-pass').value = '';
      $('#gate-error').textContent = '';
      await store.bootstrap();
      await showApp({ skipSync: true });
      toast(`خوش آمدید${res.tenant?.name ? `، ${res.tenant.name}` : ''}`, 'green');
    } catch (err) {
      $('#gate-error').textContent = err.status === 401
        ? (err.message || 'نام کاربری یا رمز عبور نادرست است.')
        : (err.message || 'خطا در اتصال به سرور.');
    } finally {
      button.disabled = false;
      button.textContent = 'ورود به پنل';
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
    const sess = await api.session();
    if (sess.tenant) store.setTenant(sess.tenant);
    if (sess.actor) store.setActor(sess.actor);
    await showApp();
  } catch (err) {
    if (err.status === 401 || err.code === 'subscription_expired' || err.code === 'account_suspended') {
      auth.token = '';
      showGate(err.message || 'برای ادامه، دوباره وارد شوید.');
    } else {
      await showApp(); // آفلاین: با کش محلی ادامه می‌دهیم
    }
  }
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}

boot();
