const CACHE_NAME = "studyplanner-static-v2";
const MAX_CACHE_ENTRIES = 80;
const PRECACHE = ["/manifest.webmanifest", "/icon-192.png", "/icon-512.png", "/icon.svg"];
const BYPASS_PREFIXES = ["/api/", "/_next/", "/admin", "/reset-password", "/profile"];

async function trimCache(cache) {
  const keys = await cache.keys();
  if (keys.length <= MAX_CACHE_ENTRIES) return;
  const excess = keys.length - MAX_CACHE_ENTRIES;
  await Promise.all(keys.slice(0, excess).map((k) => cache.delete(k)));
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE).catch(() => {}))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (BYPASS_PREFIXES.some((p) => url.pathname.startsWith(p))) return;

  // Network-first for HTML navigations without storing dynamic SSR routes in static cache
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req).catch(() =>
        caches.match(req).then((hit) => hit || caches.match("/manifest.webmanifest"))
      )
    );
    return;
  }

  // Stale-while-revalidate strictly for static PWA icons & vocab bundles
  if (
    url.pathname === "/manifest.webmanifest" ||
    url.pathname.startsWith("/icon") ||
    url.pathname.startsWith("/vocab/")
  ) {
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) =>
        cache.match(req).then((cached) => {
          const net = fetch(req)
            .then((res) => {
              if (res && res.ok) {
                cache.put(req, res.clone()).then(() => trimCache(cache)).catch(() => {});
              }
              return res;
            })
            .catch(() => cached);
          return cached || net;
        })
      )
    );
  }
});

self.addEventListener("push", (event) => {
  let payload = { title: "StudyPlanner", body: "You have a new study reminder.", href: "/" };
  try {
    const data = event.data ? event.data.json() : null;
    if (data && typeof data === "object") {
      payload = {
        title: String(data.title || payload.title),
        body: String(data.body || payload.body),
        href: String(data.href || payload.href),
      };
    }
  } catch {
    const txt = event.data ? event.data.text() : "";
    if (txt) payload.body = txt;
  }
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      data: { href: payload.href },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const href = (event.notification.data && event.notification.data.href) || "/";
  const targetUrl = new URL(href, self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ("focus" in client) {
          client.navigate(targetUrl).catch(() => {});
          return client.focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
      return undefined;
    })
  );
});
