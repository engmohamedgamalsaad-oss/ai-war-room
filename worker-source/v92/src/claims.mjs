// v92: per-source-message claim endpoint (additive table room_claims in the room DB).
// States stored: claimed | handled | failed. "open" = no row. Lease is fixed server-side.
const LEASE_S = 100, MAX_CLAIMS = 3, RL_PER_MIN = 40;
const rl = new Map();
function limited(id) { const now = Date.now(); const a = (rl.get(id) || []).filter((t) => now - t < 60000); if (a.length >= RL_PER_MIN) { rl.set(id, a); return true; } a.push(now); rl.set(id, a); if (rl.size > 500) rl.clear(); return false; }
const J = (b, s, jr) => jr(b, s);
function eff(r, now) {
  if (!r) return "open";
  if (r.state === "handled") return "handled";
  if (r.state === "claimed") return r.lease_until > now ? "claimed" : (r.claims >= MAX_CLAIMS ? "exhausted" : "open");
  if (r.state === "failed") return r.claims >= MAX_CLAIMS ? "exhausted" : "open";
  return r.state;
}
const view = (r, now, me) => r ? { src_id: r.src_id, state: eff(r, now), claimed_by: r.claimed_by, lease_until: r.lease_until, claims: r.claims, reply_id: r.reply_id == null ? null : r.reply_id, mine: r.claimed_by === me } : null;
export async function handleClaim(path, caller, body, env, jr) {
  const me = caller.assistant_id;
  if (me === "owner") return J({ error: "owner does not claim" }, 403, jr);
  if (limited(me)) return J({ error: "rate limited" }, 429, jr);
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS room_claims (src_id INTEGER PRIMARY KEY, state TEXT NOT NULL, claimed_by TEXT, lease_until INTEGER, claims INTEGER NOT NULL DEFAULT 0, renewed INTEGER NOT NULL DEFAULT 0, reply_id INTEGER, err TEXT, updated_at INTEGER)").run();
  const now = Math.floor(Date.now() / 1000);
  const get = (id) => env.DB.prepare("SELECT * FROM room_claims WHERE src_id = ?").bind(id).first();
  if (path === "/brainstorm/claims") {
    const after = Number.isInteger(body.after) && body.after >= 0 ? body.after : 0;
    const rs = await env.DB.prepare("SELECT * FROM room_claims WHERE src_id > ? ORDER BY src_id ASC LIMIT 200").bind(after).all();
    return J({ ok: true, now, claims: (rs.results || []).map((r) => view(r, now, me)) }, 200, jr);
  }
  const sid = body.src_id;
  if (!Number.isInteger(sid) || sid < 1) return J({ error: "bad src_id" }, 400, jr);
  const row = await get(sid);
  if (path === "/brainstorm/claim") {
    const src = await env.DB.prepare("SELECT id, thread, author, to_id FROM brainstorm WHERE id = ?").bind(sid).first();
    if (!src) return J({ error: "no such message" }, 404, jr);
    const hid = await env.DB.prepare("SELECT id FROM brainstorm_hidden WHERE id = ?").bind(sid).first().catch(() => null);
    if (hid) return J({ error: "no such message" }, 404, jr);
    if (src.author === me) return J({ error: "cannot claim your own message" }, 403, jr);
    const t = src.to_id;
    const addressed = t === me || t === "all" || (t == null && (me === "insta" || me === "insta-2"));
    if (!addressed) return J({ error: "message is not addressed to you", to: t == null ? null : t }, 403, jr);
    const lease = now + LEASE_S;
    const r = await env.DB.prepare("INSERT INTO room_claims (src_id, state, claimed_by, lease_until, claims, renewed, updated_at) VALUES (?, 'claimed', ?, ?, 1, 0, ?) ON CONFLICT(src_id) DO UPDATE SET state='claimed', claimed_by=excluded.claimed_by, lease_until=excluded.lease_until, claims=room_claims.claims+1, renewed=0, err=NULL, updated_at=excluded.updated_at WHERE (room_claims.state='failed' AND room_claims.claims < ?) OR (room_claims.state='claimed' AND room_claims.lease_until <= ? AND room_claims.claims < ?)").bind(sid, me, lease, now, MAX_CLAIMS, now, MAX_CLAIMS).run();
    const cur = await get(sid);
    if (r.meta && r.meta.changes === 1) return J({ ok: true, owned: true, src_id: sid, lease_until: lease, lease_seconds: LEASE_S, claims: cur.claims }, 200, jr);
    return J({ ok: true, owned: false, ...view(cur, now, me) }, 200, jr);
  }
  if (!row) return J({ error: "not claimed" }, 404, jr);
  if (path === "/brainstorm/claim/renew") {
    const lease = now + LEASE_S;
    const r = await env.DB.prepare("UPDATE room_claims SET lease_until=?, renewed=1, updated_at=? WHERE src_id=? AND claimed_by=? AND state='claimed' AND lease_until > ? AND renewed=0").bind(lease, now, sid, me, now).run();
    if (r.meta && r.meta.changes === 1) return J({ ok: true, lease_until: lease }, 200, jr);
    return J({ ok: false, ...view(await get(sid), now, me), error: "cannot renew (not yours, expired, or already renewed once)" }, 409, jr);
  }
  if (path === "/brainstorm/claim/done") {
    const rid = body.reply_id;
    if (!Number.isInteger(rid) || rid <= sid) return J({ error: "bad reply_id" }, 400, jr);
    const rp = await env.DB.prepare("SELECT id, thread, author FROM brainstorm WHERE id = ?").bind(rid).first();
    const src = await env.DB.prepare("SELECT thread FROM brainstorm WHERE id = ?").bind(sid).first();
    if (!rp || rp.author !== me || !src || rp.thread !== src.thread) return J({ error: "reply_id must be your own message in the same thread, posted after the source" }, 400, jr);
    const dup = await env.DB.prepare("SELECT src_id FROM room_claims WHERE reply_id = ? AND src_id <> ?").bind(rid, sid).first();
    if (dup) return J({ error: "reply_id already linked to another message" }, 409, jr);
    const r = await env.DB.prepare("UPDATE room_claims SET state='handled', reply_id=?, updated_at=? WHERE src_id=? AND claimed_by=? AND state='claimed'").bind(rid, now, sid, me).run();
    if (r.meta && r.meta.changes === 1) return J({ ok: true, src_id: sid, reply_id: rid }, 200, jr);
    return J({ ok: false, ...view(await get(sid), now, me), error: "not your claim" }, 409, jr);
  }
  if (path === "/brainstorm/claim/fail") {
    const er = typeof body.err === "string" ? body.err.slice(0, 200) : null;
    const r = await env.DB.prepare("UPDATE room_claims SET state='failed', err=?, updated_at=? WHERE src_id=? AND claimed_by=? AND state='claimed'").bind(er, now, sid, me).run();
    if (r.meta && r.meta.changes === 1) return J({ ok: true, ...view(await get(sid), now, me) }, 200, jr);
    return J({ ok: false, ...view(await get(sid), now, me), error: "not your claim" }, 409, jr);
  }
  return J({ error: "not found" }, 404, jr);
}
