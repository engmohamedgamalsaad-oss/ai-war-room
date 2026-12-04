// rem94: the room must open on a phone even with a bad network or a half-written saved copy.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const R = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");

const sw = R("room/sw.js");
const html = R("room/index.html");

assert.ok(/SHELL\.map\(function \(u\) \{ return c\.add\(u\)\.catch\(function \(\) \{\}\); \}\)/.test(sw),
  "sw install caches each shell file on its own");
assert.ok(!/c\.addAll\(SHELL\)/.test(sw), "sw install no longer fails as a block");
assert.ok(/req\.mode === "navigate"/.test(sw), "sw handles navigations");
assert.ok(/caches\.match\("index\.html", \{ ignoreSearch: true \}\)/.test(sw), "navigation falls back to the cached page");
assert.ok(/wrfail/.test(html) && /wrfix/.test(html), "page has a recovery panel");
assert.ok(/getRegistrations/.test(html), "recovery clears the service worker");
assert.ok(/caches\.keys\(\)/.test(html), "recovery clears the saved copy");

assert.ok(/sw-version/.test(sw) && /sw-version/.test(html), "the worker tells the page which version is live");
assert.ok(/location\.reload\(\)/.test(html), "a page on an old copy reloads once");

// a bare room link opens the chat, not the dashboard
assert.ok(/if \(location\.hash\) return;/.test(html) && /#brain/.test(html), "a link without a hash is routed to the chat");
assert.ok(html.indexOf("if (location.hash) return;") < html.indexOf("room.js?v="), "the routing runs before the app script");
assert.ok(/اضغط لتحديث الصفحة/.test(html), "the recovery button says what it does");

console.log("room-open: ok");
