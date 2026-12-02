self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('push', event => {
  let payload = {};
  try { payload = event.data?.json() || {}; } catch {}
  const title = payload.title || 'BalanceIT';
  const options = {
    body: payload.body || 'You have a new household update.',
    icon: '/balanceit-logo.png',
    badge: '/balanceit-logo.png',
    tag: payload.tag || 'balanceit-update',
    renotify: true,
    data: { url: payload.url || '/#approvals' }
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const targetUrl = new URL(event.notification.data?.url || '/#approvals', self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (windows.length) {
      const client = windows[0];
      await client.focus();
      if ('navigate' in client) await client.navigate(targetUrl);
      return;
    }
    await self.clients.openWindow(targetUrl);
  })());
});
