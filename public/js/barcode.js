/**
 * barcode.js — اسکنر بارکد با دوربین گوشی (BarcodeDetector) و پشتیبانی از بارکدخوان USB/بلوتوث.
 */

import { enDigits, esc, normText } from './core.js';

/** پیدا کردن کالا بر اساس بارکد، کد کالا (SKU) یا نام دقیق */
export function findProductByCode(products, rawCode) {
  const clean = enDigits(String(rawCode || '')).trim();
  if (!clean) return null;
  const lower = clean.toLowerCase();
  return (products || []).find((p) =>
    (p.barcode && enDigits(p.barcode).trim().toLowerCase() === lower)
    || (p.sku && enDigits(p.sku).trim().toLowerCase() === lower)
    || normText(p.name) === normText(clean),
  ) || null;
}

/** بوق کوتاه تأیید اسکن با WebAudio */
function beep() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 1120;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    setTimeout(() => { osc.stop(); ctx.close().catch(() => {}); }, 90);
  } catch { /* بی‌اهمیت */ }
}

/**
 * باز کردن پنجره اسکنر بارکد (دوربین موبایل + ورودی بارکدخوان USB).
 */
export function openBarcodeScanner({ title = 'اسکن بارکد کالا', onScan } = {}) {
  const scrim = document.createElement('div');
  scrim.className = 'dialog-scrim';
  const hasDetector = typeof window !== 'undefined' && 'BarcodeDetector' in window;
  const hasCamera = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

  scrim.innerHTML = `
    <div class="dialog" role="dialog" aria-modal="true" style="width:min(460px,100%)">
      <div class="cluster" style="margin-bottom:10px">
        <h3 style="margin:0">${esc(title)}</h3>
        <button type="button" class="btn btn-sm btn-ghost push" data-bc-close>بستن</button>
      </div>
      <div class="bc-stage" id="bc-stage">
        <video id="bc-video" playsinline muted autoplay></video>
        <div class="bc-frame" aria-hidden="true"></div>
      </div>
      <p class="tiny muted" id="bc-status" style="margin:8px 0 12px;text-align:center">
        ${hasCamera && hasDetector ? 'در حال روشن کردن دوربین… بارکد را داخل کادر بگیرید.' : 'دوربین این مرورگر از اسکن خودکار پشتیبانی نمی‌کند؛ می‌توانید از بارکدخوان USB استفاده کنید یا کد را زیر وارد کنید.'}
      </p>
      <form id="bc-manual" class="cluster">
        <input id="bc-input" class="ltr" style="flex:1" placeholder="اسکن با بارکدخوان USB یا ورود دستی بارکد…" autocomplete="off" />
        <button type="submit" class="btn btn-primary btn-sm">تأیید</button>
      </form>
    </div>`;

  document.body.appendChild(scrim);

  let stream = null;
  let rafId = 0;
  let closed = false;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    cancelAnimationFrame(rafId);
    if (stream) stream.getTracks().forEach((t) => t.stop());
    scrim.remove();
  };

  const deliver = (code) => {
    const clean = enDigits(String(code || '')).trim();
    if (!clean) return;
    beep();
    cleanup();
    onScan?.(clean);
  };

  scrim.addEventListener('click', (e) => {
    if (e.target === scrim || e.target.closest('[data-bc-close]')) cleanup();
  });
  scrim.addEventListener('keydown', (e) => { if (e.key === 'Escape') cleanup(); });

  const manualForm = scrim.querySelector('#bc-manual');
  const inputEl = scrim.querySelector('#bc-input');
  manualForm.addEventListener('submit', (e) => {
    e.preventDefault();
    deliver(inputEl.value);
  });

  if (hasCamera && hasDetector) {
    const video = scrim.querySelector('#bc-video');
    const statusEl = scrim.querySelector('#bc-status');
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } },
          audio: false,
        });
        if (closed) { stream.getTracks().forEach((t) => t.stop()); return; }
        video.srcObject = stream;
        await video.play();
        statusEl.textContent = 'دوربین فعال است — بارکد را مقابل لنز بگیرید.';

        let detector;
        try {
          detector = new window.BarcodeDetector({
            formats: ['ean_13', 'ean_8', 'code_128', 'code_39', 'upc_a', 'upc_e', 'qr_code'],
          });
        } catch {
          detector = new window.BarcodeDetector();
        }

        let lastTick = 0;
        const loop = async (ts) => {
          if (closed) return;
          if (ts - lastTick > 180 && video.readyState >= 2) {
            lastTick = ts;
            try {
              const hits = await detector.detect(video);
              if (hits && hits.length && hits[0].rawValue) {
                deliver(hits[0].rawValue);
                return;
              }
            } catch { /* ادامه */ }
          }
          rafId = requestAnimationFrame(loop);
        };
        rafId = requestAnimationFrame(loop);
      } catch {
        const stage = scrim.querySelector('#bc-stage');
        if (stage) stage.style.display = 'none';
        statusEl.textContent = 'دسترسی به دوربین ممکن نشد. از بارکدخوان USB یا ورود دستی کد استفاده کنید.';
        inputEl.focus();
      }
    })();
  } else {
    const stage = scrim.querySelector('#bc-stage');
    if (stage) stage.style.display = 'none';
    setTimeout(() => inputEl.focus(), 50);
  }

  return cleanup;
}

/**
 * شنوندهٔ بارکدخوان سخت‌افزاری (USB / بلوتوث) که مثل صفحه‌کلید سریع کاراکترها + Enter می‌فرستد.
 * خروجی: تابع لغو شنونده.
 */
export function bindHardwareScanner(container, onScan) {
  let buf = '';
  let lastAt = 0;

  const handler = (e) => {
    const tag = e.target?.tagName;
    // اگر داخل یک فیلد متنی عادی مثل «توضیح» است مزاحم نشو، مگر فیلد مخصوص بارکد باشد
    if (tag === 'TEXTAREA') return;
    if (tag === 'INPUT' && e.target.name && !['barcode', 'barcodeScan'].includes(e.target.name) && e.target.id !== 'global-search') {
      return;
    }

    const now = Date.now();
    if (now - lastAt > 85) buf = '';
    lastAt = now;

    if (e.key === 'Enter') {
      if (buf.length >= 4) {
        e.preventDefault();
        const code = buf;
        buf = '';
        beep();
        onScan(enDigits(code).trim());
      }
      buf = '';
      return;
    }
    if (e.key && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      buf += e.key;
    }
  };

  container.addEventListener('keydown', handler);
  return () => container.removeEventListener('keydown', handler);
}
