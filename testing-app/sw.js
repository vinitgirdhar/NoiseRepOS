// Network-first app shell cache so the installed PWA opens offline.
const C = 'noiserep-dev-v20';
const SHELL = ['./', 'index.html', 'style.css', 'app.css', 'landing.js', 'weave.js', 'sdk/ble-sdk.js', 'app.js', 'day.js', 'noise.js', 'link.js', 'bandlog.js', 'settings.js', 'store.js', 'audit.js', 'ui.js', 'raw.js', 'progress-view.js', 'manifest.webmanifest', 'icon.svg', 'icon-180.png', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(C).then((c) => c.addAll(SHELL))));
// Older copies must go: caches.match() searches the oldest cache first, so offline would open the old app.
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((all) => Promise.all(all.filter((k) => k !== C).map((k) => caches.delete(k))))));
self.addEventListener('fetch', (e) => {
  e.respondWith(fetch(e.request).then((r) => {
    const copy = r.clone();
    caches.open(C).then((c) => c.put(e.request, copy));
    return r;
  }).catch(() => caches.match(e.request)));
});
