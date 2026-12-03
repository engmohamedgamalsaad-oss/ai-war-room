/* NAMAA Egyptian voice client logic (draft, zero cost, no accounts). Pure helpers: the Gradio queue
   protocol pieces, SSE event parsing, per-assistant generation params, the audio URL builder, and the
   fallback decision. The browser side (council.html) does the actual fetch/EventSource/Audio work.
   Browser and Node both load this file; tests run it standalone. */
(function (root) {
  "use strict";

  var DEFAULT_BASE = "https://omarelshehy-namaa-egyptian-voice.hf.space";

  // queue/join body. data order matches /gradio_api/info for /generate_tts_audio:
  // [text, audio_prompt_path(null = default reference voice), exaggeration, temperature, seed, cfgw]
  function joinBody(text, params, sessionHash, fnIndex) {
    var p = params || {};
    return JSON.stringify({
      data: [String(text || ""), null,
        num(p.exaggeration, 0.5), num(p.temperature, 0.8), num(p.seed, 0), num(p.cfgw, 0.5)],
      fn_index: fnIndex == null ? 2 : fnIndex,
      session_hash: String(sessionHash || "namaa")
    });
  }
  function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }

  // Parse one SSE line block from queue/data. Returns { msg, eventId, audioUrl, error, rank, eta } or null.
  function parseSse(block, base) {
    var out = null;
    String(block || "").split("\n").forEach(function (line) {
      if (line.indexOf("data: ") !== 0) return;
      var j; try { j = JSON.parse(line.slice(6)); } catch (e) { return; }
      if (!j || !j.msg) return;
      out = out || {};
      out.msg = j.msg; out.eventId = j.event_id || null;
      if (j.msg === "estimation") { out.rank = j.rank; out.eta = j.rank_eta != null ? j.rank_eta : j.eta; }
      if (j.msg === "process_completed") {
        if (j.success && j.output && j.output.data && j.output.data[0]) out.audioUrl = fileUrl(j.output.data[0], base);
        else out.error = (j.output && (j.output.error || j.output.title)) || j.title || "generation failed";
      }
      if (j.msg === "process_error" || j.msg === "unexpected_error") out.error = j.message || j.title || j.msg;
    });
    return out;
  }

  // Gradio FileData -> a playable URL on the Space host.
  function fileUrl(fd, base) {
    if (!fd) return null;
    if (fd.url) return fd.url;
    if (fd.path) return String(base || DEFAULT_BASE).replace(/\/+$/, "") + "/gradio_api/file=" + fd.path;
    return null;
  }

  // Per-assistant generation character, derived from the council pitch/rate so a member sounds the same
  // "kind of different" on both engines. exaggeration 0.2-0.9, temperature 0.6-1.0, cfgw 0.3-0.7.
  function namaaParams(member) {
    var pitch = member && member.pitch ? Number(member.pitch) : 1;
    var rate = member && member.rate ? Number(member.rate) : 1;
    function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
    return {
      exaggeration: clamp(0.2 + (pitch - 0.8) * 1.2, 0.2, 0.9),
      temperature: clamp(0.65 + (rate - 1) * 1.5, 0.6, 1.0),
      cfgw: clamp(0.6 - (rate - 1) * 1.2, 0.3, 0.7),
      seed: 0
    };
  }

  // Fallback decision: use the browser voice when NAMAA errored, was slow, or the circuit is open.
  function chooseSource(o) {
    if (!o || o.circuitOpen || o.error || o.timedOut) return "browser";
    return "namaa";
  }
  // True when the error text is the ZeroGPU quota wall (worth telling the owner about once).
  function isQuotaError(err) { return /zerogpu|quota|runs limit/i.test(String(err || "")); }

  var API = { DEFAULT_BASE: DEFAULT_BASE, joinBody: joinBody, parseSse: parseSse, fileUrl: fileUrl, namaaParams: namaaParams, chooseSource: chooseSource, isQuotaError: isQuotaError };
  root.NamaaLogic = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : globalThis);
