/**
 * views-sales.js — داشبورد، فاکتورها، کالاها و ورود گروهی کالا.
 */

import {
  CHEQUE_KINDS, INVOICE_KINDS, PAY_METHODS, PRICE_TIERS, SALES_SIGN, UNITS,
  accountBalance, canActor, cashTotal, chequesDueSoon, currentMonthKey,
  distributeShippingCost, esc, faNum, formatWhatsappUrl, invoiceBalance,
  invoicePaid, invoiceProfit, invoiceShareText, invoiceStatus, invoiceSubtotal,
  invoiceTax, invoiceTotal, isoPlusDays, isoToJalali, jalaliLong, lowStock,
  money, moneyShort, monthExpense, monthIncome, monthKeyLabel, monthSalesProfit,
  num, payable, productKardex, productPriceForTier, receivable,
  enDigits, normText, roundTo, stockValue, todayIso, toman,
  CAT_PURCHASE, CAT_PURCHASE_RETURN, CAT_SALE, CAT_SALE_RETURN,
  dayExpense, dayIncome, daySales, debounce, jalaliToIso, monthDays, sum,
} from './core.js';
import {
  $, $$, banner, card, chip, confirmDialog, dateField, download, empty, icon,
  number as numberField, openDrawer, rowActions, select, stat, table, tabs, text, textarea, toast,
} from './ui.js';
import { buildXlsx, parseXlsx } from './xlsx.js';
import { bindHardwareScanner, findProductByCode, openBarcodeScanner } from './barcode.js';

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

    const seeCost = canActor(ctx.store.actor, 'seeCost');
    const overdueInst = (state.installments || []).filter((q) => q.status !== 'پرداخت شده' && q.due && q.due < today);

    const alerts = [
      low.length ? banner(`<b>${faNum(low.length)} کالا</b> به حداقل موجودی رسیده است.`, 'orange', icon('alert'),
        '<button class="btn btn-sm" data-go="products">دیدن کالاها</button>') : '',
      soon.length ? banner(`<b>${faNum(soon.length)} چک</b> تا ۷ روز آینده سررسید می‌شود.`, 'red', icon('cheque'),
        '<button class="btn btn-sm" data-go="cheques">دیدن چک‌ها</button>') : '',
      overdueInst.length ? banner(`<b>${faNum(overdueInst.length)} قسط</b> معوق شده است.`, 'red', icon('calendar'),
        '<button class="btn btn-sm" data-go="installments">پیگیری اقساط</button>') : '',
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
            ${seeCost ? stat({ label: 'سود امروز', value: money(sales.profit), unit: 'تومان', tone: 'orange', icon: icon('report') }) : stat({ label: 'اقلام فروخته‌شده', value: faNum(sales.units), unit: 'عدد', tone: 'orange', icon: icon('box') })}
          </div>`,
        })}
      </div>
      ${seeCost ? `<div class="grid cols-4" style="margin:var(--sp-4) 0">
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
      </div>` : ''}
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

/** افزودن کالای اسکن‌شده (بارکد/SKU) به لیست ردیف‌های فاکتور یا فروش سریع */
function addScannedProductToForm(form, state, code, { isPurchase = false, tier = 'retail', onUpdated } = {}) {
  const prod = findProductByCode(state.products, code);
  if (!prod) {
    toast(`کالایی با بارکد «${code}» پیدا نشد.`, 'orange');
    return false;
  }
  const rows = $$('[data-item]', form);
  // اگر همان کالا قبلاً در ردیف‌ها هست، تعدادش را یکی اضافه کن
  const existing = rows.find((r) => normText($('[name=desc]', r)?.value) === normText(prod.name));
  if (existing) {
    const qtyEl = $('[name=qty]', existing);
    qtyEl.value = String(num(qtyEl.value) + 1);
  } else {
    const emptyRow = rows.find((r) => !$('[name=desc]', r)?.value.trim());
    const target = emptyRow || (() => {
      $('#items', form).insertAdjacentHTML('beforeend', itemRowHtml());
      const all = $$('[data-item]', form);
      return all[all.length - 1];
    })();
    $('[name=desc]', target).value = prod.name;
    $('[name=desc]', target).dataset.productId = prod.id;
    $('[name=qty]', target).value = '1';
    $('[name=price]', target).value = String(isPurchase ? num(prod.buy) : productPriceForTier(prod, tier));
  }
  toast(`«${prod.name}» اضافه شد`, 'green');
  onUpdated?.();
  return true;
}

function openInvoiceForm(ctx, invoice, options = {}) {

  const { state, store } = ctx;
  const settings = state.settings;
  const inv = invoice || {
    no: nextInvoiceNo(state), kind: options.kind || 'فروش', date: todayIso(), due: todayIso(),
    contactId: '', priceTier: 'retail', discount: 0, taxRate: 0, shippingCost: 0, openingPaid: 0, items: [{}], note: '',
  };
  const isEdit = !!invoice;
  const restock = !!options.restock;

  openDrawer({
    title: invoice ? `ویرایش ${inv.kind === 'پیش‌فاکتور' ? 'پیش‌فاکتور' : 'فاکتور'} #${faNum(inv.no)}` : (inv.kind === 'پیش‌فاکتور' ? 'پیش‌فاکتور جدید' : 'فاکتور جدید'),
    wide: true,
    submitLabel: inv.kind === 'پیش‌فاکتور' ? 'ذخیره پیش‌فاکتور' : 'ذخیره فاکتور',
    body: `
      <datalist id="product-list">${state.products.map((p) => `<option value="${esc(p.name)}"></option>`).join('')}</datalist>
      ${isEdit ? banner(restock
        ? 'موجودی ردیف‌های قبلی به انبار برگشت می‌خورد و پس از ذخیره، موجودی بر اساس ردیف‌های جدید حساب می‌شود.'
        : 'موجودی کالاها دست‌نخورده می‌ماند و پرداخت‌های ثبت‌شده حفظ می‌شود.', restock ? 'orange' : 'blue', icon('info')) + '<div style="height:var(--sp-3)"></div>' : ''}
      <div class="form-grid">
        ${select('kind', 'نوع سند', INVOICE_KINDS, inv.kind)}
        ${text('no', 'شماره', inv.no)}
        ${select('contactId', 'طرف حساب', contactOptions(state), inv.contactId, { blank: 'مشتری متفرقه' })}
        ${select('priceTier', 'سطح قیمت فروش', PRICE_TIERS, inv.priceTier || 'retail')}
        ${dateField('date', 'تاریخ', inv.date)}
        ${dateField('due', 'مهلت پرداخت / اعتبار', inv.due || inv.date)}
        ${numberField('taxRate', 'درصد مالیات', inv.taxRate ?? settings.taxRate)}
        ${numberField('discount', 'تخفیف کل (تومان)', inv.discount || '')}
      </div>
      <div class="form-grid" id="ref-box"></div>
      <div id="proforma-hint" style="display:none;margin-top:var(--sp-2)">
        ${banner('پیش‌فاکتور هیچ تغییری در موجودی انبار یا حساب بدهی نمی‌دهد؛ هر زمان مشتری تأیید کرد با یک کلیک به «فاکتور فروش» تبدیل می‌شود.', 'blue', icon('info'))}
      </div>

      <div class="cluster" style="margin:var(--sp-4) 0 var(--sp-2)">
        <h4 style="margin:0">ردیف‌های کالا</h4>
        <div class="push cluster">
          <button type="button" class="btn btn-sm" id="scan-inv-item">${icon('barcode', 16)} اسکن بارکد</button>
          <button type="button" class="btn btn-sm" id="apply-tier">اعمال سطح قیمت روی همه</button>
        </div>
      </div>
      <div class="cluster" style="margin-bottom:var(--sp-3)">
        <div style="flex:1;min-width:160px">${select('priceTier', 'سطح قیمت', PRICE_TIERS, (draft && draft.priceTier) || 'retail')}</div>
        <button type="button" class="btn btn-sm" id="q-scan-item" style="align-self:flex-end">${icon('barcode', 16)} اسکن بارکد</button>
      </div>
      <div class="line-head">
        <span>کالا</span><span>تعداد</span><span>قیمت واحد</span><span>تخفیف</span><span></span>
      </div>
      <div id="items">${(inv.items?.length ? inv.items : [{}]).map(itemRowHtml).join('')}</div>
      <button type="button" class="btn btn-sm" id="add-item">افزودن ردیف</button>

      <div class="form-grid" style="margin-top:var(--sp-3)">
        ${textarea('note', 'توضیح', inv.note || '')}
      </div>

      <div id="pay-section">
        ${isEdit
          ? banner('پرداخت‌های ثبت‌شده حفظ می‌شوند؛ برای ثبت دریافت یا پرداخت جدید از بخش «طرف حساب‌ها ← تسویه» یا «درآمد و هزینه» استفاده کنید.', 'blue', icon('info'))
          : `<h4 style="margin:var(--sp-4) 0 var(--sp-2)">پرداخت</h4>
            <div class="form-grid">
              ${select('payMethod', 'روش پرداخت', PAY_METHODS, 'نقد')}
              ${numberField('payAmount', 'مبلغ پرداختی (تومان)', '')}
            </div>
            <div class="form-grid" id="pay-extra"></div>`}
      </div>

      <div id="purchase-box" class="totals" style="margin-top:var(--sp-3);display:none">
        <label class="check"><input type="checkbox" name="addToProducts"${settings.addNewFromPurchase ? ' checked' : ''} />
          <span>کالاهای این فاکتور به لیست محصولات اضافه/به‌روز شوند</span></label>
        <div class="form-grid">
          ${numberField('markup', 'درصد سود برای قیمت فروش', settings.buyMarkup, { hint: 'قیمت فروش = بهای تمام‌شده + این درصد' })}
          ${numberField('shippingCost', 'کرایه حمل / هزینه جانبی خرید (تومان)', inv.shippingCost || '', { hint: 'به‌نسبت مبلغ روی قیمت تمام‌شده کالاها سرشکن می‌شود' })}
        </div>
        <label class="check"><input type="checkbox" name="logShippingExpense" checked />
          <span>کرایه حمل جداگانه به عنوان هزینه «حمل و نقل» در دفتر ثبت شود</span></label>
        <div id="landed-preview" class="tiny muted"></div>
      </div>

      <div class="totals" id="totals" style="margin-top:var(--sp-4)"></div>`,

    onMount(form) {
      const kindEl = $('[name=kind]', form);
      const tierEl = $('[name=priceTier]', form);
      const contactEl = $('[name=contactId]', form);
      const purchaseBox = $('#purchase-box', form);
      const paySection = $('#pay-section', form);
      const proformaHint = $('#proforma-hint', form);
      const refBox = $('#ref-box', form);

      const recalc = () => {
        const isProforma = kindEl.value === 'پیش‌فاکتور';
        const isPurchase = kindEl.value === 'خرید';
        const items = readItems(form, state);
        const draft = {
          items,
          discount: num($('[name=discount]', form).value),
          taxRate: num($('[name=taxRate]', form).value),
        };
        const subtotal = invoiceSubtotal(draft);
        const tax = invoiceTax(draft);
        const total = invoiceTotal(draft);
        const shipping = isPurchase ? num($('[name=shippingCost]', form)?.value) : 0;
        const paid = isEdit ? invoicePaid(inv, state.txns) : num($('[name=payAmount]', form)?.value);

        $('#totals', form).innerHTML = `
          <div class="line"><span>جمع ردیف‌ها</span><b class="nums">${toman(subtotal)}</b></div>
          <div class="line"><span>تخفیف کل</span><b class="nums">${toman(draft.discount)}</b></div>
          <div class="line"><span>مالیات</span><b class="nums">${toman(tax)}</b></div>
          ${shipping > 0 ? `<div class="line"><span>کرایه حمل (سرشکن روی قیمت تمام‌شده)</span><b class="nums">${toman(shipping)}</b></div>` : ''}
          <div class="line grand"><span>قابل پرداخت</span><b class="nums">${toman(total)}</b></div>
          ${isProforma ? '' : `<div class="line"><span>مانده پس از پرداخت</span><b class="nums">${toman(Math.max(0, total - paid))}</b></div>`}`;

        purchaseBox.style.display = isPurchase ? '' : 'none';
        if (paySection) paySection.style.display = isProforma ? 'none' : '';
        if (proformaHint) proformaHint.style.display = isProforma ? '' : 'none';

        const landedBox = $('#landed-preview', form);
        if (landedBox) {
          if (isPurchase && shipping > 0 && items.length) {
            const dist = distributeShippingCost(items, shipping);
            landedBox.innerHTML = 'بهای تمام‌شده هر واحد پس از کرایه: ' + dist.map((d) =>
              `<b>${esc(d.desc)}</b>: ${money(d.landedUnitCost)} ت`,
            ).join(' · ');
          } else {
            landedBox.innerHTML = '';
          }
        }
      };

      // با انتخاب مشتری، سطح قیمت پیش‌فرض همان مشتری (تک/عمده/همکار) انتخاب شود
      contactEl?.addEventListener('change', () => {
        const c = state.contacts.find((x) => x.id === contactEl.value);
        if (c?.priceTier && tierEl) tierEl.value = c.priceTier;
      });

      // پر‌کردن خودکار قیمت با انتخاب کالا (بر اساس سطح قیمت)
      form.addEventListener('input', (e) => {
        if (e.target.name === 'desc') {
          const product = state.products.find((p) => p.name === e.target.value.trim())
            || findProductByCode(state.products, e.target.value.trim());
          if (product) {
            const row = e.target.closest('[data-item]');
            if (e.target.value.trim() !== product.name) e.target.value = product.name;
            const priceEl = $('[name=price]', row);
            if (!num(priceEl.value)) {
              priceEl.value = kindEl.value === 'خرید' ? num(product.buy) : productPriceForTier(product, tierEl?.value || 'retail');
            }
          }
        }
        recalc();
      });
      form.addEventListener('change', recalc);

      $('#apply-tier', form)?.addEventListener('click', () => {
        const tier = tierEl?.value || 'retail';
        let updated = 0;
        $$('[data-item]', form).forEach((row) => {
          const desc = $('[name=desc]', row)?.value.trim();
          const prod = state.products.find((p) => normText(p.name) === normText(desc));
          if (prod) {
            $('[name=price]', row).value = String(kindEl.value === 'خرید' ? num(prod.buy) : productPriceForTier(prod, tier));
            updated += 1;
          }
        });
        recalc();
        if (updated) toast(`قیمت ${faNum(updated)} ردیف به‌روز شد`, 'green');
      });

      $('#scan-inv-item', form)?.addEventListener('click', () => {
        openBarcodeScanner({
          title: 'اسکن بارکد برای افزودن به فاکتور',
          onScan: (code) => addScannedProductToForm(form, state, code, {
            isPurchase: kindEl.value === 'خرید',
            tier: tierEl?.value || 'retail',
            onUpdated: recalc,
          }),
        });
      });

      bindHardwareScanner(form, (code) => {
        addScannedProductToForm(form, state, code, {
          isPurchase: kindEl.value === 'خرید',
          tier: tierEl?.value || 'retail',
          onUpdated: recalc,
        });
      });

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
      let items = readItems(form, state, isEdit ? (invoice.items || []) : []);
      if (!items.length) { toast('حداقل یک ردیف کالا لازم است.', 'red'); return false; }

      const isProforma = values.kind === 'پیش‌فاکتور';
      const isPurchase = values.kind === 'خرید';
      const markup = num(values.markup) || settings.buyMarkup;
      const shippingCost = isPurchase ? num(values.shippingCost) : 0;
      const method = values.payMethod || 'نقد';

      if (isPurchase && shippingCost > 0) {
        items = distributeShippingCost(items, shippingCost).map((it) => ({
          ...it,
          cost: it.landedUnitCost,
        }));
      }

      // خریدار می‌تواند از لیست طرف حساب‌ها انتخاب شود یا تازه ساخته شود
      let buyerId = values.contactId || values.creditContactId || '';
      if (!isEdit && !isProforma && method === 'اعتباری' && !buyerId && !String(values.buyerName || '').trim()) {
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

        // پیش‌فاکتور هیچ تغییری در انبار و حساب مالی نمی‌دهد
        if (!isProforma) {
          if (isEdit && restock) applyStockChange(store, state, invoice.kind, invoice.items || [], -1);

          if (isPurchase && values.addToProducts && (!isEdit || restock)) {
            items.forEach((it) => {
              const unitCost = num(it.landedUnitCost) || num(it.price);
              const existing = findProduct(state, it);
              if (existing) {
                store.put('product', {
                  ...existing,
                  buy: unitCost || num(existing.buy),
                  sell: num(existing.sell) || roundTo(unitCost * (1 + markup / 100)),
                  stock: num(existing.stock) + it.qty,
                });
              } else {
                store.put('product', {
                  name: it.desc, sku: nextSku(state.products), unit: UNITS[0], loc: '',
                  buy: unitCost, sell: roundTo(unitCost * (1 + markup / 100)), stock: it.qty, min: 1,
                });
              }
            });
          } else if (!isEdit || restock) {
            missing = applyStockChange(store, state, values.kind, items, 1);
          }
        }

        const saved = store.put('invoice', {
          id: inv.id, no: values.no || nextInvoiceNo(state), kind: values.kind,
          date: values.date || todayIso(), due: values.due || values.date,
          contactId: buyerId, priceTier: values.priceTier || 'retail',
          discount: num(values.discount), taxRate: num(values.taxRate),
          shippingCost,
          refKey: values.refKey || inv.refKey || '',
          convertedInvoiceId: inv.convertedInvoiceId || '',
          openingPaid: isEdit ? num(invoice.openingPaid) : 0, items, note: values.note,
        });

        if (isProforma) return;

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

          if (isPurchase && shippingCost > 0 && values.logShippingExpense) {
            store.put('txn', {
              date: values.date || todayIso(),
              type: 'هزینه',
              cat: 'حمل و نقل',
              amount: shippingCost,
              accountId: values.payAccountId || state.accounts[0]?.id || '',
              contactId: buyerId,
              method: method === 'اعتباری' ? 'نقد' : method,
              note: `کرایه حمل فاکتور خرید #${saved.no}`,
            });
          }

          const cashPart = method === 'چک' || method === 'اعتباری' ? 0 : paid;
          ledgerEntry(store, saved, {
            amount: total - cashPart, contactId: buyerId, method, date: values.date || todayIso(),
          });
        } else {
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
      toast(isProforma ? 'پیش‌فاکتور ذخیره شد' : 'فاکتور ذخیره شد', 'green');
      ctx.refresh();
      return true;
    },
  });
}

/** تبدیل یک‌کلیکی پیش‌فاکتور به فاکتور فروش واقعی */
async function convertProformaToSale(ctx, proforma) {
  if (!proforma || proforma.kind !== 'پیش‌فاکتور') return;
  if (proforma.convertedInvoiceId) {
    toast('این پیش‌فاکتور قبلاً به فاکتور فروش تبدیل شده است.', 'orange');
    return;
  }
  const ok = await confirmDialog({
    title: `تبدیل پیش‌فاکتور #${faNum(proforma.no || '')} به فاکتور فروش؟`,
    message: 'یک فاکتور فروش جدید صادر می‌شود، موجودی کالاها از انبار کسر می‌شود و مبلغ آن در حساب مشتری و دفتر درآمد ثبت می‌گردد.',
    confirmLabel: 'تبدیل به فاکتور فروش',
    danger: false,
  });
  if (!ok) return;

  const { state, store } = ctx;
  let sale;
  store.batch(() => {
    sale = store.put('invoice', {
      no: nextInvoiceNo(state),
      kind: 'فروش',
      date: todayIso(),
      due: todayIso(),
      contactId: proforma.contactId || '',
      priceTier: proforma.priceTier || 'retail',
      discount: num(proforma.discount),
      taxRate: num(proforma.taxRate),
      openingPaid: 0,
      items: (proforma.items || []).map((it) => ({ ...it })),
      note: `تبدیل‌شده از پیش‌فاکتور #${proforma.no || ''}${proforma.note ? ` — ${proforma.note}` : ''}`,
    });
    applyStockChange(store, state, 'فروش', sale.items, 1);
    ledgerEntry(store, sale, { amount: invoiceTotal(sale), contactId: sale.contactId, method: 'اعتباری', date: sale.date });
    store.put('invoice', { ...proforma, convertedInvoiceId: sale.id });
  });
  toast(`فاکتور فروش #${faNum(sale.no)} صادر شد`, 'green');
  ctx.refresh();
}

/** تقسیط ماندهٔ یک فاکتور فروش */
function openInstallmentPlanDrawer(ctx, inv) {
  if (!inv || inv.kind !== 'فروش') return;
  const { state, store } = ctx;
  const bal = invoiceBalance(inv, state.txns);
  if (bal <= 0) { toast('این فاکتور قبلاً کامل تسویه شده است.', 'orange'); return; }

  openDrawer({
    title: `تقسیط فاکتور #${faNum(inv.no || '')}`,
    submitLabel: 'ساخت جدول اقساط',
    body: `
      ${banner(`مانده قابل تقسیط: <b>${toman(bal)}</b> — مشتری: <b>${esc(contactName(state, inv.contactId))}</b>`, 'blue', icon('calendar'))}
      <div class="form-grid" style="margin-top:var(--sp-3)">
        ${numberField('count', 'تعداد اقساط', '4', { placeholder: 'مثلاً 4 یا 6' })}
        ${dateField('firstDue', 'سررسید اولین قسط', isoPlusDays(30))}
        ${numberField('stepDays', 'فاصله اقساط (روز)', '30')}
        ${numberField('markupPct', 'درصد کارمزد/سود اقساط (اختیاری)', '0')}
      </div>
      <div class="totals" id="inst-preview" style="margin-top:var(--sp-3)"></div>`,
    onMount(form) {
      const recalc = () => {
        const count = Math.max(1, Math.min(36, Math.round(num($('[name=count]', form).value) || 4)));
        const pct = Math.max(0, num($('[name=markupPct]', form).value));
        const grand = Math.round(bal * (1 + pct / 100));
        const each = Math.round(grand / count);
        $('#inst-preview', form).innerHTML = `
          <div class="line"><span>جمع کل با کارمزد</span><b class="nums">${toman(grand)}</b></div>
          <div class="line grand"><span>مبلغ هر قسط (${faNum(count)} قسط)</span><b class="nums">${toman(each)}</b></div>`;
      };
      form.addEventListener('input', recalc);
      recalc();
    },
    onSubmit(values) {
      const count = Math.max(1, Math.min(36, Math.round(num(values.count) || 0)));
      if (count < 1) { toast('تعداد اقساط معتبر نیست.', 'red'); return false; }
      const step = Math.max(1, Math.round(num(values.stepDays) || 30));
      const pct = Math.max(0, num(values.markupPct));
      const grand = Math.round(bal * (1 + pct / 100));
      const baseAmt = Math.floor(grand / count);
      let rem = grand - baseAmt * count;
      const firstIso = values.firstDue || isoPlusDays(30);

      const addDaysTo = (iso, d) => {
        const [y, m, day] = String(iso).split('-').map(Number);
        const dt = new Date(y, (m || 1) - 1, (day || 1) + d);
        return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
      };

      store.batch(() => {
        // حذف اقساط پرداخت‌نشده قبلی همین فاکتور در صورت تقسیط مجدد
        (state.installments || [])
          .filter((q) => q.invoiceId === inv.id && q.status !== 'پرداخت شده')
          .forEach((q) => store.remove('installment', q.id));

        for (let i = 0; i < count; i += 1) {
          const amt = baseAmt + (i === count - 1 ? rem : 0);
          store.put('installment', {
            invoiceId: inv.id,
            invoiceNo: inv.no || '',
            contactId: inv.contactId || '',
            no: i + 1,
            totalCount: count,
            due: addDaysTo(firstIso, i * step),
            amount: amt,
            status: 'در انتظار',
            paidDate: '',
            note: `قسط ${faNum(i + 1)} از ${faNum(count)} — فاکتور #${inv.no || ''}`,
          });
        }
      });
      toast(`${faNum(count)} قسط ساخته شد`, 'green');
      ctx.go('installments');
      return true;
    },
  });
}

function printInvoice(state, inv, mode = 'a4') {
  if (!inv) return;
  const s = state.settings;
  const title = inv.kind === 'پیش‌فاکتور' ? 'پیش‌فاکتور' : `فاکتور ${inv.kind}`;

  if (mode === '80mm') {
    const rows = (inv.items || []).map((it) => `<tr>
      <td>${esc(it.desc)}</td>
      <td class="nums">${faNum(it.qty)}</td>
      <td class="nums">${money(Math.max(0, num(it.qty) * num(it.price) - num(it.discount)))}</td>
    </tr>`).join('');
    document.getElementById('print-area').innerHTML = `
      <div class="print-receipt-80">
        <div class="rh">
          <h3>${esc(s.shop || 'حساب‌یار')}</h3>
          ${s.phone ? `<div>تلفن: ${faNum(esc(s.phone))}</div>` : ''}
          ${s.address ? `<div>${esc(s.address)}</div>` : ''}
        </div>
        <div class="rmeta"><span>${esc(title)} #${faNum(inv.no || '')}</span><span>${isoToJalali(inv.date)}</span></div>
        <div class="rmeta"><span>مشتری: ${esc(contactName(state, inv.contactId))}</span></div>
        <table>
          <thead><tr><th>کالا</th><th>تعداد</th><th>مبلغ</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
        ${inv.discount ? `<div class="rsum"><span>تخفیف</span><span class="nums">${toman(inv.discount)}</span></div>` : ''}
        ${inv.taxRate ? `<div class="rsum"><span>مالیات</span><span class="nums">${toman(invoiceTax(inv))}</span></div>` : ''}
        <div class="rsum grand"><span>جمع کل</span><span class="nums">${toman(invoiceTotal(inv))}</span></div>
        ${inv.kind !== 'پیش‌فاکتور' ? `<div class="rsum"><span>پرداخت‌شده</span><span class="nums">${toman(invoicePaid(inv, state.txns))}</span></div>
        <div class="rsum"><span>مانده</span><span class="nums">${toman(invoiceBalance(inv, state.txns))}</span></div>` : ''}
        <div class="rf">از خرید شما سپاسگزاریم 🌿</div>
      </div>`;
    window.print();
    return;
  }

  const rows = (inv.items || []).map((it, i) => `<tr>
    <td>${faNum(i + 1)}</td><td>${esc(it.desc)}</td><td>${faNum(it.qty)}</td>
    <td>${money(it.price)}</td><td>${money(it.discount)}</td>
    <td>${money(Math.max(0, num(it.qty) * num(it.price) - num(it.discount)))}</td></tr>`).join('');

  document.getElementById('print-area').innerHTML = `
    <div class="print-doc">
      <div class="ph">
        <div><h2>${esc(s.shop || 'فاکتور')}</h2>
          <div>${esc(s.address || '')}</div><div>${esc(s.phone || '')}</div></div>
        <div style="text-align:left">
          <div><b>${esc(title)}</b></div>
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
          ${inv.kind !== 'پیش‌فاکتور' ? `<tr><td>پرداخت شده</td><td>${toman(invoicePaid(inv, state.txns))}</td></tr>
          <tr><td>مانده</td><td>${toman(invoiceBalance(inv, state.txns))}</td></tr>` : ''}
        </table>
      </div>
    </div>`;
  window.print();
}

/** کشوی چاپ (A4 و فیش ۸۰mm) و ارسال به واتساپ / تلگرام / پیامک */
function openSharePrintDrawer(ctx, inv) {
  if (!inv) return;
  const { state } = ctx;
  const contact = state.contacts.find((c) => c.id === inv.contactId);
  const textBody = invoiceShareText(state, inv);
  const waUrl = formatWhatsappUrl(contact?.phone || '', textBody);

  openDrawer({
    title: `چاپ و ارسال ${inv.kind === 'پیش‌فاکتور' ? 'پیش‌فاکتور' : 'فاکتور'} #${faNum(inv.no || '')}`,
    body: `
      <div class="cluster" style="margin-bottom:var(--sp-4)">
        <button type="button" class="btn btn-primary" data-do-print="a4">${icon('print', 16)} چاپ رسمی A4</button>
        <button type="button" class="btn" data-do-print="80mm">${icon('receipt', 16)} چاپ فیش حرارتی ۸۰mm</button>
        <a class="btn" href="${esc(waUrl)}" target="_blank" rel="noopener" style="color:var(--green)">${icon('share', 16)} ارسال در واتساپ</a>
        <button type="button" class="btn" data-do-copy>کپی متن برای تلگرام / پیامک</button>
      </div>
      <div class="field">
        <label class="lbl">پیش‌نمایش متن ارسالی</label>
        <textarea rows="10" readonly style="font-size:.86rem;line-height:1.7">${esc(textBody)}</textarea>
      </div>`,
    onMount(form, api2) {
      form.addEventListener('click', async (e) => {
        const pr = e.target.closest('[data-do-print]');
        if (pr) { api2.close(); printInvoice(state, inv, pr.dataset.doPrint); return; }
        if (e.target.closest('[data-do-copy]')) {
          try { await navigator.clipboard.writeText(textBody); toast('متن فاکتور کپی شد', 'green'); }
          catch { toast('کپی ممکن نشد', 'red'); }
        }
      });
    },
  });
}

export const invoices = {
  title: 'فاکتورها و پیش‌فاکتورها',
  subtitle: () => 'فاکتور فروش، پیش‌فاکتور، خرید، مرجوعی، چاپ فیش ۸۰mm و تقسیط',
  actions: () => `
    <button class="btn" data-new-proforma>پیش‌فاکتور جدید</button>
    <button class="btn btn-primary" data-new-invoice>فاکتور جدید</button>`,
  openForm: openInvoiceForm,

  render(ctx) {
    const { state, query } = ctx;
    const seeCost = canActor(ctx.store.actor, 'seeCost');
    const canDel = canActor(ctx.store.actor, 'deleteInvoice');
    const kind = ctx.params.kind || 'همه';
    const list = state.invoices
      .filter((i) => kind === 'همه' || i.kind === kind)
      .filter((i) => !query || normText(`${i.no || ''} ${contactName(state, i.contactId)} ${i.note || ''}`).includes(normText(query)))
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));

    const rows = list.map((inv) => {
      const st = invoiceStatus(inv, state.txns);
      const isProforma = inv.kind === 'پیش‌فاکتور';
      const bal = isProforma ? 0 : invoiceBalance(inv, state.txns);
      return {
        _id: inv.id,
        no: `<span class="nums">#${faNum(inv.no || '')}</span>${inv.refKey ? `<div class="tiny muted">${esc(refLabel(state, inv.refKey))}</div>` : ''}`,
        kind: chip(inv.kind, inv.kind === 'فروش' ? 'green' : inv.kind === 'پیش‌فاکتور' ? 'blue' : inv.kind === 'خرید' ? 'blue' : 'orange'),
        party: esc(contactName(state, inv.contactId)),
        date: isoToJalali(inv.date),
        total: money(invoiceTotal(inv)),
        balance: isProforma ? '<span class="muted">—</span>' : money(bal),
        status: chip(st.label, st.tone === 'neutral' ? '' : st.tone),
        actions: rowActions([
          ...(isProforma && !inv.convertedInvoiceId ? [{ icon: icon('check'), title: 'تبدیل به فاکتور فروش', attrs: `data-convert-proforma="${inv.id}"` }] : []),
          ...(inv.kind === 'فروش' && bal > 0 ? [{ icon: icon('calendar'), title: 'تقسیط مانده فاکتور', attrs: `data-installment="${inv.id}"` }] : []),
          { icon: icon('share'), title: 'چاپ (A4 / فیش ۸۰mm) و ارسال واتساپ', attrs: `data-share="${inv.id}"` },
          { icon: icon('edit'), title: 'ویرایش', attrs: `data-edit="${inv.id}"` },
          ...(canDel ? [{ icon: icon('trash'), title: 'حذف', attrs: `data-del="${inv.id}"`, danger: true }] : []),
        ]),
      };
    });

    const totalSales = list.filter((i) => SALES_SIGN[i.kind]).reduce((a, i) => a + SALES_SIGN[i.kind] * invoiceTotal(i), 0);
    const totalProfit = list.filter((i) => SALES_SIGN[i.kind]).reduce((a, i) => a + SALES_SIGN[i.kind] * invoiceProfit(i, state.products), 0);

    return `
      <div class="grid ${seeCost ? 'cols-3' : 'cols-2'}" style="margin-bottom:var(--sp-4)">
        ${stat({ label: 'تعداد سند', value: faNum(list.length) })}
        ${stat({ label: 'جمع فروش نمایش داده‌شده', value: moneyShort(totalSales), unit: 'تومان', tone: 'green' })}
        ${seeCost ? stat({ label: 'سود ناخالص', value: moneyShort(totalProfit), unit: 'تومان', tone: 'orange' }) : ''}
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
        ], rows, { emptyState: empty('فاکتوری یافت نشد', 'فیلتر را تغییر دهید یا فاکتور / پیش‌فاکتور جدید بسازید.', icon('invoice', 28), '<button class="btn btn-primary btn-sm" data-new-invoice>فاکتور جدید</button>') }),
      })}`;
  },

  mount(root, ctx) {
    root.addEventListener('click', async (e) => {
      if (e.target.closest('[data-new-proforma]')) return openInvoiceForm(ctx, null, { kind: 'پیش‌فاکتور' });
      const filter = e.target.closest('[data-filter]');
      if (filter) return ctx.setParams({ kind: filter.dataset.filter });
      const conv = e.target.closest('[data-convert-proforma]');
      if (conv) return convertProformaToSale(ctx, ctx.state.invoices.find((i) => i.id === conv.dataset.convertProforma));
      const inst = e.target.closest('[data-installment]');
      if (inst) return openInstallmentPlanDrawer(ctx, ctx.state.invoices.find((i) => i.id === inst.dataset.installment));
      const share = e.target.closest('[data-share]');
      if (share) return openSharePrintDrawer(ctx, ctx.state.invoices.find((i) => i.id === share.dataset.share));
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
  const seeCost = canActor(store.actor, 'seeCost');
  const p = product || { name: '', sku: '', barcode: '', unit: UNITS[0], loc: '', buy: '', sell: '', sellWholesale: '', sellPartner: '', stock: 0, min: 1 };

  openDrawer({
    title: product ? 'ویرایش کالا' : 'کالای جدید',
    body: `<div class="form-grid">
      ${text('name', 'نام کالا', p.name, { span: true })}
      <div class="field">
        <label class="lbl">بارکد کالا (اختیاری)</label>
        <div class="cluster" style="flex-wrap:nowrap">
          <input name="barcode" class="ltr" style="flex:1" value="${esc(p.barcode || '')}" placeholder="اسکن یا تایپ بارکد" />
          <button type="button" class="btn btn-sm" id="p-scan-bc" title="اسکن بارکد با دوربین">${icon('barcode', 16)}</button>
        </div>
      </div>
      ${select('unit', 'واحد', UNITS, p.unit)}
      ${numberField('sell', 'قیمت فروش تک (تومان)', p.sell)}
      ${seeCost ? numberField('buy', 'قیمت خرید (تومان)', p.buy, { hint: `خالی بماند: ${faNum(state.settings.autoMargin)}٪ کمتر از قیمت فروش` }) : ''}
      ${numberField('sellWholesale', 'قیمت عمده (اختیاری)', p.sellWholesale || '')}
      ${numberField('sellPartner', 'قیمت همکار (اختیاری)', p.sellPartner || '')}
      ${numberField('stock', 'موجودی', p.stock)}
      ${numberField('min', 'حداقل موجودی', p.min)}
      ${text('loc', 'محل نگهداری', p.loc, { span: true })}
      <p class="small muted" style="grid-column:1/-1">کد کالا خودکار ساخته می‌شود${p.sku ? ` — کد این کالا: ${esc(p.sku)}` : ''}</p>
    </div>`,
    onMount(form) {
      const buyEl = $('[name=buy]', form);
      const sellEl = $('[name=sell]', form);
      const bcEl = $('[name=barcode]', form);
      sellEl?.addEventListener('input', () => {
        if (buyEl && !num(buyEl.value)) buyEl.placeholder = String(buyFromSell(sellEl.value, state.settings.autoMargin));
      });
      $('#p-scan-bc', form)?.addEventListener('click', () => {
        openBarcodeScanner({
          title: 'اسکن بارکد کالا',
          onScan: (code) => { if (bcEl) bcEl.value = code; toast('بارکد ثبت شد', 'green'); },
        });
      });
    },
    onSubmit(values) {
      if (!values.name) { toast('نام کالا الزامی است.', 'red'); return false; }
      const sell = num(values.sell);
      const buy = seeCost ? (num(values.buy) || buyFromSell(sell, state.settings.autoMargin)) : num(p.buy);
      const sku = p.sku || nextSku(state.products);
      store.put('product', {
        ...(product || {}),
        id: p.id,
        ...values,
        barcode: enDigits(values.barcode || '').trim(),
        sku,
        buy,
        sell,
        sellWholesale: num(values.sellWholesale),
        sellPartner: num(values.sellPartner),
        stock: num(values.stock),
        min: num(values.min),
      });
      toast('کالا ذخیره شد', 'green');
      ctx.refresh();
      return true;
    },
  });
}

/** کاردکس (تاریخچه کامل ورود، خروج و تعدیل انبار) یک کالا */
function productKardexDrawer(ctx, product) {
  if (!product) return;
  const seeCost = canActor(ctx.store.actor, 'seeCost');
  const k = productKardex(ctx.state, product.id);

  openDrawer({
    title: `کاردکس کالا — ${product.name}`,
    wide: true,
    extraActions: `<button type="button" class="btn btn-sm" data-kardex-adj>ثبت تعدیل / ضایعات</button>`,
    body: `
      <div class="grid cols-4" style="margin-bottom:var(--sp-4)">
        ${stat({ label: 'موجودی فعلی', value: faNum(num(product.stock)), unit: product.unit || 'عدد', tone: 'blue' })}
        ${stat({ label: 'کل ورود', value: `+${faNum(k.totalIn)}`, unit: product.unit || 'عدد', tone: 'green' })}
        ${stat({ label: 'کل خروج', value: `−${faNum(k.totalOut)}`, unit: product.unit || 'عدد', tone: 'red' })}
        ${seeCost
          ? stat({ label: 'سود کل این کالا', value: moneyShort(k.totalProfit), unit: 'تومان', tone: k.totalProfit >= 0 ? 'green' : 'red', hint: `فروش: ${moneyShort(k.totalSales)}` })
          : stat({ label: 'جمع فروش', value: moneyShort(k.totalSales), unit: 'تومان', tone: 'green' })}
      </div>
      ${k.openingStock !== 0 ? `<p class="small muted" style="margin-bottom:var(--sp-3)">موجودی اولیهٔ پایه پیش از اسناد ثبت‌شده: <b>${faNum(k.openingStock)} ${esc(product.unit || '')}</b></p>` : ''}
      ${table([
        { key: 'date', label: 'تاریخ' },
        { key: 'kind', label: 'نوع حرکت' },
        { key: 'party', label: 'طرف حساب / منبع' },
        { key: 'delta', label: 'ورود / خروج', num: true },
        { key: 'balance', label: 'مانده', num: true },
        { key: 'price', label: 'فی', num: true },
      ], k.moves.map((m) => ({
        date: isoToJalali(m.date),
        kind: `${chip(m.kind, m.delta > 0 ? 'green' : 'red')} <span class="tiny muted">${esc(m.ref)}</span>`,
        party: `${esc(m.party)}${m.note ? `<div class="tiny muted">${esc(m.note)}</div>` : ''}`,
        delta: `<b class="nums" style="color:${m.delta > 0 ? 'var(--green)' : 'var(--red)'}">${m.delta > 0 ? '+' : ''}${faNum(m.delta)}</b>`,
        balance: `<b class="nums">${faNum(m.balance)}</b>`,
        price: money(m.price),
      })), { emptyState: empty('هنوز گردشی برای این کالا ثبت نشده', 'با صدور فاکتور خرید/فروش یا انبارگردانی، تاریخچه اینجا ثبت می‌شود.', icon('history', 28)) })}
    `,
    onMount(form, api2) {
      form.closest('.drawer')?.addEventListener('click', (e) => {
        if (!e.target.closest('[data-kardex-adj]')) return;
        api2.close();
        openDrawer({
          title: `تعدیل موجودی «${product.name}»`,
          submitLabel: 'ثبت تعدیل',
          body: `<div class="form-grid">
            ${select('reason', 'علت تغییر موجودی', ['انبارگردانی', 'ضایعات / خرابی', 'ورود دستی', 'خروج دستی'], 'انبارگردانی')}
            ${dateField('date', 'تاریخ', todayIso())}
            ${numberField('counted', `موجودی واقعی جدید (فعلی: ${faNum(num(product.stock))})`, num(product.stock))}
            ${textarea('note', 'توضیح', '')}
          </div>`,
          onSubmit(vals) {
            const nextStock = num(vals.counted);
            const delta = nextStock - num(product.stock);
            if (delta === 0) { toast('موجودی تغییری نکرد.', 'orange'); return false; }
            ctx.store.batch(() => {
              ctx.store.put('product', { ...product, stock: nextStock });
              ctx.store.put('adjust', {
                productId: product.id,
                productName: product.name,
                date: vals.date || todayIso(),
                reason: vals.reason || 'انبارگردانی',
                before: num(product.stock),
                after: nextStock,
                delta,
                unitCost: num(product.buy),
                note: vals.note || '',
              });
            });
            toast('موجودی و کاردکس کالا به‌روز شد', 'green');
            ctx.refresh();
            return true;
          },
        });
      });
    },
  });
}

/** انبارگردانی گروهی: وارد کردن موجودی واقعی شمارش‌شده و ثبت خودکار سند تعدیل */
function stocktakeDrawer(ctx) {
  const { state, store } = ctx;
  const list = state.products.slice().sort((a, b) => String(a.name).localeCompare(String(b.name), 'fa'));
  if (!list.length) { toast('ابتدا کالاها را ثبت کنید.', 'orange'); return; }

  openDrawer({
    title: 'انبارگردانی و تطبیق موجودی فیزیکی',
    wide: true,
    submitLabel: 'ثبت نهایی اختلاف‌ها',
    body: `
      ${banner('موجودی شمارش‌شدهٔ هر کالا را وارد کنید؛ برای کالاهایی که اختلاف دارند سند «انبارگردانی» در کاردکس ثبت و موجودی اصلاح می‌شود.', 'blue', icon('box'))}
      <div class="field" style="margin:var(--sp-3) 0">
        <input id="st-search" type="search" placeholder="جست‌وجوی کالا در لیست انبارگردانی…" />
      </div>
      <div class="table-wrap" style="max-height:54dvh;overflow:auto">
        <table class="data">
          <thead><tr><th>کالا</th><th class="num">موجودی سیستم</th><th class="num">شمارش واقعی</th><th class="num">اختلاف</th></tr></thead>
          <tbody id="st-body">
            ${list.map((p) => `<tr data-st-row="${p.id}" data-st-name="${esc(normText(`${p.name} ${p.sku || ''} ${p.barcode || ''}`))}">
              <td><b>${esc(p.name)}</b><div class="tiny muted">${esc(p.sku || '')}</div></td>
              <td class="num nums">${faNum(num(p.stock))} ${esc(p.unit || '')}</td>
              <td class="num"><input class="nums" style="width:110px;text-align:center" inputmode="decimal" data-st-in="${p.id}" data-cur="${num(p.stock)}" data-buy="${num(p.buy)}" value="${num(p.stock)}" /></td>
              <td class="num nums" data-st-diff="${p.id}"><span class="muted">۰</span></td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
      <div class="totals" id="st-summary" style="margin-top:var(--sp-3)"></div>`,
    onMount(form) {
      const recalc = () => {
        let changed = 0;
        let valDiff = 0;
        $$('[data-st-in]', form).forEach((el) => {
          const cur = num(el.dataset.cur);
          const next = num(el.value);
          const diff = next - cur;
          const cell = $(`[data-st-diff="${el.dataset.stIn}"]`, form);
          if (diff !== 0) {
            changed += 1;
            valDiff += diff * num(el.dataset.buy);
            if (cell) cell.innerHTML = `<b style="color:${diff > 0 ? 'var(--green)' : 'var(--red)'}">${diff > 0 ? '+' : ''}${faNum(diff)}</b>`;
          } else if (cell) {
            cell.innerHTML = '<span class="muted">۰</span>';
          }
        });
        $('#st-summary', form).innerHTML = `
          <div class="line"><span>تعداد کالاهای دارای اختلاف</span><b class="nums">${faNum(changed)} کالا</b></div>
          <div class="line grand"><span>ارزش ریالی/تومانی اختلاف (به قیمت خرید)</span><b class="nums" style="color:${valDiff >= 0 ? 'var(--green)' : 'var(--red)'}">${valDiff > 0 ? '+' : ''}${toman(valDiff)}</b></div>`;
      };
      form.addEventListener('input', (e) => {
        if (e.target.id === 'st-search') {
          const q = normText(e.target.value);
          $$('[data-st-row]', form).forEach((tr) => {
            tr.style.display = !q || tr.dataset.stName.includes(q) ? '' : 'none';
          });
          return;
        }
        recalc();
      });
      recalc();
    },
    onSubmit(_vals, { form }) {
      const changes = [];
      $$('[data-st-in]', form).forEach((el) => {
        const cur = num(el.dataset.cur);
        const next = num(el.value);
        if (next !== cur) changes.push({ id: el.dataset.stIn, cur, next, delta: next - cur });
      });
      if (!changes.length) { toast('هیچ اختلافی برای ثبت وجود ندارد.', 'orange'); return false; }

      const today = todayIso();
      store.batch(() => {
        changes.forEach((ch) => {
          const prod = state.products.find((p) => p.id === ch.id);
          if (!prod) return;
          store.put('product', { ...prod, stock: ch.next });
          store.put('adjust', {
            productId: prod.id,
            productName: prod.name,
            date: today,
            reason: 'انبارگردانی',
            before: ch.cur,
            after: ch.next,
            delta: ch.delta,
            unitCost: num(prod.buy),
            note: `انبارگردانی ${isoToJalali(today)}`,
          });
        });
      });
      toast(`موجودی ${faNum(changes.length)} کالا اصلاح و در کاردکس ثبت شد`, 'green');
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
      <div class="cluster" style="margin-bottom:var(--sp-3)">
        <div style="flex:1;min-width:160px">${select('priceTier', 'سطح قیمت', PRICE_TIERS, (draft && draft.priceTier) || 'retail')}</div>
        <button type="button" class="btn btn-sm" id="q-scan-item" style="align-self:flex-end">${icon('barcode', 16)} اسکن بارکد</button>
      </div>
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
          const prod = state.products.find((p) => normText(p.name) === normText(e.target.value))
            || findProductByCode(state.products, e.target.value);
          if (prod) {
            if (e.target.value.trim() !== prod.name) e.target.value = prod.name;
            const tier = $('[name=priceTier]', form)?.value || 'retail';
            const priceEl = $('[name=price]', e.target.closest('[data-item]'));
            if (!num(priceEl.value)) priceEl.value = productPriceForTier(prod, tier);
          }
        }
        recalc();
        saveDraft();
      });
      form.addEventListener('change', (e) => {
        if (e.target.name === 'contactId') {
          const c = state.contacts.find((x) => x.id === e.target.value);
          const tierEl = $('[name=priceTier]', form);
          if (c?.priceTier && tierEl) tierEl.value = c.priceTier;
        }
        recalc();
        saveDraft();
      });

      $('#q-scan-item', form)?.addEventListener('click', () => {
        openBarcodeScanner({
          title: 'اسکن بارکد در فروش سریع',
          onScan: (code) => addScannedProductToForm(form, state, code, {
            tier: $('[name=priceTier]', form)?.value || 'retail',
            onUpdated: () => { recalc(); saveDraft(); },
          }),
        });
      });

      bindHardwareScanner(form, (code) => {
        addScannedProductToForm(form, state, code, {
          tier: $('[name=priceTier]', form)?.value || 'retail',
          onUpdated: () => { recalc(); saveDraft(); },
        });
      });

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
  subtitle: () => 'لیست کامل محصولات، چندنرخی (تک/عمده/همکار)، بارکد، کاردکس و انبارگردانی',
  actions: (ctx) => {
    const canStock = canActor(ctx?.store?.actor, 'manageStock');
    return `
      <button class="btn" data-scan-prod>${icon('barcode', 16)} اسکن بارکد</button>
      <button class="btn btn-primary" data-quick>فروش سریع</button>
      ${canStock ? `<button class="btn" data-stocktake>انبارگردانی</button>
      <button class="btn" data-go="bulk">ورود گروهی (اکسل)</button>
      <button class="btn" data-bump>افزایش گروهی قیمت</button>
      <button class="btn btn-primary" data-new>کالای جدید</button>` : ''}`;
  },

  render(ctx) {
    const { state, query } = ctx;
    const seeCost = canActor(ctx.store.actor, 'seeCost');
    const canStock = canActor(ctx.store.actor, 'manageStock');
    const view = ctx.params.f || 'all';
    const isOut = (p) => num(p.stock) <= 0;
    const isLow = (p) => num(p.stock) <= num(p.min);
    const list = state.products
      .filter((p) => !query || normText(`${p.name || ''} ${p.sku || ''} ${p.barcode || ''}`).includes(normText(query)))
      .filter((p) => (view === 'out' ? isOut(p) : view === 'low' ? isLow(p) : true))
      .sort((a, b) => String(a.name).localeCompare(String(b.name), 'fa'));

    const rows = list.map((p) => {
      const out = num(p.stock) <= 0;
      const low = !out && num(p.stock) <= num(p.min);
      const tiers = [
        num(p.sellWholesale) > 0 ? `عمده: ${money(p.sellWholesale)}` : '',
        num(p.sellPartner) > 0 ? `همکار: ${money(p.sellPartner)}` : '',
      ].filter(Boolean).join(' · ');
      return {
        _id: p.id,
        name: `<b>${esc(p.name)}</b><div class="tiny muted">${esc(p.sku || '')}${p.barcode ? ` · بارکد ${esc(p.barcode)}` : ''}</div>`,
        buy: money(p.buy),
        sell: `<b class="nums">${money(p.sell)}</b>${tiers ? `<div class="tiny muted nums">${tiers}</div>` : ''}`,
        stock: `${faNum(num(p.stock))} ${esc(p.unit || '')} ${out ? chip('تمام شده', 'red') : low ? chip('کم', 'orange') : ''}`,
        actions: rowActions([
          { icon: icon('invoice'), title: 'فروش سریع', attrs: `data-sell="${p.id}"` },
          { icon: icon('history'), title: 'کاردکس و گردش کالا', attrs: `data-kardex="${p.id}"` },
          ...(canStock ? [
            { icon: icon('edit'), title: 'ویرایش', attrs: `data-edit="${p.id}"` },
            { icon: icon('trash'), title: 'حذف', attrs: `data-del="${p.id}"`, danger: true },
          ] : []),
        ]),
      };
    });

    const outList = state.products.filter(isOut);
    const cols = [
      { key: 'name', label: 'کالا' },
      { key: 'sell', label: 'فروش (تک / عمده)', num: true },
      ...(seeCost ? [{ key: 'buy', label: 'خرید', num: true }] : []),
      { key: 'stock', label: 'موجودی', num: true },
      { key: 'actions', label: '' },
    ];

    return `
      <div class="grid ${seeCost ? 'cols-4' : 'cols-3'}" style="margin-bottom:var(--sp-4)">
        ${stat({ label: 'تعداد کالا', value: faNum(state.products.length) })}
        ${seeCost ? stat({ label: 'ارزش انبار (قیمت خرید)', value: moneyShort(stockValue(state)), unit: 'تومان', tone: 'blue' }) : ''}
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
        body: table(cols, rows, { emptyState: empty('کالایی ثبت نشده', 'می‌توانید تکی یا گروهی (اکسل) کالا وارد کنید.', icon('box', 28), '<button class="btn btn-primary btn-sm" data-new>کالای جدید</button> <button class="btn btn-sm" data-go="bulk">ورود گروهی</button>') }),
      })}`;
  },

  mount(root, ctx) {
    root.addEventListener('click', async (e) => {
      if (e.target.closest('[data-new]')) return productForm(ctx);
      if (e.target.closest('[data-bump]')) return priceBumpForm(ctx);
      if (e.target.closest('[data-quick]')) return quickSaleForm(ctx);
      if (e.target.closest('[data-stocktake]')) return stocktakeDrawer(ctx);
      if (e.target.closest('[data-scan-prod]')) {
        openBarcodeScanner({
          title: 'جست‌وجو یا ثبت کالا با بارکد',
          onScan: (code) => {
            const hit = findProductByCode(ctx.state.products, code);
            if (hit) productKardexDrawer(ctx, hit);
            else {
              toast(`کالایی با بارکد «${code}» نبود؛ فرم ثبت کالای جدید باز شد.`, 'blue');
              productForm(ctx, { name: '', sku: '', barcode: code, unit: UNITS[0], loc: '', buy: '', sell: '', stock: 0, min: 1 });
            }
          },
        });
        return undefined;
      }
      const tab = e.target.closest('[data-f]');
      if (tab) return ctx.setParams({ f: tab.dataset.f });
      const sell = e.target.closest('[data-sell]');
      if (sell) return quickSaleForm(ctx, ctx.state.products.find((p) => p.id === sell.dataset.sell));
      const kardex = e.target.closest('[data-kardex]');
      if (kardex) return productKardexDrawer(ctx, ctx.state.products.find((p) => p.id === kardex.dataset.kardex));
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
  { key: 'sellWholesale', label: 'قیمت عمده', required: false, numeric: true, placeholder: 'اختیاری' },
  { key: 'sellPartner', label: 'قیمت همکار', required: false, numeric: true, placeholder: 'اختیاری' },
  { key: 'buy', label: 'قیمت خرید', required: false, numeric: true, placeholder: 'خالی = خودکار' },
  { key: 'stock', label: 'موجودی', required: false, numeric: true, placeholder: '۰' },
  { key: 'min', label: 'حداقل موجودی', required: false, numeric: true, placeholder: '۱' },
  { key: 'barcode', label: 'بارکد', required: false, numeric: false, placeholder: 'اختیاری' },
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
      const allowed = new Set(BULK_FIELDS.map((f) => f.key));
      const ordered = saved.filter((k, i) => allowed.has(k) && saved.indexOf(k) === i);
      if (!ordered.includes('name')) ordered.unshift('name');
      return ordered.length ? ordered : [...DEFAULT_BULK_COLS];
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

const INITIAL_SHEET_ROWS = 15;
const emptyBulkRow = () => ({ name: '', sell: '', buy: '', stock: '', min: '', unit: UNITS[0], loc: '' });
const makeEmptyRows = (n = INITIAL_SHEET_ROWS) => Array.from({ length: n }, () => emptyBulkRow());
const colLetter = (i) => String.fromCharCode(65 + (i % 26));

/* وضعیت ماندگار شیت اکسل داخل سایت (با تغییر ستون‌ها داده‌های تایپ‌شده حفظ می‌شوند) */
const bulkState = {
  cols: readBulkCols(),
  spaceMode: readSpaceMode(),
  rows: makeEmptyRows(INITIAL_SHEET_ROWS),
  pendingFile: null, // { label, rawRows, hasHeader, colMap } هنگام باز کردن فایل اکسل با امکان تنظیم ستون‌ها
};

const activeBulkFields = () => bulkState.cols
  .map((k) => BULK_FIELDS.find((f) => f.key === k))
  .filter(Boolean);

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

function sheetRowHtml(row, rowIdx, fields, margin) {
  const autoBuyHint = !row.buy && num(row.sell) > 0
    ? `خودکار: ${money(buyFromSell(row.sell, margin))}`
    : '';
  const hasData = Boolean(String(row.name || '').trim());

  const tds = fields.map((f, colIdx) => {
    const val = row[f.key] ?? '';
    if (f.isUnit) {
      return `<td class="xl-td" data-col="${colIdx}" data-key="${f.key}">
        <select class="xl-input" data-r="${rowIdx}" data-c="${colIdx}" data-field="${f.key}" aria-label="${esc(f.label)} ردیف ${rowIdx + 1}">
          ${UNITS.map((u) => `<option value="${esc(u)}"${u === (val || UNITS[0]) ? ' selected' : ''}>${esc(u)}</option>`).join('')}
        </select>
      </td>`;
    }
    const ph = f.key === 'buy' && autoBuyHint ? autoBuyHint : (rowIdx === 0 ? f.placeholder : '');
    return `<td class="xl-td${f.numeric ? ' is-num' : ''}" data-col="${colIdx}" data-key="${f.key}">
      <input class="xl-input${f.numeric ? ' nums' : ''}" data-r="${rowIdx}" data-c="${colIdx}" data-field="${f.key}"${f.numeric ? ' inputmode="decimal"' : ''} enterkeyhint="next" value="${esc(val)}" placeholder="${esc(ph)}" autocomplete="off" spellcheck="false" aria-label="${esc(f.label)} ردیف ${rowIdx + 1}" />
    </td>`;
  }).join('');

  return `<tr class="xl-tr${hasData ? ' has-data' : ''}" data-row="${rowIdx}">
    <th class="xl-rh nums" scope="row">
      <span class="xl-rnum">${faNum(rowIdx + 1)}</span>
      <button type="button" class="xl-rdel" data-del-row="${rowIdx}" title="حذف ردیف" aria-label="حذف ردیف">×</button>
    </th>
    ${tds}
  </tr>`;
}

function sheetSummary(rows, cols) {
  const valid = rows.filter((r) => String(r.name || '').trim());
  const totalUnits = cols.includes('stock')
    ? valid.reduce((a, r) => a + num(r.stock), 0)
    : 0;
  const totalValue = cols.includes('sell')
    ? valid.reduce((a, r) => a + num(r.sell) * (cols.includes('stock') && cellNum(r.stock) !== undefined ? Math.max(0, num(r.stock)) : 1), 0)
    : 0;
  return { count: valid.length, totalUnits, totalValue };
}

function mappingBarHtml(pf) {
  if (!pf || !pf.rawRows?.length) return '';
  const colCount = Math.max(...pf.rawRows.slice(0, 10).map((r) => r.length), 1);
  const headerRow = pf.rawRows[0] || [];
  const colOptions = [
    { v: '-1', t: '— نادیده بگیر —' },
    ...Array.from({ length: colCount }, (_, i) => ({
      v: String(i),
      t: `ستون ${colLetter(i)}${pf.hasHeader && headerRow[i] ? ` (${headerRow[i]})` : ''}`,
    })),
  ];

  return `<div class="xl-map-bar">
    <div class="cluster" style="margin-bottom:var(--sp-2)">
      <span class="small">فایل بارگذاری‌شده: <b>${esc(pf.label)}</b> (${faNum(pf.rawRows.length)} سطر) — در صورت نیاز ستون‌ها را تنظیم و اعمال کنید:</span>
      <label class="check push" style="min-height:0;font-size:.82rem">
        <input type="checkbox" id="xl-has-header"${pf.hasHeader ? ' checked' : ''} />
        <span>سطر اول عنوان است</span>
      </label>
      <button type="button" class="btn btn-sm btn-primary" id="xl-apply-map">اعمال در جدول</button>
      <button type="button" class="btn btn-sm btn-ghost" id="xl-close-map">بستن</button>
    </div>
    <div class="xl-map-grid">
      ${BULK_FIELDS.map((f) => select(
        `map_${f.key}`, f.label, colOptions,
        pf.colMap[f.key] !== undefined ? String(pf.colMap[f.key]) : '-1',
      )).join('')}
    </div>
  </div>`;
}

export const bulk = {
  title: 'ورود گروهی کالا (صفحه اکسل)',
  subtitle: () => 'جدول اکسل مستقیم روی سایت با ستون‌های دلخواه، حرکت با اسپیس و پشتیبانی از فایل .xlsx',
  actions: () => `
    <input type="file" id="xl-file-input" class="is-hidden" accept=".xlsx,.csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" />
    <button type="button" class="btn" data-xl-open>${icon('upload', 16)} باز کردن فایل اکسل / CSV</button>
    <button type="button" class="btn" data-xl-export>${icon('download', 16)} خروجی / نمونه اکسل (.xlsx)</button>`,

  render(ctx) {
    const margin = num(ctx.state.settings.autoMargin);
    const fields = activeBulkFields();
    const summary = sheetSummary(bulkState.rows, bulkState.cols);

    return `
      <div class="xl-shell">
        <div class="xl-ribbon">
          <div class="xl-ribbon-row">
            <div class="bulk-cols" role="group" aria-label="ستون‌های قابل تعیین جدول اکسل">
              <span class="small muted">ستون‌های جدول:</span>
              ${BULK_FIELDS.map((f) => `
                <label class="bulk-col-toggle${bulkState.cols.includes(f.key) ? ' is-on' : ''}">
                  <input type="checkbox" data-toggle-col="${f.key}"${bulkState.cols.includes(f.key) ? ' checked' : ''}${f.required ? ' disabled' : ''} />
                  <span>${esc(f.label)}</span>
                </label>`).join('')}
            </div>
          </div>

          <div class="xl-ribbon-row xl-tools">
            <div class="xl-seg" role="group" aria-label="حالت حرکت با کلید اسپیس">
              <button type="button" class="xl-seg-btn${bulkState.spaceMode === 'smart' ? ' is-active' : ''}" data-space-mode="smart" title="در فیلد عددی ۱ اسپیس، در نام کالا ۲ اسپیس">اسپیس هوشمند</button>
              <button type="button" class="xl-seg-btn${bulkState.spaceMode === 'always' ? ' is-active' : ''}" data-space-mode="always" title="در همه خانه‌ها با یک اسپیس به سلول بعدی می‌رود">۱ اسپیس در همه خانه‌ها</button>
            </div>
            <button type="button" class="btn btn-sm" id="xl-add-10">${icon('plus', 15)} ۱۰ ردیف</button>
            <button type="button" class="btn btn-sm" id="xl-load-stock">بارگذاری کالاهای انبار</button>
            <button type="button" class="btn btn-sm btn-ghost" id="xl-clear">پاک کردن جدول</button>
          </div>
        </div>

        ${mappingBarHtml(bulkState.pendingFile)}

        <div class="xl-formula-bar">
          <span class="xl-ref ltr" id="xl-active-ref">A1</span>
          <span class="xl-col-label" id="xl-active-label">${esc(fields[0]?.label || 'نام کالا')}</span>
          <span class="xl-hint small muted">
            ${bulkState.spaceMode === 'always'
              ? 'Enter / Space / Tab: سلول بعدی • Ctrl+Enter: ردیف بعدی • Ctrl+V: چسباندن مستقیم از اکسل'
              : `Enter / Tab (و Space در عدد یا ۲ اسپیس در متن): سلول بعدی • Ctrl+Enter: ردیف بعدی • خرید خالی = ${faNum(margin)}٪ کمتر از فروش`}
          </span>
        </div>

        <div class="xl-viewport" id="xl-viewport">
          <table class="xl-table" id="xl-table">
            <thead>
              <tr class="xl-letters">
                <th class="xl-corner" rowspan="2">#</th>
                ${fields.map((f, ci) => `
                  <th class="xl-ch-letter" data-col-head="${ci}">
                    <div class="xl-ch-ctrl">
                      <button type="button" class="xl-move" data-move-col="${ci}" data-dir="-1"${ci === 0 ? ' disabled' : ''} title="انتقال ستون به راست" aria-label="انتقال ستون به راست">›</button>
                      <span class="ltr">${colLetter(ci)}</span>
                      <button type="button" class="xl-move" data-move-col="${ci}" data-dir="1"${ci === fields.length - 1 ? ' disabled' : ''} title="انتقال ستون به چپ" aria-label="انتقال ستون به چپ">‹</button>
                    </div>
                  </th>`).join('')}
              </tr>
              <tr class="xl-titles">
                ${fields.map((f, ci) => `
                  <th class="xl-ch-title${f.key === 'name' ? ' is-wide' : ''}" data-col-head="${ci}">${esc(f.label)}</th>`).join('')}
              </tr>
            </thead>
            <tbody id="xl-tbody">
              ${bulkState.rows.map((r, ri) => sheetRowHtml(r, ri, fields, margin)).join('')}
            </tbody>
          </table>
        </div>

        <div class="xl-status-bar">
          <div class="xl-stats small">
            <span>آماده ثبت: <b class="nums" id="xl-stat-count">${faNum(summary.count)}</b> کالا</span>
            ${bulkState.cols.includes('stock') ? `<span>جمع موجودی: <b class="nums" id="xl-stat-units">${faNum(summary.totalUnits)}</b></span>` : ''}
            ${bulkState.cols.includes('sell') ? `<span>ارزش فروش: <b class="nums" id="xl-stat-val">${money(summary.totalValue)}</b> تومان</span>` : ''}
          </div>
          <div class="xl-save-bar">
            <label class="check" style="min-height:0;font-size:.84rem">
              <input type="checkbox" id="bulk-merge" checked />
              <span>به‌روزرسانی کالاهای هم‌نام</span>
            </label>
            <button type="button" class="btn btn-primary" id="xl-save">
              ثبت <span id="xl-btn-count">${faNum(summary.count)}</span> کالا در انبار
            </button>
          </div>
        </div>
      </div>`;
  },

  mount(root, ctx) {
    const tbody = $('#xl-tbody', root);
    const tableEl = $('#xl-table', root);
    const fileInput = $('#xl-file-input', root);
    const margin = num(ctx.state.settings.autoMargin);

    const fields = () => activeBulkFields();

    const updateSummary = () => {
      const s = sheetSummary(bulkState.rows, bulkState.cols);
      const c1 = $('#xl-stat-count', root);
      const c2 = $('#xl-btn-count', root);
      const u = $('#xl-stat-units', root);
      const v = $('#xl-stat-val', root);
      if (c1) c1.textContent = faNum(s.count);
      if (c2) c2.textContent = faNum(s.count);
      if (u) u.textContent = faNum(s.totalUnits);
      if (v) v.textContent = money(s.totalValue);
    };

    const appendRows = (count = 1) => {
      const f = fields();
      const start = bulkState.rows.length;
      let html = '';
      for (let i = 0; i < count; i += 1) {
        const row = emptyBulkRow();
        bulkState.rows.push(row);
        html += sheetRowHtml(row, start + i, f, margin);
      }
      tbody.insertAdjacentHTML('beforeend', html);
      return start;
    };

    const focusCell = (r, c, { selectAll = false } = {}) => {
      const f = fields();
      if (r < 0) r = 0;
      if (c < 0) c = 0;
      if (c >= f.length) { c = 0; r += 1; }
      if (r >= bulkState.rows.length) appendRows(Math.max(5, r - bulkState.rows.length + 1));
      const el = $(`[data-r="${r}"][data-c="${c}"]`, tbody);
      if (!el) return;
      el.focus();
      if (selectAll && el.select) el.select();
    };

    const highlightActive = (el) => {
      $$('.is-active-row', tbody).forEach((n) => n.classList.remove('is-active-row'));
      $$('.is-active-col', tableEl).forEach((n) => n.classList.remove('is-active-col'));
      if (!el) return;
      const r = Number(el.dataset.r);
      const c = Number(el.dataset.c);
      const f = fields()[c];
      el.closest('tr')?.classList.add('is-active-row');
      $$(`[data-col-head="${c}"]`, tableEl).forEach((n) => n.classList.add('is-active-col'));
      const refEl = $('#xl-active-ref', root);
      const lblEl = $('#xl-active-label', root);
      if (refEl) refEl.textContent = `${colLetter(c)}${r + 1}`;
      if (lblEl) lblEl.textContent = f?.label || '';
    };

    const syncRowState = (el) => {
      const r = Number(el.dataset.r);
      const field = el.dataset.field;
      const row = bulkState.rows[r];
      if (!row) return;
      row[field] = el.value;
      const tr = el.closest('tr');
      if (tr) tr.classList.toggle('has-data', Boolean(String(row.name || '').trim()));
      // به‌روزرسانی زندهٔ قیمت خرید پیشنهادی وقتی قیمت فروش تغییر می‌کند
      if (field === 'sell' && bulkState.cols.includes('buy')) {
        const buyInput = $(`[data-field="buy"]`, tr);
        if (buyInput && !buyInput.value) {
          buyInput.placeholder = num(row.sell) > 0 ? `خودکار: ${money(buyFromSell(row.sell, margin))}` : '';
        }
      }
      updateSummary();
    };

    const loadItemsIntoSheet = (items) => {
      if (!items.length) {
        toast('هیچ ردیف معتبری پیدا نشد.', 'red');
        return;
      }
      // اگر ستون‌هایی در فایل پر هستند و هنوز در جدول فعال نیستند، خودکار فعال شوند
      ['sell', 'buy', 'stock', 'min', 'unit', 'loc'].forEach((k) => {
        if (items.some((it) => it[k] !== undefined && it[k] !== '') && !bulkState.cols.includes(k)) {
          bulkState.cols.push(k);
        }
      });
      writeBulkCols(bulkState.cols);

      const loaded = items.map((p) => ({
        name: p.name || '',
        sell: p.sell ?? '',
        buy: p.buy ?? '',
        stock: p.stock ?? '',
        min: p.min ?? '',
        unit: p.unit || UNITS[0],
        loc: p.loc || '',
      }));
      // چند ردیف خالی در پایین برای ادامهٔ ورود دستی
      const padCount = Math.max(5, INITIAL_SHEET_ROWS - loaded.length);
      bulkState.rows = loaded.concat(makeEmptyRows(padCount));
      ctx.refresh();
    };

    /* ---------------------- رویدادهای داخل شیت اکسل ---------------------- */

    tbody.addEventListener('focusin', (e) => {
      const el = e.target.closest('.xl-input');
      if (el) highlightActive(el);
    });

    tbody.addEventListener('input', (e) => {
      const el = e.target.closest('.xl-input');
      if (el) syncRowState(el);
    });

    tbody.addEventListener('change', (e) => {
      const el = e.target.closest('.xl-input');
      if (el) syncRowState(el);
    });

    // چسباندن مستقیم چند سطر و چند ستون از اکسل واقعی داخل هر سلول جدول
    tbody.addEventListener('paste', (e) => {
      const el = e.target.closest('.xl-input');
      if (!el) return;
      const text = e.clipboardData?.getData('text/plain') || '';
      if (!text.includes('\t') && !text.includes('\n')) return;

      e.preventDefault();
      let grid = parseRawTable(text);
      if (!grid.length) return;
      const startR = Number(el.dataset.r);
      const startC = Number(el.dataset.c);
      const f = fields();

      // اگر روی سطر اول چسبانده شود و سطر اول عنوان باشد، خودکار با نگاشت عنوان وارد شود
      if (startR === 0 && startC === 0 && isHeaderRow(grid[0])) {
        const items = rowsToBulkItems(grid);
        if (items.length) {
          loadItemsIntoSheet(items);
          toast(`${faNum(items.length)} ردیف از اکسل وارد جدول شد`, 'green');
          return;
        }
      }

      if (startR + grid.length >= bulkState.rows.length) {
        appendRows(startR + grid.length - bulkState.rows.length + 5);
      }

      grid.forEach((cells, rOff) => {
        const rowObj = bulkState.rows[startR + rOff];
        if (!rowObj) return;
        cells.forEach((val, cOff) => {
          const targetField = f[startC + cOff];
          if (!targetField) return;
          rowObj[targetField.key] = val;
        });
      });

      ctx.refresh();
      toast(`${faNum(grid.length)} ردیف در جدول چسبانده شد`, 'green');
    });

    // ناوبری کامل اکسل + حرکت با کلید اسپیس
    tbody.addEventListener('keydown', (e) => {
      const el = e.target.closest('.xl-input');
      if (!el) return;
      const r = Number(el.dataset.r);
      const c = Number(el.dataset.c);
      const fList = fields();
      const meta = fList[c];

      // Tab / Shift+Tab: سلول بعدی / قبلی
      if (e.key === 'Tab') {
        e.preventDefault();
        if (e.shiftKey) {
          if (c > 0) focusCell(r, c - 1, { selectAll: true });
          else if (r > 0) focusCell(r - 1, fList.length - 1, { selectAll: true });
        } else {
          focusCell(r, c + 1, { selectAll: true });
        }
        return;
      }

      // Enter: رفتن به سلول بعدی (و در پایان ردیف به ردیف بعدی)؛ Shift+Enter: سلول قبلی؛ Ctrl+Enter: ردیف بعدی
      if (e.key === 'Enter') {
        e.preventDefault();
        if (e.ctrlKey || e.metaKey) {
          focusCell(r + 1, 0, { selectAll: true });
        } else if (e.shiftKey) {
          if (c > 0) focusCell(r, c - 1, { selectAll: true });
          else if (r > 0) focusCell(r - 1, fList.length - 1, { selectAll: true });
        } else {
          focusCell(r, c + 1, { selectAll: true });
        }
        return;
      }

      // کلیدهای جهت‌نما مثل اکسل
      if (e.key === 'ArrowDown' && el.tagName !== 'SELECT') {
        e.preventDefault();
        focusCell(r + 1, c);
        return;
      }
      if (e.key === 'ArrowUp' && el.tagName !== 'SELECT') {
        e.preventDefault();
        focusCell(Math.max(0, r - 1), c);
        return;
      }
      if (e.key === 'ArrowLeft' && el.tagName !== 'SELECT') {
        // در چیدمان راست‌به‌چپ، جهت چپ = ستون بعدی (وقتی مکان‌نما در انتهای متن است)
        const atEnd = el.selectionStart === el.value.length && el.selectionEnd === el.value.length;
        if (atEnd) { e.preventDefault(); focusCell(r, c + 1); }
        return;
      }
      if (e.key === 'ArrowRight' && el.tagName !== 'SELECT') {
        // در چیدمان راست‌به‌چپ، جهت راست = ستون قبلی (وقتی مکان‌نما در ابتدای متن است)
        const atStart = el.selectionStart === 0 && el.selectionEnd === 0;
        if (atStart && c > 0) { e.preventDefault(); focusCell(r, c - 1); }
        return;
      }

      // کلید اسپیس: حرکت به آیتم / سلول بعدی
      if (e.key === ' ' || e.code === 'Space') {
        const isNumericOrSelect = !!(meta?.numeric || meta?.isUnit || el.tagName === 'SELECT');
        if (bulkState.spaceMode === 'always' || isNumericOrSelect) {
          e.preventDefault();
          focusCell(r, c + 1, { selectAll: true });
          return;
        }
        // اسپیس هوشمند در فیلدهای متنی: با دوبار اسپیس در انتهای متن، فاصله اضافه پاک و به سلول بعدی می‌رود
        const val = el.value || '';
        const atEnd = el.selectionStart === val.length && el.selectionEnd === val.length;
        if (atEnd && val.trim() && /\s$/.test(val)) {
          e.preventDefault();
          el.value = val.trimEnd();
          syncRowState(el);
          focusCell(r, c + 1, { selectAll: true });
        }
      }
    });

    /* ---------------------- رویدادهای نوار ابزار و فایل ---------------------- */

    root.addEventListener('change', (e) => {
      // فعال/غیرفعال کردن ستون‌های جدول
      const colToggle = e.target.closest('[data-toggle-col]');
      if (colToggle) {
        const key = colToggle.dataset.toggleCol;
        if (colToggle.checked) {
          if (!bulkState.cols.includes(key)) bulkState.cols.push(key);
        } else if (key !== 'name') {
          bulkState.cols = bulkState.cols.filter((k) => k !== key);
        }
        writeBulkCols(bulkState.cols);
        ctx.refresh();
        return;
      }

      // تنظیمات نگاشت فایل اکسل
      if (e.target.id === 'xl-has-header' && bulkState.pendingFile) {
        bulkState.pendingFile.hasHeader = e.target.checked;
        ctx.refresh();
        return;
      }
      if (e.target.name && e.target.name.startsWith('map_') && bulkState.pendingFile) {
        const key = e.target.name.slice(4);
        const val = Number(e.target.value);
        if (val < 0) delete bulkState.pendingFile.colMap[key];
        else bulkState.pendingFile.colMap[key] = val;
      }
    });

    fileInput?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      e.target.value = '';
      try {
        const buf = await file.arrayBuffer();
        const head = new Uint8Array(buf.slice(0, 4));
        const isZip = head[0] === 0x50 && head[1] === 0x4b;
        if (/\.xls$/i.test(file.name) && !isZip) {
          toast('فرمت قدیمی .xls پشتیبانی نمی‌شود؛ فایل را در اکسل با فرمت .xlsx یا CSV ذخیره کنید.', 'red');
          return;
        }
        const rawRows = (isZip || /\.xlsx$/i.test(file.name))
          ? await parseXlsx(buf)
          : parseRawTable(new TextDecoder('utf-8').decode(buf).replace(/^\ufeff/, ''));

        if (!rawRows.length) {
          toast('ردیفی در این فایل پیدا نشد.', 'red');
          return;
        }

        const detected = detectColumnMap(rawRows, bulkState.cols);
        bulkState.pendingFile = {
          label: file.name,
          rawRows,
          hasHeader: detected.hasHeader,
          colMap: detected.map,
        };
        const items = rowsToBulkItems(rawRows, detected);
        loadItemsIntoSheet(items);
        toast(`${faNum(items.length)} کالا از «${file.name}» وارد جدول اکسل شد`, 'green');
      } catch (err) {
        toast(err?.message || 'خواندن فایل ممکن نشد.', 'red');
      }
    });

    root.addEventListener('click', (e) => {
      if (e.target.closest('[data-xl-open]')) {
        fileInput?.click();
        return;
      }

      if (e.target.closest('[data-xl-export]')) {
        const active = fields();
        const filled = bulkState.rows.filter((r) => String(r.name || '').trim());
        const sample1 = { name: 'دریل چکشی ۸۰۰ وات', sell: 4200000, buy: 3350000, stock: 5, min: 2, unit: 'عدد', loc: 'قفسه A1' };
        const sample2 = { name: 'پیچ خودکار ۴۰ میلی', sell: 65000, buy: 48000, stock: 40, min: 10, unit: 'بسته', loc: 'قفسه B3' };
        const dataRows = filled.length
          ? filled.map((r) => active.map((f) => (f.numeric && cellNum(r[f.key]) !== undefined ? num(r[f.key]) : (r[f.key] ?? ''))))
          : [active.map((f) => sample1[f.key]), active.map((f) => sample2[f.key])];
        const bytes = buildXlsx([active.map((f) => f.label), ...dataRows], 'کالاها');
        download(
          filled.length ? 'hesabyar-kala-sheet.xlsx' : 'hesabyar-nemoone-kala.xlsx',
          bytes,
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        );
        toast(filled.length ? 'جدول فعلی به صورت فایل اکسل دانلود شد' : 'فایل نمونه اکسل (.xlsx) دانلود شد', 'green');
        return;
      }

      // تغییر حالت اسپیس
      const spBtn = e.target.closest('[data-space-mode]');
      if (spBtn) {
        bulkState.spaceMode = spBtn.dataset.spaceMode === 'always' ? 'always' : 'smart';
        writeSpaceMode(bulkState.spaceMode);
        ctx.refresh();
        return;
      }

      // جابه‌جایی ترتیب ستون‌ها
      const moveBtn = e.target.closest('[data-move-col]');
      if (moveBtn) {
        const idx = Number(moveBtn.dataset.moveCol);
        const dir = Number(moveBtn.dataset.dir);
        const target = idx + dir;
        if (target >= 0 && target < bulkState.cols.length) {
          const copy = [...bulkState.cols];
          [copy[idx], copy[target]] = [copy[target], copy[idx]];
          bulkState.cols = copy;
          writeBulkCols(bulkState.cols);
          ctx.refresh();
        }
        return;
      }

      // حذف یک ردیف
      const delRow = e.target.closest('[data-del-row]');
      if (delRow) {
        const idx = Number(delRow.dataset.delRow);
        bulkState.rows.splice(idx, 1);
        if (bulkState.rows.length < INITIAL_SHEET_ROWS) bulkState.rows.push(emptyBulkRow());
        ctx.refresh();
        return;
      }

      if (e.target.closest('#xl-add-10')) {
        const firstNew = appendRows(10);
        focusCell(firstNew, 0);
        return;
      }

      if (e.target.closest('#xl-load-stock')) {
        if (!ctx.state.products.length) {
          toast('هنوز کالایی در انبار ثبت نشده است.', 'orange');
          return;
        }
        const sorted = ctx.state.products.slice().sort((a, b) => String(a.name).localeCompare(String(b.name), 'fa'));
        loadItemsIntoSheet(sorted.map((p) => ({
          name: p.name, sell: num(p.sell), buy: num(p.buy), stock: num(p.stock),
          min: num(p.min), unit: p.unit || UNITS[0], loc: p.loc || '',
        })));
        toast(`${faNum(sorted.length)} کالای انبار برای ویرایش وارد جدول اکسل شد`, 'green');
        return;
      }

      if (e.target.closest('#xl-clear')) {
        bulkState.rows = makeEmptyRows(INITIAL_SHEET_ROWS);
        bulkState.pendingFile = null;
        ctx.refresh();
        toast('جدول پاک شد');
        return;
      }

      if (e.target.closest('#xl-apply-map') && bulkState.pendingFile) {
        const pf = bulkState.pendingFile;
        const items = rowsToBulkItems(pf.rawRows, { hasHeader: pf.hasHeader, map: pf.colMap });
        loadItemsIntoSheet(items);
        toast(`${faNum(items.length)} کالا با نگاشت جدید بارگذاری شد`, 'green');
        return;
      }

      if (e.target.closest('#xl-close-map')) {
        bulkState.pendingFile = null;
        ctx.refresh();
        return;
      }

      if (e.target.closest('#xl-save')) {
        const items = bulkState.rows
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
          bulkState.rows = makeEmptyRows(INITIAL_SHEET_ROWS);
          bulkState.pendingFile = null;
          toast(`${faNum(res.added)} کالای جدید و ${faNum(res.updated)} به‌روزرسانی ثبت شد`, 'green');
          ctx.go('products');
        }
      }
    });

    // فوکوس خودکار روی اولین سطر خالی جدول هنگام باز شدن صفحه
    const firstEmptyIdx = bulkState.rows.findIndex((r) => !String(r.name || '').trim());
    setTimeout(() => focusCell(firstEmptyIdx >= 0 ? firstEmptyIdx : 0, 0), 40);
  },
};

export const bulkHeader = BULK_HEADER;
