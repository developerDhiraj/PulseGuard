self.addEventListener('push', e => {
  let d = {}; try { d = e.data.json(); } catch { d = { title: 'PulseGuard', body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'PulseGuard alert', {
    body: d.body || '', tag: d.url || 'pulseguard', renotify: true, data: { url: d.url || '/' },
    icon: 'data:image/svg+xml,' + encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'><rect width='32' height='32' rx='8' fill='#6366f1'/><path d='M5 17h6l3-7 4 13 3-6h6' stroke='white' stroke-width='2.6' fill='none'/></svg>"),
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(clients.matchAll({ type: 'window' }).then(list => {
    for (const c of list) if ('focus' in c) { c.navigate(e.notification.data.url); return c.focus(); }
    return clients.openWindow(e.notification.data.url);
  }));
});
