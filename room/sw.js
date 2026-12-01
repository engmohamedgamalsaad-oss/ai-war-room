/* War Room service worker: caches the app shell only (html, css, js, icons) so the installed app opens fast.
   It never intercepts cross-origin traffic - the Worker API (war-room-write.workers.dev), GitHub and fonts bypass it entirely -
   and never caches POSTs, so live messages and polling always come from the network. */
var CACHE = "room-shell-rem25";
var SHELL = [
  "index.html", "room.css", "room.js", "room-logic.js",
  "icon-192.png", "icon-512.png", "maskable-192.png", "maskable-512.png",
  "mg-32.png", "mg-44.png", "mg-64.png", "mg-88.png", "apple-touch-icon.png"
];

function shellKey(u) { return SHELL.indexOf(u) >= 0 ? u : null; }

self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(SHELL); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) { return k.indexOf("room-shell-") === 0 && k !== CACHE ? caches.delete(k) : null; }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return; // writes and API posts go straight to the network
  var url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return; // Worker API, GitHub, fonts: never intercepted, never cached
  var path = url.pathname.replace(/^\/ai-war-room\/room\//, "");
  if (!shellKey(path)) return; // only the app shell is served from cache; everything else stays live
  e.respondWith(
    fetch(req).then(function (r) {
      if (r && r.ok) { var copy = r.clone(); caches.open(CACHE).then(function (c) { c.put(path, copy); }); }
      return r;
    }).catch(function () {
      return caches.match(path, { ignoreSearch: true });
    })
  );
});
