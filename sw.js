/* Мои финансы: работа без интернета. Лежит рядом с index.html. */
const VER = 'mf-v2';
const CORE = ['./', 'index.html', 'style.css', 'app.js', 'icon.png', 'apple-touch-icon.png'];
const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];
/* Эти файлы всегда берём из сети, чтобы новая версия интерфейса
   применялась с первого открытия, а не после пары перезагрузок. */
const SHELL_FILES = ['index.html', 'style.css', 'app.js'];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(VER)
      .then(c => Promise.all(CORE.map(u => c.add(u).catch(() => {}))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== VER).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function withTimeout(p, ms) {
  return new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('timeout')), ms);
    p.then(v => { clearTimeout(t); res(v); }, e => { clearTimeout(t); rej(e); });
  });
}

/* Сеть — первый источник, кэш — только запасной вариант офлайн. */
async function networkFirst(req) {
  const cache = await caches.open(VER);
  try {
    const net = await withTimeout(fetch(req), 4000);
    if (net && net.ok) cache.put(req, net.clone());
    return net;
  } catch (err) {
    const hit = (await cache.match(req)) || (await cache.match(new URL(req.url).pathname));
    return hit || Response.error();
  }
}

/* Статика без версии (шрифты и прочее) — отдаём из кэша, обновляем в фоне. */
async function staleWhileRevalidate(req) {
  const cache = await caches.open(VER);
  const hit = await cache.match(req);
  const fresh = fetch(req).then(net => {
    if (net && (net.ok || net.type === 'opaque')) cache.put(req, net.clone());
    return net;
  }).catch(() => null);
  return hit || (await fresh) || Response.error();
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    if (req.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('index.html')) {
      e.respondWith(networkFirst(req));
      return;
    }
    if (url.pathname.endsWith('sw.js')) return;
    if (SHELL_FILES.some(f => url.pathname.endsWith(f))) {
      e.respondWith(networkFirst(req));
      return;
    }
    e.respondWith(staleWhileRevalidate(req));
    return;
  }
  if (FONT_HOSTS.includes(url.hostname)) e.respondWith(staleWhileRevalidate(req));
});