/**
 * landing.js — منطق صفحهٔ اصلی: تعرفه‌ها، پیش‌نمایش تعاملی، ثبت‌نام ۷ روزه با کد ایمیل و درخواست پنل.
 */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const FA = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];
const faNum = (v) => String(v ?? '').replace(/\d/g, (d) => FA[+d]);
const money = (v) => faNum(Math.round(Number(v) || 0).toLocaleString('en-US')).replace(/,/g, '٬');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const FALLBACK_PLANS = [
  {
    key: 'trial', name: 'آزمایشی ۷ روزه', badge: 'رایگان', priceMonthly: 0, priceYearly: 0,
    tagline: 'تست کامل همهٔ امکانات به مدت ۷ روز بدون نیاز به پرداخت',
    highlights: ['۷ روز دسترسی کامل رایگان', 'تا ۵۰ کالا و ۵۰ فاکتور', 'تست ویترین فروشگاه آنلاین', 'تست صفحهٔ اکسل ورود گروهی', '۱۵ پیام رایگان دستیار هوشمند'],
    features: { financePro: true, bulkExcel: true, shop: true, aiChat: true },
  },
  {
    key: 'starter', name: 'پایه', badge: 'اقتصادی', priceMonthly: 199000, priceYearly: 1990000,
    tagline: 'مناسب مغازه‌های کوچک برای فاکتور، انبار و دخل و خرج روزانه',
    highlights: ['کالا، فاکتور و طرف حساب نامحدود', 'فروش سریع چندردیفی و چاپ فاکتور', 'دفتر درآمد و هزینه و حساب‌ها', 'کار آفلاین و همگام‌سازی چند دستگاه', 'پشتیبان‌گیری و بازیابی کامل'],
    features: { financePro: false, bulkExcel: false, shop: false, aiChat: false },
  },
  {
    key: 'pro', name: 'حرفه‌ای', badge: 'پیشنهادی', popular: true, priceMonthly: 349000, priceYearly: 3490000,
    tagline: 'مناسب فروشگاه‌های فعال؛ همراه با فروشگاه آنلاین، اکسل و دفتر چک',
    highlights: ['تمام امکانات پلن پایه', 'ویترین فروشگاه آنلاین متصل به انبار', 'صفحهٔ اکسل داخل سایت + .xlsx', 'دفتر چک‌ها، بودجه و اسناد مالیاتی', 'گزارش‌های سود و زیان و پرفروش‌ها'],
    features: { financePro: true, bulkExcel: true, shop: true, aiChat: false },
  },
  {
    key: 'vip', name: 'هوشمند (VIP)', badge: 'کامل', priceMonthly: 549000, priceYearly: 5490000,
    tagline: 'تمام امکانات حرفه‌ای + دستیار حسابداری هوشمند با زبان فارسی',
    highlights: ['تمام امکانات پلن حرفه‌ای', 'دستیار هوشمند حسابداری (۳۰۰ پیام/ماه)', 'صدور فاکتور و تغییر قیمت با فارسی', 'تحلیل هوشمند سود و کمبود انبار', 'پشتیبانی اولویت‌دار'],
    features: { financePro: true, bulkExcel: true, shop: true, aiChat: true },
  },
];

let plans = FALLBACK_PLANS;
let billing = 'monthly';
let pendingTrialEmail = '';

/* ------------------------------ پیش‌نمایش تعاملی ------------------------------ */

const MOCKUPS = {
  dashboard: {
    url: 'hesabyar.ir/app.html#/dashboard',
    html: `
      <div class="mk-kpis">
        <div class="mk-kpi green"><div class="k">فروش امروز</div><div class="v nums">۱۸٬۴۵۰٬۰۰۰ <small class="tiny">تومان</small></div></div>
        <div class="mk-kpi blue"><div class="k">موجودی نقد و بانک</div><div class="v nums">۶۴٬۲۰۰٬۰۰۰ <small class="tiny">تومان</small></div></div>
        <div class="mk-kpi orange"><div class="k">سود ناخالص ماه</div><div class="v nums">۳۱٬۸۰۰٬۰۰۰ <small class="tiny">تومان</small></div></div>
        <div class="mk-kpi"><div class="k">طلب از مشتریان</div><div class="v nums">۱۲٬۵۰۰٬۰۰۰ <small class="tiny">تومان</small></div></div>
      </div>
      <div class="mk-bars" aria-hidden="true">
        <span class="g" style="height:55%"></span><span style="height:28%"></span>
        <span class="g" style="height:78%"></span><span style="height:40%"></span>
        <span class="g" style="height:64%"></span><span style="height:35%"></span>
        <span class="g" style="height:92%"></span><span style="height:46%"></span>
        <span class="g" style="height:84%"></span><span style="height:30%"></span>
      </div>`,
  },
  excel: {
    url: 'hesabyar.ir/app.html#/bulk',
    html: `
      <p class="small muted" style="margin:0 0 12px">ستون‌ها را دلخواه انتخاب کنید؛ با <b>Enter</b> یا <b>Space</b> به سلول بعدی بروید یا فایل <code>.xlsx</code> را مستقیم باز کنید:</p>
      <div style="overflow-x:auto">
        <table class="mk-sheet">
          <thead><tr><th>#</th><th>A — نام کالا</th><th>B — قیمت فروش</th><th>C — قیمت خرید</th><th>D — موجودی</th></tr></thead>
          <tbody>
            <tr><td class="nums">۱</td><td>دریل چکشی ۸۰۰ وات</td><td class="nums">۴٬۲۰۰٬۰۰۰</td><td class="nums">۳٬۳۵۰٬۰۰۰</td><td class="nums">۵</td></tr>
            <tr><td class="nums">۲</td><td>پیچ خودکار ۴۰ میلی (بسته)</td><td class="nums">۶۵٬۰۰۰</td><td class="nums">۴۸٬۰۰۰</td><td class="nums act">۴۰</td></tr>
            <tr><td class="nums">۳</td><td>آچار فرانسه ۱۰ اینچ</td><td class="nums">۳۸۰٬۰۰۰</td><td class="nums muted">خودکار: ۳۰۴٬۰۰۰</td><td class="nums">۱۲</td></tr>
          </tbody>
        </table>
      </div>`,
  },
  ai: {
    url: 'hesabyar.ir/app.html#/chat',
    html: `
      <div class="mk-chat">
        <div class="mk-msg me">۱۰ تا پیچ خودکار ۴۰ فروختم به حسن رضایی نسیه، فاکتور بزن</div>
        <div class="mk-msg bot">
          <div>کالا و مشتری را پیدا کردم. قبل از ثبت نهایی، تأیید می‌کنید؟</div>
          <div class="mk-confirm">
            <b>فاکتور فروش به نام حسن رضایی — #۱۰۴۲</b>
            <div class="small muted" style="margin-top:6px">پیچ خودکار ۴۰ میلی × ۱۰ × ۶۵٬۰۰۰ تومان = <b>۶۵۰٬۰۰۰ تومان</b> (نسیه — کسر خودکار از انبار)</div>
          </div>
        </div>
      </div>`,
  },
  shop: {
    url: 'hesabyar.ir/shop.html?s=abzar-rezaei',
    html: `
      <div class="mk-shop-row">
        <div><b>دریل چکشی ۸۰۰ وات</b> <span class="mk-pill">موجود</span><div class="tiny muted">کد K-1001 · واحد: عدد</div></div>
        <div style="text-align:end"><b class="nums">۴٬۲۰۰٬۰۰۰ تومان</b></div>
      </div>
      <div class="mk-shop-row">
        <div><b>آچار فرانسه ۱۰ اینچ</b> <span class="mk-pill">موجود</span><div class="tiny muted">کد K-1003 · واحد: عدد</div></div>
        <div style="text-align:end"><b class="nums">۳۸۰٬۰۰۰ تومان</b></div>
      </div>
      <p class="tiny muted" style="margin:10px 0 0">مشتری بدون نیاز به رمز سفارش می‌گذارد، موجودی لحظه‌ای کم می‌شود و اعلان فوری در پنل شما می‌آید.</p>`,
  },
};

function renderMockup(key) {
  const m = MOCKUPS[key] || MOCKUPS.dashboard;
  $('#mockup-url').textContent = m.url;
  $('#mockup-body').innerHTML = m.html;
  $$('.sc-tab').forEach((b) => b.classList.toggle('is-active', b.dataset.sc === key));
}

/* -------------------------------- تعرفه‌ها -------------------------------- */

function renderPlans() {
  const host = $('#plans-grid');
  if (!host) return;
  host.innerHTML = plans.map((p) => {
    const isTrial = p.key === 'trial';
    const price = billing === 'yearly' ? p.priceYearly : p.priceMonthly;
    const priceHtml = isTrial
      ? `<div class="plan-price">رایگان <small>/ ۷ روز</small></div>`
      : `<div class="plan-price nums">${money(price)} <small>تومان / ${billing === 'yearly' ? 'سال' : 'ماه'}</small></div>`;
    const btnAttr = isTrial
      ? 'data-open-trial'
      : `data-open-request="${esc(p.key)}"`;
    const btnText = isTrial ? 'شروع تست ۷ روزه' : `درخواست پلن ${p.name}`;

    return `<article class="plan-card${p.popular ? ' is-popular' : ''}">
      <span class="plan-badge">${esc(p.badge || '')}</span>
      <h3>${esc(p.name)}</h3>
      <p class="small muted" style="margin:0">${esc(p.tagline || '')}</p>
      ${priceHtml}
      <ul class="plan-list">
        ${(p.highlights || []).map((h) => `<li><span>${esc(h)}</span></li>`).join('')}
      </ul>
      <button type="button" class="btn ${p.popular || isTrial ? 'btn-primary' : ''} btn-block" ${btnAttr}>${esc(btnText)}</button>
    </article>`;
  }).join('');
}

/* ----------------------------- مودال‌ها ----------------------------- */

function openModal(id) {
  $$('.modal-scrim').forEach((m) => m.classList.add('is-hidden'));
  const el = $(`#${id}`);
  if (el) {
    el.classList.remove('is-hidden');
    $('input', el)?.focus();
  }
}

function closeModals() {
  $$('.modal-scrim').forEach((m) => m.classList.add('is-hidden'));
}

function setMsg(sel, text, kind = '') {
  const el = $(sel);
  if (!el) return;
  if (!text) { el.className = 'alert is-hidden'; el.textContent = ''; return; }
  el.className = `alert ${kind}`;
  el.textContent = text;
}

/* ----------------------------- ثبت‌نام ۷ روزه ----------------------------- */

async function onSendOtp(e) {
  e.preventDefault();
  const f = e.target;
  const btn = $('#trial-send-btn');
  setMsg('#trial-msg', '');
  const payload = {
    name: f.name.value.trim(),
    shopName: f.shopName.value.trim(),
    username: f.username.value.trim(),
    password: f.password.value,
    email: f.email.value.trim(),
    phone: f.phone.value.trim(),
  };

  btn.disabled = true;
  btn.textContent = 'در حال ارسال کد به ایمیل…';
  try {
    const res = await fetch('/api/auth/register/send-code', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const code = data?.error?.code;
      const msg = data?.error?.message || 'خطا در ارسال کد تأیید.';
      setMsg('#trial-msg', msg, 'err');
      if (code === 'email_not_configured') {
        $('#trial-fallback-req')?.classList.remove('is-hidden');
      }
      return;
    }
    pendingTrialEmail = payload.email;
    $('#trial-step-1').classList.add('is-hidden');
    $('#trial-step-2').classList.remove('is-hidden');
    $('#otp-email-label').textContent = payload.email;
    if (data.devCode) {
      setMsg('#trial-msg', `حالت آزمایشی ایمیل: کد تأیید شما ${data.devCode} است.`, 'ok');
    } else {
      setMsg('#trial-msg', 'کد تأیید ۶ رقمی به ایمیل شما ارسال شد (پوشه Spam را هم بررسی کنید).', 'ok');
    }
    $('#otp-code').focus();
  } catch {
    setMsg('#trial-msg', 'اتصال به سرور برقرار نشد.', 'err');
  } finally {
    btn.disabled = false;
    btn.textContent = 'ارسال کد تأیید به ایمیل';
  }
}

async function onVerifyOtp(e) {
  e.preventDefault();
  const btn = $('#trial-verify-btn');
  const code = $('#otp-code').value.trim();
  setMsg('#trial-msg', '');
  btn.disabled = true;
  btn.textContent = 'در حال بررسی و ساخت پنل…';
  try {
    const res = await fetch('/api/auth/register/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: pendingTrialEmail, code }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMsg('#trial-msg', data?.error?.message || 'کد تأیید نادرست است.', 'err');
      return;
    }
    // پاک کردن کش احتمالی قبلی و ذخیره توکن و مشخصات پنل جدید
    ['hesabyar.cache.v2', 'hesabyar.outbox.v2', 'hesabyar.cursor.v2', 'hesabyar.tenant.v2'].forEach((k) => localStorage.removeItem(k));
    localStorage.setItem('hesabyar.token', data.token);
    if (data.tenant) localStorage.setItem('hesabyar.tenant.v2', JSON.stringify(data.tenant));
    setMsg('#trial-msg', 'پنل ۷ روزه رایگان شما آماده شد! در حال انتقال به برنامه…', 'ok');
    setTimeout(() => { location.href = '/app.html'; }, 700);
  } catch {
    setMsg('#trial-msg', 'خطا در اتصال به سرور.', 'err');
  } finally {
    btn.disabled = false;
    btn.textContent = 'تأیید و ورود به پنل';
  }
}

/* ----------------------------- درخواست پنل ----------------------------- */

async function onRequestPanel(e) {
  e.preventDefault();
  const f = e.target;
  const btn = $('#req-submit-btn');
  setMsg('#req-msg', '');
  btn.disabled = true;
  btn.textContent = 'در حال ثبت درخواست…';
  try {
    const res = await fetch('/api/request-panel', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: f.name.value.trim(),
        shopName: f.shopName.value.trim(),
        phone: f.phone.value.trim(),
        email: f.email.value.trim(),
        plan: f.plan.value,
        note: f.note.value.trim(),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMsg('#req-msg', data?.error?.message || 'ثبت درخواست ممکن نشد.', 'err');
      return;
    }
    f.reset();
    setMsg('#req-msg', 'درخواست شما با موفقیت ثبت شد! مدیر سیستم پس از بررسی پنل شما را فعال می‌کند و با شما تماس می‌گیرد.', 'ok');
  } catch {
    setMsg('#req-msg', 'اتصال به سرور برقرار نشد.', 'err');
  } finally {
    btn.disabled = false;
    btn.textContent = 'ثبت درخواست پنل';
  }
}

/* ---------------------------------- شروع ---------------------------------- */

async function init() {
  renderMockup('dashboard');
  renderPlans();

  try {
    const res = await fetch('/api/plans');
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.plans) && data.plans.length) {
        plans = data.plans;
        renderPlans();
      }
    }
  } catch { /* استفاده از لیست پیش‌فرض */ }

  document.addEventListener('click', (e) => {
    const sc = e.target.closest('.sc-tab');
    if (sc) return renderMockup(sc.dataset.sc);

    const bill = e.target.closest('.billing-btn');
    if (bill) {
      billing = bill.dataset.billing;
      $$('.billing-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.billing === billing));
      renderPlans();
      return;
    }

    if (e.target.closest('[data-open-trial]')) {
      $('#trial-step-1').classList.remove('is-hidden');
      $('#trial-step-2').classList.add('is-hidden');
      $('#trial-fallback-req')?.classList.add('is-hidden');
      setMsg('#trial-msg', '');
      openModal('trial-modal');
      return;
    }

    const req = e.target.closest('[data-open-request]');
    if (req) {
      setMsg('#req-msg', '');
      const planKey = req.dataset.openRequest;
      if (planKey && $('#req-plan')) $('#req-plan').value = planKey;
      openModal('request-modal');
      return;
    }

    if (e.target.closest('#trial-back')) {
      $('#trial-step-2').classList.add('is-hidden');
      $('#trial-step-1').classList.remove('is-hidden');
      setMsg('#trial-msg', '');
      return;
    }

    if (e.target.closest('#trial-fallback-req')) {
      const tf = $('#trial-form-1');
      const rf = $('#req-form');
      if (tf && rf) {
        rf.name.value = tf.name.value;
        rf.shopName.value = tf.shopName.value;
        rf.phone.value = tf.phone.value;
        rf.email.value = tf.email.value;
      }
      setMsg('#req-msg', '');
      openModal('request-modal');
      return;
    }

    if (e.target.closest('[data-close-modal]') || e.target.classList.contains('modal-scrim')) {
      closeModals();
      return;
    }

    if (e.target.closest('#landing-theme')) {
      const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = next;
      localStorage.setItem('hesabyar.theme', next);
    }
  });

  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModals(); });

  $('#trial-form-1')?.addEventListener('submit', onSendOtp);
  $('#trial-form-2')?.addEventListener('submit', onVerifyOtp);
  $('#req-form')?.addEventListener('submit', onRequestPanel);

  if (location.hash === '#trial') {
    $('#trial-step-1')?.classList.remove('is-hidden');
    $('#trial-step-2')?.classList.add('is-hidden');
    openModal('trial-modal');
  }
}

init();
