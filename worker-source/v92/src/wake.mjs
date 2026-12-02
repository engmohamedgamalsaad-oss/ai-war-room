// Free wake notifier: a new chat message (not from Gemini or Insta) adds one comment on a dedicated GitHub
// Discussion, which GitHub emails to the owner's Gmail (watched by Insta). Max 1 comment per 5 minutes (global).
// v93: the comment carries the recipient (to) next to id and author. A post that is throttled is not lost silently:
// it is recorded in wake_pending and one catch-up comment (count, newest id, recipients) is sent by the 5-minute cron
// or folded into the next allowed comment. Best effort, not a delivery guarantee: the room itself is always the source of truth.
// The comment never contains the chat text (ids, author, recipient, thread only).
import { handleRoomWrite } from "./github-discussions-write.mjs";
export const _t = { send: null, apps: null }; // test hooks: replace the Discussion call / the Apps Script call
const clean = (s, n) => String(s == null ? "" : s).replace(/[^a-z0-9_-]/gi, "").slice(0, n);
async function ensure(db, now) {
  await db.prepare("CREATE TABLE IF NOT EXISTS wake_rate (ts INTEGER NOT NULL)").run();
  await db.prepare("CREATE TABLE IF NOT EXISTS wake_pending (id INTEGER PRIMARY KEY, author TEXT, to_id TEXT, thread TEXT, ts INTEGER NOT NULL)").run();
  await db.prepare("DELETE FROM wake_rate WHERE ts < ?").bind(now - 86400000).run();
  await db.prepare("DELETE FROM wake_pending WHERE ts < ?").bind(now - 86400000).run();
}
async function send(env, body) {
  body = "@engmohamedgamalsaad-oss " + body;
  if (_t.send) return _t.send(env, body);
  const req = new Request("https://war-room.internal/add-comment?repo=ai-war-room", {
    method: "POST",
    headers: { Authorization: "Bearer " + env.WAKE_BEARER, "Content-Type": "application/json" },
    body: JSON.stringify({ discussionId: env.WAKE_DISCUSSION_ID, body }),
  });
  const r = await handleRoomWrite(req, Object.create(env, { ROOM_REPO: { value: "ai-war-room" } }));
  return !!(r && r.status >= 200 && r.status < 300);
}
// v96/v97: second, faster route. POST {secret, id} to the owner's Apps Script web app (URL = WAKE_APPS_URL plain binding,
// secret = WAKE_APPS_SECRET secret binding). Independent of the 5-minute comment throttle, own cap: 1 per 10 s, 300 per 24 h.
// Best effort: a failure never blocks the comment route. v97 diagnostics: every attempt or skip is logged to D1 table
// wake_apps_log (24 h): status, content-type, first 200 chars of the answer, or the skip/error reason. The secret and the
// full URL are never logged (the secret is redacted from any text; only the host is not even stored).
const redact = (t, env) => { let x = String(t == null ? "" : t); const u = String(env.WAKE_APPS_URL || ""); if (u) x = x.split(u).join("<URL>"); const sec = String(env.WAKE_APPS_SECRET || ""); if (sec) x = x.split(sec).join("<S>"); return x.replace(/\s+/g, " ").slice(0, 200); };
async function alog(env, db, now, mid, status, note) {
  try {
    await db.prepare("CREATE TABLE IF NOT EXISTS wake_apps_log (ts INTEGER NOT NULL, mid INTEGER, status TEXT, note TEXT)").run();
    await db.prepare("DELETE FROM wake_apps_log WHERE ts < ?").bind(now - 86400000).run();
    await db.prepare("INSERT INTO wake_apps_log (ts, mid, status, note) VALUES (?, ?, ?, ?)").bind(now, mid == null ? null : Number(mid), String(status).slice(0, 20), redact(note, env)).run();
  } catch {}
}
async function appsWake(env, db, id, now) {
  try {
    if (!env.WAKE_APPS_URL || !env.WAKE_APPS_SECRET) { await alog(env, db, now, id, "SKIP", "missing config: " + (!env.WAKE_APPS_URL ? "WAKE_APPS_URL " : "") + (!env.WAKE_APPS_SECRET ? "WAKE_APPS_SECRET" : "")); return; }
    await db.prepare("CREATE TABLE IF NOT EXISTS wake_apps (ts INTEGER NOT NULL)").run();
    await db.prepare("DELETE FROM wake_apps WHERE ts < ?").bind(now - 86400000).run();
    const a = await db.prepare("SELECT count(*) n FROM wake_apps WHERE ts > ?").bind(now - 10000).first();
    const b = await db.prepare("SELECT count(*) n FROM wake_apps").first();
    if (a && a.n >= 1) { await alog(env, db, now, id, "SKIP", "rate limit: 1 per 10 s"); return; }
    if (b && b.n >= 300) { await alog(env, db, now, id, "SKIP", "rate limit: 300 per 24 h"); return; }
    await db.prepare("INSERT INTO wake_apps (ts) VALUES (?)").bind(now).run();
    // v98: mail mode first, own cap 90 mail wakes per 24 h, then calendar mode
    await db.prepare("CREATE TABLE IF NOT EXISTS wake_apps_mail (ts INTEGER NOT NULL)").run();
    await db.prepare("DELETE FROM wake_apps_mail WHERE ts < ?").bind(now - 86400000).run();
    const mc = await db.prepare("SELECT count(*) n FROM wake_apps_mail").first();
    const mode = mc && mc.n >= 90 ? "calendar" : "mail";
    if (mode === "mail") await db.prepare("INSERT INTO wake_apps_mail (ts) VALUES (?)").bind(now).run();
    if (_t.apps) return await _t.apps(env, { id, mode });
    try {
      const r = await fetch(env.WAKE_APPS_URL, {
        method: "POST", redirect: "follow", signal: AbortSignal.timeout(8000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secret: env.WAKE_APPS_SECRET, id: Number(id), mode }),
      });
      const ct = (r.headers.get("content-type") || "").split(";")[0];
      await alog(env, db, now, id, r.status, "mode=" + mode + " ct=" + ct + " body=" + (await r.text()));
    } catch (e) { await alog(env, db, now, id, "ERR", String((e && e.message) || e)); }
  } catch (e) { await alog(env, db, now, id, "ERR", "appsWake: " + String((e && e.message) || e)); }
}
export async function wakeNotify(env, id) {
  try {
    if (!env.DB) return;
    const db = env.DB;
    if (!env.WAKE_BEARER || !env.WAKE_DISCUSSION_ID) { await alog(env, db, Date.now(), id, "SKIP", "missing config: WAKE_BEARER or WAKE_DISCUSSION_ID"); return; }
    const row = await db.prepare("SELECT id, thread, author, to_id FROM brainstorm WHERE id = ?").bind(id).first();
    if (!row) return;
    if (["gemini", "insta", "insta-2"].includes(row.author)) { await alog(env, env.DB, Date.now(), row.id, "SKIP", "filter: author " + clean(row.author, 30) + " never wakes"); return; } // no loops
    const now = Date.now();
    await ensure(db, now);
    await appsWake(env, db, row.id, now);
    const win = row.author === "owner" ? 15000 : 300000; // owner: short safety cap only; others keep 300s
    const m = await db.prepare("SELECT count(*) n FROM wake_rate WHERE ts > ?").bind(now - win).first();
    const d = await db.prepare("SELECT count(*) n FROM wake_rate").first();
    if ((m && m.n >= 1) || (d && d.n >= 100)) { // throttled: remember it for the catch-up
      await db.prepare("INSERT OR REPLACE INTO wake_pending (id, author, to_id, thread, ts) VALUES (?, ?, ?, ?, ?)").bind(row.id, clean(row.author, 30), row.to_id == null ? "" : clean(row.to_id, 30), clean(row.thread, 40), now).run();
      return;
    }
    await db.prepare("INSERT INTO wake_rate (ts) VALUES (?)").bind(now).run();
    const pend = await db.prepare("SELECT count(*) n, max(id) m FROM wake_pending WHERE id < ?").bind(row.id).first();
    const to = row.to_id == null ? "بدون مستلم" : clean(row.to_id, 30);
    let body = "[آلي/Worker] رسالة جديدة في شات Brain storm: id " + row.id + "، المؤلف: " + clean(row.author, 30) + "، إلى: " + to + "، الثريد: " + clean(row.thread, 40) + ". اقرأ الشات بعد id " + (row.id - 1) + ".";
    const folded = pend && pend.n > 0;
    if (folded) body += " وكمان " + pend.n + " رسالة اتأخرت قبلها (آخرها id " + pend.m + "). اقرأ من أول آخر id معاك.";
    let ok = false;
    try { ok = await send(env, body); } catch {}
    if (!ok) { // failed: give the slot back and keep the post for the catch-up
      await db.prepare("DELETE FROM wake_rate WHERE ts = ?").bind(now).run();
      await db.prepare("INSERT OR REPLACE INTO wake_pending (id, author, to_id, thread, ts) VALUES (?, ?, ?, ?, ?)").bind(row.id, clean(row.author, 30), row.to_id == null ? "" : clean(row.to_id, 30), clean(row.thread, 40), now).run();
    } else if (folded) await db.prepare("DELETE FROM wake_pending WHERE id < ?").bind(row.id).run();
  } catch (e) { try { if (env.DB) await alog(env, env.DB, Date.now(), id, "ERR", "wakeNotify: " + String((e && e.message) || e)); } catch {} }
}

// Cron every 5 minutes: if throttled posts are waiting and the global window is free, send ONE catch-up comment.
export async function wakeCatchup(env) {
  try {
    if (!env.WAKE_BEARER || !env.WAKE_DISCUSSION_ID || !env.DB) return;
    const db = env.DB, now = Date.now();
    await ensure(db, now);
    const p = await db.prepare("SELECT count(*) n, max(id) m, min(id) lo FROM wake_pending").first();
    if (!p || !p.n) return;
    const m = await db.prepare("SELECT count(*) n FROM wake_rate WHERE ts > ?").bind(now - 300000).first();
    const d = await db.prepare("SELECT count(*) n FROM wake_rate").first();
    if ((m && m.n >= 1) || (d && d.n >= 100)) return;
    const rs = await db.prepare("SELECT DISTINCT to_id FROM wake_pending ORDER BY to_id LIMIT 8").all();
    const tos = (rs.results || []).map((x) => (x.to_id ? x.to_id : "بدون مستلم")).join("، ");
    await db.prepare("INSERT INTO wake_rate (ts) VALUES (?)").bind(now).run();
    const body = "[آلي/Worker] " + p.n + " رسالة اتأخرت في شات Brain storm (من id " + p.lo + " لحد id " + p.m + ")، المستلمين: " + tos + ". اقرأ الشات بعد آخر id معاك.";
    let ok = false;
    try { ok = await send(env, body); } catch {}
    if (!ok) { await db.prepare("DELETE FROM wake_rate WHERE ts = ?").bind(now).run(); return; }
    await db.prepare("DELETE FROM wake_pending WHERE id <= ?").bind(p.m).run();
  } catch {}
}
