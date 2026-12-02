// Owner-only Web Push (RFC 8030 + RFC 8291 aes128gcm + RFC 8292 VAPID). Generic notification: no message content is ever sent.
// Endpoints/keys live only in D1 (push_subs). VAPID private key is the Worker secret VAPID_PRIVATE_KEY (JWK JSON); never logged or returned.
const enc = new TextEncoder();
const PUSH_SUB = "https://engmohamedgamalsaad-oss.github.io/ai-war-room/";
const PUSH_URL = "https://engmohamedgamalsaad-oss.github.io/ai-war-room/room/index.html#brain";
const TTL = 21600, MIN_GAP_MS = 45000, DAILY_CAP = 200, MAX_SUBS = 5;
export const GENERIC = { title: "Brain storm", body: "رسالة جديدة في الغرفة", url: PUSH_URL, tag: "room" };
export function b64u(buf) { let s = ""; for (const c of new Uint8Array(buf)) s += String.fromCharCode(c); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }
export function unb64u(s) { s = String(s).replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "="; return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); }
function cat(...a) { const n = a.reduce((x, y) => x + y.length, 0); const o = new Uint8Array(n); let p = 0; for (const y of a) { o.set(y, p); p += y.length; } return o; }
let _k = null;
async function vapidKey(env) {
  if (_k && _k.raw === env.VAPID_PRIVATE_KEY) return _k;
  const jwk = JSON.parse(env.VAPID_PRIVATE_KEY);
  const key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y, d: jwk.d, ext: true }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const pub = b64u(cat(new Uint8Array([4]), unb64u(jwk.x), unb64u(jwk.y)));
  _k = { raw: env.VAPID_PRIVATE_KEY, key, pub };
  return _k;
}
export async function publicKey(env) { try { return env.VAPID_PRIVATE_KEY ? (await vapidKey(env)).pub : null; } catch { return null; } }
export async function vapidAuth(env, endpoint) {
  const k = await vapidKey(env);
  const head = b64u(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claim = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: PUSH_SUB })));
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, k.key, enc.encode(head + "." + claim));
  return "vapid t=" + head + "." + claim + "." + b64u(sig) + ", k=" + k.pub;
}
async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, len * 8));
}
// opts.asKeyPair / opts.salt are for tests only.
export async function encryptPayload(p256dhB64, authB64, text, opts = {}) {
  const uaPub = unb64u(p256dhB64), auth = unb64u(authB64);
  const asKp = opts.asKeyPair || (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]));
  const asPub = new Uint8Array(await crypto.subtle.exportKey("raw", asKp.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, asKp.privateKey, 256));
  const salt = opts.salt || crypto.getRandomValues(new Uint8Array(16));
  const ikm = await hkdf(auth, secret, cat(enc.encode("WebPush: info\0"), uaPub, asPub), 32);
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const ck = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, ck, cat(enc.encode(text), new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 0x10, 0]), new Uint8Array([65]), asPub, ct);
}
const HOST_OK = (h) => h === "fcm.googleapis.com" || h.endsWith(".push.services.mozilla.com") || h === "updates.push.services.mozilla.com" || h.endsWith(".push.apple.com") || h.endsWith(".notify.windows.com");
export function validSub(s) {
  try {
    if (!s || typeof s !== "object" || typeof s.endpoint !== "string" || s.endpoint.length > 700) return null;
    const u = new URL(s.endpoint); if (u.protocol !== "https:" || !HOST_OK(u.hostname)) return null;
    const k = s.keys || {}; if (typeof k.p256dh !== "string" || typeof k.auth !== "string") return null;
    const pb = unb64u(k.p256dh), ab = unb64u(k.auth);
    if (pb.length !== 65 || pb[0] !== 4 || ab.length !== 16) return null;
    return { endpoint: s.endpoint, p256dh: k.p256dh, auth: k.auth };
  } catch { return null; }
}
async function ensure(db) {
  await db.prepare("CREATE TABLE IF NOT EXISTS push_subs (endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL, created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL, ua TEXT)").run();
  await db.prepare("CREATE TABLE IF NOT EXISTS push_state (k TEXT PRIMARY KEY, last_ms INTEGER NOT NULL, day TEXT, n INTEGER NOT NULL DEFAULT 0)").run();
}
const hostOf = (e) => { try { return new URL(e).hostname; } catch { return ""; } };
// Owner-only admin routes. Returns a plain object + status; caller wraps in a Response.
export async function pushAdmin(path, body, env, request) {
  const db = env.DB; await ensure(db); const now = Date.now();
  if (path === "/brainstorm/push/subscribe") {
    const s = validSub(body); if (!s) return [{ error: "invalid subscription" }, 400];
    const ex = await db.prepare("SELECT endpoint FROM push_subs WHERE endpoint = ?").bind(s.endpoint).first();
    if (!ex) { const c = await db.prepare("SELECT count(*) n FROM push_subs").first(); if (c && c.n >= MAX_SUBS) return [{ error: "subscription limit" }, 409]; }
    const ua = String(request.headers.get("User-Agent") || "").slice(0, 160);
    await db.prepare("INSERT INTO push_subs (endpoint, p256dh, auth, created_at, last_seen, ua) VALUES (?,?,?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET p256dh=excluded.p256dh, auth=excluded.auth, last_seen=excluded.last_seen, ua=excluded.ua").bind(s.endpoint, s.p256dh, s.auth, now, now, ua).run();
    return [{ ok: true }, 200];
  }
  if (path === "/brainstorm/push/unsubscribe") {
    if (!body || typeof body.endpoint !== "string") return [{ error: "invalid body" }, 400];
    await db.prepare("DELETE FROM push_subs WHERE endpoint = ?").bind(body.endpoint).run();
    return [{ ok: true }, 200];
  }
  if (path === "/brainstorm/push/list") {
    const r = await db.prepare("SELECT endpoint, created_at, last_seen, ua FROM push_subs ORDER BY created_at ASC LIMIT 20").all();
    return [{ subscriptions: (r.results || []).map((x) => ({ host: hostOf(x.endpoint), created_at: x.created_at, last_seen: x.last_seen, ua: x.ua })) }, 200];
  }
  return [{ error: "not found" }, 404];
}
// Fan-out after a new room message. Never throws. Storm cap: >= MIN_GAP_MS between sends, DAILY_CAP per UTC day, Topic "room" + TTL so the push service collapses.
export async function pushNotify(env, id) {
  try {
    if (!env.VAPID_PRIVATE_KEY || !env.DB) return;
    const db = env.DB;
    const row = await db.prepare("SELECT id, author FROM brainstorm WHERE id = ?").bind(id).first();
    if (!row || row.author === "owner") return;
    const subs = (await db.prepare("SELECT endpoint, p256dh, auth FROM push_subs LIMIT 5").all()).results || [];
    if (!subs.length) return;
    const now = Date.now(), day = new Date(now).toISOString().slice(0, 10);
    await db.prepare("INSERT OR IGNORE INTO push_state (k, last_ms, day, n) VALUES ('room', 0, ?, 0)").bind(day).run();
    await db.prepare("UPDATE push_state SET day = ?, n = 0 WHERE k = 'room' AND day != ?").bind(day, day).run();
    const g = await db.prepare("UPDATE push_state SET last_ms = ?, n = n + 1 WHERE k = 'room' AND last_ms <= ? AND n < ?").bind(now, now - MIN_GAP_MS, DAILY_CAP).run();
    if (!g.meta || !g.meta.changes) return;
    const payload = JSON.stringify(GENERIC);
    for (const s of subs) {
      try {
        const body = await encryptPayload(s.p256dh, s.auth, payload);
        const res = await fetch(s.endpoint, { method: "POST", headers: { Authorization: await vapidAuth(env, s.endpoint), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: String(TTL), Urgency: "normal", Topic: "room" }, body });
        if (res.status === 404 || res.status === 410) await db.prepare("DELETE FROM push_subs WHERE endpoint = ?").bind(s.endpoint).run();
        else if (res.status >= 200 && res.status < 300) await db.prepare("UPDATE push_subs SET last_seen = ? WHERE endpoint = ?").bind(now, s.endpoint).run();
      } catch {}
    }
  } catch {}
}
