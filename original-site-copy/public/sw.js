const STATIC_CACHE = "net-lite-static-__BUILD_ID__";

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(STATIC_CACHE);
    await cache.addAll(["/manifest.webmanifest", "/offline.html"]);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter((name) => name === "net-lite-app-shell-v1" ||
        (name.startsWith("net-lite-static-") && name !== STATIC_CACHE))
      .map((name) => caches.delete(name)));

    await self.clients.claim();


  })());
});

// Cache static assets only for faster online loading. Navigations always use the network.
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(async () => {
      const cache = await caches.open(STATIC_CACHE);
      return (await cache.match("/offline.html")) || Response.error();
    }));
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
    icon: "/icons/net-lite-official-192.png",
    badge: "/icons/net-lite-notification-badge.svg",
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
