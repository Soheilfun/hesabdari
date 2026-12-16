/**
 * payment.js — اتصال به درگاه پرداخت آنلاین ایرانی (زرین‌پال v4 و زیبال) برای خرید/تمدید اشتراک.
 *
 * متغیرهای پشتیبانی‌شده در Cloudflare Secrets:
 *   - ZARINPAL_MERCHANT_ID : مرچنت‌کد ۳۶ کاراکتری زرین‌پال
 *   - ZIBAL_MERCHANT_ID    : مرچنت‌کد زیبال (یا 'zibal' در حالت تست)
 *   - PAYMENT_SANDBOX      : 'true' برای تست بدون پول واقعی (سندباکس زرین‌پال/زیبال)
 */

export function paymentGatewayStatus(env) {
  const sandbox = String(env.PAYMENT_SANDBOX || '').toLowerCase() === 'true';
  if (env.ZARINPAL_MERCHANT_ID) {
    return { configured: true, gateway: 'zarinpal', label: 'زرین‌پال', sandbox };
  }
  if (env.ZIBAL_MERCHANT_ID) {
    return { configured: true, gateway: 'zibal', label: 'زیبال', sandbox };
  }
  return { configured: false, gateway: '', label: '', sandbox };
}

export async function requestGatewayPayment(env, { amountToman, description, callbackUrl, email, mobile, orderId }) {
  const status = paymentGatewayStatus(env);
  if (!status.configured) {
    throw new Error('درگاه پرداخت آنلاین هنوز روی سرور تنظیم نشده است.');
  }

  const amountRial = Math.round(Number(amountToman) * 10);
  if (amountRial < 10000) {
    throw new Error('مبلغ پرداخت نامعتبر است.');
  }

  if (status.gateway === 'zarinpal') {
    const base = status.sandbox ? 'https://sandbox.zarinpal.com' : 'https://payment.zarinpal.com';
    const res = await fetch(`${base}/pg/v4/payment/request.json`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        merchant_id: String(env.ZARINPAL_MERCHANT_ID).trim(),
        amount: amountRial,
        description,
        callback_url: callbackUrl,
        metadata: {
          ...(email ? { email } : {}),
          ...(mobile ? { mobile } : {}),
          order_id: orderId,
        },
      }),
    });
    const data = await res.json().catch(() => ({}));
    const code = Number(data?.data?.code);
    const authority = data?.data?.authority;
    if (!res.ok || code !== 100 || !authority) {
      throw new Error(data?.errors?.message || `خطای اتصال به زرین‌پال (کد ${code || res.status})`);
    }
    return {
      gateway: 'zarinpal',
      authority,
      payUrl: `${base}/pg/StartPay/${authority}`,
    };
  }

  // Zibal
  const merchant = status.sandbox ? 'zibal' : String(env.ZIBAL_MERCHANT_ID).trim();
  const res = await fetch('https://gateway.zibal.ir/v1/request', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      merchant,
      amount: amountRial,
      callbackUrl,
      description,
      orderId,
      ...(mobile ? { mobile } : {}),
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || Number(data?.result) !== 100 || !data?.trackId) {
    throw new Error(data?.message || `خطای اتصال به زیبال (کد ${data?.result || res.status})`);
  }
  const trackId = String(data.trackId);
  return {
    gateway: 'zibal',
    authority: trackId,
    payUrl: `https://gateway.zibal.ir/start/${trackId}`,
  };
}

export async function verifyGatewayPayment(env, { authority, amountToman }) {
  const status = paymentGatewayStatus(env);
  if (!status.configured) {
    return { ok: false, message: 'درگاه پرداخت تنظیم نشده است.' };
  }
  const amountRial = Math.round(Number(amountToman) * 10);

  if (status.gateway === 'zarinpal') {
    const base = status.sandbox ? 'https://sandbox.zarinpal.com' : 'https://payment.zarinpal.com';
    const res = await fetch(`${base}/pg/v4/payment/verify.json`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        merchant_id: String(env.ZARINPAL_MERCHANT_ID).trim(),
        amount: amountRial,
        authority: String(authority),
      }),
    });
    const data = await res.json().catch(() => ({}));
    const code = Number(data?.data?.code);
    if (res.ok && (code === 100 || code === 101)) {
      return {
        ok: true,
        refId: String(data?.data?.ref_id || ''),
        cardPan: String(data?.data?.card_pan || ''),
      };
    }
    return { ok: false, message: data?.errors?.message || `تأیید پرداخت زرین‌پال ناموفق بود (کد ${code || res.status})` };
  }

  // Zibal
  const merchant = status.sandbox ? 'zibal' : String(env.ZIBAL_MERCHANT_ID).trim();
  const res = await fetch('https://gateway.zibal.ir/v1/verify', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ merchant, trackId: Number(authority) || authority }),
  });
  const data = await res.json().catch(() => ({}));
  const code = Number(data?.result);
  if (res.ok && (code === 100 || code === 201)) {
    return {
      ok: true,
      refId: String(data?.refNumber || authority),
      cardPan: String(data?.cardNumber || ''),
    };
  }
  return { ok: false, message: data?.message || `تأیید پرداخت زیبال ناموفق بود (کد ${code || res.status})` };
}
