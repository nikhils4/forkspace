// Forkspace no longer uses a service worker (the Mac app does notifications now). A browser that
// installed the old one fetches this file on its next update check: it clears the old cache,
// removes itself, and reloads open pages so they come straight from Forkspace again.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil(
    (async () => {
      for (const k of await caches.keys()) await caches.delete(k);
      await self.registration.unregister();
      for (const c of await self.clients.matchAll({ type: 'window' })) c.navigate(c.url).catch(() => {});
    })(),
  );
});
