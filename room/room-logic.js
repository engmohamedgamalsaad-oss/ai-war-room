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

  // Spoken text only: the voice skips everything that reads badly aloud, while the caption keeps it all.
  // Dropped: author + message references ("musa #292", "gemini #294", "موسى #292:"), bare "#300", @mentions,
  // links and emails, long digit strings and big numbers (3+ digits, Latin or Arabic-Indic), long hex tokens,
  // and the separators left behind. An ascii author id is stripped anywhere; a word is only treated as a tag at
  // the start of a line when its reference is followed by a colon or a separator, so "الرسالة #300 اتظبطت"
  // keeps "الرسالة".
  function stripRefs(s) {
    s = String(s == null ? "" : s);
    s = s.replace(/(^|[\s·•|,;:：()\[\]])([A-Za-z][\w.\-]{0,29})\s*[·•|]?\s*#\s*\d+/g, "$1 ");  // ascii author + #id
    s = s.replace(/(^|\n)[ \t]*([A-Za-z\u0600-\u06FF][\w\u0600-\u06FF.\-]{0,29})\s*[·•|]?\s*#\s*\d+[ \t]*(?=[:：·•|—–]|$)/g, "$1 "); // tag line "موسى #292:"
    s = s.replace(/https?:\/\/\S+/g, " ");                    // links
    s = s.replace(/www\.\S+/g, " ");                          // www links
    s = s.replace(/\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g, " ");      // emails
    s = s.replace(/@[A-Za-z][\w.\-]{0,29}/g, " ");            // @mentions
    s = s.replace(/#\s*\d+/g, " ");                           // bare #id
    s = s.replace(/\d{1,4}([-/.]\d{1,2}){1,2}([-/.]\d{1,4})?/g, " "); // dates and version numbers
    s = s.replace(/\d{1,2}:\d{2}(:\d{2})?/g, " ");            // clock times
    s = s.replace(/[0-9\u0660-\u0669]{3,}/g, " ");            // long digit strings and big numbers
    s = s.replace(/\b[A-Fa-f0-9]{12,}\b/g, " ");              // hashes / long hex tokens
    s = s.replace(/[·•|]+/g, " ");                            // separators left behind
    s = s.replace(/(?:[-–—_/]\s*){2,}/g, " ");                 // leftover separators from stripped dates/ids
    s = s.replace(/\s+([،,.!?؛:])/g, "$1");                   // no space before punctuation
    s = s.replace(/^[\s،,.!?؛:·•|\-–—_/]+/, "");               // leading leftovers
    return s.replace(/\s+/g, " ").trim();
  }
  // What the voice actually reads: cleaned markdown, then the references removed.
  function ttsSpeak(s) { return stripRefs(ttsClean(s)); }

  function ttsLangOf(v) { return String(v && v.lang || "").toLowerCase().replace(/_/g, "-"); }
  // An Arabic voice: lang ar / ar-EG / ar_SA / AR-eg (some engines report no lang at all and only a name).
  function isArabicVoice(v) {
    var lang = ttsLangOf(v), name = String(v && v.name || "");
    if (lang.indexOf("ar") === 0) return true;
    if (!lang) return /arab|عرب|مصر|egypt/i.test(name);
    return false;
  }
  // Egyptian first (ar-EG, or a name that says Egypt/Arabic), then any Arabic voice.
  function voiceReport(voices) {
    var list = voices || [], ar = list.filter(isArabicVoice);
    var eg = ar.filter(function (v) { return ttsLangOf(v) === "ar-eg" || /egypt|مصري|مصر/i.test(String(v && v.name || "")); });
    return { count: list.length, arabicCount: ar.length, egyptianCount: eg.length, hasArabic: !!ar.length, hasEgyptian: !!eg.length, voice: (eg[0] || ar[0] || null) };
  }
  // hasArabic=false means the device has no Arabic voice at all and the caller should say so instead of speaking.
  function pickArabicVoice(voices) {
    var r = voiceReport(voices);
    return { voice: r.voice, hasArabic: r.hasArabic, arabicCount: r.arabicCount, egyptian: r.hasEgyptian };
  }

  // ---- Egypt time everywhere (rem91) ----------------------------------------------------------
  // The room shows every time in Cairo time, whatever the device or browser is set to. Two reasons:
  // the owner asked for Egypt time, and a timestamp with no zone marker (SQLite's "YYYY-MM-DD HH:MM:SS")
  // was being read as the device's local time, which showed the wrong hour on any device not set to Cairo.
  var TZ = "Africa/Cairo";
  function toDate(ts) {
    if (ts instanceof Date) return isNaN(ts.getTime()) ? null : ts;
    if (typeof ts === "number") return isFinite(ts) ? new Date(ts) : null;
    var s = String(ts == null ? "" : ts).trim();
    if (!s) return null;
    if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?(\.\d+)?$/.test(s)) s = s.replace(" ", "T") + "Z"; // no zone = UTC
    var d = new Date(s);
    return isNaN(d.getTime()) ? null : d;
  }
  function fmtTime(ts) {
    var d = toDate(ts); if (!d) return "";
    try { return d.toLocaleTimeString("ar-EG", { hour: "numeric", minute: "2-digit", timeZone: TZ }); }
    catch (e) { return d.toISOString().slice(11, 16); }
  }
  function fmtStamp(ts) {
    var d = toDate(ts); if (!d) return "";
    try { return d.toLocaleString("ar-EG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: TZ }); }
    catch (e) { return d.toISOString().slice(0, 16).replace("T", " "); }
  }
  function fmtDate(ts) {
    var d = toDate(ts); if (!d) return "";
    try { return d.toLocaleDateString("ar-EG", { day: "numeric", month: "short", timeZone: TZ }); }
    catch (e) { return d.toISOString().slice(0, 10); }
  }
  function cairoHour(ts) {
    var d = toDate(ts); if (!d) return null;
    try { return Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone: TZ }).format(d)); } catch (e) { return null; }
  }

  root.RoomLogic = {
    WRITE_API: WRITE_API, CATEGORY_IDS: CATEGORY_IDS, discussionPayload: discussionPayload,
    ttsClean: ttsClean, ttsSpeak: ttsSpeak, stripRefs: stripRefs, pickArabicVoice: pickArabicVoice, voiceReport: voiceReport, isArabicVoice: isArabicVoice,
    TZ: TZ, toDate: toDate, fmtTime: fmtTime, fmtStamp: fmtStamp, fmtDate: fmtDate, cairoHour: cairoHour,
    OWNER: OWNER, isDecision: isDecision, decisionState: decisionState, newDiscussionUrl: newDiscussionUrl, newIssueUrl: newIssueUrl,
    REPO_URL: REPO_URL, STALL_DAYS: STALL_DAYS, ACTIVE_HOURS: ACTIVE_HOURS,
    safeUrl: safeUrl, dueOf: dueOf, isOpen: isOpen, statusOf: statusOf, isLate: isLate, isStalled: isStalled,
    needsOwner: needsOwner, dataAge: dataAge, FRESH_MIN: FRESH_MIN, HELP_STATES: HELP_STATES, allItems: allItems, lastSeen: lastSeen, instanceStatus: instanceStatus, sortRecent: sortRecent,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = root.RoomLogic;
})(typeof window !== "undefined" ? window : globalThis);
