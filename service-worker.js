const CACHE_NAME = "noble-marketplace-shell-v8";
const SHELL_FILES = [
  "./",
  "index.html",
  "style.css",
  "recommendations.css",
  "recommendations.js",
  "buyer-experience.css",
  "noble-3d.css",
  "admin-3d.css",
  "noble-brand-ad.css",
  "buyer-experience.js",
  "visual-search.js",
  "cookie-consent.css",
  "cookie-consent.js",
  "privacy.html",
  "script.js",
  "config.js",
  "currency.js",
  "cart.js",
  "cart.html",
  "checkout.js",
  "checkout.html",
  "product.js",
  "product.html",
  "my-orders.js",
  "my-orders.html",
  "partners.js",
  "partners.html",
  "affiliate.html",
  "affiliate-terms.html",
  "affiliate.css",
  "affiliate.js",
  "affiliate-admin.html",
  "affiliate-admin.js",
  "seller-settlement.html",
  "seller-settlement.css",
  "seller-settlement.js",
  "seller-settlement-terms.html",
  "chat-reports.html",
  "chat-reports.js",
  "messages.html",
  "chat.js",
  "pwa.js",
  "admin.html",
  "noble-icon.svg",
  "manifest.webmanifest"
];

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await Promise.allSettled(SHELL_FILES.map(file => cache.add(new Request(new URL(file, self.registration.scope), { cache: "reload" }))));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith("noble-marketplace-") && name !== CACHE_NAME).map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("push", event => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (_) {
    data = { body: event.data ? event.data.text() : "You have a new Noble Marketplace update." };
  }

  const title = data.title || "Noble Marketplace";
  const options = {
    body: data.body || "You have a new customer support message.",
    icon: new URL("noble-icon.svg", self.registration.scope).toString(),
    badge: new URL("noble-icon.svg", self.registration.scope).toString(),
    tag: data.tag || "noble-support-message",
    renotify: true,
    data: { url: data.url || "admin.html" }
  };

  // iOS web apps require a visible notification for each received push.
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "admin.html", self.registration.scope).toString();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if ("focus" in client) {
        if ("navigate" in client) await client.navigate(target);
        return client.focus();
      }
    }
    if (self.clients.openWindow) return self.clients.openWindow(target);
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET" || request.mode === "navigate" && new URL(request.url).origin !== self.location.origin) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    if (request.mode === "navigate") {
      try {
        const response = await fetch(request);
        if (response.ok) await cache.put(request, response.clone());
        return response;
      } catch (_) {
        return (await cache.match(request)) || (await cache.match(new URL("index.html", self.registration.scope).toString()));
      }
    }

    try {
      const response = await fetch(request);
      if (response.ok && !url.pathname.endsWith("/config.js")) await cache.put(request, response.clone());
      return response;
    } catch (_) {
      return (await cache.match(request)) || Response.error();
    }
  })());
});
