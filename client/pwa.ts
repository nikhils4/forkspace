// Older versions installed a service worker (offline cache, push notifications). Remove it and its
// cache, so pages always come straight from Forkspace.
export function removeOldServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker
    .getRegistrations()
    .then((regs) => regs.forEach((r) => r.unregister()))
    .catch(() => {});
  if ('caches' in window)
    caches
      .keys()
      .then((keys) => keys.forEach((k) => caches.delete(k)))
      .catch(() => {});
}
