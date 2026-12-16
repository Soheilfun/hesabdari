/* Service worker — پوسته برنامه آفلاین کار می‌کند؛ درخواست‌های API و دامنه‌های خارجی کش/رهگیری نمی‌شوند. */
const CACHE = 'hesabyar-shell-v2-7';
const SHELL = [
  '/', '/index.html', '/app.html', '/admin.html', '/manifest.webmanifest',
  '/assets/app.css', '/assets/landing.css', '/assets/hero.jpg', '/assets/logo.svg',
  '/js/landing.js', '/js/admin.js', '/js/barcode.js',
  '/js/app.js', '/js/core.js', '/js/data.js', '/js/ui.js',
  '/js/notify.js', '/js/xlsx.js',
  '/js/views-sales.js', '/js/views-finance.js',
  '/js/views-chat.js', '/js/agent.js', '/js/views-shop.js',
  '/shop.html', '/assets/shop.css', '/js/shop.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // فقط درخواست‌های GET هم‌دامنه (غیر از API) توسط Service Worker مدیریت می‌شوند
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) {
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(event.request, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(event.request).then((hit) => {
        if (hit) return hit;
        if (event.request.mode === 'navigate') {
          if (url.pathname.startsWith('/app')) return caches.match('/app.html');
          if (url.pathname.startsWith('/admin')) return caches.match('/admin.html');
          if (url.pathname.startsWith('/shop')) return caches.match('/shop.html');
          return caches.match('/index.html');
        }
        return new Response('', { status: 503, statusText: 'Offline' });
      })),
  );
});
