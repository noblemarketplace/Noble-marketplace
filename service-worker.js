const CACHE_NAME = "noble-marketplace-shell-v1";
const SHELL_FILES = [
  "./",
  "index.html",
  "style.css",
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