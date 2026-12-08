// Service worker de Enfoque: recibe los avisos push y los muestra
// aunque la app esté cerrada o la pantalla apagada.
// Las rutas se calculan desde donde vive la app (sirve en GitHub Pages y en Netlify).
const BASE = self.registration.scope;
const enBase = (u) => new URL(String(u || '').replace(/^\//, ''), BASE).href;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { d = { title: 'Enfoque', body: event.data && event.data.text() }; }
  event.waitUntil(self.registration.showNotification(d.title || 'Enfoque', {
    body: d.body || '',
    icon: enBase('icons/icon-192.png'),
    badge: enBase('icons/badge-96.png'),
    tag: d.tag || undefined,
    renotify: !!d.tag,
    vibrate: [180, 90, 180],
    data: { url: enBase(d.url) }
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || BASE;
  event.waitUntil((async () => {
    const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const t of tabs) {
      if ('focus' in t) { await t.focus(); return; }
    }
    await self.clients.openWindow(url);
  })());
});

// Si no hay internet al abrir la app, muestra la última versión guardada.
self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return;
  event.respondWith((async () => {
    try {
      const r = await fetch(event.request);
      const c = await caches.open('enfoque');
      c.put(BASE, r.clone());
      return r;
    } catch (e) {
      return (await caches.match(BASE)) || Response.error();
    }
  })());
});
