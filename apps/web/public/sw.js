const CACHE_NAME = "studyplanner-static-v7";
const CATALOG_CACHE_NAME = "studyplanner-catalog-v3";
const MAX_CACHE_ENTRIES = 100;
const PRECACHE = [
  "/manifest.webmanifest",
  "/sp-logo.svg?v=3",
  "/sp-emblem.svg?v=3",
  "/sp-emblem-still.png",
  "/notification-badge.png?v=3",
  "/apple-touch-icon.png?v=3",
  "/icon-192.png?v=3",
  "/icon-512.png?v=3",
  "/icon.svg?v=3",
];
const BYPASS_PREFIXES = ["/general-awareness-data/", "/ga-images/", "/api/", "/_next/", "/admin", "/reset-password", "/profile"];

async function trimCache(cache) {
  const keys = await cache.keys();
  if (keys.length <= MAX_CACHE_ENTRIES) return;
  const excess = keys.length - MAX_CACHE_ENTRIES;
  await Promise.all(keys.slice(0, excess).map((k) => cache.delete(k)));
}

async function precacheCatalogManifest() {
  try {
    const cache = await caches.open(CATALOG_CACHE_NAME);
    const res = await fetch("/catalog-bundles/manifest.json", { cache: "no-store" });
    if (!res.ok) return;
    await cache.put("/catalog-bundles/manifest.json", res.clone());
    const man = await res.json();
    if (man && typeof man.homeUrl === "string" && man.homeUrl) {
      const homeRes = await fetch(man.homeUrl);
      if (homeRes.ok) {
        await cache.put(man.homeUrl, homeRes);
      }
    }
  } catch {
    // Non-fatal during install if offline
  }
}

async function pruneStaleCatalogEntries(activeVersion) {
  if (!activeVersion) return;
  try {
    const cache = await caches.open(CATALOG_CACHE_NAME);
    const reqs = await cache.keys();
    const keepPrefix = `/catalog-bundles/${activeVersion}/`;
    await Promise.all(
      reqs.map((r) => {
        const p = new URL(r.url).pathname;
        if (p.startsWith("/catalog-bundles/") && p !== "/catalog-bundles/manifest.json" && !p.startsWith(keepPrefix)) {
          return cache.delete(r);
        }
        return Promise.resolve();
      })
    );
  } catch {}
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    Promise.all([
      caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE).catch(() => {})),
      precacheCatalogManifest(),
    ])
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  const keep = new Set([CACHE_NAME, CATALOG_CACHE_NAME]);
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !keep.has(k)).map((k) => caches.delete(k))))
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

  // Stale-while-revalidate for public app flags so maintenance/announcement updates smoothly
  if (url.pathname === "/api/catalog/flags") {
    event.respondWith(
      caches.open(CATALOG_CACHE_NAME).then((cache) =>
        cache.match(req).then((cached) => {
          const net = fetch(req)
            .then((res) => {
              if (res && res.ok) cache.put(req, res.clone()).catch(() => {});
              return res;
            })
            .catch(() => cached);
          return cached || net;
        })
      )
    );
    return;
  }

  // Versioned immutable catalog bundles: cache-first, zero origin/B2 reads on repeat visits
  if (url.pathname.startsWith("/catalog-bundles/") && url.pathname !== "/catalog-bundles/manifest.json") {
    event.respondWith(
      caches.open(CATALOG_CACHE_NAME).then((cache) =>
        cache.match(req).then((cached) => {
          if (cached) return cached;
          return fetch(req).then((res) => {
            if (res && res.ok) {
              cache.put(req, res.clone()).catch(() => {});
            }
            return res;
          });
        })
      )
    );
    return;
  }

  // Only the manifest changes at a stable URL. Use the stored copy offline.
  if (url.pathname === "/catalog-bundles/manifest.json") {
    event.respondWith((async () => {
      const cache = await caches.open(CATALOG_CACHE_NAME);
      try {
        const res = await fetch(req, { cache: "no-cache" });
        if (!res.ok) return (await cache.match(req)) || res;
        const manifest = await res.clone().json();
        if (!manifest.version || !manifest.homeUrl) throw new Error("Invalid catalog manifest");
        await cache.put(req, res.clone()).catch(() => {});
        await pruneStaleCatalogEntries(manifest.version);
        return res;
      } catch {
        return (await cache.match(req)) || Response.error();
      }
    })());
    return;
  }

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
    PRECACHE.includes(url.pathname + url.search) ||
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
      icon: "/icon-192.png?v=3",
      badge: "/notification-badge.png?v=3",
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
