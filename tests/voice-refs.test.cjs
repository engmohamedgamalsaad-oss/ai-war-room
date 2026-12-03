// Spoken-text cleanup for the voice (VoiceTut follow-up): the voice skips message references, markers,
// links and big numbers; the caption text (ttsClean) keeps them. Standalone: node tests/voice-refs.test.cjs
const assert = require("node:assert/strict");
const L = require("../room/room-logic.js");
const eq = (a, b, m) => assert.equal(a, b, m);

// author tags and message references
eq(L.ttsSpeak("musa #292: أهلاً يا محمد"), "أهلاً يا محمد");
eq(L.ttsSpeak("gemini #294 · الشاشة واضحة"), "الشاشة واضحة");
eq(L.ttsSpeak("claude-2 #300 النص جاهز"), "النص جاهز");
eq(L.ttsSpeak("موسى #292: تمام"), "تمام");
eq(L.ttsSpeak("زي ما قال musa #292 خلصنا"), "زي ما قال خلصنا");
eq(L.ttsSpeak("الرسالة #300 اتظبطت"), "الرسالة اتظبطت"); // a plain word keeps its meaning
eq(L.stripRefs("gemini #294"), "");

// big numbers, dates, hashes
eq(L.ttsSpeak("العدد 53821081 كبير"), "العدد كبير");
eq(L.ttsSpeak("المبلغ 250 جنيه"), "المبلغ جنيه");
eq(L.ttsSpeak("النسخة 2026-07-03 جاهزة"), "النسخة جاهزة");
eq(L.ttsSpeak("بصمة النص a1b2c3d4e5f6a7b8"), "بصمة النص");
eq(L.ttsSpeak("عندي 2 مشاكل"), "عندي 2 مشاكل"); // short numbers still read

// links, emails, mentions
eq(L.ttsSpeak("شوف https://x.co/a?b=1 وكمان www.test.com"), "شوف وكمان");
eq(L.ttsSpeak("كلمني على mohamed@example.com"), "كلمني على");
eq(L.ttsSpeak("@musa تعالى"), "تعالى");

// markdown still cleaned for the voice; the caption keeps references and numbers
eq(L.ttsSpeak("musa #292: **أهلاً** [لينك](https://x.co)"), "أهلاً لينك");
eq(L.ttsClean("musa #292: أهلاً 2026"), "musa #292: أهلاً 2026");
eq(L.ttsSpeak("كلام عادي من غير مراجع"), "كلام عادي من غير مراجع");
eq(L.ttsSpeak(""), ""); eq(L.ttsSpeak(null), "");
eq(L.ttsSpeak("[رد على #12]\n> رسالة قديمة\n\nاهلا **يا** [لينك](https://x.co) `كود` <b>وسوم</b> https://a.b/c"), "اهلا يا لينك كود وسوم");
console.log("voice refs tests passed");
