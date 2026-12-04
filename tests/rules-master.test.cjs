// rem92: one fixed rules place. Checks the file exists, is reachable by a stable URL, and is linked from the room page.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const R = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");

const rules = R("room/RULES.md");
const html = R("room/index.html");
const css = R("room/room.css");

const RAW = "https://raw.githubusercontent.com/engmohamedgamalsaad-oss/ai-war-room/main/room/RULES.md";
const BLOB = "https://github.com/engmohamedgamalsaad-oss/ai-war-room/blob/main/room/RULES.md";

assert.ok(rules.length > 500, "RULES.md has content");
assert.ok(rules.includes("قواعد غرفة الحرب"), "RULES.md has the Arabic title");
assert.ok(rules.includes(RAW), "RULES.md carries its own stable raw URL");
assert.ok(rules.includes("docs.google.com/document/d/1BkeRuZxYWnTr4l2WRpuYIa3yOH3DRIE035lMYLllKIE"),
  "RULES.md points at the Drive original");
assert.ok(rules.includes("إزاي كل مساعد يوصلها"), "RULES.md says how each assistant reaches it");

assert.ok(/<a class="ib" id="rulesb"[^>]*href="https:\/\/github\.com\/engmohamedgamalsaad-oss\/ai-war-room\/blob\/main\/room\/RULES\.md"/.test(html),
  "index.html links the rules from the header");
assert.ok(!html.includes('id="rulesbar"'), "no full-width rules bar above the room any more");
assert.ok(html.indexOf('id="rulesb"') < html.indexOf('<main id="view"></main>'),
  "the rules link sits in the header, above the room view");
assert.ok(/#rulesb\{/.test(css), "the header rules link is styled");

// the service worker must move its shell cache with the version, or a broken shell can stick on a phone
const sw = R("room/sw.js");
const ver = (html.match(/room\.js\?v=(rem\d+)/) || [])[1];
assert.ok(ver, "index.html carries a rem version");
assert.ok(sw.includes('var CACHE = "room-shell-' + ver + '"'), "sw.js cache name matches " + ver);

// no stale version left in the room bundle
for (const f of fs.readdirSync(path.join(__dirname, "..", "room"))) {
  if (!/\.(js|html|css|webmanifest)$/.test(f)) continue;
  const t = R("room/" + f);
  assert.ok(!t.includes("rem90"), "no rem90 left in room/" + f);
}

console.log("rules-master: ok");
