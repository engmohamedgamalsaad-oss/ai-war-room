// Arabic voice detection (Android Chrome reports nothing until its TTS engine loads): languages in any case or
// separator, a name-only voice, and the report the notice is built from.
const assert = require("node:assert/strict");
const L = require("../room/room-logic.js");

const v = (lang, name) => ({ lang: lang, name: name || "voice" });

assert.equal(L.isArabicVoice(v("ar")), true);
assert.equal(L.isArabicVoice(v("ar-EG")), true);
assert.equal(L.isArabicVoice(v("AR_eg")), true);
assert.equal(L.isArabicVoice(v("ar-SA")), true);
assert.equal(L.isArabicVoice(v("en-US")), false);
assert.equal(L.isArabicVoice(v("", "Arabic (Egypt)")), true);      // engine reports no lang, name says Arabic
assert.equal(L.isArabicVoice(v("", "Google US English")), false);

// Egyptian preferred, then any Arabic
assert.equal(L.pickArabicVoice([v("ar-SA", "Arabic"), v("ar-EG", "Egyptian")]).voice.name, "Egyptian");
assert.equal(L.pickArabicVoice([v("ar-SA", "Arabic")]).voice.name, "Arabic");
assert.equal(L.pickArabicVoice([v("en-US", "English")]).hasArabic, false);
assert.equal(L.pickArabicVoice([]).hasArabic, false);
assert.equal(L.pickArabicVoice(null).hasArabic, false);

// report shape used by the page and by voice-check
const r = L.voiceReport([v("en-US", "English"), v("ar-EG", "Egyptian"), v("AR_SA", "Arabic")]);
assert.equal(r.count, 3);
assert.equal(r.arabicCount, 2);
assert.equal(r.egyptianCount, 1);
assert.equal(r.hasArabic, true);
assert.equal(r.hasEgyptian, true);
assert.equal(L.voiceReport([]).count, 0);
console.log("voice detect tests passed");
