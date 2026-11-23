/* Service worker KÓNÉCT : l'interface démarre même avec un réseau faible ; les données viennent toujours du serveur. */
const CACHE = 'konect-shell-v5';
const SHELL = ['./', 'index.html', 'app.css', 'app.js', 'client.js', 'shop.js', 'driver.js', 'admin.js', 'start.js', 'vendor/leaflet.js', 'vendor/leaflet.css', 'vendor/qrcode.js', 'vendor/jsQR.js', 'fonts/bricolage.woff2', 'icons/icon-192.png', 'icons/badge-96.png'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || !url.pathname.startsWith('/app/') || url.pathname.endsWith('.apk')) return;
  // Réseau d'abord pour avoir la dernière version ; le cache sert quand le réseau manque.
  e.respondWith(fetch(e.request).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request).then((r) => r || caches.match('index.html'))));
});

/* Notifications envoyées par le serveur (Web Push) : affichées même application fermée. */
self.addEventListener('push', (e) => {
  let d = {};
  try {
    d = e.data ? e.data.json() : {};
  } catch {
    d = { body: e.data ? e.data.text() : '' };
  }
  e.waitUntil(
    self.registration.showNotification(d.title || 'KÓNÉCT', {
      body: d.body || '',
      icon: 'icons/icon-192.png',
      badge: 'icons/badge-96.png',
      tag: d.tag || undefined,
      renotify: Boolean(d.tag),
      data: { url: d.url || '#/notifications' },
    }),
  );
});
/* Toucher la notification ouvre l'application sur le bon écran, ou la ramène devant si elle est déjà ouverte. */
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = new URL(e.notification.data?.url || '#/notifications', self.registration.scope).href;
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (list) => {
      const open = list.find((c) => c.url.startsWith(self.registration.scope));
      if (open) {
        await open.focus();
        return open.navigate ? open.navigate(target) : open.postMessage({ go: e.notification.data?.url });
      }
      return self.clients.openWindow(target);
    }),
  );
});
