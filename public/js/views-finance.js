/**
 * views-finance.js — درآمد/هزینه، حساب‌ها، طرف حساب‌ها، چک‌ها،
 * بودجه، اسناد، گزارش‌ها و تنظیمات.
 */

import {
  ACCOUNT_TYPES, CARD_THEMES, CHEQUE_KINDS, CHEQUE_STATUS, CONTACT_ROLES, DOC_TYPES,
  EXPENSE_CATS, INCOME_CATS, IRAN_BANKS, PAY_METHODS, PRICE_TIERS, SALES_SIGN,
  STAFF_ROLES, STAFF_ROLE_LABELS,
  accountBalance, accountSummary, breakdownByCategory, canActor, cardThemeOf, cashTotal,
  currentMonthKey, debtReminderText, esc, faNum, formatCardNumber, formatWhatsappUrl,
  installmentStatusOf, invoiceBalance,
  isLedgerExpense, isLedgerIncome, isoPlusDays, isoToJalali, lastMonthKeys,
  matchPeriod, money, moneyShort, monthExpense, monthIncome, monthKey,
  monthKeyLabel, monthSalesProfit, monthTxns, num, openCheques, payable,
  normText, receivable, stockValue, todayIso, toman, uniq,
  CAT_COLLECT, CAT_PAY_DEBT, contactBalance, contactCheques, contactInvoices,
  contactOpenInvoices, contactTxns, invoiceStatus, invoiceTotal, sum,
} from './core.js';
import {
  $, banner, card, chip, confirmDialog, dateField, download, empty, icon,
  number as numberField, openDrawer, rowActions, select, stat, table, tabs, text, textarea, toast,
} from './ui.js';
import { api, store as dataStore } from './data.js';
import { notifyPermission, notifySupported, requestNotifyPermission, runChequeReminder } from './notify.js';
import { buildXlsx } from './xlsx.js';

const contactOptions = (state) => state.contacts.map((c) => ({ v: c.id, t: c.name }));
const accountLabel = (a) => (a ? `${a.name}${a.bank && !a.name.includes(a.bank) ? ` (${a.bank})` : ''}` : '—');
const accountOptions = (state) => state.accounts.map((a) => ({ v: a.id, t: accountLabel(a) }));
const contactName = (state, id) => state.contacts.find((c) => c.id === id)?.name || '—';
const accountName = (state, id) => accountLabel(state.accounts.find((a) => a.id === id));

const CHART_COLORS = ['#2B59FF', '#E04747', '#0E9E68', '#D9862A', '#7C4DFF', '#00A3BF', '#E84393', '#59637C'];

/** ایمن‌سازی مقدار برای CSV (کاما، گیومه و خط جدید) */
const csvCell = (v) => {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** تمام دسته‌های پیش‌فرض + دسته‌های دلخواه قبلی کاربر */
function allCatsFor(state, type) {
  const base = type === 'درآمد' ? INCOME_CATS : EXPENSE_CATS;
  const custom = (state.txns || [])
    .filter((t) => t.type === type && t.cat && !base.includes(t.cat))
    .map((t) => t.cat.trim());
  return [...base, ...uniq(custom)];
}

/** ساخت نمودار دایره‌ای دونات SVG بدون کتابخانه خارجی */
function renderDonutSvg(items, total, centerLabel) {
  const r = 74;
  const C = 2 * Math.PI * r;
  let offset = 0;
  const slices = items.slice(0, 7).map((it, idx) => {
    const len = total > 0 ? (it.amount / total) * C : 0;
    const el = `<circle cx="100" cy="100" r="${r}" fill="none" stroke="${CHART_COLORS[idx % CHART_COLORS.length]}" stroke-width="24" stroke-dasharray="${len.toFixed(2)} ${(C - len).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" />`;
    offset += len;
    return el;
  });
  if (items.length > 7) {
    const restLen = Math.max(0, C - offset);
    slices.push(`<circle cx="100" cy="100" r="${r}" fill="none" stroke="${CHART_COLORS[7]}" stroke-width="24" stroke-dasharray="${restLen.toFixed(2)} ${(C - restLen).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" />`);
  }
  return `
    <div class="donut-wrap">
      <svg viewBox="0 0 200 200" aria-hidden="true">
        <circle cx="100" cy="100" r="${r}" fill="none" stroke="var(--surface-2)" stroke-width="24" />
        ${slices.join('')}
      </svg>
      <div class="donut-center">
        <span class="k">${esc(centerLabel)}</span>
        <span class="v nums">${moneyShort(total)}</span>
        <span class="tiny muted">تومان</span>
      </div>
    </div>`;
}

/* ========================= درآمد و هزینه ========================= */

function txnForm(ctx, txn, preset = {}) {
  const { state, store } = ctx;
  const t = txn || {
    date: todayIso(),
    type: preset.type || 'هزینه',
    cat: preset.cat || '',
    amount: '',
    accountId: preset.accountId || state.accounts[0]?.id || '',
    toAccountId: preset.toAccountId || '',
    contactId: '',
    method: preset.method || 'کارت به کارت',
    note: '',
  };
  const catsFor = (type) => (type === 'انتقال' ? [] : allCatsFor(state, type));

  openDrawer({
    title: txn ? 'ویرایش تراکنش' : (t.type === 'انتقال' ? 'انتقال بین کارت‌ها / حساب‌ها' : `ثبت ${t.type}`),
    body: `<div class="form-grid">
      ${select('type', 'نوع', ['هزینه', 'درآمد', 'انتقال'], t.type)}
      ${dateField('date', 'تاریخ', t.date)}
      ${select('cat', 'دسته / بابت چه کاری؟', catsFor(t.type), t.cat, { blank: '— انتخاب دسته —' })}
      ${text('customCat', 'یا نام کار / دسته دلخواه', '', { placeholder: 'مثلاً تعمیر کرکره، پیک، ناهار…' })}
      ${numberField('amount', 'مبلغ (تومان)', t.amount)}
      ${select('method', 'روش پرداخت', PAY_METHODS, t.method)}
      ${select('accountId', 'کارت / حساب (مبدأ)', accountOptions(state), t.accountId, { blank: '—' })}
      ${select('toAccountId', 'کارت / حساب مقصد (فقط انتقال)', accountOptions(state), t.toAccountId, { blank: '—' })}
      ${select('contactId', 'طرف حساب (اختیاری)', contactOptions(state), t.contactId, { blank: '—', span: true })}
      ${textarea('note', 'توضیح تکمیلی', t.note || '')}
    </div>`,
    onMount(form) {
      const typeEl = $('[name=type]', form);
      const catEl = $('[name=cat]', form);
      typeEl.addEventListener('change', () => {
        const options = catsFor(typeEl.value);
        catEl.innerHTML = `<option value="">— انتخاب دسته —</option>${options.map((c) => `<option>${esc(c)}</option>`).join('')}`;
      });
    },
    onSubmit(values) {
      if (num(values.amount) <= 0) { toast('مبلغ را وارد کنید.', 'red'); return false; }
      if (values.type === 'انتقال' && (!values.accountId || !values.toAccountId || values.accountId === values.toAccountId)) {
        toast('برای انتقال، دو کارت یا حساب متفاوت انتخاب کنید.', 'red');
        return false;
      }
      const finalCat = values.type === 'انتقال' ? 'انتقال بین حساب‌ها' : (values.customCat || values.cat || '');
      store.put('txn', {
        id: t.id, date: values.date || todayIso(), type: values.type, cat: finalCat,
        amount: num(values.amount), accountId: values.accountId, toAccountId: values.type === 'انتقال' ? values.toAccountId : '',
        contactId: values.contactId, method: values.method, note: values.note, invoiceId: t.invoiceId || '',
        accrual: !!t.accrual, settle: !!t.settle,
      });
      toast('تراکنش ذخیره شد', 'green');
      ctx.refresh();
      return true;
    },
  });
}

export const money_ = {
  title: 'درآمد و هزینه',
  subtitle: () => 'دفتر روزانه دخل و خرج به تفکیک دسته و کارت بانکی',
  actions: () => `
    <button class="btn" data-new="انتقال">انتقال بین کارت‌ها</button>
    <button class="btn" data-new="درآمد">ثبت درآمد</button>
    <button class="btn btn-primary" data-new="هزینه">ثبت هزینه</button>`,

  render(ctx) {
    const { state, query } = ctx;
    const key = ctx.params.month || currentMonthKey();
    const filterType = ctx.params.type || 'all';
    const filterAcc = ctx.params.acc || '';
    const filterCat = ctx.params.cat || '';
    const months = lastMonthKeys(12);

    const periodList = state.txns.filter((t) => (key === 'all' ? true : monthKey(t.date) === key));
    const accFiltered = filterAcc
      ? periodList.filter((t) => t.accountId === filterAcc || t.toAccountId === filterAcc)
      : periodList;

    const expBreakdown = breakdownByCategory(accFiltered, isLedgerExpense);
    const availableCats = uniq(accFiltered.map((t) => t.cat).filter(Boolean));

    const list = accFiltered
      .filter((t) => (filterType === 'all' ? true : t.type === filterType))
      .filter((t) => (!filterCat ? true : (t.cat || 'متفرقه') === filterCat))
      .filter((t) => !query || normText(`${t.cat || ''} ${t.note || ''} ${contactName(state, t.contactId)} ${accountName(state, t.accountId)}`).includes(normText(query)))
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));

    const rows = list.map((t) => ({
      _id: t.id,
      date: isoToJalali(t.date),
      type: `${chip(t.type, t.type === 'درآمد' ? 'green' : t.type === 'هزینه' ? 'red' : 'blue')}${t.accrual ? ` ${chip('نسیه', 'orange')}` : ''}${t.settle ? ` ${chip('تسویه', 'blue')}` : ''}`,
      cat: `<b>${esc(t.cat || '—')}</b>${t.note ? `<div class="tiny muted">${esc(t.note)}</div>` : ''}`,
      party: esc(contactName(state, t.contactId)),
      account: t.accrual ? '<span class="muted">—</span>' : esc(accountName(state, t.accountId) + (t.toAccountId ? ` ← ${accountName(state, t.toAccountId)}` : '')),
      amount: money(t.amount),
      actions: rowActions([
        { icon: icon('edit'), title: 'ویرایش', attrs: `data-edit="${t.id}"` },
        { icon: icon('trash'), title: 'حذف', attrs: `data-del="${t.id}"`, danger: true },
      ]),
    }));

    const income = sum(accFiltered.filter(isLedgerIncome), (t) => t.amount);
    const expense = expBreakdown.total;
    const salesIncome = sum(accFiltered.filter((t) => t.type === 'درآمد' && !t.settle && t.cat === 'فروش کالا'), (t) => t.amount);
    const creditPart = sum(accFiltered.filter((t) => t.accrual && t.type === 'درآمد'), (t) => t.amount);
    const periodLabel = key === 'all' ? 'کل دوره' : monthKeyLabel(key);

    const topBreakdownCard = expBreakdown.items.length ? card({
      title: `تفکیک هزینه‌های ${periodLabel} (برای فیلتر روی هر دسته بزنید)`,
      actions: `<button type="button" class="btn btn-sm btn-ghost" data-go="reports">گزارش جامع و نمودار ←</button>`,
      body: `<div class="cat-list">${expBreakdown.items.slice(0, 6).map((it, idx) => `
        <button type="button" class="cat-row" data-pick-cat="${esc(it.cat)}" style="${filterCat === it.cat ? 'border-color:var(--brand);background:var(--brand-soft)' : ''}">
          <div class="cat-row-top">
            <span class="cat-dot" style="background:${CHART_COLORS[idx % CHART_COLORS.length]}"></span>
            <span class="cat-name">${esc(it.cat)}</span>
            <span class="cat-cnt nums">${faNum(it.count)} مورد · ${faNum(Math.round(it.share))}٪</span>
            <span class="cat-val nums">${money(it.amount)} <span class="tiny muted">تومان</span></span>
          </div>
          <div class="cat-bar"><span style="width:${Math.max(2, it.share)}%;background:${CHART_COLORS[idx % CHART_COLORS.length]}"></span></div>
        </button>`).join('')}</div>
        ${filterCat ? `<div style="margin-top:10px"><button type="button" class="btn btn-sm" data-clear-cat>نمایش همه دسته‌ها (پاک کردن فیلتر «${esc(filterCat)}»)</button></div>` : ''}`,
    }) : '';

    return `
      <div class="grid cols-4" style="margin-bottom:var(--sp-4)">
        ${stat({ label: `درآمد ${periodLabel}`, value: moneyShort(income), unit: 'تومان', tone: 'green' })}
        ${stat({ label: `هزینه ${periodLabel}`, value: moneyShort(expense), unit: 'تومان', tone: 'red', hint: expBreakdown.items[0] ? `بیشترین: ${expBreakdown.items[0].cat}` : '' })}
        ${stat({ label: 'خالص مالی', value: moneyShort(income - expense), unit: 'تومان', tone: income - expense >= 0 ? 'blue' : 'orange' })}
        ${stat({ label: 'فروش کالا', value: moneyShort(salesIncome), unit: 'تومان', tone: 'blue', hint: creditPart ? `شامل ${money(creditPart)} نسیه` : '' })}
      </div>

      <div class="rep-toolbar">
        <div class="field">
          <label class="lbl" for="month-pick">بازه زمانی</label>
          <div class="select-wrap"><select id="month-pick">
            <option value="all"${key === 'all' ? ' selected' : ''}>همه ماه‌ها</option>
            ${months.map((m) => `<option value="${m}"${m === key ? ' selected' : ''}>${esc(monthKeyLabel(m))}</option>`).join('')}
          </select></div>
        </div>
        <div class="field">
          <label class="lbl" for="type-pick">نوع تراکنش</label>
          <div class="select-wrap"><select id="type-pick">
            <option value="all"${filterType === 'all' ? ' selected' : ''}>همه</option>
            <option value="هزینه"${filterType === 'هزینه' ? ' selected' : ''}>فقط هزینه‌ها</option>
            <option value="درآمد"${filterType === 'درآمد' ? ' selected' : ''}>فقط درآمدها</option>
            <option value="انتقال"${filterType === 'انتقال' ? ' selected' : ''}>انتقال بین کارت‌ها</option>
          </select></div>
        </div>
        <div class="field">
          <label class="lbl" for="acc-pick">کارت / حساب</label>
          <div class="select-wrap"><select id="acc-pick">
            <option value="">همه کارت‌ها و حساب‌ها</option>
            ${accountOptions(state).map((a) => `<option value="${esc(a.v)}"${a.v === filterAcc ? ' selected' : ''}>${esc(a.t)}</option>`).join('')}
          </select></div>
        </div>
        <div class="field">
          <label class="lbl" for="cat-pick">دسته / کار</label>
          <div class="select-wrap"><select id="cat-pick">
            <option value="">همه دسته‌ها</option>
            ${availableCats.map((c) => `<option value="${esc(c)}"${c === filterCat ? ' selected' : ''}>${esc(c)}</option>`).join('')}
          </select></div>
        </div>
      </div>

      ${topBreakdownCard ? `<div style="margin-bottom:var(--sp-4)">${topBreakdownCard}</div>` : ''}

      ${card({
        body: table([
          { key: 'date', label: 'تاریخ' },
          { key: 'type', label: 'نوع' },
          { key: 'cat', label: 'دسته و شرح' },
          { key: 'party', label: 'طرف حساب' },
          { key: 'account', label: 'کارت / حساب' },
          { key: 'amount', label: 'مبلغ', num: true },
          { key: 'actions', label: '' },
        ], rows, { emptyState: empty('تراکنشی با این فیلتر یافت نشد', 'اولین درآمد یا هزینه را ثبت کنید یا فیلترها را تغییر دهید.', icon('swap', 28)) }),
        tight: true,
      })}`;
  },

  mount(root, ctx) {
    root.addEventListener('change', (e) => {
      if (e.target.id === 'month-pick') ctx.setParams({ month: e.target.value });
      if (e.target.id === 'type-pick') ctx.setParams({ type: e.target.value });
      if (e.target.id === 'acc-pick') ctx.setParams({ acc: e.target.value });
      if (e.target.id === 'cat-pick') ctx.setParams({ cat: e.target.value });
    });
    root.addEventListener('click', async (e) => {
      const add = e.target.closest('[data-new]');
      if (add) return txnForm(ctx, null, { type: add.dataset.new, accountId: ctx.params.acc || '' });
      const pickCat = e.target.closest('[data-pick-cat]');
      if (pickCat) {
        const next = ctx.params.cat === pickCat.dataset.pickCat ? '' : pickCat.dataset.pickCat;
        ctx.setParams({ cat: next, type: next ? 'هزینه' : 'all' });
        return undefined;
      }
      if (e.target.closest('[data-clear-cat]')) {
        ctx.setParams({ cat: '', type: 'all' });
        return undefined;
      }
      const edit = e.target.closest('[data-edit]');
      if (edit) return txnForm(ctx, ctx.state.txns.find((t) => t.id === edit.dataset.edit));
      const del = e.target.closest('[data-del]');
      if (del && await confirmDialog({ title: 'حذف تراکنش؟', message: 'این تراکنش از همه دستگاه‌ها حذف می‌شود.' })) {
        ctx.store.remove('txn', del.dataset.del);
        toast('حذف شد');
      }
      return undefined;
    });
  },
};

/* ============================== کارت‌ها و حساب‌ها ============================== */

function accountForm(ctx, account) {
  const a = account || {
    name: '', type: 'کارت بانکی', bank: 'بانک ملی',
    cardNo: '', iban: '', color: 'auto', opening: 0, note: '',
  };
  const bankNames = IRAN_BANKS.map((b) => b.name);

  openDrawer({
    title: account ? `ویرایش ${account.name}` : 'افزودن کارت بانکی / حساب جدید',
    submitLabel: account ? 'ذخیره تغییرات' : 'افزودن کارت / حساب',
    body: `<div class="form-grid">
      ${select('bank', 'نام بانک / صندوق', bankNames, a.bank || 'بانک ملی')}
      ${select('type', 'نوع حساب', ACCOUNT_TYPES, a.type || 'کارت بانکی')}
      ${text('name', 'نام کارت یا حساب (دلخواه)', a.name, { span: true, placeholder: 'مثلاً کارت بانک ملی من، صندوق مغازه…' })}
      ${text('cardNo', 'شماره کارت ۱۶ رقمی (اختیاری)', formatCardNumber(a.cardNo || ''), {
        placeholder: '6037-9918-xxxx-xxxx',
        attrs: 'dir="ltr" inputmode="numeric" maxlength="19"',
      })}
      ${text('iban', 'شماره شبا یا حساب (اختیاری)', a.iban || '', {
        placeholder: 'IR...',
        attrs: 'dir="ltr"',
      })}
      ${numberField('opening', 'مانده اولیه فعلی (تومان)', a.opening)}
      ${select('color', 'رنگ کارت', CARD_THEMES, a.color || 'auto')}
      ${textarea('note', 'توضیح (اختیاری)', a.note || '')}
    </div>`,
    onMount(form) {
      const bankEl = $('[name=bank]', form);
      const nameEl = $('[name=name]', form);
      const cardEl = $('[name=cardNo]', form);
      let userTypedName = !!a.name;
      nameEl?.addEventListener('input', () => { userTypedName = !!nameEl.value.trim(); });
      bankEl?.addEventListener('change', () => {
        if (!userTypedName && nameEl) {
          nameEl.value = bankEl.value === 'صندوق نقدی' ? 'صندوق مغازه' : `کارت ${bankEl.value}`;
        }
      });
      cardEl?.addEventListener('input', () => {
        cardEl.value = formatCardNumber(cardEl.value);
      });
    },
    onSubmit(values) {
      const name = values.name || (values.bank ? `کارت ${values.bank}` : '');
      if (!name) { toast('نام کارت یا حساب الزامی است.', 'red'); return false; }
      ctx.store.put('account', {
        id: a.id,
        name,
        type: values.type || 'کارت بانکی',
        bank: values.bank || '',
        cardNo: formatCardNumber(values.cardNo || ''),
        iban: (values.iban || '').toUpperCase().replace(/\s+/g, ''),
        color: values.color || 'auto',
        opening: num(values.opening),
        note: values.note || '',
      });
      toast('کارت / حساب ذخیره شد', 'green');
      ctx.refresh();
      return true;
    },
  });
}

/** پرونده و ریزگردش یک کارت بانکی یا حساب همراه با تفکیک هزینه‌های همان کارت */
function accountSheet(ctx, account) {
  if (!account) return;
  const { state } = ctx;
  const sumInfo = accountSummary(account.id, state);
  const accTxns = state.txns
    .filter((t) => !t.accrual && (t.accountId === account.id || t.toAccountId === account.id))
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const expByCat = breakdownByCategory(accTxns.filter((t) => t.accountId === account.id), isLedgerExpense);

  openDrawer({
    title: accountLabel(account),
    wide: true,
    extraActions: `
      <button type="button" class="btn btn-primary btn-sm" data-acc-exp>ثبت هزینه از این کارت</button>
      <button type="button" class="btn btn-sm" data-acc-tr>انتقال</button>
      <button type="button" class="btn btn-sm" data-acc-edit>ویرایش کارت</button>`,
    body: `
      <div class="grid cols-4" style="margin-bottom:var(--sp-4)">
        ${stat({ label: 'موجودی فعلی', value: money(sumInfo.balance), unit: 'تومان', tone: 'blue' })}
        ${stat({ label: 'کل واریزی', value: moneyShort(sumInfo.inTotal), unit: 'تومان', tone: 'green' })}
        ${stat({ label: 'کل برداشتی', value: moneyShort(sumInfo.outTotal), unit: 'تومان', tone: 'red' })}
        ${stat({ label: 'مانده اولیه', value: moneyShort(sumInfo.opening), unit: 'تومان' })}
      </div>
      ${(account.cardNo || account.iban) ? `<div class="panel" style="margin-bottom:var(--sp-4)">
        ${account.cardNo ? `<div class="line"><span>شماره کارت</span><b class="ltr">${esc(account.cardNo)}</b></div>` : ''}
        ${account.iban ? `<div class="line"><span>شماره شبا / حساب</span><b class="ltr">${esc(account.iban)}</b></div>` : ''}
      </div>` : ''}
      ${expByCat.items.length ? `
        <h4 style="margin:0 0 var(--sp-2)">بیشترین هزینه‌های انجام‌شده با این کارت</h4>
        <div class="cat-list" style="margin-bottom:var(--sp-4)">
          ${expByCat.items.slice(0, 5).map((it, idx) => `
            <div class="cat-row" style="cursor:default">
              <div class="cat-row-top">
                <span class="cat-dot" style="background:${CHART_COLORS[idx % CHART_COLORS.length]}"></span>
                <span class="cat-name">${esc(it.cat)}</span>
                <span class="cat-cnt nums">${faNum(it.count)} مورد · ${faNum(Math.round(it.share))}٪</span>
                <span class="cat-val nums">${money(it.amount)} تومان</span>
              </div>
              <div class="cat-bar"><span style="width:${Math.max(2, it.share)}%;background:${CHART_COLORS[idx % CHART_COLORS.length]}"></span></div>
            </div>`).join('')}
        </div>` : ''}
      <h4 style="margin:0 0 var(--sp-2)">ریزگردش کارت (${faNum(accTxns.length)} تراکنش)</h4>
      ${table([
        { key: 'date', label: 'تاریخ' },
        { key: 'dir', label: 'گردش' },
        { key: 'cat', label: 'دسته و شرح' },
        { key: 'amount', label: 'مبلغ', num: true },
      ], accTxns.slice(0, 60).map((t) => {
        const isIn = (t.type === 'درآمد' && t.accountId === account.id) || (t.type === 'انتقال' && t.toAccountId === account.id);
        return {
          date: isoToJalali(t.date),
          dir: chip(isIn ? 'واریز' : 'برداشت', isIn ? 'green' : 'red'),
          cat: `<b>${esc(t.cat || t.type)}</b>${t.note ? `<div class="tiny muted">${esc(t.note)}</div>` : ''}`,
          amount: `${isIn ? '+' : '−'}${money(t.amount)}`,
        };
      }), { emptyState: empty('هنوز تراکنشی روی این کارت ثبت نشده', '', icon('swap', 24)) })}
    `,
    onMount(form, api2) {
      const drawer = form.closest('.drawer');
      if (!drawer) return;
      drawer.addEventListener('click', (e) => {
        if (e.target.closest('[data-acc-exp]')) { api2.close(); txnForm(ctx, null, { type: 'هزینه', accountId: account.id }); }
        if (e.target.closest('[data-acc-tr]')) { api2.close(); txnForm(ctx, null, { type: 'انتقال', accountId: account.id }); }
        if (e.target.closest('[data-acc-edit]')) { api2.close(); accountForm(ctx, account); }
      });
    },
  });
}

export const accounts = {
  title: 'کارت‌ها و حساب‌ها',
  subtitle: () => 'کارت‌های بانکی (ملی، ملت، سامان...)، صندوق مغازه و ریزگردش هر کارت',
  actions: () => `
    <button class="btn" data-transfer>انتقال بین کارت‌ها</button>
    <button class="btn btn-primary" data-new>+ کارت / حساب جدید</button>`,

  render(ctx) {
    const { state } = ctx;
    const cardsHtml = state.accounts.length ? `<div class="bank-cards">${state.accounts.map((a) => {
      const info = accountSummary(a.id, state);
      const theme = cardThemeOf(a);
      const formattedCard = formatCardNumber(a.cardNo || '');
      return `
        <article class="bank-card" data-theme="${esc(theme)}">
          <div class="bank-card-top">
            <div>
              <span class="bank-card-bank">${esc(a.bank || a.type || 'حساب')}</span>
              <div class="bank-card-name">${esc(a.name)}</div>
            </div>
            <span class="tiny" style="opacity:.82">${esc(a.type || '')}</span>
          </div>
          ${formattedCard ? `<div class="bank-card-num" data-copy-card="${esc(formattedCard)}" title="کلیک برای کپی شماره کارت">${esc(formattedCard)}</div>` : (a.note ? `<div class="tiny" style="opacity:.82">${esc(a.note)}</div>` : '')}
          <div class="bank-card-bal nums">${money(info.balance)} <small>تومان</small></div>
          <div class="bank-card-meta nums">
            <span>واریز: <b>+${moneyShort(info.inTotal)}</b></span>
            <span>برداشت: <b>−${moneyShort(info.outTotal)}</b></span>
            <span>گردش: <b>${faNum(info.count)}</b></span>
          </div>
          <div class="bank-card-acts">
            <button type="button" class="bank-card-btn" data-sheet="${a.id}">ریزگردش و هزینه‌ها</button>
            <button type="button" class="bank-card-btn" data-exp="${a.id}">ثبت هزینه</button>
            <button type="button" class="bank-card-btn" data-edit="${a.id}">ویرایش</button>
            <button type="button" class="bank-card-btn" data-del="${a.id}">حذف</button>
          </div>
        </article>`;
    }).join('')}</div>` : card({
      body: empty(
        'هنوز کارت بانکی یا حسابی ثبت نکرده‌اید',
        'مثلاً «کارت بانک ملی من»، «صندوق مغازه» یا «دستگاه کارتخوان» را اضافه کنید تا هزینه‌ها و موجودی هرکدام جداگانه محاسبه شود.',
        icon('bank', 30),
        '<button class="btn btn-primary btn-sm" data-new>+ افزودن اولین کارت / حساب</button>',
      ),
    });

    return `
      <div class="grid cols-3" style="margin-bottom:var(--sp-4)">
        ${stat({ label: 'جمع موجودی کارت‌ها و صندوق', value: money(cashTotal(state)), unit: 'تومان', tone: 'blue' })}
        ${stat({ label: 'تعداد کارت و حساب', value: faNum(state.accounts.length), unit: 'حساب' })}
        ${stat({ label: 'دارایی کل (نقد + انبار + طلب)', value: moneyShort(cashTotal(state) + stockValue(state) + receivable(state)), unit: 'تومان', tone: 'green' })}
      </div>
      ${cardsHtml}`;
  },

  mount(root, ctx) {
    root.addEventListener('click', async (e) => {
      if (e.target.closest('[data-new]')) return accountForm(ctx);
      if (e.target.closest('[data-transfer]')) return txnForm(ctx, null, { type: 'انتقال' });
      const copy = e.target.closest('[data-copy-card]');
      if (copy) {
        try { await navigator.clipboard.writeText(copy.dataset.copyCard.replace(/-/g, '')); toast('شماره کارت کپی شد', 'green'); }
        catch { toast(copy.dataset.copyCard); }
        return undefined;
      }
      const sheet = e.target.closest('[data-sheet]');
      if (sheet) return accountSheet(ctx, ctx.state.accounts.find((a) => a.id === sheet.dataset.sheet));
      const exp = e.target.closest('[data-exp]');
      if (exp) return txnForm(ctx, null, { type: 'هزینه', accountId: exp.dataset.exp });
      const edit = e.target.closest('[data-edit]');
      if (edit) return accountForm(ctx, ctx.state.accounts.find((a) => a.id === edit.dataset.edit));
      const del = e.target.closest('[data-del]');
      if (del && await confirmDialog({ title: 'حذف کارت / حساب؟', message: 'تراکنش‌های ثبت‌شده باقی می‌مانند ولی بدون نام کارت نمایش داده می‌شوند.' })) {
        ctx.store.remove('account', del.dataset.del);
        toast('حذف شد');
      }
      return undefined;
    });
  },
};

/* ============================ طرف حساب‌ها ============================ */

function contactForm(ctx, contact) {
  const c = contact || { name: '', role: 'مشتری', priceTier: 'retail', phone: '', nid: '', address: '', note: '' };
  openDrawer({
    title: contact ? 'ویرایش طرف حساب' : 'طرف حساب جدید',
    body: `<div class="form-grid">
      ${text('name', 'نام', c.name)}
      ${select('role', 'نوع', CONTACT_ROLES, c.role)}
      ${select('priceTier', 'سطح قیمت پیش‌فرض', PRICE_TIERS, c.priceTier || 'retail')}
      ${text('phone', 'تلفن', c.phone)}
      ${text('nid', 'کد ملی / اقتصادی', c.nid)}
      ${text('address', 'آدرس', c.address, { span: true })}
      ${textarea('note', 'توضیح', c.note || '')}
    </div>`,
    onSubmit(values) {
      if (!values.name) { toast('نام الزامی است.', 'red'); return false; }
      ctx.store.put('contact', { id: c.id, ...values });
      toast('ذخیره شد', 'green');
      ctx.refresh();
      return true;
    },
  });
}

const settleAccounts = (state) => state.accounts.map((a) => ({ v: a.id, t: a.name }));

/** تسویه یا پرداخت با یک طرف حساب؛ مبلغ به قدیمی‌ترین فاکتورهای باز تخصیص می‌یابد */
function contactSettleForm(ctx, contact) {
  if (!contact) return;
  const { state, store } = ctx;
  const balance = contactBalance(state, contact.id);
  const owesUs = balance > 0;
  const open = contactOpenInvoices(state, contact.id, owesUs ? 1 : -1);

  openDrawer({
    title: `تسویه با ${contact.name}`,
    submitLabel: 'ثبت تسویه',
    body: `
      ${banner(balance === 0
        ? 'حساب این شخص تسویه است؛ مبلغ ثبت‌شده به عنوان علی‌الحساب ذخیره می‌شود.'
        : `مانده حساب: <b>${money(Math.abs(balance))} تومان</b> — ${owesUs ? 'او به ما بدهکار است' : 'ما به او بدهکار هستیم'}`,
        owesUs ? 'green' : 'orange', icon('wallet'))}
      <div class="form-grid" style="margin-top:var(--sp-3)">
        ${select('dir', 'نوع عملیات', ['دریافت از این شخص', 'پرداخت به این شخص'], owesUs ? 'دریافت از این شخص' : 'پرداخت به این شخص', { span: true })}
        ${numberField('amount', 'مبلغ (تومان)', Math.abs(balance) || '')}
        ${dateField('date', 'تاریخ', todayIso())}
        ${select('accountId', 'صندوق / حساب', settleAccounts(state), state.accounts[0]?.id || '', { blank: '—' })}
        ${select('method', 'روش', PAY_METHODS.filter((m) => m !== 'اعتباری'), 'نقد')}
        ${textarea('note', 'توضیح', '')}
      </div>
      ${open.length ? `<h4 style="margin:var(--sp-4) 0 var(--sp-2)">فاکتورهای باز</h4>${table([
        { key: 'no', label: 'فاکتور' },
        { key: 'date', label: 'تاریخ' },
        { key: 'total', label: 'مبلغ', num: true },
        { key: 'balance', label: 'مانده', num: true },
      ], open.map((i) => ({
        no: `<span class="nums">#${faNum(i.no || '')}</span> ${esc(i.kind)}`,
        date: isoToJalali(i.date),
        total: money(invoiceTotal(i)),
        balance: `<b class="nums">${money(invoiceBalance(i, state.txns))}</b>`,
      })))}<p class="small muted">مبلغ واردشده از قدیمی‌ترین فاکتور باز به بعد تسویه می‌شود و باقیمانده علی‌الحساب ثبت می‌شود.</p>` : ''}`,

    onSubmit(values) {
      const amount = num(values.amount);
      if (amount <= 0) { toast('مبلغ را وارد کنید.', 'red'); return false; }
      const receive = values.dir === 'دریافت از این شخص';
      const date = values.date || todayIso();
      const targets = contactOpenInvoices(state, contact.id, receive ? 1 : -1);
      let left = amount;
      let touched = 0;
      store.batch(() => {
        targets.forEach((inv) => {
          if (left <= 0) return;
          const part = Math.min(left, invoiceBalance(inv, state.txns));
          if (part <= 0) return;
          left -= part;
          touched += 1;
          store.put('txn', {
            date,
            type: receive ? 'درآمد' : 'هزینه',
            cat: receive ? CAT_COLLECT : CAT_PAY_DEBT,
            amount: part, accountId: values.accountId, contactId: contact.id,
            method: values.method || 'نقد',
            note: `تسویه فاکتور #${inv.no || ''}${values.note ? ` — ${values.note}` : ''}`,
            invoiceId: inv.id, settle: true,
          });
        });
        if (left > 0) {
          store.put('txn', {
            date,
            type: receive ? 'درآمد' : 'هزینه',
            cat: receive ? CAT_COLLECT : CAT_PAY_DEBT,
            amount: left, accountId: values.accountId, contactId: contact.id,
            method: values.method || 'نقد',
            note: `${receive ? 'دریافت' : 'پرداخت'} علی‌الحساب${values.note ? ` — ${values.note}` : ''}`,
            invoiceId: '', settle: true,
          });
        }
      });
      toast(touched ? `${faNum(touched)} فاکتور تسویه شد` : 'مبلغ علی‌الحساب ثبت شد', 'green');
      ctx.refresh();
      return true;
    },
  });
}

/** پروندهٔ کامل یک طرف حساب: فاکتورها، پرداخت‌ها، تراکنش‌ها و چک‌ها */
function contactSheet(ctx, contact) {
  if (!contact) return;
  const { state } = ctx;
  const balance = contactBalance(state, contact.id);
  const invs = contactInvoices(state, contact.id).slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const txns = contactTxns(state, contact.id).slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const chqs = contactCheques(state, contact.id);
  const bought = sum(invs.filter((i) => i.kind === 'فروش'), (i) => invoiceTotal(i));
  const received = sum(txns.filter((t) => t.type === 'درآمد' && !t.accrual), (t) => t.amount);
  const paidOut = sum(txns.filter((t) => t.type === 'هزینه' && !t.accrual), (t) => t.amount);

  const waHref = balance > 0 ? formatWhatsappUrl(contact.phone, debtReminderText(state, contact, balance)) : '';

  openDrawer({
    title: contact.name,
    wide: true,
    extraActions: `<button type="button" class="btn btn-primary btn-sm" data-sheet-settle>تسویه / پرداخت</button>${waHref ? `<a class="btn btn-sm" href="${esc(waHref)}" target="_blank" rel="noopener" style="color:var(--green)">یادآوری واتساپ</a>` : ''}<button type="button" class="btn btn-sm" data-sheet-edit>ویرایش اطلاعات</button>`,
    body: `
      <div class="grid cols-4">
        ${stat({
          label: 'مانده حساب', value: money(Math.abs(balance)), unit: 'تومان',
          tone: balance > 0 ? 'green' : (balance < 0 ? 'red' : ''),
          hint: balance === 0 ? 'تسویه' : (balance > 0 ? 'او به ما بدهکار است' : 'ما به او بدهکاریم'),
        })}
        ${stat({ label: 'جمع فاکتورهای فروش', value: moneyShort(bought), unit: 'تومان', tone: 'blue' })}
        ${stat({ label: 'جمع دریافت از او', value: moneyShort(received), unit: 'تومان', tone: 'green' })}
        ${stat({ label: 'جمع پرداخت به او', value: moneyShort(paidOut), unit: 'تومان', tone: 'orange' })}
      </div>
      <p class="small muted" style="margin-top:var(--sp-3)">${esc(contact.role || '')}${contact.phone ? ` — تلفن: ${esc(contact.phone)}` : ''}${contact.address ? ` — ${esc(contact.address)}` : ''}${contact.nid ? ` — کد: ${esc(contact.nid)}` : ''}</p>

      <h4 style="margin:var(--sp-4) 0 var(--sp-2)">فاکتورها</h4>
      ${table([
        { key: 'no', label: 'شماره' },
        { key: 'kind', label: 'نوع' },
        { key: 'date', label: 'تاریخ' },
        { key: 'total', label: 'مبلغ', num: true },
        { key: 'balance', label: 'مانده', num: true },
        { key: 'status', label: 'وضعیت' },
      ], invs.map((i) => {
        const st = invoiceStatus(i, state.txns);
        return {
          no: `<span class="nums">#${faNum(i.no || '')}</span>`,
          kind: esc(i.kind),
          date: isoToJalali(i.date),
          total: money(invoiceTotal(i)),
          balance: money(invoiceBalance(i, state.txns)),
          status: chip(st.label, st.tone === 'neutral' ? '' : st.tone),
        };
      }), { emptyState: empty('فاکتوری برای این شخص ثبت نشده', '', icon('invoice', 28)) })}

      <h4 style="margin:var(--sp-4) 0 var(--sp-2)">پرداخت‌ها و تراکنش‌ها</h4>
      ${table([
        { key: 'date', label: 'تاریخ' },
        { key: 'type', label: 'نوع' },
        { key: 'cat', label: 'دسته' },
        { key: 'method', label: 'روش' },
        { key: 'amount', label: 'مبلغ', num: true },
        { key: 'note', label: 'شرح' },
      ], txns.map((t) => ({
        date: isoToJalali(t.date),
        type: chip(t.type, t.type === 'درآمد' ? 'green' : (t.type === 'هزینه' ? 'red' : 'blue')),
        cat: esc(t.cat || '—'),
        method: `${esc(t.method || '—')}${t.accrual ? ` ${chip('نسیه', 'orange')}` : ''}${t.settle ? ` ${chip('تسویه', 'blue')}` : ''}`,
        amount: money(t.amount),
        note: esc(t.note || ''),
      })), { emptyState: empty('تراکنشی برای این شخص ثبت نشده', '', icon('swap', 28)) })}

      ${chqs.length ? `<h4 style="margin:var(--sp-4) 0 var(--sp-2)">چک‌ها</h4>${table([
        { key: 'no', label: 'شماره' },
        { key: 'bank', label: 'بانک' },
        { key: 'due', label: 'سررسید' },
        { key: 'amount', label: 'مبلغ', num: true },
        { key: 'status', label: 'وضعیت' },
      ], chqs.map((c) => ({
        no: `<span class="nums">${esc(c.no || '—')}</span>`,
        bank: esc(c.bank || '—'),
        due: isoToJalali(c.due),
        amount: money(c.amount),
        status: chip(c.status, c.status === 'پاس شده' ? 'green' : (c.status === 'برگشتی' ? 'red' : 'blue')),
      })))}` : ''}`,

    onMount(form, api2) {
      const drawer = form.closest('.drawer');
      if (!drawer) return;
      drawer.addEventListener('click', (e) => {
        if (e.target.closest('[data-sheet-settle]')) { api2.close(); contactSettleForm(ctx, contact); }
        if (e.target.closest('[data-sheet-edit]')) { api2.close(); contactForm(ctx, contact); }
      });
    },
  });
}

export const contacts = {

  title: 'مشتریان و تأمین‌کنندگان',
  subtitle: () => 'دفترچه طرف حساب‌ها با مانده حساب',
  actions: () => '<button class="btn btn-primary" data-new>طرف حساب جدید</button>',

  render(ctx) {
    const { state, query } = ctx;
    const list = state.contacts.filter((c) => !query
      || normText(`${c.name || ''} ${c.phone || ''} ${c.role || ''}`).includes(normText(query)));

    // مانده = فاکتورهای باز + دریافت/پرداخت علی‌الحساب (مثبت: او به ما بدهکار است)
    const balanceOf = (id) => contactBalance(state, id);

    const rows = list.map((c) => {
      const balance = balanceOf(c.id);
      return {
        _id: c.id,
        name: `<button type="button" class="link-btn" data-view="${c.id}">${esc(c.name)}</button>${c.address ? `<div class="tiny muted">${esc(c.address)}</div>` : ''}`,
        role: chip(c.role, c.role === 'مشتری' ? 'green' : c.role === 'تأمین‌کننده' ? 'blue' : ''),
        phone: `<span class="nums">${esc(c.phone || '—')}</span>`,
        balance: balance === 0 ? chip('تسویه', '') : `<b class="nums">${money(Math.abs(balance))}</b> ${balance > 0 ? chip('بدهکار', 'green') : chip('بستانکار', 'red')}`,
        actions: rowActions([
          { icon: icon('doc'), title: 'پروندهٔ حساب', attrs: `data-view="${c.id}"` },
          { icon: icon('wallet'), title: 'تسویه / پرداخت', attrs: `data-settle="${c.id}"` },
          { icon: icon('edit'), title: 'ویرایش', attrs: `data-edit="${c.id}"` },
          { icon: icon('trash'), title: 'حذف', attrs: `data-del="${c.id}"`, danger: true },
        ]),
      };
    });

    const totalDebtor = list.reduce((a, c) => (balanceOf(c.id) > 0 ? a + balanceOf(c.id) : a), 0);
    const totalCreditor = list.reduce((a, c) => (balanceOf(c.id) < 0 ? a - balanceOf(c.id) : a), 0);

    return `<div class="grid cols-3" style="margin-bottom:var(--sp-4)">
      ${stat({ label: 'جمع بدهکاران (طلب ما)', value: moneyShort(totalDebtor), unit: 'تومان', tone: 'green' })}
      ${stat({ label: 'جمع بستانکاران (بدهی ما)', value: moneyShort(totalCreditor), unit: 'تومان', tone: 'red' })}
      ${stat({ label: 'تعداد طرف حساب', value: faNum(list.length) })}
    </div>` + banner('روی نام هر شخص بزنید تا پروندهٔ پرداخت‌ها و تراکنش‌هایش باز شود؛ با دکمهٔ کیف پول می‌توانید با او تسویه کنید یا پرداختی داشته باشید.', 'blue', icon('info')) + '<div style="height:var(--sp-4)"></div>' + card({
      body: table([
        { key: 'name', label: 'نام' },
        { key: 'role', label: 'نوع' },
        { key: 'phone', label: 'تلفن' },
        { key: 'balance', label: 'مانده حساب', num: true },
        { key: 'actions', label: '' },
      ], rows, { emptyState: empty('طرف حسابی ثبت نشده', 'مشتریان دائم و تأمین‌کنندگان را اضافه کنید.', icon('users', 28), '<button class="btn btn-primary btn-sm" data-new>طرف حساب جدید</button>') }),
      tight: true,
    });
  },

  mount(root, ctx) {
    root.addEventListener('click', async (e) => {
      if (e.target.closest('[data-new]')) return contactForm(ctx);
      const view = e.target.closest('[data-view]');
      if (view) return contactSheet(ctx, ctx.state.contacts.find((c) => c.id === view.dataset.view));
      const settle = e.target.closest('[data-settle]');
      if (settle) return contactSettleForm(ctx, ctx.state.contacts.find((c) => c.id === settle.dataset.settle));
      const edit = e.target.closest('[data-edit]');
      if (edit) return contactForm(ctx, ctx.state.contacts.find((c) => c.id === edit.dataset.edit));
      const del = e.target.closest('[data-del]');
      if (del && await confirmDialog({ title: 'حذف طرف حساب؟', message: 'فاکتورهای مرتبط حذف نمی‌شوند.' })) {
        ctx.store.remove('contact', del.dataset.del);
        toast('حذف شد');
      }
      return undefined;
    });
  },
};

/* ================================ چک‌ها ================================ */

function chequeForm(ctx, cheque) {
  const { state } = ctx;
  const c = cheque || { kind: CHEQUE_KINDS[0], no: '', bank: '', amount: '', due: isoPlusDays(30), contactId: '', status: 'در جریان', note: '' };

  openDrawer({
    title: cheque ? 'ویرایش چک' : 'ثبت چک',
    body: `<div class="form-grid">
      ${select('kind', 'نوع چک', CHEQUE_KINDS, c.kind, { span: true })}
      ${text('no', 'شماره چک', c.no)}
      ${text('bank', 'بانک', c.bank)}
      ${numberField('amount', 'مبلغ (تومان)', c.amount)}
      ${dateField('due', 'تاریخ سررسید', c.due)}
      ${select('contactId', 'طرف حساب', contactOptions(state), c.contactId, { blank: '—' })}
      ${select('status', 'وضعیت', CHEQUE_STATUS, c.status)}
      ${textarea('note', 'توضیح', c.note || '')}
    </div>`,
    onSubmit(values) {
      if (num(values.amount) <= 0) { toast('مبلغ چک را وارد کنید.', 'red'); return false; }
      ctx.store.put('cheque', { id: c.id, ...values, amount: num(values.amount) });
      toast('چک ذخیره شد', 'green');
      ctx.refresh();
      return true;
    },
  });
}

function chequeSettle(ctx, cheque) {
  const { state, store } = ctx;
  const incoming = cheque.kind === CHEQUE_KINDS[0];
  const hasInvoice = !!cheque.invoiceId;
  openDrawer({
    title: 'پاس کردن چک',
    submitLabel: 'ثبت پاس شدن',
    body: `<p class="muted small">مبلغ ${toman(cheque.amount)} به عنوان ${incoming ? 'درآمد' : 'هزینه'} در حساب ثبت می‌شود${hasInvoice ? ' و به‌صورت تسویه به فاکتور مرتبط متصل می‌گردد (بدون دوباره‌شماری درآمد/هزینه).' : '.'}</p>
      <div class="form-grid">
        ${dateField('date', 'تاریخ پاس شدن', todayIso())}
        ${select('accountId', 'حساب', accountOptions(state), state.accounts[0]?.id || '', { blank: '—' })}
      </div>`,
    onSubmit(values) {
      store.batch(() => {
        const txn = store.put('txn', {
          date: values.date || todayIso(),
          type: incoming ? 'درآمد' : 'هزینه',
          cat: incoming ? 'وصول چک' : 'پرداخت چک',
          amount: num(cheque.amount), accountId: values.accountId, contactId: cheque.contactId,
          method: 'چک', note: `پاس شدن چک شماره ${cheque.no || ''}`,
          invoiceId: cheque.invoiceId || '',
          // چک متصل به فاکتور قبلاً به‌صورت تعهدی ثبت شده؛ پس هنگام پاس شدن «تسویه» است تا دوباره درآمد/هزینه نشود
          settle: hasInvoice,
        });
        store.put('cheque', { ...cheque, status: 'پاس شده', txnId: txn.id });
      });
      toast('چک پاس شد', 'green');
      ctx.refresh();
      return true;
    },
  });
}

export const cheques = {
  title: 'چک‌ها',
  subtitle: () => 'چک‌های دریافتی و پرداختی به تفکیک سررسید',
  actions: () => `
    <button class="btn" data-export>خروجی CSV</button>
    <button class="btn btn-primary" data-new>ثبت چک</button>`,

  render(ctx) {
    const { state } = ctx;
    const filter = ctx.params.status || 'در جریان';
    const soon = isoPlusDays(7);
    const list = state.cheques
      .filter((c) => filter === 'همه' || c.status === filter)
      .sort((a, b) => (a.due || '').localeCompare(b.due || ''));

    const rows = list.map((c) => ({
      _id: c.id,
      kind: chip(c.kind.startsWith('دریافت') ? 'دریافتی' : 'پرداختی', c.kind.startsWith('دریافت') ? 'green' : 'orange'),
      no: `<span class="nums">${esc(c.no || '—')}</span>`,
      bank: esc(c.bank || '—'),
      party: esc(contactName(state, c.contactId)),
      due: `${isoToJalali(c.due)}${c.status === 'در جریان' && c.due <= soon ? ' ' + chip('نزدیک', 'red') : ''}`,
      amount: money(c.amount),
      status: chip(c.status, c.status === 'پاس شده' ? 'green' : c.status === 'برگشتی' ? 'red' : c.status === 'باطل شده' ? '' : 'blue'),
      actions: rowActions([
        ...(c.status === 'در جریان' ? [{ icon: icon('check'), title: 'پاس شد', attrs: `data-settle="${c.id}"` }] : []),
        { icon: icon('edit'), title: 'ویرایش', attrs: `data-edit="${c.id}"` },
        { icon: icon('trash'), title: 'حذف', attrs: `data-del="${c.id}"`, danger: true },
      ]),
    }));

    const inSum = openCheques(state, CHEQUE_KINDS[0]).reduce((a, c) => a + num(c.amount), 0);
    const outSum = openCheques(state, CHEQUE_KINDS[1]).reduce((a, c) => a + num(c.amount), 0);
    const dueSoon = state.cheques.filter((c) => c.status === 'در جریان' && c.due && c.due <= soon);

    return `
      ${dueSoon.length ? banner(`<b>${faNum(dueSoon.length)} چک</b> تا ۷ روز آینده سررسید می‌شود.`, 'orange', icon('alert')) + '<div style="height:var(--sp-4)"></div>' : ''}
      <div class="grid cols-2" style="margin-bottom:var(--sp-4)">
        ${stat({ label: 'چک‌های دریافتی در جریان', value: money(inSum), unit: 'تومان', tone: 'green' })}
        ${stat({ label: 'چک‌های پرداختی در جریان', value: money(outSum), unit: 'تومان', tone: 'red' })}
      </div>
      <div class="cluster" style="margin-bottom:var(--sp-4)">
        ${['در جریان', ...CHEQUE_STATUS.filter((s) => s !== 'در جریان'), 'همه'].map((s) =>
          `<button class="chip" data-status="${esc(s)}"${s === filter ? ' data-tone="blue"' : ''}>${esc(s)}</button>`).join('')}
      </div>
      ${card({
        body: table([
          { key: 'kind', label: 'نوع' },
          { key: 'no', label: 'شماره' },
          { key: 'bank', label: 'بانک' },
          { key: 'party', label: 'طرف حساب' },
          { key: 'due', label: 'سررسید' },
          { key: 'amount', label: 'مبلغ', num: true },
          { key: 'status', label: 'وضعیت' },
          { key: 'actions', label: '' },
        ], rows, { emptyState: empty('چکی ثبت نشده', 'چک‌های دریافتی و پرداختی را اینجا مدیریت کنید.', icon('cheque', 28)) }),
        tight: true,
      })}`;
  },

  mount(root, ctx) {
    root.addEventListener('click', async (e) => {
      if (e.target.closest('[data-new]')) return chequeForm(ctx);
      const s = e.target.closest('[data-status]');
      if (s) return ctx.setParams({ status: s.dataset.status });
      const settle = e.target.closest('[data-settle]');
      if (settle) return chequeSettle(ctx, ctx.state.cheques.find((c) => c.id === settle.dataset.settle));
      const edit = e.target.closest('[data-edit]');
      if (edit) return chequeForm(ctx, ctx.state.cheques.find((c) => c.id === edit.dataset.edit));
      if (e.target.closest('[data-export]')) {
        const lines = ['نوع,شماره,بانک,طرف حساب,سررسید,مبلغ,وضعیت'];
        ctx.state.cheques.forEach((c) => lines.push([c.kind, c.no, c.bank, contactName(ctx.state, c.contactId), isoToJalali(c.due), num(c.amount), c.status].map(csvCell).join(',')));
        download('hesabyar-cheques.csv', lines.join('\n'), 'text/csv;charset=utf-8');
        return undefined;
      }
      const del = e.target.closest('[data-del]');
      if (del && await confirmDialog({ title: 'حذف چک؟', message: 'این چک از فهرست حذف می‌شود.' })) {
        ctx.store.remove('cheque', del.dataset.del);
        toast('حذف شد');
      }
      return undefined;
    });
  },
};

/* ================================ بودجه ================================ */

export const budgets = {
  title: 'بودجه ماهانه',
  subtitle: () => 'سقف هزینه هر دسته و مقایسه با عملکرد',
  actions: () => '<button class="btn btn-primary" data-new>تعیین بودجه</button>',

  render(ctx) {
    const { state } = ctx;
    const key = ctx.params.month || currentMonthKey();
    const list = state.budgets.filter((b) => b.month === key);
    const spentOf = (cat) => monthTxns(state, key)
      .filter((t) => isLedgerExpense(t) && t.cat === cat)
      .reduce((a, t) => a + num(t.amount), 0);

    const meters = list.length ? `<div class="meters">${list.map((b) => {
      const spent = spentOf(b.cat);
      const pct = Math.min(100, (spent / Math.max(1, num(b.amount))) * 100);
      const tone = pct >= 100 ? 'red' : pct >= 80 ? 'orange' : 'green';
      return `<div class="meter">
        <span class="name">${esc(b.cat)}</span>
        <span class="track"><span class="fill" data-tone="${tone}" style="width:${pct}%"></span></span>
        <span class="nums small">${money(spent)} / ${money(b.amount)}
          <button class="btn btn-sm btn-icon btn-danger" data-del="${b.id}" title="حذف" aria-label="حذف">${icon('close')}</button></span>
      </div>`;
    }).join('')}</div>` : empty('برای این ماه بودجه‌ای تعیین نشده', 'مثلاً سقف هزینه «اجاره مغازه» را مشخص کنید.', icon('budget', 28));

    const months = lastMonthKeys(12);
    return `
      <div class="field" style="max-width:260px">
        <label class="lbl" for="month-pick">ماه</label>
        <div class="select-wrap"><select id="month-pick">${months.map((m) => `<option value="${m}"${m === key ? ' selected' : ''}>${esc(monthKeyLabel(m))}</option>`).join('')}</select></div>
      </div>
      ${card({ title: `بودجه ${monthKeyLabel(key)}`, body: meters })}`;
  },

  mount(root, ctx) {
    root.addEventListener('change', (e) => {
      if (e.target.id === 'month-pick') ctx.setParams({ month: e.target.value });
    });
    root.addEventListener('click', async (e) => {
      if (e.target.closest('[data-new]')) {
        const key = ctx.params.month || currentMonthKey();
        openDrawer({
          title: 'تعیین بودجه',
          body: `<div class="form-grid">
            ${select('cat', 'دسته هزینه', EXPENSE_CATS, EXPENSE_CATS[1])}
            ${numberField('amount', 'سقف ماهانه (تومان)', '')}
          </div>`,
          onSubmit(values) {
            if (num(values.amount) <= 0) { toast('مبلغ را وارد کنید.', 'red'); return false; }
            const existing = ctx.state.budgets.find((b) => b.month === key && b.cat === values.cat);
            ctx.store.put('budget', { id: existing?.id, month: key, cat: values.cat, amount: num(values.amount) });
            toast('بودجه ثبت شد', 'green');
            ctx.refresh();
            return true;
          },
        });
        return;
      }
      const del = e.target.closest('[data-del]');
      if (del && await confirmDialog({ title: 'حذف بودجه؟', message: 'این سقف هزینه حذف می‌شود.' })) {
        ctx.store.remove('budget', del.dataset.del);
      }
    });
  },
};

/* ================================ اسناد ================================ */

export const docs = {
  title: 'اسناد و مالیات',
  subtitle: () => 'فاکتورهای رسمی، رسیدها و اسناد مالیاتی',
  actions: () => '<button class="btn btn-primary" data-new>ثبت سند</button>',

  render(ctx) {
    const { state } = ctx;
    const year = String(ctx.params.year || monthKey(todayIso()).split('-')[0]);
    const list = state.docs.filter((d) => monthKey(d.date).startsWith(year))
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    const years = uniq(state.docs.map((d) => monthKey(d.date).split('-')[0])).concat(year);

    const rows = list.map((d) => ({
      _id: d.id,
      title: `<b>${esc(d.title)}</b>${d.no ? `<div class="tiny muted">${esc(d.no)}</div>` : ''}`,
      type: esc(d.type),
      date: isoToJalali(d.date),
      amount: money(d.amount),
      tax: money(d.tax),
      actions: rowActions([{ icon: icon('trash'), title: 'حذف', attrs: `data-del="${d.id}"`, danger: true }]),
    }));

    return `
      <div class="grid cols-2" style="margin-bottom:var(--sp-4)">
        ${stat({ label: `جمع مبلغ اسناد ${faNum(year)}`, value: moneyShort(list.reduce((a, d) => a + num(d.amount), 0)), unit: 'تومان', tone: 'blue' })}
        ${stat({ label: 'جمع مالیات اسناد', value: moneyShort(list.reduce((a, d) => a + num(d.tax), 0)), unit: 'تومان', tone: 'orange' })}
      </div>
      <div class="cluster" style="margin-bottom:var(--sp-4)">
        ${[...new Set(years)].map((y) => `<button class="chip" data-year="${esc(y)}"${y === year ? ' data-tone="blue"' : ''}>${faNum(y)}</button>`).join('')}
      </div>
      ${card({
        body: table([
          { key: 'title', label: 'عنوان' },
          { key: 'type', label: 'نوع' },
          { key: 'date', label: 'تاریخ' },
          { key: 'amount', label: 'مبلغ', num: true },
          { key: 'tax', label: 'مالیات', num: true },
          { key: 'actions', label: '' },
        ], rows, { emptyState: empty('سندی ثبت نشده', 'فاکتورهای رسمی و رسیدهای مالیاتی را بایگانی کنید.', icon('doc', 28)) }),
        tight: true,
      })}`;
  },

  mount(root, ctx) {
    root.addEventListener('click', async (e) => {
      const y = e.target.closest('[data-year]');
      if (y) return ctx.setParams({ year: y.dataset.year });
      if (e.target.closest('[data-new]')) {
        openDrawer({
          title: 'ثبت سند',
          body: `<div class="form-grid">
            ${text('title', 'عنوان سند', '', { span: true })}
            ${select('type', 'نوع', DOC_TYPES, DOC_TYPES[0])}
            ${dateField('date', 'تاریخ', todayIso())}
            ${text('no', 'شماره سند', '')}
            ${numberField('amount', 'مبلغ (تومان)', '')}
            ${numberField('tax', 'مالیات (تومان)', '')}
            ${textarea('note', 'توضیح', '')}
          </div>`,
          onSubmit(values) {
            if (!values.title) { toast('عنوان الزامی است.', 'red'); return false; }
            ctx.store.put('doc', { ...values, amount: num(values.amount), tax: num(values.tax) });
            toast('سند ذخیره شد', 'green');
            ctx.refresh();
            return true;
          },
        });
        return undefined;
      }
      const del = e.target.closest('[data-del]');
      if (del && await confirmDialog({ title: 'حذف سند؟', message: 'این سند حذف می‌شود.' })) {
        ctx.store.remove('doc', del.dataset.del);
        toast('حذف شد');
      }
      return undefined;
    });
  },
};

/* =============================== گزارش‌ها =============================== */

const PERIOD_PRESETS = [
  { key: 'month', label: 'ماه جاری' },
  { key: '3m', label: '۳ ماه اخیر' },
  { key: '6m', label: '۶ ماه اخیر' },
  { key: 'year', label: 'امسال' },
  { key: 'all', label: 'کل دوره' },
];

function periodTitleOf(period) {
  if (period === '3m') return '۳ ماه اخیر';
  if (period === '6m') return '۶ ماه اخیر';
  if (period === 'year') return `سال ${faNum(currentMonthKey().split('-')[0])}`;
  if (period === 'all') return 'کل دوره';
  return monthKeyLabel(period);
}

/** کشوی ریزتراکنش‌های یک دسته (وقتی کاربر روی یک دسته هزینه یا درآمد کلیک می‌کند) */
function openCategoryDrilldown(ctx, { cat, kind, items, total, periodLabel, periodKey }) {
  const { state } = ctx;
  const sorted = items.slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  openDrawer({
    title: `${kind === 'income' ? 'درآمدهای' : 'هزینه‌های'} «${cat}»`,
    wide: true,
    extraActions: `<button type="button" class="btn btn-sm" data-go-money>مشاهده در دفتر درآمد و هزینه</button>`,
    body: `
      <div class="rep-insight">
        در بازهٔ <b>${esc(periodLabel)}</b>، مجموعاً <b>${money(total)} تومان</b> در <b>${faNum(sorted.length)} تراکنش</b> برای «<b>${esc(cat)}</b>» ثبت شده است.
      </div>
      ${table([
        { key: 'date', label: 'تاریخ' },
        { key: 'account', label: 'کارت / حساب' },
        { key: 'party', label: 'طرف حساب' },
        { key: 'method', label: 'روش' },
        { key: 'note', label: 'توضیح' },
        { key: 'amount', label: 'مبلغ', num: true },
      ], sorted.map((t) => ({
        date: isoToJalali(t.date),
        account: t.accrual ? '<span class="muted">نسیه</span>' : esc(accountName(state, t.accountId)),
        party: esc(contactName(state, t.contactId)),
        method: esc(t.method || '—'),
        note: esc(t.note || '—'),
        amount: money(t.amount),
      })))}`,
    onMount(form, api2) {
      const drawer = form.closest('.drawer');
      drawer?.addEventListener('click', (e) => {
        if (e.target.closest('[data-go-money]')) {
          api2.close();
          const m = /^\d{4}-\d{2}$/.test(periodKey) ? periodKey : 'all';
          ctx.go('money', { month: m, cat, type: kind === 'income' ? 'درآمد' : 'هزینه' });
        }
      });
    },
  });
}

function buildReportData(ctx) {
  const { state } = ctx;
  const rawPeriod = ctx.params.period || currentMonthKey();
  const period = rawPeriod === 'month' ? currentMonthKey() : rawPeriod;
  const accFilter = ctx.params.acc || '';

  const txns = state.txns.filter((t) => matchPeriod(t.date, period))
    .filter((t) => (!accFilter ? true : (t.accountId === accFilter || t.toAccountId === accFilter)));

  const invoices = state.invoices.filter((i) => matchPeriod(i.date, period));

  const expBreak = breakdownByCategory(txns, isLedgerExpense);
  const incBreak = breakdownByCategory(txns, isLedgerIncome);
  const methodBreak = breakdownByCategory(
    txns.filter((t) => (isLedgerExpense(t) || isLedgerIncome(t)) && !t.accrual),
    () => true,
  );
  // تفکیک واقعی بر اساس روش پرداخت (method)
  const byMethodMap = new Map();
  let methodTotal = 0;
  txns.filter((t) => isLedgerExpense(t) || isLedgerIncome(t)).forEach((t) => {
    const m = t.method || 'نامشخص';
    const amt = num(t.amount);
    if (amt <= 0) return;
    methodTotal += amt;
    const prev = byMethodMap.get(m) || { cat: m, amount: 0, count: 0, inAmt: 0, outAmt: 0 };
    prev.amount += amt;
    prev.count += 1;
    if (t.type === 'درآمد') prev.inAmt += amt;
    else prev.outAmt += amt;
    byMethodMap.set(m, prev);
  });
  const methodItems = [...byMethodMap.values()]
    .sort((a, b) => b.amount - a.amount)
    .map((x) => ({ ...x, share: methodTotal > 0 ? (x.amount / methodTotal) * 100 : 0 }));

  // پرفروش‌ترین و پرسودترین کالاها در بازه انتخابی
  const salesMap = new Map();
  let totalSalesRev = 0;
  let totalSalesProfit = 0;
  invoices.filter((i) => SALES_SIGN[i.kind]).forEach((inv) => {
    const sign = SALES_SIGN[inv.kind];
    (inv.items || []).forEach((it) => {
      const name = it.desc || '—';
      const qty = num(it.qty);
      const rev = Math.max(0, qty * num(it.price) - num(it.discount));
      const prod = state.products.find((p) => p.id === it.productId);
      const cost = (num(it.cost) || (prod ? num(prod.buy) : 0)) * qty;
      const prof = rev - cost;
      totalSalesRev += sign * rev;
      totalSalesProfit += sign * prof;
      const prev = salesMap.get(name) || { qty: 0, amount: 0, profit: 0 };
      salesMap.set(name, {
        qty: prev.qty + sign * qty,
        amount: prev.amount + sign * rev,
        profit: prev.profit + sign * prof,
      });
    });
  });
  const topProducts = [...salesMap.entries()]
    .filter(([, v]) => v.qty > 0 || v.amount > 0)
    .sort((a, b) => b[1].amount - a[1].amount)
    .slice(0, 10);

  // عملکرد ۶ ماه اخیر (با اعمال فیلتر کارت در صورت انتخاب)
  const months6 = lastMonthKeys(6).slice().reverse();
  const sixMonths = months6.map((m) => {
    const mTxns = state.txns.filter((t) => monthKey(t.date) === m)
      .filter((t) => (!accFilter ? true : (t.accountId === accFilter || t.toAccountId === accFilter)));
    const inc = sum(mTxns.filter(isLedgerIncome), (t) => t.amount);
    const exp = sum(mTxns.filter(isLedgerExpense), (t) => t.amount);
    const prof = monthSalesProfit(state, m);
    return { key: m, label: monthKeyLabel(m), shortLabel: monthKeyLabel(m).split(' ')[0], inc, exp, net: inc - exp, prof };
  });

  // گردش کارت‌ها و حساب‌ها در این بازه
  const accountRows = state.accounts.map((a) => ({
    account: a,
    ...accountSummary(a.id, state, txns),
  }));

  return {
    period,
    periodLabel: periodTitleOf(period),
    accFilter,
    txns,
    expBreak,
    incBreak,
    methodBreak,
    methodItems,
    methodTotal,
    totalSalesRev,
    totalSalesProfit,
    topProducts,
    sixMonths,
    accountRows,
  };
}

export const reports = {
  title: 'گزارش‌ها و تحلیل مالی',
  subtitle: () => 'تفکیک دقیق هزینه‌ها، سود و زیان، عملکرد کارت‌های بانکی و کالاهای پرفروش',
  actions: () => `
    <button class="btn" data-print-report>${icon('print', 16)} چاپ</button>
    <button class="btn" data-csv>خروجی CSV</button>
    <button class="btn btn-primary" data-xlsx>خروجی اکسل (.xlsx)</button>`,

  render(ctx) {
    const { state } = ctx;
    const rep = buildReportData(ctx);
    const tab = ctx.params.tab || 'expense';
    const months12 = lastMonthKeys(12);
    const isMonthPeriod = /^\d{4}-\d{2}$/.test(rep.period);
    const curMonth = currentMonthKey();

    // مقایسه با ماه قبل وقتی ماه جاری یا یک ماه مشخص انتخاب شده
    let prevHint = '';
    if (isMonthPeriod) {
      const idx = months12.indexOf(rep.period);
      if (idx >= 0 && months12[idx + 1]) {
        const prevExp = monthExpense(state, months12[idx + 1]);
        if (prevExp > 0) {
          const pct = Math.round(((rep.expBreak.total - prevExp) / prevExp) * 100);
          prevHint = pct === 0 ? 'برابر ماه قبل' : `${faNum(Math.abs(pct))}٪ ${pct > 0 ? 'بیشتر' : 'کمتر'} از ماه قبل`;
        }
      }
    }

    const netCash = rep.incBreak.total - rep.expBreak.total;
    const marginPct = rep.totalSalesRev > 0 ? Math.round((rep.totalSalesProfit / rep.totalSalesRev) * 100) : 0;
    const netWorth = cashTotal(state) + stockValue(state) + receivable(state) - payable(state);

    // ساخت محتوای تب تفکیک
    const renderCategoryPanel = (kind, brk) => {
      const labelWord = kind === 'income' ? 'درآمد' : 'هزینه';
      if (!brk.items.length) {
        return empty(`در ${rep.periodLabel} ${labelWord}ای ثبت نشده است`, 'با ثبت تراکنش‌ها، تفکیک دقیق هر کار و دسته اینجا نمایش داده می‌شود.', icon('report', 28));
      }
      const top = brk.items[0];
      const insight = `در <b>${esc(rep.periodLabel)}</b> مجموعاً <b>${money(brk.total)} تومان</b> در <b>${faNum(brk.items.length)} دسته</b> ${labelWord} داشتید. بیشترین ${labelWord} شما بابت «<b>${esc(top.cat)}</b>» به مبلغ <b>${money(top.amount)} تومان</b> (${faNum(Math.round(top.share))}٪ کل) بوده است.`;

      return `
        <div class="rep-insight">${insight}</div>
        <div class="rep-split">
          ${renderDonutSvg(brk.items, brk.total, `کل ${labelWord}`)}
          <div class="cat-list">
            ${brk.items.map((it, idx) => `
              <button type="button" class="cat-row" data-drill-cat="${esc(it.cat)}" data-drill-kind="${kind}">
                <div class="cat-row-top">
                  <span class="cat-dot" style="background:${CHART_COLORS[idx % CHART_COLORS.length]}"></span>
                  <span class="cat-name">${esc(it.cat)}</span>
                  <span class="cat-cnt nums">${faNum(it.count)} مورد · ${faNum(Math.round(it.share))}٪</span>
                  <span class="cat-val nums">${money(it.amount)} <span class="tiny muted">تومان</span></span>
                </div>
                <div class="cat-bar"><span style="width:${Math.max(2, it.share)}%;background:${CHART_COLORS[idx % CHART_COLORS.length]}"></span></div>
              </button>`).join('')}
          </div>
        </div>
        <p class="tiny muted" style="margin:12px 0 0">روی هر دسته کلیک کنید تا ریز همهٔ تراکنش‌های آن کار را ببینید.</p>`;
    };

    let tabBody = '';
    if (tab === 'expense') {
      tabBody = renderCategoryPanel('expense', rep.expBreak);
    } else if (tab === 'income') {
      tabBody = renderCategoryPanel('income', rep.incBreak);
    } else if (tab === 'accounts') {
      tabBody = table([
        { key: 'name', label: 'کارت / حساب' },
        { key: 'inAmt', label: `واریز (${rep.periodLabel})`, num: true },
        { key: 'outAmt', label: `برداشت (${rep.periodLabel})`, num: true },
        { key: 'net', label: 'تغییر خالص', num: true },
        { key: 'balance', label: 'موجودی فعلی', num: true },
      ], rep.accountRows.map((r) => ({
        name: `<b>${esc(r.account.name)}</b>${r.account.bank ? `<div class="tiny muted">${esc(r.account.bank)}${r.account.cardNo ? ` · ${esc(r.account.cardNo)}` : ''}</div>` : ''}`,
        inAmt: `<span style="color:var(--green)">+${money(r.inTotal)}</span>`,
        outAmt: `<span style="color:var(--red)">−${money(r.outTotal)}</span>`,
        net: `<b class="nums">${r.net >= 0 ? '+' : ''}${money(r.net)}</b>`,
        balance: `<b class="nums">${money(r.balance)}</b>`,
      })), { emptyState: empty('کارت یا حسابی ثبت نشده', 'از بخش «کارت‌ها و حساب‌ها» کارت‌های بانکی خود را اضافه کنید.', icon('wallet', 28)) });
    } else {
      tabBody = rep.methodItems.length ? table([
        { key: 'method', label: 'روش پرداخت' },
        { key: 'count', label: 'تعداد', num: true },
        { key: 'inAmt', label: 'دریافتی', num: true },
        { key: 'outAmt', label: 'پرداختی', num: true },
        { key: 'share', label: 'سهم', num: true },
      ], rep.methodItems.map((m) => ({
        method: `<b>${esc(m.cat)}</b>`,
        count: faNum(m.count),
        inAmt: money(m.inAmt),
        outAmt: money(m.outAmt),
        share: `${faNum(Math.round(m.share))}٪`,
      }))) : empty('تراکنشی در این بازه ثبت نشده', '', icon('swap', 28));
    }

    // نمودار میله‌ای ۶ ماه اخیر
    const maxBar = Math.max(1, ...rep.sixMonths.flatMap((m) => [m.inc, m.exp]));
    const chartHtml = `
      <div class="rep-legend">
        <span><i style="background:var(--green)"></i> درآمد</span>
        <span><i style="background:var(--red)"></i> هزینه</span>
      </div>
      <div class="rep-bars">
        ${rep.sixMonths.map((m) => `
          <div class="rep-bar-col" title="${esc(m.label)} — درآمد: ${money(m.inc)} | هزینه: ${money(m.exp)}">
            <div class="rep-bar-pair">
              <i class="inc" style="height:${Math.round((m.inc / maxBar) * 100)}%"></i>
              <i class="exp" style="height:${Math.round((m.exp / maxBar) * 100)}%"></i>
            </div>
            <span class="rep-bar-lbl">${esc(m.shortLabel)}</span>
          </div>`).join('')}
      </div>`;

    return `
      <div class="rep-toolbar">
        <div class="rep-periods">
          ${PERIOD_PRESETS.map((p) => {
            const active = p.key === 'month' ? rep.period === curMonth : rep.period === p.key;
            return `<button type="button" class="chip" data-rep-period="${p.key === 'month' ? curMonth : p.key}"${active ? ' data-tone="blue"' : ''}>${esc(p.label)}</button>`;
          }).join('')}
        </div>
        <div class="field">
          <label class="lbl" for="rep-month-sel">انتخاب ماه مشخص</label>
          <div class="select-wrap"><select id="rep-month-sel">
            <option value="">— انتخاب ماه —</option>
            ${months12.map((m) => `<option value="${m}"${m === rep.period ? ' selected' : ''}>${esc(monthKeyLabel(m))}</option>`).join('')}
          </select></div>
        </div>
        <div class="field">
          <label class="lbl" for="rep-acc-sel">فیلتر کارت / حساب</label>
          <div class="select-wrap"><select id="rep-acc-sel">
            <option value="">همه کارت‌ها و حساب‌ها</option>
            ${accountOptions(state).map((a) => `<option value="${esc(a.v)}"${a.v === rep.accFilter ? ' selected' : ''}>${esc(a.t)}</option>`).join('')}
          </select></div>
        </div>
      </div>

      <div class="grid cols-4" style="margin-bottom:var(--sp-4)">
        ${stat({ label: `درآمد ${rep.periodLabel}`, value: moneyShort(rep.incBreak.total), unit: 'تومان', tone: 'green', hint: rep.incBreak.items[0] ? `بیشترین: ${rep.incBreak.items[0].cat}` : '' })}
        ${stat({ label: `هزینه ${rep.periodLabel}`, value: moneyShort(rep.expBreak.total), unit: 'تومان', tone: 'red', hint: prevHint || (rep.expBreak.items[0] ? `بیشترین: ${rep.expBreak.items[0].cat}` : '') })}
        ${stat({ label: 'خالص (درآمد − هزینه)', value: moneyShort(netCash), unit: 'تومان', tone: netCash >= 0 ? 'blue' : 'orange', hint: rep.totalSalesRev > 0 ? `سود فروش: ${moneyShort(rep.totalSalesProfit)} (${faNum(marginPct)}٪)` : '' })}
        ${stat({ label: 'ارزش خالص کسب‌وکار', value: moneyShort(netWorth), unit: 'تومان', tone: 'blue', hint: `نقد ${moneyShort(cashTotal(state))} · انبار ${moneyShort(stockValue(state))}` })}
      </div>

      ${tabs([
        { key: 'expense', label: `تفکیک هزینه‌ها (${faNum(rep.expBreak.items.length)})` },
        { key: 'income', label: `تفکیک درآمدها (${faNum(rep.incBreak.items.length)})` },
        { key: 'accounts', label: `کارت‌ها و حساب‌ها (${faNum(state.accounts.length)})` },
        { key: 'methods', label: 'روش‌های پرداخت' },
      ], tab, 'data-rep-tab')}

      <div style="margin-bottom:var(--sp-4)">
        ${card({
          title: tab === 'expense' ? `هزینه‌های ${rep.periodLabel} به تفکیک هر کار`
            : tab === 'income' ? `درآمدهای ${rep.periodLabel} به تفکیک منبع`
            : tab === 'accounts' ? `گردش کارت‌های بانکی و صندوق در ${rep.periodLabel}`
            : `تراکنش‌ها به تفکیک روش پرداخت (${rep.periodLabel})`,
          body: tabBody,
          tight: tab === 'accounts' || tab === 'methods',
        })}
      </div>

      <div class="grid cols-sidebar">
        ${card({
          title: 'روند شش ماه اخیر (درآمد در برابر هزینه)',
          body: `${chartHtml}<div style="height:10px"></div>${table([
            { key: 'month', label: 'ماه' },
            { key: 'income', label: 'درآمد', num: true },
            { key: 'expense', label: 'هزینه', num: true },
            { key: 'net', label: 'خالص', num: true },
            { key: 'profit', label: 'سود فروش', num: true },
          ], rep.sixMonths.slice().reverse().map((m) => ({
            month: esc(m.label),
            income: money(m.inc),
            expense: money(m.exp),
            net: `<b class="nums" style="color:${m.net >= 0 ? 'var(--green)' : 'var(--red)'}">${money(m.net)}</b>`,
            profit: money(m.prof),
          })))}`,
        })}
        ${card({
          title: `پرفروش‌ترین کالاها (${rep.periodLabel})`,
          tight: true,
          body: table([
            { key: 'name', label: 'کالا' },
            { key: 'qty', label: 'تعداد', num: true },
            { key: 'amount', label: 'فروش', num: true },
            { key: 'profit', label: 'سود', num: true },
          ], rep.topProducts.map(([name, v]) => {
            const mPct = v.amount > 0 ? Math.round((v.profit / v.amount) * 100) : 0;
            return {
              name: `<b>${esc(name)}</b><div class="tiny muted">حاشیه سود: ${faNum(mPct)}٪</div>`,
              qty: faNum(v.qty),
              amount: money(v.amount),
              profit: `<span style="color:${v.profit >= 0 ? 'var(--green)' : 'var(--red)'}">${money(v.profit)}</span>`,
            };
          }), { emptyState: empty('در این بازه فروشی ثبت نشده', '', icon('invoice', 28)) }),
        })}
      </div>`;
  },

  mount(root, ctx) {
    root.addEventListener('change', (e) => {
      if (e.target.id === 'rep-month-sel' && e.target.value) ctx.setParams({ period: e.target.value });
      if (e.target.id === 'rep-acc-sel') ctx.setParams({ acc: e.target.value });
    });

    root.addEventListener('click', (e) => {
      const per = e.target.closest('[data-rep-period]');
      if (per) { ctx.setParams({ period: per.dataset.repPeriod }); return; }

      const tab = e.target.closest('[data-rep-tab]');
      if (tab) { ctx.setParams({ tab: tab.dataset.repTab }); return; }

      const drill = e.target.closest('[data-drill-cat]');
      if (drill) {
        const rep = buildReportData(ctx);
        const kind = drill.dataset.drillKind;
        const brk = kind === 'income' ? rep.incBreak : rep.expBreak;
        const hit = brk.items.find((x) => x.cat === drill.dataset.drillCat);
        if (hit) {
          openCategoryDrilldown(ctx, {
            cat: hit.cat, kind, items: hit.txns, total: hit.amount,
            periodLabel: rep.periodLabel, periodKey: rep.period,
          });
        }
        return;
      }

      if (e.target.closest('[data-xlsx]')) {
        const rep = buildReportData(ctx);
        const rows = [
          ['بازه گزارش', rep.periodLabel, '', '', ''],
          ['جمع درآمد', rep.incBreak.total, 'جمع هزینه', rep.expBreak.total, 'خالص: ' + (rep.incBreak.total - rep.expBreak.total)],
          [],
          ['نوع', 'دسته / کار', 'تعداد تراکنش', 'مبلغ (تومان)', 'سهم (درصد)'],
          ...rep.expBreak.items.map((it) => ['هزینه', it.cat, it.count, it.amount, Math.round(it.share)]),
          ...rep.incBreak.items.map((it) => ['درآمد', it.cat, it.count, it.amount, Math.round(it.share)]),
          [],
          ['تاریخ', 'نوع', 'دسته / کار', 'کارت / حساب', 'مبلغ (تومان)', 'توضیح'],
          ...rep.txns.map((t) => [isoToJalali(t.date), t.type, t.cat || 'متفرقه', accountName(ctx.state, t.accountId), num(t.amount), t.note || '']),
        ];
        const bytes = buildXlsx(rows, 'گزارش مالی');
        download(
          `hesabyar-report-${isoToJalali(todayIso()).replace(/\//g, '-')}.xlsx`,
          bytes,
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        );
        toast('فایل اکسل گزارش دانلود شد', 'green');
        return;
      }

      if (e.target.closest('[data-csv]')) {
        const rep = buildReportData(ctx);
        const lines = ['نوع رکورد,تاریخ,دسته/کار,کارت/حساب,طرف حساب,مبلغ,توضیح'];
        rep.txns.forEach((t) => lines.push([
          t.type, isoToJalali(t.date), t.cat || '', accountName(ctx.state, t.accountId),
          contactName(ctx.state, t.contactId), num(t.amount), t.note || '',
        ].map(csvCell).join(',')));
        download(`hesabyar-report-${isoToJalali(todayIso()).replace(/\//g, '-')}.csv`, lines.join('\n'), 'text/csv;charset=utf-8');
        toast('خروجی CSV آماده شد', 'green');
        return;
      }

      if (e.target.closest('[data-print-report]')) {
        const rep = buildReportData(ctx);
        const area = document.getElementById('print-area');
        if (!area) return;
        area.innerHTML = `<div class="print-doc">
          <div class="ph">
            <div><h2>گزارش مالی ${esc(ctx.state.settings.shop || 'حساب‌یار')}</h2><div>بازه: ${esc(rep.periodLabel)}</div></div>
            <div>تاریخ چاپ: ${faNum(isoToJalali(todayIso()))}</div>
          </div>
          <table>
            <tr><th>جمع درآمد</th><th>جمع هزینه</th><th>خالص</th><th>سود ناخالص فروش</th></tr>
            <tr><td>${money(rep.incBreak.total)} تومان</td><td>${money(rep.expBreak.total)} تومان</td><td>${money(rep.incBreak.total - rep.expBreak.total)} تومان</td><td>${money(rep.totalSalesProfit)} تومان</td></tr>
          </table>
          <h3 style="margin-top:16px">تفکیک هزینه‌ها</h3>
          <table>
            <tr><th>دسته / کار</th><th>تعداد</th><th>سهم</th><th>مبلغ (تومان)</th></tr>
            ${rep.expBreak.items.map((it) => `<tr><td>${esc(it.cat)}</td><td>${faNum(it.count)}</td><td>${faNum(Math.round(it.share))}٪</td><td>${money(it.amount)}</td></tr>`).join('') || '<tr><td colspan="4">هزینه‌ای ثبت نشده</td></tr>'}
          </table>
          <h3 style="margin-top:16px">وضعیت کارت‌ها و حساب‌ها</h3>
          <table>
            <tr><th>کارت / حساب</th><th>واریز در بازه</th><th>برداشت در بازه</th><th>موجودی فعلی</th></tr>
            ${rep.accountRows.map((r) => `<tr><td>${esc(accountLabel(r.account))}</td><td>${money(r.inTotal)}</td><td>${money(r.outTotal)}</td><td>${money(r.balance)}</td></tr>`).join('') || '<tr><td colspan="4">حسابی ثبت نشده</td></tr>'}
          </table>
        </div>`;
        window.print();
      }
    });
  },
};

/* ======================= اقساط و سررسید نسیه‌ها ======================= */

function payInstallmentDrawer(ctx, inst) {
  const { state, store } = ctx;
  openDrawer({
    title: `ثبت پرداخت قسط ${faNum(inst.no || '')}`,
    submitLabel: 'تأیید دریافت قسط',
    body: `
      ${banner(`مبلغ قسط: <b>${toman(inst.amount)}</b> — مشتری: <b>${esc(contactName(state, inst.contactId))}</b>`, 'green', icon('calendar'))}
      <div class="form-grid" style="margin-top:var(--sp-3)">
        ${dateField('date', 'تاریخ دریافت', todayIso())}
        ${select('accountId', 'واریز به کارت / صندوق', accountOptions(state), state.accounts[0]?.id || '', { blank: '—' })}
        ${select('method', 'روش پرداخت', PAY_METHODS.filter((m) => m !== 'اعتباری'), 'کارت به کارت')}
        ${textarea('note', 'توضیح', inst.note || '')}
      </div>`,
    onSubmit(values) {
      const date = values.date || todayIso();
      store.batch(() => {
        const txn = store.put('txn', {
          date,
          type: 'درآمد',
          cat: CAT_COLLECT,
          amount: num(inst.amount),
          accountId: values.accountId,
          contactId: inst.contactId || '',
          method: values.method || 'کارت به کارت',
          note: `دریافت ${inst.note || `قسط ${inst.no || ''}`}${values.note && values.note !== inst.note ? ` — ${values.note}` : ''}`,
          invoiceId: inst.invoiceId || '',
          settle: !!inst.invoiceId,
        });
        store.put('installment', { ...inst, status: 'پرداخت شده', paidDate: date, txnId: txn.id });
      });
      toast('پرداخت قسط ثبت شد', 'green');
      ctx.refresh();
      return true;
    },
  });
}

function newInstallmentDrawer(ctx) {
  const { state, store } = ctx;
  openDrawer({
    title: 'ثبت قسط / سررسید نسیه دستی',
    submitLabel: 'ذخیره قسط',
    body: `<div class="form-grid">
      ${select('contactId', 'مشتری / طرف حساب', contactOptions(state), '', { blank: '— انتخاب کنید —', span: true })}
      ${numberField('amount', 'مبلغ قسط (تومان)', '')}
      ${dateField('due', 'تاریخ سررسید', isoPlusDays(30))}
      ${textarea('note', 'توضیح', '')}
    </div>`,
    onSubmit(values) {
      if (num(values.amount) <= 0) { toast('مبلغ قسط را وارد کنید.', 'red'); return false; }
      store.put('installment', {
        invoiceId: '', invoiceNo: '', contactId: values.contactId || '',
        no: 1, totalCount: 1, due: values.due || isoPlusDays(30),
        amount: num(values.amount), status: 'در انتظار', paidDate: '',
        note: values.note || 'قسط دستی',
      });
      toast('قسط ثبت شد', 'green');
      ctx.refresh();
      return true;
    },
  });
}

export const installments = {
  title: 'اقساط و سررسید نسیه‌ها',
  subtitle: () => 'پیگیری قسط‌های معوق، سررسیدهای نزدیک و ارسال یادآوری واتساپ',
  actions: () => '<button class="btn btn-primary" data-new-inst>+ ثبت قسط دستی</button>',

  render(ctx) {
    const { state, query } = ctx;
    const all = (state.installments || []).slice().sort((a, b) => (a.due || '').localeCompare(b.due || ''));
    const tab = ctx.params.tab || 'open';
    const today = todayIso();

    const overdue = all.filter((q) => q.status !== 'پرداخت شده' && q.due && q.due < today);
    const soon = all.filter((q) => q.status !== 'پرداخت شده' && q.due && q.due >= today && q.due <= isoPlusDays(7));
    const open = all.filter((q) => q.status !== 'پرداخت شده');
    const paid = all.filter((q) => q.status === 'پرداخت شده');

    const picked = tab === 'overdue' ? overdue : tab === 'paid' ? paid : tab === 'all' ? all : open;
    const list = picked.filter((q) => !query || normText(`${contactName(state, q.contactId)} ${q.note || ''} ${q.invoiceNo || ''}`).includes(normText(query)));

    const rows = list.map((q) => {
      const st = installmentStatusOf(q, today);
      const contact = state.contacts.find((c) => c.id === q.contactId);
      const msg = debtReminderText(
        state,
        contact,
        num(q.amount),
        `یادآوری ${q.note || `قسط شماره ${faNum(q.no || 1)}`} به مبلغ ${toman(q.amount)} با سررسید ${isoToJalali(q.due)}.`,
      );
      const wa = formatWhatsappUrl(contact?.phone || '', msg);
      return {
        _id: q.id,
        title: `<b>قسط ${faNum(q.no || 1)}${q.totalCount > 1 ? ` از ${faNum(q.totalCount)}` : ''}</b>${q.invoiceNo ? ` <span class="tiny muted">(فاکتور #${faNum(q.invoiceNo)})</span>` : ''}${q.note ? `<div class="tiny muted">${esc(q.note)}</div>` : ''}`,
        party: esc(contactName(state, q.contactId)),
        due: `<span class="nums">${isoToJalali(q.due)}</span>`,
        amount: money(q.amount),
        status: chip(st.label, st.tone),
        actions: rowActions([
          ...(q.status !== 'پرداخت شده' ? [
            { icon: icon('check'), title: 'ثبت پرداخت قسط', attrs: `data-pay-inst="${q.id}"` },
            { icon: icon('share'), title: 'یادآوری در واتساپ', attrs: `data-wa-inst="${esc(wa)}"` },
          ] : []),
          { icon: icon('trash'), title: 'حذف قسط', attrs: `data-del-inst="${q.id}"`, danger: true },
        ]),
      };
    });

    return `
      <div class="grid cols-4" style="margin-bottom:var(--sp-4)">
        ${stat({ label: 'اقساط معوق', value: faNum(overdue.length), unit: 'قسط', tone: overdue.length ? 'red' : '', hint: overdue.length ? toman(sum(overdue, (x) => x.amount)) : '' })}
        ${stat({ label: 'نزدیک سررسید (۷ روز)', value: faNum(soon.length), unit: 'قسط', tone: soon.length ? 'orange' : '' })}
        ${stat({ label: 'جمع اقساط باز', value: moneyShort(sum(open, (x) => x.amount)), unit: 'تومان', tone: 'blue' })}
        ${stat({ label: 'جمع وصول‌شده', value: moneyShort(sum(paid, (x) => x.amount)), unit: 'تومان', tone: 'green' })}
      </div>
      ${tabs([
        { key: 'open', label: `اقساط باز (${faNum(open.length)})` },
        { key: 'overdue', label: `معوق (${faNum(overdue.length)})` },
        { key: 'paid', label: `پرداخت شده (${faNum(paid.length)})` },
        { key: 'all', label: 'همه' },
      ], tab, 'data-inst-tab')}
      ${card({
        tight: true,
        body: table([
          { key: 'title', label: 'قسط / فاکتور' },
          { key: 'party', label: 'مشتری' },
          { key: 'due', label: 'سررسید' },
          { key: 'amount', label: 'مبلغ', num: true },
          { key: 'status', label: 'وضعیت' },
          { key: 'actions', label: '' },
        ], rows, { emptyState: empty('قسطی در این دسته نیست', 'از صفحه «فاکتورها» روی آیکون تقویم هر فاکتور فروش بزنید تا جدول اقساطش ساخته شود.', icon('calendar', 28)) }),
      })}`;
  },

  mount(root, ctx) {
    root.addEventListener('click', async (e) => {
      if (e.target.closest('[data-new-inst]')) return newInstallmentDrawer(ctx);
      const tab = e.target.closest('[data-inst-tab]');
      if (tab) return ctx.setParams({ tab: tab.dataset.instTab });
      const pay = e.target.closest('[data-pay-inst]');
      if (pay) {
        const inst = (ctx.state.installments || []).find((x) => x.id === pay.dataset.payInst);
        if (inst) payInstallmentDrawer(ctx, inst);
        return undefined;
      }
      const wa = e.target.closest('[data-wa-inst]');
      if (wa) { window.open(wa.dataset.waInst, '_blank', 'noopener'); return undefined; }
      const del = e.target.closest('[data-del-inst]');
      if (del && await confirmDialog({ title: 'حذف قسط؟', message: 'این ردیف قسط حذف می‌شود.' })) {
        ctx.store.remove('installment', del.dataset.delInst);
        toast('حذف شد');
      }
      return undefined;
    });
  },
};

/* =============================== تنظیمات =============================== */

/** بستن سال مالی: پشتیبان‌گیری خودکار، ثبت سند تراز پایان سال و انتقال مانده‌ها به سال جدید */
function openFiscalCloseDrawer(ctx) {
  const { state, store } = ctx;
  const curYear = Number(currentMonthKey().split('-')[0]) || 1405;
  const cash = cashTotal(state);
  const stock = stockValue(state);
  const rec = receivable(state);
  const pay = payable(state);
  const yearTxns = state.txns.filter((t) => monthKey(t.date).startsWith(`${curYear}-`));
  const yInc = sum(yearTxns.filter(isLedgerIncome), (t) => t.amount);
  const yExp = sum(yearTxns.filter(isLedgerExpense), (t) => t.amount);

  openDrawer({
    title: `بستن سال مالی ${faNum(curYear)} و انتقال به ${faNum(curYear + 1)}`,
    wide: true,
    submitLabel: `بستن سال مالی ${faNum(curYear)}`,
    body: `
      ${banner('پیش از بستن سال مالی، یک فایل پشتیبان کامل JSON به‌صورت خودکار روی دستگاه شما دانلود می‌شود تا تاریخچهٔ کامل سال محفوظ بماند.', 'blue', icon('doc'))}
      <div class="grid cols-4" style="margin:var(--sp-4) 0">
        ${stat({ label: 'مانده نقد و کارت‌ها', value: moneyShort(cash), unit: 'تومان', tone: 'blue' })}
        ${stat({ label: 'ارزش انبار', value: moneyShort(stock), unit: 'تومان', tone: 'orange' })}
        ${stat({ label: 'طلب از مشتریان', value: moneyShort(rec), unit: 'تومان', tone: 'green' })}
        ${stat({ label: 'بدهی به تأمین‌کنندگان', value: moneyShort(pay), unit: 'تومان', tone: 'red' })}
      </div>
      <div class="panel" style="margin-bottom:var(--sp-4)">
        <div class="line"><span>جمع درآمد سال ${faNum(curYear)}</span><b class="nums">${toman(yInc)}</b></div>
        <div class="line"><span>جمع هزینه سال ${faNum(curYear)}</span><b class="nums">${toman(yExp)}</b></div>
        <div class="line"><span>خالص سود/زیان نقدی سال</span><b class="nums">${toman(yInc - yExp)}</b></div>
      </div>
      <label class="check">
        <input type="checkbox" name="archiveClean" />
        <span><b>شروع تمیز سال جدید:</b> ماندهٔ نهایی هر کارت به «مانده اولیه» منتقل شود و تراکنش‌ها و فاکتورهای تسویه‌شدهٔ سال ${faNum(curYear)} آرشیو/پاک شوند (فاکتورهای باز و بدهی‌ها حفظ می‌شوند).</span>
      </label>`,
    onSubmit(values) {
      // ۱) دانلود فوری پشتیبان کامل قبل از هر تغییری
      download(
        `hesabyar-fiscal-${curYear}-archive.json`,
        JSON.stringify({ archivedFiscalYear: curYear, archivedAt: Date.now(), state }, null, 2),
      );

      store.batch(() => {
        // ۲) ثبت سند رسمی بستن سال مالی در بخش اسناد
        store.put('doc', {
          title: `سند اختتامیه و تراز سال مالی ${faNum(curYear)}`,
          type: 'بستن سال مالی',
          date: todayIso(),
          no: `FY-${curYear}`,
          amount: yInc - yExp,
          tax: 0,
          note: `نقد و بانک: ${toman(cash)} | انبار: ${toman(stock)} | طلب: ${toman(rec)} | بدهی: ${toman(pay)} | درآمد: ${toman(yInc)} | هزینه: ${toman(yExp)}`,
        });

        // ۳) انتقال مانده کارت‌ها و تمیزسازی تراکنش‌های تسویه‌شده سال بسته در صورت انتخاب کاربر
        if (values.archiveClean) {
          const openInvIds = new Set(
            state.invoices.filter((i) => i.kind !== 'پیش‌فاکتور' && invoiceBalance(i, state.txns) > 0).map((i) => i.id),
          );
          const finalBalances = new Map(state.accounts.map((a) => [a.id, accountBalance(a.id, state)]));

          // حذف فاکتورهای تسویه‌شدهٔ سال بسته‌شده
          state.invoices
            .filter((i) => monthKey(i.date).startsWith(`${curYear}-`) && !openInvIds.has(i.id))
            .forEach((i) => store.remove('invoice', i.id));

          // حذف تراکنش‌های سال بسته‌شده که مربوط به فاکتورهای باز نیستند
          state.txns
            .filter((t) => monthKey(t.date).startsWith(`${curYear}-`) && (!t.invoiceId || !openInvIds.has(t.invoiceId)))
            .forEach((t) => store.remove('txn', t.id));

          // تنظیم مانده اولیه هر کارت طوری که موجودی فعلی آن دقیقاً برابر مانده اختتامیه بماند
          state.accounts.forEach((a) => {
            const targetBal = finalBalances.get(a.id) ?? 0;
            const remainingFlow = accountBalance(a.id, store.state) - num(a.opening);
            store.put('account', { ...a, opening: targetBal - remainingFlow });
          });
        }

        store.put('settings', { ...state.settings, fiscalYear: curYear + 1 });
      });

      toast(`سال مالی ${faNum(curYear)} بسته شد و فایل پشتیبان دانلود گردید`, 'green');
      ctx.refresh();
      return true;
    },
  });
}

/** کشوی ساخت همکار جدید (صندوقدار / انباردار / مدیر داخلی) */
function openNewStaffDrawer(onDone) {
  openDrawer({
    title: 'افزودن همکار جدید (صندوقدار / انباردار)',
    submitLabel: 'ساخت کاربر',
    body: `<div class="form-grid">
      ${text('name', 'نام و نام خانوادگی همکار', '', { span: true, placeholder: 'مثلاً محمد حسینی' })}
      ${text('username', 'نام کاربری ورود (انگلیسی)', '', { placeholder: 'مثلاً cashier_1', attrs: 'dir="ltr"' })}
      ${text('password', 'رمز عبور (حداقل ۶ کاراکتر)', '', { placeholder: '••••••', attrs: 'dir="ltr"' })}
      ${select('role', 'نقش و سطح دسترسی', STAFF_ROLES, 'cashier', { span: true })}
    </div>
    <div class="gate-error" id="stf-err"></div>`,
    onSubmit(vals, { form, close }) {
      const errEl = $('#stf-err', form);
      if (errEl) errEl.textContent = '';
      const btn = form.closest('.drawer')?.querySelector('[data-submit]');
      if (btn) btn.disabled = true;
      api.staffCreate(vals)
        .then(() => {
          toast(`کاربر «${vals.username}» ساخته شد`, 'green');
          close();
          onDone?.();
        })
        .catch((err) => { if (errEl) errEl.textContent = err.message || 'خطا در ساخت کاربر'; })
        .finally(() => { if (btn) btn.disabled = false; });
      return false;
    },
  });
}

export const settings = {
  title: 'تنظیمات',
  subtitle: () => 'مشخصات مغازه، مدیریت همکاران، بستن سال مالی و پشتیبان‌گیری',

  render(ctx) {
    const s = ctx.state.settings;
    const canStaff = canActor(ctx.store.actor, 'manageStaff');
    return `
      <div class="grid cols-sidebar">
        <div class="stack">
          ${card({
            title: 'مشخصات مغازه',
            body: `<form id="settings-form"><div class="form-grid">
              ${text('shop', 'نام مغازه', s.shop)}
              ${text('owner', 'نام مالک', s.owner)}
              ${text('phone', 'تلفن', s.phone)}
              ${numberField('taxRate', 'درصد مالیات پیش‌فرض', s.taxRate)}
              ${text('address', 'آدرس', s.address, { span: true })}
            </div>
            <div class="form-grid">
              ${numberField('buyMarkup', 'درصد سود فاکتور خرید', s.buyMarkup, { hint: 'برای کالای جدیدی که از فاکتور خرید ساخته می‌شود' })}
              ${numberField('autoMargin', 'درصد سود پیش‌فرض کالا', s.autoMargin, { hint: 'قیمت خرید = قیمت فروش منهای این درصد' })}
            </div>
            ${'<label class="check"><input type="checkbox" name="addNewFromPurchase"' + (s.addNewFromPurchase ? ' checked' : '') + ' /> <span>کالاهای فاکتور خرید به صورت پیش‌فرض به لیست محصولات اضافه شود</span></label>'}
            ${'<label class="check"><input type="checkbox" name="shopReserveStock"' + (s.shopReserveStock !== false ? ' checked' : '') + ' /> <span>با ثبت سفارش در سایت، موجودی کالا بلافاصله کم شود</span></label>'}
            ${'<label class="check"><input type="checkbox" name="chequeNotify"' + (s.chequeNotify !== false ? ' checked' : '') + ' /> <span>یادآور نوتیفیکیشن روزانه برای چک‌های نزدیک سررسید</span></label>'}
            <div class="cluster" style="margin-top:var(--sp-4)">
              <button type="button" class="btn btn-primary" id="save-settings">ذخیره تنظیمات</button>
              ${notifySupported() ? `<button type="button" class="btn" id="test-notify">${notifyPermission() === 'granted' ? 'آزمایش اعلان چک' : 'فعال‌سازی اعلان مرورگر'}</button>` : ''}
            </div>
            </form>`,
          })}
          ${canStaff ? card({
            title: 'مدیریت همکاران و سطح دسترسی (صندوقدار / انباردار)',
            actions: '<button type="button" class="btn btn-sm btn-primary" id="add-staff">+ همکار جدید</button>',
            body: '<div id="staff-list" class="small muted">در حال دریافت لیست همکاران…</div>',
          }) : ''}
          ${card({
            title: 'سال مالی، پشتیبان‌گیری و داده‌ها',
            body: `<p class="small muted">سال مالی فعال: <b>${faNum(s.fiscalYear || Number(currentMonthKey().split('-')[0]))}</b> — داده‌ها روی سرور ذخیره می‌شوند و هر زمان می‌توانید نسخه پشتیبان بگیرید یا سال مالی را ببندید.</p>
              <input type="file" id="restore-file" accept=".json,application/json" class="is-hidden" />
              <div class="cluster">
                <button class="btn btn-primary" id="close-fiscal">بستن سال مالی</button>
                <button class="btn" id="backup">دانلود پشتیبان کامل</button>
                <button class="btn" id="restore">بازیابی از پشتیبان</button>
                <button class="btn" id="force-sync">همگام‌سازی کامل مجدد</button>
                <button class="btn btn-danger" id="wipe">پاک کردن همه داده‌ها</button>
              </div>`,
          })}
        </div>
        ${card({
          title: 'راهنمای سریع',
          body: `<ul class="small muted" style="padding-inline-start:18px;line-height:2">
            <li>در فرم‌ها با کلید Enter به فیلد بعدی می‌روید و در آخرین فیلد ذخیره می‌شود.</li>
            <li>تاریخ‌ها شمسی و به شکل ۱۴۰۵/۰۵/۰۶ وارد می‌شوند.</li>
            <li><b>پیش‌فاکتور</b> بدون تغییر در انبار ذخیره می‌شود و با یک کلیک به فاکتور فروش تبدیل می‌شود.</li>
            <li>در فاکتورها می‌توانید <b>فیش ۸۰mm</b> چاپ کنید یا مستقیم در <b>واتساپ</b> بفرستید.</li>
            <li>بارکدخوان USB یا دوربین موبایل در فاکتور، فروش سریع و کالاها فعال است.</li>
            <li>روی هر کالا آیکون <b>کاردکس</b> تاریخچه ورود و خروجش را نشان می‌دهد.</li>
            <li>در بخش <b>همکاران</b> برای صندوقدار دسترسی جدا بسازید تا قیمت خرید و سود را نبیند.</li>
          </ul>
          <div class="cluster" style="margin-top:var(--sp-4)">
            <span class="chip" data-tone="blue">نسخه ۲.۲ حرفه‌ای</span>
          </div>`,
        })}
      </div>`;
  },

  mount(root, ctx) {
    const loadStaff = async () => {
      const box = $('#staff-list', root);
      if (!box) return;
      try {
        const res = await api.staffList();
        const list = res.staff || [];
        if (!list.length) {
          box.innerHTML = '<div class="small muted">هنوز همکاری اضافه نکرده‌اید. می‌توانید برای صندوقدار یا انباردار حساب جداگانه با دسترسی محدود بسازید.</div>';
          return;
        }
        box.innerHTML = table([
          { key: 'name', label: 'نام' },
          { key: 'user', label: 'نام کاربری' },
          { key: 'role', label: 'نقش' },
          { key: 'status', label: 'وضعیت' },
          { key: 'actions', label: '' },
        ], list.map((m) => ({
          name: `<b>${esc(m.name)}</b>`,
          user: `<span class="ltr">@${esc(m.username)}</span>`,
          role: chip(STAFF_ROLE_LABELS[m.role] || m.role, m.role === 'manager' ? 'blue' : 'orange'),
          status: chip(m.active ? 'فعال' : 'غیرفعال', m.active ? 'green' : 'red'),
          actions: rowActions([
            { icon: icon('power'), title: m.active ? 'غیرفعال کردن' : 'فعال کردن', attrs: `data-stf-toggle="${m.id}" data-stf-active="${m.active ? 1 : 0}"` },
            { icon: icon('trash'), title: 'حذف همکار', attrs: `data-stf-del="${m.id}"`, danger: true },
          ]),
        })));
      } catch (err) {
        box.innerHTML = `<div class="small muted">${esc(err.message || 'دریافت لیست همکاران ممکن نشد.')}</div>`;
      }
    };
    if (canActor(ctx.store.actor, 'manageStaff')) void loadStaff();

    root.addEventListener('click', async (e) => {
      if (e.target.closest('#add-staff')) { openNewStaffDrawer(loadStaff); return; }
      const tog = e.target.closest('[data-stf-toggle]');
      if (tog) {
        try {
          await api.staffUpdate(tog.dataset.stfToggle, { active: tog.dataset.stfActive !== '1' });
          toast('وضعیت همکار به‌روز شد', 'green');
          void loadStaff();
        } catch (err) { toast(err.message, 'red'); }
        return;
      }
      const delStf = e.target.closest('[data-stf-del]');
      if (delStf && await confirmDialog({ title: 'حذف همکار؟', message: 'این همکار دیگر نمی‌تواند وارد پنل شود.' })) {
        try {
          await api.staffDelete(delStf.dataset.stfDel);
          toast('همکار حذف شد');
          void loadStaff();
        } catch (err) { toast(err.message, 'red'); }
        return;
      }

      if (e.target.closest('#close-fiscal')) { openFiscalCloseDrawer(ctx); return; }

      if (e.target.closest('#save-settings')) {
        const form = $('#settings-form', root);
        const values = {};
        form.querySelectorAll('input, select, textarea').forEach((el) => {
          if (!el.name) return;
          values[el.name] = el.type === 'checkbox' ? el.checked : el.value.trim();
        });
        ctx.store.put('settings', {
          ...ctx.state.settings, ...values,
          taxRate: num(values.taxRate), buyMarkup: num(values.buyMarkup), autoMargin: num(values.autoMargin),
        });
        toast('تنظیمات ذخیره شد', 'green');
        ctx.refresh();
      }

      if (e.target.closest('#backup')) {
        try {
          const data = await api.exportAll();
          download(`hesabyar-backup-${isoToJalali(todayIso()).replace(/\//g, '-')}.json`, JSON.stringify(data, null, 2));
          toast('پشتیبان دانلود شد', 'green');
        } catch {
          download(`hesabyar-backup-local-${isoToJalali(todayIso()).replace(/\//g, '-')}.json`, JSON.stringify(ctx.state, null, 2));
          toast('سرور در دسترس نبود؛ نسخه محلی دانلود شد');
        }
      }

      if (e.target.closest('#test-notify')) {
        const perm = await requestNotifyPermission();
        if (perm !== 'granted') {
          toast('اجازهٔ اعلان مرورگر داده نشد.', 'red');
          return;
        }
        runChequeReminder(ctx.state, { force: true });
        toast('اعلان چک ارسال شد', 'green');
        ctx.refresh();
      }

      if (e.target.closest('#restore')) {
        $('#restore-file', root)?.click();
      }

      if (e.target.closest('#force-sync')) {
        const ok = await dataStore.bootstrap();
        toast(ok ? 'همگام‌سازی کامل انجام شد' : 'اتصال اینترنت برقرار نیست', ok ? 'green' : 'red');
      }

      if (e.target.closest('#wipe') && await confirmDialog({
        title: 'پاک کردن همه داده‌ها؟',
        message: 'تمام فاکتورها، کالاها و تراکنش‌ها روی سرور حذف می‌شوند. پیش از این کار پشتیبان بگیرید.',
        confirmLabel: 'بله، پاک کن',
      })) {
        await api.reset();
        dataStore.clearLocal();
        await dataStore.bootstrap();
        toast('داده‌ها پاک شد');
      }
    });

    $('#restore-file', root)?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      e.target.value = '';
      const ok = await confirmDialog({
        title: 'بازیابی فایل پشتیبان؟',
        message: 'رکوردهای فایل پشتیبان روی داده‌های فعلی ادغام و با سرور همگام می‌شوند.',
        confirmLabel: 'بازیابی کن',
        danger: false,
      });
      if (!ok) return;
      try {
        const text = await file.text();
        const count = dataStore.restoreBackup(text);
        toast(`${faNum(count)} رکورد بازیابی و در صف همگام‌سازی قرار گرفت`, 'green');
        ctx.refresh();
      } catch (err) {
        toast(err?.message || 'فایل پشتیبان معتبر نیست.', 'red');
      }
    });
  },
};
