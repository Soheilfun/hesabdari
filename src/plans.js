/**
 * plans.js — تعریف پلن‌ها، قیمت‌گذاری و سطح دسترسی امکانات (Feature Gating)
 * مشترک بین سرور (src/api.js) و قابل نمایش در صفحه اصلی و پنل ادمین.
 */

export const TRIAL_DAYS = 7;

export const PLANS = {
  trial: {
    key: 'trial',
    name: 'آزمایشی ۷ روزه',
    badge: 'رایگان',
    priceMonthly: 0,
    priceYearly: 0,
    durationDays: 7,
    tagline: 'تست کامل همهٔ امکانات به مدت ۷ روز بدون نیاز به پرداخت',
    features: {
      maxProducts: 50,
      maxInvoices: 50,
      financePro: true,     // چک‌ها، بودجه، اسناد و گزارش‌ها
      bulkExcel: true,      // صفحه اکسل ورود گروهی و .xlsx
      shop: true,           // ویترین فروشگاه آنلاین + سفارش‌های سایت
      aiChat: true,         // دستیار هوشمند AI
      aiMonthlyLimit: 15,   // سقف پیام دستیار در دوره آزمایشی
      maxStaff: 2,          // تعداد کاربر زیرمجموعه (صندوقدار/انباردار/مدیر)
    },
    highlights: [
      '۷ روز دسترسی کامل رایگان',
      'تا ۵۰ کالا و ۵۰ فاکتور',
      'تست ویترین فروشگاه آنلاین',
      'تست صفحهٔ اکسل ورود گروهی',
      '۱۵ پیام رایگان دستیار هوشمند',
    ],
  },
  starter: {
    key: 'starter',
    name: 'پایه',
    badge: 'اقتصادی',
    priceMonthly: 199_000,
    priceYearly: 1_990_000,
    durationDays: 30,
    tagline: 'مناسب مغازه‌های کوچک برای فاکتور، انبار و دخل و خرج روزانه',
    features: {
      maxProducts: -1,      // نامحدود
      maxInvoices: -1,      // نامحدود
      financePro: false,
      bulkExcel: false,
      shop: false,
      aiChat: false,
      aiMonthlyLimit: 0,
      maxStaff: 1,
    },
    highlights: [
      'کالا، فاکتور و طرف حساب نامحدود',
      'فروش سریع چندردیفی و چاپ فاکتور',
      'دفتر درآمد و هزینه و حساب‌ها',
      'کار آفلاین و همگام‌سازی روی چند دستگاه',
      'پشتیبان‌گیری و بازیابی کامل',
    ],
  },
  pro: {
    key: 'pro',
    name: 'حرفه‌ای',
    badge: 'پیشنهادی',
    popular: true,
    priceMonthly: 349_000,
    priceYearly: 3_490_000,
    durationDays: 30,
    tagline: 'مناسب فروشگاه‌های فعال؛ همراه با فروشگاه آنلاین، اکسل و دفتر چک',
    features: {
      maxProducts: -1,
      maxInvoices: -1,
      financePro: true,
      bulkExcel: true,
      shop: true,
      aiChat: false,
      aiMonthlyLimit: 0,
      maxStaff: 3,
    },
    highlights: [
      'تمام امکانات پلن پایه',
      'ویترین فروشگاه آنلاین اختصاصی متصل به انبار',
      'صفحهٔ اکسل داخل سایت + ورود/خروجی .xlsx',
      'دفتر چک‌ها با یادآور، بودجه و اسناد مالیاتی',
      'گزارش‌های سود و زیان و پرفروش‌ترین کالاها',
    ],
  },
  vip: {
    key: 'vip',
    name: 'هوشمند (VIP)',
    badge: 'کامل',
    priceMonthly: 549_000,
    priceYearly: 5_490_000,
    durationDays: 30,
    tagline: 'تمام امکانات حرفه‌ای + دستیار حسابداری هوشمند با زبان فارسی',
    features: {
      maxProducts: -1,
      maxInvoices: -1,
      financePro: true,
      bulkExcel: true,
      shop: true,
      aiChat: true,
      aiMonthlyLimit: 300,
      maxStaff: 10,
    },
    highlights: [
      'تمام امکانات پلن حرفه‌ای',
      'دستیار هوشمند حسابداری (تا ۳۰۰ پیام در ماه)',
      'صدور فاکتور و تغییر قیمت با دستور فارسی',
      'تحلیل هوشمند سود، بدهکاران و کمبود انبار',
      'پشتیبانی اولویت‌دار',
    ],
  },
};

export const PLAN_LIST = [PLANS.trial, PLANS.starter, PLANS.pro, PLANS.vip];

export const FEATURE_LABELS = {
  financePro: 'مالی پیشرفته (چک‌ها، بودجه، اسناد، گزارش‌ها)',
  bulkExcel: 'ورود گروهی با صفحهٔ اکسل و فایل .xlsx',
  shop: 'ویترین فروشگاه آنلاین و مدیریت سفارش‌ها',
  aiChat: 'دستیار هوشمند حسابداری (AI)',
};

/** ترکیب امکانات پلن با overrideهای اختصاصی ادمین */
export function resolveFeatures(planKey = 'trial', overrides = {}) {
  const plan = PLANS[planKey] || PLANS.trial;
  const parsed = typeof overrides === 'string'
    ? (() => { try { return JSON.parse(overrides || '{}'); } catch { return {}; } })()
    : (overrides || {});
  return { ...plan.features, ...parsed };
}

/** آیا اشتراک/دوره آزمایشی منقضی شده است؟ (expiresAt = 0 یعنی نامحدود) */
export function isExpired(expiresAt, now = Date.now()) {
  const exp = Number(expiresAt) || 0;
  return exp > 0 && exp < now;
}

export function daysRemaining(expiresAt, now = Date.now()) {
  const exp = Number(expiresAt) || 0;
  if (!exp) return null; // نامحدود
  return Math.max(0, Math.ceil((exp - now) / (1000 * 60 * 60 * 24)));
}
