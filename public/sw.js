// Cache versioned bundles only. Browsers handle other static assets normally.
const RUNTIME_CACHE = 'duet-runtime-v6';

self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()));

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => /^duet-(shell|runtime)-/.test(k) && k !== RUNTIME_CACHE).map((k) => caches.delete(k))
        )
      )
  );
  self.clients.claim();
});

function offlinePage() {
  return new Response(
    '<!doctype html><html><body style="font-family:sans-serif;background:#18141c;color:#fff;padding:2rem;text-align:center"><h2>You are offline</h2><p>Duet requires an active internet connection for live synchronized playback.</p></body></html>',
    { headers: { 'Content-Type': 'text/html' } }
  );
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Never cache API, Socket.IO, or third-party media streams
  if (
    event.request.method !== 'GET' ||
    event.request.headers?.has('range') ||
    ['/robots.txt', '/sitemap.xml'].includes(url.pathname) ||
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/socket.io/') ||
    url.origin !== self.location.origin
  ) {
    return;
  }

  // Navigation: network-first — never serve a stale index.html while online.
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request, { cache: 'no-cache' })
        .catch(() => offlinePage())
    );
    return;
  }

  if (!url.pathname.startsWith('/assets/') || !/-[\w-]{8}\.[\w]+$/.test(url.pathname)) return;

  // Stream the network response immediately. A slow disk must not block rendering.
  const result = caches.open(RUNTIME_CACHE).catch(() => null).then(async cache => {
    const cached = await cache?.match(event.request).catch(() => undefined);
    if (cached) return { response: cached };
    const response = await fetch(event.request);
    if (cache && response.ok && response.status !== 206 && !response.headers.get('content-type')?.includes('text/html')) {
      const write = cache.put(event.request, response.clone()).catch(() => {});
      return { response, write };
    }
    return { response };
  });
  event.respondWith(result.then(({ response }) => response));
  event.waitUntil?.(result.then(({ write }) => write).catch(() => {}));
});

self.addEventListener('push', (event) => {
  try {
    const { title, message, roomId } = event.data.json();
    if (!/^[A-Z2-9]{6}$/.test(roomId)) return;
    event.waitUntil(self.registration.showNotification(title, {
      body: message, icon: '/duet-icon.svg', tag: `party-${roomId}-${message}`, data: { roomId },
    }));
  } catch { /* Ignore malformed notifications. */ }
});

self.addEventListener('notificationclick', (event) => {
  const roomId = event.notification.data?.roomId;
  event.notification.close();
  if (/^[A-Z2-9]{6}$/.test(roomId)) event.waitUntil(clients.openWindow(`/party/${roomId}`));
});
