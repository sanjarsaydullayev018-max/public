/* Offline support. The app's files are kept in a cache named after the version, so the planner opens
 * without a connection. Change VERSION whenever any file changes: the browser then fetches the new
 * files in the background and the app offers a Reload. Google sign-in and Google's APIs are never cached. */
const VERSION = '1.0.1';
const CACHE = 'planner-' + VERSION, FONTS = 'planner-fonts';
const SHELL = ['./', 'index.html', 'planner.dc.html', 'manifest.webmanifest',
  'app/classical.css', 'app/app.css', 'app/google.js', 'app/calsync.js', 'app/merge.js', 'app/bridge.js', 'app/ui.js', 'app/dc-lite.js', 'app/main.js',
  'vendor/react.production.min.js', 'vendor/react-dom.production.min.js',
  'icons/favicon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('planner-') && k !== CACHE && k !== FONTS).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('message', e => { if (e.data === 'skip-waiting') self.skipWaiting(); });
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) {
    e.respondWith(caches.match(req, { ignoreSearch: true }).then(hit => hit || fetch(req).catch(() =>
      req.mode === 'navigate' ? caches.match('index.html', { ignoreSearch: true }) : Response.error())));
    return;
  }
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(caches.open(FONTS).then(async c => {
      const hit = await c.match(req);
      if (hit) return hit;
      const r = await fetch(req);
      if (r.ok || r.type === 'opaque') c.put(req, r.clone());
      return r;
    }));
  }
});
