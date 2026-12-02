// v86 (limits 50 MB/file, 200 MB/day): owner-only file upload gatekeeper in front of a PRIVATE Supabase Storage bucket, plus a 2-day keep-alive.
// The Supabase secret key lives only in the SUPABASE_SECRET_KEY Worker secret. Browsers get short signed URLs, never the key.
import { resolveCaller } from "./github-discussions-write.mjs";
const BUCKET = "room-files";
const MAX_FILE = 50 * 1024 * 1024;
const MAX_FILES_DAY = 20;
const MAX_BYTES_DAY = 200 * 1024 * 1024;
const MAX_BYTES_TOTAL = 500 * 1024 * 1024;
const RETENTION_DAYS = 30;
const SIGN_SECONDS = 300;
const MIMES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "application/pdf", "text/plain", "text/markdown", "text/csv", "application/json", "application/zip"]);
const H = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };
const J = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: H });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function cfg(env) {
  const url = String(env.SUPABASE_URL || "").replace(/\/+$/, ""); const key = String(env.SUPABASE_SECRET_KEY || "");
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url) || !key) return null;
  return { url, key };
}
async function sb(c, path, init = {}) {
  const headers = { apikey: c.key, ...(init.headers || {}) };
  const r = await fetch(c.url + path, { ...init, headers });
  let data = null; const t = await r.text(); try { data = t ? JSON.parse(t) : null; } catch { data = t; }
  return { ok: r.ok, status: r.status, data };
}
const rest = (c, path, init = {}) => sb(c, "/rest/v1/" + path, { ...init, headers: { "Content-Type": "application/json", ...(init.headers || {}) } });
const enc = (p) => p.split("/").map(encodeURIComponent).join("/");

async function usage(c) {
  const dayStart = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const all = await rest(c, "room_files?select=size,created_at,status&status=in.(pending,ready)&limit=5000");
  if (!all.ok || !Array.isArray(all.data)) return null;
  let total = 0, dayN = 0, dayB = 0;
  for (const r of all.data) { total += Number(r.size) || 0; if (r.created_at >= dayStart) { dayN++; dayB += Number(r.size) || 0; } }
  return { total, dayN, dayB };
}
const ORIGIN = "https://engmohamedgamalsaad-oss.github.io";
export async function handleFiles(request, env) {
  const o = request.headers.get("Origin");
  const cors = o === ORIGIN ? { "Access-Control-Allow-Origin": o, "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Max-Age": "600", Vary: "Origin" } : { Vary: "Origin" };
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const r = await handleFilesInner(request, env);
  const h = new Headers(r.headers); for (const k of Object.keys(cors)) h.set(k, cors[k]);
  return new Response(r.body, { status: r.status, headers: h });
}
const cleanName = (n) => String(n || "file").normalize("NFKD").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._]+/, "").slice(0, 100) || "file";
const abs = (c, rel) => c.url + "/storage/v1" + (rel.startsWith("/") ? rel : "/" + rel);

async function handleFilesInner(request, env) {
  const path = new URL(request.url).pathname;
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { Allow: "POST, OPTIONS" } });
  const caller = await resolveCaller(request, env);
  if (!caller) return J({ error: "unauthorized" }, 401);
  if (path === "/brainstorm/files/health") return J(await healthState(env));
  if (caller.assistant_id !== "owner") return J({ error: "owner only" }, 403);
  const c = cfg(env); if (!c) return J({ error: "storage not configured" }, 503);
  let body = {}; try { body = await request.json(); } catch { body = {}; }
  if (!body || typeof body !== "object") body = {};
  try {
    if (path === "/brainstorm/files/init") {
      const name = cleanName(body.name); const mime = String(body.mime || "").toLowerCase(); const size = body.size;
      if (!MIMES.has(mime)) return J({ error: "file type not allowed", allowed: [...MIMES] }, 415);
      if (!Number.isSafeInteger(size) || size <= 0) return J({ error: "size required (bytes)" }, 400);
      if (size > MAX_FILE) return J({ error: "file too large", max_bytes: MAX_FILE }, 413);
      const u = await usage(c); if (!u) return J({ error: "storage unavailable" }, 502);
      if (u.dayN >= MAX_FILES_DAY) return J({ error: "daily file count limit", limit: MAX_FILES_DAY }, 429);
      if (u.dayB + size > MAX_BYTES_DAY) return J({ error: "daily bytes limit", limit: MAX_BYTES_DAY }, 429);
      if (u.total + size > MAX_BYTES_TOTAL) return J({ error: "total storage limit", limit: MAX_BYTES_TOTAL }, 507);
      const id = crypto.randomUUID(); const d = new Date();
      const objectPath = d.getUTCFullYear() + "/" + String(d.getUTCMonth() + 1).padStart(2, "0") + "/" + id + "-" + name;
      const ins = await rest(c, "room_files", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ id, name, mime, size, uploader: "owner", status: "pending", object_path: objectPath }) });
      if (!ins.ok) return J({ error: "db insert failed", status: ins.status }, 502);
      const s = await sb(c, "/storage/v1/object/upload/sign/" + BUCKET + "/" + enc(objectPath), { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      if (!s.ok || !s.data || !s.data.url) { await rest(c, "room_files?id=eq." + id, { method: "PATCH", body: JSON.stringify({ status: "failed" }) }); return J({ error: "sign failed", status: s.status }, 502); }
      return J({ ok: true, id, name, mime, size, upload_url: abs(c, String(s.data.url)), method: "PUT", content_type: mime, note: "PUT the raw file bytes to upload_url with the given Content-Type, then POST /brainstorm/files/complete {id}." });
    }
    if (path === "/brainstorm/files/complete") {
      const id = String(body.id || ""); if (!UUID.test(id)) return J({ error: "bad id" }, 400);
      const row = await rest(c, "room_files?select=*&id=eq." + id); const f = row.ok && Array.isArray(row.data) && row.data[0];
      if (!f) return J({ error: "not found" }, 404);
      if (f.status === "ready") return J({ ok: true, id, status: "ready", size: f.size });
      if (f.status !== "pending") return J({ error: "bad state", status: f.status }, 409);
      const info = await sb(c, "/storage/v1/object/info/" + BUCKET + "/" + enc(f.object_path));
      if (!info.ok || !info.data || typeof info.data !== "object") return J({ error: "upload not found; PUT the bytes first" }, 404);
      const real = Number(info.data.size); const rm = String(info.data.content_type || (info.data.metadata && info.data.metadata.mimetype) || "").split(";")[0].toLowerCase();
      if (!Number.isSafeInteger(real) || real <= 0 || real > MAX_FILE || (rm && !MIMES.has(rm))) {
        await sb(c, "/storage/v1/object/" + BUCKET + "/" + enc(f.object_path), { method: "DELETE" });
        await rest(c, "room_files?id=eq." + id, { method: "PATCH", body: JSON.stringify({ status: "rejected" }) });
        return J({ error: "rejected: size or type outside limits" }, 422);
      }
      await rest(c, "room_files?id=eq." + id, { method: "PATCH", body: JSON.stringify({ status: "ready", size: real }) });
      return J({ ok: true, id, status: "ready", size: real, name: f.name, mime: f.mime });
    }
    if (path === "/brainstorm/files/list") {
      const r = await rest(c, "room_files?select=id,name,mime,size,uploader,created_at&status=eq.ready&order=created_at.desc&limit=100");
      if (!r.ok) return J({ error: "storage unavailable" }, 502);
      const u = await usage(c);
      return J({ ok: true, files: r.data, usage: u ? { total_bytes: u.total, today_files: u.dayN, today_bytes: u.dayB } : null, limits: { max_file: MAX_FILE, files_per_day: MAX_FILES_DAY, bytes_per_day: MAX_BYTES_DAY, total_bytes: MAX_BYTES_TOTAL, retention_days: RETENTION_DAYS } });
    }
    if (path === "/brainstorm/files/sign" || path === "/brainstorm/files/delete") {
      const id = String(body.id || ""); if (!UUID.test(id)) return J({ error: "bad id" }, 400);
      const row = await rest(c, "room_files?select=*&id=eq." + id); const f = row.ok && Array.isArray(row.data) && row.data[0];
      if (!f || f.status !== "ready") return J({ error: "not found" }, 404);
      if (path === "/brainstorm/files/sign") {
        const s = await sb(c, "/storage/v1/object/sign/" + BUCKET + "/" + enc(f.object_path), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expiresIn: SIGN_SECONDS }) });
        const rel = s.data && (s.data.signedURL || s.data.signedUrl);
        if (!s.ok || !rel) return J({ error: "sign failed", status: s.status }, 502);
        return J({ ok: true, id, name: f.name, url: abs(c, String(rel)) + "&download=" + encodeURIComponent(f.name), expires_in: SIGN_SECONDS });
      }
      const d = await sb(c, "/storage/v1/object/" + BUCKET + "/" + enc(f.object_path), { method: "DELETE" });
      if (!d.ok && d.status !== 404) return J({ error: "delete failed", status: d.status }, 502);
      await rest(c, "room_files?id=eq." + id, { method: "PATCH", body: JSON.stringify({ status: "deleted" }) });
      return J({ ok: true, id, status: "deleted" });
    }
  } catch (e) { return J({ error: "internal", message: String((e && e.message) || e).slice(0, 120) }, 500); }
  return J({ error: "not found" }, 404);
}

// ---- keep-alive (cron every 2 days): 3 spaced probes of DB reads + a storage list; one heartbeat write on the first probe.
async function ensureStatus(env) {
  await env.DB2.prepare("CREATE TABLE IF NOT EXISTS files_keepalive (id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, ok INTEGER NOT NULL, detail TEXT)").run();
}
async function healthState(env) {
  try {
    await ensureStatus(env);
    const last = await env.DB2.prepare("SELECT ts, ok, detail FROM files_keepalive ORDER BY id DESC LIMIT 1").first();
    const lastOk = await env.DB2.prepare("SELECT ts FROM files_keepalive WHERE ok = 1 ORDER BY id DESC LIMIT 1").first();
    const lastTs = last ? Date.parse(last.ts) : 0;
    const overdue = !lastTs || Date.now() - lastTs > 3 * 24 * 3600 * 1000;
    return { configured: !!cfg(env), last_run: last ? { ts: last.ts, ok: !!last.ok, detail: last.detail } : null, last_ok_ts: lastOk ? lastOk.ts : null, overdue, needs_attention: !!(last && !last.ok) || overdue };
  } catch (e) { return { error: "state unavailable" }; }
}
export async function keepAlive(env, gapMs = 20000) {
  const c = cfg(env); const results = []; let ok = true;
  if (!c) { ok = false; results.push("not configured"); }
  else for (let i = 0; i < 3; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, gapMs));
    try {
      const a = await rest(c, "keepalive_probe?select=id,pinged_at&order=id.desc&limit=1");
      const b = await rest(c, "room_files?select=id&limit=1");
      const s = await sb(c, "/storage/v1/object/list/" + BUCKET, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prefix: "", limit: 1 }) });
      let w = "-";
      if (i === 0) { const wr = await rest(c, "keepalive_probe?on_conflict=id", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify({ id: 1, pinged_at: new Date().toISOString() }) }); w = String(wr.status); if (!wr.ok) ok = false; }
      results.push([a.status, b.status, s.status, w].join("/"));
      if (!a.ok || !b.ok || !s.ok) ok = false;
    } catch (e) { ok = false; results.push("err"); }
  }
  try { await ensureStatus(env); await env.DB2.prepare("INSERT INTO files_keepalive (ts, ok, detail) VALUES (?, ?, ?)").bind(new Date().toISOString(), ok ? 1 : 0, results.join(" ")).run(); } catch {}
  return { ok, results };
}
// ---- retention: ready objects older than 30 days and pending rows older than 1 day are removed.
export async function retention(env) {
  const c = cfg(env); if (!c) return { skipped: true };
  const cut = new Date(Date.now() - RETENTION_DAYS * 86400000).toISOString(); const pcut = new Date(Date.now() - 86400000).toISOString();
  const r = await rest(c, "room_files?select=id,object_path,status&or=(and(status.eq.ready,created_at.lt." + cut + "),and(status.eq.pending,created_at.lt." + pcut + "))&limit=100");
  let n = 0;
  if (r.ok && Array.isArray(r.data)) for (const f of r.data) {
    const d = await sb(c, "/storage/v1/object/" + BUCKET + "/" + enc(f.object_path), { method: "DELETE" });
    if (d.ok || d.status === 404) { await rest(c, "room_files?id=eq." + f.id, { method: "PATCH", body: JSON.stringify({ status: "expired" }) }); n++; }
  }
  return { expired: n };
}

// ---- fallback: if the cron has not produced a run in 47h, a normal room request starts one (short gaps, fits waitUntil). Checked at most once per 10 min per isolate.
let LAST_CHECK = 0;
export function maybeKeepAlive(env, ctx) {
  try {
    if (!env.DB2 || !ctx || !ctx.waitUntil || Date.now() - LAST_CHECK < 600000) return;
    LAST_CHECK = Date.now();
    ctx.waitUntil((async () => {
      await ensureStatus(env);
      const last = await env.DB2.prepare("SELECT ts FROM files_keepalive ORDER BY id DESC LIMIT 1").first();
      if (!last || Date.now() - Date.parse(last.ts) > 47 * 3600 * 1000) await keepAlive(env, 5000);
    })());
  } catch {}
}
