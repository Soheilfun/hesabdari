/**
 * admin.js — پنل مدیریت حساب‌یار (مدیریت پنل کاربران، تأیید درخواست‌ها و سطح دسترسی امکانات).
 */

import { esc, faNum, isoToJalali, money, normText, tsToLocalIso } from './core.js';
import {
  $, banner, card, checkbox, chip, confirmDialog, empty, icon, number, openDrawer,
  rowActions, select, stat, table, tabs, text, toast,
} from './ui.js';

const TOKEN_KEY = 'hesabyar.admin.token';

const state = {
  tab: 'tenants',
  query: '',
  filter: 'all',
  data: null,
};

const getToken = () => localStorage.getItem(TOKEN_KEY) || '';
const setToken = (tok) => {
  if (tok) localStorage.setItem(TOKEN_KEY, tok);
  else localStorage.removeItem(TOKEN_KEY);
};

async function adminApi(path, { method = 'GET', body } = {}) {
  const res = await fetch(`/api/admin/${path}`, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(getToken() ? { authorization: `Bearer ${getToken()}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(payload?.error?.message || `خطای ${res.status}`);
    err.status = res.status;
    err.code = payload?.error?.code || 'http_error';
    throw err;
  }
  return payload;
}

/* ----------------------------- کمکی‌های نمایش ----------------------------- */

const planMap = () => Object.fromEntries((state.data?.plans || []).map((p) => [p.key, p]));

function planTone(key) {
  if (key === 'vip') return 'green';
  if (key === 'pro') return 'blue';
  if (key === 'starter') return 'orange';
  return '';
}

function tenantStatusChip(t) {
  if (t.status === 'suspended') return chip('مسدود', 'red');
  if (t.expired) return chip('منقضی شده', 'orange');
  if (t.plan === 'trial') return chip('آزمایشی', 'blue');
  return chip('فعال', 'green');
}

function expiryLabel(t) {
  if (!t.expiresAt) return '<span class="muted">نامحدود</span>';
  const jDate = faNum(isoToJalali(tsToLocalIso(t.expiresAt)));
  if (t.expired) return `<span style="color:var(--red)">منقضی</span><div class="tiny muted nums">${jDate}</div>`;
  return `<b class="nums">${faNum(t.daysLeft)} روز</b><div class="tiny muted nums">تا ${jDate}</div>`;
}

function featureSummary(t) {
  const f = t.features || {};
  const tags = [];
  if (f.financePro) tags.push('مالی پیشرفته');
  if (f.bulkExcel) tags.push('اکسل');
  if (f.shop) tags.push('فروشگاه');
  if (f.aiChat) tags.push(`هوش مصنوعی (${f.aiMonthlyLimit > 0 ? faNum(f.aiMonthlyLimit) : '∞'})`);
  if (!tags.length) tags.push('امکانات پایه');
  return `<div class="mini-tags">${tags.map((x) => `<span class="mini-tag">${esc(x)}</span>`).join('')}</div>`;
}

function suggestUsername(req) {
  const raw = (req.email ? req.email.split('@')[0] : '') || req.phone || 'shop';
  const clean = raw.toLowerCase().replace(/[^a-z0-9_]/g, '');
  if (clean.length >= 3) return clean.slice(0, 20);
  const digits = String(req.phone || '').replace(/\D/g, '').slice(-6);
  return `shop_${digits || Math.floor(1000 + Math.random() * 9000)}`;
}

function randomPass(len = 8) {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  const arr = new Uint8Array(len);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => chars[b % chars.length]).join('');
}

/* ---------------------------- کشوی ساخت / ویرایش ---------------------------- */

function openTenantDrawer(existing = null, fromRequest = null) {
  const plans = state.data?.plans || [];
  const featureLabels = state.data?.featureLabels || {};
  const isEdit = !!existing;

  const initialPlanKey = existing?.plan || fromRequest?.plan || 'pro';
  const initialPlan = planMap()[initialPlanKey] || plans[0];
  const initialFeatures = existing?.features || initialPlan?.features || {};

  const planOpts = plans.map((p) => ({
    v: p.key,
    t: `${p.name} (${p.priceMonthly ? `${money(p.priceMonthly)} ت/ماه` : 'رایگان'})`,
  }));

  const featChecks = Object.entries(featureLabels).map(([key, label]) =>
    checkbox(`feat_${key}`, label, !!initialFeatures[key], { span: true }),
  ).join('');

  const body = `
    ${fromRequest ? banner(`ساخت پنل برای درخواست <b>${esc(fromRequest.name)}</b> (${esc(fromRequest.shopName)})`, 'blue') : ''}
    <div class="form-grid" style="margin-top:10px">
      ${text('name', 'نام و نام خانوادگی', existing?.name || fromRequest?.name || '', { placeholder: 'مثلاً علی رضایی' })}
      ${text('shopName', 'نام مغازه / کسب‌وکار', existing?.shopName || fromRequest?.shopName || '', { placeholder: 'مثلاً ابزارفروشی رضایی' })}
      ${text('username', 'نام کاربری (انگلیسی)', existing?.username || (fromRequest ? suggestUsername(fromRequest) : ''), {
        placeholder: 'مثلاً abzar_rezaei',
        attrs: `dir="ltr"${isEdit ? ' disabled' : ''}`,
        hint: isEdit ? 'نام کاربری قابل تغییر نیست.' : 'حروف انگلیسی، عدد یا _ (حداقل ۳ کاراکتر)',
      })}
      ${text('password', isEdit ? 'رمز عبور جدید (اختیاری)' : 'رمز عبور ورود', isEdit ? '' : randomPass(8), {
        placeholder: isEdit ? 'برای بدون تغییر خالی بگذارید' : 'حداقل ۶ کاراکتر',
        attrs: 'dir="ltr"',
      })}
      ${text('phone', 'شماره موبایل', existing?.phone || fromRequest?.phone || '', { placeholder: '09123456789', attrs: 'dir="ltr" inputmode="tel"' })}
      ${text('email', 'ایمیل (اختیاری)', existing?.email || fromRequest?.email || '', { placeholder: 'name@example.com', attrs: 'dir="ltr" inputmode="email"' })}
      ${select('plan', 'پلن اشتراک', planOpts, initialPlanKey)}
      ${isEdit
        ? select('status', 'وضعیت حساب', [
            { v: 'active', t: 'فعال' },
            { v: 'suspended', t: 'مسدود (غیرفعال)' },
          ], existing.status || 'active')
        : number('durationDays', 'مدت اعتبار (روز)', String(initialPlan?.durationDays ?? 30), {
            placeholder: '30',
            hint: '۰ یعنی نامحدود (دائمی)',
          })}
      ${isEdit ? select('expiryAction', 'تغییر مهلت اشتراک', [
        { v: 'keep', t: 'بدون تغییر' },
        { v: 'add30', t: 'تمدید +۳۰ روز (یک ماهه)' },
        { v: 'add90', t: 'تمدید +۹۰ روز (سه‌ماهه)' },
        { v: 'add365', t: 'تمدید +۳۶۵ روز (یک‌ساله)' },
        { v: 'unlimited', t: 'تبدیل به اشتراک نامحدود' },
      ], 'keep', { span: true }) : ''}
    </div>

    <div class="feat-box">
      <h4>امکانات اختصاصی این پنل (قیمت‌گذاری ماژولار)</h4>
      <div class="tiny muted" style="margin-bottom:8px">با تغییر پلن، گزینه‌های زیر روی پیش‌فرض پلن تنظیم می‌شوند؛ اما می‌توانید هر بخش را جداگانه باز یا قفل کنید.</div>
      <div class="feat-grid">${featChecks}</div>
      <div class="form-grid" style="margin-top:10px">
        ${number('maxProducts', 'سقف کالا (-1 نامحدود)', String(initialFeatures.maxProducts ?? -1))}
        ${number('maxInvoices', 'سقف فاکتور (-1 نامحدود)', String(initialFeatures.maxInvoices ?? -1))}
        ${number('aiMonthlyLimit', 'سقف ماهانه پیام AI', String(initialFeatures.aiMonthlyLimit ?? 0))}
      </div>
    </div>
    <div class="gate-error" id="drawer-err" style="margin-top:10px"></div>
  `;

  openDrawer({
    title: isEdit ? `ویرایش پنل «${existing.shopName || existing.username}»` : 'ساخت پنل کاربری جدید',
    submitLabel: isEdit ? 'ذخیره تغییرات' : 'ساخت و فعال‌سازی پنل',
    body,
    onMount(form) {
      const planSelect = $('select[name="plan"]', form);
      planSelect?.addEventListener('change', () => {
        const p = planMap()[planSelect.value];
        if (!p) return;
        const durEl = $('input[name="durationDays"]', form);
        if (durEl) durEl.value = String(p.durationDays ?? 30);
        Object.keys(featureLabels).forEach((k) => {
          const chk = $(`input[name="feat_${k}"]`, form);
          if (chk) chk.checked = !!p.features[k];
        });
        const mp = $('input[name="maxProducts"]', form);
        const mi = $('input[name="maxInvoices"]', form);
        const ai = $('input[name="aiMonthlyLimit"]', form);
        if (mp) mp.value = String(p.features.maxProducts ?? -1);
        if (mi) mi.value = String(p.features.maxInvoices ?? -1);
        if (ai) ai.value = String(p.features.aiMonthlyLimit ?? 0);
      });
    },
    onSubmit(vals, { form, close }) {
      const errEl = $('#drawer-err', form);
      if (errEl) errEl.textContent = '';

      const features = {};
      Object.keys(featureLabels).forEach((k) => {
        features[k] = !!vals[`feat_${k}`];
      });
      const mp = Number(vals.maxProducts);
      const mi = Number(vals.maxInvoices);
      const ai = Number(vals.aiMonthlyLimit);
      features.maxProducts = Number.isFinite(mp) ? mp : -1;
      features.maxInvoices = Number.isFinite(mi) ? mi : -1;
      features.aiMonthlyLimit = Number.isFinite(ai) ? Math.max(0, ai) : 0;

      const submitBtn = form.closest('.drawer')?.querySelector('[data-submit]');
      if (submitBtn) submitBtn.disabled = true;

      const run = async () => {
        try {
          if (isEdit) {
            const payload = {
              name: vals.name,
              shopName: vals.shopName,
              phone: vals.phone,
              email: vals.email,
              plan: vals.plan,
              status: vals.status,
              features,
            };
            if (vals.password) payload.password = vals.password;
            if (vals.expiryAction === 'add30') payload.addDays = 30;
            else if (vals.expiryAction === 'add90') payload.addDays = 90;
            else if (vals.expiryAction === 'add365') payload.addDays = 365;
            else if (vals.expiryAction === 'unlimited') payload.unlimited = true;

            await adminApi(`tenants/${encodeURIComponent(existing.id)}`, { method: 'PUT', body: payload });
            toast('تغییرات پنل ذخیره شد', 'green');
          } else {
            const payload = {
              name: vals.name,
              shopName: vals.shopName,
              username: vals.username,
              password: vals.password,
              phone: vals.phone,
              email: vals.email,
              plan: vals.plan,
              durationDays: Number(vals.durationDays) || 0,
              features,
              ...(fromRequest ? { requestId: fromRequest.id } : {}),
            };
            const res = await adminApi('tenants', { method: 'POST', body: payload });
            const info = `نام کاربری: ${res.tenant.username} | رمز: ${vals.password}`;
            try { await navigator.clipboard.writeText(info); } catch { /* ignore */ }
            toast(`پنل «${res.tenant.username}» ساخته شد (مشخصات ورود کپی شد)`, 'green');
          }
          close();
          await loadOverview();
        } catch (err) {
          if (errEl) errEl.textContent = err.message || 'خطا در ذخیره اطلاعات';
        } finally {
          if (submitBtn) submitBtn.disabled = false;
        }
      };

      void run();
      return false; // کشو تا اتمام درخواست باز می‌ماند
    },
  });
}

/* ------------------------------- رندر بخش‌ها ------------------------------- */

function renderTenantsTab() {
  const all = state.data?.tenants || [];
  const q = normText(state.query);
  const list = all.filter((t) => {
    if (state.filter === 'active' && (t.status !== 'active' || t.expired)) return false;
    if (state.filter === 'trial' && t.plan !== 'trial') return false;
    if (state.filter === 'expired' && !t.expired) return false;
    if (state.filter === 'suspended' && t.status !== 'suspended') return false;
    if (!q) return true;
    return normText(`${t.name} ${t.shopName} ${t.username} ${t.email} ${t.phone} ${t.planName}`).includes(q);
  });

  const rows = list.map((t) => {
    const shopLink = t.features?.shop && t.slug
      ? `<a class="tiny ltr" href="/shop.html?s=${encodeURIComponent(t.slug)}" target="_blank" rel="noopener">/shop.html?s=${esc(t.slug)}</a>`
      : '<span class="tiny muted">فروشگاه قفل</span>';
    return {
      _id: t.id,
      shop: `<b>${esc(t.shopName || '—')}</b><div class="tiny muted">${esc(t.name || '')}</div>`,
      user: `<div class="ltr"><b>@${esc(t.username)}</b></div>${shopLink}`,
      contact: `${t.phone ? `<a class="nums" href="tel:${esc(t.phone)}">${faNum(esc(t.phone))}</a>` : '—'}${t.email ? `<div class="tiny muted ltr">${esc(t.email)}</div>` : ''}`,
      plan: `${chip(t.planName || t.plan, planTone(t.plan))}${featureSummary(t)}`,
      expiry: expiryLabel(t),
      status: tenantStatusChip(t),
      actions: rowActions([
        { icon: icon('edit'), title: 'ویرایش و امکانات', attrs: `data-edit-tenant="${esc(t.id)}"` },
        { icon: icon('clock'), title: 'تمدید +۳۰ روز', attrs: `data-extend-tenant="${esc(t.id)}"` },
        {
          icon: icon('power'),
          title: t.status === 'suspended' ? 'فعال‌سازی حساب' : 'مسدود کردن حساب',
          attrs: `data-toggle-tenant="${esc(t.id)}"`,
        },
        { icon: icon('trash'), title: 'حذف کامل پنل و داده‌ها', attrs: `data-del-tenant="${esc(t.id)}"`, danger: true },
      ]),
    };
  });

  return `
    <div class="admin-toolbar">
      <div class="search-box">
        <input id="adm-search" type="search" value="${esc(state.query)}" placeholder="جست‌وجوی نام مغازه، نام کاربری، موبایل یا ایمیل…" />
      </div>
      <div class="select-wrap" style="min-width:150px">
        <select id="adm-filter" aria-label="فیلتر وضعیت">
          <option value="all"${state.filter === 'all' ? ' selected' : ''}>همه پنل‌ها</option>
          <option value="active"${state.filter === 'active' ? ' selected' : ''}>فقط فعال</option>
          <option value="trial"${state.filter === 'trial' ? ' selected' : ''}>آزمایشی ۷ روزه</option>
          <option value="expired"${state.filter === 'expired' ? ' selected' : ''}>منقضی شده</option>
          <option value="suspended"${state.filter === 'suspended' ? ' selected' : ''}>مسدود شده</option>
        </select>
      </div>
      <button type="button" class="btn btn-primary" data-new-tenant>+ ساخت پنل جدید</button>
    </div>
    ${card({
      body: table([
        { key: 'shop', label: 'مغازه و مدیر' },
        { key: 'user', label: 'نام کاربری و فروشگاه' },
        { key: 'contact', label: 'تماس و ایمیل' },
        { key: 'plan', label: 'پلن و امکانات' },
        { key: 'expiry', label: 'اعتبار' },
        { key: 'status', label: 'وضعیت' },
        { key: 'actions', label: '' },
      ], rows, {
        emptyState: empty(
          'هنوز پنل کاربری ساخته نشده است',
          'با دکمه «ساخت پنل جدید» می‌توانید برای مشتری‌ها پنل بسازید یا از تب «درخواست‌ها» یک درخواست را تأیید کنید.',
          icon('users', 28),
          '<button type="button" class="btn btn-primary" data-new-tenant>+ ساخت اولین پنل</button>',
        ),
      }),
      tight: true,
    })}
  `;
}

function renderRequestsTab() {
  const list = state.data?.requests || [];
  const pMap = planMap();
  const statusMap = {
    new: { label: 'درخواست جدید', tone: 'blue' },
    approved: { label: 'تأیید و ساخته شده', tone: 'green' },
    rejected: { label: 'رد شده', tone: 'red' },
  };

  const rows = list.map((r) => {
    const st = statusMap[r.status] || statusMap.new;
    const planName = pMap[r.plan]?.name || r.plan;
    return {
      _id: r.id,
      date: `<span class="nums">${faNum(isoToJalali(tsToLocalIso(r.createdAt)))}</span>`,
      shop: `<b>${esc(r.shopName)}</b><div class="tiny muted">${esc(r.name)}</div>`,
      contact: `<a class="nums" href="tel:${esc(r.phone)}">${faNum(esc(r.phone))}</a>${r.email ? `<div class="tiny muted ltr">${esc(r.email)}</div>` : ''}`,
      plan: chip(planName, planTone(r.plan)),
      note: `<span class="small muted">${esc(r.note || '—')}</span>`,
      status: chip(st.label, st.tone),
      actions: rowActions([
        ...(r.status !== 'approved' ? [
          { icon: icon('check'), title: 'تأیید و ساخت پنل', attrs: `data-approve-req="${esc(r.id)}"` },
        ] : []),
        ...(r.status === 'new' ? [
          { icon: icon('close'), title: 'رد کردن درخواست', attrs: `data-reject-req="${esc(r.id)}"` },
        ] : []),
        { icon: icon('trash'), title: 'حذف درخواست', attrs: `data-del-req="${esc(r.id)}"`, danger: true },
      ]),
    };
  });

  return card({
    title: 'درخواست‌های ثبت‌شده از صفحه اصلی',
    body: table([
      { key: 'date', label: 'تاریخ' },
      { key: 'shop', label: 'نام و کسب‌وکار' },
      { key: 'contact', label: 'تماس و ایمیل' },
      { key: 'plan', label: 'پلن درخواستی' },
      { key: 'note', label: 'توضیحات' },
      { key: 'status', label: 'وضعیت' },
      { key: 'actions', label: '' },
    ], rows, {
      emptyState: empty(
        'درخواستی ثبت نشده است',
        'وقتی بازدیدکنندگان در صفحه اصلی فرم «درخواست پنل» را پر کنند، اینجا نمایش داده می‌شود.',
        icon('doc', 28),
      ),
    }),
    tight: true,
  });
}

function renderPaymentsTab() {
  const list = state.data?.payments || [];
  const gw = state.data?.paymentStatus || { configured: false, label: '' };
  const stMap = {
    paid: { label: 'موفق', tone: 'green' },
    pending: { label: 'در انتظار', tone: 'orange' },
    failed: { label: 'ناموفق / لغو', tone: 'red' },
  };
  const rows = list.map((p) => {
    const st = stMap[p.status] || stMap.pending;
    return {
      date: `<span class="nums">${faNum(isoToJalali(tsToLocalIso(p.paidAt || p.createdAt)))}</span>`,
      shop: `<b>${esc(p.shopName)}</b>${p.username ? `<div class="tiny muted ltr">@${esc(p.username)}</div>` : ''}`,
      plan: `${chip(p.planName, planTone(p.plan))} <span class="tiny muted">${p.period === 'yearly' ? 'سالانه' : 'ماهانه'}</span>`,
      amount: `<b class="nums">${money(p.amount)} ت</b>`,
      ref: p.refId ? `<span class="ltr">${esc(p.refId)}</span>${p.cardPan ? `<div class="tiny muted ltr">${esc(p.cardPan)}</div>` : ''}` : '—',
      status: chip(st.label, st.tone),
    };
  });

  return `
    ${gw.configured
      ? banner(`درگاه پرداخت آنلاین فعال است: <b>${esc(gw.label)}</b>${gw.sandbox ? ' (حالت آزمایشی Sandbox)' : ''}`, 'green')
      : banner('درگاه پرداخت آنلاین هنوز متصل نشده است. در کلودفلر متغیر <span class="ltr">ZARINPAL_MERCHANT_ID</span> یا <span class="ltr">ZIBAL_MERCHANT_ID</span> را تنظیم کنید.', 'orange')}
    <div style="height:12px"></div>
    ${card({
      title: 'تراکنش‌های پرداخت آنلاین اشتراک',
      body: table([
        { key: 'date', label: 'تاریخ' },
        { key: 'shop', label: 'فروشگاه' },
        { key: 'plan', label: 'پلن و دوره' },
        { key: 'amount', label: 'مبلغ', num: true },
        { key: 'ref', label: 'کد پیگیری' },
        { key: 'status', label: 'وضعیت' },
      ], rows, { emptyState: empty('هنوز پرداخت آنلاینی ثبت نشده است', 'پس از اتصال زرین‌پال یا زیبال، پرداخت کاربران اینجا ثبت و اشتراکشان خودکار فعال می‌شود.', icon('wallet', 28)) }),
      tight: true,
    })}`;
}

function renderPlansTab() {
  const plans = state.data?.plans || [];
  const email = state.data?.emailStatus || { configured: false, provider: null, from: '' };
  const gw = state.data?.paymentStatus || { configured: false, label: '', sandbox: false };

  const rows = plans.map((p) => ({
    name: `<b>${esc(p.name)}</b> <span class="tiny muted">(${esc(p.badge || '')})</span>`,
    monthly: p.priceMonthly ? `<span class="nums">${money(p.priceMonthly)} تومان</span>` : 'رایگان',
    yearly: p.priceYearly ? `<span class="nums">${money(p.priceYearly)} تومان</span>` : '—',
    limits: p.features.maxProducts > 0
      ? `${faNum(p.features.maxProducts)} کالا / ${faNum(p.features.maxInvoices)} فاکتور`
      : 'نامحدود',
    modules: featureSummary({ features: p.features }),
  }));

  return `
    ${card({
      title: 'جدول تعرفه‌ها و بسته‌های پیش‌فرض',
      body: table([
        { key: 'name', label: 'پلن' },
        { key: 'monthly', label: 'ماهانه' },
        { key: 'yearly', label: 'سالانه (۲ ماه هدیه)' },
        { key: 'limits', label: 'سقف کالا و فاکتور' },
        { key: 'modules', label: 'ماژول‌های فعال' },
      ], rows),
      tight: true,
    })}

    <div style="height:16px"></div>

    ${card({
      title: 'وضعیت سرویس ایمیل و متغیرهای Cloudflare Worker',
      body: `
        ${email.configured
          ? banner(`سرویس ارسال کد تأیید ایمیل متصل است (${esc(email.provider)} — فرستنده: <span class="ltr">${esc(email.from)}</span>).`, 'green')
          : banner('سرویس ایمیل هنوز تنظیم نشده است. برای ارسال خودکار کد ۶ رقمی به ایمیل ثبت‌نام‌کنندگان دوره ۷ روزه، یکی از دو سرویس رایگان <b>Resend</b> یا <b>Brevo</b> را در Secrets کلودفلر ثبت کنید.', 'orange')}
        <div class="secret-list">
          <div class="secret-row">
            <div><b class="ltr">ADMIN_PASSWORD</b><div class="tiny muted">رمز ورود اختصاصی به همین پنل مدیریت (اگر نگذارید، همان APP_PASSWORD استفاده می‌شود)</div></div>
            <span class="chip">پیشنهادی</span>
          </div>
          <div class="secret-row">
            <div><b class="ltr">RESEND_API_KEY</b> یا <b class="ltr">BREVO_API_KEY</b><div class="tiny muted">کلید API برای ارسال کد تأیید ۶ رقمی ایمیل (Resend: ۳۰۰۰ ایمیل/ماه رایگان — Brevo: ۳۰۰ ایمیل/روز رایگان)</div></div>
            <span class="chip" data-tone="${email.configured ? 'green' : 'orange'}">${email.configured ? 'تنظیم شده' : 'نیاز به تنظیم'}</span>
          </div>
          <div class="secret-row">
            <div><b class="ltr">EMAIL_FROM</b><div class="tiny muted">آدرس ایمیل فرستندهٔ تأییدشده، مثلاً <span class="ltr">HesabYar &lt;noreply@xevora.ir&gt;</span></div></div>
            <span class="chip">الزامی برای ایمیل</span>
          </div>
          <div class="secret-row">
            <div><b class="ltr">ALLOW_DEV_OTP</b><div class="tiny muted">اگر موقتاً <span class="ltr">true</span> بگذارید، قبل از وصل کردن سرویس ایمیل، کد ۶ رقمی برای تست روی صفحه نمایش داده می‌شود</div></div>
            <span class="chip">فقط تست</span>
          </div>
          <div class="secret-row">
            <div><b class="ltr">ZARINPAL_MERCHANT_ID</b> یا <b class="ltr">ZIBAL_MERCHANT_ID</b><div class="tiny muted">مرچنت‌کد درگاه پرداخت زرین‌پال یا زیبال برای خرید و تمدید خودکار اشتراک</div></div>
            <span class="chip" data-tone="${gw.configured ? 'green' : 'orange'}">${gw.configured ? `متصل (${esc(gw.label)})` : 'تنظیم نشده'}</span>
          </div>
          <div class="secret-row">
            <div><b class="ltr">PAYMENT_SANDBOX</b><div class="tiny muted">مقدار <span class="ltr">true</span> برای تست درگاه زرین‌پال/زیبال بدون پول واقعی</div></div>
            <span class="chip">فقط تست</span>
          </div>
        </div>
      `,
    })}
  `;
}

function render() {
  const root = $('#admin-root');
  if (!state.data) {
    root.innerHTML = '<div class="empty"><div class="t">در حال بارگذاری اطلاعات…</div></div>';
    return;
  }

  const s = state.data.stats;
  const email = state.data.emailStatus;

  root.innerHTML = `
    ${!email?.configured ? `
      <div style="margin-bottom:14px">
        ${banner(
          'سرویس ارسال کد تأیید ایمیل هنوز روی سرور تنظیم نشده است. برای فعال شدن ثبت‌نام خودکار ۷ روزه، کلید Resend یا Brevo را در کلودفلر ست کنید.',
          'orange',
          icon('alert'),
          '<button type="button" class="btn btn-sm" data-adm-tab="plans">راهنمای تنظیم ایمیل</button>',
        )}
      </div>` : ''}

    <div class="admin-stats">
      ${stat({ label: 'کل پنل‌ها', value: faNum(s.totalTenants), unit: 'پنل', icon: icon('users', 16) })}
      ${stat({ label: 'پنل‌های فعال', value: faNum(s.activeTenants), unit: 'فعال', tone: 'green', icon: icon('check', 16) })}
      ${stat({ label: 'آزمایشی ۷ روزه', value: faNum(s.trialTenants), unit: 'آزمایشی', tone: 'blue', icon: icon('clock', 16) })}
      ${stat({ label: 'منقضی شده', value: faNum(s.expiredTenants), unit: 'پنل', tone: s.expiredTenants ? 'orange' : '', icon: icon('alert', 16) })}
      ${stat({ label: 'درخواست جدید', value: faNum(s.newRequests), unit: 'درخواست', tone: s.newRequests ? 'red' : 'blue', icon: icon('doc', 16) })}
      ${stat({ label: 'درآمد آنلاین', value: money(s.paidRevenue || 0), unit: 'تومان', tone: 'green', icon: icon('wallet', 16) })}
    </div>

    ${tabs([
      { key: 'tenants', label: `کاربران و پنل‌ها (${faNum(s.totalTenants)})` },
      { key: 'requests', label: `درخواست‌های پنل${s.newRequests ? ` (${faNum(s.newRequests)} جدید)` : ''}` },
      { key: 'payments', label: `پرداخت‌های آنلاین (${faNum((state.data?.payments || []).length)})` },
      { key: 'plans', label: 'تعرفه‌ها، ایمیل و درگاه' },
    ], state.tab, 'data-adm-tab')}

    ${state.tab === 'tenants' ? renderTenantsTab()
      : state.tab === 'requests' ? renderRequestsTab()
      : state.tab === 'payments' ? renderPaymentsTab()
      : renderPlansTab()}
  `;

  // حفظ فوکوس روی کادر جست‌وجو هنگام تایپ
  const searchEl = $('#adm-search');
  if (searchEl) {
    searchEl.addEventListener('input', (e) => {
      state.query = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const next = $('#adm-search');
      if (next) { next.focus(); try { next.setSelectionRange(pos, pos); } catch { /* ignore */ } }
    });
  }
  const filterEl = $('#adm-filter');
  if (filterEl) {
    filterEl.addEventListener('change', (e) => {
      state.filter = e.target.value;
      render();
    });
  }
}

/* ------------------------------- داده و رویداد ------------------------------- */

function showGate(msg = '') {
  $('#admin-app').classList.add('is-hidden');
  $('#admin-gate').classList.remove('is-hidden');
  $('#admin-error').textContent = msg;
  $('#admin-pass').focus();
}

async function loadOverview() {
  try {
    state.data = await adminApi('overview');
    $('#admin-gate').classList.add('is-hidden');
    $('#admin-app').classList.remove('is-hidden');
    render();
  } catch (err) {
    if (err.status === 401) {
      setToken('');
      showGate('نشست مدیریت منقضی شده است. دوباره وارد شوید.');
    } else {
      toast(err.message || 'خطا در دریافت اطلاعات مدیریت', 'red');
    }
  }
}

function bindEvents() {
  $('#admin-gate-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pass = $('#admin-pass').value;
    if (!pass) { $('#admin-error').textContent = 'رمز مدیریت را وارد کنید.'; return; }
    const btn = $('#admin-submit');
    btn.disabled = true;
    btn.textContent = 'در حال بررسی…';
    $('#admin-error').textContent = '';
    try {
      const res = await adminApi('login', { method: 'POST', body: { password: pass } });
      setToken(res.token);
      $('#admin-pass').value = '';
      await loadOverview();
      toast('خوش آمدید مدیر محترم', 'green');
    } catch (err) {
      $('#admin-error').textContent = err.message || 'رمز عبور نادرست است.';
    } finally {
      btn.disabled = false;
      btn.textContent = 'ورود به پنل مدیریت';
    }
  });

  $('#adm-theme').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    localStorage.setItem('hesabyar.theme', next);
  });

  $('#adm-refresh').addEventListener('click', async () => {
    await loadOverview();
    toast('اطلاعات به‌روز شد', 'green');
  });

  $('#adm-logout').addEventListener('click', () => {
    setToken('');
    state.data = null;
    showGate('از پنل مدیریت خارج شدید.');
  });

  $('#admin-root').addEventListener('click', async (e) => {
    const tabBtn = e.target.closest('[data-adm-tab]');
    if (tabBtn) {
      state.tab = tabBtn.dataset.admTab;
      render();
      return;
    }

    if (e.target.closest('[data-new-tenant]')) {
      openTenantDrawer(null, null);
      return;
    }

    const editBtn = e.target.closest('[data-edit-tenant]');
    if (editBtn) {
      const t = (state.data?.tenants || []).find((x) => x.id === editBtn.dataset.editTenant);
      if (t) openTenantDrawer(t, null);
      return;
    }

    const extBtn = e.target.closest('[data-extend-tenant]');
    if (extBtn) {
      const t = (state.data?.tenants || []).find((x) => x.id === extBtn.dataset.extendTenant);
      if (!t) return;
      const ok = await confirmDialog({
        title: `تمدید ۳۰ روزه «${t.shopName || t.username}»؟`,
        message: '۳۰ روز به مهلت اعتبار این پنل اضافه می‌شود.',
        confirmLabel: 'تمدید کن',
        danger: false,
      });
      if (!ok) return;
      try {
        await adminApi(`tenants/${encodeURIComponent(t.id)}`, { method: 'PUT', body: { addDays: 30, status: 'active' } });
        toast('۳۰ روز اعتبار اضافه شد', 'green');
        await loadOverview();
      } catch (err) { toast(err.message, 'red'); }
      return;
    }

    const togBtn = e.target.closest('[data-toggle-tenant]');
    if (togBtn) {
      const t = (state.data?.tenants || []).find((x) => x.id === togBtn.dataset.toggleTenant);
      if (!t) return;
      const nextStatus = t.status === 'suspended' ? 'active' : 'suspended';
      try {
        await adminApi(`tenants/${encodeURIComponent(t.id)}`, { method: 'PUT', body: { status: nextStatus } });
        toast(nextStatus === 'active' ? 'حساب فعال شد' : 'حساب مسدود شد', 'green');
        await loadOverview();
      } catch (err) { toast(err.message, 'red'); }
      return;
    }

    const delBtn = e.target.closest('[data-del-tenant]');
    if (delBtn) {
      const t = (state.data?.tenants || []).find((x) => x.id === delBtn.dataset.delTenant);
      if (!t) return;
      const ok = await confirmDialog({
        title: `حذف کامل پنل «${t.shopName || t.username}»؟`,
        message: 'تمام کالاها، فاکتورها و اطلاعات این کاربر برای همیشه پاک می‌شود و قابل بازگشت نیست.',
        confirmLabel: 'حذف کامل',
        danger: true,
      });
      if (!ok) return;
      try {
        await adminApi(`tenants/${encodeURIComponent(t.id)}`, { method: 'DELETE' });
        toast('پنل و داده‌هایش حذف شد');
        await loadOverview();
      } catch (err) { toast(err.message, 'red'); }
      return;
    }

    const appReq = e.target.closest('[data-approve-req]');
    if (appReq) {
      const req = (state.data?.requests || []).find((x) => x.id === appReq.dataset.approveReq);
      if (req) openTenantDrawer(null, req);
      return;
    }

    const rejReq = e.target.closest('[data-reject-req]');
    if (rejReq) {
      try {
        await adminApi(`requests/${encodeURIComponent(rejReq.dataset.rejectReq)}`, { method: 'PUT', body: { status: 'rejected' } });
        toast('درخواست رد شد');
        await loadOverview();
      } catch (err) { toast(err.message, 'red'); }
      return;
    }

    const delReq = e.target.closest('[data-del-req]');
    if (delReq) {
      const ok = await confirmDialog({
        title: 'حذف درخواست؟',
        message: 'این درخواست از فهرست پاک می‌شود.',
      });
      if (!ok) return;
      try {
        await adminApi(`requests/${encodeURIComponent(delReq.dataset.delReq)}`, { method: 'DELETE' });
        toast('درخواست حذف شد');
        await loadOverview();
      } catch (err) { toast(err.message, 'red'); }
    }
  });
}

async function boot() {
  bindEvents();
  if (!getToken()) {
    showGate();
    return;
  }
  await loadOverview();
}

boot();
