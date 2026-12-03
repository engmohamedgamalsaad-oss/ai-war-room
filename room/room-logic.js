/* War Room logic: pure functions, no DOM, no network. Works in the browser (window.RoomLogic) and in Node tests. */
(function (root) {
  "use strict";
  var REPO_URL = "https://github.com/engmohamedgamalsaad-oss/ai-war-room";
  var DAY = 86400000;
  var STALL_DAYS = 7;
  var ACTIVE_HOURS = 24;

  // Only links that point at this repo on github.com are ever rendered as links.
  function safeUrl(u) {
    if (typeof u !== "string") return null;
    if (u === REPO_URL || u.indexOf(REPO_URL + "/") === 0) {
      try { var p = new URL(u); return p.protocol === "https:" && p.hostname === "github.com" ? p.href : null; } catch (e) { return null; }
    }
    return null;
  }

  var STATUS_RX = /^\s*\[(OPEN|NEEDS YOU|DOING|BLOCKED|DONE)\]/i;
  var DUE_RX = /(?:الموعد(?: النهائي)?|Due)\s*[:：]\s*(\d{4}-\d{2}-\d{2})/i;

  function lower(a) { return (a || []).map(function (x) { return String(x).toLowerCase(); }); }

  function dueOf(it) {
    if (it.dueOn) { var t = Date.parse(it.dueOn); if (!isNaN(t)) return t; }
    var m = DUE_RX.exec(it.body || it.excerpt || "");
    if (m) { var t2 = Date.parse(m[1] + "T23:59:59Z"); if (!isNaN(t2)) return t2; }
    return null;
  }

  function isOpen(it) {
    if (it.kind === "discussion") return !it.closed;
    return it.state === "open";
  }

  // Status comes only from what GitHub states: a [STATUS] title prefix or a label. Otherwise OPEN/DONE from the item state.
  function statusOf(it) {
    if (!isOpen(it)) return "DONE";
    var m = STATUS_RX.exec(it.title || "");
    if (m) return m[1].toUpperCase().replace(" YOU", "") === "NEEDS" ? "NEEDS" : m[1].toUpperCase();
    var l = lower(it.labels);
    if (l.indexOf("blocked") >= 0) return "BLOCKED";
    if (l.indexOf("needs-owner") >= 0 || l.indexOf("needs-you") >= 0) return "NEEDS";
    if (l.indexOf("doing") >= 0 || l.indexOf("in-progress") >= 0) return "DOING";
    return it.kind === "pull" ? "PR" : "OPEN";
  }

  // Late = open and its stated due date has passed. Stalled = open, no GitHub activity for STALL_DAYS days, or marked blocked.
  // They are separate on purpose: an item can be late and active, or stalled with no due date.
  function isLate(it, now) { if (!isOpen(it)) return false; var d = dueOf(it); return d !== null && d < now; }
  function isStalled(it, now) {
    if (!isOpen(it)) return false;
    if (it.kind === "pull" && it.draft) { /* drafts still count if idle */ }
    if (statusOf(it) === "BLOCKED") return true;
    var u = Date.parse(it.updatedAt);
    return !isNaN(u) && now - u >= STALL_DAYS * DAY;
  }
  function needsOwner(it) { return isOpen(it) && statusOf(it) === "NEEDS"; }

  function allItems(data) {
    return [].concat(data.discussions || [], data.issues || [], data.pulls || []);
  }

  // Registry status from confirmed GitHub activity only. No handle bound -> UNKNOWN.
  function lastSeen(login, data) {
    if (!login) return null;
    var best = null;
    function see(at) { var t = Date.parse(at); if (!isNaN(t) && (best === null || t > best)) best = t; }
    allItems(data).forEach(function (it) {
      if (it.author === login) see(it.createdAt);
      if (it.author === login && it.kind === "pull") see(it.updatedAt);
      (it.commenters || []).forEach(function (c) { if (c.login === login) see(c.at); });
    });
    return best;
  }
  var HELP_STATES = ["NEEDS_LOGIN", "FAILED"];
  // A state written in the registry (NEEDS_LOGIN or FAILED) wins and is shown as recorded, with its note and date.
  // Nothing is inferred: without a registry state and a bound login, the status is UNKNOWN.
  function instanceStatus(inst, data, now) {
    if (inst.state && HELP_STATES.indexOf(inst.state) >= 0) {
      var since = inst.stateSince ? Date.parse(inst.stateSince) : NaN;
      return { state: inst.state, last: isNaN(since) ? null : since, why: "registry", note: inst.stateNote || "" };
    }
    if (!inst.github) return { state: "UNKNOWN", last: null, why: "no_github_binding" };
    var t = lastSeen(inst.github, data);
    if (t === null) return { state: "UNKNOWN", last: null, why: "no_confirmed_activity" };
    return { state: now - t <= ACTIVE_HOURS * 3600000 ? "ACTIVE" : "IDLE", last: t, why: "github_activity" };
  }

  // Data age: fresh within 3 sync cycles (30 min each); stale after that.
  var FRESH_MIN = 90;
  function dataAge(generatedAt, now) {
    var t = Date.parse(generatedAt);
    if (isNaN(t)) return { minutes: null, stale: true };
    var m = Math.max(0, Math.round((now - t) / 60000));
    return { minutes: m, stale: m > FRESH_MIN };
  }

  function sortRecent(items) {
    return items.slice().sort(function (a, b) { return Date.parse(b.updatedAt) - Date.parse(a.updatedAt); });
  }


  // ---- phase 3: decisions and composing (still no tokens, no writes from this page) ----
  var OWNER = "engmohamedgamalsaad-oss";
  var DEC_LABELS = { "owner-approved": "APPROVED", "owner-rejected": "REJECTED", "owner-changes": "CHANGES" };
  function isDecision(it) { return lower(it.labels).indexOf("decision") >= 0 || /^\s*\[DECISION\]/i.test(it.title || ""); }
  // A decision is resolved ONLY by a decision label whose GitHub-recorded actor is the owner login.
  // Labels added by anyone else are ignored. The latest owner label event wins; if the owner later removed it, it is pending again.
  function decisionState(events, owner) {
    owner = owner || OWNER;
    var cur = null, at = null;
    (events || []).slice().sort(function (a, b) { return Date.parse(a.created_at) - Date.parse(b.created_at); }).forEach(function (e) {
      var name = e.label && e.label.name, k = DEC_LABELS[name];
      if (!k || !e.actor || e.actor.login !== owner) return;
      if (e.event === "labeled") { cur = k; at = e.created_at; }
      else if (e.event === "unlabeled" && cur === k) { cur = null; at = null; }
    });
    return cur ? { result: cur, by: owner, at: at } : { result: "PENDING", by: null, at: null };
  }
  // Prefilled GitHub "new discussion" link. The person submits it on GitHub under their own login.
  function newDiscussionUrl(f) {
    var body = "";
    function sec(t, v) { v = String(v || "").trim(); if (v) body += "## " + t + "\n" + v + "\n\n"; }
    sec("الهدف", f.goal); sec("السياق", f.ctx); sec("المطلوب من المالك", f.need);
    if (f.links) sec("روابط", f.links);
    if (f.decision) body += "- [x] قرار محتاج موافقة المالك (label: decision)\n";
    var title = (f.decision ? "[DECISION] " : "") + String(f.title || "").trim();
    var q = "title=" + encodeURIComponent(title.slice(0, 200)) + "&body=" + encodeURIComponent(body.slice(0, 4000));
    if (f.category) q = "category=" + encodeURIComponent(f.category) + "&" + q;
    return REPO_URL + "/discussions/new?" + q;
  }
  function newIssueUrl(f) {
    var title = (f.decision ? "[DECISION] " : "") + String(f.title || "").trim();
    var labels = f.decision ? "decision,needs-owner" : "";
    return REPO_URL + "/issues/new?title=" + encodeURIComponent(title.slice(0, 200)) + "&body=" + encodeURIComponent(String(f.body || "").slice(0, 4000)) + (labels ? "&labels=" + labels : "");
  }


  // Public GitHub Discussion category IDs for this repo (identifiers, not secrets).
  var CATEGORY_IDS = {
    "الاجتماعات العامة": "DIC_kwDOWAvvK84DMRWb", "العصف الذهني": "DIC_kwDOWAvvK84DMRWc", "مجلس القرارات": "DIC_kwDOWAvvK84DMRWd",
    "المشروعات": "DIC_kwDOWAvvK84DMRWk", "الطوارئ": "DIC_kwDOWAvvK84DMRWl", "المعرفة": "DIC_kwDOWAvvK84DMRWs"
  };
  var WRITE_API = "https://war-room-write.engmohamedgamalsaad4.workers.dev";
  // Payload for the Worker's /create-discussion. Returns {error} or {payload}.
  function discussionPayload(f) {
    var title = (f.decision ? "[DECISION] " : "") + String(f.title || "").trim();
    var body = "";
    function sec(t, v) { v = String(v || "").trim(); if (v) body += "## " + t + "\n" + v + "\n\n"; }
    sec("الهدف", f.goal); sec("السياق", f.ctx); sec("المطلوب من المالك", f.need); sec("روابط", f.links);
    body = body.trim();
    if (!String(f.title || "").trim() || !body) return { error: "العنوان والهدف مطلوبين" };
    if (title.length > 120) return { error: "العنوان أطول من 120 حرف" };
    if (body.length > 20000) return { error: "النص طويل" };
    var cid = CATEGORY_IDS[f.category];
    if (!cid) return { error: "التصنيف مش معروف" };
    return { payload: { title: title, body: body, categoryId: cid } };
  }

  // Voice listen (phase 1): turns a room message into text that sounds natural when spoken,
  // and picks the best Arabic voice a device has. Pure functions so the Node tests can check them.
  function ttsClean(s) {
    s = String(s == null ? "" : s);
    s = s.replace(/\[رد على #[^\]\n]*\]\s*\n>[^\n]*\n+/g, " "); // room reply-quote header
    s = s.replace(/```[\s\S]*?```/g, " ");                        // code fences
    s = s.replace(/`([^`]*)`/g, "$1");                            // inline code keeps its text
    s = s.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");              // images keep their alt text
    s = s.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");               // markdown links keep the label
    s = s.replace(/https?:\/\/\S+/g, " ");                        // bare links
    s = s.replace(/<[^>]+>/g, " ");                               // html tags
    s = s.replace(/^\s{0,3}#{1,6}\s+/gm, "");                     // headings
    s = s.replace(/^\s{0,3}>\s?/gm, "");                          // quote markers
    s = s.replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, "");              // list bullets
    s = s.replace(/(\*\*|__)(.*?)\1/g, "$2");                     // bold
    s = s.replace(/(\*|_)(.*?)\1/g, "$2");                        // italic
    s = s.replace(/~~(.*?)~~/g, "$1");                             // strikethrough
    s = s.replace(/\s+/g, " ").trim();
    return s;
  }

  function ttsLangOf(v) { return String(v && v.lang || "").toLowerCase().replace(/_/g, "-"); }
  // Egyptian first (lang ar-EG, or a voice whose name says Egypt), then any Arabic voice. hasArabic=false means
  // the device has no Arabic voice at all and the caller should say so instead of speaking.
  function pickArabicVoice(voices) {
    var ar = (voices || []).filter(function (v) { return ttsLangOf(v).indexOf("ar") === 0; });
    var voice = ar.filter(function (v) { return ttsLangOf(v) === "ar-eg"; })[0]
      || ar.filter(function (v) { return /egypt/i.test(String(v && v.name || "")); })[0]
      || ar[0] || null;
    return { voice: voice, hasArabic: !!voice, arabicCount: ar.length };
  }

  // rem58: voice mode helpers (phase 2). srCtor finds the browser speech-recognition constructor (null when
  // the browser has none), mergeTranscript joins what was already in the box with final and interim
  // recognition results as single-spaced text, and vmShouldSpeak decides whether an incoming room message
  // is read aloud in voice mode (never the reader's own messages, never empty ones).
  function srCtor(win) { var w = win || {}; return w.SpeechRecognition || w.webkitSpeechRecognition || null; }
  function mergeTranscript(base, fin, interim) {
    var parts = [];
    [base, fin, interim].forEach(function (s) { s = String(s || "").replace(/\s+/g, " ").replace(/^\s+|\s+$/g, ""); if (s) parts.push(s); });
    return parts.join(" ");
  }
  function vmShouldSpeak(m, me) { return !!(m && m.author && m.author !== me && String(m.body || "").replace(/\s/g, "")); }

  root.RoomLogic = {
    WRITE_API: WRITE_API, CATEGORY_IDS: CATEGORY_IDS, discussionPayload: discussionPayload,
    ttsClean: ttsClean, pickArabicVoice: pickArabicVoice, srCtor: srCtor, mergeTranscript: mergeTranscript, vmShouldSpeak: vmShouldSpeak,
    OWNER: OWNER, isDecision: isDecision, decisionState: decisionState, newDiscussionUrl: newDiscussionUrl, newIssueUrl: newIssueUrl,
    REPO_URL: REPO_URL, STALL_DAYS: STALL_DAYS, ACTIVE_HOURS: ACTIVE_HOURS,
    safeUrl: safeUrl, dueOf: dueOf, isOpen: isOpen, statusOf: statusOf, isLate: isLate, isStalled: isStalled,
    needsOwner: needsOwner, dataAge: dataAge, FRESH_MIN: FRESH_MIN, HELP_STATES: HELP_STATES, allItems: allItems, lastSeen: lastSeen, instanceStatus: instanceStatus, sortRecent: sortRecent,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = root.RoomLogic;
})(typeof window !== "undefined" ? window : globalThis);
