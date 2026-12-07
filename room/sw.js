/* War Room service worker: caches the app shell only (html, css, js, icons) so the installed app opens fast.
   It never intercepts cross-origin traffic - the Worker API (war-room-write.workers.dev), GitHub and fonts bypass it entirely -
   and never caches POSTs, so live messages and polling always come from the network. */
var CACHE = "room-shell-rem136";
var SHELL = [
  "index.html", "room.css", "room.js", "room-logic.js", "tts-net.js", "drawer.js", "voice-check.html", "council.html", "council-logic.js", "namaa-logic.js", "council-open.js",
  "icon-192.png", "icon-512.png", "maskable-192.png", "maskable-512.png",
  "mg-32.png", "mg-44.png", "mg-64.png", "mg-88.png", "apple-touch-icon.png"
];

function shellKey(u) { return SHELL.indexOf(u) >= 0 ? u : null; }

self.addEventListener("install", function (e) {
  // rem107: cache each shell file on its own. One missing file used to fail the whole install,
  // which left a phone with a half-written shell that could not open the room at all.
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return Promise.all(SHELL.map(function (u) { return c.add(u).catch(function () {}); }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) { return k.indexOf("room-shell-") === 0 && k !== CACHE ? caches.delete(k) : null; }));
    }).then(function () { return self.clients.claim(); })
      .then(function () {
        // rem107: a phone can sit on an old copy of the app for days. When a new copy takes over,
        // tell open pages which version is live so they reload once instead of running stale code.
        return self.clients.matchAll({ type: "window" }).then(function (list) {
          list.forEach(function (c) { try { c.postMessage({ type: "sw-version", cache: CACHE }); } catch (err) {} });
        });
      })
  );
});

// rem26: web push. Each push message becomes one notification; tapping it focuses an open room window or opens the room.
// Payload from the Worker: {"title": ..., "body": ..., "url": ..., "tag": ...} - all optional, everything falls back safely.
self.addEventListener("push", function (e) {
  var data = {};
  if (e.data) { try { data = e.data.json(); } catch (err) { try { data = { body: e.data.text() }; } catch (err2) {} } }
  var scope = self.registration.scope || self.location.href;
  e.waitUntil(self.registration.showNotification(typeof data.title === "string" && data.title ? data.title : "Brain Storm", {
    body: typeof data.body === "string" ? data.body : "",
    icon: new URL("icon-192.png?v=rem113", scope).href,
    badge: new URL("mg-88.png?v=rem113", scope).href,
    dir: "rtl",
    lang: "ar",
    tag: typeof data.tag === "string" && data.tag ? data.tag : "war-room",
    renotify: true,
    silent: false,
    vibrate: [200, 100, 200],
    data: { url: typeof data.url === "string" && data.url ? data.url : new URL("index.html#brain", scope).href }
  }));
});

self.addEventListener("notificationclick", function (e) {
  e.notification.close();
  var url = (e.notification.data && e.notification.data.url) || self.registration.scope;
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
      for (var i = 0; i < list.length; i++) {
        var c = list[i];
        if (c.url.indexOf(self.registration.scope) === 0 && "focus" in c) {
          if ("navigate" in c) { try { c.navigate(url); } catch (err) {} }
          return c.focus();
        }
      }
      return self.clients.openWindow(url);
    })
  );
});

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return; // writes and API posts go straight to the network
  var url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return; // Worker API, GitHub, fonts: never intercepted, never cached
  // rem107: opening the room must never end on a white screen. A navigation goes to the network first
  // and falls back to the cached page when the phone has no usable connection.
  if (req.mode === "navigate") {
    e.respondWith(fetch(req).catch(function () { return caches.match("index.html", { ignoreSearch: true }); }));
    return;
  }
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
