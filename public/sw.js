/* MOBILE-PWA-02 — hashed-asset cache + offline join fallback.
 * HTML navigations are never intercepted so deploys, CSP headers, and
 * server redirects (e.g. /teams → /dashboard#section-teams) always win (#1067).
 */
const CACHE = 'qesto-pwa-v7'
const SHELL = ['/icon-192.png', '/icon-512.png', '/favicon.svg', '/manifest.webmanifest']

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))),
    ).then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return
  const url = new URL(event.request.url)
  // Only intercept same-origin assets — cross-origin (Google Fonts, analytics,
  // Cloudflare beacons, etc.) must bypass the SW so they hit their real
  // host and CSP `font-src` / `style-src` rules apply correctly.
  if (url.origin !== self.location.origin) return
  if (url.pathname.startsWith('/api/')) return

  // Never intercept document navigations — the browser must follow HTTP
  // redirects (bare /teams → 302) and receive fresh CSP from _headers.
  if (event.request.mode === 'navigate' || event.request.destination === 'document') return
  if (url.pathname === '/teams' || url.pathname === '/teams/') return

  // Hashed assets are content-addressed and immutable — serve from cache if present,
  // otherwise fetch and cache. No need to revalidate since the hash changes on redeploy.
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/chunks/')) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        if (cached) return cached
        return fetch(event.request).then((response) => {
          // A removed chunk comes back as the SPA fallback (200 text/html). Never
          // cache that under an immutable asset URL or the tab stays broken.
          const type = response.headers.get('content-type') ?? ''
          if (response.ok && !type.includes('text/html')) {
            const copy = response.clone()
            caches.open(CACHE).then((c) => c.put(event.request, copy))
          }
          return response
        })
      }),
    )
    return
  }

  // Non-HTML same-origin assets (entry scripts, theme bootstrap, icons, …):
  // network-first. Never put text/html into Cache Storage — that is how stale
  // SPA shells and stale CSP survived across deploys.
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        const type = response.headers.get('content-type') ?? ''
        if (response.ok && !type.includes('text/html')) {
          const copy = response.clone()
          caches.open(CACHE).then((c) => c.put(event.request, copy))
        }
        return response
      })
      .catch(() => caches.match(event.request)),
  )
})

/* Push scaffold — no keys required until VAPID is configured server-side */
self.addEventListener('push', (event) => {
  let data = { title: 'Qesto', body: 'Session update', url: '/', tag: 'qesto-session' }
  try {
    data = { ...data, ...(event.data?.json() ?? {}) }
  } catch {
    /* non-JSON payload */
  }
  const options = {
    body: data.body ?? '',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: data.tag ?? 'qesto-session',
    renotify: true,
    data: {
      url: data.url ?? '/',
      sessionId: data.sessionId ?? null,
      inbox: data.inbox === true,
    },
    actions: data.sessionId
      ? [
          { action: 'open', title: 'Open session' },
          { action: 'dismiss', title: 'Dismiss' },
        ]
      : [],
  }
  event.waitUntil(self.registration.showNotification(data.title ?? 'Qesto', options))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  if (event.action === 'dismiss') return
  const url = event.notification.data?.url ?? '/'
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client && client.url.includes(url)) {
          return client.focus()
        }
      }
      return self.clients.openWindow(url)
    }),
  )
})
