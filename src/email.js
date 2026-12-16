/**
 * email.js — ارسال ایمیل کد تأیید (OTP) از Cloudflare Workers بدون کتابخانه خارجی.
 *
 * از دو سرویس رایگان و معتبر پشتیبانی می‌کند:
 *   1) Resend  — متغیرها: RESEND_API_KEY (اجباری)، EMAIL_FROM (مثلاً noreply@yourdomain.com)
 *   2) Brevo   — متغیرها: BREVO_API_KEY (اجباری)، EMAIL_FROM (ایمیل تأییدشده در Brevo)
 *
 * برای تست بدون سرویس ایمیل می‌توان متغیر ALLOW_DEV_OTP = "true" تنظیم کرد تا
 * کد تأیید در پاسخ برگردد (فقط برای محیط تست، نه تولید).
 */

export function emailProviderStatus(env) {
  if (env.RESEND_API_KEY) return { configured: true, provider: 'Resend', from: env.EMAIL_FROM || 'onboarding@resend.dev' };
  if (env.BREVO_API_KEY) return { configured: true, provider: 'Brevo', from: env.EMAIL_FROM || '' };
  return { configured: false, provider: '', from: '' };
}

function otpHtml({ name, code }) {
  return `<!doctype html>
<html lang="fa" dir="rtl">
<body style="margin:0;padding:24px;background:#F5F6FB;font-family:Tahoma,Arial,sans-serif;color:#0E1526;direction:rtl">
  <div style="max-width:480px;margin:0 auto;background:#FFFFFF;border:1px solid #E5E8F1;border-radius:18px;padding:28px;text-align:center">
    <div style="width:48px;height:48px;margin:0 auto 14px;border-radius:14px;background:#2B59FF;color:#fff;font-size:24px;font-weight:bold;line-height:48px">ح</div>
    <h2 style="margin:0 0 8px;font-size:18px">کد تأیید حساب‌یار</h2>
    <p style="margin:0 0 20px;color:#59637C;font-size:14px">سلام ${name ? name.replace(/[<>&]/g, '') : 'کاربر گرامی'}، برای فعال‌سازی دورهٔ ۷ روزهٔ رایگان این کد را وارد کنید:</p>
    <div style="display:inline-block;padding:14px 28px;background:#EBEFFF;color:#1D3ECB;border-radius:14px;font-size:28px;font-weight:bold;letter-spacing:8px;direction:ltr">${code}</div>
    <p style="margin:20px 0 0;color:#8C95AB;font-size:12px">این کد تا ۱۰ دقیقه معتبر است. اگر شما درخواست نداده‌اید، این ایمیل را نادیده بگیرید.</p>
  </div>
</body>
</html>`;
}

export async function sendVerificationEmail(env, { to, name, code }) {
  const subject = `کد تأیید حساب‌یار: ${code}`;
  const html = otpHtml({ name, code });
  const text = `کد تأیید حساب‌یار شما: ${code}\nاین کد تا ۱۰ دقیقه معتبر است.`;

  if (env.RESEND_API_KEY) {
    const from = env.EMAIL_FROM || 'حساب‌یار <onboarding@resend.dev>';
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.RESEND_API_KEY}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ from, to: [to], subject, html, text }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err?.message || `خطای ارسال ایمیل Resend (${res.status})`);
    }
    return { sent: true, provider: 'Resend' };
  }

  if (env.BREVO_API_KEY) {
    const rawFrom = String(env.EMAIL_FROM || '').trim();
    const angle = rawFrom.match(/^(.*?)\s*<([^>]+)>$/);
    const senderName = (angle?.[1] || '').trim() || 'حساب‌یار';
    const senderEmail = (angle?.[2] || rawFrom).trim();
    if (!senderEmail) throw new Error('برای Brevo باید متغیر EMAIL_FROM را تنظیم کنید.');
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': env.BREVO_API_KEY,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        sender: { name: senderName, email: senderEmail },
        to: [{ email: to, name: name || to }],
        subject,
        htmlContent: html,
        textContent: text,
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err?.message || `خطای ارسال ایمیل Brevo (${res.status})`);
    }
    return { sent: true, provider: 'Brevo' };
  }

  return { sent: false, provider: '' };
}
