const STATIC_CACHE = "net-lite-static-v3";
const APP_SHELL_CACHE = "net-lite-app-shell-v1";
const APP_ROUTE = /^\/(?:dashboard|customers|subscriptions|bookings|renewals|invoices|debts|groups|search|archive|packages|settings|subscription|assistant|report-issue|platform)(?:\/|$)/;
const OFFLINE_URL = "/offline.html";

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(STATIC_CACHE);
    await cache.addAll([OFFLINE_URL, "/manifest.webmanifest"]);
    await self.skipWaiting();
  })());
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "NET_LITE_CLEAR_APP_SHELL") {
    event.waitUntil(caches.delete(APP_SHELL_CACHE));
  }
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    const hasPreviousAppCache = names.some(
      (name) => name.startsWith("net-lite-static-") && name !== STATIC_CACHE,
    );

    await Promise.all(names
      .filter((name) => name.startsWith("net-lite-static-") && name !== STATIC_CACHE)
      .map((name) => caches.delete(name)));

    await self.clients.claim();

    // A previous app build may still be running in already-open tabs. In
    // particular, old linked-account code could revoke a session during
    // temporary-client cleanup. Once a replacement worker is active, reload
    // those existing app windows so they stop executing the obsolete bundle.
    // Do this only when upgrading an existing cached app, not on first install.
    if (hasPreviousAppCache) {
      const windows = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      await Promise.all(windows.map(async (client) => {
        try {
          const url = new URL(client.url);
          if (url.origin === self.location.origin && "navigate" in client) {
            await client.navigate(url.href);
          }
        } catch {
          // A single closed or unavailable window must not block activation.
        }
      }));
    }
  })());
});

// Cache only same-origin static assets. Never cache navigations, API responses,
// Supabase data, authenticated HTML, or mutation requests.
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        // The authenticated TanStack route is ssr:false: this document is the
        // generic app shell, not customer or account data.
        if (response.ok && APP_ROUTE.test(url.pathname) &&
            (response.headers.get("content-type") || "").includes("text/html") &&
            !/no-store/i.test(response.headers.get("cache-control") || "")) {
          const cache = await caches.open(APP_SHELL_CACHE);
          await cache.put(new URL("/__net-lite-app-shell__", self.location.origin).href, response.clone());
          await cache.put(request, response.clone());
        }
        return response;
      } catch {
        const appCache = await caches.open(APP_SHELL_CACHE);
        const cachedRoute = await appCache.match(request);
        const cachedShell = cachedRoute || await appCache.match(new URL("/__net-lite-app-shell__", self.location.origin).href);
        if (cachedShell) return cachedShell;
        const cachedOffline = await caches.match(OFFLINE_URL);
        return cachedOffline || new Response("أنت غير متصل بالإنترنت.", {
          status: 503,
          headers: { "Content-Type": "text/plain; charset=utf-8" },
        });
      }
    })());
    return;
  }

  if (
    url.pathname.startsWith("/api/") ||
    url.pathname === "/sw.js" ||
    !/\.(?:js|css|woff2?|ttf|otf|svg|png|jpe?g|webp|ico|webmanifest)$/i.test(url.pathname)
  ) return;

  event.respondWith((async () => {
    const cache = await caches.open(STATIC_CACHE);
    const cached = await cache.match(request);
    if (cached) return cached;

    const response = await fetch(request);
    if (response.ok && response.type === "basic") {
      await cache.put(request, response.clone());
    }
    return response;
  })());
});

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: event.data ? event.data.text() : "" };
  }
  const title = typeof payload.title === "string" && payload.title.trim() ? payload.title.trim() : "Net Lite – نت لايت";
  const body = typeof payload.body === "string" ? payload.body : "";
  const rawUrl = typeof payload.url === "string" ? payload.url : "/";
  const target = new URL(rawUrl, self.location.origin);
  const safeUrl = target.origin === self.location.origin ? target.pathname + target.search + target.hash : "/";
  event.waitUntil(self.registration.showNotification(title, {
    body,
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    tag: typeof payload.tag === "string" ? payload.tag : undefined,
    data: { url: safeUrl },
    dir: "rtl",
    lang: "ar",
    renotify: false,
  }));
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const rawUrl = event.notification.data && typeof event.notification.data.url === "string" ? event.notification.data.url : "/";
  const target = new URL(rawUrl, self.location.origin);
  const safeUrl = target.origin === self.location.origin ? target.href : self.location.origin + "/";
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if ("focus" in client) {
        await client.focus();
        if ("navigate" in client) await client.navigate(safeUrl);
        return;
      }
    }
    await self.clients.openWindow(safeUrl);
  })());
});
