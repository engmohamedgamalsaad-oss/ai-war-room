/* Free network voice for the room's listen button (rem94). No account, no key, no payment, nothing stored.
   It asks Google's public speech endpoint for one short MP3 per piece of text and plays the pieces in order
   through an <audio> element. Two honest limits are built in: the endpoint takes roughly 200 characters per
   request, so text is split at sentence or word boundaries, and the endpoint is undocumented, so a busy or
   blocked network can refuse - the room keeps the device voice as the other route and says so plainly.
   Browser and Node both load this file; tests run it standalone (node tests/tts-net.test.cjs). */
(function (root) {
  "use strict";

  var MAX = 180;                        // characters per request, under the endpoint's ~200 limit
  var BASE = "https://translate.google.com/translate_tts";
  var LANG = "ar";                      // reads Egyptian-Arabic text in Arabic letters; the phone's own voice is used first when it exists

  // Room text -> something worth saying: drop the reply header, links, markup and emoji, keep the words.
  function clean(text) {
    var s = String(text == null ? "" : text);
    s = s.replace(/^\s*\[[^\]\n]{0,80}\]\s*\n?/, " ");        // [رد على #12]
    s = s.replace(/^\s*(>\s?[^\n]*\n?)+/, " ");                // the quoted line under it
    s = s.replace(/https?:\/\/\S+/g, " ");
    s = s.replace(/<[^>]{1,200}>/g, " ");
    s = s.replace(/[*_`#>|]/g, " ");
    s = s.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, " ");
    return s.replace(/\s+/g, " ").trim();
  }

  // Split into pieces of at most `max` characters: prefer a sentence end, then a space, and never cut a word
  // when the piece is long enough to be worth keeping.
  function chunk(text, max) {
    max = Number(max) > 0 ? Number(max) : MAX;
    var rest = clean(text), out = [];
    while (rest.length > max) {
      var win = rest.slice(0, max), cut = -1;
      var m = win.match(/^[\s\S]*[.!?؟…،؛:]/);
      if (m && m[0].trim().length >= Math.floor(max * 0.4)) cut = m[0].length;
      if (cut < 0) { var sp = win.lastIndexOf(" "); if (sp > Math.floor(max * 0.3)) cut = sp; }
      if (cut < 0) cut = max;
      var piece = rest.slice(0, cut).trim();
      if (piece) out.push(piece);
      rest = rest.slice(cut).replace(/^\s+/, "");
    }
    if (rest.trim()) out.push(rest.trim());
    return out;
  }

  function urlFor(piece, lang) {
    return BASE + "?ie=UTF-8&client=tw-ob&ttsspeed=1&tl=" + (lang || LANG) + "&q=" + encodeURIComponent(piece);
  }

  // What the player should queue for this message: [{text, url}], in order.
  function plan(text, max) {
    return chunk(text, max).map(function (piece) { return { text: piece, url: urlFor(piece) }; });
  }

  var API = { MAX: MAX, BASE: BASE, LANG: LANG, clean: clean, chunk: chunk, urlFor: urlFor, plan: plan };
  root.TtsNet = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : globalThis);
