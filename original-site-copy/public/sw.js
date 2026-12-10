self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: event.data ? event.data.text() : "" };
  }

  const title = typeof payload.title === "string" && payload.title.trim()
    ? payload.title.trim()
    : "Net Lite – نت لايت";
  const body = typeof payload.body === "string" ? payload.body : "";
  const rawUrl = typeof payload.url === "string" ? payload.url : "/";
  const target = new URL(rawUrl, self.location.origin);
  const safeUrl = target.origin === self.location.origin
    ? target.pathname + target.search + target.hash
    : "/";

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      tag: typeof payload.tag === "string" ? payload.tag : undefined,
      data: { url: safeUrl },
      dir: "rtl",
      lang: "ar",
      renotify: false,
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const rawUrl = event.notification.data && typeof event.notification.data.url === "string"
    ? event.notification.data.url
    : "/";
  const target = new URL(rawUrl, self.location.origin);
  const safeUrl = target.origin === self.location.origin
    ? target.href
    : self.location.origin + "/";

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
