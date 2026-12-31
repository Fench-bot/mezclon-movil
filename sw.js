importScripts("version.js");
const CACHE = "mezclon-movil-" + VERSION;
const ASSETS = ["./", "index.html", "style.css", "app.js", "paquete.js", "analysis.js", "version.js", "manifest.json",
  "icons/icon-192.png", "icons/icon-512.png", "icons/maskable-512.png", "icons/apple-180.png", "icons/logo-96.png", "fonts/Anton-Regular.ttf", "fonts/FiraSans-Regular.ttf", "fonts/FiraSans-SemiBold.ttf", "fonts/FiraSans-Bold.ttf"];
self.addEventListener("install", e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS.map(a => new Request(a, { cache: "reload" }))))));
self.addEventListener("activate", e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("mezclon-movil-") && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("message", e => { if (e.data === "skip") self.skipWaiting(); });
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET") return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request)));
});
