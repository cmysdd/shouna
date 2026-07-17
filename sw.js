// sw.js — Service Worker：离线缓存 + 版本更新
// ⚠️ 每次修改任何静态文件（html/css/js/图标/lib）后，必须把下面的 CACHE_VERSION +1，
//    并把新增的静态文件加进 ASSETS 列表，否则用户端不会更新或离线会缺文件。

const CACHE_VERSION = 'v9';
const CACHE_NAME = 'shouna-' + CACHE_VERSION;

const ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './css/app.css',
  './lib/vue.global.prod.js',
  './lib/fflate.min.js',
  './js/app.js',
  './js/db.js',
  './js/store.js',
  './js/photos.js',
  './js/backup.js',
  './js/router.js',
  './js/ui.js',
  './js/voice-parse.js',
  './js/classify.js',
  './js/version.js',
  './js/views/home.js',
  './js/views/add-edit.js',
  './js/views/item-detail.js',
  './js/views/locations.js',
  './js/views/categories.js',
  './js/views/settings.js',
  './js/components/photo-img.js',
  './js/components/item-card.js',
  './js/components/tag-input.js',
  './js/components/location-picker.js',
  './js/components/category-icon.js',
  './js/components/voice-input.js',
  './js/components/location-tree.js',
  './js/components/location-map.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(ASSETS)).catch(() => { /* 个别资源缺失不阻断安装 */ })
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(
      keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))
    )).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // 导航请求（hash 路由单页）一律回 index.html
  if (req.mode === 'navigate') {
    e.respondWith(
      caches.match('./index.html').then(r => r || fetch(req))
    );
    return;
  }

  // 其余：cache-first，miss 再走网络并回填
  e.respondWith(
    caches.match(req).then(cached => {
      if (cached) return cached;
      return fetch(req).then(resp => {
        if (resp && resp.ok && resp.type === 'basic') {
          const clone = resp.clone();
          caches.open(CACHE_NAME).then(c => c.put(req, clone));
        }
        return resp;
      }).catch(() => cached);
    })
  );
});

self.addEventListener('message', (e) => {
  const data = e.data || {};
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (data.type === 'GET_VERSION') {
    if (e.ports && e.ports[0]) e.ports[0].postMessage({ version: CACHE_VERSION });
  }
});
