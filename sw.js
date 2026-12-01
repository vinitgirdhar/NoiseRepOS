// Network-first app shell cache so the home-screen app opens offline.
const C = 'noiserep-v7';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'noise.js', 'vitals.js', 'scores.js', 'store.js', 'ui.js', 'screens.js', 'raw.js', 'calendar.js', 'link.js', 'progress-view.js', 'manifest.webmanifest', 'icon.svg'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(C).then((c) => c.addAll(SHELL))));
self.addEventListener('fetch', (e) => {
  e.respondWith(fetch(e.request).then((r) => {
    const copy = r.clone();
    caches.open(C).then((c) => c.put(e.request, copy));
    return r;
  }).catch(() => caches.match(e.request)));
});
