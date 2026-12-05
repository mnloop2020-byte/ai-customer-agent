// Service worker (Part 4b): Push alerts only. No fetch handler, no caching, no offline mode.
// Payload (src/modules/notifications/push.ts → PushPayload): { title, body, url, tag, silent, vibrate? }.
// The payload never carries message text; `tag` is the conversation id, so a newer alert replaces an older one.

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

/**
 * Only same-origin app paths are opened. The value is parsed first and its origin compared, because the URL
 * parser strips tabs/newlines: "/\t/host" would otherwise pass a string check and become "//host".
 */
function safePath(value) {
  if (typeof value !== "string" || !value.startsWith("/") || /[\\\s]/.test(value)) return "/inbox";
  try {
    const url = new URL(value, self.location.origin);
    return url.origin === self.location.origin ? url.pathname + url.search + url.hash : "/inbox";
  } catch {
    return "/inbox";
  }
}

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const silent = data.silent === true;
  const tag = typeof data.tag === "string" ? data.tag : "";
  const options = {
    body: typeof data.body === "string" ? data.body : "",
    tag,
    renotify: tag !== "", // a second alert for the same conversation still makes a sound (unless silent)
    silent,
    icon: "/icons/icon-192.png",
    badge: "/icons/badge-96.png",
    data: { url: safePath(data.url) },
  };
  // A notification may not be silent and vibrate at the same time (the browser throws).
  if (!silent && Array.isArray(data.vibrate)) options.vibrate = data.vibrate;
  // Always show something: Safari ends the subscription when a push shows no notification.
  const title = typeof data.title === "string" && data.title ? data.title : "Customer Agent";
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url ?? "/inbox", self.location.origin);
  const conversationPath = event.notification.tag ? `/inbox/${encodeURIComponent(event.notification.tag)}` : null;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      // A window already showing this conversation: bring it forward instead of opening another.
      const open = windows.find((client) => {
        const url = new URL(client.url);
        return url.origin === target.origin && (url.pathname === target.pathname || url.pathname === conversationPath);
      });
      if (open) return open.focus();
      return self.clients.openWindow(target.href);
    })(),
  );
});
