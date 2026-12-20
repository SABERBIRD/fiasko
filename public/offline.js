// Only the anonymous shell. Never cache credentialed requests or API replies.
const cacheName = "fiasko-shell-__VERSION__";
const paths = ["/join", "/student.js", "/style.css"];
self.addEventListener("install", (event) =>
  event.waitUntil(
    (async () => {
      const cache = await caches.open(cacheName);
      await cache.addAll(
        paths.map(
          (path) => new Request(path, { cache: "reload", credentials: "omit" }),
        ),
      );
    })(),
  ),
);
self.addEventListener("activate", (event) =>
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys())
        if (key.startsWith("fiasko-shell-") && key !== cacheName)
          await caches.delete(key);
      await self.clients.claim();
    })(),
  ),
);
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (
    event.request.method !== "GET" ||
    url.origin !== location.origin ||
    url.search ||
    !paths.includes(url.pathname)
  )
    return;
  event.respondWith(
    (async () =>
      (await (await caches.open(cacheName)).match(url.pathname)) ||
      fetch(event.request))(),
  );
});
