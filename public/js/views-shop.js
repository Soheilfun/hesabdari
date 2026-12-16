/**
 * views-shop.js — سفارش‌های ویترین سایت.
 * سفارش‌ها از صفحهٔ عمومی /shop.html می‌آیند و اینجا پیگیری، لغو یا به فاکتور تبدیل می‌شوند.
 */

import {
  esc, faNum, isoToJalali, money, moneyShort, normText, num, todayIso, tsToLocalIso,
} from './core.js';
import {
  card, chip, confirmDialog, empty, icon, openDrawer, rowActions, stat, table, tabs, toast,
} from './ui.js';
import { recordSaleLedger } from './views-sales.js';

export const ORDER_STATUS = ['جدید', 'تماس گرفته شد', 'تبدیل به فاکتور', 'لغو شده'];

const STATUS_TONE = {
  'جدید': 'blue',
  'تماس گرفته شد': 'orange',
  'تبدیل به فاکتور': 'green',
  'لغو شده': 'red',
};

const orderDate = (o) => (o.date ? o.date : tsToLocalIso(o.createdAt));
const shopPath = (ctx) => {
  const slug = ctx?.store?.tenant?.slug || '';
  return `/shop.html${slug ? `?s=${encodeURIComponent(slug)}` : ''}`;
};
const shopUrl = (ctx) => `${location.origin}${shopPath(ctx)}`;
const orderTotal = (o) => (o.items || []).reduce((s, it) => s + num(it.qty) * num(it.price), 0);
const itemsLabel = (o) => (o.items || []).map((it) => `${it.desc} ×${faNum(num(it.qty))}`).join('، ');
const nextInvoiceNo = (state) => String(Math.max(1000, ...state.invoices.map((i) => num(i.no) || 0)) + 1);
const samePhone = (a, b) => {
  const clean = (v) => String(v ?? '').replace(/[^\d]/g, '').slice(-10);
  return clean(a).length >= 7 && clean(a) === clean(b);
};

/** بازگرداندن موجودی کالاهای سفارش رزروشده به انبار */
function restoreOrderStock(store, state, order) {
  if (!order || !order.stockTaken) return 0;
  let restored = 0;
  (order.items || []).forEach((it) => {
    const product = state.products.find((p) => p.id === it.productId)
      || state.products.find((p) => normText(p.name) === normText(it.desc));
    if (product) {
      store.put('product', { ...product, stock: num(product.stock) + num(it.qty) });
      restored += 1;
    }
  });
  return restored;
}

/* ------------------------------ جزئیات ------------------------------ */

function orderView(ctx, order) {
  if (!order) return;
  const lines = (order.items || []).map((it) => `
    <div class="line"><span>${esc(it.desc)} × ${faNum(num(it.qty))} ${esc(it.unit || '')}</span>
    <b class="nums">${money(num(it.qty) * num(it.price))}</b></div>`).join('');

  openDrawer({
    title: `سفارش ${faNum(order.no || '')}`,
    submitLabel: 'بستن',
    body: `
      <div class="panel">
        <div class="line"><span>نام مشتری</span><b>${esc(order.name || '')}</b></div>
        <div class="line"><span>شمارهٔ تماس</span><b class="nums"><a href="tel:${esc(order.phone || '')}">${faNum(esc(order.phone || ''))}</a></b></div>
        <div class="line"><span>تاریخ</span><b class="nums">${faNum(isoToJalali(orderDate(order)))}</b></div>
        <div class="line"><span>وضعیت</span><b>${esc(order.status || 'جدید')}</b></div>
        <div class="line"><span>روش پرداخت</span><b>${esc(order.payMethod || 'هماهنگی تلفنی')}</b></div>
        <div class="line"><span>وضعیت موجودی</span><b>${order.stockTaken ? 'از انبار کسر شده' : 'هنوز کسر نشده'}</b></div>
        ${order.address ? `<div class="line"><span>آدرس</span><b>${esc(order.address)}</b></div>` : ''}
        ${order.note ? `<div class="line"><span>توضیح مشتری</span><b>${esc(order.note)}</b></div>` : ''}
      </div>
      <h4 style="margin:16px 0 8px">اقلام</h4>
      <div class="panel">${lines || '<div class="line"><span>بدون اقلام</span></div>'}
        <div class="line"><span>جمع کل</span><b class="nums">${money(orderTotal(order))} تومان</b></div>
      </div>`,
    onSubmit() { return true; },
  });
}

/* --------------------------- تبدیل به فاکتور --------------------------- */

async function convertToInvoice(ctx, order) {
  const { state, store } = ctx;
  if (order.invoiceId || order.status === 'تبدیل به فاکتور') {
    toast('این سفارش قبلاً به فاکتور تبدیل شده است.', 'orange');
    return;
  }
  if (order.status === 'لغو شده') {
    toast('سفارش لغوشده را نمی‌توان به فاکتور تبدیل کرد.', 'red');
    return;
  }

  const ok = await confirmDialog({
    title: 'تبدیل به فاکتور فروش؟',
    message: order.stockTaken
      ? 'فاکتور فروش ساخته می‌شود (موجودی قبلاً هنگام ثبت سفارش کسر شده و دوباره کم نمی‌شود) و اگر مشتری ثبت نشده باشد، خودکار اضافه می‌شود.'
      : 'فاکتور فروش ساخته می‌شود، موجودی کالاها کم می‌شود و اگر مشتری ثبت نشده باشد، خودکار اضافه می‌شود.',
    confirmLabel: 'بساز',
    danger: false,
  });
  if (!ok) return;

  let invoice;
  store.batch(() => {
    let contact = state.contacts.find((c) => samePhone(c.phone, order.phone))
      || state.contacts.find((c) => normText(c.name) === normText(order.name));
    if (!contact) {
      contact = store.put('contact', {
        name: order.name || 'مشتری سایت',
        role: 'مشتری',
        phone: order.phone || '',
        nid: '',
        address: order.address || '',
        note: 'از سفارش سایت',
      });
    }

    const items = (order.items || []).map((it) => {
      const product = state.products.find((p) => p.id === it.productId)
        || state.products.find((p) => normText(p.name) === normText(it.desc));
      return {
        desc: it.desc,
        productId: product?.id || '',
        qty: num(it.qty),
        price: num(it.price),
        discount: 0,
        cost: product ? num(product.buy) : 0,
      };
    });

    invoice = store.put('invoice', {
      no: nextInvoiceNo(state),
      kind: 'فروش',
      date: todayIso(),
      due: todayIso(),
      contactId: contact.id,
      discount: 0,
      taxRate: 0,
      openingPaid: 0,
      items,
      note: `سفارش سایت ${order.no || ''}${order.note ? ` — ${order.note}` : ''}`,
    });

    // اگر هنگام ثبت سفارش موجودی کم شده، دوباره کم نمی‌شود
    if (!order.stockTaken) {
      items.forEach((it) => {
        if (!it.productId) return;
        const product = state.products.find((p) => p.id === it.productId);
        if (product) store.put('product', { ...product, stock: num(product.stock) - it.qty });
      });
    }

    store.put('order', { ...order, status: 'تبدیل به فاکتور', invoiceId: invoice.id, stockTaken: true });
    // سفارش سایت هم خودکار در دفتر درآمد و هزینه ثبت می‌شود
    recordSaleLedger(store, invoice, { contactId: contact.id, method: order.payMethod || 'اعتباری' });
  });

  toast(`فاکتور #${faNum(invoice.no)} ساخته شد`, 'green');
  ctx.go('invoices', { id: invoice.id });
}

/* ------------------------------- لغو سفارش ------------------------------- */

async function cancelOrder(ctx, order) {
  if (!order || order.status === 'لغو شده') return;
  if (order.status === 'تبدیل به فاکتور' || order.invoiceId) {
    toast('این سفارش به فاکتور تبدیل شده است؛ برای برگشت آن از «مرجوعی فروش» استفاده کنید.', 'orange');
    return;
  }

  const ok = await confirmDialog({
    title: `لغو سفارش ${faNum(order.no || '')}؟`,
    message: order.stockTaken
      ? 'وضعیت سفارش «لغو شده» می‌شود و موجودی رزروشدهٔ کالاها به انبار برمی‌گردد.'
      : 'وضعیت سفارش به «لغو شده» تغییر می‌کند.',
    confirmLabel: 'بله، لغو کن',
    danger: true,
  });
  if (!ok) return;

  ctx.store.batch(() => {
    if (order.stockTaken) restoreOrderStock(ctx.store, ctx.state, order);
    ctx.store.put('order', { ...order, status: 'لغو شده', stockTaken: false });
  });
  toast(order.stockTaken ? 'سفارش لغو شد و موجودی به انبار برگشت' : 'سفارش لغو شد', 'green');
  ctx.refresh();
}

/* ------------------------------- نمای اصلی ------------------------------- */

let lastAutoSync = 0;

export const orders = {
  title: 'سفارش‌های سایت',
  subtitle: () => 'سفارش‌هایی که مشتری‌ها از صفحهٔ ویترین ثبت کرده‌اند',
  actions: () => `
    <button class="btn" type="button" data-open-shop>دیدن صفحهٔ فروشگاه</button>
    <button class="btn" data-refresh>به‌روزرسانی</button>
    <button class="btn btn-primary" data-copy-link>کپی لینک سفارش</button>`,

  render(ctx) {
    const { state, query } = ctx;
    const all = (state.orders || []).slice()
      .sort((a, b) => num(b.createdAt) - num(a.createdAt));

    const active = ctx.params.tab || 'new';
    const byTab = {
      new: all.filter((o) => (o.status || 'جدید') === 'جدید'),
      open: all.filter((o) => o.status === 'تماس گرفته شد'),
      done: all.filter((o) => o.status === 'تبدیل به فاکتور'),
      cancelled: all.filter((o) => o.status === 'لغو شده'),
      all,
    };

    const list = (byTab[active] || all).filter((o) => !query
      || normText(`${o.name || ''} ${o.phone || ''} ${o.no || ''} ${itemsLabel(o)}`).includes(normText(query)));

    const rows = list.map((o) => {
      const converted = o.status === 'تبدیل به فاکتور' || !!o.invoiceId;
      const cancelled = o.status === 'لغو شده';
      return {
        _id: o.id,
        no: `<span class="nums">${faNum(esc(o.no || ''))}</span>`,
        date: `<span class="nums">${faNum(isoToJalali(orderDate(o)))}</span>`,
        name: esc(o.name || '—'),
        phone: `<a class="nums" href="tel:${esc(o.phone || '')}">${faNum(esc(o.phone || ''))}</a>`,
        items: `<span class="small">${esc(itemsLabel(o) || '—')}</span>`,
        total: money(orderTotal(o)),
        status: chip(o.status || 'جدید', STATUS_TONE[o.status || 'جدید'] || 'blue'),
        actions: rowActions([
          { icon: icon('search'), title: 'مشاهده', attrs: `data-view="${o.id}"` },
          ...(!converted && !cancelled ? [
            { icon: icon('check'), title: 'تماس گرفتم', attrs: `data-called="${o.id}"` },
            { icon: icon('invoice'), title: 'تبدیل به فاکتور', attrs: `data-conv="${o.id}"` },
            { icon: icon('close'), title: 'لغو و برگشت موجودی', attrs: `data-cancel="${o.id}"` },
          ] : []),
          { icon: icon('trash'), title: 'حذف', attrs: `data-del="${o.id}"`, danger: true },
        ]),
      };
    });

    const openSum = byTab.new.concat(byTab.open).reduce((s, o) => s + orderTotal(o), 0);

    return `
      <div class="grid cols-3" style="margin-bottom:var(--sp-4)">
        ${stat({ label: 'سفارش جدید', value: faNum(byTab.new.length), unit: 'مورد', tone: 'blue' })}
        ${stat({ label: 'در پیگیری', value: faNum(byTab.open.length), unit: 'مورد', tone: 'orange' })}
        ${stat({ label: 'مبلغ سفارش‌های باز', value: moneyShort(openSum), unit: 'تومان', tone: 'green' })}
      </div>
      ${tabs([
        { key: 'new', label: `جدید (${faNum(byTab.new.length)})` },
        { key: 'open', label: 'در پیگیری' },
        { key: 'done', label: 'فاکتور شده' },
        { key: 'cancelled', label: 'لغو شده' },
        { key: 'all', label: 'همه' },
      ], active)}
      ${card({
        body: table([
          { key: 'no', label: 'شماره' },
          { key: 'date', label: 'تاریخ' },
          { key: 'name', label: 'مشتری' },
          { key: 'phone', label: 'تماس' },
          { key: 'items', label: 'اقلام' },
          { key: 'total', label: 'مبلغ', num: true },
          { key: 'status', label: 'وضعیت' },
          { key: 'actions', label: '' },
        ], rows, {
          emptyState: empty(
            'سفارشی در این دسته نیست',
            `لینک ${shopPath(ctx)} را برای مشتری‌ها بفرستید تا سفارش‌هایشان اینجا بیاید.`,
            icon('cart', 28),
          ),
        }),
        tight: true,
      })}`;
  },

  mount(root, ctx) {
    // به‌محض باز شدن صفحه، یک همگام‌سازی فوری تا سفارش‌های تازه دیده شوند
    if (Date.now() - lastAutoSync > 5000) {
      lastAutoSync = Date.now();
      ctx.store.sync();
    }

    root.addEventListener('click', async (e) => {
      if (e.target.closest('[data-open-shop]')) {
        const link = shopUrl(ctx);
        let win = null;
        try { win = window.open(link, '_blank', 'noopener'); } catch { win = null; }
        if (!win) location.href = link;
        return undefined;
      }

      if (e.target.closest('[data-refresh]')) {
        await ctx.store.sync();
        toast('فهرست به‌روز شد', 'green');
        return undefined;
      }

      const tab = e.target.closest('[data-tab]');
      if (tab) return ctx.setParams({ tab: tab.dataset.tab });

      const find = (id) => (ctx.state.orders || []).find((o) => o.id === id);

      const view = e.target.closest('[data-view]');
      if (view) return orderView(ctx, find(view.dataset.view));

      const called = e.target.closest('[data-called]');
      if (called) {
        const order = find(called.dataset.called);
        if (order) {
          ctx.store.put('order', { ...order, status: 'تماس گرفته شد' });
          toast('وضعیت به «تماس گرفته شد» تغییر کرد', 'green');
          ctx.refresh();
        }
        return undefined;
      }

      const conv = e.target.closest('[data-conv]');
      if (conv) {
        const order = find(conv.dataset.conv);
        if (order) await convertToInvoice(ctx, order);
        return undefined;
      }

      const cancel = e.target.closest('[data-cancel]');
      if (cancel) {
        const order = find(cancel.dataset.cancel);
        if (order) await cancelOrder(ctx, order);
        return undefined;
      }

      const del = e.target.closest('[data-del]');
      if (del) {
        const order = find(del.dataset.del);
        if (!order) return undefined;
        const ok = await confirmDialog({ title: 'حذف سفارش؟', message: 'این سفارش از همهٔ دستگاه‌ها حذف می‌شود.' });
        if (!ok) return undefined;
        let back = false;
        if (order.stockTaken && order.status !== 'تبدیل به فاکتور' && !order.invoiceId) {
          back = await confirmDialog({
            title: 'موجودی کالاها به انبار برگردد؟',
            message: 'هنگام ثبت این سفارش، موجودی کالاها از انبار کم شده بود. آیا به انبار برگردد؟',
            confirmLabel: 'بله، برگردد',
            danger: false,
          });
        }
        ctx.store.batch(() => {
          if (back) restoreOrderStock(ctx.store, ctx.state, order);
          ctx.store.remove('order', order.id);
        });
        toast(back ? 'سفارش حذف شد و موجودی برگشت' : 'حذف شد');
        return undefined;
      }

      if (e.target.closest('[data-copy-link]')) {
        const link = shopUrl(ctx);
        try {
          await navigator.clipboard.writeText(link);
          toast('لینک کپی شد', 'green');
        } catch {
          toast(link);
        }
      }
      return undefined;
    });
  },
};
