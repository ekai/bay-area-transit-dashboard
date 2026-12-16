/**
 * Service worker for the Home Screen app — push notifications only. It deliberately has no fetch
 * handler: the dashboard is live data, and a caching worker would serve stale pages and code.
 */

/** Nothing is cached, so a new version can take over straight away. */
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { body: event.data ? event.data.text() : '' }
  }
  /** iOS revokes push for a site that receives a push without showing a notification. */
  event.waitUntil(
    (async () => {
      await self.registration.showNotification(data.title || 'Bay Area Transit Dashboard', {
        body: data.body || '',
        tag: data.tag,
        icon: '/icon-192.png',
        badge: '/icon-192.png',
        data: { url: data.url || '/' },
      })
      /** Tell open pages a notification arrived, so the test button can retire once it worked. */
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      for (const w of windows) w.postMessage({ type: 'push-shown', tag: data.tag })
    })()
  )
})

/**
 * Tapping a notification brings the dashboard forward, opening it if it isn't running, at the card
 * the alert came from.
 */
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = (event.notification.data && event.notification.data.url) || '/'
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      for (const w of windows) {
        if ('focus' in w) {
          /** The page scrolls to the card the link names (src/lib/cardLink.ts). */
          w.postMessage({ type: 'open-url', url })
          return w.focus()
        }
      }
      return self.clients.openWindow(url)
    })()
  )
})
