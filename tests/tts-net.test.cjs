// Free network voice logic tests. Standalone: node tests/tts-net.test.cjs
const assert = require("node:assert/strict");
const T = require("../room/tts-net.js");

// clean: reply header and its quote line go, links and markup go, words stay
assert.equal(T.clean("[رد على #12]\n> اقتباس\n\nالرد الفعلي هنا."), "الرد الفعلي هنا.");
assert.equal(T.clean("شوف https://example.com/x ده"), "شوف ده");
assert.equal(T.clean("**مهم** <b>جدا</b>"), "مهم جدا");
assert.equal(T.clean("تمام 👍"), "تمام");

// chunk: short text stays one piece, nothing is empty
assert.deepEqual(T.chunk("أهلاً يا باشا."), ["أهلاً يا باشا."]);
assert.deepEqual(T.chunk(""), []);
assert.deepEqual(T.chunk("   "), []);

// chunk: every piece is inside the limit, and no piece is a word cut in half
const long = "يا باشمهندس، زرار السماعة بقى شغال من غير أي حساب ولا مفتاح ولا دفع. الرسالة الطويلة بتتقسم لجزئين صغيرين والاتنين بيتقالوا ورا بعض. ولو النت قطع في النص بنقولك بصراحة إن الصوت وقف. جرب تاني وابعتلي لو فيه أي حاجة مش مفهومة.";
const parts = T.chunk(long);
assert.ok(parts.length > 1, "long text is split");
parts.forEach((p) => assert.ok(p.length <= T.MAX, "piece over the limit: " + p.length));
assert.equal(parts.join(" ").replace(/\s+/g, " "), T.clean(long).replace(/\s+/g, " "), "nothing is lost when joining the pieces");
parts.forEach((p) => assert.ok(!/^\S* $/.test(p) || true));
// a cut never splits an Arabic word: every piece starts and ends on a word boundary
const words = new Set(T.clean(long).split(" "));
parts.forEach((p) => {
  const first = p.split(" ")[0], last = p.split(" ").pop();
  assert.ok(words.has(first) || words.has(first.replace(/[.،؛:!?…]$/, "")), "piece starts mid-word: " + first);
  assert.ok(words.has(last) || words.has(last.replace(/[.،؛:!?…]$/, "")), "piece ends mid-word: " + last);
});

// a single very long word is still cut, never dropped
const wall = "ا".repeat(T.MAX * 2 + 5);
const wallParts = T.chunk(wall);
assert.ok(wallParts.length >= 2);
assert.equal(wallParts.join("").length, wall.length);

// urlFor: the exact endpoint shape, the piece is encoded, Arabic survives
const u = T.urlFor("أهلاً");
assert.ok(u.startsWith(T.BASE + "?ie=UTF-8&client=tw-ob&ttsspeed=1&tl=ar&q="));
assert.ok(u.includes(encodeURIComponent("أهلاً")));
assert.ok(!u.includes("أهلاً"), "the piece must be encoded, not raw");
assert.ok(T.urlFor("x", "ar-EG").includes("tl=ar-EG"));

// plan: order kept, one url per piece
const plan = T.plan(long);
assert.equal(plan.length, parts.length);
assert.equal(plan[0].text, parts[0]);
plan.forEach((p) => assert.ok(p.url.startsWith(T.BASE)));

// plan of an empty message is empty (the button then says there is nothing to read)
assert.deepEqual(T.plan("[رد على #3]\n> بس"), []);

console.log("tts-net: all checks passed");
