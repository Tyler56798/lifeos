// LifeOS service worker: PWA lifecycle + Web Push (nag engine, supplement
// confirmations, water pace, weigh-in reminders).

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let data = {};
  if (event.data) {
    try {
      data = event.data.json();
    } catch {
      data = { body: event.data.text() };
    }
  }
  // Always show something: a silent push under userVisibleOnly lets the
  // browser count a strike against the site and eventually revoke push.
  event.waitUntil(
    self.registration.showNotification(data.title ?? "LifeOS", {
      body: data.body ?? "Open LifeOS",
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      // Same tag replaces the earlier nag instead of stacking; renotify still buzzes.
      tag: data.tag ?? undefined,
      renotify: !!data.tag,
      data: { url: data.url ?? "/" },
    })
  );
});

// The push service rotated or expired this device's subscription. Re-subscribe
// with the same key and tell the server, so the owner never has to re-tap.
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      let key = event.oldSubscription?.options?.applicationServerKey ?? null;
      if (!key) {
        const res = await fetch("/api/push/subscribe");
        if (!res.ok) return;
        const { publicKey } = await res.json();
        key = b64ToUint8(publicKey);
      }
      const sub = await self.registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: key,
      });
      await fetch("/api/push/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(sub.toJSON()),
      });
    })().catch((err) => console.error("[sw] resubscribe failed", err))
  );
});

function b64ToUint8(base64) {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data?.url ?? "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ("focus" in client) {
          client.navigate(url);
          return client.focus();
        }
      }
      return self.clients.openWindow(url);
    })
  );
});
