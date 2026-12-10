/**
 * views-sales.js — داشبورد، فاکتورها، کالاها و ورود گروهی کالا.
 */

import {
  CHEQUE_KINDS, INVOICE_KINDS, PAY_METHODS, SALES_SIGN, UNITS,
  accountBalance, cashTotal, chequesDueSoon, currentMonthKey, esc, faNum, invoiceBalance, invoicePaid,
  invoiceProfit, invoiceStatus, invoiceSubtotal, invoiceTax, invoiceTotal, isoPlusDays,
  isoToJalali, jalaliLong, lowStock, money, moneyShort, monthExpense,
  monthIncome, monthKeyLabel, monthSalesProfit, num, payable, receivable,
  enDigits, normText, roundTo, stockValue, todayIso, toman,
  CAT_PURCHASE, CAT_PURCHASE_RETURN, CAT_SALE, CAT_SALE_RETURN,
  dayExpense, dayIncome, daySales, debounce, jalaliToIso, monthDays, sum,
} from './core.js';
import {
  $, $$, banner, card, chip, confirmDialog, dateField, download, empty, icon,
  number as numberField, openDrawer, rowActions, select, stat, table, tabs, text, textarea, toast,
} from './ui.js';
import { buildXlsx, parseXlsx } from './xlsx.js';

export const contactOptions = (state) => state.contacts.map((c) => ({ v: c.id, t: c.name }));
export const accountOptions = (state) => state.accounts.map((a) => ({ v: a.id, t: a.name }));
export const contactName = (state, id) => state.contacts.find((c) => c.id === id)?.name || 'مشتری متفرقه';
export const productName = (state, id) => state.products.find((p) => p.id === id)?.name || '';

/* ================================ داشبورد ================================ */

export const dashboard = {
  title: 'داشبورد',
  subtitle: () => `امروز ${jalaliLong(todayIso())}`,
  actions: () => `
    <button class="btn" data-go="money">ثبت دخل و خرج</button>
    <button class="btn" data-new-invoice>فاکتور جدید</button>
    <button class="btn btn-primary" data-quick-sale>فروش سریع</button>`,

  render(ctx) {
    const { state } = ctx;
    const key = currentMonthKey();
    const today = todayIso();
    const allDays = monthDays(key);
    const passed = allDays.filter((d) => d.iso <= today);
    const chartDays = passed.length ? passed : allDays;
    const sales = daySales(state, today);

    const low = lowStock(state);
    const soon = chequesDueSoon(state, 7);
    const overdue = state.invoices.filter((i) => i.kind === 'فروش' && invoiceStatus(i, state.txns).key === 'overdue');

    const alerts = [
      low.length ? banner(`<b>${faNum(low.length)} کالا</b> به حداقل موجودی رسیده است.`, 'orange', icon('alert'),
        '<button class="btn btn-sm" data-go="products">دیدن کالاها</button>') : '',
      soon.length ? banner(`<b>${faNum(soon.length)} چک</b> تا ۷ روز آینده سررسید می‌شود.`, 'red', icon('cheque'),
        '<button class="btn btn-sm" data-go="cheques">دیدن چک‌ها</button>') : '',
      overdue.length ? banner(`<b>${faNum(overdue.length)} فاکتور فروش</b> معوق شده است.`, 'blue', icon('invoice'),
        '<button class="btn btn-sm" data-go="invoices">پیگیری</button>') : '',
    ].filter(Boolean).join('');

    const maxBar = Math.max(1, ...chartDays.flatMap((d) => [dayIncome(state, d.iso), dayExpense(state, d.iso)]));
    const chart = `<div class="chart" role="img" aria-label="نمودار روزانه درآمد و هزینه ماه جاری">
      ${chartDays.map((d) => {
        const inc = dayIncome(state, d.iso);
        const exp = dayExpense(state, d.iso);
        return `<div class="col">
          <div class="pair">
            <span class="b income" style="height:${(inc / maxBar) * 100}%" title="${faNum(d.day)} — درآمد ${money(inc)}"></span>
            <span class="b expense" style="height:${(exp / maxBar) * 100}%" title="${faNum(d.day)} — هزینه ${money(exp)}"></span>
          </div>
          <span class="cl">${d.day === 1 || d.day % 5 === 0 || d.iso === today ? faNum(d.day) : ''}</span>
        </div>`;
      }).join('')}
    </div>
    <div class="cluster" style="margin-top:var(--sp-3)">${chip('درآمد', 'green')}${chip('هزینه', 'red')}
      <span class="small muted">جمع ماه: درآمد ${money(monthIncome(state, key))} — هزینه ${money(monthExpense(state, key))}</span>
    </div>`;

    const meters = state.accounts.length ? `<div class="meters">${(() => {
      const total = Math.max(1, ...state.accounts.map((a) => Math.abs(accountBalance(a.id, state))));
      return state.accounts.map((a) => {
        const b = accountBalance(a.id, state);
        return `<div class="meter">
          <span class="name">${esc(a.name)}</span>
          <span class="track"><span class="fill" data-tone="${b < 0 ? 'red' : 'blue'}" style="width:${(Math.abs(b) / total) * 100}%"></span></span>
          <span class="nums small">${money(b)}</span>
        </div>`;
      }).join('');
    })()}</div>` : empty('حسابی ثبت نشده', 'صندوق مغازه را اضافه کنید.', icon('wallet', 28), '<button class="btn btn-sm" data-go="accounts">حساب‌ها</button>');

    const recent = state.invoices.slice().sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 6);
    const recentRows = recent.map((inv) => {
      const st = invoiceStatus(inv, state.txns);
      return {
        _id: inv.id,
        no: `<span class="nums">#${faNum(inv.no || '')}</span>`,
        kind: chip(inv.kind, inv.kind === 'فروش' ? 'green' : inv.kind === 'خرید' ? 'blue' : 'orange'),
        party: esc(contactName(state, inv.contactId)),
        date: isoToJalali(inv.date),
        total: money(invoiceTotal(inv)),
        status: chip(st.label, st.tone === 'neutral' ? '' : st.tone),
      };
    });

    return `
      ${alerts}
      <div style="margin-top:var(--sp-4)">
        ${card({
          title: `فروش امروز — ${jalaliLong(today)}`,
          actions: '<button class="btn btn-sm btn-primary" data-quick-sale>فروش سریع</button><button class="btn btn-sm" data-go="invoices">فاکتورها</button>',
          body: `<div class="grid cols-4">
            ${stat({ label: 'مبلغ فروش امروز', value: money(sales.total), unit: 'تومان', tone: 'green', icon: icon('invoice') })}
            ${stat({ label: 'تعداد فاکتور امروز', value: faNum(sales.count), hint: sales.returns ? `${faNum(sales.returns)} مرجوعی امروز` : `${faNum(sales.units)} قلم کالا` })}
            ${stat({ label: 'وصولی نقدی امروز', value: money(sales.cash), unit: 'تومان', tone: 'blue', icon: icon('wallet') })}
            ${stat({ label: 'سود امروز', value: money(sales.profit), unit: 'تومان', tone: 'orange', icon: icon('report') })}
          </div>`,
        })}
      </div>
      <div class="grid cols-4" style="margin:var(--sp-4) 0">
        ${stat({ label: `فروش ${monthKeyLabel(key)}`, value: moneyShort(monthIncome(state, key)), unit: 'تومان', tone: 'green', icon: icon('up') })}
        ${stat({ label: `هزینه ${monthKeyLabel(key)}`, value: moneyShort(monthExpense(state, key)), unit: 'تومان', tone: 'red', icon: icon('down') })}
        ${stat({ label: 'موجودی نقد و بانک', value: moneyShort(cashTotal(state)), unit: 'تومان', tone: 'blue', icon: icon('wallet') })}
        ${stat({ label: 'سود ناخالص ماه', value: moneyShort(monthSalesProfit(state, key)), unit: 'تومان', tone: 'orange', icon: icon('report') })}
      </div>
      <div class="grid cols-sidebar">
        ${card({ title: `درآمد و هزینه ${monthKeyLabel(key)} (روزانه)`, body: chart })}
        ${card({ title: 'مانده حساب‌ها', body: meters })}
      </div>
      <div class="grid cols-3" style="margin-top:var(--sp-4)">
        ${stat({ label: 'طلب از مشتریان', value: moneyShort(receivable(state)), unit: 'تومان' })}
        ${stat({ label: 'بدهی به تأمین‌کنندگان', value: moneyShort(payable(state)), unit: 'تومان' })}
        ${stat({ label: 'ارزش انبار', value: moneyShort(stockValue(state)), unit: 'تومان' })}
      </div>
      <div style="margin-top:var(--sp-4)">
        ${card({
          title: 'آخرین فاکتورها',
          actions: '<button class="btn btn-sm" data-go="invoices">همه فاکتورها</button>',
          tight: true,
          body: table([
            { key: 'no', label: 'شماره' },
            { key: 'kind', label: 'نوع' },
            { key: 'party', label: 'طرف حساب' },
            { key: 'date', label: 'تاریخ' },
            { key: 'total', label: 'مبلغ', num: true },
            { key: 'status', label: 'وضعیت' },
          ], recentRows, { emptyState: empty('هنوز فاکتوری ثبت نشده', 'اولین فاکتور فروش یا خرید را صادر کنید.', icon('invoice', 28), '<button class="btn btn-primary btn-sm" data-new-invoice>فاکتور جدید</button>') }),
        })}
      </div>`;
  },
};

/* =============================== فاکتورها =============================== */

const nextInvoiceNo = (state) =>
  String(Math.max(1000, ...state.invoices.map((i) => num(i.no) || 0)) + 1);

function itemRowHtml(item = {}) {
  return `<div class="line-row" data-item>
    <input name="desc" list="product-list" value="${esc(item.desc || '')}" placeholder="نام کالا" data-product-id="${esc(item.productId || '')}" />
    <input name="qty" class="nums" inputmode="decimal" value="${esc(item.qty ?? 1)}" placeholder="تعداد" />
    <input name="price" class="nums" inputmode="decimal" value="${esc(item.price ?? '')}" placeholder="قیمت واحد" />
    <input name="discount" class="nums" inputmode="decimal" value="${esc(item.discount ?? '')}" placeholder="تخفیف" />
    <button type="button" class="btn btn-sm btn-icon rm" data-rm aria-label="حذف ردیف">${icon('close')}</button>
  </div>`;
}

function readItems(form, state, keep = []) {
  return $$('[data-item]', form).map((row) => {
    const desc = $('[name=desc]', row).value.trim();
    const product = state.products.find((p) => p.name === desc)
      || state.products.find((p) => normText(p.name) === normText(desc));
    const qty = num($('[name=qty]', row).value);
    const price = num($('[name=price]', row).value);
    // بها تمام‌شده قبلی (از خود فاکتور) حفظ می‌شود؛ در غیر این صورت قیمت خرید کالا
    const prior = keep.find((k) => k.desc === desc && num(k.qty) === qty && num(k.price) === price);
    return {
      desc,
      productId: product?.id || prior?.productId || '',
      qty,
      price,
      discount: num($('[name=discount]', row).value),
      cost: prior && num(prior.cost) ? num(prior.cost) : (product ? num(product.buy) : 0),
    };
  }).filter((it) => it.desc && it.qty > 0);
}

/* اثر هر نوع فاکتور روی موجودی انبار (factor = -1 برای برگشت اثر) */
const STOCK_SIGN = { 'فروش': -1, 'مرجوعی فروش': 1, 'خرید': 1, 'مرجوعی خرید': -1 };

function findProduct(state, item) {
  return state.products.find((p) => p.id === item.productId)
    || state.products.find((p) => normText(p.name) === normText(item.desc));
}

/** اعمال اثر ردیف‌های فاکتور روی موجودی؛ خروجی = تعداد ردیف‌های پیدا‌نشده */
function applyStockChange(store, state, kind, items, factor = 1) {
  const sign = (STOCK_SIGN[kind] || 0) * factor;
  if (!sign) return 0;
  let missing = 0;
  (items || []).forEach((it) => {
    const product = findProduct(state, it);
    if (product) store.put('product', { ...product, stock: num(product.stock) + sign * num(it.qty) });
    else missing += 1;
  });
  return missing;
}

/** برچسب فاکتور/سفارش مبنای مرجوعی */
function refLabel(state, key) {
  const [type, id] = String(key).split(':');
  if (type === 'order') {
    const order = (state.orders || []).find((o) => o.id === id);
    return `مرجوعی از سفارش ${order?.no || 'سایت'}`;
  }
  const src = state.invoices.find((i) => i.id === id);
  return `مرجوعی از فاکتور #${src?.no || ''}`;
}

/** فیلدهای وابسته به روش پرداخت (مشترک بین فاکتور و فروش سریع) */
function payFieldsHtml(state, method, contactId) {
  const all = accountOptions(state);
  const pick = (arr) => (arr.length ? arr : all);
  const cash = pick(state.accounts.filter((a) => a.type === 'صندوق مغازه').map((a) => ({ v: a.id, t: a.name })));
  const bank = pick(state.accounts.filter((a) => a.type !== 'صندوق مغازه').map((a) => ({ v: a.id, t: a.name })));
  if (method === 'نقد') return select('payAccountId', 'ورود به صندوق', cash, cash[0]?.v || '', { blank: '—' });
  if (method === 'کارتخوان') {
    return select('payAccountId', 'حساب مقصد کارتخوان', bank, bank[0]?.v || '', { blank: '—' })
      + text('posName', 'کارتخوان', '', { placeholder: 'مثلاً کارتخوان ملت — پیشخوان' });
  }
  if (method === 'کارت به کارت' || method === 'انتقال بانکی') {
    return select('payAccountId', 'واریز به حساب', bank, bank[0]?.v || '', { blank: '—' })
      + text('payRef', 'شماره پیگیری / چهار رقم آخر کارت', '');
  }
  if (method === 'چک') {
    return text('chequeNo', 'شماره چک', '') + text('chequeBank', 'بانک', '')
      + dateField('chequeDue', 'تاریخ سررسید', isoPlusDays(30));
  }
  if (method === 'اعتباری') {
    return select('creditContactId', 'طرف حساب اعتباری', contactOptions(state), contactId || '', {
      blank: '— از لیست طرف حساب‌ها انتخاب کنید —', span: true,
      hint: 'اگر در لیست نیست، نام و تلفن خریدار را بنویسید تا خودکار ساخته شود',
    })
      + text('buyerName', 'یا نام خریدار جدید', '')
      + text('buyerPhone', 'شماره تماس', '');
  }
  return '';
}

/** اتصال پنل پرداخت به فرم؛ خروجی = تابع رندر دوباره */
function bindPayPanel(form, state, onChange) {
  const box = $('#pay-extra', form);
  const methodEl = $('[name=payMethod]', form);
  const contactEl = $('[name=contactId]', form);
  if (!box || !methodEl) return () => {};
  const render = () => {
    box.innerHTML = payFieldsHtml(state, methodEl.value, contactEl?.value || '');
    const credit = $('[name=creditContactId]', box);
    if (credit && contactEl) {
      credit.addEventListener('change', () => { contactEl.value = credit.value; });
    }
    const amountField = $('[name=payAmount]', form)?.closest('.field');
    if (amountField) amountField.style.display = methodEl.value === 'اعتباری' ? 'none' : '';
    if (onChange) onChange();
  };
  methodEl.addEventListener('change', render);
  if (contactEl) contactEl.addEventListener('change', render);
  render();
  return render;
}

/** ثبت خودکار فروش/خرید در دفتر درآمد و هزینه (بخش نسیه، بدون اثر روی صندوق) */
function ledgerEntry(store, invoice, { amount, contactId, method, date }) {
  const cat = {
    'فروش': CAT_SALE, 'خرید': CAT_PURCHASE,
    'مرجوعی فروش': CAT_SALE_RETURN, 'مرجوعی خرید': CAT_PURCHASE_RETURN,
  }[invoice.kind];
  const isExpense = invoice.kind === 'خرید' || invoice.kind === 'مرجوعی فروش';
  if (!cat || !(amount > 0)) return;
  store.put('txn', {
    date: date || invoice.date || todayIso(),
    type: isExpense ? 'هزینه' : 'درآمد',
    cat,
    amount,
    accountId: '',
    contactId: contactId || '',
    method: method === 'چک' ? 'چک' : 'اعتباری',
    note: `${invoice.kind} #${invoice.no} — ثبت خودکار (دریافت‌نشده)`,
    invoiceId: invoice.id,
    accrual: true,
  });
}

/** ثبت کل مبلغ یک فاکتور در دفتر درآمد و هزینه (برای سفارش‌های سایت) */
export function recordSaleLedger(store, invoice, { contactId = '', method = 'اعتباری', date } = {}) {
  ledgerEntry(store, invoice, { amount: invoiceTotal(invoice), contactId, method, date });
}

function openInvoiceForm(ctx, invoice, options = {}) {

  const { state, store } = ctx;
  const settings = state.settings;
  const inv = invoice || {
    no: nextInvoiceNo(state), kind: 'فروش', date: todayIso(), due: todayIso(),
    contactId: '', discount: 0, taxRate: 0, openingPaid: 0, items: [{}], note: '',
  };
  const isEdit = !!invoice;
  const restock = !!options.restock;

  openDrawer({
    title: invoice ? `ویرایش فاکتور #${faNum(inv.no)}` : 'فاکتور جدید',
    wide: true,
    submitLabel: 'ذخیره فاکتور',
    body: `
      <datalist id="product-list">${state.products.map((p) => `<option value="${esc(p.name)}"></option>`).join('')}</datalist>
      ${isEdit ? banner(restock
        ? 'موجودی ردیف‌های قبلی به انبار برگشت می‌خورد و پس از ذخیره، موجودی بر اساس ردیف‌های جدید حساب می‌شود.'
        : 'موجودی کالاها دست‌نخورده می‌ماند و پرداخت‌های ثبت‌شده حفظ می‌شود.', restock ? 'orange' : 'blue', icon('info')) + '<div style="height:var(--sp-3)"></div>' : ''}
      <div class="form-grid">
        ${select('kind', 'نوع فاکتور', INVOICE_KINDS, inv.kind)}
        ${text('no', 'شماره فاکتور', inv.no)}
        ${select('contactId', 'طرف حساب', contactOptions(state), inv.contactId, { blank: 'مشتری متفرقه' })}
        ${dateField('date', 'تاریخ', inv.date)}
        ${dateField('due', 'مهلت پرداخت', inv.due || inv.date)}
        ${numberField('taxRate', 'درصد مالیات', inv.taxRate ?? settings.taxRate)}
      </div>
      <div class="form-grid" id="ref-box"></div>

      <h4 style="margin:var(--sp-4) 0 var(--sp-2)">ردیف‌های کالا</h4>
      <div class="line-head">
        <span>کالا</span><span>تعداد</span><span>قیمت واحد</span><span>تخفیف</span><span></span>
      </div>
      <div id="items">${(inv.items?.length ? inv.items : [{}]).map(itemRowHtml).join('')}</div>
      <button type="button" class="btn btn-sm" id="add-item">افزودن ردیف</button>

      <div class="form-grid" style="margin-top:var(--sp-4)">
        ${numberField('discount', 'تخفیف کل (تومان)', inv.discount || '')}
        ${textarea('note', 'توضیح', inv.note || '')}
      </div>

      ${isEdit
        ? banner('پرداخت‌های ثبت‌شده حفظ می‌شوند؛ برای ثبت دریافت یا پرداخت جدید از بخش «طرف حساب‌ها ← تسویه» یا «درآمد و هزینه» استفاده کنید.', 'blue', icon('info'))
        : `<h4 style="margin:var(--sp-4) 0 var(--sp-2)">پرداخت</h4>
          <div class="form-grid">
            ${select('payMethod', 'روش پرداخت', PAY_METHODS, 'نقد')}
            ${numberField('payAmount', 'مبلغ پرداختی (تومان)', '')}
          </div>
          <div class="form-grid" id="pay-extra"></div>`}

      <div id="purchase-box" class="totals" style="margin-top:var(--sp-3);display:none">
        <label class="check"><input type="checkbox" name="addToProducts"${settings.addNewFromPurchase ? ' checked' : ''} />
          <span>کالاهای این فاکتور به لیست محصولات اضافه/به‌روز شوند</span></label>
        <div class="form-grid">
          ${numberField('markup', 'درصد سود برای قیمت فروش', settings.buyMarkup, { hint: 'قیمت فروش = قیمت خرید + این درصد' })}
        </div>
      </div>

      <div class="totals" id="totals" style="margin-top:var(--sp-4)"></div>`,

    onMount(form) {
      const kindEl = $('[name=kind]', form);
      const purchaseBox = $('#purchase-box', form);
      const refBox = $('#ref-box', form);

      const recalc = () => {
        const draft = {
          items: readItems(form, state),
          discount: num($('[name=discount]', form).value),
          taxRate: num($('[name=taxRate]', form).value),
        };
        const subtotal = invoiceSubtotal(draft);
        const tax = invoiceTax(draft);
        const total = invoiceTotal(draft);
        const paid = isEdit ? invoicePaid(inv, state.txns) : num($('[name=payAmount]', form)?.value);
        $('#totals', form).innerHTML = `
          <div class="line"><span>جمع ردیف‌ها</span><b class="nums">${toman(subtotal)}</b></div>
          <div class="line"><span>تخفیف کل</span><b class="nums">${toman(draft.discount)}</b></div>
          <div class="line"><span>مالیات</span><b class="nums">${toman(tax)}</b></div>
          <div class="line grand"><span>قابل پرداخت</span><b class="nums">${toman(total)}</b></div>
          <div class="line"><span>مانده پس از پرداخت</span><b class="nums">${toman(Math.max(0, total - paid))}</b></div>`;
        purchaseBox.style.display = kindEl.value === 'خرید' ? '' : 'none';
      };

      // پر‌کردن خودکار قیمت با انتخاب کالا
      form.addEventListener('input', (e) => {
        if (e.target.name === 'desc') {
          const product = state.products.find((p) => p.name === e.target.value.trim());
          if (product) {
            const row = e.target.closest('[data-item]');
            const priceEl = $('[name=price]', row);
            if (!num(priceEl.value)) {
              priceEl.value = kindEl.value === 'خرید' ? num(product.buy) : num(product.sell);
            }
          }
        }
        recalc();
      });
      form.addEventListener('change', recalc);

      const renderPay = bindPayPanel(form, state, recalc);
      void renderPay;

      // مرجوعی: انتخاب فاکتور یا سفارش سایتِ مبنا و پر شدن خودکار ردیف‌ها
      const byDateDesc = (a, b) => (b.date || '').localeCompare(a.date || '');
      const refOptions = (kind) => {
        if (kind === 'مرجوعی فروش') {
          return [
            ...state.invoices.filter((i) => i.kind === 'فروش').sort(byDateDesc).slice(0, 150)
              .map((i) => ({ v: `invoice:${i.id}`, t: `فاکتور فروش #${i.no} — ${contactName(state, i.contactId)} — ${isoToJalali(i.date)}` })),
            ...(state.orders || []).slice(0, 100)
              .map((o) => ({ v: `order:${o.id}`, t: `سفارش سایت ${o.no || ''} — ${o.name || ''}` })),
          ];
        }
        if (kind === 'مرجوعی خرید') {
          return state.invoices.filter((i) => i.kind === 'خرید').sort(byDateDesc).slice(0, 150)
            .map((i) => ({ v: `invoice:${i.id}`, t: `فاکتور خرید #${i.no} — ${contactName(state, i.contactId)} — ${isoToJalali(i.date)}` }));
        }
        return [];
      };

      const fillFromRef = (key) => {
        const [type, id] = String(key).split(':');
        const src = type === 'order'
          ? (state.orders || []).find((o) => o.id === id)
          : state.invoices.find((i) => i.id === id);
        if (!src) return;
        const rows = (src.items || []).map((it) => ({
          desc: it.desc || productName(state, it.productId),
          productId: it.productId || '',
          qty: num(it.qty),
          price: num(it.price),
          discount: 0,
        })).filter((it) => it.desc);
        if (rows.length) $('#items', form).innerHTML = rows.map(itemRowHtml).join('');
        if (src.contactId) $('[name=contactId]', form).value = src.contactId;
        const label = type === 'order' ? `سفارش سایت ${src.no || ''}` : `فاکتور #${src.no || ''}`;
        $('[name=note]', form).value = `مرجوعی از ${label}`;
        recalc();
      };

      const renderRef = () => {
        const options = refOptions(kindEl.value);
        if (!options.length) { refBox.innerHTML = ''; return; }
        refBox.innerHTML = select('refKey', 'مرجوعی از', options, inv.refKey || '', {
          blank: '— انتخاب کنید —', span: true,
          hint: 'با انتخاب فاکتور یا سفارش، ردیف‌ها و طرف حساب خودکار پر می‌شود',
        });
        $('[name=refKey]', refBox).addEventListener('change', (e) => {
          if (e.target.value) fillFromRef(e.target.value);
        });
      };

      kindEl.addEventListener('change', renderRef);
      renderRef();

      $('#add-item', form).addEventListener('click', () => {

        $('#items', form).insertAdjacentHTML('beforeend', itemRowHtml());
        const rows = $$('[data-item]', form);
        $('[name=desc]', rows[rows.length - 1]).focus();
      });

      form.addEventListener('click', (e) => {
        if (e.target.closest('[data-rm]')) {
          const rows = $$('[data-item]', form);
          if (rows.length > 1) e.target.closest('[data-item]').remove();
          else $$('input', rows[0]).forEach((el) => { el.value = ''; });
          recalc();
        }
      });

      recalc();
    },

    onSubmit(values, { form }) {
      const items = readItems(form, state, isEdit ? (invoice.items || []) : []);
      if (!items.length) { toast('حداقل یک ردیف کالا لازم است.', 'red'); return false; }

      const isPurchase = values.kind === 'خرید';
      const markup = num(values.markup) || settings.buyMarkup;
      const method = values.payMethod || 'نقد';

      // خریدار می‌تواند از لیست طرف حساب‌ها انتخاب شود یا تازه ساخته شود
      let buyerId = values.contactId || values.creditContactId || '';
      if (!isEdit && method === 'اعتباری' && !buyerId && !String(values.buyerName || '').trim()) {
        toast('برای پرداخت اعتباری، طرف حساب را از لیست انتخاب کنید یا نام خریدار را بنویسید.', 'red');
        return false;
      }

      let missing = 0;
      store.batch(() => {
        if (!buyerId && String(values.buyerName || '').trim()) {
          buyerId = store.put('contact', {
            name: String(values.buyerName).trim(),
            role: isPurchase ? 'تأمین‌کننده' : 'مشتری',
            phone: values.buyerPhone || '', nid: '', address: '',
            note: 'ثبت خودکار از فاکتور',
          }).id;
        }

        // اگر کاربر در آغاز ویرایش «بله» را زده باشد، اثر ردیف‌های قبلی روی انبار برگشت می‌خورد
        if (isEdit && restock) applyStockChange(store, state, invoice.kind, invoice.items || [], -1);

        // افزودن/به‌روزرسانی کالاها از فاکتور خرید
        if (isPurchase && values.addToProducts && (!isEdit || restock)) {
          items.forEach((it) => {
            const existing = findProduct(state, it);
            if (existing) {
              store.put('product', {
                ...existing,
                buy: it.price || num(existing.buy),
                sell: num(existing.sell) || roundTo(it.price * (1 + markup / 100)),
                stock: num(existing.stock) + it.qty,
              });
            } else {
              store.put('product', {
                name: it.desc, sku: nextSku(state.products), unit: UNITS[0], loc: '',
                buy: it.price, sell: roundTo(it.price * (1 + markup / 100)), stock: it.qty, min: 1,
              });
            }
          });
        } else if (!isEdit || restock) {
          // موجودی بر اساس نوع فاکتور کم یا زیاد می‌شود
          missing = applyStockChange(store, state, values.kind, items, 1);
        }

        const saved = store.put('invoice', {
          id: inv.id, no: values.no || nextInvoiceNo(state), kind: values.kind,
          date: values.date || todayIso(), due: values.due || values.date,
          contactId: buyerId, discount: num(values.discount), taxRate: num(values.taxRate),
          refKey: values.refKey || inv.refKey || '',
          // پرداخت‌های قبلی (تراکنش‌های مرتبط) حفظ می‌شود؛ openingPaid فقط برای صدور جدید است
          openingPaid: isEdit ? num(invoice.openingPaid) : 0, items, note: values.note,
        });

        const total = invoiceTotal(saved);
        const isExpense = values.kind === 'خرید' || values.kind === 'مرجوعی فروش';
        const cashCat = {
          'فروش': CAT_SALE, 'خرید': CAT_PURCHASE,
          'مرجوعی فروش': CAT_SALE_RETURN, 'مرجوعی خرید': CAT_PURCHASE_RETURN,
        }[values.kind] || CAT_SALE;

        if (!isEdit) {
          const paid = method === 'اعتباری' ? 0 : Math.min(total, num(values.payAmount));
          if (method === 'چک' && paid > 0) {
            store.put('cheque', {
              kind: isExpense ? CHEQUE_KINDS[1] : CHEQUE_KINDS[0],
              no: values.chequeNo || '', bank: values.chequeBank || '', amount: paid,
              due: values.chequeDue || values.date || todayIso(),
              contactId: buyerId, status: 'در جریان',
              note: `فاکتور #${saved.no}`, invoiceId: saved.id,
            });
          } else if (method !== 'اعتباری' && paid > 0) {
            store.put('txn', {
              date: values.date || todayIso(),
              type: isExpense ? 'هزینه' : 'درآمد',
              cat: cashCat,
              amount: paid, accountId: values.payAccountId, contactId: buyerId,
              method, note: `فاکتور #${saved.no}${values.posName ? ` — ${values.posName}` : ''}${values.payRef ? ` — ${values.payRef}` : ''}`,
              invoiceId: saved.id,
            });
          }

          // هر فروش/خرید حتی نسیه، خودکار در دفتر درآمد و هزینه ثبت می‌شود
          const cashPart = method === 'چک' || method === 'اعتباری' ? 0 : paid;
          ledgerEntry(store, saved, {
            amount: total - cashPart, contactId: buyerId, method, date: values.date || todayIso(),
          });
        } else {
          // هنگام ویرایش فاکتور، مبلغ ثبت خودکار نسیه (accrual) با جمع جدید هماهنگ می‌شود
          const accruals = state.txns.filter((t) => t.invoiceId === saved.id && t.accrual);
          const alreadyPaid = invoicePaid(saved, state.txns);
          const neededAccrual = Math.max(0, total - alreadyPaid);
          if (neededAccrual > 0) {
            const first = accruals[0];
            if (first) {
              store.put('txn', {
                ...first,
                date: saved.date,
                type: isExpense ? 'هزینه' : 'درآمد',
                cat: cashCat,
                amount: neededAccrual,
                contactId: buyerId,
                note: `${saved.kind} #${saved.no} — ثبت خودکار (دریافت‌نشده)`,
              });
              accruals.slice(1).forEach((extra) => store.remove('txn', extra.id));
            } else {
              ledgerEntry(store, saved, { amount: neededAccrual, contactId: buyerId, method: 'اعتباری', date: saved.date });
            }
          } else {
            accruals.forEach((a) => store.remove('txn', a.id));
          }
        }
      });

      if (missing) toast(`${faNum(missing)} ردیف در لیست کالاها نبود؛ موجودی آن‌ها تغییر نکرد.`, 'orange');

      toast('فاکتور ذخیره شد', 'green');

      ctx.refresh();
      return true;
    },
  });
}

function printInvoice(state, inv) {
  const rows = (inv.items || []).map((it, i) => `<tr>
    <td>${faNum(i + 1)}</td><td>${esc(it.desc)}</td><td>${faNum(it.qty)}</td>
    <td>${money(it.price)}</td><td>${money(it.discount)}</td>
    <td>${money(Math.max(0, num(it.qty) * num(it.price) - num(it.discount)))}</td></tr>`).join('');

  const s = state.settings;
  document.getElementById('print-area').innerHTML = `
    <div class="print-doc">
      <div class="ph">
        <div><h2>${esc(s.shop || 'فاکتور')}</h2>
          <div>${esc(s.address || '')}</div><div>${esc(s.phone || '')}</div></div>
        <div style="text-align:left">
          <div><b>فاکتور ${esc(inv.kind)}</b></div>
          <div>شماره: ${faNum(inv.no || '')}</div>
          <div>تاریخ: ${isoToJalali(inv.date)}</div>
        </div>
      </div>
      <div style="margin-bottom:10px">طرف حساب: <b>${esc(contactName(state, inv.contactId))}</b></div>
      <table><thead><tr><th>ردیف</th><th>شرح کالا</th><th>تعداد</th><th>قیمت</th><th>تخفیف</th><th>جمع</th></tr></thead>
        <tbody>${rows}</tbody></table>
      <div class="pf">
        <div style="max-width:45%">${esc(inv.note || '')}</div>
        <table class="psum">
          <tr><td>جمع ردیف‌ها</td><td>${toman(invoiceSubtotal(inv))}</td></tr>
          <tr><td>تخفیف</td><td>${toman(inv.discount)}</td></tr>
          <tr><td>مالیات</td><td>${toman(invoiceTax(inv))}</td></tr>
          <tr class="grand"><td>قابل پرداخت</td><td>${toman(invoiceTotal(inv))}</td></tr>
          <tr><td>پرداخت شده</td><td>${toman(invoicePaid(inv, state.txns))}</td></tr>
          <tr><td>مانده</td><td>${toman(invoiceBalance(inv, state.txns))}</td></tr>
        </table>
      </div>
    </div>`;
  window.print();
}

export const invoices = {
  title: 'فاکتورها',
  subtitle: () => 'فاکتورهای فروش، خرید و مرجوعی',
  actions: () => '<button class="btn btn-primary" data-new-invoice>فاکتور جدید</button>',
  openForm: openInvoiceForm,

  render(ctx) {
    const { state, query } = ctx;
    const kind = ctx.params.kind || 'همه';
    const list = state.invoices
      .filter((i) => kind === 'همه' || i.kind === kind)
      .filter((i) => !query || normText(`${i.no || ''} ${contactName(state, i.contactId)} ${i.note || ''}`).includes(normText(query)))
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));

    const rows = list.map((inv) => {
      const st = invoiceStatus(inv, state.txns);
      return {
        _id: inv.id,
        no: `<span class="nums">#${faNum(inv.no || '')}</span>${inv.refKey ? `<div class="tiny muted">${esc(refLabel(state, inv.refKey))}</div>` : ''}`,
        kind: chip(inv.kind, inv.kind === 'فروش' ? 'green' : inv.kind === 'خرید' ? 'blue' : 'orange'),
        party: esc(contactName(state, inv.contactId)),
        date: isoToJalali(inv.date),
        total: money(invoiceTotal(inv)),
        balance: money(invoiceBalance(inv, state.txns)),
        status: chip(st.label, st.tone === 'neutral' ? '' : st.tone),
        actions: rowActions([
          { icon: icon('print'), title: 'چاپ', attrs: `data-print="${inv.id}"` },
          { icon: icon('edit'), title: 'ویرایش', attrs: `data-edit="${inv.id}"` },
          { icon: icon('trash'), title: 'حذف', attrs: `data-del="${inv.id}"`, danger: true },
        ]),
      };
    });

    const totalSales = list.filter((i) => SALES_SIGN[i.kind]).reduce((a, i) => a + SALES_SIGN[i.kind] * invoiceTotal(i), 0);
    const totalProfit = list.filter((i) => SALES_SIGN[i.kind]).reduce((a, i) => a + SALES_SIGN[i.kind] * invoiceProfit(i, state.products), 0);

    return `
      <div class="grid cols-3" style="margin-bottom:var(--sp-4)">
        ${stat({ label: 'تعداد فاکتور', value: faNum(list.length) })}
        ${stat({ label: 'جمع فروش نمایش داده‌شده', value: moneyShort(totalSales), unit: 'تومان', tone: 'green' })}
        ${stat({ label: 'سود ناخالص', value: moneyShort(totalProfit), unit: 'تومان', tone: 'orange' })}
      </div>
      <div class="cluster" style="margin-bottom:var(--sp-4)">
        ${['همه', ...INVOICE_KINDS].map((k) =>
          `<button class="chip" data-filter="${esc(k)}"${k === kind ? ' data-tone="blue"' : ''}>${esc(k)}</button>`).join('')}
      </div>
      ${card({
        tight: true,
        body: table([
          { key: 'no', label: 'شماره' },
          { key: 'kind', label: 'نوع' },
          { key: 'party', label: 'طرف حساب' },
          { key: 'date', label: 'تاریخ' },
          { key: 'total', label: 'مبلغ کل', num: true },
          { key: 'balance', label: 'مانده', num: true },
          { key: 'status', label: 'وضعیت' },
          { key: 'actions', label: '' },
        ], rows, { emptyState: empty('فاکتوری یافت نشد', 'فیلتر را تغییر دهید یا فاکتور جدید بسازید.', icon('invoice', 28), '<button class="btn btn-primary btn-sm" data-new-invoice>فاکتور جدید</button>') }),
      })}`;
  },

  mount(root, ctx) {
    root.addEventListener('click', async (e) => {
      const filter = e.target.closest('[data-filter]');
      if (filter) return ctx.setParams({ kind: filter.dataset.filter });
      const edit = e.target.closest('[data-edit]');
      if (edit) {
        const inv = ctx.state.invoices.find((i) => i.id === edit.dataset.edit);
        if (!inv) return undefined;
        let restock = false;
        if ((inv.items || []).length && STOCK_SIGN[inv.kind]) {
          restock = await confirmDialog({
            title: 'موجودی کالاهای این فاکتور برگردد؟',
            message: 'با «بله»، اثر ردیف‌های فعلی روی انبار برگشت داده می‌شود و پس از ذخیره، موجودی بر اساس ردیف‌های جدید حساب می‌شود. با «انصراف»، موجودی دست‌نخورده می‌ماند.',
            confirmLabel: 'بله، برگردد',
            danger: false,
          });
        }
        return openInvoiceForm(ctx, inv, { restock });
      }
      const print = e.target.closest('[data-print]');
      if (print) return printInvoice(ctx.state, ctx.state.invoices.find((i) => i.id === print.dataset.print));
      const del = e.target.closest('[data-del]');
      if (del) {
        const inv = ctx.state.invoices.find((i) => i.id === del.dataset.del);
        if (!inv) return undefined;
        const ok = await confirmDialog({
          title: `حذف فاکتور #${faNum(inv.no || '')}؟`,
          message: 'فاکتور حذف می‌شود. تراکنش‌های نقدی ثبت‌شده در دفتر باقی می‌مانند.',
        });
        if (!ok) return undefined;
        let back = false;
        if ((inv.items || []).length && STOCK_SIGN[inv.kind]) {
          back = await confirmDialog({
            title: 'موجودی کالاها به انبار برگردد؟',
            message: inv.kind === 'فروش'
              ? 'با «بله»، کالاهای این فاکتور فروش به موجودی انبار اضافه می‌شود.'
              : 'با «بله»، اثر این فاکتور روی موجودی انبار برگشت داده می‌شود.',
            confirmLabel: 'بله، برگردد',
            danger: false,
          });
        }
        ctx.store.batch(() => {
          if (back) applyStockChange(ctx.store, ctx.state, inv.kind, inv.items || [], -1);
          // ثبت خودکار نسیهٔ همین فاکتور هم حذف می‌شود تا درآمد ساختگی نماند
          ctx.state.txns.filter((t) => t.invoiceId === inv.id && t.accrual)
            .forEach((t) => ctx.store.remove('txn', t.id));
          ctx.store.remove('invoice', inv.id);
        });
        toast(back ? 'فاکتور حذف شد و موجودی برگشت' : 'فاکتور حذف شد');
      }

      return undefined;
    });
  },
};

/* ================================= کالاها ================================= */

/* درصد سود روی «قیمت فروش» اعمال می‌شود: قیمت خرید = فروش − درصد سود */
export const buyFromSell = (sell, margin) => roundTo(num(sell) * (1 - num(margin) / 100));
export const sellFromBuy = (buy, margin) => (num(margin) < 100 ? roundTo(num(buy) / (1 - num(margin) / 100)) : num(buy));

/** کد کالا خودکار ساخته می‌شود؛ نیازی به ثبت دستی نیست */
export function nextSku(products) {
  const nums = (products || [])
    .map((p) => Number(String(p.sku || '').replace(/[^0-9]/g, '')))
    .filter((n) => Number.isFinite(n) && n > 0);
  return `K-${(nums.length ? Math.max(...nums) : 1000) + 1}`;
}

function productForm(ctx, product) {
  const { state, store } = ctx;
  const p = product || { name: '', sku: '', unit: UNITS[0], loc: '', buy: '', sell: '', stock: 0, min: 1 };

  openDrawer({
    title: product ? 'ویرایش کالا' : 'کالای جدید',
    body: `<div class="form-grid">
      ${text('name', 'نام کالا', p.name, { span: true })}
      ${select('unit', 'واحد', UNITS, p.unit)}
      ${numberField('sell', 'قیمت فروش (تومان)', p.sell)}
      ${numberField('buy', 'قیمت خرید (تومان)', p.buy, { hint: `خالی بماند: ${faNum(state.settings.autoMargin)}٪ کمتر از قیمت فروش` })}
      ${numberField('stock', 'موجودی', p.stock)}
      ${numberField('min', 'حداقل موجودی', p.min)}
      ${text('loc', 'محل نگهداری', p.loc)}
      <p class="small muted" style="grid-column:1/-1">کد کالا خودکار ساخته می‌شود${p.sku ? ` — کد این کالا: ${esc(p.sku)}` : ''}</p>
    </div>`,
    onMount(form) {
      const buyEl = $('[name=buy]', form);
      const sellEl = $('[name=sell]', form);
      sellEl.addEventListener('input', () => {
        if (!num(buyEl.value)) buyEl.placeholder = String(buyFromSell(sellEl.value, state.settings.autoMargin));
      });
    },
    onSubmit(values) {
      if (!values.name) { toast('نام کالا الزامی است.', 'red'); return false; }
      const sell = num(values.sell);
      const buy = num(values.buy) || buyFromSell(sell, state.settings.autoMargin);
      const sku = p.sku || nextSku(state.products);
      store.put('product', {
        ...(product || {}), id: p.id, ...values, sku, buy, sell, stock: num(values.stock), min: num(values.min),
      });
      toast('کالا ذخیره شد', 'green');
      ctx.refresh();
      return true;
    },
  });
}

function priceBumpForm(ctx) {
  const { state, store } = ctx;
  openDrawer({
    title: 'افزایش گروهی قیمت',
    submitLabel: 'اعمال افزایش',
    body: `<p class="small muted">درصد دلخواه را روی قیمت فروش (و در صورت تمایل قیمت خرید) کالاها اعمال کنید.</p>
      <div class="form-grid">
        ${numberField('percent', 'درصد افزایش', 10)}
        ${select('round', 'گرد کردن به', [{ v: '1', t: 'بدون گرد کردن' }, { v: '1000', t: 'هزار تومان' }, { v: '5000', t: '۵ هزار تومان' }], '1000')}
      </div>
      <label class="check"><input type="checkbox" name="alsoBuy" /> <span>قیمت خرید هم افزایش پیدا کند</span></label>`,
    onSubmit(values) {
      const percent = num(values.percent);
      if (!percent) { toast('درصد را وارد کنید.', 'red'); return false; }
      const step = num(values.round) || 1;
      const targets = state.products;
      store.batch(() => {
        targets.forEach((p) => store.put('product', {
          ...p,
          sell: roundTo(num(p.sell) * (1 + percent / 100), step),
          buy: values.alsoBuy ? roundTo(num(p.buy) * (1 + percent / 100), step) : num(p.buy),
        }));
      });
      toast(`قیمت ${faNum(targets.length)} کالا به‌روز شد`, 'green');
      ctx.refresh();
      return true;
    },
  });
}

/* ============================== فروش سریع ============================== */

const QUICK_DRAFT_KEY = 'hesabyar.quicksale.v1';

const readQuickDraft = () => {
  try { return JSON.parse(localStorage.getItem(QUICK_DRAFT_KEY) || 'null'); } catch { return null; }
};
const writeQuickDraft = (draft) => {
  try { localStorage.setItem(QUICK_DRAFT_KEY, JSON.stringify(draft)); } catch { /* حافظه پر است */ }
};
export const clearQuickDraft = () => {
  try { localStorage.removeItem(QUICK_DRAFT_KEY); } catch { /* بی‌اهمیت */ }
};

/**
 * فروش سریع: چند ردیف کالا در یک فاکتور، با همان روش‌های پرداخت فاکتور کامل.
 * تا وقتی ثبت نشود، ردیف‌ها به شکل پیش‌نویس روی همین دستگاه می‌مانند.
 */
export function quickSaleForm(ctx, product) {
  const { state, store } = ctx;
  const draft = product ? null : readQuickDraft();
  const draftRows = ((draft && draft.rows) || []).filter((r) => String(r.desc || '').trim());
  const startRows = product
    ? [{ desc: product.name, productId: product.id, qty: 1, price: num(product.sell) }]
    : (draftRows.length ? draftRows : [{}]);

  openDrawer({
    title: 'فروش سریع',
    wide: true,
    submitLabel: 'ثبت فروش',
    extraActions: '<button type="button" class="btn btn-sm" data-clear-draft>پاک کردن پیش‌نویس</button>',
    body: `
      <datalist id="product-list">${state.products.map((p) => `<option value="${esc(p.name)}"></option>`).join('')}</datalist>
      ${draftRows.length ? banner(`<b>${faNum(draftRows.length)} ردیف</b> از پیش‌نویس قبلی بازیابی شد.`, 'blue', icon('info')) + '<div style="height:var(--sp-3)"></div>' : ''}
      <div class="line-head">
        <span>کالا</span><span>تعداد</span><span>قیمت واحد</span><span>تخفیف</span><span></span>
      </div>
      <div id="items">${startRows.map(itemRowHtml).join('')}</div>
      <button type="button" class="btn btn-sm" id="q-add-item">افزودن ردیف</button>

      <div class="form-grid" style="margin-top:var(--sp-4)">
        ${select('contactId', 'مشتری', contactOptions(state), (draft && draft.contactId) || '', { blank: 'مشتری متفرقه' })}
        ${dateField('date', 'تاریخ', (draft && draft.date) || todayIso())}
        ${select('payMethod', 'روش پرداخت', PAY_METHODS, (draft && draft.payMethod) || 'نقد')}
        ${numberField('payAmount', 'مبلغ دریافتی (تومان)', '', { hint: 'خالی = تمام مبلغ فاکتور' })}
      </div>
      <div class="form-grid" id="pay-extra"></div>
      <div class="totals" id="q-total" style="margin-top:var(--sp-3)"></div>`,

    onMount(form) {
      const recalc = () => {
        const rows = readItems(form, state);
        const total = sum(rows, (it) => Math.max(0, num(it.qty) * num(it.price) - num(it.discount)));
        const lines = rows.map((it) => {
          const prod = findProduct(state, it);
          return prod
            ? `<div class="line"><span>${esc(prod.name)}</span><b class="nums">موجودی پس از فروش: ${faNum(num(prod.stock) - num(it.qty))} ${esc(prod.unit || '')}</b></div>`
            : `<div class="line"><span>${esc(it.desc)}</span><b class="nums">در انبار نیست</b></div>`;
        }).join('');
        $('#q-total', form).innerHTML = `${lines}<div class="line grand"><span>مبلغ کل</span><b class="nums">${toman(total)}</b></div>`;
      };

      const saveDraft = debounce(() => {
        if (product) return;
        const rows = $$('[data-item]', form).map((row) => ({
          desc: $('[name=desc]', row).value,
          qty: $('[name=qty]', row).value,
          price: $('[name=price]', row).value,
          discount: $('[name=discount]', row).value,
        })).filter((r) => String(r.desc || '').trim());
        const dateRaw = $('[name=date]', form).value;
        writeQuickDraft({
          rows,
          contactId: $('[name=contactId]', form).value,
          payMethod: $('[name=payMethod]', form).value,
          date: dateRaw ? jalaliToIso(dateRaw) : todayIso(),
          at: Date.now(),
        });
      }, 400);

      form.addEventListener('input', (e) => {
        if (e.target.name === 'desc') {
          const prod = state.products.find((p) => normText(p.name) === normText(e.target.value));
          if (prod) {
            const priceEl = $('[name=price]', e.target.closest('[data-item]'));
            if (!num(priceEl.value)) priceEl.value = num(prod.sell);
          }
        }
        recalc();
        saveDraft();
      });
      form.addEventListener('change', () => { recalc(); saveDraft(); });

      $('#q-add-item', form).addEventListener('click', () => {
        $('#items', form).insertAdjacentHTML('beforeend', itemRowHtml());
        const rows = $$('[data-item]', form);
        $('[name=desc]', rows[rows.length - 1]).focus();
      });

      form.addEventListener('click', (e) => {
        if (e.target.closest('[data-rm]')) {
          const rows = $$('[data-item]', form);
          if (rows.length > 1) e.target.closest('[data-item]').remove();
          else $$('input', rows[0]).forEach((el) => { el.value = ''; });
          recalc();
          saveDraft();
        }
      });

      const drawer = form.closest('.drawer');
      if (drawer) {
        drawer.addEventListener('click', (e) => {
          if (!e.target.closest('[data-clear-draft]')) return;
          clearQuickDraft();
          $('#items', form).innerHTML = itemRowHtml();
          recalc();
          toast('پیش‌نویس پاک شد');
        });
      }

      bindPayPanel(form, state, recalc);
      recalc();
    },

    onSubmit(values, { form }) {
      const items = readItems(form, state);
      if (!items.length) { toast('حداقل یک ردیف کالا با تعداد لازم است.', 'red'); return false; }

      const date = values.date || todayIso();
      const method = values.payMethod || 'نقد';
      let contactId = values.contactId || values.creditContactId || '';
      if (method === 'اعتباری' && !contactId && !String(values.buyerName || '').trim()) {
        toast('برای فروش اعتباری، مشتری را انتخاب کنید یا نام خریدار را بنویسید.', 'red');
        return false;
      }

      let missing = 0;
      store.batch(() => {
        if (!contactId && String(values.buyerName || '').trim()) {
          contactId = store.put('contact', {
            name: String(values.buyerName).trim(), role: 'مشتری',
            phone: values.buyerPhone || '', nid: '', address: '',
            note: 'ثبت خودکار از فروش سریع',
          }).id;
        }

        const saved = store.put('invoice', {
          no: nextInvoiceNo(state), kind: 'فروش', date, due: date,
          contactId, discount: 0, taxRate: 0, openingPaid: 0, items, note: 'فروش سریع',
        });

        missing = applyStockChange(store, state, 'فروش', items, 1);

        const total = invoiceTotal(saved);
        const paid = method === 'اعتباری' ? 0 : Math.min(total, num(values.payAmount) || total);

        if (method === 'چک' && paid > 0) {
          store.put('cheque', {
            kind: CHEQUE_KINDS[0], no: values.chequeNo || '', bank: values.chequeBank || '',
            amount: paid, due: values.chequeDue || date, contactId, status: 'در جریان',
            note: `فروش سریع #${saved.no}`, invoiceId: saved.id,
          });
        } else if (method !== 'اعتباری' && paid > 0) {
          store.put('txn', {
            date, type: 'درآمد', cat: CAT_SALE, amount: paid,
            accountId: values.payAccountId, contactId, method,
            note: `فروش سریع #${saved.no}${values.posName ? ` — ${values.posName}` : ''}${values.payRef ? ` — ${values.payRef}` : ''}`,
            invoiceId: saved.id,
          });
        }

        const cashPart = method === 'چک' || method === 'اعتباری' ? 0 : paid;
        ledgerEntry(store, saved, { amount: total - cashPart, contactId, method, date });
      });

      if (missing) toast(`${faNum(missing)} ردیف در انبار نبود؛ فقط در فاکتور ثبت شد.`, 'orange');

      clearQuickDraft();
      toast(`فروش ${faNum(items.length)} ردیفی ثبت شد`, 'green');
      ctx.refresh();
      return true;
    },
  });
}

export const products = {

  title: 'کالاها و موجودی',
  subtitle: () => 'لیست کامل محصولات مغازه با قیمت خرید، فروش و موجودی',
  actions: () => `
    <button class="btn btn-primary" data-quick>فروش سریع</button>
    <button class="btn" data-go="bulk">ورود گروهی</button>
    <button class="btn" data-bump>افزایش گروهی قیمت</button>
    <button class="btn btn-primary" data-new>کالای جدید</button>`,

  render(ctx) {
    const { state, query } = ctx;
    const view = ctx.params.f || 'all';
    const isOut = (p) => num(p.stock) <= 0;
    const isLow = (p) => num(p.stock) <= num(p.min);
    const list = state.products
      .filter((p) => !query || normText(`${p.name || ''} ${p.sku || ''}`).includes(normText(query)))
      .filter((p) => (view === 'out' ? isOut(p) : view === 'low' ? isLow(p) : true))
      .sort((a, b) => String(a.name).localeCompare(String(b.name), 'fa'));

    const rows = list.map((p) => {
      const out = num(p.stock) <= 0;
      const low = !out && num(p.stock) <= num(p.min);
      return {
        _id: p.id,
        name: `<b>${esc(p.name)}</b>${p.sku ? `<div class="tiny muted">${esc(p.sku)}</div>` : ''}`,
        buy: money(p.buy),
        sell: `<b class="nums">${money(p.sell)}</b>`,
        stock: `${faNum(num(p.stock))} ${esc(p.unit || '')} ${out ? chip('تمام شده', 'red') : low ? chip('کم', 'orange') : ''}`,
        actions: rowActions([
          { icon: icon('invoice'), title: 'فروش سریع', attrs: `data-sell="${p.id}"` },
          { icon: icon('edit'), title: 'ویرایش', attrs: `data-edit="${p.id}"` },
          { icon: icon('trash'), title: 'حذف', attrs: `data-del="${p.id}"`, danger: true },
        ]),
      };
    });

    const outList = state.products.filter(isOut);
    return `
      <div class="grid cols-4" style="margin-bottom:var(--sp-4)">
        ${stat({ label: 'تعداد کالا', value: faNum(state.products.length) })}
        ${stat({ label: 'ارزش انبار (قیمت خرید)', value: moneyShort(stockValue(state)), unit: 'تومان', tone: 'blue' })}
        ${stat({ label: 'رو به اتمام', value: faNum(lowStock(state).length), tone: lowStock(state).length ? 'orange' : '' })}
        ${stat({ label: 'تمام شده', value: faNum(outList.length), tone: outList.length ? 'red' : '' })}
      </div>
      ${tabs([
        { key: 'all', label: `همه کالاها (${faNum(state.products.length)})` },
        { key: 'low', label: `رو به اتمام (${faNum(lowStock(state).length)})` },
        { key: 'out', label: `تمام شده (${faNum(outList.length)})` },
      ], view, 'data-f')}
      <div style="height:var(--sp-3)"></div>
      ${card({
        tight: true,
        body: table([
          { key: 'name', label: 'کالا' },
          { key: 'sell', label: 'فروش', num: true },
          { key: 'buy', label: 'خرید', num: true },
          { key: 'stock', label: 'موجودی', num: true },
          { key: 'actions', label: '' },
        ], rows, { emptyState: empty('کالایی ثبت نشده', 'می‌توانید تکی یا گروهی (اکسل) کالا وارد کنید.', icon('box', 28), '<button class="btn btn-primary btn-sm" data-new>کالای جدید</button> <button class="btn btn-sm" data-go="bulk">ورود گروهی</button>') }),
      })}`;
  },

  mount(root, ctx) {
    root.addEventListener('click', async (e) => {
      if (e.target.closest('[data-new]')) return productForm(ctx);
      if (e.target.closest('[data-bump]')) return priceBumpForm(ctx);
      if (e.target.closest('[data-quick]')) return quickSaleForm(ctx);
      const tab = e.target.closest('[data-f]');
      if (tab) return ctx.setParams({ f: tab.dataset.f });
      const sell = e.target.closest('[data-sell]');
      if (sell) return quickSaleForm(ctx, ctx.state.products.find((p) => p.id === sell.dataset.sell));
      const edit = e.target.closest('[data-edit]');
      if (edit) return productForm(ctx, ctx.state.products.find((p) => p.id === edit.dataset.edit));
      const del = e.target.closest('[data-del]');
      if (del && await confirmDialog({ title: 'حذف کالا؟', message: 'این کالا از لیست حذف می‌شود.' })) {
        ctx.store.remove('product', del.dataset.del);
        toast('حذف شد');
      }
      return undefined;
    });
  },
};

products.quickSale = quickSaleForm;

/* ============================== ورود گروهی ============================== */

export const BULK_FIELDS = [
  { key: 'name', label: 'نام کالا', required: true, numeric: false, placeholder: 'مثلاً دریل چکشی' },
  { key: 'sell', label: 'قیمت فروش', required: false, numeric: true, placeholder: 'تومان' },
  { key: 'buy', label: 'قیمت خرید', required: false, numeric: true, placeholder: 'خالی = خودکار' },
  { key: 'stock', label: 'موجودی', required: false, numeric: true, placeholder: '۰' },
  { key: 'min', label: 'حداقل موجودی', required: false, numeric: true, placeholder: '۱' },
  { key: 'unit', label: 'واحد', required: false, numeric: false, isUnit: true, placeholder: 'عدد' },
  { key: 'loc', label: 'محل نگهداری', required: false, numeric: false, placeholder: 'قفسه / انبار' },
];

const BULK_COLS_KEY = 'hesabyar.bulk.cols.v1';
const BULK_SPACE_KEY = 'hesabyar.bulk.space.v1';
const DEFAULT_BULK_COLS = ['name', 'sell', 'buy', 'stock'];

const readBulkCols = () => {
  try {
    const saved = JSON.parse(localStorage.getItem(BULK_COLS_KEY) || 'null');
    if (Array.isArray(saved) && saved.length) {
      const valid = BULK_FIELDS.map((f) => f.key).filter((k) => k === 'name' || saved.includes(k));
      return valid.length ? valid : [...DEFAULT_BULK_COLS];
    }
  } catch { /* بی‌اهمیت */ }
  return [...DEFAULT_BULK_COLS];
};

const writeBulkCols = (cols) => {
  try { localStorage.setItem(BULK_COLS_KEY, JSON.stringify(cols)); } catch { /* بی‌اهمیت */ }
};

const readSpaceMode = () => {
  try { return localStorage.getItem(BULK_SPACE_KEY) === 'always' ? 'always' : 'smart'; } catch { return 'smart'; }
};

const writeSpaceMode = (mode) => {
  try { localStorage.setItem(BULK_SPACE_KEY, mode); } catch { /* بی‌اهمیت */ }
};

const BULK_HEADER = 'نام کالا,قیمت فروش,قیمت خرید,موجودی';

/** جدا کردن سلولهای یک سطر با پشتیبانی از گیومه و ویرگول فارسی */
function splitRow(line) {
  const cells = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i += 1; } else quoted = false;
      } else cur += ch;
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',' || ch === '\t' || ch === ';' || ch === '\u060c' || ch === '\u061b') {
      cells.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur);
  return cells.map((c) => c.trim());
}

const FIELD_HEADER_ALIASES = {
  name: ['نامکالا', 'نام', 'کالا', 'شرح', 'شرحکالا', 'محصول', 'ناممحصول', 'عنوان', 'name', 'product', 'productname', 'item', 'title'],
  sell: ['قیم فروش', 'قیمتفروش', 'فروش', 'فیفروش', 'قیمت', 'مبلغ', 'sell', 'price', 'saleprice', 'sellprice'],
  buy: ['قیمتخرید', 'خرید', 'فیخرید', 'قیمتتمامشده', 'بها', 'buy', 'cost', 'buyprice', 'purchaseprice'],
  stock: ['موجودی', 'تعداد', 'موجود', 'انبار', 'stock', 'qty', 'quantity', 'count'],
  min: ['حداقل', 'حداقلموجودی', 'نقطهسفارش', 'min', 'minstock'],
  unit: ['واحد', 'واحدشمارش', 'unit'],
  loc: ['محل', 'محلنگهداری', 'قفسه', 'جایگاه', 'انبارمحل', 'loc', 'location', 'shelf'],
};

const cellText = (v) => (String(v ?? '').trim() === '' ? undefined : String(v).trim());
const cellNum = (v) => (String(v ?? '').trim() === '' ? undefined : num(v));

function matchHeaderField(cell) {
  const clean = normText(cell).replace(/[\s_\-()]/g, '');
  if (!clean) return '';
  for (const [key, aliases] of Object.entries(FIELD_HEADER_ALIASES)) {
    if (aliases.some((a) => clean === normText(a).replace(/\s/g, ''))) return key;
  }
  return '';
}

function isHeaderRow(cells) {
  if (!Array.isArray(cells) || !cells.length) return false;
  const matched = cells.map(matchHeaderField).filter(Boolean);
  if (matched.length >= 2 || matchHeaderField(cells[0]) === 'name') return true;
  const priced = [cells[1], cells[2]].filter((c) => String(c ?? '').trim() !== '');
  return priced.length > 0 && priced.every((c) => !/[0-9]/.test(enDigits(String(c))));
}

/** تشخیص خودکار نگاشت ستون‌ها از سطر عنوان (یا ترتیب پیش‌فرض) */
export function detectColumnMap(rows, fallbackOrder = DEFAULT_BULK_COLS) {
  const hasHeader = rows.length > 0 && isHeaderRow(rows[0]);
  const map = {};
  if (hasHeader) {
    rows[0].forEach((cell, idx) => {
      const field = matchHeaderField(cell);
      if (field && map[field] === undefined) map[field] = idx;
    });
  }
  if (map.name === undefined) {
    fallbackOrder.forEach((key, idx) => {
      if (map[key] === undefined) map[key] = idx;
    });
  }
  return { hasHeader, map };
}

/** تبدیل آرایهٔ خام ردیف‌ها (از اکسل یا CSV) به لیست کالاها بر اساس نگاشت ستون‌ها */
export function rowsToBulkItems(rows, { hasHeader = true, map = null } = {}) {
  if (!Array.isArray(rows) || !rows.length) return [];
  const detected = map ? { hasHeader, map } : detectColumnMap(rows);
  const body = detected.hasHeader ? rows.slice(1) : rows;
  const m = detected.map;
  const pick = (cells, key) => (m[key] !== undefined && m[key] >= 0 ? cells[m[key]] : undefined);

  return body.map((cells) => ({
    name: cellText(pick(cells, 'name')) || '',
    sell: cellNum(pick(cells, 'sell')),
    buy: cellNum(pick(cells, 'buy')),
    stock: cellNum(pick(cells, 'stock')),
    min: cellNum(pick(cells, 'min')),
    unit: cellText(pick(cells, 'unit')),
    loc: cellText(pick(cells, 'loc')),
  })).filter((p) => p.name);
}

export function parseRawTable(raw) {
  const lines = String(raw || '').replace(/^\ufeff/, '').split(/\r?\n/).filter((l) => l.trim());
  return lines.map(splitRow);
}

export function parseBulk(raw) {
  return rowsToBulkItems(parseRawTable(raw));
}

/* وضعیت ماندگار صفحهٔ ورود گروهی در حافظه تا با تغییر ستون‌ها اطلاعات پاک نشود */
const bulkState = {
  cols: readBulkCols(),
  spaceMode: readSpaceMode(),
  listRows: [{ name: '', sell: '', buy: '', stock: '', min: '', unit: UNITS[0], loc: '' }],
  rawRows: [],
  hasHeader: true,
  colMap: { name: 0, sell: 1, buy: 2, stock: 3 },
  sourceLabel: '',
};

const emptyBulkRow = () => ({ name: '', sell: '', buy: '', stock: '', min: '', unit: UNITS[0], loc: '' });

function commitBulkItems(ctx, items, { merge = true } = {}) {
  if (!items.length) {
    toast('کالایی برای ثبت وجود ندارد.', 'red');
    return null;
  }
  const margin = num(ctx.state.settings.autoMargin);
  let skuSeed = Number(String(nextSku(ctx.state.products)).replace(/[^0-9]/g, ''));
  let added = 0;
  let updated = 0;

  ctx.store.batch(() => {
    items.forEach((p) => {
      const existing = merge && ctx.state.products.find((x) => normText(x.name) === normText(p.name));
      const sell = p.sell ?? (existing ? num(existing.sell) : 0);
      const buy = p.buy ?? (existing ? (num(existing.buy) || buyFromSell(sell, margin)) : buyFromSell(sell, margin));
      if (existing) {
        ctx.store.put('product', {
          ...existing,
          name: p.name || existing.name,
          sku: existing.sku || `K-${skuSeed + 1}`,
          unit: p.unit || existing.unit || UNITS[0],
          buy,
          sell,
          stock: p.stock ?? num(existing.stock),
          min: p.min ?? num(existing.min),
          loc: p.loc !== undefined ? p.loc : (existing.loc || ''),
        });
        updated += 1;
      } else {
        ctx.store.put('product', {
          name: p.name,
          sku: `K-${skuSeed + 1}`,
          unit: p.unit || UNITS[0],
          buy,
          sell,
          stock: p.stock ?? 0,
          min: p.min ?? 1,
          loc: p.loc || '',
        });
        added += 1;
      }
      skuSeed += 1;
    });
  });

  return { added, updated };
}

function bulkListRowHtml(row, idx, activeFields) {
  const cells = activeFields.map((f) => {
    const val = row[f.key] ?? '';
    if (f.isUnit) {
      return `<div class="bulk-cell" data-col-key="${f.key}">
        <span class="bulk-mlbl">${esc(f.label)}</span>
        <select data-field="${f.key}" data-row-idx="${idx}">${UNITS.map((u) => `<option value="${esc(u)}"${u === (val || UNITS[0]) ? ' selected' : ''}>${esc(u)}</option>`).join('')}</select>
      </div>`;
    }
    return `<div class="bulk-cell" data-col-key="${f.key}">
      <span class="bulk-mlbl">${esc(f.label)}</span>
      <input data-field="${f.key}" data-row-idx="${idx}" class="${f.numeric ? 'nums' : ''}"${f.numeric ? ' inputmode="decimal"' : ''} value="${esc(val)}" placeholder="${esc(f.placeholder)}" autocomplete="off" />
    </div>`;
  }).join('');

  return `<div class="bulk-row" data-list-row="${idx}">
    <span class="bulk-idx nums">${faNum(idx + 1)}</span>
    ${cells}
    <button type="button" class="btn btn-sm btn-icon btn-ghost" data-rm-row="${idx}" title="حذف ردیف" aria-label="حذف ردیف">${icon('close', 16)}</button>
  </div>`;
}

export const bulk = {
  title: 'ورود گروهی کالا',
  subtitle: () => 'حالت لیست سریع با کیبورد و اسپیس یا وارد کردن مستقیم فایل اکسل (.xlsx)',
  actions: () => `
    <button class="btn" data-sample-xlsx>${icon('download', 16)} نمونه اکسل (.xlsx)</button>
    <button class="btn" data-sample-csv>نمونه CSV</button>`,

  render(ctx) {
    const mode = ctx.params.mode === 'file' ? 'file' : 'list';
    const margin = num(ctx.state.settings.autoMargin);
    const activeFields = BULK_FIELDS.filter((f) => bulkState.cols.includes(f.key));

    const colPicker = `<div class="bulk-toolbar">
      <div class="bulk-cols" role="group" aria-label="ستون‌های ورودی">
        <span class="small muted">ستون‌های فعال:</span>
        ${BULK_FIELDS.map((f) => `
          <label class="bulk-col-toggle${bulkState.cols.includes(f.key) ? ' is-on' : ''}">
            <input type="checkbox" data-toggle-col="${f.key}"${bulkState.cols.includes(f.key) ? ' checked' : ''}${f.required ? ' disabled' : ''} />
            <span>${esc(f.label)}</span>
          </label>`).join('')}
      </div>
    </div>`;

    if (mode === 'list') {
      const gridCols = `36px ${activeFields.map((f) => (f.key === 'name' ? 'minmax(170px, 2.2fr)' : 'minmax(95px, 1fr)')).join(' ')} 42px`;
      const validCount = bulkState.listRows.filter((r) => String(r.name || '').trim()).length;

      return `
        ${tabs([
          { key: 'list', label: 'حالت لیست سریع (اسپیس)' },
          { key: 'file', label: 'فایل اکسل (.xlsx) و CSV' },
        ], mode, 'data-mode')}
        ${banner(
          bulkState.spaceMode === 'always'
            ? 'حالت <b>یک اسپیس در همه خانه‌ها</b> فعال است: با زدن Space یا Enter بلافاصله به خانهٔ بعدی می‌روید و در پایان هر ردیف خودکار سطر تازه ساخته می‌شود.'
            : `در خانه‌های عددی با <b>یک اسپیس</b> و در «نام کالا» با <b>دوبار اسپیس (یا Enter / Tab)</b> به خانهٔ بعدی بروید؛ در آخر ردیف، سطر بعدی خودکار ساخته می‌شود. اگر قیمت خرید را خالی بگذارید، ${faNum(margin)}٪ کمتر از فروش حساب می‌شود.`,
          'blue', icon('info', 20),
        )}
        <div style="margin-top:var(--sp-4)">
          ${card({
            title: 'لیست ثبت سریع کالاها',
            actions: `
              <label class="check" style="min-height:0;font-size:.82rem">
                <input type="checkbox" id="bulk-space-all"${bulkState.spaceMode === 'always' ? ' checked' : ''} />
                <span>یک اسپیس در همه فیلدها</span>
              </label>
              <button type="button" class="btn btn-sm" id="bulk-add-row">${icon('plus', 15)} ردیف جدید</button>`,
            body: `
              ${colPicker}
              <div class="bulk-grid" style="--bulk-cols:${gridCols}">
                <div class="bulk-head">
                  <span>#</span>
                  ${activeFields.map((f) => `<span>${esc(f.label)}</span>`).join('')}
                  <span></span>
                </div>
                <div id="bulk-list-rows">
                  ${bulkState.listRows.map((r, i) => bulkListRowHtml(r, i, activeFields)).join('')}
                </div>
              </div>
              <div class="cluster" style="margin-top:var(--sp-4)">
                <label class="check" style="min-height:0"><input type="checkbox" id="bulk-merge" checked /> <span>اگر کالایی با همین نام هست، به‌روز شود</span></label>
                <div class="push cluster">
                  <button type="button" class="btn" id="bulk-clear-list">پاک کردن لیست</button>
                  <button type="button" class="btn btn-primary" id="bulk-save-list">ثبت <span id="bulk-valid-count">${faNum(validCount)}</span> کالا</button>
                </div>
              </div>`,
          })}
        </div>`;
    }

    return `
      ${tabs([
        { key: 'list', label: 'حالت لیست سریع (اسپیس)' },
        { key: 'file', label: 'فایل اکسل (.xlsx) و CSV' },
      ], mode, 'data-mode')}
      ${banner(`فایل اکسل منظم (<b>.xlsx</b>) یا CSV را مستقیم بارگذاری کنید یا جدول را از اکسل کپی و پیست کنید. ستون‌ها خودکار تشخیص داده می‌شوند و می‌توانید آن‌ها را تنظیم کنید. قیمت خرید خالی = ${faNum(margin)}٪ کمتر از فروش.`, 'blue', icon('download', 20))}
      <div class="grid cols-sidebar" style="margin-top:var(--sp-4)">
        ${card({
          title: '۱) فایل اکسل یا متن جدول',
          body: `
            <div class="field">
              <label class="lbl" for="bulk-file">انتخاب فایل اکسل (.xlsx) یا CSV</label>
              <input type="file" id="bulk-file" accept=".xlsx,.csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" />
              <span class="hint">فایل نمونهٔ اکسل را از دکمهٔ بالا بگیرید تا ستون‌ها کاملاً منظم باشند.</span>
            </div>
            <div class="field">
              <label class="lbl" for="bulk-text">یا سلول‌ها را مستقیم از اکسل کپی و اینجا پیست کنید</label>
              <textarea id="bulk-text" rows="8" placeholder="دریل بتون‌کن کارتن	4000000	3200000	4"></textarea>
            </div>
            <label class="check"><input type="checkbox" id="bulk-merge" checked /> <span>اگر کالایی با همین نام وجود دارد، به‌روز شود</span></label>
            <div class="cluster" style="margin-top:var(--sp-4)">
              <button type="button" class="btn" id="bulk-preview">بررسی و پیش‌نمایش</button>
              <button type="button" class="btn" id="bulk-to-list">انتقال به حالت لیست</button>
              <button type="button" class="btn btn-primary" id="bulk-apply">ثبت کالاها</button>
            </div>`,
        })}
        ${card({ title: '۲) تطبیق ستون‌ها و پیش‌نمایش', id: 'bulk-preview-box', body: empty('هنوز فایلی انتخاب نشده', 'فایل اکسل (.xlsx) انتخاب کنید یا جدول را پیست کنید.', icon('upload', 28)) })}
      </div>`;
  },

  mount(root, ctx) {
    const mode = ctx.params.mode === 'file' ? 'file' : 'list';

    // دکمه‌های مشترک سرصفحه و تب‌ها
    root.addEventListener('click', (e) => {
      const m = e.target.closest('[data-mode]');
      if (m) {
        ctx.setParams({ mode: m.dataset.mode });
        return;
      }

      if (e.target.closest('[data-sample-xlsx]')) {
        const active = BULK_FIELDS.filter((f) => bulkState.cols.includes(f.key));
        const sample1 = { name: 'دریل چکشی ۸۰۰ وات', sell: 4200000, buy: 3350000, stock: 5, min: 2, unit: 'عدد', loc: 'قفسه A1' };
        const sample2 = { name: 'پیچ خودکار ۴۰ میلی', sell: 65000, buy: 48000, stock: 40, min: 10, unit: 'بسته', loc: 'قفسه B3' };
        const rows = [
          active.map((f) => f.label),
          active.map((f) => sample1[f.key]),
          active.map((f) => sample2[f.key]),
        ];
        const bytes = buildXlsx(rows, 'کالاها');
        download('hesabyar-nemoone-kala.xlsx', bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        toast('فایل نمونه اکسل (.xlsx) دانلود شد', 'green');
        return;
      }

      if (e.target.closest('[data-sample-csv]')) {
        const active = BULK_FIELDS.filter((f) => bulkState.cols.includes(f.key));
        const sample1 = { name: 'دریل چکشی ۸۰۰ وات', sell: 4200000, buy: 3350000, stock: 5, min: 2, unit: 'عدد', loc: 'قفسه A1' };
        const sample2 = { name: 'پیچ خودکار ۴۰ میلی', sell: 65000, buy: 48000, stock: 40, min: 10, unit: 'بسته', loc: 'قفسه B3' };
        const csv = [
          active.map((f) => f.label).join(','),
          active.map((f) => sample1[f.key]).join(','),
          active.map((f) => sample2[f.key]).join(','),
        ].join('\n');
        download('hesabyar-nemoone-kala.csv', csv, 'text/csv;charset=utf-8');
      }
    });

    /* -------------------------- منطق حالت لیست سریع -------------------------- */
    if (mode === 'list') {
      const rowsHost = $('#bulk-list-rows', root);
      const countEl = $('#bulk-valid-count', root);
      const activeFields = () => BULK_FIELDS.filter((f) => bulkState.cols.includes(f.key));

      const syncCount = () => {
        const n = bulkState.listRows.filter((r) => String(r.name || '').trim()).length;
        if (countEl) countEl.textContent = faNum(n);
      };

      const appendRowAndFocus = () => {
        const idx = bulkState.listRows.length;
        bulkState.listRows.push(emptyBulkRow());
        rowsHost.insertAdjacentHTML('beforeend', bulkListRowHtml(bulkState.listRows[idx], idx, activeFields()));
        const nextRow = $(`[data-list-row="${idx}"]`, rowsHost);
        const firstInput = $('[data-field]', nextRow);
        firstInput?.focus();
      };

      const focusNextCell = (currentEl) => {
        const controls = $$('[data-field]', rowsHost);
        const pos = controls.indexOf(currentEl);
        if (pos >= 0 && pos < controls.length - 1) {
          controls[pos + 1].focus();
          if (controls[pos + 1].select) controls[pos + 1].select();
        } else {
          appendRowAndFocus();
        }
      };

      const focusVertical = (currentEl, delta) => {
        const rowIdx = Number(currentEl.dataset.rowIdx);
        const field = currentEl.dataset.field;
        const targetIdx = rowIdx + delta;
        if (targetIdx < 0) return;
        if (targetIdx >= bulkState.listRows.length) {
          if (delta > 0) appendRowAndFocus();
          return;
        }
        const target = $(`[data-list-row="${targetIdx}"] [data-field="${field}"]`, rowsHost);
        target?.focus();
      };

      // ذخیره هم‌زمان تغییرات در bulkState
      rowsHost.addEventListener('input', (e) => {
        const el = e.target.closest('[data-field]');
        if (!el) return;
        const idx = Number(el.dataset.rowIdx);
        if (bulkState.listRows[idx]) {
          bulkState.listRows[idx][el.dataset.field] = el.value;
          syncCount();
        }
      });

      rowsHost.addEventListener('change', (e) => {
        const el = e.target.closest('[data-field]');
        if (!el) return;
        const idx = Number(el.dataset.rowIdx);
        if (bulkState.listRows[idx]) {
          bulkState.listRows[idx][el.dataset.field] = el.value;
          syncCount();
        }
      });

      // ناوبری با اسپیس، Enter و کلیدهای جهت‌نما
      rowsHost.addEventListener('keydown', (e) => {
        const el = e.target.closest('[data-field]');
        if (!el) return;
        const field = el.dataset.field;
        const meta = BULK_FIELDS.find((f) => f.key === field);

        if (e.key === 'Enter') {
          e.preventDefault();
          focusNextCell(el);
          return;
        }

        if (e.key === 'ArrowDown' && el.tagName !== 'SELECT') {
          e.preventDefault();
          focusVertical(el, 1);
          return;
        }
        if (e.key === 'ArrowUp' && el.tagName !== 'SELECT') {
          e.preventDefault();
          focusVertical(el, -1);
          return;
        }

        if (e.key === ' ' || e.code === 'Space') {
          const isNumericOrSelect = !!(meta?.numeric || meta?.isUnit || el.tagName === 'SELECT');
          if (bulkState.spaceMode === 'always' || isNumericOrSelect) {
            e.preventDefault();
            focusNextCell(el);
            return;
          }
          // حالت هوشمند در فیلد متنی (نام کالا / محل):
          // اگر مقدار خالی است یا با فاصله تمام شده (دوبار اسپیس)، فاصله اضافی حذف و به خانه بعدی می‌رود
          const val = el.value || '';
          const atEnd = el.selectionStart === val.length && el.selectionEnd === val.length;
          if (atEnd && val.trim() && /\s$/.test(val)) {
            e.preventDefault();
            el.value = val.trimEnd();
            const idx = Number(el.dataset.rowIdx);
            if (bulkState.listRows[idx]) bulkState.listRows[idx][field] = el.value;
            focusNextCell(el);
            return;
          }
        }

        // حذف ردیف خالی با Backspace روی اولین خانه
        if (e.key === 'Backspace' && field === 'name' && !el.value && bulkState.listRows.length > 1) {
          const idx = Number(el.dataset.rowIdx);
          const row = bulkState.listRows[idx];
          const isEmpty = !row || (!row.name && !row.sell && !row.buy && !row.stock);
          if (isEmpty) {
            e.preventDefault();
            bulkState.listRows.splice(idx, 1);
            ctx.refresh();
          }
        }
      });

      // تغییر ستون‌های فعال و حالت اسپیس
      root.addEventListener('change', (e) => {
        const colToggle = e.target.closest('[data-toggle-col]');
        if (colToggle) {
          const key = colToggle.dataset.toggleCol;
          if (colToggle.checked) {
            if (!bulkState.cols.includes(key)) bulkState.cols.push(key);
          } else if (key !== 'name') {
            bulkState.cols = bulkState.cols.filter((k) => k !== key);
          }
          bulkState.cols = BULK_FIELDS.map((f) => f.key).filter((k) => bulkState.cols.includes(k));
          writeBulkCols(bulkState.cols);
          ctx.refresh();
          return;
        }
        if (e.target.id === 'bulk-space-all') {
          bulkState.spaceMode = e.target.checked ? 'always' : 'smart';
          writeSpaceMode(bulkState.spaceMode);
          ctx.refresh();
        }
      });

      root.addEventListener('click', (e) => {
        if (e.target.closest('#bulk-add-row')) {
          appendRowAndFocus();
          return;
        }
        const rm = e.target.closest('[data-rm-row]');
        if (rm) {
          const idx = Number(rm.dataset.rmRow);
          if (bulkState.listRows.length > 1) bulkState.listRows.splice(idx, 1);
          else bulkState.listRows[0] = emptyBulkRow();
          ctx.refresh();
          return;
        }
        if (e.target.closest('#bulk-clear-list')) {
          bulkState.listRows = [emptyBulkRow()];
          ctx.refresh();
          toast('لیست پاک شد');
          return;
        }
        if (e.target.closest('#bulk-save-list')) {
          const items = bulkState.listRows
            .map((r) => ({
              name: cellText(r.name) || '',
              sell: bulkState.cols.includes('sell') ? cellNum(r.sell) : undefined,
              buy: bulkState.cols.includes('buy') ? cellNum(r.buy) : undefined,
              stock: bulkState.cols.includes('stock') ? cellNum(r.stock) : undefined,
              min: bulkState.cols.includes('min') ? cellNum(r.min) : undefined,
              unit: bulkState.cols.includes('unit') ? cellText(r.unit) : undefined,
              loc: bulkState.cols.includes('loc') ? cellText(r.loc) : undefined,
            }))
            .filter((p) => p.name);
          const merge = $('#bulk-merge', root)?.checked !== false;
          const res = commitBulkItems(ctx, items, { merge });
          if (res) {
            bulkState.listRows = [emptyBulkRow()];
            toast(`${faNum(res.added)} کالای جدید و ${faNum(res.updated)} به‌روزرسانی ثبت شد`, 'green');
            ctx.go('products');
          }
        }
      });

      // فوکوس خودکار روی آخرین خانهٔ خالی هنگام باز شدن صفحه
      const firstEmpty = $$('[data-field="name"]', rowsHost).find((el) => !el.value) || $('[data-field]', rowsHost);
      if (firstEmpty) setTimeout(() => firstEmpty.focus(), 40);
      return;
    }

    /* ---------------------- منطق فایل اکسل (.xlsx) و CSV ---------------------- */
    const textEl = () => $('#bulk-text', root);
    const previewBox = () => $('#bulk-preview-box .card-body', root);

    const renderFilePreview = () => {
      const box = previewBox();
      if (!box) return [];
      const rows = bulkState.rawRows;
      if (!rows.length) {
        box.innerHTML = empty('داده‌ای شناسایی نشد', 'فایل اکسل (.xlsx) انتخاب کنید یا جدول را پیست کنید.', icon('upload', 28));
        return [];
      }

      const colCount = Math.max(...rows.slice(0, 10).map((r) => r.length), 1);
      const headerRow = rows[0] || [];
      const colOptions = [
        { v: '-1', t: '— نادیده بگیر —' },
        ...Array.from({ length: colCount }, (_, i) => ({
          v: String(i),
          t: `ستون ${faNum(i + 1)}${bulkState.hasHeader && headerRow[i] ? ` (${headerRow[i]})` : ''}`,
        })),
      ];

      const mappingHtml = `
        <div class="bulk-map-box">
          <div class="cluster" style="margin-bottom:var(--sp-2)">
            <span class="small muted">${bulkState.sourceLabel ? `منبع: <b>${esc(bulkState.sourceLabel)}</b> — ` : ''}${faNum(rows.length)} سطر خوانده شد</span>
            <label class="check push" style="min-height:0;font-size:.82rem">
              <input type="checkbox" id="bulk-has-header"${bulkState.hasHeader ? ' checked' : ''} />
              <span>سطر اول عنوان ستون‌هاست</span>
            </label>
          </div>
          <div class="form-grid">
            ${BULK_FIELDS.map((f) => select(
              `map_${f.key}`, f.label, colOptions,
              bulkState.colMap[f.key] !== undefined ? String(bulkState.colMap[f.key]) : '-1',
            )).join('')}
          </div>
        </div>`;

      const items = rowsToBulkItems(rows, { hasHeader: bulkState.hasHeader, map: bulkState.colMap });
      const margin = num(ctx.state.settings.autoMargin);

      box.innerHTML = mappingHtml + (items.length
        ? `<p class="small muted" style="margin:var(--sp-3) 0 var(--sp-2)"><b>${faNum(items.length)} کالا</b> آمادهٔ ثبت است${items.length > 50 ? ' (نمایش ۵۰ ردیف اول)' : ''}:</p>`
          + table([
            { key: 'name', label: 'کالا' },
            { key: 'sell', label: 'فروش', num: true },
            { key: 'buy', label: 'خرید', num: true },
            { key: 'stock', label: 'موجودی', num: true },
            ...(bulkState.colMap.unit >= 0 ? [{ key: 'unit', label: 'واحد' }] : []),
            ...(bulkState.colMap.loc >= 0 ? [{ key: 'loc', label: 'محل' }] : []),
          ], items.slice(0, 50).map((p) => ({
            name: esc(p.name),
            sell: money(p.sell ?? 0),
            buy: money(p.buy ?? buyFromSell(p.sell ?? 0, margin)),
            stock: faNum(p.stock ?? 0),
            unit: esc(p.unit || UNITS[0]),
            loc: esc(p.loc || '—'),
          })))
        : empty('کالایی شناسایی نشد', 'نگاشت ستون «نام کالا» را بررسی کنید.', icon('upload', 28)));

      return items;
    };

    const loadRows = (rows, label) => {
      bulkState.rawRows = rows;
      bulkState.sourceLabel = label;
      const detected = detectColumnMap(rows, bulkState.cols);
      bulkState.hasHeader = detected.hasHeader;
      bulkState.colMap = detected.map;
      return renderFilePreview();
    };

    $('#bulk-file', root).addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const buf = await file.arrayBuffer();
        const head = new Uint8Array(buf.slice(0, 4));
        const isZip = head[0] === 0x50 && head[1] === 0x4b;
        if (/\.xls$/i.test(file.name) && !isZip) {
          toast('فرمت قدیمی .xls پشتیبانی نمی‌شود؛ فایل را در اکسل با فرمت .xlsx یا CSV ذخیره کنید.', 'red');
          e.target.value = '';
          return;
        }
        if (isZip || /\.xlsx$/i.test(file.name)) {
          const rows = await parseXlsx(buf);
          const items = loadRows(rows, file.name);
          toast(`فایل اکسل خوانده شد (${faNum(items.length)} کالا)`, 'green');
        } else {
          const txt = new TextDecoder('utf-8').decode(buf).replace(/^\ufeff/, '');
          textEl().value = txt;
          const items = loadRows(parseRawTable(txt), file.name);
          toast(`فایل خوانده شد (${faNum(items.length)} کالا)`, 'green');
        }
      } catch (err) {
        toast(err?.message || 'خواندن فایل ممکن نشد.', 'red');
      }
    });

    // تغییر نگاشت ستون‌ها یا تیک سطر عنوان
    root.addEventListener('change', (e) => {
      if (e.target.id === 'bulk-has-header') {
        bulkState.hasHeader = e.target.checked;
        renderFilePreview();
        return;
      }
      if (e.target.name && e.target.name.startsWith('map_')) {
        const key = e.target.name.slice(4);
        const val = Number(e.target.value);
        if (val < 0) delete bulkState.colMap[key];
        else bulkState.colMap[key] = val;
        renderFilePreview();
      }
    });

    root.addEventListener('click', (e) => {
      if (e.target.closest('#bulk-preview')) {
        const txt = textEl().value.trim();
        if (txt) loadRows(parseRawTable(txt), 'جدول پیست‌شده');
        else renderFilePreview();
        return;
      }

      if (e.target.closest('#bulk-to-list')) {
        const txt = textEl().value.trim();
        const items = txt && !bulkState.rawRows.length
          ? loadRows(parseRawTable(txt), 'جدول پیست‌شده')
          : rowsToBulkItems(bulkState.rawRows, { hasHeader: bulkState.hasHeader, map: bulkState.colMap });
        if (!items.length) { toast('داده‌ای برای انتقال به لیست وجود ندارد.', 'red'); return; }
        bulkState.listRows = items.map((p) => ({
          name: p.name || '',
          sell: p.sell ?? '',
          buy: p.buy ?? '',
          stock: p.stock ?? '',
          min: p.min ?? '',
          unit: p.unit || UNITS[0],
          loc: p.loc || '',
        }));
        toast(`${faNum(items.length)} کالا به حالت لیست منتقل شد`, 'green');
        ctx.setParams({ mode: 'list' });
        return;
      }

      if (e.target.closest('#bulk-apply')) {
        const txt = textEl().value.trim();
        const items = txt && !bulkState.rawRows.length
          ? loadRows(parseRawTable(txt), 'جدول پیست‌شده')
          : rowsToBulkItems(bulkState.rawRows, { hasHeader: bulkState.hasHeader, map: bulkState.colMap });
        const merge = $('#bulk-merge', root)?.checked !== false;
        const res = commitBulkItems(ctx, items, { merge });
        if (res) {
          bulkState.rawRows = [];
          bulkState.sourceLabel = '';
          textEl().value = '';
          toast(`${faNum(res.added)} کالای جدید و ${faNum(res.updated)} به‌روزرسانی ثبت شد`, 'green');
          ctx.go('products');
        }
      }
    });

    if (bulkState.rawRows.length) renderFilePreview();
  },
};

export const bulkHeader = BULK_HEADER;
