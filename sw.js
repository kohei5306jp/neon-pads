// オフラインでも開けるようにするためのキャッシュ（ページ本体はネット優先で最新を取得）
const CACHE = 'neon-studio-v20';
const FILES = ['./', './index.html', './manifest.webmanifest', './icon-180.png', './icon-192.png', './icon-512.png',
  './pads/', './pads/index.html', './remix/', './remix/index.html', './remix/vinyl-512.png', './remix/reggae-horn.mp3', './remix/hh/hh01.mp3', './remix/hh/hh02.mp3', './remix/hh/hh03.mp3', './remix/hh/hh04.mp3', './remix/hh/hh05.mp3', './remix/hh/hh06.mp3', './remix/hh/hh07.mp3', './remix/hh/hh08.mp3', './remix/hh/hh09.mp3', './remix/hh/hh10.mp3', './remix/hh/hh11.mp3', './remix/hh/hh12.mp3', './remix/hh/hh13.mp3', './remix/hh/hh14.mp3', './remix/hh/hh15.mp3'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)).catch(() => {}); return r; })
    .catch(() => caches.match(e.request).then(r => r || caches.match('./index.html'))));
});
