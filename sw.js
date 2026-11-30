/* Service worker «Инвентаризация бара»: офлайн-кэш всех файлов приложения.
 * ВАЖНО: после любого изменения файлов увеличьте VERSION — тогда телефоны
 * скачают новую версию и покажут «Доступна новая версия → Обновить». */
const VERSION = 'v1.1.0';
const CACHE = 'bar-inventory-' + VERSION;
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './items.js',
  './manifest.webmanifest',
  './vendor/xlsx.mini.min.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './tests.html'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('bar-inventory-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // внешних запросов приложение не делает

  // Открытие страницы (в т.ч. с экрана «Домой») — всегда из кэша
  if (req.mode === 'navigate') {
    event.respondWith(
      caches.match(req, { ignoreSearch: true })
        .then((r) => r || caches.match('./index.html'))
        .then((r) => r || fetch(req))
    );
    return;
  }

  // Остальное: сначала кэш, потом сеть
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => cached || fetch(req))
  );
});
