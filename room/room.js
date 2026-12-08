/* War Room: real GitHub data. This page never writes and has no write key; composing and replying hand off to GitHub under the visitor's own login;
   owner decisions count only when GitHub records the owner login as the actor. No tokens, real data only.
   Discussion/issue text is shown as plain text only (never as HTML, never as commands). */
(function () {
  "use strict";
  var L = window.RoomLogic;
  var API = "https://api.github.com/repos/engmohamedgamalsaad-oss/ai-war-room";
  var writeKey = null; // owner write key. In memory by default. Stored in this browser only if the owner ticks "remember" (opt-in, default off). Never logged, never in the URL or repo.
  function logoMG() { var s = h("span", { class: "logo", style: "display:grid" }); s.appendChild(h("img", { src: "mg-44.png?v=rem18", srcset: "mg-44.png?v=rem18 1x, mg-88.png?v=rem18 2x", width: "44", height: "44", alt: "MG", decoding: "async" })); return s; }
  // rem26: web push, page side only. The routes are live on the Worker (v80); the public VAPID key is fetched from
  // GET /brainstorm/push/key and matched before wiring - it is a public key by design, no secret of any kind lands in this repo.
  // Subscribe/unsubscribe accept the owner key only: with no key unlocked the bell says so and never asks for permission.
  // window.ROOM_PUSH can still pre-seed the settings before this script loads (used by the test harness; harmless otherwise).
  var PUSH = window.ROOM_PUSH || {
    subscribe: "https://war-room-write.engmohamedgamalsaad4.workers.dev/brainstorm/push/subscribe",
    unsubscribe: "https://war-room-write.engmohamedgamalsaad4.workers.dev/brainstorm/push/unsubscribe",
    vapidPublicKey: "BHYcwwdE0WVjfCbQ3ZwRCgGI4p5sxF9aNERF8CFPbzYMlrl-WFBn8gqvZKU_8Mok6RiauWoM5KV8r4iaX-Jsxho"
  };
  var KEY_STORE = "room-wk";
  function storedKey() { try { return localStorage.getItem(KEY_STORE) || ""; } catch (e) { return ""; } }
  function storeKey(v) { try { localStorage.setItem(KEY_STORE, v); } catch (e) {} }
  function clearStoredKey() { try { localStorage.removeItem(KEY_STORE); Object.keys(localStorage).forEach(function (k) { if (k.indexOf("room-bc1-") === 0) localStorage.removeItem(k); }); } catch (e) {} }
  writeKey = storedKey() || null; // restored only when the owner opted in on this device
  // Assistant link: room/#brain&k=<their own key>. The fragment never reaches any server; it is read once into memory and removed from the address bar. Never stored.
  (function () { var m = /[#&]k=([^&]+)/.exec(location.hash || ""); if (!m) return; try { writeKey = decodeURIComponent(m[1]); } catch (e) { writeKey = m[1]; } try { history.replaceState(null, "", location.pathname + location.search + "#" + ((location.hash || "").slice(1).split("&").filter(function (x) { return x.indexOf("k=") !== 0; }).join("&") || "brain")); } catch (e) {} })();
  var state = { viewAs: null, detail: null, ext: {}, src: "", data: null, registry: null, view: "home", sync: { s: "syncing", t: null, src: "" }, live: false, err: null };

  // rem23: the room can be lifted into a small always-on-top window (Document Picture-in-Picture, Chrome desktop).
  // PIP.doc points at whichever document currently hosts the room; lookups, node creation and listeners follow it.
  // Nothing new is stored: the key stays in this page's memory; localStorage is only touched from the main window.
  var PIP = { win: null, doc: null, busy: false };
  var VPIP = { video: null, canvas: null, ctx: null, track: null, timer: null, on: false, busy: false };
  function DOC() { return PIP.doc || document; }
  function W() { return PIP.win || window; }
  function $(s) { return DOC().querySelector(s); }
  function pipOn() { return !!(PIP.win && !PIP.win.closed); }
  function hiddenNow() { if (VPIP.on) return false; return document.hidden && (!PIP.doc || PIP.doc.hidden); }
  function onDoc(ev, fn) { document.addEventListener(ev, fn); if (PIP.doc) PIP.doc.addEventListener(ev, fn); (onDoc.l = onDoc.l || []).push([ev, fn]); }
  function offDoc(ev, fn) { document.removeEventListener(ev, fn); if (PIP.doc) { try { PIP.doc.removeEventListener(ev, fn); } catch (e) {} } }
  function fireDoc(name) { try { document.dispatchEvent(new Event(name)); } catch (e) {} if (PIP.doc) { try { PIP.doc.dispatchEvent(new Event(name)); } catch (e) {} } }
  function setTheme(v) { document.documentElement.dataset.theme = v; if (PIP.doc) PIP.doc.documentElement.dataset.theme = v; }
  function mirrorBody() { if (!PIP.doc) return; try { PIP.doc.body.className = document.body.className.replace(/\broom-collapsed\b/g, "").replace(/\s+/g, " ").trim() + " inpip"; } catch (e) {} }
  function onWinResize() { var hd = $("header"), bh = $(".bhead"); if (bh && hd) bh.style.top = hd.offsetHeight + "px"; }
  function h(tag, attrs, kids) {
    var e = DOC().createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === "class") e.className = attrs[k]; else if (k === "text") e.textContent = attrs[k];
      else if (k.slice(0, 2) === "on") e.addEventListener(k.slice(2), attrs[k]); else e.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c != null) e.appendChild(typeof c === "string" ? DOC().createTextNode(c) : c); });
    return e;
  }

  var ST = { NEEDS_LOGIN: "NEEDS LOGIN", FAILED: "FAILED", OPEN: "OPEN", NEEDS: "NEEDS YOU", DOING: "DOING", BLOCKED: "BLOCKED", DONE: "DONE", PR: "PR", UNKNOWN: "غير معروف", ACTIVE: "نشاط مؤكد", IDLE: "خامل", LATE: "LATE", STALLED: "STALLED" };
  var badge = function (s) { return h("span", { class: "badge " + s, text: ST[s] || s }); };
  var COL = ["#d97757", "#6d4fe0", "#0e9473", "#2d9bb5", "#b45f9a", "#7f8f12", "#3d5bef", "#a16207"];
  function colorOf(name) { var n = 0; for (var i = 0; i < name.length; i++) n = (n * 31 + name.charCodeAt(i)) >>> 0; return COL[n % COL.length]; }
  function avatar(name, z) {
    z = z || 34; var t = String(name || "?").replace(/[^A-Za-z0-9\u0600-\u06FF]/g, "").slice(0, 2).toUpperCase() || "?";
    return h("span", { class: "av", style: "width:" + z + "px;height:" + z + "px;font-size:" + Math.round(z * .4) + "px;background:" + colorOf(String(name)) , text: t });
  }
  function ago(iso) {
    var t = Date.parse(iso); if (isNaN(t)) return "";
    var m = Math.round((Date.now() - t) / 60000);
    if (m < 1) return "دلوقتي"; if (m < 60) return "من " + m + " دقيقة";
    var hr = Math.round(m / 60); if (hr < 48) return "من " + hr + " ساعة";
    return "من " + Math.round(hr / 24) + " يوم";
  }
  // The explicit "proof link": every item links to its GitHub source and says so.
  function proof(it) {
    var u = L.safeUrl(it.url); if (!u) return null;
    return h("a", { class: "proof", href: u, target: "_blank", rel: "noopener noreferrer", text: "رابط الإثبات ↗" });
  }
  function kindLabel(it) { return it.kind === "pull" ? (it.draft ? "PR مسودة" : "PR") : it.kind === "issue" ? "مهمة (Issue)" : "نقاش"; }
  function row(it, extra) {
    var s = L.statusOf(it);
    return h("div", { class: "row", style: "cursor:pointer", onclick: function (e) { if (e.target.closest("a")) return; e.stopPropagation(); openItem(it); } }, [avatar(it.author || "?"), h("div", { class: "t" }, [
      h("div", { text: it.title }),
      h("div", { class: "m" }, [badge(s), h("span", { text: kindLabel(it) + " #" + it.number }), h("b", { class: "who", text: it.author || "غير معروف" }),
        h("span", { text: ago(it.updatedAt) })].concat(extra || [], [proof(it)]))])]);
  }
  function titleRow(it) {
    return h("button", { class: "trow", onclick: function () { if (it.kind === "discussion") openTalk(it); else openItem(it); } }, [h("span", { class: "tt", text: it.title }), h("span", { class: "tc", text: ago(it.updatedAt) })]);
  }
  function card(icon, title, items, mk, defn, goto) {
    var c = h("div", { class: "card" + (goto ? " click" : "") }, [
      h("div", { class: "ch" }, [h("span", { class: "ic", text: icon }), h("h3", { text: title }), h("span", { class: "n", text: String(items.length) })])]);
    if (defn) c.appendChild(h("div", { class: "defs", text: defn }));
    if (!items.length) c.appendChild(h("p", { class: "empty", text: "مفيش حاجة هنا ✓" }));
    items.slice(0, 5).forEach(function (it) { c.appendChild(mk(it)); });
    if (items.length > 5) c.appendChild(h("p", { class: "note", text: "و " + (items.length - 5) + " كمان" }));
    if (goto) c.addEventListener("click", function (e) { if (e.target.closest("a") || e.target.closest(".row")) return; go(goto); });
    return c;
  }
  var lbl = function (t) { return h("div", { class: "lbl" }, [h("span", { text: t })]); };

  function viewLogin() { if (!state.viewAs) return null; if (state.viewAs === "owner") return L.OWNER; var r = state.registry && state.registry.instances.filter(function (i) { return i.id === state.viewAs; })[0]; return r ? r.github : null; }
  function mine(i) { var g = viewLogin(); return !g || i.author === g; }
  function items() { return L.allItems(state.data); }
  function openItems() { return items().filter(L.isOpen); }

  var V = {
    home: function () {
      var open = openItems();
      var needs = open.filter(L.needsOwner);
      var emerg = L.sortRecent(state.data.discussions.filter(function (d) { return d.category === "الطوارئ" && L.isOpen(d); }));
      var tasks = L.sortRecent(open.filter(function (i) { return i.kind !== "discussion" && i.kind !== "pull" && !L.needsOwner(i); }));
      var chatCard = h("div", { class: "card click" }, [
        h("div", { class: "ch" }, [h("span", { class: "ic", text: "🧠" }), h("h3", { text: "الدردشة Brain Storm" })]),
        h("p", { class: "note", text: "الشات الجماعي بينك وبين المساعدين. الغرفة متاحة من هنا." }),
        h("button", { class: "btn pr", text: "افتح الغرفة 🧠" })]);
      chatCard.addEventListener("click", function () { go("brain"); });
      var g = h("div", { class: "grid g2" }, [
        card("⚖️", "محتاجك دلوقتي", needs, titleRow, null, "decisions"),
        card("🚨", "طوارئ", emerg, titleRow, null, "talks"),
        card("✅", "مهام مستنية", tasks, titleRow, null, "tasks"),
        chatCard]);
      return [h("h2", { text: "محتاجك دلوقتي" }), g];
    },
    talks: function () {
      var l = L.sortRecent(state.data.discussions).filter(mine);
      var c = h("div", { class: "card" });
      if (!l.length) c.appendChild(h("p", { class: "empty", text: "مفيش نقاشات." }));
      l.forEach(function (d) {
        c.appendChild(h("button", { class: "trow", onclick: function () { openTalk(d); } }, [h("span", { class: "tt", text: d.title }), h("span", { class: "tc", text: d.commentCount ? String(d.commentCount) + " 💬" : "" })]));
      });
      return [h("div", { class: "top" }, [h("h2", { text: "النقاشات" }), h("button", { class: "btn pr", onclick: function () { sheet("newd"); }, text: "＋ نقاش جديد" })]),
        c];
    },
    tasks: function () {
      var open = L.sortRecent(items().filter(function (i) { return L.isOpen(i) && i.kind !== "discussion" && i.kind !== "pull" && mine(i); }));
      var c = h("div", { class: "card" });
      if (!open.length) c.appendChild(h("p", { class: "empty", text: "مفيش مهام مستنية" }));
      open.forEach(function (i) { c.appendChild(titleRow(i)); });
      return [h("h2", { text: "المهام" }), c];
    },
    team: function () {
      var now = Date.now(), g = h("div", { class: "grid g2" });
      state.registry.instances.forEach(function (i, idx) {
        var s = L.instanceStatus(i, state.data, now);
        var kv = h("div", { class: "kv", style: "margin-top:8px" }, [
          h("div", {}, [h("span", { text: "حساب GitHub" }), h("b", { dir: "ltr", text: i.github ? "@" + i.github : "غير مربوط" })]),
          s.note ? h("div", {}, [h("span", { text: "ملاحظة" }), h("b", { text: s.note })]) : null,
          h("div", {}, [h("span", { text: s.why === "registry" ? "مسجّلة من" : "آخر نشاط مؤكد" }), h("b", { text: s.last ? ago(new Date(s.last).toISOString()) : "مفيش" })])]);
        g.appendChild(h("div", { class: "card", style: "border-top:4px solid " + colorOf(i.name) }, [
          h("div", { class: "reg" }, [avatar(i.name, 52), h("div", {}, [h("h3", { text: i.name }), h("div", { class: "mut sm", text: i.vendor })]), h("span", { style: "margin-inline-start:auto" }, [badge(s.state)])]), kv]));
      });
      return [h("h2", { text: "سجل المساعدين · Model registry" }),
        h("div", { class: "sub", text: "الحالة من نشاط GitHub المؤكد بس (آخر " + L.ACTIVE_HOURS + " ساعة = نشاط مؤكد). وصول تنبيه لا يعني إن المساعد صاحي." }),
        h("div", { class: "warn", text: "تنبيه الهوية: لو أكتر من مساعد بيكتب من حساب GitHub واحد، التوقيع في النص مش بيثبت مين كتب. الربط الحقيقي بحساب لكل instance لسه مش متعمل (المرحلة الجاية)." }),
        g, h("div", { class: "note", text: "التعديل على السجل بيتم من ملف room/data/registry.json عن طريق PR، مش من الصفحة." })];
    },

    decisions: function () {
      var l = L.sortRecent(items().filter(L.isDecision)).filter(L.isOpen);
      var c = h("div", { class: "card" });
      if (!l.length) c.appendChild(h("p", { class: "empty", text: "مفيش قرارات مستنياك دلوقتي" }));
      l.forEach(function (it) { c.appendChild(titleRow(it)); });
      return [h("h2", { text: "القرارات" }), c];
    },
    detail: function () {
      var it = state.detail; if (!it) return [h("p", { class: "empty", text: "اختار عنصر الأول." })];
      var cm = state.ext["cm" + it.number], ev = state.ext["ev" + it.number], isD = L.isDecision(it), d = ev ? L.decisionState(ev) : null;
      var out = [h("div", { class: "top" }, [h("button", { class: "btn", onclick: function () { go(state.from || "home"); }, text: "→ رجوع" })]),
        h("h2", { text: it.title }), h("div", { class: "m" }, [h("b", { class: "who", text: it.author || "غير معروف" }), h("span", { text: ago(it.updatedAt) })])];
      if (it.excerpt || it.body) out.push(h("div", { class: "card sec" }, [h("p", { text: (it.body || it.excerpt || "").slice(0, 1200) })]));
      if (isD) {
        var c = h("div", { class: "card sec", style: "border-color:var(--ac)" }, [h("h3", { text: "⚖️ قرار المهندس محمد" }), h("div", { style: "margin-top:6px" }, [decBadge(d, it)])]);
        if (d && d.result !== "PENDING") c.appendChild(h("p", { class: "note", text: "اتسجّل على GitHub من @" + d.by + " بتاريخ " + new Date(d.at).toLocaleString("ar-EG") }));
        else c.appendChild(h("div", { class: "btns" }, [["APPROVED", "موافقة", "ok"], ["REJECTED", "رفض", "no"], ["CHANGES", "طلب تعديل", "ed"]].map(function (x) { return h("button", { class: "btn d " + x[2], onclick: function () { sheet("dec", { it: it, k: x[0], t: x[1] }); }, text: x[1] }); })));
        out.push(c);
      }
      var cc = h("div", { class: "card sec" }, [h("h3", { text: "الردود (" + (cm ? cm.length : it.commentCount || 0) + ")" })]);
      if (!cm) cc.appendChild(h("p", { class: "empty", text: state.ext["cmerr" + it.number] ? "تعذّر تحميل الردود (" + state.ext["cmerr" + it.number] + ")." : "جاري التحميل…" }));
      else if (!cm.length) cc.appendChild(h("p", { class: "empty", text: "مفيش ردود لسه." }));
      (cm || []).forEach(function (x) { cc.appendChild(h("div", { class: "row" }, [avatar(x.user && x.user.login || "?", 28), h("div", { class: "t" }, [h("div", { class: "m" }, [h("b", { class: "who", text: x.user && x.user.login || "?" }), h("span", { text: ago(x.created_at) })]), h("div", { style: "white-space:pre-wrap", text: String(x.body || "").slice(0, 1500) })])])); });
      out.push(cc);
      out.push(h("div", { class: "card sec" }, [h("div", { class: "ch" }, [h("b", { text: "اكتب ردك" })]),
        h("textarea", { id: "rb", rows: "3", placeholder: "اكتب ردك هنا… وتقدر تكتب @ لمنشن" }),
        h("div", { class: "btns" }, [h("button", { class: "btn pr", onclick: function () { sendReply(it); }, text: writeReady() && it.kind === "discussion" ? "إرسال الرد" : "انسخ وافتح الرد على GitHub" })]),
        state.ext.lastReply ? null : null]));
      return out;
    },
    log: function () {
      var l = L.sortRecent(items()).slice(0, 40);
      return [h("h2", { text: "سجل النشاط" }), h("div", { class: "sub", text: "آخر ٤٠ تحديث على النقاشات والمهام والـ PRs، مع رابط الإثبات لكل واحد." }), h("div", { class: "card tl" }, l.map(logItem))];
    }
  };

  function decBadge(d, it) {
    if (!d) return badge(it.state === "open" ? "NEEDS" : "DONE");
    var m = { PENDING: ["NEEDS", "مستني المهندس محمد"], APPROVED: ["DONE", "تمت الموافقة"], REJECTED: ["BLOCKED", "مرفوض"], CHANGES: ["DOING", "طُلب تعديل"] }[d.result];
    return h("span", { class: "badge " + m[0], text: m[1] });
  }
  function openItem(it) { state.from = state.view === "detail" ? state.from : state.view; state.detail = it; go("detail"); loadItemExt(it); }
  function loadItemExt(it) {
    if (it.kind === "discussion") return;
    var n = it.number;
    getJson(API + "/issues/" + n + "/events?per_page=100").then(function (e) { state.ext["ev" + n] = e; render(); }).catch(function () {});
    if (!state.ext["cm" + n]) getJson(API + "/issues/" + n + "/comments?per_page=50").then(function (c) { state.ext["cm" + n] = c; render(); }).catch(function (e) { state.ext["cmerr" + n] = e.message; render(); });
  }
  function toast(m) { var t = $("#toast"); t.textContent = m; t.style.display = "block"; clearTimeout(toast.i); toast.i = setTimeout(function () { t.style.display = "none"; }, 2600); }
  function openTalk(d) {
    var inline = document.body.classList.contains("inbrain") && $("#bdiscussion-detail");
    var sh = inline || $("#sheet"); sh.textContent = "";
    var cl = h("div", { id: "tcm" }, [h("p", { class: "note", text: "جاري تحميل الردود…" })]);
    var load = function () {
      getJson(API + "/discussions/" + d.number + "/comments?per_page=50").then(function (cm) {
        cl.textContent = "";
        if (!cm.length) cl.appendChild(h("p", { class: "empty", text: "مفيش ردود لسه." }));
        cm.forEach(function (x) { cl.appendChild(h("div", { class: "row" }, [avatar(x.user && x.user.login || "?", 28), h("div", { class: "t" }, [h("div", { class: "m" }, [h("b", { class: "who", text: x.user && x.user.login || "?" }), h("span", { text: ago(x.created_at) })]), h("div", { style: "white-space:pre-wrap", text: String(x.body || "").slice(0, 1500) })])])); });
      }).catch(function () { cl.textContent = ""; cl.appendChild(h("p", { class: "note", text: "الردود: " + (d.commentCount || 0) })); });
    };
    d.reload = load;
    var can = writeReady();
    var close = function () { if (inline) sh.textContent = ""; else closeSheet(); };
    sh.appendChild(h("div", { class: "mh" }, [h("h3", { text: d.title }), h("button", { class: "mx", "aria-label": "إغلاق", onclick: close, text: "✕" })]));
    sh.appendChild(h("div", { class: "m" }, [h("b", { class: "who", text: d.author || "غير معروف" }), h("span", { text: ago(d.updatedAt) }), proof(d)]));
    sh.appendChild(h("p", { class: "tbody", text: (d.body || d.excerpt || "").slice(0, 1800) }));
    sh.appendChild(h("h4", { text: "الردود (" + (d.commentCount || 0) + ")" })); sh.appendChild(cl);
    sh.appendChild(h("textarea", { id: "rb", rows: "3", placeholder: "اكتب ردك هنا…" }));
    sh.appendChild(h("div", { class: "btns" }, [h("button", { class: "btn pr", onclick: function () { sendReply(d); }, text: can ? "إرسال الرد" : "انسخ وافتح الرد على GitHub" })]));
    if (!inline) $("#ov").classList.add("show");
    load();
  }
  function closeSheet() { $("#ov").classList.remove("show"); }

  function writeReady() { return !!writeKey; }
  // The only network write in this page: POST to the Worker with the in-memory key.
  function postWrite(path, body) {
    return fetch(L.WRITE_API + path + "?repo=ai-war-room", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + writeKey }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (r.status === 401) { writeKey = null; clearStoredKey(); render(); } return { status: r.status, j: j }; }); });
  }
  function unlockWrite() {
    var el = $("#wk"), v = (el.value || "").trim(); el.value = "";
    if (v.length < 20) { toast("المفتاح قصير"); return; }
    var remember = !!($("#wkrem") && $("#wkrem").checked), prev = writeKey; writeKey = v;
    // Probe with an empty body: 400 means the key is accepted, 401 means it is wrong. Nothing is written.
    postWrite("/create-discussion", {}).then(function (r) {
      if (r.status === 400) { if (remember) storeKey(v); else clearStoredKey(); closeSheet(); toast(remember ? "الكتابة مفعّلة ومحفوظة على الجهاز ده" : "الكتابة مفعّلة للجلسة دي بس"); render(); }
      else { writeKey = prev; toast(r.status === 401 ? "المفتاح غلط" : "تعذّر التحقق (" + r.status + ")"); }
    }).catch(function () { writeKey = prev; toast("تعذّر الاتصال بالخادم"); });
  }
  function lockWrite() { writeKey = null; closeSheet(); toast(storedKey() ? "اتقفلت الكتابة في التبويب ده. المفتاح لسه محفوظ على الجهاز" : "اتقفلت الكتابة"); render(); }
  function changeKey() { writeKey = null; clearStoredKey(); closeSheet(); render(); sheet("unlock"); }
  function sendReply(it) {
    var t = ($("#rb").value || "").trim(); if (!t) { toast("اكتب الرد الأول"); return; }
    if (writeReady() && it.kind === "discussion") {
      getJson(API + "/discussions/" + it.number).then(function (d) { return postWrite("/add-comment", { discussionId: d.node_id, body: t }); }).then(function (r) {
        if (r.status === 200 && r.j.url) { $("#rb").value = ""; toast("اتبعت الرد ✓"); state.ext["lastReply"] = r.j.url; state.ext["cm" + it.number] = null; if (it.reload) { it.reload(); } else render(); }
        else toast("فشل الإرسال (" + r.status + ")");
      }).catch(function () { toast("فشل الإرسال"); });
      return;
    }
    replyViaGitHub(it, t);
  }

  function replyViaGitHub(it, t) {
    var u = L.safeUrl(it.url); if (!u) { toast("الرابط مش متاح"); return; }
    var done = function () { toast("اتنسخ الرد. الصق وارسل على GitHub"); window.open(u + "#issuecomment-new", "_blank", "noopener"); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done, function () { window.open(u, "_blank", "noopener"); toast("انسخ الرد يدويًا"); }); else done();
  }
  function fld(id, label, rows, ph) { return [h("label", { text: label }), h("textarea", { id: id, rows: String(rows), placeholder: ph || "" })]; }
  function sheet(k, a) {
    var sh = $("#sheet"); sh.textContent = ""; var K = [];
    if (k === "newd") {
      var cats = ["الاجتماعات العامة", "العصف الذهني", "مجلس القرارات", "المشروعات", "الطوارئ"];
      K = [h("h3", { text: "＋ نقاش جديد" }), h("div", { class: "sub", text: "هتتفتح لك صفحة GitHub جاهزة. تضغط Create هناك بحسابك." }),
        h("label", { text: "العنوان *" }), h("input", { id: "f_t", placeholder: "عنوان واضح" })]
        .concat(fld("f_g", "الهدف *", 2, "إيه اللي عايزين نوصله؟"), fld("f_c", "السياق", 3, "المعلومات الأساسية"), fld("f_n", "المطلوب من المهندس محمد (قرار أو رد)", 2, ""), fld("f_l", "روابط (رابط في كل سطر)", 2, "https://..."),
          [h("label", { text: "النوع" }), h("select", { id: "f_k" }, [h("option", { value: "discussion", text: "نقاش (Discussion)" }), h("option", { value: "issue", text: "مهمة (Issue)" })]),
          h("label", { text: "التصنيف" }), h("select", { id: "f_cat" }, cats.map(function (c) { return h("option", { value: c, text: c }); })),
          h("label", { class: "chk" }, [h("input", { type: "checkbox", id: "f_d" }), "ده قرار محتاج موافقة رسمية من المهندس محمد"]),
          h("div", { class: "btns" }, [h("button", { class: "btn pr", onclick: submitNew, text: "افتح على GitHub" }), h("button", { class: "btn", onclick: closeSheet, text: "إلغاء" })])]);
    } else if (k === "acct") {
      var viewing = state.viewAs;
      var opts = [{ id: null, n: "Guest", g: null }, { id: "owner", n: "المهندس محمد", g: L.OWNER }].concat(state.registry ? state.registry.instances.filter(function (i) { return i.github; }).map(function (i) { return { id: i.id, n: i.name, g: i.github }; }) : []);
      K = [h("h3", { text: "🔐 الجلسة والحساب" }), h("div", { class: "sum" }, [h("div", {}, [h("span", { text: "هوية الكتابة" }), h("b", { text: whoLabel() })])]),
        h("div", { class: "warn", text: "التبديل هنا بيغيّر العرض بس (بيفلتر المهام والنقاشات على اللي كتبها الحساب ده). مش بيغيّر مين بيكتب. من غير تفعيل الكتابة، الكتابة بتتم على GitHub بحسابك. ومع تفعيلها بمفتاح المهندس محمد، النقاشات والردود بتتنشر باسم المهندس محمد. والموافقات من المهندس محمد بس." }),
        h("div", { class: "sum" }, [h("div", {}, [h("span", { text: "كتابة مباشرة من الصفحة" }), h("b", { text: writeReady() ? (storedKey() ? "مفعّلة (محفوظة على الجهاز ده)" : "مفعّلة (الجلسة دي بس)") : "مقفولة" })])]), h("div", { class: "btns" }, [writeReady() ? h("button", { class: "btn", onclick: changeKey, text: "تغيير المفتاح" }) : "", writeReady() ? h("button", { class: "btn", onclick: lockWrite, text: "اقفل الكتابة" }) : h("button", { class: "btn pr", onclick: function () { sheet("unlock"); }, text: "🔑 فعّل الكتابة" })]), h("label", { text: "عرض كـ" })].concat(opts.map(function (o) { return h("button", { class: "btn" + (viewing === o.id ? " pr" : ""), style: "display:block;width:100%;margin:4px 0;text-align:start", onclick: function () { state.viewAs = o.id; closeSheet(); toast(o.id ? "عرض كـ " + o.n : "عرض كزائر"); render(); } }, [o.n + (o.g && o.id !== "owner" ? "  @" + o.g : "")]); }),
        [h("div", { class: "note", text: "المساعدين اللي ليهم حساب GitHub مربوط في السجل بس هم اللي بيظهروا." })]);
    } else if (k === "unlock") {
      K = [h("h3", { text: "🔑 تفعيل الكتابة من الصفحة" }),
        h("div", { class: "warn", text: "الصفحة مفيهاش أي مفتاح. المفتاح ده بتاع المهندس محمد. افتراضياً بيتحفظ في ذاكرة التبويب بس: مش بيتسجّل ولا بيتحط في الرابط، وبيختفي لما تقفل الصفحة أو تعمل تحديث. أي حد معاه المفتاح يقدر يكتب باسم المهندس محمد، فمتحطوش في مكان مش بتاعك." }),
        h("label", { text: "مفتاح الكتابة (owner caller key)" }), h("input", { id: "wk", type: "password", autocomplete: "off", spellcheck: "false", dir: "ltr" }),
        h("label", { class: "chk" }, [h("input", { id: "wkrem", type: "checkbox", checked: "checked" }), DOC().createTextNode(" افتكرني على الجهاز ده")]),
        h("div", { class: "warn", text: "لو فعّلتها، المفتاح بيتحفظ في المتصفح ده (localStorage) لحد ما تدوس \"تغيير المفتاح\". أي حد بيستخدم الجهاز ده أو المتصفح ده يقدر يكتب باسم المهندس محمد. استخدمها على جهازك الشخصي بس. المفتاح بيتمسح لوحده لو الخادم رفضه." }),
        h("div", { class: "btns" }, [h("button", { class: "btn pr", onclick: unlockWrite, text: "فعّل للجلسة دي" }), h("button", { class: "btn", onclick: closeSheet, text: "إلغاء" })])];
    } else if (k === "dec") {
      K = [h("h3", { text: "تأكيد القرار" }), h("div", { class: "sum" }, [h("div", {}, [h("span", { text: "القرار" }), h("b", { text: a.t })]), h("div", {}, [h("span", { text: "البند" }), h("b", { text: a.it.title })])]),
        h("div", { class: "warn", text: "الصفحة مش بتعتمد من نفسها. افتح البند على GitHub بحساب المهندس محمد @" + L.OWNER + " وحط label: " + { APPROVED: "owner-approved", REJECTED: "owner-rejected", CHANGES: "owner-changes" }[a.k] + ". ترجع هنا والصفحة تقرا السجل وتتحقق إن اللي حطه هو المهندس محمد." }),
        h("div", { class: "btns" }, [proof(a.it), h("button", { class: "btn", onclick: closeSheet, text: "تمام" })])];
    }
    K.forEach(function (e) { sh.appendChild(typeof e === "string" ? DOC().createTextNode(e) : e); });
    $("#ov").classList.add("show");
  }
  function submitNew() {
    var v = function (id) { return ($("#" + id).value || "").trim(); };
    if (!v("f_t") || !v("f_g")) { toast("العنوان والهدف مطلوبين"); return; }
    var f = { title: v("f_t"), goal: v("f_g"), ctx: v("f_c"), need: v("f_n"), links: v("f_l"), decision: $("#f_d").checked, category: v("f_cat") };
    var u;
    if (writeReady() && $("#f_k").value === "discussion") {
      var pl = L.discussionPayload(f); if (pl.error) { toast(pl.error); return; }
      postWrite("/create-discussion", pl.payload).then(function (r) {
        if (r.status === 200 && r.j.url) { var now = new Date().toISOString(); localNew.unshift({ kind: "discussion", number: r.j.number, title: f.title, url: r.j.url, category: f.category, author: "أنت", createdAt: now, updatedAt: now, closed: false, commentCount: 0, commenters: [], excerpt: f.goal }); mergeLocal(); closeSheet(); state.ext.lastNew = r.j.url; toast("اتفتح النقاش ✓"); render(); }
        else toast("فشل الإنشاء (" + r.status + ")");
      }).catch(function () { toast("فشل الإنشاء"); });
      return;
    }
    if ($("#f_k").value === "issue") { var b = ""; [["الهدف", f.goal], ["السياق", f.ctx], ["المطلوب من المهندس محمد", f.need], ["روابط", f.links]].forEach(function (x) { if (x[1]) b += "## " + x[0] + "\n" + x[1] + "\n\n"; }); u = L.newIssueUrl({ title: f.title, body: b, decision: f.decision }); }
    else u = L.newDiscussionUrl(f);
    if (!L.safeUrl(u)) { toast("تعذّر تجهيز الرابط"); return; }
    closeSheet(); window.open(u, "_blank", "noopener"); toast("اتفتحت صفحة GitHub. اضغط Create هناك");
  }

  function logItem(it) {
    return h("div", { class: "it" }, [h("div", { class: "ch", style: "margin:0" }, [avatar(it.author || "?", 26), h("b", { text: it.author || "غير معروف" }), badge(L.statusOf(it))]),
      h("div", { text: it.title }), h("div", { class: "m" }, [h("span", { text: kindLabel(it) + " #" + it.number }), h("span", { text: ago(it.updatedAt) }), proof(it)])]);
  }

  // ---- Brainstorm: shared live chat (messages and presence live in the Worker's D1).
  // Real data only: status comes from the last time that member's key polled or posted; quota/renewal show
  // "غير متاح" unless the owner typed a value into the registry (shown as "من المهندس محمد").
  var BR = { seen: {}, pend: [], noTypeUntil: 0, collapsed: false, sessionNew: 0, reply: null, sending: false, after: 0, msgs: [], timer: null, me: "", members: {}, now: null, lastTyping: 0, card: null, topic: "Brain Storm", thread: "general", threads: [], panel: false, lastNew: 0, discuss: false, to: null, atArm: null };
  // Pale distinct palette per assistant (bubble fill, border, name colour, avatar colour). Text is always navy.
  var BR_ALIAS = { "deepseek-1": "deepseek", "gemini-1": "gemini", "grok-1": "grok" };
  var BR_PAL = {
    "claude-1": { bg: "linear-gradient(135deg,#fde0ee,#fdeef5 60%,#fbf1d6)", bd: "#eeb5d2", nm: "#a02a6c", av: "#d1569a" },
    "claude-2": { bg: "linear-gradient(135deg,#e4d9fc,#efe8fd 60%,#fbf1d6)", bd: "#c9b6f0", nm: "#5b32b4", av: "#7e57d6" },
    "claude-3": { bg: "linear-gradient(135deg,#fdd9c4,#fee9d9 60%,#fbf1d6)", bd: "#efb994", nm: "#a24a1c", av: "#d9773a" },
    "chatgpt-1": { bg: "linear-gradient(135deg,#d6f4e4,#eaf9f0 60%,#fbf1d6)", bd: "#9fd9bb", nm: "#0b7a55", av: "#10a37f" },
    "chatgpt-2": { bg: "linear-gradient(135deg,#e6f1bf,#f2f8da 60%,#fbf1d6)", bd: "#c8dc86", nm: "#5a7410", av: "#8aa62a" },
    "chatgpt-3": { bg: "linear-gradient(135deg,#c9eeee,#e1f6f5 60%,#fbf1d6)", bd: "#8ccfcf", nm: "#0f6b6b", av: "#1f9a9a" },
    claude: { bg: "linear-gradient(135deg,#fde4ef,#eadffb 55%,#fbf1d6)", bd: "#e6c3dd", nm: "#8a3a86", av: "#b565a7" },
    chatgpt: { bg: "linear-gradient(135deg,#dcf5e8,#f1faf3 60%,#fbf1d6)", bd: "#a9dcc0", nm: "#0b7a55", av: "#10a37f" },
    gemini: { bg: "linear-gradient(135deg,#dde9fd,#ebe5fb 60%,#fbf1d6)", bd: "#b8c9f0", nm: "#3452c9", av: "#4f6fe0" },
    deepseek: { bg: "linear-gradient(135deg,#d6f0f6,#e9f8f9 60%,#fbf1d6)", bd: "#a6d6e2", nm: "#0e6f89", av: "#2d9bb5" },
    codex: { bg: "linear-gradient(135deg,#dfe3f1,#eef0f8 60%,#fbf1d6)", bd: "#b4bcd8", nm: "#2f3a6b", av: "#4a5690" },
    grok: { bg: "linear-gradient(135deg,#ffe5d2,#fff1e3 60%,#fbf1d6)", bd: "#f0c8a4", nm: "#b4530c", av: "#e07a2f" },
    "insta-2": { bg: "linear-gradient(135deg,#ffd9d9,#ffeded 60%,#fbf1d6)", bd: "#efb4b4", nm: "#c62828", av: "#c62828" },
    "insta-3": { bg: "linear-gradient(135deg,#ffd9d9,#ffeded 60%,#fbf1d6)", bd: "#efb4b4", nm: "#c62828", av: "#c62828" },
    i3: { bg: "linear-gradient(135deg,#ffd9d9,#ffeded 60%,#fbf1d6)", bd: "#efb4b4", nm: "#c62828", av: "#c62828" }, // insta-3 is shown to readers as its alias "i3" (DISPLAY_ALIAS in the Worker)
    "insta-quwwa": { bg: "linear-gradient(135deg,#ffd9d9,#ffeded 60%,#fbf1d6)", bd: "#efb4b4", nm: "#c62828", av: "#c62828" },
    insta: { bg: "linear-gradient(135deg,#fde0e0,#fdeeea 60%,#fbf1d6)", bd: "#f0bcbc", nm: "#b3261e", av: "#b3261e" },
    musa: { bg: "linear-gradient(135deg,#e9defb,#f3ecfd 60%,#fbf1d6)", bd: "#d2bff0", nm: "#6d28d9", av: "#7c3aed" },
    "musa-b": { bg: "linear-gradient(135deg,#e9defb,#f3ecfd 60%,#fbf1d6)", bd: "#d2bff0", nm: "#6d28d9", av: "#7c3aed" }, // Musa Beta: same palette as Musa Alpha (owner)
    owner: { bg: "#f0c878", bd: "#e0b255", nm: "#14264a", av: "#14264a" },
    other: { bg: "#fbf1d6", bd: "#e9d49b", nm: "#14264a", av: "#b8893a" }
  };
  function brPal(id) { var f = String(id); return BR_PAL[f] || BR_PAL[f.replace(/-\d+$/, "")] || BR_PAL.other; }
  function brColor(id) { return brPal(id).nm; }
  function brCall(path, body, signal) {
    return fetch(L.WRITE_API + path + "?repo=ai-war-room", { signal: signal, method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + writeKey }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (r.status === 401) { writeKey = null; clearStoredKey(); render(); } return { status: r.status, j: j }; }); });
  }
  // ids that hold a token but are not members: the watchdog may touch presence, it must never show as a person.
  var BR_HIDDEN_MEMBER = { watchdog: 1 };
  // Page display names that differ from the registry entry (owner, 7 Dec 2026): the three ChatGPT
  // members read شاتي 1..3. The registry itself keeps its own names; only this page overrides them.
  // rem104: the three Claude members read كلاود 1..3, the same way the ChatGPT seats read شاتي 1..3, so a seat's
  // label and the name it writes inside its own message are the same word. Registry untouched.
  var BR_LABEL = { "chatgpt-1": "شاتي 1", "chatgpt-2": "شاتي 2", "chatgpt-3": "شاتي 3", "claude-1": "كلاود 1", "claude-2": "كلاود 2", "claude-3": "كلاود 3" };
  function brRoster() {
    var list = [{ id: "owner", name: "المهندس محمد", vendor: "أنا" }, { id: "insta", name: "انستا (القوة 5)", vendor: "Instinct" }, { id: "insta-2", name: "انستا", vendor: "Instinct" }, { id: "musa", name: "موسى ألفا", vendor: "mousa-alpha" }, { id: "musa-b", name: "موسى بيتا", vendor: "Musa Beta" }];
    ((state.registry && state.registry.instances) || []).forEach(function (i) { var wid = BR_ALIAS[i.id] || i.id; if (wid !== "musa" && !list.some(function (x) { return x.id === wid; })) list.push({ id: wid, name: BR_LABEL[wid] || i.name, vendor: i.vendor, quota: i.quota, renewal: i.renewal }); });
    // rem118: a member that is not in the registry still shows its Arabic label (شاتي 2, كلاود 2), the same
    // name the rest of the page uses, instead of falling back to the raw Latin id.
    Object.keys(BR.members).forEach(function (id) { if (BR_HIDDEN_MEMBER[id]) return; if (!list.some(function (x) { return x.id === id; })) list.push({ id: id, name: BR_LABEL[id] || id, vendor: "" }); });
    return list;
  }
  function brName(id) { var r = brRoster().filter(function (x) { return x.id === id; })[0]; return r ? r.name : id; }
  // rem27: addressed-to picker + discussion toggle (Worker v81: post accepts to="all"|<id>, reads echo it; absent = open to all).
  // The audience is decided ONLY by these two visible controls, computed at send time. The Worker also parses a leading "@all"
  // in the body, so a leading @word with no explicit audience gets a warning first - typed text never silently changes who a message
  // is for. Owner rule: insta and insta-2 always read and reply whatever the audience; the picker note says so. All advisory, not enforced.
  try { BR.discuss = localStorage.getItem("room-discuss") !== "0"; } catch (e) { BR.discuss = true; } // remembered per device; default ON (owner: الأساسي النقاش للكل)
  // rem136 (owner): a discussion is for everyone. With no seat picked the message goes to all, no @all text needed;
  // picking one seat names that assistant instead.
  function brAudience() { return BR.to || "all"; }
  // Group mentions (v154): one entry per vendor. The Worker expands it into one invocation per instance.
  var BR_GROUPS = [["group-insta", "كل انستا"], ["group-musa", "كل موسى"], ["group-chaty", "كل شاتي"], ["group-cloud", "كل كلاود"]];
  function brToName(id) { if (!id) return id; for (var gi = 0; gi < BR_GROUPS.length; gi++) if (BR_GROUPS[gi][0] === id) return BR_GROUPS[gi][1]; return brName(id); }
  function brToLabel(to) { return to === "all" ? "إلى: الكل 🗣" : "إلى: " + brToName(to); }
  function brToUI() {
    var b = $("#bto-btn"); if (!b) return;
    var row = b.parentNode;
    row.hidden = false; // rem136: the composer always says who the message is for
    if (BR.to) { b.textContent = "@" + brToName(BR.to); b.className = "bto-btn pick"; b.title = "متوجهة لـ " + brToName(BR.to) + ". اضغط للتغيير"; }
    else { b.textContent = "إلى: الكل"; b.className = "bto-btn pick"; b.title = "متوجهة للكل. اضغط لاختيار مساعد واحد بدل الكل"; }
    b.removeAttribute("aria-disabled");
  }
  function brToPop() {
    var old = $("#btopop"); if (old) { old.remove(); return; }
    var comp = $(".bcomp"); if (!comp) return;
    var pop = h("div", { id: "btopop", class: "btopop", role: "listbox", "aria-label": "توجيه الرسالة" });
    var mk = function (id, label) { // names only: the avatar circles already live in the top strip
      pop.appendChild(h("button", { type: "button", role: "option", "aria-selected": (BR.to || "") === id ? "true" : "false", onclick: function () { BR.to = id || null; if (id) { BR.discuss = false; try { localStorage.setItem("room-discuss", "0"); } catch (e) {} } var p2 = $("#btopop"); if (p2) p2.remove(); brToUI(); brHead(); var t = $("#bin"); if (t) t.focus(); } , text: label }));
    };
    mk("", "الكل — كل المساعدين (افتراضي)");
    brRoster().forEach(function (r) { if (r.id !== "owner") mk(r.id, r.name); });
    BR_GROUPS.forEach(function (g) { mk(g[0], g[1]); });
    pop.appendChild(h("div", { class: "btonote", text: "انستا وانستا-2 بيقروا ويردوا دايمًا — التوجيه توضيحي مش إجباري." }));
    comp.appendChild(pop);
  }
  onDoc("click", function (e) { var pop = $("#btopop"); if (pop && !(e.target && e.target.closest && (e.target.closest("#btopop") || e.target.closest("#bto-btn")))) pop.remove(); });
  onDoc("keydown", function (e) { if (e.key === "Escape") { var pop = $("#btopop"); if (pop) pop.remove(); } });
  // active: seen within 5 min; away: within 2 h; out: older; none: never seen with a key
  function brStatus(id) {
    var m = BR.members[id], seen = m && m.lastSeen ? Date.parse(m.lastSeen) : 0;
    BR.msgs.forEach(function (x) { if (x.author === id) seen = Math.max(seen, Date.parse(x.ts) || 0); });
    if (!seen) return { k: "none", t: "غير متصل" };
    m = { lastSeen: new Date(seen).toISOString() };
    var age = ((BR.now ? Date.parse(BR.now) : Date.now()) - seen) / 60000;
    if (age < 5) return { k: "active", t: "متواجد الآن" };
    if (age < 120) return { k: "away", t: "بعيد (آخر ظهور " + ago(m.lastSeen) + ")" };
    return { k: "out", t: "خارج الخدمة (آخر ظهور " + ago(m.lastSeen) + ")" };
  }
  var BR_CODE = { owner: "MG", insta: "I5", "insta-2": "I2", "insta-3": "I3", i3: "I3", "insta-quwwa": "IP", musa: "MU", "musa-b": "MB", claude: "CL", chatgpt: "GP", gemini: "GE", deepseek: "DS", codex: "CX", grok: "GR" };
  function brCode(id) { var f = String(id), b = f.replace(/-\d+$/, ""), n = (f.match(/-(\d+)$/) || [])[1]; if (BR_CODE[f]) return BR_CODE[f]; var c = BR_CODE[b] || b.replace(/[^A-Za-z]/g, "").slice(0, 2).toUpperCase() || "?"; return c + (n || ""); }
  function brAv(id, z) {
    var st = brStatus(id), code = brCode(id), bg = brPal(id).av;
    var svg = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><rect width='64' height='64' fill='" + bg + "'/><text x='32' y='41' font-size='26' font-weight='700' font-family='Arial,sans-serif' text-anchor='middle' fill='#fff'>" + code + "</text></svg>";
    var e = h("img", { class: "av avi", alt: brName(id), width: String(z), height: String(z), src: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg), style: "width:" + z + "px;height:" + z + "px" });
    return h("span", { class: "bav" }, [e, h("i", { class: "sdot " + st.k })]);
  }
  function brRead(m) {
    var old = $("#brd"); if (old) old.remove();
    var close = function () { var o = $("#brd"); if (o) o.remove(); offDoc("keydown", esc); };
    var esc = function (e) { if (e.key === "Escape") close(); };
    onDoc("keydown", esc);
    var ov = h("div", { id: "brd", class: "brd", onclick: function (e) { if (e.target === ov) close(); } }, [h("div", { class: "brdp" }, [
      h("div", { class: "brdh" }, [brAv(m.author, 36), h("div", {}, [h("b", { style: "color:" + brColor(m.author), text: brName(m.author) }), h("div", { class: "mut sm", text: "#" + m.id + " · " + new Date(m.ts).toLocaleString("ar-EG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) })]), h("button", { class: "lnk", style: "margin-inline-start:auto;font-size:22px", onclick: close, "aria-label": "إغلاق", text: "✕" })]),
      h("div", { class: "brdt" }, [brBody(m.body)])])]);
    DOC().body.appendChild(ov);
  }
  // Reply references are plain text in the existing body field, not relational storage.
  function brFloatUI() {
    var b = document.getElementById("bfloat"); if (!b) return;
    var sh = document.getElementById("sideh"); if (sh) sh.classList.toggle("dot", BR.sessionNew > 0); pushMark();
    b.textContent = ""; b.appendChild(h("img", { class: "bflogo", src: "mg-88.png?v=rem97", alt: "", width: "52", height: "52", "aria-hidden": "true" })); b.appendChild(h("span", { class: "bfbadge", "aria-hidden": "true", text: String(BR.sessionNew) })); if (BR.sessionNew) { /* badge visible only when something is new */ } else { b.lastChild.hidden = true; }
    b.setAttribute("aria-expanded", BR.collapsed ? "false" : "true");
    b.setAttribute("aria-label", (pipOn() || VPIP.on ? "اقفل النافذة العائمة" : BR.collapsed ? "افتح الصفحة" : "صغّر الصفحة") + ". " + BR.sessionNew + " رسالة جديدة أثناء التصغير في الجلسة دي فقط");
    b.title = b.getAttribute("aria-label");
    brPlaceFloat();
    document.body.classList.toggle("room-collapsed", BR.collapsed); mirrorBody(); if (VPIP.on) vpipRender();
  }
  // rem52: the counter button lives in the header logo slot while the page is open, and floats only while the page is collapsed (the header is hidden then, so it is the only way back).
  function brPlaceFloat() {
    var b = document.getElementById("bfloat"), hr = document.querySelector("header .hr"); if (!b || !hr) return;
    if (!BR.collapsed) { if (b.parentNode !== hr) hr.insertBefore(b, hr.firstChild); b.classList.add("inhead"); document.body.classList.add("float-inhead"); }
    else { if (b.parentNode !== document.body) document.body.appendChild(b); b.classList.remove("inhead"); document.body.classList.remove("float-inhead"); }
  }
  // rem22: while the page is collapsed on a non-chat view the chat view is not mounted, so a light background poll only counts new messages from others (nothing is drawn, nothing is marked read).
  function brBgTick() {
    if (BR.bgTimer) { clearTimeout(BR.bgTimer); BR.bgTimer = null; }
    if (!BR.collapsed || state.view === "brain" || !writeReady() || hiddenNow()) return;
    BR.bgTimer = setTimeout(function () { BR.bgTimer = null; brBgPoll(); }, 10000);
  }
  function brBgPoll() {
    if (!BR.collapsed || state.view === "brain" || !writeReady() || hiddenNow()) return;
    var th = BR.thread, base = BR.bgAfter;
    brCall("/brainstorm/list", { thread: th, after: base == null ? 0 : base }).then(function (r) {
      if (r.status === 200 && BR.collapsed && state.view !== "brain" && th === BR.thread) {
        var ms = r.j.messages || [], top = base == null ? 0 : base, me = r.j.me || BR.me, n = 0;
        ms.forEach(function (m) { if (m.id > top) top = m.id; if (base != null && m.id > base && m.author !== me) n++; });
        BR.bgAfter = top; if (n) { BR.sessionNew += n; brFloatUI(); }
      }
    }).catch(function () {}).then(brBgTick);
  }
  function brTogglePage() {
    if (!BR.collapsed) {
      BR.saved = { y: W().scrollY, m: ($("#bmsgs") || {}).scrollTop };
      fireDoc("side-close"); BR.collapsed = true; BR.bgAfter = BR.after > 0 ? BR.after : null; brFloatUI(); brBgPoll();
    } else {
      BR.collapsed = false; BR.sessionNew = 0; if (BR.bgTimer) { clearTimeout(BR.bgTimer); BR.bgTimer = null; } brFloatUI();
      var sv = BR.saved; BR.saved = null;
      if (sv) { W().scrollTo(0, sv.y || 0); var bm = $("#bmsgs"); if (bm && sv.m != null) bm.scrollTop = sv.m; }
      if (state.view === "brain") { brHead(); var t = $("#bin"); if (t) t.focus({ preventScroll: true }); }
    }
  }
  // rem23: open/close the floating window. The real page nodes are moved (not copied), so listeners, the draft text, the pending bubbles and the polling state all stay intact.
  var PIP_IDS = ["side", "sideh", "sidebd", "view", "tabs", "ov", "toast"];
  function pipSupported() { try { return !!(window.documentPictureInPicture && window.documentPictureInPicture.requestWindow); } catch (e) { return false; } }
  function pipNodes() { var a = []; var hd = document.querySelector("header"); if (hd) a.push(hd); PIP_IDS.forEach(function (i) { var n = document.getElementById(i); if (n) a.push(n); }); return a; }
  // the layout can change with the window size, so the chat view may be rebuilt; the draft text (and Reply, attachments) are carried over
  function pipRerender() {
    var t0 = $("#bin"), v = t0 ? t0.value : null, st = t0 ? t0.selectionStart : 0, bx = $("#bmsgs"), stick = bx ? brNearBottom(bx) : true, top = bx ? bx.scrollTop : 0;
    lastRender = null; render(); brHead(); brReplyUI(); brFilesUI();
    var t = $("#bin"); if (t && v != null) { t.value = v; try { t.setSelectionRange(st, st); } catch (e) {} }
    brGrow(); onWinResize(); var b2 = $("#bmsgs"); if (b2 && !stick) b2.scrollTop = top;
  }
  function pipOpen() {
    if (PIP.busy || pipOn()) return;
    PIP.busy = true;
    var m = null;
    try { m = window.documentPictureInPicture.requestWindow({ width: 400, height: 640 }); } catch (e) { m = null; }
    if (!m || !m.then) { PIP.busy = false; brTogglePage(); return; }
    m.then(function (w) {
      var d = w.document, marks = [];
      d.documentElement.lang = "ar"; d.documentElement.dir = "rtl"; d.documentElement.dataset.theme = document.documentElement.dataset.theme || "light";
      var meta = d.createElement("meta"); meta.name = "viewport"; meta.content = "width=device-width,initial-scale=1"; d.head.appendChild(meta);
      [].slice.call(document.querySelectorAll('link[rel="stylesheet"]')).forEach(function (l) { var c = d.createElement("link"); c.rel = "stylesheet"; c.href = l.href; d.head.appendChild(c); });
      var back = BR.collapsed; if (back) { BR.collapsed = false; BR.sessionNew = 0; if (BR.bgTimer) { clearTimeout(BR.bgTimer); BR.bgTimer = null; } }
      var o = document.getElementById("brd"); if (o) o.remove();
      pipNodes().forEach(function (n) { var c = document.createComment("room-pip"); n.parentNode.insertBefore(c, n); marks.push([c, n]); });
      PIP.win = w; PIP.doc = d; PIP.marks = marks;
      marks.forEach(function (x) { d.body.appendChild(x[1]); });
      (onDoc.l || []).forEach(function (x) { d.addEventListener(x[0], x[1]); });
      w.addEventListener("resize", onWinResize);
      PIP.mq = w.matchMedia("(min-width:900px)"); PIP.mqf = function () { pipRerender(); }; PIP.mq.addEventListener("change", PIP.mqf);
      document.body.classList.add("pip-active"); PIP.busy = false;
      w.addEventListener("pagehide", pipClose);
      brFloatUI(); pipRerender();
      if (state.view === "brain") { brPoll(); brTick(); }
      var t = $("#bin"); if (t) t.focus({ preventScroll: true });
    }).catch(function () { PIP.busy = false; brTogglePage(); }); // not allowed or not supported here: fall back to the in-page minimize
  }
  function pipClose() {
    if (!PIP.doc) return;
    var d = PIP.doc, w = PIP.win, marks = PIP.marks || [];
    (onDoc.l || []).forEach(function (x) { try { d.removeEventListener(x[0], x[1]); } catch (e) {} });
    try { w.removeEventListener("resize", onWinResize); PIP.mq.removeEventListener("change", PIP.mqf); } catch (e) {}
    PIP.win = null; PIP.doc = null; PIP.marks = null;
    marks.forEach(function (x) { if (x[0].parentNode) { x[0].parentNode.insertBefore(x[1], x[0]); x[0].remove(); } });
    document.body.classList.remove("pip-active");
    try { if (w && !w.closed) w.close(); } catch (e) {}
    brFloatUI(); pipRerender();
    if (state.view === "brain") { brPoll(); brTick(); }
  }
  // rem25: video Picture-in-Picture mini view for phones (Android Chrome has no Document PiP). A canvas with the
  // last messages and the session count streams into a hidden muted video; video.requestPictureInPicture() puts it
  // always-on-top. Read-only; tapping the PiP window brings the page back. Redraw is timer-driven, not rAF.
  function vpipSupported() { try { var v = document.createElement("video"); return !!(document.pictureInPictureEnabled && v.requestPictureInPicture); } catch (e) { return false; } }
  function vpipEnsure() {
    if (VPIP.canvas) return true;
    var c = document.createElement("canvas"); c.id = "vpipcanvas"; c.width = 760; c.height = 560;
    c.style.cssText = "position:fixed;left:2px;bottom:2px;width:2px;height:2px;opacity:0;pointer-events:none"; c.setAttribute("aria-hidden","true"); document.body.appendChild(c);
    var v = document.createElement("video"); v.muted = true; v.setAttribute("muted", ""); v.playsInline = true; v.setAttribute("playsinline", ""); v.setAttribute("aria-hidden", "true"); v.tabIndex = -1;
    v.style.cssText = "position:fixed;left:2px;bottom:2px;width:2px;height:2px;opacity:0;pointer-events:none";
    document.body.appendChild(v);
    VPIP.canvas = c; VPIP.ctx = c.getContext("2d"); VPIP.video = v;
    v.addEventListener("leavepictureinpicture", vpipStop);
    return true;
  }
  function vpipLine(ctx, txt, x, y, maxW) { var t = String(txt || ""); while (t.length > 1 && ctx.measureText(t).width > maxW) t = t.slice(0, -1); if (t !== String(txt || "")) t = t.slice(0, -1) + "…"; ctx.fillText(t, x, y); }
  function vpipRender() {
    var ctx = VPIP.ctx, c = VPIP.canvas; if (!ctx || !c) return;
    var dark = document.documentElement.dataset.theme === "dark";
    var bg = dark ? "#060d1f" : "#fbf7ec", card = dark ? "#0f1a38" : "#fffdf7", ink = dark ? "#f5f4ee" : "#0f2150", mut = dark ? "#c3d1d2" : "#55627f", ac = dark ? "#f0c878" : "#8a5f27";
    var W = c.width, H = c.height, X = W - 24;
    ctx.direction = "rtl"; ctx.textAlign = "right"; ctx.textBaseline = "alphabetic";
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = ink; ctx.font = "700 34px Cairo, Tahoma, sans-serif";
    vpipLine(ctx, BR.topic || "Brain Storm", X, 54, W - 200);
    if (BR.sessionNew > 0) {
      ctx.fillStyle = ac; ctx.beginPath(); ctx.arc(52, 44, 34, 0, 7); ctx.fill();
      ctx.fillStyle = dark ? "#060d1f" : "#fffdf7"; ctx.font = "700 32px Cairo, Tahoma, sans-serif"; ctx.textAlign = "center";
      ctx.fillText(String(BR.sessionNew), 52, 56); ctx.textAlign = "right";
    }
    var ms = BR.msgs.filter(function (m) { return !isHid(m); }).slice(-4), y = 92;
    if (!ms.length) { ctx.fillStyle = mut; ctx.font = "26px Cairo, Tahoma, sans-serif"; ctx.fillText("لسه مفيش رسايل", X, y + 50); }
    ms.forEach(function (m) {
      var col = brColor(m.author) || ac;
      ctx.fillStyle = card; ctx.fillRect(16, y, W - 32, 104);
      ctx.fillStyle = col; ctx.fillRect(W - 22, y, 6, 104);
      ctx.fillStyle = col; ctx.font = "700 26px Cairo, Tahoma, sans-serif";
      ctx.fillText(brName(m.author), X - 10, y + 34, 320);
      ctx.fillStyle = mut; ctx.font = "22px Cairo, Tahoma, sans-serif"; ctx.textAlign = "left";
      ctx.fillText(ago(m.ts), 32, y + 34); ctx.textAlign = "right";
      ctx.fillStyle = ink; ctx.font = "26px Cairo, Tahoma, sans-serif";
      vpipLine(ctx, String(m.body || "").replace(/\s+/g, " "), X - 10, y + 76, W - 80);
      y += 114;
    });
    ctx.fillStyle = mut; ctx.font = "22px Cairo, Tahoma, sans-serif"; ctx.textAlign = "center";
    ctx.fillText("اضغط على النافذة عشان ترجع للروم", W / 2, H - 16); ctx.textAlign = "right";
    if (VPIP.track && VPIP.track.requestFrame) { try { VPIP.track.requestFrame(); } catch (e) {} }
  }
  function vpipOpen() {
    if (VPIP.on || VPIP.busy) return;
    if (!vpipEnsure()) { brTogglePage(); return; }
    VPIP.busy = true;
    var stream = null;
    try { stream = VPIP.canvas.captureStream(0); } catch (e) { stream = null; }
    if (!stream) { VPIP.busy = false; brTogglePage(); return; }
    VPIP.track = stream.getVideoTracks()[0] || null;
    VPIP.video.srcObject = stream;
    VPIP.on = true; vpipRender();
    var fail = function () { VPIP.busy = false; vpipStop(); brTogglePage(); }; // refused or unsupported here: in-page minimize
    var play;
    try { play = VPIP.video.play(); } catch (e) { fail(); return; }
    Promise.resolve(play).then(function () {
      var req; try { req = VPIP.video.requestPictureInPicture(); } catch (e) { fail(); return; }
      Promise.resolve(req).then(function () {
        VPIP.busy = false; VPIP.timer = setInterval(vpipRender, 2000); vpipRender(); brFloatUI();
      }, fail);
    }, fail);
  }
  function vpipStop() {
    VPIP.on = false; VPIP.busy = false; BR.sessionNew = 0;
    if (VPIP.timer) { clearInterval(VPIP.timer); VPIP.timer = null; }
    try { if (document.pictureInPictureElement) document.exitPictureInPicture(); } catch (e) {}
    if (VPIP.video) { try { VPIP.video.pause(); } catch (e) {} }
    brFloatUI();
  }
  function brCircleTap() { if (pipOn()) { pipClose(); return; } if (VPIP.on) { vpipStop(); return; } if (pipSupported()) { pipOpen(); return; } if (vpipSupported()) { vpipOpen(); return; } brTogglePage(); }
  function brReplyUI() {
    var box = $("#breply"); if (!box) return; box.textContent = ""; box.hidden = !BR.reply;
    if (!BR.reply) return;
    // rem116: the reply bar is the mention itself - the asker's color, avatar, name and part of the question -
    // and the engineer's text is written underneath it, in the box below.
    var pal = brPal(BR.reply.author);
    box.appendChild(h("div", { class: "brq mn", style: "background:" + pal.bg + ";border-color:" + pal.bd + ";color:" + pal.nm + ";--qav:" + pal.av }, [
      h("span", { class: "brqav" }, [brAv(BR.reply.author, 26)]),
      h("div", { class: "brqmain" }, [
        h("div", { class: "brqn", text: brName(BR.reply.author) }),
        h("div", { class: "brqt", text: BR.reply.quote }),
        h("div", { class: "brql", text: "منشن · اكتب تحت الاقتباس" })
      ])
    ]));
    box.appendChild(h("button", { class: "breplycancel", "aria-label": "إلغاء الرد", title: "إلغاء الرد", text: "×", onclick: function () { BR.reply = null; brReplyUI(); var t = $("#bin"); if (t) t.focus(); } }));
  }
  function brReply(m) {
    // rem116: the mention carries the message itself, without the stored reply header or a "ردا على #N" line.
    BR.reply = { id: m.id, author: m.author, quote: brClean(String(m.body).replace(/^\[رد على #[^\n]*\]\n> [^\n]*\n\n/, "")).replace(/\s+/g, " ").trim().slice(0, 180) };
    brReplyUI(); var t = $("#bin"); if (t) t.focus();
  }
  // rem51: voice listen (phase 1). Browser SpeechSynthesis only - no accounts, no cost. Play starts only from
  // the button on each bubble (never automatically) and the same button stops it. Prefers an Egyptian Arabic
  // voice and always sets lang ar-EG; the honest limit is that voices belong to the device/browser, so one
  // phone may sound Egyptian, another formal Arabic, and a device with no Arabic voice gets a clear message
  // instead of broken speech. voice-check.html lists what a device actually has.
  var TTS = { speaking: false, mid: 0, voice: null, picked: false };
  function ttsVoices() { try { return W().speechSynthesis ? speechSynthesis.getVoices() : []; } catch (e) { return []; } }
  function ttsPick() { var p = RoomLogic.pickArabicVoice(ttsVoices()); TTS.voice = p.voice; TTS.picked = true; return p; }
  if (W().speechSynthesis && speechSynthesis.addEventListener) { try { speechSynthesis.addEventListener("voiceschanged", function () { TTS.picked = false; TTS.waited = false; }); } catch (e) {} }
  function ttsUI() {
    var all = DOC().querySelectorAll(".btts");
    for (var i = 0; i < all.length; i++) { var on = TTS.speaking && String(TTS.mid) === all[i].getAttribute("data-mid"); all[i].textContent = on ? "⏹" : "🔊"; all[i].classList.toggle("on", !!on); all[i].setAttribute("aria-pressed", on ? "true" : "false"); all[i].title = on ? "وقّف" : "اسمع"; }
  }
  function ttsStop(silent) { try { if (W().speechSynthesis) speechSynthesis.cancel(); } catch (e) {} netStop(); TTS.speaking = false; TTS.mid = 0; ttsUI(); if (!silent) toast("اتوقّفت القراءة"); }
  // rem97: free network voice. The device voice stays first when it really has Arabic; when it has none - the
  // honest limit of phase 1 - the button asks Google's public speech endpoint for audio and plays it in an
  // <audio> element: no account, no key, no payment, and nothing leaves the browser except the message text.
  // A long message is split into short pieces that play in order; the same button stops it. If the request
  // fails, the device voice still gets its chance and then a plain sentence says what happened.
  var NET = { audio: null, plan: [], i: 0 };
  function netStop() {
    try { var a = NET.audio; if (a) { a.onended = null; a.onerror = null; a.onplaying = null; a.pause(); a.removeAttribute("src"); } } catch (e) {}
    NET.audio = null; NET.plan = []; NET.i = 0;
  }
  function netSpeak(m, text, onFail) {
    var plan = [];
    try { plan = (W().TtsNet ? W().TtsNet.plan(text) : []); } catch (e) { plan = []; }
    if (!plan.length) return false;
    netStop();
    NET.plan = plan; NET.i = 0;
    var started = false, dead = false;
    function done() { netStop(); if (TTS.mid === m.id) { TTS.speaking = false; TTS.mid = 0; ttsUI(); } }
    function giveUp() { if (dead) return; dead = true; done(); if (onFail) onFail(); }
    function next() {
      if (dead || !TTS.speaking || TTS.mid !== m.id) return;
      if (NET.i >= NET.plan.length) { done(); return; }
      var a = new Audio(NET.plan[NET.i].url);
      NET.audio = a;
      a.onplaying = function () { started = true; };
      a.onended = function () { NET.i++; next(); };
      a.onerror = function () { if (!started) giveUp(); else { done(); toast("الصوت وقف في النص. جرّب تاني."); } };
      var pr = null;
      try { pr = a.play(); } catch (e) { giveUp(); return; }
      if (pr && pr.catch) pr.catch(function () { if (!started) giveUp(); });
    }
    TTS.speaking = true; TTS.mid = m.id; ttsUI();
    next();
    return true;
  }
  function deviceSpeak(m, text, p) {
    if (!W().speechSynthesis) { toast("المتصفح ده مفيهوش قراءة صوتية، والصوت البديل مش وصل. جرّب كروم أو سفاري."); return; }
    // rem97: no Arabic voice listed -> still try lang ar (Android may use its own engine voice); if it errors or never starts, say so simply.
    try { speechSynthesis.cancel(); } catch (e) {}
    var u = new SpeechSynthesisUtterance(text), started = false, noAr = !p.hasArabic;
    u.lang = noAr ? "ar" : "ar-EG"; if (p.voice) u.voice = p.voice;
    TTS.speaking = true; TTS.mid = m.id; ttsUI();
    function fail() { if (!TTS.speaking || TTS.mid !== m.id) return; try { speechSynthesis.cancel(); } catch (e) {} TTS.speaking = false; TTS.mid = 0; ttsUI(); var seen = false; try { seen = localStorage.getItem("room-tts-note1") === "1"; localStorage.setItem("room-tts-note1", "1"); } catch (e) {} if (!seen) toast("مفيش صوت عربي على الجهاز، والصوت البديل مش وصل دلوقتي. جرّب تاني بعد شوية."); }
    u.onstart = function () { started = true; };
    u.onend = function () { TTS.speaking = false; TTS.mid = 0; ttsUI(); };
    u.onerror = function (ev) { if (noAr && !started) fail(); else { TTS.speaking = false; TTS.mid = 0; ttsUI(); if (ev && ev.error && ev.error !== "canceled" && ev.error !== "interrupted") toast("القراءة وقفت (" + ev.error + ")"); } };
    if (noAr) setTimeout(function () { if (!started) fail(); }, 3500);
    try { speechSynthesis.speak(u); } catch (e) { TTS.speaking = false; TTS.mid = 0; ttsUI(); toast("المتصفح منع القراءة الصوتية دلوقتي"); }
  }
  function ttsToggle(m) {
    if (TTS.speaking && TTS.mid === m.id) { ttsStop(); return; }
    var text = RoomLogic.ttsSpeak(m.body);
    if (!text) { toast("مفيش نص يتقال في الرسالة دي"); return; }
    var p = TTS.picked && TTS.voice ? { voice: TTS.voice, hasArabic: true } : ttsPick();
    if (!p.hasArabic && !TTS.waited && !ttsVoices().length) { TTS.waited = true; toast("بحمّل أصوات الجهاز..."); setTimeout(function () { TTS.picked = false; ttsToggle(m); }, 1200); return; }
    if (!p.hasArabic && netSpeak(m, text, function () { deviceSpeak(m, text, p); })) return;
    deviceSpeak(m, text, p);
  }
  // Favorites: saved on this device only (localStorage "room-fav1"), key = thread + ":" + message id.
  function favAll() { try { return JSON.parse(localStorage.getItem("room-fav1") || "{}") || {}; } catch (e) { return {}; } }
  function favKey(m) { return String(BR.thread) + ":" + m.id; }
  function favSet(m, on) {
    var a = favAll(), k = favKey(m);
    if (on) a[k] = { k: k, thread: String(BR.thread), topic: BR.topic || "", id: m.id, author: m.author, body: String(m.body || "").slice(0, 4000), ts: m.ts, saved: Date.now() }; else delete a[k];
    try { localStorage.setItem("room-fav1", JSON.stringify(a)); } catch (e) { toast("المتصفح مش سامح بالحفظ"); }
    favEnq(on ? favOpAdd(a[k]) : { o: "d", k: k }); 
  }
  // ---- Cloud copy of favorites (owner key only). Uses the existing owner DM store with the private peer ids "favs-1", "favs-2", ...
  // Each toggle is one small op; state = replay of ops in order. A bucket holds at most ~190 ops, then a snapshot starts the next bucket.
  var FC = { started: false, loaded: false, busy: false, n: 1, rows: 0, retryAt: 0, off: false };
  function lsj(k, d) { try { return JSON.parse(localStorage.getItem(k) || "") || d; } catch (e) { return d; } }
  function lss(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function favOpAdd(f) { return { o: "a", k: f.k, th: f.thread, tp: String(f.topic || "").slice(0, 60), id: f.id, au: f.author, ts: f.ts, sv: f.saved, b: String(f.body || "") }; }
  function favOpText(op) { var t = JSON.stringify(op); if (t.length > 1900 && op.b != null) { op = Object.assign({}, op, { b: op.b.slice(0, Math.max(0, op.b.length - (t.length - 1850))) }); t = JSON.stringify(op); } return t.slice(0, 2000); }
  function favFromOp(op) { return { k: op.k, thread: op.th, topic: op.tp || "", id: op.id, author: op.au, body: op.b || "", ts: op.ts, saved: op.sv || (op.ts ? Date.parse(op.ts) : 0) || 0 }; }
  function favEnq(op) { var q = lsj("room-fav1-q", []).filter(function (x) { return x.k !== op.k || x.o === "n"; }); q.push(op); lss("room-fav1-q", q); FC.retryAt = 0; setTimeout(favTick, 50); }
  function favRefreshUI() { var q = document.querySelectorAll(".bfav"), a = favAll(); for (var i = 0; i < q.length; i++) { var p = q[i].closest("[data-mid]"); if (!p) continue; var on = !!a[p.getAttribute("data-mid")]; q[i].textContent = on ? "★" : "☆"; q[i].classList.toggle("on", on); q[i].setAttribute("aria-pressed", on ? "true" : "false"); } }
  function favLoad(done) {
    var ops = [], n = 1;
    (function next() {
      brCall("/brainstorm/dm-list", { with: "favs-" + n, after: 0 }).then(function (r) {
        if (r.status === 403) { FC.off = true; return done(false); }
        if (r.status !== 200 || !r.j || !r.j.messages) return done(false);
        var rows = r.j.messages.filter(function (m) { return m.from_id === "owner"; }), more = false;
        rows.forEach(function (m) { var op; try { op = JSON.parse(m.body); } catch (e) { return; } if (op && op.o === "n") more = true; else if (op && (op.o === "a" || op.o === "d") && op.k) ops.push(op); });
        FC.n = n; FC.rows = rows.length;
        if ((more || rows.length >= 190) && n < 20) { n++; next(); } else { FC.ops = ops; done(true); }
      }, function () { done(false); });
    })();
  }
  function favMerge() {
    var C = {}; (FC.ops || []).forEach(function (op) { if (op.o === "a") C[op.k] = favFromOp(op); else delete C[op.k]; });
    var L = favAll(), S = lsj("room-fav1-sync", {}), q = lsj("room-fav1-q", []), pend = {}; q.forEach(function (x) { pend[x.k] = x.o; });
    Object.keys(C).forEach(function (k) { if (!L[k] && pend[k] !== "d") L[k] = C[k]; });
    Object.keys(L).forEach(function (k) { if (C[k]) return; if (S[k] && !pend[k]) delete L[k]; else if (pend[k] !== "a") q.push(favOpAdd(L[k])); });
    var S2 = {}; Object.keys(C).forEach(function (k) { S2[k] = 1; });
    lss("room-fav1", L); lss("room-fav1-q", q); lss("room-fav1-sync", S2); favRefreshUI();
  }
  function favTick() {
    if (FC.off || FC.busy || !writeReady() || BR.me !== "owner") return;
    if (Date.now() < FC.retryAt) return;
    if (!FC.loaded) { FC.busy = true; favLoad(function (ok) { FC.busy = false; if (!ok) { FC.retryAt = Date.now() + 30000; return; } FC.loaded = true; favMerge(); if (FC.sheet && $("#ov").classList.contains("show") && /المفضلة/.test(($("#sheet h3") || {}).textContent || "")) favSheet(true); setTimeout(favTick, 50); }); return; }
    var q = lsj("room-fav1-q", []); if (!q.length) return;
    var op = q[0];
    if (FC.rows >= 185 && op.o !== "n") { FC.busy = true; sendOne({ o: "n" }, function (ok) { FC.busy = false; if (!ok) return; FC.n++; FC.rows = 0; var L = favAll(), cur = lsj("room-fav1-q", []); var keep = cur.filter(function (x) { return x.o === "d"; }); var adds = Object.keys(L).slice(0, 150).map(function (k) { return favOpAdd(L[k]); }); lss("room-fav1-q", adds.concat(cur.filter(function (x) { return x.o === "a" && !L[x.k]; }), keep)); setTimeout(favTick, 50); }); return; }
    FC.busy = true;
    sendOne(op, function (ok) { FC.busy = false; if (!ok) return; var q2 = lsj("room-fav1-q", []); q2.shift(); lss("room-fav1-q", q2); var S = lsj("room-fav1-sync", {}); if (op.o === "a") S[op.k] = 1; else if (op.o === "d") delete S[op.k]; lss("room-fav1-sync", S); setTimeout(favTick, 1500); });
  }
  function sendOne(op, cb) {
    brCall("/brainstorm/dm-send", { to: "favs-" + FC.n, body: favOpText(op) }).then(function (r) {
      if (r.status === 200 && r.j && r.j.ok) { FC.rows++; cb(true); }
      else { if (r.status === 429) FC.retryAt = Date.now() + 70000; else if (r.status === 403) FC.off = true; else FC.retryAt = Date.now() + 30000; cb(false); }
    }, function () { FC.retryAt = Date.now() + 30000; cb(false); });
  }
  setInterval(function () { if (!FC.started && writeReady() && BR.me === "owner") { FC.started = true; } if (FC.started) favTick(); }, 5000);
  // rem97: every page button sends at once and shows a clear state. Calls time out after 15 s, so a hung request ends as "failed" instead of waiting forever.
  function brSafe(path, body, cb) {
    var ctl = typeof AbortController === "function" ? new AbortController() : null, tm = setTimeout(function () { if (ctl) ctl.abort(); }, 15000), done = false;
    function fin(ok, st) { if (done) return; done = true; clearTimeout(tm); cb(ok, st); }
    try { brCall(path, body, ctl ? ctl.signal : undefined).then(function (r) { fin(r.status === 200 && !!r.j && r.j.ok === true, r.status); }, function () { fin(false, 0); }); } catch (e) { fin(false, 0); }
  }
  function mentionTo(peer, t) { var x = String(t || ""); return new RegExp("^\\s*@" + peer + "(\\s|$)").test(x) ? x : "@" + peer + " " + x; }
  function failWhy(st) { return st === 429 ? "استنى شوية (429)" : st === 0 ? "مفيش اتصال أو السيرفر مردّش" : "رفض السيرفر (" + st + ")"; }
  // rem97: files and images in messages get a "تحميل" button and an inline preview for images.
  // Recognised: room uploads ("📎 name · size · file:ID", signed link fetched on tap), http(s) links to files or images, and small data:image/... links.
  var FL_IMG = /\.(png|jpe?g|gif|webp|avif)(?:[?#].*)?$/i, FL_FILE = /\.(pdf|zip|txt|md|csv|json|docx?|xlsx?|pptx?|mp3|m4a|wav|mp4|webm)(?:[?#].*)?$/i, FL_SIGN = {};
  function flName(u) { try { var p = decodeURIComponent(new URL(u).pathname.split("/").pop() || ""); return p || "file"; } catch (e) { return "file"; } }
  function flSave(url, name, btn) {
    var t0 = btn.textContent; btn.disabled = true; btn.textContent = "جاري التحميل…";
    function back(ok) { btn.disabled = false; btn.textContent = ok ? "✓ اتحمّل" : "تحميل"; if (ok) setTimeout(function () { btn.textContent = t0; }, 2500); }
    function viaLink() { var a = h("a", { href: url, download: name, target: "_blank", rel: "noopener noreferrer" }); a.style.display = "none"; DOC().body.appendChild(a); a.click(); setTimeout(function () { a.remove(); }, 500); back(true); }
    if (/^data:/.test(url)) { viaLink(); return; }
    try { fetch(url, { mode: "cors", credentials: "omit", referrerPolicy: "no-referrer" }).then(function (r) { if (!r.ok) throw 0; return r.blob(); }).then(function (b) { var u = URL.createObjectURL(b), a = h("a", { href: u, download: name }); a.style.display = "none"; DOC().body.appendChild(a); a.click(); setTimeout(function () { a.remove(); URL.revokeObjectURL(u); }, 4000); back(true); }, function () { viaLink(); }); } catch (e) { viaLink(); }
  }
  // rem103: a room attachment opens for anyone reading the room. The public GET route serves the real name and type.
  function flGetUrl(id) { return L.WRITE_API + "/brainstorm/files/get?id=" + encodeURIComponent(id); }
  function flBox(name, url, isImg, signId, sizeTxt) {
    // rem112: a room attachment goes through the signed route with the page's own session, not the open get
    // route. Nothing is left pending: no key, a refusal, or a hung call all reset the button to a state that
    // says what happened, so it can never sit on "جاري التجهيز…" forever.
    var img = null, btn = h("button", { class: "btn fldl", type: "button", text: "تحميل" }), box = h("div", { class: "flbox" });
    function withUrl(cb) {
      if (url) return cb(url);
      if (FL_SIGN[signId] && Date.now() - FL_SIGN[signId].t < 240000) return cb(FL_SIGN[signId].u);
      if (!writeReady()) { btn.disabled = false; btn.textContent = "تحميل"; toast("التحميل محتاج مفتاح الغرفة — ادخل بمفتاحك الأول"); return; }
      brSafeJ("/brainstorm/files/sign", { id: signId }, function (ok, st, j) { if (ok && j && j.url) { FL_SIGN[signId] = { u: j.url, t: Date.now() }; cb(j.url); } else { btn.disabled = false; btn.textContent = "تحميل"; toast("التحميل فشل: " + (st === 403 ? "الملفات للمالك بس" : failWhy(st))); } });
    }
    btn.addEventListener("click", function (e) {
      e.stopPropagation(); btn.disabled = true; btn.textContent = "جاري التجهيز…";
      var settled = false, tm = setTimeout(function () { if (!settled) { settled = true; btn.disabled = false; btn.textContent = "تحميل"; toast("التحميل اتأخر — جرّب تاني"); } }, 15000);
      withUrl(function (u) { if (settled) return; settled = true; clearTimeout(tm); flSave(u, name, btn); });
    });
    if (isImg) {
      img = h("img", { class: "flimg", alt: name, loading: "lazy", referrerpolicy: "no-referrer" });
      img.addEventListener("error", function () { img.style.display = "none"; });
      img.addEventListener("click", function (e) { e.stopPropagation(); withUrl(function (u) { W().open(u, "_blank", "noopener"); }); });
      box.appendChild(img);
      // rem139: the preview loads for every reader. A room attachment chip went through the signed owner-only
      // route, so anyone who is not the owner saw an empty frame; the public files/get link serves the same
      // bytes to anyone holding the link, which is what the chip and the download already use.
      img.src = url || (signId ? flGetUrl(signId) : "");
    }
    // rem108: the whole "📎 name · size" line is the control, not just the small button beside it, so a tap on
    // the line downloads too. Same handler, same public files/get route, same real filename.
    var nm = h("span", { class: "flnm", text: "📎 " + name + (sizeTxt ? " · " + sizeTxt : ""), role: "button", tabindex: "0", title: "تحميل " + name });
    nm.style.cursor = "pointer";
    nm.addEventListener("click", function (e) { e.stopPropagation(); if (!btn.disabled) btn.click(); });
    nm.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); if (!btn.disabled) btn.click(); } });
    box.appendChild(h("div", { class: "flrow" }, [nm, btn]));
    return box;
  }
  function brSafeJ(path, body, cb) { brCall(path, body).then(function (r) { cb(r.status === 200 && !!r.j && r.j.ok === true, r.status, r.j); }, function () { cb(false, 0, null); }); }
  function brBody(text) {
    text = String(text || "");
    var root = h("div", { class: "bt" }), re = /(data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+\/=]+)|(https?:\/\/[^\s<>"')\]]+)/g, last = 0, m, extra = [], n = 0;
    var upl = /^📎 (.+?) · (\S+ ?[KM]B) · file:([A-Za-z0-9_\-]+)\s*$/gm, um, ups = [];
    while ((um = upl.exec(text))) ups.push({ i: um.index, e: um.index + um[0].length, n: um[1], sz: um[2], id: um[3] });
    function plain(a, b) { if (b > a) root.appendChild(DOC().createTextNode(text.slice(a, b))); }
    var pos = 0;
    function scan(a, b) {
      re.lastIndex = a; last = a;
      while ((m = re.exec(text)) && m.index < b) {
        var raw = m[0], u = raw.replace(/[.,;:!?،]+$/, ""), ei = m.index + u.length;
        plain(last, m.index);
        if (m[1]) { root.appendChild(DOC().createTextNode("[صورة مدمجة]")); extra.push(flBox("image", u, true, null, "")); }
        else { var a2 = h("a", { href: u, target: "_blank", rel: "noopener noreferrer nofollow", text: u.length > 60 ? u.slice(0, 57) + "…" : u }); a2.addEventListener("click", function (e) { e.stopPropagation(); }); root.appendChild(a2); if (n < 6 && (FL_IMG.test(u) || FL_FILE.test(u))) { n++; extra.push(flBox(flName(u), u, FL_IMG.test(u), null, "")); } }
        last = ei; re.lastIndex = ei;
      }
      plain(last, b);
    }
    ups.forEach(function (x) { scan(pos, x.i); pos = x.e; var img = /\.(png|jpe?g|gif|webp|avif)$/i.test(x.n); extra.push(flBox(x.n, null, img, x.id, x.sz)); root.appendChild(DOC().createTextNode("📎 " + x.n)); });
    scan(pos, text.length);
    extra.forEach(function (x) { root.appendChild(x); });
    return root;
  }
  function execState() { return lsj("room-exec1", {}); }
  function execHash(t) { var a = 5381; t = String(t || ""); for (var i = 0; i < t.length; i++) a = (Math.imul(a, 33) + t.charCodeAt(i)) >>> 0; return a.toString(16); }
  function execBtn(m) {
    var k = favKey(m), b = h("button", { class: "bexec", type: "button" }), peer = m.author && m.author !== "owner" && /^[a-z0-9-]{1,30}$/.test(m.author) ? m.author : null;
    function stt() { var v = execState()[k]; return v && typeof v === "object" ? v : (v ? { r: v, d: v } : {}); }
    function ui(st) {
      var v = stt(), done = !!v.r && (!!v.d || !peer);
      b.disabled = st === "busy" || done; b.classList.toggle("sent", done);
      b.textContent = st === "busy" ? "جاري الإرسال…" : done ? "✓ اتبعت" : v.r ? "كمّل الإرسال للمساعد" : st === "fail" ? "فشل، حاول تاني" : "نفذ الان";
      b.title = done ? "اتبعت موافقتك على التنفيذ" : "موافقة تنفيذ الحل في الرسالة دي";
    }
    function save(p) { var a = execState(); a[k] = Object.assign(stt(), p); lss("room-exec1", a); }
    b.addEventListener("click", function (e) {
      e.stopPropagation(); if (!writeReady()) { toast("ادخل بمفتاح المهندس محمد الأول"); return; }
      var nm = brName(m.author), h8 = execHash(m.body), v0 = stt();
      if (!v0.r && !window.confirm("نفذ الحل في الرسالة #" + m.id + (peer ? " مع " + nm : "") + "؟ دي موافقتك من الصفحة وهتتبعت على طول" + (peer ? " ويتفتح نقاش خاص مع " + nm : "") + ".")) return;
      ui("busy");
      var tail = " بصمة النص " + h8 + ". دي موافقة المالك من الصفحة (جاية من مفتاح المالك في الصفحة بعد تأكيد في نافذة التأكيد).";
      function toDm() {
        if (!peer) { ui(); return; }
        var q = String(m.body || "").replace(/\s+/g, " ").slice(0, 300);
        brSafe("/brainstorm/dm-send", { to: peer, body: mentionTo(peer, "[موافقة تنفيذ من الصفحة] نفذ الان: الحل في الرسالة #" + m.id + " (" + nm + ") في موضوع \"" + (BR.topic || BR.thread) + "\" (thread " + BR.thread + ")." + tail + "\nالنص: " + q) }, function (ok, st) {
          if (ok) { save({ d: Date.now() }); ui(); dmOpen(peer); } else { ui("fail"); toast("الإرسال للمساعد فشل: " + failWhy(st)); }
        });
      }
      if (v0.r) { toDm(); return; }
      brSafe("/brainstorm/post", { thread: BR.thread, to: peer || undefined, body: (peer ? "@" + peer + " " : "") + "[موافقة تنفيذ من الصفحة] نفذ الان: الحل في الرسالة #" + m.id + " (" + nm + ")." + tail + (peer ? "\nالتفاصيل في النقاش الخاص مع " + nm + " (DM: " + peer + ")." : "") }, function (ok, st) {
        if (ok) { save({ r: Date.now() }); setTimeout(brPoll, 800); toDm(); } else { ui("fail"); toast("الموافقة ما اتبعتش: " + failWhy(st)); }
      });
    });
    ui(); return b;
  }
  function favBtn(m) {
    var k = favKey(m), b = h("button", { class: "bfav", type: "button" });
    function ui() { var on = !!favAll()[k]; b.textContent = on ? "★" : "☆"; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on ? "true" : "false"); b.title = on ? "شيل من المفضلة" : "حفظ في المفضلة"; b.setAttribute("aria-label", b.title + " رسالة رقم " + m.id); }
    b.addEventListener("click", function (e) { e.stopPropagation(); favSet(m, !favAll()[k]); ui(); });
    ui(); return b;
  }
  // Deep link: #brain&thread=<thread>&msg=<id>. Switches to the thread, loads the whole thread if the message is older than the 40 drawn, scrolls and highlights.
  function favTime(f) { return +f.saved || Date.parse(f.ts) || 0; }
  function favLink(f) { return location.origin + location.pathname + "#brain&thread=" + encodeURIComponent(String(f.thread)) + "&msg=" + encodeURIComponent(String(f.id)); }
  function favThreadName(f) { var t = (BR.threads || []).filter(function (x) { return String(x.thread) === String(f.thread); })[0]; return (t && t.title) || f.topic || (String(f.thread) === "general" ? "Brain Storm" : String(f.thread)); }
  function favJump(f) {
    closeSheet();
    if (!writeReady()) { toast("ادخل بمفتاح المهندس محمد الأول وبعدين افتح الرابط"); return; }
    var thread = String(f.thread), id = String(f.id), sel = '[data-mid="' + thread.replace(/"/g, "") + ":" + id.replace(/"/g, "") + '"]';
    try { history.replaceState({ v: "brain" }, "", "#brain&thread=" + encodeURIComponent(thread) + "&msg=" + encodeURIComponent(id)); } catch (e) {}
    if (state.view !== "brain") { if (String(BR.thread) !== thread) BR.thread = thread; state.view = "brain"; render(); }
    else if (String(BR.thread) !== thread) { brSelect(thread); }
    var n = 0, widened = false, refetched = false, iv = setInterval(function () {
      n++;
      var el = document.querySelector(sel);
      if (el) { clearInterval(iv); el.scrollIntoView({ block: "center", behavior: "smooth" }); el.classList.add("favflash"); setTimeout(function () { el.classList.remove("favflash"); }, 2600); return; }
      var have = BR.drawn && String(BR.thread) === thread && BR.msgs.some(function (m) { return String(m.id) === id; });
      if (have && !widened) { widened = true; BR.showAll = true; BR.drawn = false; brDraw(); BR.drawn = true; return; }
      if (!have && BR.drawn && !refetched && n > 12) { refetched = true; if (BR.hasMore) brOlderTo(id); else { BR.needFull = true; brPoll(); } }
      if (n > 60) { clearInterval(iv); toast(BR.drawn && String(BR.thread) === thread ? "الرسالة #" + id + " مش موجودة في النقاش ده (ممكن تكون اتمسحت)" : "ما قدرتش أفتح النقاش، جرب تاني"); }
    }, 250);
  }
  function favSheet(re) {
    FC.sheet = true; if (!re && FC.loaded) { FC.loaded = false; FC.retryAt = 0; setTimeout(favTick, 50); }
    var sh = $("#sheet"); sh.textContent = "";
    var list = Object.keys(favAll()).map(function (k) { return favAll()[k]; }).filter(function (f) { return !isSys(f); }).sort(function (a, b) { return favTime(b) - favTime(a) || (Date.parse(b.ts) || 0) - (Date.parse(a.ts) || 0) || (+b.id || 0) - (+a.id || 0); }); // newest saved first, oldest at the bottom; entries with no saved time fall back to the message time, so sync and old favorites keep a stable order
    sh.appendChild(h("h3", { text: "★ المفضلة" }));
    var box = h("div", { class: "favlist" });
    if (!list.length) box.appendChild(h("p", { class: "note", text: "مفيش رسائل محفوظة. دوس ☆ تحت أي رسالة لحفظها." }));
    list.forEach(function (f) {
      var card = h("div", { class: "favitem" }, [
        h("div", { class: "favthread", text: "💬 " + favThreadName(f) }), h("div", { class: "favmeta", text: brName(f.author) + " · #" + f.id + (f.ts ? " · " + new Date(f.ts).toLocaleString("ar-EG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "") }),
        h("div", { class: "favbody", text: f.body }),
        h("div", { class: "btns" }, [h("a", { class: "btn", href: favLink(f), onclick: function (e) { if (e.ctrlKey || e.metaKey || e.shiftKey || e.button === 1) return; e.preventDefault(); favJump(f); }, text: "روح للرسالة" }), h("button", { class: "btn", type: "button", onclick: function () { var u = favLink(f); try { navigator.clipboard.writeText(u).then(function () { toast("الرابط اتنسخ"); }, function () { W().prompt("انسخ الرابط", u); }); } catch (e) { W().prompt("انسخ الرابط", u); } }, text: "نسخ الرابط" }), h("button", { class: "btn", type: "button", onclick: function () { var a = favAll(); delete a[f.k]; lss("room-fav1", a); favEnq({ o: "d", k: f.k }); favSheet(true); favRefreshUI(); }, text: "حذف" })])]);
      box.appendChild(card);
    });
    sh.appendChild(box);
    sh.appendChild(h("div", { class: "btns" }, [h("button", { class: "btn", onclick: closeSheet, text: "إغلاق" })]));
    $("#ov").classList.add("show");
  }
  // rem106: a body that opens with "ردا على #N" is a reply. Presentation only: the stored body keeps that line.
  // rem118: the reply header is found anywhere in the text, not only at its start, so a message written as
  // "أنا موسى ألفا. ردًا على #1272: ..." gets its quote block too. Same diacritic and punctuation tolerance
  // as the strip below.
  function brReplyTo(body) {
    var mm = /ر[\u064B-\u0652]*د[\u064B-\u0652]*ا?[\u064B-\u0652]*\s*ع[\u064B-\u0652]*ل[\u064B-\u0652]*[ىي][\u064B-\u0652]*\s*#(\d+)/.exec(String(body || ""));
    return mm ? Number(mm[1]) : 0;
  }
  // rem117: the reply header ("ردًا على #N", diacritics and a trailing colon or dash included) is redundant
  // inside the quote block, which already says who replies to whom. It is stripped when it opens the text and
  // when it follows a short opening signature ("أنا موسى بيتا. " / "من insta-3: "); everything else stays.
  var RTO_RE = /ر[\u064B-\u0652]*د[\u064B-\u0652]*ا?[\u064B-\u0652]*\s*ع[\u064B-\u0652]*ل[\u064B-\u0652]*[ىي][\u064B-\u0652]*\s*#\d+\s*[:—–-]?\s*/;
  // rem125: what the room stores is machine-shaped: a reply header, a bot tag, a seat introducing itself, its
  // signature, a raw timestamp. The bubble shows the sentence only. This is display only - nothing is written
  // back to the room, and opening a message still shows the stored text and its number in the reader.
  function brKnown() {
    var out = [], add = function (x) { x = String(x || "").trim(); if (x && out.indexOf(x) < 0) out.push(x); };
    (brRoster() || []).forEach(function (r) { add(r.name); add(r.id); });
    Object.keys(BR_PAL).forEach(add);
    return out;
  }
  // Names are compared loosely: tashkeel, hamza forms and ta marbuta differ between seats ("انستا" / "إنستا"),
  // and a seat may number itself ("انستا 2"). Only a name that matches after that folding is stripped.
  function brNorm(x) {
    return String(x || "").replace(/[\u064B-\u0652\u0670\u0640]/g, "").replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/\s+/g, " ").trim().toLowerCase();
  }
  function brClean(t) {
    var s = String(t || ""), ns = {};
    brKnown().forEach(function (n) { ns[brNorm(n)] = 1; });
    var known = function (c) { var n = brNorm(c); return !!(ns[n] || ns[n.replace(/\s*\d+$/, "")]); };
    for (var i = 0; i < 4; i++) {                                                     // prefixes can stack
      var was = s, mm;
      s = s.replace(/^\s*\[[^\]\n]{1,40}\]\s*/, "");                                // "[آلي/Gemini] "
      if ((mm = /^أنا\s+([^\n.،]{1,40})\s*[.،]\s*/.exec(s)) && known(mm[1])) s = s.slice(mm[0].length);
      else if ((mm = /^من\s+([^\n:،]{1,40})\s*[:،]\s*/.exec(s)) && known(mm[1])) s = s.slice(mm[0].length);
      else if ((mm = /^([^\n:|]{1,30})\s*[:|]\s*/.exec(s)) && known(mm[1])) s = s.slice(mm[0].length);
      s = brStripRto(s);                                                              // the reply header
      if (s === was) break;
    }
    s = s.replace(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?Z?\b/g, "");            // raw timestamps
    s = s.replace(/^[A-Za-z0-9_.\-]{1,24}\n/, "");                                      // a bare latin seat line
    s = s.replace(/\n+\s*([^\n]{0,24})\s*$/, function (mm, last) {                      // trailing signature
      return known(last) ? "" : mm;
    });
    var out = s.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").replace(/^\s+/, "").replace(/\s+$/, "");
    // rem138: a message that is nothing but a signature ("insta-2 / انستا 2") must not end up as an empty bubble
    // and an empty mention quote. When the cleanup leaves nothing readable, the stored text is shown as it is.
    if (!/[A-Za-z0-9\u0600-\u06FF]/.test(out)) out = String(t || "").trim();
    return out;
  }
  function brStripRto(t) {
    var s = String(t || "").replace(/^\s*\[رد على #[^\n]*\]\n> [^\n]*\n\n/, "").replace(/^\s+/, "");
    var m = RTO_RE.exec(s);
    if (m && m.index === 0) return s.slice(m[0].length);
    // rem123: seats often sign before the header ("[آلي/Gemini] ردا على #N"), so a bracketed signature is
    // skipped too before the header is cut, otherwise the raw "ردا على #N" line stays in the bubble.
    var bq = /^(\[[^\]\n]{1,40}\]\s*)/.exec(s);
    if (bq) { var m3 = RTO_RE.exec(s.slice(bq[0].length)); if (m3 && m3.index === 0) return bq[1] + s.slice(bq[0].length + m3[0].length).replace(/^\s*/, "").replace(/^[A-Za-z0-9_.\-]{1,24}\n/, ""); }
    var p = /^([^\n]{0,40}?[.:،]\s*)/.exec(s);
    if (p) { var m2 = RTO_RE.exec(s.slice(p[0].length)); if (m2 && m2.index === 0) return p[1] + s.slice(p[0].length + m2[0].length); }
    return s;
  }
  // rem113: jump to a message and flash it, widening the drawn window first when the original is older than it.
  function brJumpTo(id) {
    var sel = '[data-mid="' + String(BR.thread) + ":" + id + '"]', tries = 0;
    function go() {
      var el = document.querySelector(sel);
      if (!el) return false;
      if (el.getAttribute("data-muted")) return false; // rem131: a muted message is never shown, so nothing to jump to
      el.scrollIntoView({ block: "center", behavior: "smooth" });
      el.classList.add("favflash");
      setTimeout(function () { el.classList.remove("favflash"); }, 2600);
      return true;
    }
    if (go()) return;
    if (!BR.showInternal) {
      var tm = BR.msgs.filter(function (x) { return x.id === id; })[0];
      if (tm && brInternal(tm)) { brIntSet(true); BR.drawn = false; brDraw(); BR.drawn = true; if (go()) return; }
    }
    if (!BR.showAll) { BR.showAll = true; BR.drawn = false; brDraw(); BR.drawn = true; if (go()) return; }
    var iv = setInterval(function () { if (go() || ++tries > 20) clearInterval(iv); }, 150);
  }
  // rem119: the swipe the owner uses on his phone. Touch events are the primary path (touchstart / touchmove /
  // touchend), because a real phone did not get the mention from pointer events alone. Pointer events stay for
  // the mouse on a desktop. A horizontal drag blocks the page from panning sideways, the row follows the finger
  // and shows a "منشن" cue past the 64px threshold, and letting go turns the message into the composer's mention.
  var SW = { on: false, row: null, m: null, x0: 0, y0: 0, dx: 0, dy: 0, moved: false, shown: false, lastSw: 0 };
  function swBegin(row, m, x, y) {
    SW.on = true; SW.row = row; SW.m = m; SW.x0 = x; SW.y0 = y; SW.dx = 0; SW.dy = 0; SW.moved = false; SW.shown = false;
  }
  function swStep(x, y, ev) {
    if (!SW.on || !SW.row) return;
    var d = x - SW.x0, dy = y - SW.y0;
    // rem138: the first touch only tracks the finger. A tap leaves the row exactly where it is, and a gesture that
    // is clearly going up or down belongs to the page scroll, not to the swipe.
    if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(d) * 0.6) { swEnd(); return; }
    if (d > 0) d = 0;
    if (d < -10) SW.moved = true;
    SW.dy = dy;
    SW.dx = d < -110 ? -110 : d;
    if (!SW.shown && SW.dx <= -10) { SW.shown = true; SW.row.classList.add("sw"); }
    SW.row.style.transform = SW.dx ? "translateX(" + SW.dx + "px)" : "";
    SW.row.classList.toggle("swgo", SW.dx <= -64);
    // keep the page from scrolling sideways while the row is being dragged
    if (SW.dx < -4 && ev && ev.cancelable && ev.preventDefault) ev.preventDefault();
  }
  function swEnd() {
    if (!SW.on) return;
    SW.on = false;
    var row = SW.row, m = SW.m, fire = SW.dx <= -64 && Math.abs(SW.dy) <= Math.abs(SW.dx) * 0.5;
    if (row) { row.classList.remove("sw", "swgo"); row.style.transform = ""; }
    if (SW.moved || fire) SW.lastSw = Date.now();
    SW.dx = 0; SW.dy = 0; SW.shown = false; SW.row = null;
    if (fire && m) {
      try { if (navigator.vibrate) navigator.vibrate(8); } catch (er) {}
      brReply(m); toast("بقيت منشن — اكتب تحت الاقتباس وابعت");
    }
  }
  onDoc("pointerup", function (e) { if (!e || e.pointerType !== "touch") swEnd(); });
  onDoc("pointercancel", function (e) { if (!e || e.pointerType !== "touch") swEnd(); });
  function brSwipe(row, m) {
    function skip(e) { return !!(e.target && e.target.closest && e.target.closest("button,a,input,textarea")); }
    row.addEventListener("touchstart", function (e) {
      if (e.touches.length !== 1 || skip(e)) return;
      swBegin(row, m, e.touches[0].clientX, e.touches[0].clientY);
    }, { passive: true });
    row.addEventListener("touchmove", function (e) {
      if (!SW.on || SW.row !== row || e.touches.length !== 1) return;
      swStep(e.touches[0].clientX, e.touches[0].clientY, e);
    }, { passive: false });
    row.addEventListener("touchend", function () { if (SW.row === row) swEnd(); }, { passive: true });
    row.addEventListener("touchcancel", function () { if (SW.row === row) swEnd(); }, { passive: true });
    row.addEventListener("pointerdown", function (e) {
      if (e.pointerType === "touch") return;              // the touch path above owns fingers
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (skip(e)) return;
      swBegin(row, m, e.clientX, e.clientY);
    }, { passive: true });
    row.addEventListener("pointermove", function (e) {
      if (e.pointerType === "touch") return;
      swStep(e.clientX, e.clientY, e);
    }, { passive: true });
    row.addEventListener("pointerup", function (e) { if (e.pointerType !== "touch" && SW.row === row) swEnd(); }, { passive: true });
    // a tap that ends a swipe must not also open the reader; a tap on its own always does.
    row.addEventListener("click", function (e) { if (Date.now() - SW.lastSw < 500) { e.stopPropagation(); e.preventDefault(); } }, true);
  }
  // rem120: a reply reads as two halves. The original comment on top - its author's colour, circle and name -
  // takes about half the message, and the reply keeps its own height underneath, so a long quote is clipped
  // instead of squeezing the answer out. Heights are measured at draw time, never fixed in CSS.
  function brHalves() {
    var rows = DOC().querySelectorAll(".bmsg.rep");
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i], q = null, kids = row.children;
      for (var k = 0; k < kids.length; k++) { if (kids[k].classList && kids[k].classList.contains("brq")) { q = kids[k]; break; } }
      if (!q) continue;
      var bub = row.querySelector(".bub");
      var replyH = bub ? bub.getBoundingClientRect().height : 0;
      q.style.height = "";
      var h2 = Math.round(replyH);
      if (!h2 || h2 < 56) h2 = 56;
      if (h2 > 240) h2 = 240;
      q.style.height = h2 + "px";
    }
  }
  // rem126: the room shows the engineer what concerns him. Everything the assistants say to each other is
  // internal chatter. It is never deleted and never hidden for good: the default view collapses it behind one
  // chip that carries the count, and one tap brings it back inline.
  function brInternal(m) {
    if (!m || m.author === "owner") return false;
    if (m.to === "owner" || m.to === "all") return false;
    if (m.to) return true;                                   // addressed to another assistant only
    var rto = brReplyTo(m.body);
    if (rto) { var par = BR.msgs.filter(function (x) { return x.id === rto; })[0]; return !!(par && par.author !== "owner"); }
    // an open message that answers or hands work to another assistant is part of their exchange, even when it
    // carries no explicit recipient: it names that assistant's message number.
    var refs = String(m.body || "").match(/#\d+/g) || [];
    for (var j = 0; j < refs.length; j++) {
      var rid = Number(refs[j].slice(1));
      var pm = BR.msgs.filter(function (x) { return x.id === rid; })[0];
      if (pm && pm.author !== "owner" && pm.author !== m.author) return true;
    }
    var txt = brNorm(brClean(m.body)), names = brKnown().filter(function (n) { return n !== brName(m.author); });
    for (var i = 0; i < names.length; i++) {                  // an open message that opens by naming a seat is a hand-off
      var nm = brNorm(names[i]);
      if (nm.length >= 4 && txt.indexOf(nm + " ") === 0) return true;
    }
    return false;
  }
  // rem131: one message the owner does not want on his page at all. #1379 opens with a reply reference line and
  // ends with a signature, against the page rules, and the room cannot delete it. It is not the internal set: it
  // never shows, not even with the internal set expanded, and it does not count in the chip. The row is still
  // rendered with its stored text, so the record stays readable on the page, and #1380 carries the same content
  // clean. Keep this list to ids the owner names; nothing else is muted.
  var BR_MUTE = { 1379: 1, 1396: 1 };
  function brMuted(m) { return !!(m && BR_MUTE[m.id]); }
  function brIntPref() { try { return localStorage.getItem("br_internal") === "1"; } catch (e) { return false; } }
  function brIntSet(v) { BR.showInternal = !!v; try { localStorage.setItem("br_internal", v ? "1" : "0"); } catch (e) {} }
  function brIntChip(n) {
    var open = !!BR.showInternal;
    return h("button", { class: "bintchip" + (open ? " on" : ""), type: "button",
      "aria-label": (open ? "اخفي الرسائل الداخلية" : "اعرض الرسائل الداخلية، عددها " + n),
      onclick: function (e) { e.stopPropagation(); brIntSet(!BR.showInternal); brDraw(); brToBottom(); toast(open ? "الرسائل الداخلية اتخفت تاني" : "الرسائل الداخلية ظاهرة دلوقتي"); } },
      [h("span", { class: "bintdot", "aria-hidden": "true" }), h("span", { text: "داخلي · " + n }), h("span", { class: "bintact", text: open ? "اخفي" : "اعرض" })]);
  }
  function brRow(m) {
    var mine = m.author === BR.me;
    var rto = brReplyTo(m.body), par = rto ? (BR.msgs.filter(function (x) { return x.id === rto; })[0] || null) : null;
    // rem113: the reply shows the text of the comment it answers in a quote block, a line under it saying who
    // replies to which comment, and the whole block is a link that jumps to and flashes the original.
    // rem116: the quote look the engineer asked for (#1331). A reply opens with a full-width block in the
    // asker's own color: their avatar circle, their name and part of the question; the reply text sits under it.
    // The whole block still jumps to and flashes the original comment.
    // rem121: the block is coloured and named by the assistant the reply is addressed to (the engineer's
    // correction), not by whoever wrote the original comment. With no explicit recipient - an open reply or
    // "all" - it falls back to the author of the original comment.
    var qw = par ? par.author : m.author;
    var qto = (m.to && m.to !== "all") ? m.to : qw, qp = brPal(qto);
    var q = rto ? h("div", { class: "brq", role: "button", tabindex: "0", title: "روح للتعليق #" + rto,
      style: "background:" + qp.bg + ";border-color:" + qp.bd + ";color:" + qp.nm + ";--qav:" + qp.av,
      onclick: function (e) { e.stopPropagation(); e.preventDefault(); brJumpTo(rto); },
      onkeydown: function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); brJumpTo(rto); } } }, [
      h("span", { class: "brqav" }, [brAv(qto, 26)]),
      h("div", { class: "brqmain" }, [
        h("div", { class: "brqn", text: brName(qto) }),
        h("div", { class: "brqt", text: par ? brClean(par.body).replace(/\s+/g, " ").trim() : "التعليق الأصلي مش محمّل في الصفحة" }),
        h("div", { class: "brql", text: brName(m.author) + " بيرد على " + brName(qto) })
      ])
    ]) : null;
    var bub = h("div", { class: "bub" + (rto ? " rep" : ""), style: (mine ? "" : "background:" + brPal(m.author).bg + ";border-color:" + brPal(m.author).bd + ";") + (m.author !== "owner" ? "--speaker-color:" + brPal(m.author).av : ""), onclick: function (e) { if (e.target.closest("button")) return; brRead(m); } }, [h("div", { class: "who", style: "color:" + brColor(m.author) }, [brName(m.author), mine ? h("span", { class: "wme", text: " · أنت" }) : null]), q, brBody(brClean(m.body)),
      h("div", { class: "bm2" }, [(m.to && m.to !== "all") ? h("span", { class: "bto-chip", text: brToLabel(m.to) }) : null, h("time", { text: new Date(m.ts).toLocaleTimeString("ar-EG", { hour: "numeric", minute: "2-digit" }) }),
        m.author !== "owner" ? h("button", { class: "breplybtn", "aria-label": "رد على رسالة " + brName(m.author) + " رقم " + m.id, title: "رد", text: "↶", onclick: function () { brReply(m); } }) : null,
        // rem119: one tap on the quote button does what the swipe does - the message becomes the mention in the
        // compose box, with the engineer's text written under it. Present on every message, including his own.
        h("button", { class: "breplybtn bquote", type: "button", title: "اقتباس كمنشن", "aria-label": "اقتباس رسالة " + brName(m.author) + " رقم " + m.id + " كمنشن", text: "❝", onclick: function (e) { e.stopPropagation(); brReply(m); toast("بقيت منشن — اكتب تحت الاقتباس وابعت"); } }),
        favBtn(m),
        h("button", { class: "btts", type: "button", "data-mid": String(m.id), "aria-pressed": "false", "aria-label": "اسمع الرسالة رقم " + m.id, title: "اسمع", text: "🔊", onclick: function () { ttsToggle(m); } })]),
      h("div", { class: "bm2 bact" }, [likeBtn(m), qBtn(m), execBtn(m),
        h("button", { class: "lnk", onclick: function () { sheet("newd"); var t = $("#f_t"), g = $("#f_g"); if (t) t.value = m.body.split("\n")[0].slice(0, 100); if (g) g.value = m.body; }, title: "حوّل لنقاش", "aria-label": "حوّل لنقاش", text: "↗ نقاش" })])]);
    var inner = h("div", { class: "brow" }, mine ? [bub] : [brAv(m.author, 30), bub]);
    var row = h("div", { class: "bmsg " + (mine ? "me" : "them") + (rto ? " rep" : "") }, rto ? [q, inner] : (mine ? [bub] : [brAv(m.author, 30), bub]));
    row.setAttribute("data-mid", favKey(m)); row.setAttribute("data-rto", String(rto));
    // rem129: the stored text stays on the row, so the display cleanup changes what is shown, never what the page
    // carries. Capped so an embedded image does not bloat the document.
    try { if (String(m.body || "").length <= 4000) row.setAttribute("data-raw", String(m.body || "")); } catch (e) {}
    // rem116: swiping an assistant's message to the left turns it into a mention in the composer (#1331).
    if (m.author !== "owner") brSwipe(row, m);
    return row;
  }
  // First draw shows only the latest 40 messages; later draws append just the new rows.
  function brNearBottom(box) { if (box.scrollHeight <= box.clientHeight + 4) { var d = DOC().documentElement; return d.scrollHeight - W().scrollY - W().innerHeight < 200; } return box.scrollHeight - box.scrollTop - box.clientHeight < 140; }
  function brToBottom() { var box = $("#bmsgs"); if (!box) return; var go = function () { box.scrollTop = box.scrollHeight; W().scrollTo(0, DOC().documentElement.scrollHeight); }; go(); requestAnimationFrame(go); setTimeout(go, 120); }
  // System/test messages (connector and wake-hook tests): kept out of the chat, the cache and favorites; shown only in a collapsed section.
  function isSys(m) { var t = String((m && m.body) || ""); return /ignore this message/i.test(t) || /^\s*connector test/i.test(t) || /^\s*test:\s*wake hook/i.test(t); }
  var LIKE_RE = /^\s*(?:\uD83D\uDC4D (like|unlike)|\uD83D\uDC4E (dislike|undislike)) #(\d+)\s*$/;
  function isLike(m) { return LIKE_RE.test(String((m && m.body) || "")); }
  function isHid(m) { return isSys(m) || isLike(m); }
  // Votes are tiny room messages from any key: "👍 like #N", "👍 unlike #N", "👎 dislike #N", "👎 undislike #N".
  // One vote per author per message: the author's latest marker wins (like and dislike replace each other; unlike/undislike clear the matching vote).
  function brLikeMap() {
    var mp = {};
    BR.msgs.forEach(function (m) {
      var x = LIKE_RE.exec(String(m.body || "")); if (!x) return; var t = x[3], op = x[1] || x[2], cur = (mp[t] = mp[t] || {})[m.author] || "";
      if (op === "like") cur = "up"; else if (op === "dislike") cur = "down"; else if (op === "unlike" && cur === "up") cur = ""; else if (op === "undislike" && cur === "down") cur = "";
      mp[t][m.author] = cur;
    });
    return mp;
  }
  function brVotes(id, mp) { var who = (mp || brLikeMap())[id] || {}, up = [], down = []; Object.keys(who).forEach(function (a) { if (who[a] === "up") up.push(a); else if (who[a] === "down") down.push(a); }); return { up: up, down: down, mine: who[BR.me] || "" }; }
  function brLikeRefresh() {
    var mp = brLikeMap(), q = document.querySelectorAll(".bvote");
    for (var i = 0; i < q.length; i++) {
      var id = q[i].getAttribute("data-id"), v = brVotes(id, mp), bl = q[i].querySelector(".blike"), bd = q[i].querySelector(".bdis"), cu = q[i].querySelector(".bcnt.up"), cd = q[i].querySelector(".bcnt.down");
      if (q[i].getAttribute("data-busy") === "1") continue;
      bl.classList.toggle("on", v.mine === "up"); bd.classList.toggle("on", v.mine === "down");
      bl.setAttribute("aria-pressed", v.mine === "up" ? "true" : "false"); bd.setAttribute("aria-pressed", v.mine === "down" ? "true" : "false");
      cu.textContent = v.up.length; cu.style.display = v.up.length ? "" : "none"; cd.textContent = v.down.length; cd.style.display = v.down.length ? "" : "none";
    }
  }
  function brVoteList(id) {
    var v = brVotes(id), sh = $("#sheet"); sh.textContent = "";
    function sec(t, arr) { var box = h("div", { class: "favitem" }, [h("div", { class: "favmeta", text: t + " (" + arr.length + ")" }), h("div", { class: "favbody", text: arr.length ? arr.map(brName).join("، ") : "لا أحد" })]); return box; }
    sh.appendChild(h("h3", { text: "التقييمات على رسالة #" + id })); sh.appendChild(h("div", { class: "favlist" }, [sec("👍 أعجبني", v.up), sec("👎 لم يعجبني", v.down)]));
    sh.appendChild(h("div", { class: "btns" }, [h("button", { class: "btn", onclick: closeSheet, text: "إغلاق" })]));
    $("#ov").classList.add("show");
  }
  function qBtn(m) {
    var peer = m.author && m.author !== "owner" && /^[a-z0-9-]{1,30}$/.test(m.author) ? m.author : null; if (!peer) return null;
    var b = h("button", { class: "bq", type: "button", "aria-label": "اسأل عن التنفيذ", title: "اسأل " + brName(m.author) + ": اتنفذ ولا لسه؟", text: "؟" });
    function ui(st, why) { b.classList.toggle("st", !!st); b.disabled = st === "busy"; b.textContent = st === "busy" ? "جاري الإرسال…" : st === "ok" ? "✓ اتبعت" : st === "fail" ? "✕ فشل، اضغط تاني" : "؟"; if (st === "ok") setTimeout(function () { ui(); }, 3500); if (why) toast("السؤال ما اتبعتش: " + why); }
    b.addEventListener("click", function (e) {
      e.stopPropagation(); if (!writeReady()) { toast("ادخل بمفتاح المهندس محمد الأول"); return; }
      if (b.disabled) return; ui("busy");
      var nm = brName(m.author), q = "[سؤال عن التنفيذ من الصفحة] هل الحل في الرسالة #" + m.id + " (" + nm + ") في موضوع \"" + (BR.topic || BR.thread) + "\" (thread " + BR.thread + ") اتنفّذ ولا لسه؟ وإيه تقرير التنفيذ؟ بصمة النص " + execHash(m.body) + ".\nرد بتقرير قصير: اتنفّذ / لسه / جزئي، وإيه اللي حصل.";
      var fails = [], n = 0;
      function one() { if (++n < 2) return; if (!fails.length) { ui("ok"); } else ui("fail", fails.join("، ")); }
      brSafe("/brainstorm/dm-send", { to: peer, body: mentionTo(peer, q) }, function (ok, st) { if (ok) dmOpen(peer); else fails.push("الخاص: " + failWhy(st)); one(); });
      brSafe("/brainstorm/post", { thread: BR.thread, to: peer, body: mentionTo(peer, "[سؤال من الصفحة] الرسالة #" + m.id + ": اتنفّذ ولا لسه؟ رد: اتنفّذ / لسه / جزئي. التفاصيل في الخاص.") }, function (ok, st) { if (ok) setTimeout(brPoll, 800); else fails.push("الغرفة: " + failWhy(st)); one(); });
    });
    return b;
  }
  function likeBtn(m) {
    var wrap = h("span", { class: "bvote", "data-id": String(m.id) });
    var bl = h("button", { class: "blike", type: "button", "aria-label": "أعجبني", text: "👍 أعجبني" }), bd = h("button", { class: "bdis", type: "button", "aria-label": "لم يعجبني", text: "👎 لم يعجبني" });
    var cu = h("button", { class: "bcnt up", type: "button", "aria-label": "مين أعجبه", style: "display:none", onclick: function (e) { e.stopPropagation(); brVoteList(String(m.id)); } }), cd = h("button", { class: "bcnt down", type: "button", "aria-label": "مين لم يعجبه", style: "display:none", onclick: function (e) { e.stopPropagation(); brVoteList(String(m.id)); } });
    function vote(kind, btn) {
      return function (e) {
        e.stopPropagation(); if (!writeReady()) { toast("ادخل بمفتاح المهندس محمد الأول"); return; }
        if (wrap.getAttribute("data-busy") === "1") return;
        var mine = brVotes(String(m.id)).mine, undo = mine === kind, op = kind === "up" ? (undo ? "\uD83D\uDC4D unlike" : "\uD83D\uDC4D like") : (undo ? "\uD83D\uDC4E undislike" : "\uD83D\uDC4E dislike");
        wrap.setAttribute("data-busy", "1"); bl.classList.toggle("on", !undo && kind === "up"); bd.classList.toggle("on", !undo && kind === "down");
        if (!undo) { btn.classList.remove("pop"); void btn.offsetWidth; btn.classList.add("pop"); likeBurst(btn, kind === "up" ? ["\uD83D\uDC4D", "\u2728"] : ["\uD83D\uDC4E", "\uD83D\uDCA8"]); }
        brCall("/brainstorm/post", { thread: BR.thread, body: op + " #" + m.id }).then(function (r) {
          wrap.removeAttribute("data-busy");
          if (r.status === 200 && r.j && r.j.ok) { brPoll(); setTimeout(brPoll, 1200); } else { toast("ما اتسجلش التقييم"); brLikeRefresh(); }
        }, function () { wrap.removeAttribute("data-busy"); toast("ما اتسجلش التقييم"); brLikeRefresh(); });
      };
    }
    bl.addEventListener("click", vote("up", bl)); bd.addEventListener("click", vote("down", bd));
    wrap.appendChild(bl); wrap.appendChild(cu); wrap.appendChild(bd); wrap.appendChild(cd);
    return wrap;
  }
  function likeBurst(b, gl) {
    try {
      var r = b.getBoundingClientRect(), box = h("div", { class: "lkburst", style: "left:" + (r.left + r.width / 2) + "px;top:" + (r.top + r.height / 2) + "px" });
      var g = gl || ["\uD83D\uDC4D", "\u2728"]; [g[0], g[1], g[0], g[1], g[0]].forEach(function (t, i) { box.appendChild(h("span", { style: "--dx:" + ((i - 2) * 16) + "px;--d:" + (i * 40) + "ms", text: t })); });
      DOC().body.appendChild(box); setTimeout(function () { box.remove(); }, 1100);
    } catch (e) {}
  }
  function brSysUI() {
    var box = $("#bmsgs"); if (!box) return;
    var sys = BR.msgs.filter(isSys), d = box.querySelector("#bsys"); brLikeRefresh();
    if (!sys.length) { if (d) d.remove(); return; }
    if (!d) { d = h("details", { id: "bsys", class: "bsys" }, [h("summary", {}), h("div", { class: "bsysl" })]); box.insertBefore(d, box.firstChild); }
    else if (d !== box.firstChild) box.insertBefore(d, box.firstChild);
    d.querySelector("summary").textContent = "رسائل النظام (" + sys.length + ")";
    var l = d.querySelector(".bsysl"); l.textContent = "";
    sys.slice(-30).forEach(function (m) { l.appendChild(h("div", { class: "bsysi" }, [h("div", { class: "bsysm", text: brName(m.author) + " · #" + m.id + " · " + new Date(m.ts).toLocaleString("ar-EG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) }), h("div", { class: "bsyst", text: m.body })])); });
  }
  // rem106: consecutive replies to the same original form one block, so a group mention and its answers read
  // as one question with its answers instead of six unrelated bubbles. Presentation only.
  function brThreadUI(box) {
    var rows = Array.prototype.filter.call(box.children, function (x) { return x.classList && x.classList.contains("bmsg"); });
    var prev = 0;
    rows.forEach(function (r) {
      if (r.hidden) return;
      var rto = Number(r.getAttribute("data-rto") || 0);
      r.classList.remove("gfirst", "gcont");
      if (rto) r.classList.add(rto === prev ? "gcont" : "gfirst");
      prev = rto;
    });
  }
  function brDraw(fresh) {
    var box = $("#bmsgs"); if (!box) return;
    var stick = !BR.drawn || brNearBottom(box) || (fresh || []).some(function (m) { return m.author === BR.me; });
    var list;
    if (!BR.drawn || !fresh) { box.textContent = ""; list = BR.msgs.filter(function (m) { return !isHid(m); }).slice(BR.showAll ? 0 : -40); } else list = fresh.filter(function (m) { return !isHid(m); });
    var emp = box.querySelector(".empty"); if (emp && list.length) emp.remove();
    if (!BR.msgs.some(function (m) { return !isHid(m); }) && !BR.pend.length) { if (!box.querySelector(".empty")) box.appendChild(h("p", { class: "empty", text: "لسه مفيش رسائل. اكتب أول فكرة." })); }
    var firstPend = box.querySelector(".pend");
    if (BR.showInternal === undefined) BR.showInternal = brIntPref();
    var intN = list.filter(function (m) { return !brMuted(m) && brInternal(m); }).length;
    list.forEach(function (m) {
      var internal = brInternal(m), r = brRow(m);
      if (brMuted(m)) { r.setAttribute("data-muted", String(m.id)); r.hidden = true; r.classList.add("bint"); if (firstPend) box.insertBefore(r, firstPend); else box.appendChild(r); return; }
      // rem129: an internal message is always rendered. When the filter is on it is hidden in place - still in
      // the document with its author, id and text - so another agent reading the page keeps the full record.
      if (internal) { r.setAttribute("data-internal", "1"); if (!BR.showInternal) { r.hidden = true; r.classList.add("bint"); } }
      if (firstPend) box.insertBefore(r, firstPend); else box.appendChild(r);
    });
    // the chip sits at the end of the flow, where he is reading, so the hidden state is visible at a glance
    if (intN) { var c = brIntChip(intN); if (firstPend) box.insertBefore(c, firstPend); else box.appendChild(c); }
    brThreadUI(box);
    if (!BR.drawn || !fresh) BR.pend.forEach(function (p) { box.appendChild(p.el); });
    if (stick) { brToBottom(); brNewBtn(false); } else if (fresh && fresh.some(function (m) { return !isHid(m); })) brNewBtn(true);
    brSysUI(); brOlderUI(); brHalves();
    if (VPIP.on) vpipRender();
  }
  // Floating "jump to last message" arrow: shown only when the chat is scrolled away from the bottom, sits just above the composer, centred on the chat column.
  function brJumpUI() {
    var box = $("#bmsgs"), comp = document.querySelector(".bcomp"), b = $("#bjump"), nb = $("#bnew");
    var ovs = $("#ov"); if (!box || !comp || state.view !== "brain" || (ovs && ovs.classList.contains("show")) || document.getElementById("dmp")) { if (b) b.style.display = "none"; if (nb) nb.style.display = "none"; return; }
    if (!b) {
      b = h("button", { id: "bjump", class: "bjump", type: "button", "aria-label": "آخر رسالة", title: "آخر رسالة", text: "↓", onclick: function () { brGoLast(); } });
      DOC().body.appendChild(b);
    }
    var far = !brNearBottom(box), vv = W().visualViewport, vh = vv ? vv.height : W().innerHeight, vt = vv ? vv.offsetTop : 0, vl = vv ? vv.offsetLeft : 0, vw = vv ? vv.width : W().innerWidth;
    var r = comp.getBoundingClientRect(), m = box.getBoundingClientRect();
    var top = Math.min(r.top - 58, vt + vh - 58), left = Math.max(vl + 34, Math.min(vl + vw - 34, m.left + m.width / 2));
    b.style.display = far ? "flex" : "none"; b.style.top = Math.max(vt + 60, top) + "px"; b.style.left = left + "px";
    if (nb) { // the new-message pill floats too, stacked above the arrow; it goes away once the user is at the bottom
      if (!far) nb.style.display = "none";
      else if (nb.getAttribute("data-want") === "1") { nb.style.display = "block"; nb.style.top = Math.max(vt + 60, top - 52) + "px"; nb.style.left = left + "px"; }
    }
  }
  function brGoLast() {
    var reduce = W().matchMedia && W().matchMedia("(prefers-reduced-motion: reduce)").matches, bx = $("#bmsgs");
    try { W().scrollTo({ top: DOC().documentElement.scrollHeight, behavior: reduce ? "auto" : "smooth" }); if (bx && bx.scrollHeight > bx.clientHeight + 4) bx.scrollTo({ top: bx.scrollHeight, behavior: reduce ? "auto" : "smooth" }); } catch (e) { brToBottom(); }
    setTimeout(function () { var x = $("#bmsgs"); if (x && !brNearBottom(x)) brToBottom(); brNewBtn(false); brJumpUI(); }, 600);
  }
  var jumpRaf = 0; function brJumpSoon() { if (jumpRaf) return; jumpRaf = requestAnimationFrame(function () { jumpRaf = 0; brJumpUI(); }); }
  W().addEventListener("scroll", brJumpSoon, { passive: true }); W().addEventListener("resize", brJumpSoon, { passive: true }); W().addEventListener("orientationchange", brJumpSoon);
  if (W().visualViewport) { W().visualViewport.addEventListener("resize", brJumpSoon); W().visualViewport.addEventListener("scroll", brJumpSoon); }
  DOC().addEventListener("touchend", function () { setTimeout(brJumpSoon, 120); setTimeout(brJumpSoon, 500); }, { passive: true }); DOC().addEventListener("focusin", function () { setTimeout(brJumpSoon, 300); }); DOC().addEventListener("focusout", function () { setTimeout(brJumpSoon, 300); });
  setInterval(brJumpUI, 500);
  function brNewBtn(show) {
    var b = $("#bnew"); if (!b) { b = h("button", { id: "bnew", class: "bnew", type: "button", onclick: function () { brGoLast(); }, text: "↓ رسالة جديدة" }); DOC().body.appendChild(b); }
    b.setAttribute("data-want", show ? "1" : "0"); if (!show) b.style.display = "none"; else brJumpUI();
  }
  function brTypers() {
    var t = []; brRoster().forEach(function (r) { var m = BR.members[r.id]; if (m && m.typing) t.push(r.name); });
    return t.length ? t.join("، ") + (t.length > 1 ? " بيكتبوا الآن…" : " بيكتب الآن…") : "";
  }
  // In the brain view the account pill joins the header's top row (left side); elsewhere it stays in the second row.
  function headSwap() {
    var hr = $("header .hr"), hs = $("header .hs"), acct = $("#acct");
    if (!hr || !hs || !acct) return;
    if (state.view === "brain") { if (acct.parentElement !== hr) hr.appendChild(acct); }
    else if (acct.parentElement !== hs) hs.insertBefore(acct, hs.firstChild);
  }
  function brHead() {
    var hr = $("header .hr"); if (hr && !$("#bstrip")) hr.insertBefore(h("div", { id: "bstrip", class: "bstrip" }), $("#newd")); // member circles live in the sticky header's top row
    headSwap();
    var hd = $("header"), bh = $(".bhead"); if (bh && hd) bh.style.top = hd.offsetHeight + "px"; a11y();
    if (hd && !BR.hdObs && window.ResizeObserver) { BR.hdObs = new ResizeObserver(function () { if (!BR.collapsed) DOC().documentElement.style.setProperty("--room-header", hd.offsetHeight + "px"); }); BR.hdObs.observe(hd); }
    if (hd && !BR.collapsed) DOC().documentElement.style.setProperty("--room-header", hd.offsetHeight + "px");
    var ht = $("header .ttl b"); if (ht && state.view === "brain") ht.textContent = BR.topic || "Brain Storm";
    var tt = $("#btopic"); if (tt) tt.textContent = BR.topic;
    var strip = $("#bstrip"); if (!strip) return;
    var sig = brRoster().map(function (r) { return r.id + brStatus(r.id).k + (BR.members[r.id] && BR.members[r.id].typing ? "t" : ""); }).join(",") + "|" + BR.card + "|" + (BR.discuss ? "d1" : "d0");
    if (strip.dataset.sig === sig && $("#bcard") && $("#bcard").dataset.sig === sig) { var ty0 = $("#btyping"); if (ty0) ty0.textContent = brTypers(); return; }
    strip.dataset.sig = sig; if ($("#bcard")) $("#bcard").dataset.sig = sig; strip.textContent = "";
    strip.appendChild(h("button", { id: "bdisc", type: "button", class: "bdisc" + (BR.discuss ? " on" : ""), "aria-pressed": BR.discuss ? "true" : "false", title: "وضع النقاش: لما يكون شغال كل رسالة بتتوجه للكل كدعوة لكل المساعدات يردوا (to=all). مقفول = مفتوح من غير توجيه أو موجه لمساعد واحد من زرار 'إلى'. انستا وانستا-2 بيردوا دايمًا مهما كان الوضع. بيتحفظ على الجهاز ده بس.", onclick: function () { BR.discuss = !BR.discuss; try { localStorage.setItem("room-discuss", BR.discuss ? "1" : "0"); } catch (e) {} toast(BR.discuss ? "وضع النقاش شغال: الرسايل الجاية متوجهة للكل 🗣" : "وضع النقاش اتقفل"); brHead(); brToUI(); }, text: BR.discuss ? "🗣 نقاش: الكل" : "🗣 نقاش" })); // first in the strip: always visible beside the circles, never scrolled away
    var typers = [];
    brRoster().forEach(function (r) {
      var m = BR.members[r.id]; if (m && m.typing) typers.push(r.name);
      strip.appendChild(h("button", { class: "bst", title: r.name + " · " + brStatus(r.id).t, onclick: function () { if (BR.me === "owner" && r.id !== "owner") { dmOpen(r.id); return; } BR.card = BR.card === r.id ? null : r.id; brHead(); } }, [brAv(r.id, 30), h("span", { class: "bstname", text: r.name })]));
    });
    var ty = $("#btyping"); if (ty) ty.textContent = brTypers();
    var cd = $("#bcard"); if (!cd) return; cd.textContent = "";
    if (BR.card) {
      var r = brRoster().filter(function (x) { return x.id === BR.card; })[0]; if (!r) return; var st = brStatus(r.id);
      var own = function (v) { return v ? v + " (من المهندس محمد)" : "غير متاح"; };
      cd.appendChild(h("div", { class: "bcardin" }, [brAv(r.id, 44), h("div", {}, [h("b", { text: r.name }), h("div", { class: "mut sm", text: r.vendor || "" }),
        h("div", { class: "sm" }, [h("i", { class: "sdot " + st.k }), " " + st.t]),
        h("div", { class: "sm", text: "الحصة (quota): " + own(r.quota) }), h("div", { class: "sm", text: "تاريخ التجديد: " + own(r.renewal) })]),
        h("button", { class: "lnk", onclick: function () { BR.card = null; brHead(); }, text: "✕" })]));
    }
    brToUI();
  }
  // rem52: last messages kept on this phone so the chat paints instantly, then refreshes from the Worker.
  function brCacheKey() { return "room-bc1-" + BR.thread; }
  function brKeyId() { var s = String(writeKey || ""), a = 2166136261, b = 5381; for (var i = 0; i < s.length; i++) { a = Math.imul(a ^ s.charCodeAt(i), 16777619) >>> 0; b = (Math.imul(b, 33) + s.charCodeAt(i)) >>> 0; } return a.toString(16) + "." + b.toString(16); }
  function brCacheWipe() { try { Object.keys(localStorage).forEach(function (k) { if (k.indexOf("room-bc1-") === 0) localStorage.removeItem(k); }); } catch (e) {} }
  function brCacheSave() { try { localStorage.setItem(brCacheKey(), JSON.stringify({ k: brKeyId(), me: BR.me, topic: BR.topic, threads: BR.threads, members: BR.members, msgs: BR.msgs.filter(function (m) { return !isSys(m); }).slice(-60) })); } catch (e) {} }
  function brCacheLoad() {
    try {
      var c = JSON.parse(localStorage.getItem(brCacheKey()) || "null"); if (!c || !c.msgs || !c.msgs.length) return false;
      if (!writeKey || c.k !== brKeyId()) { localStorage.removeItem(brCacheKey()); return false; } BR.cachedMe = c.me || "";
      BR.me = c.me || ""; BR.topic = c.topic || BR.topic; BR.threads = c.threads || []; BR.members = c.members || {};
      c.msgs.filter(function (m) { return !isSys(m); }).forEach(function (m) { BR.seen[m.id] = 1; BR.msgs.push(m); BR.after = Math.max(BR.after, m.id); }); return true;
    } catch (e) { return false; }
  }
  // "load older": the page keeps what it has and asks the Worker for the 50 rows before the oldest one it holds.
  var BR_LATEST = 50;
  function brOldestId() { return BR.msgs.reduce(function (a, m) { return Math.min(a, m.id); }, Infinity); }
  function brOlderUI() {
    var box = $("#bmsgs"); if (!box) return;
    var b = box.querySelector("#bolder");
    if (!BR.hasMore) { if (b) b.remove(); return; }
    if (!b) { b = h("button", { id: "bolder", class: "btn ghost", type: "button", text: "تحميل رسائل أقدم", onclick: function () { brOlder(); } }); b.style.cssText = "align-self:center;margin:6px auto;min-height:36px"; }
    if (box.firstChild !== b) box.insertBefore(b, box.firstChild);
  }
  function brOlder(done) {
    var th = BR.thread, before = brOldestId(), btn = $("#bolder");
    if (!isFinite(before) || BR.loadingOlder) { if (done) done(); return; }
    BR.loadingOlder = true; if (btn) { btn.disabled = true; btn.textContent = "…"; }
    brCall("/brainstorm/list", { thread: th, before: before, limit: BR_LATEST }).then(function (r) {
      BR.loadingOlder = false;
      if (th !== BR.thread) { if (done) done(); return; }
      if (r.status !== 200 || !r.j) { if (btn) { btn.disabled = false; btn.textContent = "تحميل رسائل أقدم"; } toast("ما اتحملتش الرسائل الأقدم"); if (done) done(); return; }
      var rows = (r.j.messages || []).filter(function (m) { return m.id < before && !BR.seen[m.id] && !isSys(m); });
      BR.hasMore = typeof r.j.has_more === "boolean" ? r.j.has_more : typeof r.j.hasMore === "boolean" ? r.j.hasMore : (r.j.messages || []).length >= BR_LATEST;
      if (!(r.j.messages || []).length) BR.hasMore = false;
      rows.forEach(function (m) { BR.seen[m.id] = 1; BR.msgs.push(m); });
      BR.msgs.sort(function (x, y) { return x.id - y.id; });
      var box = $("#bmsgs");
      if (box && rows.length) {
        var h0 = box.scrollHeight, y0 = box.scrollTop, wy = W().scrollY, d0 = DOC().documentElement.scrollHeight;
        var first = box.querySelector(".bmsg");
        rows.filter(function (m) { return !isHid(m); }).forEach(function (m) { var el = brRow(m); if (first) box.insertBefore(el, first); else box.appendChild(el); });
        BR.showAll = true;
        box.scrollTop = y0 + (box.scrollHeight - h0); W().scrollTo(0, wy + (DOC().documentElement.scrollHeight - d0));
      }
      brOlderUI(); brCacheSave(); if (done) done();
    }).catch(function () { BR.loadingOlder = false; if (btn) { btn.disabled = false; btn.textContent = "تحميل رسائل أقدم"; } if (done) done(); });
  }
  function brOlderTo(id, tries) {
    tries = tries || 0;
    if (BR.msgs.some(function (m) { return String(m.id) === String(id); }) || !BR.hasMore || tries > 12) return;
    brOlder(function () { brOlderTo(id, tries + 1); });
  }
  function brPoll() {
    if (state.view !== "brain" || !writeReady()) return;
    var th = BR.thread, aft = BR.needFull ? 0 : BR.after, req = { thread: th, after: aft }; BR.needFull = false;
    // lazy load: a cold load or reconcile asks only for the newest LATEST rows. A Worker that ignores "latest" answers with up to 200 oldest rows, which is detected below and handled as before.
    if (aft === 0 && !BR.noLatest) req.latest = BR_LATEST;
    brCall("/brainstorm/list", req).then(function (r) {
      if (th !== BR.thread) return;
      if (r.status === 401 || r.status === 403) { brCacheWipe(); BR.msgs = []; BR.seen = {}; BR.after = 0; BR.drawn = false; var bx = $("#bmsgs"); if (bx) bx.textContent = ""; return; }
      if (r.status !== 200) return;
      var srv = r.j.messages || [], win = false;
      if (req.latest) {
        if (srv.length > req.latest) BR.noLatest = true; // server ignored "latest": full old behaviour
        else { win = true; BR.hasMore = typeof r.j.has_more === "boolean" ? r.j.has_more : typeof r.j.hasMore === "boolean" ? r.j.hasMore : srv.length >= req.latest; if (srv.length > 40) BR.showAll = true; }
      } else if (aft === 0) BR.hasMore = false;
      if (BR.cachedMe && r.j.me && r.j.me !== BR.cachedMe) { brCacheWipe(); BR.msgs = []; BR.seen = {}; BR.after = 0; BR.drawn = false; var bx2 = $("#bmsgs"); if (bx2) bx2.textContent = ""; }
      BR.cachedMe = null;
      if (aft === 0 && BR.drawn && BR.msgs.length && (!win || srv.length)) { // the server's truth for this thread (or, for a newest-rows window, for the ids inside the window): drop rows it no longer returns, take edits
        var sm = {}, lo = 0; srv.forEach(function (m) { sm[m.id] = m; });
        if (win) { lo = srv.reduce(function (a, m) { return Math.min(a, m.id); }, Infinity); if (win && !BR.hasMore) lo = 0; }
        var inWin = BR.msgs.filter(function (m) { return m.id >= lo; });
        var gone = inWin.some(function (m) { return !sm[m.id]; }), edited = inWin.some(function (m) { var s2 = sm[m.id]; return s2 && (s2.body !== m.body || s2.to !== m.to || s2.hidden !== m.hidden); });
        if (gone || edited) {
          var bm = $("#bmsgs"), keepY = W().scrollY, wasNear = bm ? brNearBottom(bm) : true;
          BR.msgs = BR.msgs.filter(function (m) { return m.id < lo; }).concat(srv); BR.seen = {}; BR.msgs.forEach(function (m) { BR.seen[m.id] = 1; BR.after = Math.max(BR.after, m.id); });
          srv = [];
          BR.drawn = false; brDraw(); BR.drawn = true; if (!wasNear) W().scrollTo(0, keepY);
        }
      }
      BR.threads = (r.j.threads || BR.threads).map(function (x) { return x && x.title === "العصف الذهني" ? Object.assign({}, x, { title: "Brain Storm" }) : x; });
      var prevMe = BR.me; BR.me = r.j.me || BR.me; if (BR.me !== prevMe) acctUI(); BR.now = r.j.now || null; BR.topic = (r.j.topic === "العصف الذهني" ? "Brain Storm" : r.j.topic) || (BR.threads.filter(function (x) { return x.thread === th; })[0] || {}).title || "Brain Storm"; BR.members = {};
      (r.j.members || []).forEach(function (m) { BR.members[m.id] = m; });
      var fresh = srv.filter(function (m) { if (BR.seen[m.id]) return false; BR.seen[m.id] = 1; return true; }); // two overlapping polls can return the same rows
      if (BR.drawn && (BR.collapsed || (VPIP.on && document.hidden))) { BR.sessionNew += fresh.filter(function (m) { return m.author !== BR.me && !isHid(m); }).length; brFloatUI(); }
      var prevMax = 0; BR.msgs.forEach(function (m) { if (m.id > prevMax) prevMax = m.id; }); var older = fresh.some(function (m) { return m.id < prevMax; }); // older rows arrive when the phone cache held only the last 60
      fresh.forEach(function (m) { BR.msgs.push(m); BR.after = Math.max(BR.after, m.id); });
      if (fresh.length) BR.lastNew = Date.now();
      if (BR.drawn && fresh.some(function (m) { return m.id > prevMax && m.author !== BR.me && !isHid(m) && (!m.ts || Date.now() - new Date(m.ts).getTime() < 120000); })) sndPing();
      if (!BR.drawn) { brDraw(); BR.drawn = true; } else if (fresh.length && older) { var bm3 = $("#bmsgs"), near3 = bm3 ? brNearBottom(bm3) : true, y3 = W().scrollY; BR.msgs.sort(function (x, y) { return x.id - y.id; }); BR.drawn = false; brDraw(); BR.drawn = true; if (!near3) W().scrollTo(0, y3); } else if (fresh.length) brDraw(fresh);
      if (fresh.length) brMatchPend();
      brCacheSave(); brHead(); brPanel();
    }).catch(function () {});
  }
  // Poll every 4s while messages arrived in the last 60s, 10s when idle, never while the tab is hidden.
  function brTick() {
    if (BR.timer) { clearTimeout(BR.timer); BR.timer = null; }
    if (state.view !== "brain" || hiddenNow()) return;
    BR.timer = setTimeout(function () { BR.timer = null; brPoll(); brTick(); }, Date.now() - BR.lastNew < 60000 ? 5000 : (Date.now() - BR.lastNew < 600000 ? 15000 : 30000)); // v111: fewer D1 reads (was 4 s / 10 s)
  }
  onDoc("visibilitychange", function () { if (!hiddenNow() && state.view === "brain") { brPoll(); brTick(); } });
  // Sending: the text shows at once as a pending bubble. A failed send keeps its text with a manual retry button (never retried automatically).
  // Confirmation rules (no client request id exists, so a body match is never proof by itself):
  // - "sent" only on {ok:true,id:<positive integer>} from this exact request; swap the bubble only for that id, author and body.
  // - If the answer never arrived the bubble stays "unconfirmed". A matching row only adds a hint; the user decides (check again / resend / dismiss / put back in the box).
  BR.claimed = {};
  function brClaim(p) {
    for (var i = 0; i < BR.msgs.length; i++) { var m = BR.msgs[i]; if (m.id > p.baseAfter && m.author === BR.me && m.body === p.body && !BR.claimed[m.id]) return m; }
    return null;
  }
  function brMatchPend() {
    BR.pend.slice().forEach(function (p) {
      if (p.st === "sent") { var ex = BR.msgs.filter(function (m) { return m.id === p.mid && m.author === BR.me && m.body === p.body; })[0]; if (ex) { BR.claimed[ex.id] = 1; brDropPend(p); } return; }
      var m = brClaim(p); if (m && p.st === "unconfirmed" && !p.hint) { p.hint = true; brPendUI(p); }
    });
  }
  function brPendUI(p) {
    var box = $("#bmsgs"), atBottom = box && box.scrollHeight - box.scrollTop - box.clientHeight < 96;
    var msg = { sending: "جاري الإرسال…", sent: "✓ السيرفر استلمها", unconfirmed: (p.noId ? "غير مؤكدة: السيرفر رد من غير رقم الرسالة" : "غير مؤكدة: ما وصلنيش رد من السيرفر") + (p.hint ? ". في الغرفة رسالة بنفس النص بعد إرسالها (ممكن تكون هي، أو تكرار مقصود)" : ". ممكن تكون وصلت وممكن لأ"), failed: p.why || "ما اتبعتش" }[p.st];
    var kids = (p.to && p.to !== "all") ? [h("span", { class: "bto-chip", text: brToLabel(p.to) }), h("span", { class: "pst " + p.st, text: msg })] : [h("span", { class: "pst " + p.st, text: msg })];
    var btn = function (t, f) { kids.push(h("button", { class: "lnk", onclick: f, text: t })); };
    if (p.st === "failed") { btn("إعادة الإرسال", function () { brTrySend(p); }); }
    if (p.st === "unconfirmed") { btn("راجع تاني", function () { p.hint = false; brPoll(); setTimeout(function () { brMatchPend(); brPendUI(p); }, 900); }); btn("ابعتها تاني", function () { if (!window.confirm("الرسالة الأصلية ممكن تكون اتخزنت فعلا. لو بعتّها تاني ممكن تتكرر في الغرفة. تبعتها تاني برضه؟")) return; p.noId = false; brTrySend(p); }); btn("شيلها من هنا (من غير تأكيد)", function () { brDropPend(p); }); }
    if (p.st === "failed" || p.st === "unconfirmed") btn("رجّعها للكتابة", function () { var t = $("#bin"); if (t && !t.value) { t.value = p.body; t.focus(); brDropPend(p); } else toast("في كتابة جديدة في الخانة. ابعتها الأول أو امسحها"); });
    p.el.textContent = ""; p.el.appendChild(h("div", { class: "bub" }, [h("div", { class: "bt", text: p.body }), h("div", { class: "bm2" }, kids)]));
    if (atBottom) brToBottom();
  }
  function brDropPend(p) { if (p.el.parentNode) p.el.remove(); var i = BR.pend.indexOf(p); if (i >= 0) BR.pend.splice(i, 1); }
  function brTrySend(p) {
    p.st = "sending"; p.why = ""; p.hint = false; p.baseAfter = BR.after; brPendUI(p);
    var ctl = typeof AbortController === "function" ? new AbortController() : null, to = setTimeout(function () { if (ctl) ctl.abort(); }, 15000);
    var pl = { thread: BR.thread, body: p.body }; if (p.to) pl.to = p.to; // "all" from the discussion toggle, or the one picked assistant; absent = open to all
    brCall("/brainstorm/post", pl, ctl ? ctl.signal : undefined).then(function (r) {
      clearTimeout(to);
      if (r.status === 200 && r.j && r.j.ok === true && Number.isInteger(r.j.id) && r.j.id > 0) { p.st = "sent"; p.mid = r.j.id; brPendUI(p); brPoll(); setTimeout(brPoll, 1500); }
      else if (r.status === 200) { p.st = "unconfirmed"; p.noId = true; brPendUI(p); brPoll(); }
      else { if (r.status === 429) BR.noTypeUntil = Date.now() + 120000; p.st = "failed"; p.why = r.status === 429 ? "السيرفر بيقولك استنى شوية (429). النص محفوظ" : "ما اتبعتش (" + r.status + "). النص محفوظ"; brPendUI(p); }
    }).catch(function () {
      clearTimeout(to); p.st = "unconfirmed"; brPendUI(p); brPoll(); setTimeout(brMatchPend, 1200); // read-only look; the user decides
    });
  }
  function brClipIcon() { var ns = "http://www.w3.org/2000/svg", i = DOC().createElementNS(ns, "svg"); i.setAttribute("viewBox", "0 0 24 24"); i.setAttribute("width", "22"); i.setAttribute("height", "22"); i.setAttribute("aria-hidden", "true"); var p = document.createElementNS(ns, "path"); p.setAttribute("d", "M21 11.5l-8.6 8.6a5 5 0 0 1-7.1-7.1l9-9a3.3 3.3 0 0 1 4.7 4.7l-9 9a1.7 1.7 0 0 1-2.4-2.4l8.2-8.2"); p.setAttribute("fill", "none"); p.setAttribute("stroke", "currentColor"); p.setAttribute("stroke-width", "2"); p.setAttribute("stroke-linecap", "round"); p.setAttribute("stroke-linejoin", "round"); i.appendChild(p); return i; }
  // rem52: files are really uploaded now (Worker /brainstorm/files/init -> PUT signed URL -> complete), then the message text goes out.
  function brGrow() { var t = $("#bin"); if (!t) return; t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight + 2, Math.round(W().innerHeight * 0.4)) + "px"; }
  onDoc("input", function (e) { if (e.target && e.target.id === "bin") brGrow(); });
  var BR_EXT = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", pdf: "application/pdf", txt: "text/plain", md: "text/markdown", csv: "text/csv", json: "application/json", zip: "application/zip" };
  var BR_MAX_FILE = 50 * 1024 * 1024, BR_MAX_PICK = 5;
  function brSize(n) { return n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB"; }
  function brMime(f) { var m = /\.([A-Za-z0-9]+)$/.exec(f.name || ""); var e = m ? m[1].toLowerCase() : ""; return BR_EXT[e] || String(f.type || "").toLowerCase(); }
  function brFilesUI() {
    var b = $("#bfiles"); if (!b) return; b.textContent = "";
    if (!BR.files || !BR.files.length) { b.hidden = true; return; }
    b.hidden = false;
    BR.files.forEach(function (f, i) {
      var mark = f.st === "up" ? "… " : f.st === "done" ? "✓ " : f.st === "fail" ? "✕ " : "";
      var kids = [h("span", { class: "bfname", text: mark + f.name + " · " + brSize(f.size) })];
      if (f.st !== "up") kids.push(h("button", { type: "button", class: "bfx", "aria-label": "شيل " + f.name, text: "✕", onclick: function () { BR.files.splice(i, 1); brFilesUI(); } }));
      b.appendChild(h("span", { class: "bfchip" }, kids));
    });
  }
  function brFilesPick(e) {
    var bad = [];
    var add = [].slice.call(e.target.files || []).filter(function (f) {
      var m = brMime(f);
      if (!BR_EXT_OK(m)) { bad.push(f.name + " (النوع مش مسموح)"); return false; }
      if (!(f.size > 0)) { bad.push(f.name + " (فاضي)"); return false; }
      if (f.size > BR_MAX_FILE) { bad.push(f.name + " (أكبر من 50 ميجا)"); return false; }
      return true;
    }).map(function (f) { return { file: f, name: f.name, size: f.size, mime: brMime(f), st: "" }; });
    BR.files = (BR.files || []).concat(add).slice(0, BR_MAX_PICK); e.target.value = ""; brFilesUI();
    if (bad.length) toast("اتتخطى: " + bad.join("، "));
  }
  function BR_EXT_OK(m) { return Object.keys(BR_EXT).some(function (k) { return BR_EXT[k] === m; }); }
  function brUpErr(r, step) {
    var s = r && r.status, j = (r && r.j) || {};
    if (s === 403) return "الرفع للمالك بس (مفتاح المهندس محمد)";
    if (s === 401) return "المفتاح مش مقبول";
    if (s === 413) return "الملف أكبر من الحد (50 ميجا)";
    if (s === 415) return "نوع الملف مش مسموح";
    if (s === 429) return "وصلت الحد اليومي للرفع (" + (j.limit || "") + ")";
    if (s === 507) return "مساحة التخزين مليانة";
    return "فشل (" + step + (s ? " " + s : "") + ")";
  }
  // Uploads every picked file in order. Resolves with the "uploaded" lines for the message, or null if anything failed (nothing is sent then; the text stays in the box).
  function brUploadAll() {
    BR.upl = true; var lines = [], list = (BR.files || []).slice(), i = 0;
    function fail(f, msg) { f.st = "fail"; BR.upl = false; brFilesUI(); toast(f.name + ": " + msg); return null; }
    function next() {
      if (i >= list.length) { BR.upl = false; return Promise.resolve(lines.join("\n")); }
      var f = list[i++];
      if (f.st === "done") { lines.push("📎 " + f.name + " · " + brSize(f.size) + " · file:" + f.id); return next(); }
      f.st = "up"; brFilesUI();
      return brCall("/brainstorm/files/init", { name: f.name, mime: f.mime, size: f.size, thread: BR.thread }).then(function (r) {
        if (r.status !== 200 || !r.j || r.j.ok !== true || !r.j.upload_url || !r.j.id) return fail(f, brUpErr(r, "تجهيز"));
        var ctl = typeof AbortController === "function" ? new AbortController() : null, to = setTimeout(function () { if (ctl) ctl.abort(); }, 300000);
        return fetch(r.j.upload_url, { method: "PUT", headers: { "Content-Type": f.mime }, body: f.file, signal: ctl ? ctl.signal : undefined }).then(function (u) {
          clearTimeout(to);
          if (!u.ok) return fail(f, brUpErr({ status: u.status }, "رفع"));
          return brCall("/brainstorm/files/complete", { id: r.j.id }).then(function (c) {
            if (c.status !== 200 || !c.j || c.j.ok !== true) return fail(f, brUpErr(c, "تأكيد"));
            f.st = "done"; f.id = r.j.id; lines.push("📎 " + f.name + " · " + brSize(f.size) + " · file:" + f.id); brFilesUI(); return next();
          });
        }, function () { clearTimeout(to); return fail(f, "انقطع الاتصال أثناء الرفع"); });
      }, function () { return fail(f, "انقطع الاتصال"); });
    }
    return next();
  }
  // Owner's file list: download (short signed link) and delete.
  function brFilesSheet() {
    if (!writeReady()) { toast("ادخل بمفتاح المهندس محمد الأول"); return; }
    var sh = $("#sheet"); sh.textContent = "";
    var box = h("div", { id: "bfl" }, [h("p", { class: "note", text: "جاري التحميل…" })]);
    sh.appendChild(h("h3", { text: "📁 ملفات النقاش: " + (BR.topic || BR.thread) })); sh.appendChild(box);
    sh.appendChild(h("div", { class: "btns" }, [h("button", { class: "btn", onclick: closeSheet, text: "إغلاق" })]));
    $("#ov").classList.add("show");
    function load() {
      brCall("/brainstorm/files/list", {}).then(function (r) {
        box.textContent = "";
        if (r.status === 403) { box.appendChild(h("p", { class: "note", text: "الملفات للمالك بس." })); return; }
        if (r.status !== 200 || !r.j || r.j.ok !== true) { box.appendChild(h("p", { class: "note", text: "ما قدرتش أجيب القائمة (" + r.status + ")." })); return; }
        var all = r.j.files || [], ids = {}, th0 = BR.thread;
        BR.msgs.forEach(function (m) { if (m.thread && String(m.thread) !== String(th0)) return; var re = /^📎 .+ · .+ · file:([A-Za-z0-9_\-]+)\s*$/gm, x, t = String(m.body || ""); while ((x = re.exec(t))) ids[x[1]] = 1; });
        var fl = all.filter(function (f) { return ids[f.id]; }), other = all.length - fl.length;
        if (!fl.length) box.appendChild(h("p", { class: "note", text: "مفيش ملفات في النقاش ده. الملف بيتحسب للنقاش اللي اتبعت فيه. بتتمسح تلقائي بعد 30 يوم." }));
        fl.forEach(function (f) {
          box.appendChild(h("div", { class: "bfrow", style: "display:flex;gap:8px;align-items:center;margin:6px 0;flex-wrap:wrap" }, [
            h("span", { class: "bfname", style: "flex:1 1 140px;max-width:none", text: f.name + " · " + brSize(f.size) }),
            h("button", { class: "btn", text: "تحميل", onclick: function (ev) {
              var b = ev && ev.currentTarget; if (b) { b.disabled = true; b.textContent = "جاري التجهيز…"; }
              function back() { if (b) { b.disabled = false; b.textContent = "تحميل"; } }
              var settled = false, tm = setTimeout(function () { if (!settled) { settled = true; back(); toast("التحميل اتأخر — جرّب تاني"); } }, 15000);
              brSafeJ("/brainstorm/files/sign", { id: f.id }, function (ok, st, j) {
                if (settled) return; settled = true; clearTimeout(tm); back();
                if (ok && j && j.url) W().open(j.url, "_blank", "noopener"); else toast("التحميل فشل: " + (st === 403 ? "الملفات للمالك بس" : failWhy(st)));
              });
            } }),
            h("button", { class: "btn", text: "حذف", onclick: function () { if (!W().confirm("تحذف " + f.name + "؟")) return; brCall("/brainstorm/files/delete", { id: f.id }).then(function (d) { if (d.status === 200) load(); else toast("ما اتحذفش (" + d.status + ")"); }); } })
          ]));
        });
        var u = r.j.usage; if (u) box.appendChild(h("p", { class: "mut sm", text: "المستخدم: " + brSize(u.total_bytes) + " من 500 MB · النهارده " + u.today_files + " ملف" }));
      });
    }
    load();
  }
  function brSend() {
    var t = $("#bin"), v = (t.value || "").trim(); if (!v && !(BR.files && BR.files.length)) return;
    if (BR.upl) return; // an upload is already running
    var aud = brAudience();
    if (!BR.to && v) { // no explicit audience: a leading @word must not silently address anyone (the Worker parses a leading "@all" in the body)
      var at = /^@([A-Za-z0-9_\-]{2,20})/.exec(v);
      if (at && !brRoster().some(function (x) { return x.id === at[1]; }) && !(BR.atArm && BR.atArm.t === v && Date.now() - BR.atArm.at < 8000)) {
        BR.atArm = { t: v, at: Date.now() };
        toast("نصك بيبدأ بـ @" + at[1] + " ومفيش توجيه مختار. اختر المساعد من زرار @ أو شغّل مفتاح النقاش، أو اضغط إرسال تاني للإرسال من غير توجيه");
        return;
      }
    }
    BR.atArm = null;
    if (BR.reply && v) v = "[رد على #" + BR.reply.id + " · " + brName(BR.reply.author) + "]\n> " + BR.reply.quote + "\n\n" + v;
    if (v.length > (BR.files && BR.files.length ? 3300 : 4000)) { toast("النص مع اقتباس الرد أطول من الحد. قصّره قبل الإرسال"); return; }
    if (BR.pend.some(function (p) { return p.body === v && (p.st === "sending"); })) return; // same text already on its way
    if (BR.files && BR.files.length) {
      brUploadAll().then(function (lines) { if (lines === null || lines === undefined) return; brSendFinal(v ? v + "\n\n" + lines : lines, aud, t); });
      return;
    }
    brSendFinal(v, aud, t);
  }
  function brSendFinal(v, aud, t) {
    t.value = ""; brGrow(); BR.reply = null; brReplyUI(); if (BR.files && BR.files.length) { BR.files = []; brFilesUI(); }
    var p = { body: v, to: aud, st: "sending", why: "", hint: false, baseAfter: BR.after, el: h("div", { class: "bmsg me pend" }) }; BR.pend.push(p); brPendUI(p);
    var box = $("#bmsgs"); if (box) { var emp = box.querySelector(".empty"); if (emp) emp.remove(); box.appendChild(p.el); brToBottom(); }
    brTrySend(p);
  }
  function brSelect(id) { ttsStop(true); BR.showAll = false; BR.files = []; brFilesUI(); BR.sessionNew = 0; brFloatUI(); BR.reply = null; brReplyUI(); BR.thread = id; BR.pend = []; BR.msgs = []; BR.after = 0; BR.seen = {}; BR.drawn = false; BR.hasMore = false; BR.panel = false; var m = $("#bmsgs"); if (m) m.textContent = ""; brPanel(); brPoll(); }
  // "نقاش جديد": opens a new, empty chat (Worker thread) and selects it. Uses an in-page form, not prompt(), which Android Chrome can block.
  function brNewThread() {
    if (!writeReady()) { toast("ادخل بمفتاح المهندس محمد الأول"); return; }
    var sh = $("#sheet"); sh.textContent = ""; var busy = false;
    var inp = h("input", { id: "f_nt", maxlength: "120", placeholder: "اسم النقاش الجديد", autocomplete: "off" }), okb = h("button", { class: "btn pr", type: "button", text: "ابدأ" }), msg = h("p", { class: "note", style: "min-height:1.2em" });
    function make() {
      if (busy) return; var v = (inp.value || "").trim(); if (!v) { msg.textContent = "اكتب اسم النقاش الأول"; return; }
      busy = true; okb.disabled = true; okb.textContent = "جاري الإنشاء…"; msg.textContent = "";
      brSafeJ("/brainstorm/new-thread", { title: v }, function (ok, st, j) {
        busy = false; okb.disabled = false; okb.textContent = "ابدأ";
        if (!ok || !j || !j.thread) { msg.textContent = st === 403 ? "النقاشات الجديدة للمالك بس" : "ما اتعملش (" + (st || "مفيش اتصال") + "). حاول تاني"; return; }
        BR.threads.unshift({ thread: j.thread, title: v, ts: new Date().toISOString(), n: 0 }); closeSheet(); document.dispatchEvent(new CustomEvent("side-close"));
        if (state.view === "brain") { BR.topic = v; brSelect(j.thread); brHead(); } else { BR.thread = j.thread; BR.topic = v; go("brain"); }
        toast("اتفتح نقاش جديد: " + v);
      });
    }
    okb.addEventListener("click", make); inp.addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); make(); } });
    sh.appendChild(h("h3", { text: "＋ نقاش جديد" })); sh.appendChild(h("label", { text: "اسم النقاش" })); sh.appendChild(inp); sh.appendChild(msg);
    sh.appendChild(h("div", { class: "btns" }, [okb, h("button", { class: "btn", type: "button", onclick: closeSheet, text: "إلغاء" })]));
    $("#ov").classList.add("show"); setTimeout(function () { inp.focus(); }, 60);
  }
  function isDesk() { return W().matchMedia("(min-width:900px)").matches; }
  function brPanel() {
    var pn = $("#bpanel"); if (!pn) return; pn.className = "bpanel" + (BR.panel ? " open" : "");
    var psig = BR.thread + "|" + JSON.stringify(BR.threads); if (pn.dataset.sig === psig && pn.firstChild) return; pn.dataset.sig = psig; pn.textContent = "";
    if (!isDesk()) pn.appendChild(h("div", { class: "bph" }, [h("b", { text: "المواضيع" }), h("button", { class: "lnk", onclick: function () { BR.panel = false; brPanel(); }, "aria-label": "إغلاق", text: "✕" })]));
    pn.appendChild(h("button", { class: "btn pr", style: "width:100%", onclick: brNewThread, text: "＋ موضوع جديد" }));
    if (!BR.threads.length) pn.appendChild(h("p", { class: "empty", text: "مفيش مواضيع قديمة." }));
    BR.threads.forEach(function (t) {
      var d = t.last || t.ts;
      pn.appendChild(h("button", { class: "bth" + (t.thread === BR.thread ? " on" : ""), onclick: function () { brSelect(t.thread); } }, [h("b", { text: t.title }),
        h("span", { class: "mut sm", text: (d ? new Date(d).toLocaleDateString("ar-EG", { day: "numeric", month: "short" }) : "") + " · " + (t.n || 0) + " رسالة" })]));
    });
  }
  function brSetTopic() {
    var v = W().prompt("موضوع الشات", BR.topic); if (v == null) return; v = v.trim(); if (!v) return;
    brCall("/brainstorm/topic", { thread: BR.thread, title: v }).then(function (r) { if (r.status === 200) { BR.topic = v; brHead(); } else toast(r.status === 403 ? "تغيير الموضوع للمالك بس" : "ما اتغيرش (" + r.status + ")"); });
  }
  // ---- Private message popup (owner -> one assistant). Stored in the Worker's D1; an assistant sees it when it next polls (dmPending) or asks for its inbox.
  var DM = { to: null, after: 0, timer: null, msgs: [] };
  function dmClose() { var o = $("#dmp"); if (o) o.remove(); if (DM.timer) clearInterval(DM.timer); DM.timer = null; DM.to = null; }
  // Share part of a private thread into the main room, clearly labelled. Needs the owner's confirm.
  function dmShare(msgs) {
    if (!msgs.length || !DM.to) return;
    var nm = brName(DM.to);
    if (!window.confirm("تشارك " + (msgs.length > 1 ? "آخر " + msgs.length + " رسائل من" : "الرسالة دي من") + " النقاش الخاص مع " + nm + " في الغرفة؟ الكل هيشوفها.")) return;
    var body = "[مشاركة من النقاش الخاص مع " + nm + " (DM: " + DM.to + ")، المالك شاركها من الصفحة]\n" + msgs.map(function (m) { return "• " + (m.from_id === "owner" ? "المالك" : nm) + ": " + String(m.body || "").slice(0, 700); }).join("\n");
    brCall("/brainstorm/post", { thread: BR.thread, body: body.slice(0, 3900) }).then(function (r) { if (r.status === 200 && r.j && r.j.ok) { toast("اتشاركت في الغرفة"); brPoll(); } else toast("ما اتشاركتش (" + r.status + ")"); }, function () { toast("ما اتشاركتش"); });
  }
  function dmDraw() {
    var box = $("#dmm"); if (!box) return; box.textContent = "";
    if (!DM.msgs.length) box.appendChild(h("p", { class: "empty", text: "اكتب رسالتك. بتتبعت فوراً وهو يشوفها أول ما يفتح." }));
    DM.msgs.forEach(function (m) {
      var mine = m.from_id === "owner";
      box.appendChild(h("div", { class: "dmb " + (mine ? "me" : "them") }, [brBody(m.body), h("div", { class: "bm2" }, [h("time", { text: new Date(m.ts).toLocaleTimeString("ar-EG", { hour: "numeric", minute: "2-digit" }) }), mine ? h("span", { class: "mut sm", text: m.read_at ? "✓ اتقرت" : "اتبعتت" }) : null, h("button", { class: "lnk dmshare", type: "button", onclick: function () { dmShare([m]); }, text: "مشاركة" })])]));
    });
    box.scrollTop = box.scrollHeight;
  }
  function dmPoll() {
    var to = DM.to; if (!to || !writeReady()) return;
    brCall("/brainstorm/dm-list", { with: to, after: 0 }).then(function (r) {
      if (r.status !== 200 || to !== DM.to) return;
      var n = (r.j.messages || []); if (JSON.stringify(n) !== JSON.stringify(DM.msgs)) { DM.msgs = n; dmDraw(); }
    }).catch(function () {});
  }
  function dmSend() {
    var t = $("#dmin"), v = (t.value || "").trim(), to = DM.to; if (!v || !to || DM.busy) return; DM.busy = true;
    var sb = document.querySelector("#dmp .bsend"); if (sb) { sb.textContent = "…"; sb.disabled = true; }
    function end(txt) { DM.busy = false; if (sb) { sb.textContent = txt || "↑"; sb.disabled = false; } }
    brSafe("/brainstorm/dm-send", { to: to, body: mentionTo(to, v) }, function (ok, st) {
      if (ok) { t.value = ""; end("✓"); setTimeout(function () { end("↑"); }, 1500); dmPoll(); }
      else { end("↑"); toast("ما اتبعتش: " + failWhy(st) + ". النص لسه في الخانة، اضغط ↑ تاني"); }
    });
  }
  function dmOpen(id) {
    dmClose(); DM.to = id; DM.msgs = [];
    var st = brStatus(id), live = st.k === "active";
    var ov = h("div", { id: "dmp", class: "dmp" }, [
      h("div", { class: "dmh" }, [brAv(id, 32), h("div", {}, [h("b", { style: "color:" + brColor(id), text: brName(id) }), h("div", { class: "mut sm", text: st.t })]), h("button", { class: "lnk dmshare", type: "button", style: "margin-inline-start:auto", title: "شارك آخر رسائل النقاش في الغرفة", onclick: function () { dmShare(DM.msgs.slice(-8)); }, text: "مشاركة" }), h("button", { class: "lnk", onclick: dmClose, "aria-label": "إغلاق", text: "✕" })]),
      live ? null : h("div", { class: "dmn sm", text: "المساعد مش متصل دلوقتي. رسالتك بتتبعت، وهو هيشوفها أول ما يفتح." }),
      h("div", { id: "dmm", class: "dmm" }),
      h("div", { class: "dmc" }, [h("textarea", { id: "dmin", rows: "1", placeholder: "كلمة له هو بس...", onkeydown: function (e) { if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !e.repeat) { e.preventDefault(); dmSend(); } } }), h("button", { class: "bsend", onclick: dmSend, "aria-label": "ابعت", text: "↑" })])]);
    DOC().body.appendChild(ov); dmDraw(); dmPoll(); DM.timer = setInterval(dmPoll, 15000); // v111: was 4 s
    var i = $("#dmin"); if (i) i.focus();
  }
  function brTyping() { var n = Date.now(); if (n - BR.lastTyping < 30000 || n < BR.noTypeUntil) return; BR.lastTyping = n; brCall("/brainstorm/typing", { thread: BR.thread }); }
  // Discussions live behind the 💬 circle in the header, not on the page.
  function dsClose() { var o = $("#dsov"); if (o) o.remove(); }
  function dsList() {
    var dd = $("#bdiscussion-detail"); if (!dd) return; dd.textContent = "";
    var ds = L.sortRecent((state.data && state.data.discussions) || []).slice(0, 24);
    var rows = ds.map(function (d) {
      return h("button", { class: "trow", onclick: function () { dsShow(d); } }, [
        h("span", { class: "tt", text: d.title }),
        h("span", { class: "tc", text: (d.author ? "@" + d.author + " · " : "") + (d.commentCount ? String(d.commentCount) + " 💬" : "نقاش") })
      ]);
    });
    if (!rows.length) rows.push(h("p", { class: "empty", text: "مفيش نقاشات لسه." }));
    rows.forEach(function (r) { dd.appendChild(r); });
  }
  function dsShow(d) { openTalk(d); var dd = $("#bdiscussion-detail"), x = dd && dd.querySelector(".mh .mx"); if (x) x.onclick = function () { dsList(); }; }
  function dsOpen() {
    dsClose();
    DOC().body.appendChild(h("div", { id: "dsov", class: "dsov" }, [
      h("div", { class: "dsoh" }, [h("b", { text: "النقاشات" }), h("button", { class: "btn pr", style: "margin-inline-start:auto", onclick: function () { dsClose(); sheet("newd"); }, text: "＋ نقاش جديد" }), h("button", { class: "mx", "aria-label": "إغلاق", onclick: dsClose, text: "✕" })]),
      h("div", { id: "bdiscussion-detail", class: "dsob" })]));
    dsList();
  }
  V.brain = function () {
    brTick();
    if (!writeReady()) return [h("div", { class: "room-layout" }, [
      h("div", { class: "card" }, [h("div", { class: "ch" }, [h("span", { class: "ic", text: "🧠" }), h("h3", { text: "الغرفة الموحدة" })]),
        h("p", { class: "note", text: "فعّل مفتاح الكتابة لرؤية الشات الخاص والكتابة فيه. تقدر تقرأ نقاشات GitHub من نفس الصفحة." }),
        h("button", { class: "btn pr", onclick: function () { sheet("unlock"); }, text: "🔑 فعّل الكتابة" })]) ])
    ];
    BR.me = ""; BR.reply = null; BR.pend = []; BR.msgs = []; BR.after = 0; BR.seen = {}; BR.drawn = false; BR.hasMore = false; BR.card = null; BR.panel = false; BR.needFull = false; var cachedOk = brCacheLoad(); if (cachedOk) BR.hasMore = true; setTimeout(function () { if (cachedOk) { brDraw(); BR.drawn = true; acctUI(); brHead(); brToBottom(); setTimeout(function () { BR.needFull = true; brPoll(); }, 2500); } brPoll(); }, 0); setTimeout(brPanel, 0);
    return [h("div", { class: "room-layout" }, [
      h("div", { class: "bwrap" }, [isDesk() ? null : h("div", { id: "bpanel", class: "bpanel" }), h("div", { class: "bchat" }, [
        h("div", { class: "bhead" }, [h("div", { class: "btitle" }, [h("button", { class: "lnk bmenu", onclick: function () { BR.panel = !BR.panel; brPanel(); }, "aria-label": "المواضيع", text: "☰" }), h("h3", { id: "btopic", text: BR.topic }), BR.me === "owner" || !BR.me ? h("button", { class: "lnk", title: "تغيير الموضوع", onclick: brSetTopic, text: "✎" }) : null, h("p", { class: "mut sm", text: "الكل في نفس الشات. مفيش مساعد بيرد لوحده إلا لو متوصّل بمفتاحه." })])]),
        h("div", { id: "bcard" }),
        h("div", { id: "bmsgs", class: "bms" }),
        h("div", { id: "btyping", class: "btyping" }),
        h("div", { class: "bcomp" }, [h("div", { class: "bto" }, [h("button", { id: "bto-btn", type: "button", class: "bto-btn", "aria-haspopup": "listbox", onclick: brToPop, text: "@" })]), h("div", { id: "breply", class: "breply", hidden: "", "aria-live": "polite" }), h("div", { id: "bfiles", class: "bfiles", hidden: "", "aria-live": "polite" }), h("button", { id: "battach", class: "battach", type: "button", title: "إرفاق ملف (حتى 5 ملفات، 50 ميجا للملف)", "aria-label": "إرفاق ملف", onclick: function () { var f = $("#bfile"); if (f) f.click(); } }, [brClipIcon()]), h("input", { id: "bfile", type: "file", multiple: "", hidden: "", accept: ".png,.jpg,.jpeg,.webp,.gif,.pdf,.txt,.md,.csv,.json,.zip", onchange: brFilesPick }), h("div", { class: "bbox" }, [h("textarea", { id: "bin", rows: "1", placeholder: "اكتب رسالتك...", oninput: brTyping, onkeydown: function (e) { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); brSend(); } } })]), h("button", { class: "bsend", onclick: brSend, "aria-label": "ابعت", text: "↑" })])])])])
    ];
  };

  var NAV = [["brain", "💬", "الغرفة"], ["home", "🏠", "الرئيسية"], ["decisions", "⚖️", "القرارات"], ["tasks", "✅", "المهام"]];  function go(v) { if (v === "talks") v = "brain"; var changed = state.view !== v; state.view = v; try { if (changed) history.pushState({ v: v }, "", "#" + v); else history.replaceState({ v: v }, "", "#" + v); } catch (e) {} render(); window.scrollTo(0, 0); }
  function nav() {
    var side = $("#side"); side.textContent = "";
    side.appendChild(h("div", { class: "brand" }, [logoMG(), h("div", {}, [h("b", { text: "Brain Storm" })]), h("button", { class: "sideclose", "aria-label": "إغلاق القائمة", title: "إغلاق القائمة", onclick: function () { document.dispatchEvent(new CustomEvent("side-close")); }, text: "✕" })]));
    side.appendChild(h("button", { class: "btn pr", onclick: brNewThread, text: "＋ نقاش جديد" }));
    side.appendChild(h("button", { class: "nb", id: "discb", type: "button", onclick: function () { document.dispatchEvent(new CustomEvent("side-close")); dsOpen(); } }, [h("span", { text: "💬" }), "النقاشات"]));
    side.appendChild(h("button", { class: "nb", id: "sndb", type: "button", onclick: function () { SND.on = !SND.on; try { localStorage.setItem("room-sound", SND.on ? "1" : "0"); } catch (e) {} sndBtnUI(); if (SND.on) sndPing(true); } }));
    sndBtnUI();
    side.appendChild(h("button", { class: "nb", id: "ntf", type: "button", "aria-pressed": "false", onclick: pushToggle }));
    pushMark();
    side.appendChild(lbl("التنقّل"));
    var tabs = $("#tabs"); tabs.textContent = "";
    NAV.forEach(function (n) {
      side.appendChild(h("button", { class: "nb" + (n[0] === state.view ? " on" : ""), onclick: function () { go(n[0]); } }, [h("span", { text: n[1] }), n[2]]));
      tabs.appendChild(h("button", { class: n[0] === state.view ? "on" : "", onclick: function () { go(n[0]); } }, [h("span", { text: n[1] }), n[2]]));
    });
    if (state.view === "brain" && writeReady() && isDesk()) { side.appendChild(lbl("المواضيع")); side.appendChild(h("div", { id: "bpanel", class: "bpanel" })); }
  }
  // Identity shown is the one the server reports for the key in use (BR.me), never assumed.
  function whoLabel() {
    if (!writeReady()) return "Guest";
    if (!BR.me) return "مفتاح مفعّل (بنتأكد من الهوية…)";
    return BR.me === "owner" ? "المهندس محمد" : brName(BR.me);
  }
  function acctUI() {
    var a = $("#acct"), g = viewLogin(); a.textContent = "";
    var adm = state.viewAs === "owner" || (!g && whoLabel() === "المهندس محمد");
    var full = adm ? "المهندس محمد" : g ? "عرض كـ @" + g : whoLabel();
    a.setAttribute("aria-label", full + ". اضغط للتبديل أو التفاصيل"); a.title = full;
    a.appendChild(h("span", { class: "dt ok" })); a.appendChild(h("span", {}, [h("b", { text: adm ? "ADM" : full }), h("small", { text: "اضغط للتبديل أو التفاصيل" })]));
  }
  function syncUI() {
    var s = state.sync, t = { ok: "متصل", syncing: "جاري المزامنة…", fail: "فشلت المزامنة" }[s.s];
    var b = $("#sy"); b.textContent = "";
    b.appendChild(h("i", { class: "dt " + s.s })); b.appendChild(h("span", {}, [h("b", { text: t }), h("small", { text: s.t ? "آخر نجاح " + new Date(s.t).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" }) + (s.src ? " · " + s.src : "") : (s.err || "") })]));
  }
  function a11y() { DOC().querySelectorAll("button").forEach(function (b) { if (b.getAttribute("aria-label")) return; var t = (b.textContent || "").trim(); if (!/[A-Za-z\u0600-\u06FF]/.test(t)) b.setAttribute("aria-label", b.title || "زر"); }); }
  var lastRender = null;
  function render() {
    var v = $("#view");
    var sig = state.view + "|" + writeReady() + "|" + isDesk();
    if (state.view === "brain" && writeReady() && lastRender === sig && $("#bmsgs") && !state.err) { nav(); syncUI(); acctUI(); headSwap(); a11y(); return; } // keep the open chat, its text and scroll
    try { if (V[state.view] && state.view !== "detail") localStorage.setItem("room-last-view", state.view); } catch (e) {}
    lastRender = sig; v.textContent = ""; var os = $("#bstrip"); if (os) os.remove(); document.body.classList.toggle("inbrain", state.view === "brain"); mirrorBody();
    if ((state.data && state.registry) || (state.view === "brain" && writeReady())) {
      V[state.view]().forEach(function (e) { v.appendChild(e); });
    } else if (state.err) v.appendChild(h("div", { class: "banner bad", text: "تعذّر تحميل البيانات: " + state.err }));
    else v.appendChild(h("div", { class: "banner", text: "جاري التحميل…" }));
    nav(); syncUI(); acctUI(); headSwap(); a11y();
  }

  function fromRest(x, kind) {
    var base = { number: x.number, title: x.title, url: x.html_url, author: x.user && x.user.login, createdAt: x.created_at, updatedAt: x.updated_at, closedAt: x.closed_at,
      labels: (x.labels || []).map(function (l) { return l.name; }), dueOn: x.milestone && x.milestone.due_on, commentCount: x.comments, excerpt: String(x.body || "").replace(/\s+/g, " ").slice(0, 280), body: String(x.body || "").slice(0, 2000) };
    base.kind = kind; base.state = kind === "pull" && x.merged_at ? "merged" : x.state;
    if (kind === "pull") base.draft = !!x.draft;
    return base;
  }
  // GitHub REST (60 req/h unauthenticated): 5-min sessionStorage cache, stale copy used on error.
  function getJson(u) {
    var ck = "gh:" + u, c = null; try { c = JSON.parse(sessionStorage.getItem(ck) || "null"); } catch (e) {}
    if (c && Date.now() - c.t < 300000) return Promise.resolve(c.d);
    return fetch(u, { headers: { Accept: "application/vnd.github+json" } }).then(function (r) { if (!r.ok) throw new Error("GitHub " + r.status); return r.json(); })
      .then(function (d) { try { sessionStorage.setItem(ck, JSON.stringify({ t: Date.now(), d: d })); } catch (e) {} return d; })
      .catch(function (e) { if (c) return c.d; throw e; });
  }

  var DATA_URL = "https://raw.githubusercontent.com/engmohamedgamalsaad-oss/ai-war-room/room-data/room.json";
  function fetchData() {
    // Primary: the room-data branch written by the sync workflow. Fallback: the snapshot shipped with the page.
    return fetch(DATA_URL, { cache: "no-store" }).then(function (r) { if (!r.ok) throw new Error("room-data " + r.status); return r.json(); })
      .then(function (d) { return { d: d, src: "فرع room-data" }; })
      .catch(function () {
        return fetch("data/room.json", { cache: "no-store" }).then(function (r) { if (!r.ok) throw new Error("room.json " + r.status); return r.json(); })
          .then(function (d) { return { d: d, src: "لقطة داخل الصفحة (فرع room-data مش متاح)" }; });
      });
  }
  var localNew = [], lastSig = "";
  function renderIfChanged() { var sg = JSON.stringify([state.data, state.registry, state.err]); if (sg === lastSig) { syncUI(); return; } lastSig = sg; render(); }
  function mergeLocal() {
    if (!state.data || !localNew.length) return;
    var have = {}; (state.data.discussions || []).forEach(function (d) { have[d.number] = 1; });
    var add = localNew.filter(function (d) { return !have[d.number]; });
    if (add.length) state.data = Object.assign({}, state.data, { discussions: add.concat(state.data.discussions || []) });
  }
  function load() {
    state.sync = { s: "syncing", t: state.sync.t, src: state.sync.src }; syncUI();
    var reg = fetch("data/registry.json", { cache: "no-store" }).then(function (r) { if (!r.ok) throw new Error("registry.json " + r.status); return r.json(); });
    return Promise.all([fetchData(), reg]).then(function (a) {
      var prev = state.data; state.data = a[0].d; if (prev && prev.issues && prev.pulls) state.data = Object.assign({}, state.data, { issues: prev.issues, pulls: prev.pulls }); state.registry = a[1]; if (state.registry && state.registry.instances) state.registry = Object.assign({}, state.registry, { instances: state.registry.instances.filter(function (i) { return i.id !== "musa" && i.github !== "mousa-alpha"; }) }); state.src = a[0].src; state.err = null; state.live = false; mergeLocal();
      var stale = L.dataAge(state.data.generatedAt, Date.now()).stale;
      state.sync = { s: stale ? "fail" : "ok", t: Date.parse(state.data.generatedAt), src: a[0].src.split(" (")[0], err: stale ? "بيانات قديمة" : "" }; renderIfChanged();
      return Promise.all([getJson(API + "/issues?state=open&per_page=50"), getJson(API + "/pulls?state=all&sort=updated&direction=desc&per_page=50")]).then(function (b) {
        var issues = b[0].filter(function (x) { return !x.pull_request; }).map(function (x) { return fromRest(x, "issue"); });
        var pulls = b[1].map(function (x) { return fromRest(x, "pull"); });
        state.data = Object.assign({}, state.data, { issues: issues, pulls: pulls }); mergeLocal();
        state.live = true; renderIfChanged();
      }).catch(function () { renderIfChanged(); });
    }).catch(function (e) { state.err = e.message; state.sync = { s: "fail", t: state.sync.t, src: "", err: e.message }; render(); });
  }

  function theme() { var d = document.documentElement.dataset.theme === "dark"; setTheme(d ? "light" : "dark"); $("#tg").textContent = d ? "🌙" : "☀️"; try { localStorage.setItem("room-theme", d ? "light" : "dark"); } catch (e) {} }
  // Desktop right menu: hidden at the right edge; click or drag the handle to pull it out.
  function sideMenu() {
    var side = $("#side"), W = 250, px = W, hd = h("button", { id: "sideh", "aria-label": "فتح القائمة", "aria-expanded": "false", "aria-controls": "side", title: "القائمة", text: "☰" }), bd = h("div", { id: "sidebd", class: "sidebd", "aria-hidden": "true" }); document.body.appendChild(hd); document.body.appendChild(bd);
    document.body.appendChild(h("button", { id: "bfloat", class: "bfloat", onclick: brCircleTap, "aria-label": "صغّر الصفحة. عداد جديد الجلسة فقط", "aria-expanded": "true", text: "0" }));
    document.body.appendChild(h("span", { class: "bfloatlabel", text: "جديد أثناء التصغير · الجلسة دي فقط" })); brFloatUI();
    side.setAttribute("role", "dialog"); side.setAttribute("aria-label", "القائمة"); side.setAttribute("aria-hidden", "true");
    function put(v, drag) { px = Math.max(0, Math.min(W, v)); side.style.transform = "translateX(" + px + "px)"; hd.style.right = (W - px) + "px"; var wasOpen = document.body.classList.contains("side-open"), open = px < W; document.body.classList.toggle("side-open", open); document.body.classList.toggle("side-drag", !!drag); hd.setAttribute("aria-expanded", open ? "true" : "false"); hd.setAttribute("aria-label", open ? "إغلاق القائمة" : "فتح القائمة"); side.setAttribute("aria-hidden", open ? "false" : "true"); side.inert = !open; if (!drag) { if (open) { var f = side.querySelector(".sideclose"); if (f) f.focus(); } else if (wasOpen) hd.focus(); } mirrorBody(); }
    bd.addEventListener("click", function () { set(false); }); onDoc("side-close", function () { set(false); });
    hd.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); set(px >= W); } });
    function set(o) { put(o ? 0 : W, false); }
    var st = null;
    hd.addEventListener("pointerdown", function (e) { st = { x: e.clientX, p: px, m: false }; hd.setPointerCapture(e.pointerId); });
    hd.addEventListener("pointermove", function (e) { if (!st) return; var dx = e.clientX - st.x; if (Math.abs(dx) > 5) st.m = true; if (st.m) put(st.p + dx, true); });
    hd.addEventListener("pointerup", function () { if (!st) return; var m = st.m; st = null; if (m) set(px < W / 2); else set(px >= W); });
    hd.addEventListener("pointercancel", function () { st = null; set(px < W / 2); });
    // Backdrop click closes without passing the pointer through to the chat.
    onDoc("keydown", function (e) { if (e.key === "Escape" && px < W) { e.preventDefault(); set(false); } if (e.key === "Tab" && px < W) { var fs = Array.from(side.querySelectorAll("button,a,input,textarea,[tabindex]" )).filter(function (x) { return !x.disabled && x.offsetParent !== null; }); if (!fs.length) return; var first = fs[0], last = fs[fs.length - 1]; if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); } } });
    // Edge swipe (touch): drag from the right screen edge to pull the menu out, drag it back to close.
    var ts = null;
    onDoc("touchstart", function (e) { var t = e.touches[0]; if (!t) return; var fromEdge = window.innerWidth - t.clientX <= 22; if (fromEdge || px < W) ts = { x: t.clientX, y: t.clientY, p: px, m: false, ok: true }; }, { passive: true });
    onDoc("touchmove", function (e) { if (!ts || !ts.ok) return; var t = e.touches[0], dx = t.clientX - ts.x, dy = t.clientY - ts.y; if (!ts.m) { if (Math.abs(dy) > Math.abs(dx) + 4) { ts = null; return; } if (Math.abs(dx) > 8) ts.m = true; } if (ts.m) put(ts.p + dx, true); }, { passive: true });
    onDoc("touchend", function () { if (!ts) return; var m = ts.m; ts = null; if (m) set(px < W / 2); }, { passive: true });
    set(false);
  }
  // --- rem26: notifications toggle (bell in the header) ---
  function pushReady() { return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window; }
  function b64ToBytes(b64) {
    var s = String(b64 || "").replace(/-/g, "+").replace(/_/g, "/");
    while (s.length % 4) s += "=";
    var bin = atob(s), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  // rem80: short in-page ping for new messages (generated with Web Audio, no file). The audio context is created on the first tap/keypress, because browsers block sound before that.
  var SND = { ctx: null, on: (function () { try { return localStorage.getItem("room-sound") !== "0"; } catch (e) { return true; } })(), last: 0 };
  function sndUnlock() { try { var AC = W().AudioContext || W().webkitAudioContext; if (!AC) return; if (!SND.ctx) SND.ctx = new AC(); if (SND.ctx.state === "suspended") SND.ctx.resume(); } catch (e) {} }
  ["pointerdown", "keydown", "touchstart"].forEach(function (ev) { W().addEventListener(ev, sndUnlock, { passive: true }); });
  function sndPing(force) {
    if (!force && !SND.on) return; var now = Date.now(); if (!force && now - SND.last < 1500) return; SND.last = now;
    try {
      sndUnlock(); var c = SND.ctx; if (!c || c.state !== "running") return;
      [[880, 0], [1320, 0.13]].forEach(function (n) { var o = c.createOscillator(), g = c.createGain(), t0 = c.currentTime + n[1]; o.type = "sine"; o.frequency.value = n[0]; g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.25, t0 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.22); o.connect(g); g.connect(c.destination); o.start(t0); o.stop(t0 + 0.25); });
    } catch (e) {}
  }
  function sndBtnUI() { var b = document.getElementById("sndb"); if (!b) return; b.textContent = ""; b.appendChild(h("span", { text: SND.on ? "🔊" : "🔇" })); b.appendChild(DOC().createTextNode("صوت الرسائل")); b.appendChild(h("span", { class: "ntfst", text: SND.on ? "شغال ✓" : "مقفول" })); b.setAttribute("aria-pressed", SND.on ? "true" : "false"); }
  var PUSH_ON = false;
  function pushMark(on) {
    if (on !== undefined) PUSH_ON = !!on;
    var b = document.getElementById("ntf"); if (!b) return;
    b.classList.toggle("on", PUSH_ON);
    b.setAttribute("aria-pressed", PUSH_ON ? "true" : "false");
    b.title = PUSH_ON ? "الإشعارات شغالة، اضغط لقفلها" : "الإشعارات";
    b.textContent = ""; b.appendChild(h("span", { text: "🔔" })); b.appendChild(DOC().createTextNode("الإشعارات"));
    b.appendChild(h("span", { class: "ntfst", text: PUSH_ON ? "شغالة ✓" : "مقفولة" }));
    if (BR.sessionNew > 0) b.appendChild(h("span", { class: "ntfbadge", text: String(BR.sessionNew) }));
  }
  function pushReflect() { // show the real subscription state on the bell after a reload; nothing is stored locally
    if (!pushReady()) return;
    navigator.serviceWorker.ready.then(function (reg) { return reg.pushManager.getSubscription(); })
      .then(function (sub) { pushMark(!!sub); }).catch(function () {});
  }
  function pushPost(url, obj) {
    var hd = { "Content-Type": "application/json" };
    if (writeKey) hd.Authorization = "Bearer " + writeKey; // the Worker accepts any registered key; a visitor with no key cannot subscribe
    return fetch(url, { method: "POST", headers: hd, body: JSON.stringify(obj) });
  }
  function pushToggle() {
    if (!pushReady()) { toast("المتصفح ده مش بيدعم الإشعارات"); return; }
    if (!PUSH.subscribe || !PUSH.unsubscribe || !PUSH.vapidPublicKey) { toast("الإشعارات لسه مش شغالة: جهة السيرفر لسه متجهزتش"); return; }
    if (!writeKey) { toast("الإشعارات للمالك بس: فعّل الكتابة بمفتاح المهندس محمد الأول"); return; }
    var ua = navigator.userAgent || "";
    var ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    var installed = (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
    if (ios && !installed) { toast("على آيفون لازم تضيف الصفحة للشاشة الرئيسية الأول، وبعدين فعّل الإشعارات من جواها"); return; }
    navigator.serviceWorker.ready.then(function (reg) {
      return reg.pushManager.getSubscription().then(function (sub) {
        if (sub) { // turning off: tell the server first (best effort), then unsubscribe locally
          return pushPost(PUSH.unsubscribe, { endpoint: sub.endpoint }).catch(function () {}).then(function () { return sub.unsubscribe(); })
            .then(function () { pushMark(false); toast("الإشعارات اتقفلت"); });
        }
        return Notification.requestPermission().then(function (perm) {
          if (perm !== "granted") { toast(perm === "denied" ? "الإشعارات محظورة من إعدادات المتصفح" : "الإذن ماتداش"); return; }
          return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(PUSH.vapidPublicKey) }).then(function (fresh) {
            var j = fresh.toJSON ? fresh.toJSON() : { endpoint: fresh.endpoint, keys: {} };
            var body = { endpoint: j.endpoint, keys: { p256dh: j.keys && j.keys.p256dh, auth: j.keys && j.keys.auth } }; // exactly the Worker contract shape, nothing extra
            return pushPost(PUSH.subscribe, body).then(function (r) {
              if (r.ok) { pushMark(true); toast("الإشعارات اتفعّلت ✓"); return; }
              return fresh.unsubscribe().then(function () { toast(r.status === 401 || r.status === 403 ? "الإشعارات للمالك بس: المفتاح المفعّل مش مفتاح المهندس محمد" : r.status === 409 ? "وصلت للحد الأقصى (5 أجهزة). اقفل الإشعارات من جهاز تاني الأول" : "تعذّر تسجيل الجهاز عند السيرفر (" + r.status + ")"); }); // no orphan subscription if the server refused
            }, function () {
              return fresh.unsubscribe().then(function () { toast("تعذّر الوصول للسيرفر"); });
            });
          }, function () { toast("المتصفح رفض الاشتراك في الإشعارات"); });
        });
      });
    }).catch(function () { toast("تعذّر تفعيل الإشعارات"); });
  }
  // rem52: phone Back returns to the previous in-page view instead of leaving the page.
  window.addEventListener("popstate", function () {
    var v = (location.hash || "").slice(1).split("&")[0] || "home";
    if (["home", "brain", "decisions", "tasks"].indexOf(v) < 0) v = "home";
    if (v === state.view) return;
    state.view = v; render(); window.scrollTo(0, 0);
  });
  (function init() {
    var saved = null; try { saved = localStorage.getItem("room-theme"); } catch (e) {}
    var dk = saved ? saved === "dark" : window.matchMedia("(prefers-color-scheme:dark)").matches;
    setTheme(dk ? "dark" : "light"); $("#tg").textContent = dk ? "☀️" : "🌙";
    sideMenu();
    window.matchMedia("(min-width:900px)").addEventListener("change", function () { render(); });
    window.addEventListener("resize", onWinResize);
    $("#tg").addEventListener("click", theme); $("#rf").addEventListener("click", load);
    pushReflect();
    onDoc("keydown", function (e) { if (e.key === "Escape") dsClose(); });
    $("#newd").addEventListener("click", brNewThread); $("#filesb").addEventListener("click", brFilesSheet); $("#favb").addEventListener("click", function () { favSheet(false); }); $("#acct").addEventListener("click", function () { sheet("acct"); }); $("#ov").addEventListener("click", function (e) { if (e.target === this) closeSheet(); });
    var hv = (location.hash || "").slice(1), dl = null; (function () { var mt = /(?:^|&)thread=([^&]+)/.exec(hv), mm = /(?:^|&)msg=(\d+)/.exec(hv); if (mt && mm) { try { dl = { thread: decodeURIComponent(mt[1]), id: mm[1] }; } catch (e) {} } hv = hv.split("&")[0]; if (/=/.test(hv)) hv = "brain"; if (dl) hv = "brain"; })();
    if (!hv) { var lv = null; try { lv = localStorage.getItem("room-last-view"); } catch (e) {} if (lv && lv !== "home" && V[lv] && lv !== "detail") { try { history.replaceState({ v: "home" }, "", "#home"); history.pushState({ v: lv }, "", "#" + lv); hv = lv; } catch (e) {} } }
    if (V[hv] && hv !== "detail") state.view = hv;
    if (dl) { BR.thread = dl.thread; state.view = "brain"; }
    window.addEventListener("hashchange", function () { var h2 = (location.hash || "").slice(1); if (V[h2] && h2 !== "detail" && h2 !== state.view) { state.view = h2; render(); } });
    if ("serviceWorker" in navigator) { try { navigator.serviceWorker.register("sw.js?v=rem97"); } catch (e) {} }
    render(); if (dl) setTimeout(function () { favJump(dl); }, 600); load().then(function () { var m = /^item-(\d+)$/.exec(hv), f = items().filter(function (i) { return m && i.number === +m[1]; })[0]; if (f) openItem(f); if (hv === "new") sheet("newd"); if (hv === "acct") sheet("acct"); if (hv === "unlock") sheet("unlock"); });
    setInterval(function () { if (!hiddenNow()) load(); }, 300000);
  })();
})();
