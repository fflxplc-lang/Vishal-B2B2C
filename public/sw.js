/* BOSS service worker. It does one thing: show a reminder the server
   pushed, and open BOSS on the right screen when it is clicked. It caches
   nothing and answers no requests, so it cannot serve a stale page. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = { title: 'BOSS', body: event.data ? event.data.text() : '' }; }
  // Shown, then closed by itself after 3 seconds (04-12-2026); the reminder is still in BOSS's bell.
  const tag = data.tag || ('boss-' + Date.now());
  event.waitUntil(self.registration.showNotification(data.title || 'BOSS', {
    body: data.body || '',
    tag,
    data: { url: data.url || '/' },
    requireInteraction: false,
  }).then(() => new Promise((done) => setTimeout(done, 3000)))
    .then(() => self.registration.getNotifications({ tag }))
    .then((list) => list.forEach((n) => n.close()))
    .catch(() => {}));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    /* Never a client's form or support page (?doc= / ?support=), even one opened in the adviser's own
       browser: that page holds only one record, and "open this screen" there drew the CRM over the
       form (04-12-2026). Such a tab is passed over; with no CRM tab open, a new one is opened. */
    for (const c of all) {
      const u = new URL(c.url);
      if (u.origin === self.location.origin && !u.searchParams.has('doc') && !u.searchParams.has('support')) {
        await c.focus();
        c.postMessage({ type: 'boss-open', url });
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});
