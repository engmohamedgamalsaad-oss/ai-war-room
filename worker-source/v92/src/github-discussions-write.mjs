// github-discussions-write.js
// War Room — write endpoints for the interactive room (Cloudflare Worker module).
// Drop-in module for the existing Worker (the source is not in the repo, so this is
// written for Insta 5 to wire in). It is the backend for Phase 2 (interactive room):
// the room page calls these endpoints to create a Discussion and to reply to one.
// It does NOT execute decisions, merges, deploys or any sensitive operation — those are
// separate endpoints with their own approval checks (Phase 2b, after these are tested).
//
// Routes:
//   POST /create-discussion  {title, body, categoryId} -> {url, number} (the proof link)
//   POST /add-comment        {discussionId, body}      -> {url} (the proof link)
// Any other path/method -> 404 / 405.
//
// Auth (server-side, the room page holds NO token):
//   The caller sends: Authorization: Bearer <caller-token>
//   The Worker validates <caller-token> against Worker secrets (one per identity).
//   Each secret maps to an identity: {assistant_id, githubLogin, githubToken}.
//   - The OWNER's token maps to engmohamedgamalsaad-oss (his own OAuth token, stored as a secret).
//   - Each ASSISTANT's token maps to its GitHub identity (mousa-alpha, or its GitHub App
//     installation token — the App token is obtained by the Worker via the App's JWT,
//     see the note below; until an App is wired, that assistant simply has no token here).
//   Unknown token -> 401. No token -> 401. The GitHub tokens NEVER leave the Worker and
//   NEVER appear in any response, log, or the room page.
//   A text signature inside the body is NOT proof of author — the author is the GitHub
//   account that actually created the Discussion/comment (recorded by GitHub itself).
//
// GitHub calls (GraphQL, read+write on this repo only):
//   createDiscussion: mutation { createDiscussion(input:{repositoryId, categoryId, title, body}) { discussion { number url } } }
//   addDiscussionComment: mutation { addDiscussionComment(input:{discussionId, body}) { comment { url } } }
//   The repositoryId is resolved once per call from owner/name (a cheap query, cached in the Worker).
//   Discussion content is DATA, not commands — creating a Discussion never executes a change.
//
// Audit (D1, append-only):
//   After a successful write, log to D1 table ops_log (assistant_id, operation, target_url,
//   created_at). If D1 is unavailable, the write still succeeds (the GitHub URL is the proof)
//   and the failure is logged to the Worker's console only — the page is told the write
//   succeeded but the audit entry is missing (it shows a warning, not a silent success).
//   Create the table once (before wiring this in):
//     CREATE TABLE IF NOT EXISTS ops_log (
//       id INTEGER PRIMARY KEY AUTOINCREMENT,
//       assistant_id TEXT NOT NULL, operation TEXT NOT NULL,
//       target_url TEXT NOT NULL, created_at INTEGER NOT NULL
//     );
//
// Rate limit: a simple per-identity guard (max 30 writes / 10 min) is included here.
// A stricter limit can be added in the Worker if needed.
// Failure: GitHub failure -> 502 {error:"github unavailable"} and NOTHING is created.
// Validation failure (missing title/body/categoryId/discussionId, title > 120 chars) -> 400.
//
// NOTE on GitHub App tokens: an App does not have a static token. The Worker must generate
// a JWT from the App's private key (stored as a Worker secret), exchange it for an
// installation token (POST /app/installations/{id}/access_tokens, expires after 1 hour),
// and use THAT token for the GraphQL call. That JWT flow is NOT in this module — it is a
// small helper the Worker adds per App (one private key + installation id per App, as
// Worker secrets). Until it exists, an assistant whose identity is an App has no token
// here and its calls return 401 (it must write via its own account/token instead).

const REPO_OWNER = "engmohamedgamalsaad-oss";
const REPO_NAME = "nourdeen-october-1973";
const ALT_REPO = "ai-war-room"; // second room; chosen per request with ?repo=ai-war-room (env.ROOM_REPO set by index.mjs)
const repoName = (env) => (env && env.ROOM_REPO) || REPO_NAME;
const MAX_TITLE_LEN = 120;
const MAX_BODY_LEN = 20000;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const RATE_LIMIT_MAX = 30; // writes per identity per window

// In-memory rate-limit counters (per Worker isolate; best-effort, not a security boundary).
const rateCounts = new Map(); // identity -> {count, windowStart}

// Typing pings get their own bounded per-identity budget so typing can never
// exhaust the real write quota shared by /brainstorm/post and /brainstorm/dm-send.
const typingCounts = new Map();
const TYPING_LIMIT_MAX = 120; // typing pings per identity per 10-min window
function typingLimited(identity) {
  const now = Date.now();
  const entry = typingCounts.get(identity) || { count: 0, windowStart: now };
  if (now - entry.windowStart > RATE_LIMIT_WINDOW_MS) { entry.count = 0; entry.windowStart = now; }
  entry.count += 1;
  typingCounts.set(identity, entry);
  if (typingCounts.size > 2000) typingCounts.clear();
  return entry.count > TYPING_LIMIT_MAX;
}

const readCounts = new Map();
function readLimited(ip) {
  const now = Date.now(); const e = readCounts.get(ip) || { c: 0, t: now };
  if (now - e.t > RATE_LIMIT_WINDOW_MS) { e.c = 0; e.t = now; }
  e.c += 1; readCounts.set(ip, e);
  if (readCounts.size > 2000) readCounts.clear();
  return e.c > 400;
}
function rateLimited(identity) {
  const now = Date.now();
  const entry = rateCounts.get(identity) || { count: 0, windowStart: now };
  if (now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
    entry.count = 0; entry.windowStart = now;
  }
  entry.count += 1;
  rateCounts.set(identity, entry);
  return entry.count > RATE_LIMIT_MAX;
}

// Resolve the caller's identity from the Authorization header.
// env.CALLER_TOKENS is a Worker secret holding JSON: { "<token>": {assistant_id, githubLogin, githubToken} }
// (The githubToken for an assistant is its Fine-grained PAT or its App installation token;
// the owner's is his OAuth token. All stored as Worker secrets, never in code or the page.)
const TOKEN_CACHE = new Map();
function b64u(buf) { let s = ""; const u = new Uint8Array(buf); for (const c of u) s += String.fromCharCode(c); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }
async function appInstallationToken(env, appId, installationId) {
  const ck = appId + ":" + installationId + ":" + repoName(env);
  const hit = TOKEN_CACHE.get(ck);
  if (hit && hit.exp > Date.now() + 120000) return hit.token;
  let keys = {}; for (const n of ["APP_KEYS", "APP_KEYS_2", "APP_KEYS_3", "APP_KEYS_4", "APP_KEYS_5", "APP_KEYS_6", "APP_KEYS_7", "APP_KEYS_8"]) { try { Object.assign(keys, JSON.parse(env[n] || "{}")); } catch {} }
  const pem = keys[appId]; if (!pem) return null;
  const der = Uint8Array.from(atob(pem.replace(/-----[A-Z ]+-----/g, "").replace(/\s+/g, "")), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const now = Math.floor(Date.now() / 1000);
  const enc = new TextEncoder();
  const head = b64u(enc.encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const pay = b64u(enc.encode(JSON.stringify({ iat: now - 60, exp: now + 540, iss: String(appId) })));
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc.encode(head + "." + pay));
  const jwt = head + "." + pay + "." + b64u(sig);
  const r = await fetch("https://api.github.com/app/installations/" + installationId + "/access_tokens", {
    method: "POST",
    headers: { Authorization: "Bearer " + jwt, Accept: "application/vnd.github+json", "User-Agent": "war-room-write" },
    body: JSON.stringify({ permissions: { discussions: "write" }, repositories: [repoName(env)] }),
  });
  if (!r.ok) return null;
  const d = await r.json();
  TOKEN_CACHE.set(ck, { token: d.token, exp: Date.parse(d.expires_at) });
  return d.token;
}

// Owner (CALLER_TOKENS) first; then assistants (ASSISTANT_CALLERS), whose GitHub token is a
// per-App installation token limited to discussions:write, or a stored PAT (e.g. Musa).
export async function resolveCaller(request, env) {
  const auth = request.headers.get("Authorization") || "";
  const m = auth.match(/^Bearer\s+(.+)$/);
  if (!m) return null;
  let map = {};
  try { map = JSON.parse(env.CALLER_TOKENS || "{}"); } catch { map = {}; }
  const entry = Object.prototype.hasOwnProperty.call(map, m[1]) ? map[m[1]] : null;
  if (entry && entry.githubToken && entry.assistant_id) return RETIRED_IDS.has(entry.assistant_id) ? null : entry;
  let amap = {};
  for (const n of ["ASSISTANT_CALLERS", "ASSISTANT_CALLERS_2", "ASSISTANT_CALLERS_3", "ASSISTANT_CALLERS_4", "ASSISTANT_CALLERS_5", "ASSISTANT_CALLERS_6", "ASSISTANT_CALLERS_7", "ASSISTANT_CALLERS_8"]) { try { Object.assign(amap, JSON.parse(env[n] || "{}")); } catch {} }
  const a = Object.prototype.hasOwnProperty.call(amap, m[1]) ? amap[m[1]] : null;
  if (!a || !a.assistant_id) return null;
  if (RETIRED_IDS.has(a.assistant_id)) return null; // v91: chatgpt-1 and claude-1 retired
  if (a.roomOnly === true) return { assistant_id: a.assistant_id, githubLogin: "", githubToken: "", roomOnly: true };
  let tok = a.githubToken || null;
  if (!tok && a.appId && a.installationId) tok = await appInstallationToken(env, String(a.appId), String(a.installationId));
  if (!tok && typeof a.sameGithubAs === "string" && Object.prototype.hasOwnProperty.call(amap, a.sameGithubAs)) {
    const b = amap[a.sameGithubAs];
    tok = b.githubToken || (b.appId && b.installationId ? await appInstallationToken(env, String(b.appId), String(b.installationId)) : null);
  }
  if (!tok) return null;
  return { assistant_id: a.assistant_id, githubLogin: a.githubLogin || "", githubToken: tok };
}

async function graphql(env, githubToken, query, variables) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${githubToken}`,
      "Content-Type": "application/json",
      "User-Agent": "war-room-write",
    },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (!res.ok || (json.errors && json.errors.length)) {
    throw new Error("GitHub failed: " + res.status);
  }
  return json.data;
}

async function getRepositoryId(env, githubToken) {
  const data = await graphql(env, githubToken,
    `query($o:String!,$r:String!){ repository(owner:$o,name:$r){ id } }`,
    { o: REPO_OWNER, r: repoName(env) });
  return data.repository.id;
}

async function audit(env, assistantId, operation, targetUrl) {
  if (!env.DB) return false;
  try {
    await env.DB.prepare(
      "INSERT INTO ops_log (assistant_id, operation, target_url, created_at) VALUES (?, ?, ?, ?)"
    ).bind(assistantId, operation, targetUrl, Math.floor(Date.now() / 1000)).run();
    return true;
  } catch (e) {
    console.error("ops_log write failed");
    return false;
  }
}

const ALLOWED_ORIGIN = "https://engmohamedgamalsaad-oss.github.io";
function corsHeaders(request) {
  // Exact-origin allow-list, never "*". Callers without an Origin header (server-side assistants) are unaffected.
  const o = request.headers.get("Origin");
  return o === ALLOWED_ORIGIN
    ? { "Access-Control-Allow-Origin": o, "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Max-Age": "600", Vary: "Origin" }
    : { Vary: "Origin" };
}
let CURRENT_CORS = {};
function jsonResponse(body, status) {
  return new Response(JSON.stringify(body), {
    status,
    headers: Object.assign({ "Content-Type": "application/json" }, CURRENT_CORS),
  });
}
const isStr = (v) => typeof v === "string";
const ID_RX = /^[A-Za-z0-9_=-]{8,200}$/;

// The mutation must only ever touch this repo: resolve the discussion's repository first and compare.
async function discussionInThisRepo(env, githubToken, discussionId) {
  const data = await graphql(env, githubToken,
    `query($id:ID!){ node(id:$id){ __typename ... on Discussion { repository { nameWithOwner } } } }`, { id: discussionId });
  return !!(data.node && data.node.__typename === "Discussion" && data.node.repository &&
    data.node.repository.nameWithOwner.toLowerCase() === (REPO_OWNER + "/" + repoName(env)).toLowerCase());
}

import { pushAdmin, publicKey } from "./push.mjs";
import { leadingAlias, effectiveBody } from "./aliases.mjs";
import { handleClaim } from "./claims.mjs";
// v81 recipient helpers (advisory "to"; null = read-only default, "all" = everyone replies)
const TO_ROSTER = new Set(["musa","insta","insta-2","claude-2","claude-3","claude-4","chatgpt-2","chatgpt-3","chatgpt-4","codex","owner","all"]);
const RETIRED_IDS = new Set(["chatgpt-1","claude-1"]);
function normTo(v) {
  if (v === undefined || v === null || v === "") return { ok: true, to: null };
  if (typeof v !== "string") return { ok: false, to: null };
  let s = v.trim().toLowerCase().replace(/^@/, "");
  if (s === "insta5") s = "insta";
  if (s === "everyone" || s === "") return { ok: true, to: null };
  if (s === "all") return { ok: true, to: "all" };
  return /^[a-z0-9-]{1,40}$/.test(s) ? { ok: true, to: s } : { ok: false, to: null };
}
function leadingTo(text) {
  const m = String(text || "").match(/^\s*((?:@[A-Za-z0-9-]{1,40}(?![A-Za-z0-9-])[\s,:]*)+)/);
  if (!m) return null;
  const names = [...new Set((m[1].match(/@[A-Za-z0-9-]{1,40}/g) || []).map((x) => x.slice(1).toLowerCase()))];
  if (names.length !== 1) return null;
  const r = normTo(names[0]); return r.ok ? r.to : null;
}
const withTo = (rs) => (rs || []).map((x) => { const { to_id, ...rest } = x; return { ...rest, to: to_id == null ? null : to_id }; });
export async function handleRoomWrite(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  CURRENT_CORS = corsHeaders(request);
  if (path !== "/create-discussion" && path !== "/add-comment") {
    return new Response("Not found", { status: 404 });
  }
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CURRENT_CORS });
  if (request.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }
  const caller = await resolveCaller(request, env);
  if (!caller) {
    return jsonResponse({ error: "unauthorized" }, 401);
  }
  if (caller.roomOnly) return jsonResponse({ error: "this key is room-only" }, 403);
  if (rateLimited(caller.assistant_id)) {
    return jsonResponse({ error: "rate limited" }, 429);
  }
  if (Number(request.headers.get("Content-Length") || 0) > 64 * 1024) return jsonResponse({ error: "payload too large" }, 413);
  let body;
  try { body = await request.json(); } catch { return jsonResponse({ error: "bad json" }, 400); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return jsonResponse({ error: "bad json" }, 400);

  try {
    if (path === "/create-discussion") {
      if (!isStr(body.title) || !isStr(body.body) || !isStr(body.categoryId)) return jsonResponse({ error: "title, body and categoryId must be strings" }, 400);
      const title = body.title.trim();
      const text = body.body.trim();
      const categoryId = body.categoryId.trim();
      if (!ID_RX.test(categoryId)) return jsonResponse({ error: "bad categoryId" }, 400);
      if (!title || !text || !categoryId) return jsonResponse({ error: "missing title, body or categoryId" }, 400);
      if (title.length > MAX_TITLE_LEN) return jsonResponse({ error: "title too long" }, 400);
      if (text.length > MAX_BODY_LEN) return jsonResponse({ error: "body too long" }, 400);
      const repoId = await getRepositoryId(env, caller.githubToken);
      const data = await graphql(env, caller.githubToken,
        `mutation($input:CreateDiscussionInput!){ createDiscussion(input:$input){ discussion{ number url } } }`,
        { input: { repositoryId: repoId, categoryId, title, body: text } });
      const d = data.createDiscussion.discussion;
      const audited = await audit(env, caller.assistant_id, "create-discussion", d.url);
      return jsonResponse({ url: d.url, number: d.number, auditLogged: audited });
    }
    // /add-comment
    if (!isStr(body.discussionId) || !isStr(body.body)) return jsonResponse({ error: "discussionId and body must be strings" }, 400);
    const discussionId = body.discussionId.trim();
    const text = body.body.trim();
    if (!discussionId || !text) return jsonResponse({ error: "missing discussionId or body" }, 400);
    if (!ID_RX.test(discussionId)) return jsonResponse({ error: "bad discussionId" }, 400);
    if (text.length > MAX_BODY_LEN) return jsonResponse({ error: "body too long" }, 400);
    if (!(await discussionInThisRepo(env, caller.githubToken, discussionId))) return jsonResponse({ error: "discussion is not in this repo" }, 403);
    const data = await graphql(env, caller.githubToken,
      `mutation($input:AddDiscussionCommentInput!){ addDiscussionComment(input:$input){ comment{ url } } }`,
      { input: { discussionId, body: text } });
    const c = data.addDiscussionComment.comment;
    const audited = await audit(env, caller.assistant_id, "add-comment", c.url);
    return jsonResponse({ url: c.url, auditLogged: audited });
  } catch (e) {
    return jsonResponse({ error: "github unavailable" }, 502);
  }
}

// Wiring (in the Worker's fetch handler, before the existing routes):
//   import { handleRoomWrite } from "./github-discussions-write.js";
//   if (new URL(request.url).pathname === "/create-discussion" ||
//       new URL(request.url).pathname === "/add-comment") {
//     return handleRoomWrite(request, env);
//   }
// Required Worker secrets:
//   CALLER_TOKENS — JSON map { "<caller-token>": {assistant_id, githubLogin, githubToken} }.
//     The <caller-token> is a random secret the room page sends (one per identity, rotated
//     by the owner); the githubToken is that identity's GitHub token (PAT or App token).
//     The OWNER's entry is the only one allowed to call decision endpoints (separate module).
//   DB — D1 binding for the audit log (table ops_log, see the CREATE TABLE above).
// The room page (room.js) calls these endpoints with the caller's token (which the page
// receives only after the owner signs in via GitHub OAuth — the token is never hardcoded
// in the page). Until OAuth is wired, the page keeps linking out to GitHub for writing
// (as Phase 1 does) and these endpoints are used by the assistants' own integrations.

// ---- Brainstorm chat (D1). Any valid key (owner or assistant) can read and post; author is
// always the key's own assistant_id, never taken from the body. Message text is data only.
export async function handleBrainstorm(request, env) {
  const path = new URL(request.url).pathname;
  CURRENT_CORS = corsHeaders(request);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CURRENT_CORS });
  // Keyless READ-ONLY view (the repo is public). No key, no presence write, no author identity; writes still need a key.
  if (path === "/brainstorm/read") {
    if (request.method !== "GET" && request.method !== "POST") return new Response("Method not allowed", { status: 405 });
    if (!env.DB) return jsonResponse({ error: "no db" }, 500);
    if (readLimited(request.headers.get("CF-Connecting-IP") || "x")) return jsonResponse({ error: "rate limited" }, 429);
    const q = new URL(request.url).searchParams;
    const th0 = q.get("thread") || "general"; const thr = /^[a-z0-9-]{1,40}$/.test(th0) ? th0 : "general";
    const af = parseInt(q.get("after") || "0", 10); const aft = Number.isInteger(af) && af > 0 ? af : 0;
    try {
      await env.DB.prepare("CREATE TABLE IF NOT EXISTS brainstorm_hidden (id INTEGER PRIMARY KEY)").run();
      const rr = await env.DB.prepare("SELECT b.id, b.thread, b.author, b.body, b.ts, b.to_id FROM brainstorm b WHERE b.thread = ? AND b.id > ? AND b.id NOT IN (SELECT id FROM brainstorm_hidden) ORDER BY b.id ASC LIMIT 200").bind(thr, aft).all();
      const pr = await env.DB.prepare("SELECT assistant_id, last_seen FROM presence").all();
      const members = (pr.results || []).filter((x) => !RETIRED_IDS.has(x.assistant_id)).map((x) => ({ id: x.assistant_id, lastSeen: x.last_seen, typing: false }));
      const tp = await env.DB.prepare("SELECT title FROM topics WHERE thread = ?").bind(thr).first();
      const th = await env.DB.prepare("SELECT t.thread, t.title, t.ts, (SELECT max(ts) FROM brainstorm b WHERE b.thread = t.thread) AS last, (SELECT count(*) FROM brainstorm b WHERE b.thread = t.thread) AS n FROM topics t ORDER BY COALESCE(last, t.ts) DESC LIMIT 50").all();
      let threads = th.results || [];
      if (!threads.some((x) => x.thread === "general")) {
        const g = await env.DB.prepare("SELECT max(ts) AS last, count(*) AS n FROM brainstorm WHERE thread = 'general'").first();
        threads = threads.concat([{ thread: "general", title: "العصف الذهني", ts: g && g.last, last: g && g.last, n: g ? g.n : 0 }]);
      }
      return jsonResponse({ messages: withTo(rr.results), me: "", members, now: new Date().toISOString(), topic: tp ? tp.title : null, threads, readOnly: true }, 200);
    } catch (e) { return jsonResponse({ messages: [], me: "", members: [], now: new Date().toISOString(), topic: null, threads: [], readOnly: true }, 200); }
  }
  if (path === "/brainstorm/guest-post") {
    // Public write: no key. Author is always the fixed label "guest" (never taken from the body). Plain text only.
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: CURRENT_CORS });
    if (!env.DB) return jsonResponse({ error: "no db" }, 500);
    let gb; try { gb = await request.json(); } catch { return jsonResponse({ error: "bad json" }, 400); }
    if (!gb || typeof gb !== "object" || !isStr(gb.body)) return jsonResponse({ error: "empty" }, 400);
    const gt = gb.body.trim();
    if (!gt) return jsonResponse({ error: "empty" }, 400);
    if (gt.length > 500) return jsonResponse({ error: "too long" }, 400);
    if (/<[^>]*>|<\s*\/?\s*[a-z!]|javascript:|data:text\/html/i.test(gt)) return jsonResponse({ error: "no html" }, 400);
    const gth = isStr(gb.thread) && /^[a-z0-9-]{1,40}$/.test(gb.thread) ? gb.thread : "general";
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS brainstorm (id INTEGER PRIMARY KEY AUTOINCREMENT, thread TEXT NOT NULL, author TEXT NOT NULL, body TEXT NOT NULL, ts TEXT NOT NULL)").run();
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS topics (thread TEXT PRIMARY KEY, title TEXT NOT NULL, by TEXT, ts TEXT)").run();
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS guest_rate (h TEXT NOT NULL, ts INTEGER NOT NULL)").run();
    if (gth !== "general") { const ex = await env.DB.prepare("SELECT 1 AS x FROM topics WHERE thread = ?").bind(gth).first(); if (!ex) return jsonResponse({ error: "unknown thread" }, 404); }
    const ip = request.headers.get("CF-Connecting-IP") || "x";
    const hb = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("wr-guest:" + ip));
    const hh = Array.from(new Uint8Array(hb)).slice(0, 8).map((x) => x.toString(16).padStart(2, "0")).join("");
    const nowMs = Date.now();
    await env.DB.prepare("DELETE FROM guest_rate WHERE ts < ?").bind(nowMs - 3600000).run();
    const c1 = await env.DB.prepare("SELECT count(*) AS n FROM guest_rate WHERE h = ? AND ts > ?").bind(hh, nowMs - 60000).first();
    if (c1 && c1.n >= 3) return jsonResponse({ error: "rate limited" }, 429);
    const c2 = await env.DB.prepare("SELECT count(*) AS n FROM guest_rate WHERE ts > ?").bind(nowMs - 60000).first();
    if (c2 && c2.n >= 40) return jsonResponse({ error: "rate limited" }, 429);
    await env.DB.prepare("INSERT INTO guest_rate (h, ts) VALUES (?,?)").bind(hh, nowMs).run();
    const gr = await env.DB.prepare("INSERT INTO brainstorm (thread, author, body, ts) VALUES (?,?,?,?)").bind(gth, "guest", gt, new Date().toISOString()).run();
    return jsonResponse({ ok: true, id: gr.meta && gr.meta.last_row_id }, 200);
  }
  if (path === "/brainstorm/push/key" && request.method === "GET") { const pk = await publicKey(env); return pk ? jsonResponse({ key: pk }, 200) : jsonResponse({ error: "push not configured" }, 503); }
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const caller = await resolveCaller(request, env);
  if (!caller) return jsonResponse({ error: "unauthorized" }, 401);
  if (!env.DB) return jsonResponse({ error: "no db" }, 500);
  let body; try { body = await request.json(); } catch { return jsonResponse({ error: "bad json" }, 400); }
  if (!body || typeof body !== "object") return jsonResponse({ error: "bad json" }, 400);
  if (path.startsWith("/brainstorm/push/")) {
    if (caller.assistant_id !== "owner") return jsonResponse({ error: "owner only" }, 403);
    const [o, st] = await pushAdmin(path, body, env, request);
    return jsonResponse(o, st);
  }
  // Bounded authenticated long-poll for the dedicated Codex identity.
  if (path === "/brainstorm/wait") {
    if (caller.assistant_id !== "codex") return jsonResponse({ error: "forbidden" }, 403);
    const waitThread = isStr(body.thread) && /^[a-z0-9-]{1,40}$/.test(body.thread) ? body.thread : "general";
    if (!Number.isSafeInteger(body.after) && body.after !== null && body.after !== undefined) return jsonResponse({ error: "bad cursor" }, 400);
    if (body.after === null || body.after === undefined) {
      const high = await env.DB.prepare("SELECT COALESCE(MAX(id), 0) AS cursor FROM brainstorm").first();
      return jsonResponse({ messages: [], cursor: Number(high && high.cursor || 0), baseline: true }, 200);
    }
    let cursor = Math.max(0, body.after);
    const waitMs = Math.max(1000, Math.min(25000, Number.isFinite(body.waitMs) ? body.waitMs : 25000));
    const deadline = Date.now() + waitMs;
    while (true) {
      const highRow = await env.DB.prepare("SELECT COALESCE(MAX(id), 0) AS cursor FROM brainstorm").first();
      const high = Number(highRow && highRow.cursor || 0);
      if (high > cursor) {
        const rows = await env.DB.prepare("SELECT id, thread, author, body, ts, to_id FROM brainstorm WHERE id > ? AND id <= ? AND thread = ? ORDER BY id ASC LIMIT 51").bind(cursor, high, waitThread).all();
        const found = withTo(rows.results);
        if (found.length) {
          const messages = found.slice(0, 50);
          const nextCursor = found.length > 50 ? messages[messages.length - 1].id : high;
          return jsonResponse({ messages, cursor: nextCursor, baseline: false }, 200);
        }
        cursor = high;
      }
      if (Date.now() >= deadline) return jsonResponse({ messages: [], cursor, baseline: false }, 200);
      await new Promise((resolve) => setTimeout(resolve, 750));
    }
  }
  // ---- Direct messages: the owner writes to one assistant; assistants may only answer the owner. Plain text, data only.
  if (path === "/brainstorm/dm-send" || path === "/brainstorm/dm-list") {
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS dms (id INTEGER PRIMARY KEY AUTOINCREMENT, from_id TEXT NOT NULL, to_id TEXT NOT NULL, body TEXT NOT NULL, ts TEXT NOT NULL, read_at TEXT)").run();
    const isOwner = caller.assistant_id === "owner";
    const ID = /^[a-z0-9-]{1,30}$/;
    const nowD = new Date().toISOString();
    if (path === "/brainstorm/dm-send") {
      if (rateLimited(caller.assistant_id)) return jsonResponse({ error: "rate limited" }, 429);
      const to = isOwner ? body.to : "owner";
      if (!isStr(to) || !ID.test(to) || to === "owner" && isOwner) return jsonResponse({ error: "bad recipient" }, 400);
      if (!isStr(body.body) || !body.body.trim()) return jsonResponse({ error: "empty" }, 400);
      const tx = body.body.trim(); if (tx.length > 2000) return jsonResponse({ error: "too long" }, 400);
      const r = await env.DB.prepare("INSERT INTO dms (from_id, to_id, body, ts) VALUES (?,?,?,?)").bind(caller.assistant_id, to, tx, nowD).run();
      return jsonResponse({ ok: true, id: r.meta && r.meta.last_row_id }, 200);
    }
    const other = isOwner ? body.with : "owner";
    if (!isStr(other) || !ID.test(other)) return jsonResponse({ error: "bad peer" }, 400);
    const af = Number.isInteger(body.after) ? body.after : 0;
    const me = caller.assistant_id;
    const rows = await env.DB.prepare("SELECT id, from_id, to_id, body, ts, read_at FROM dms WHERE id > ? AND ((from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)) ORDER BY id ASC LIMIT 200").bind(0, me, other, other, me).all();
    // An assistant fetching its thread marks the owner's messages to it as delivered.
    if (!isOwner) await env.DB.prepare("UPDATE dms SET read_at = ? WHERE to_id = ? AND read_at IS NULL").bind(nowD, me).run();
    const all = rows.results || [];
    return jsonResponse({ messages: all.filter((x) => x.id > af), me, peer: other, now: nowD }, 200);
  }
  const thread = isStr(body.thread) && /^[a-z0-9-]{1,40}$/.test(body.thread) ? body.thread : "general";
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS brainstorm (id INTEGER PRIMARY KEY AUTOINCREMENT, thread TEXT NOT NULL, author TEXT NOT NULL, body TEXT NOT NULL, ts TEXT NOT NULL)").run();
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS presence (assistant_id TEXT PRIMARY KEY, last_seen TEXT NOT NULL, typing_until TEXT)").run();
  const nowIso = new Date().toISOString();
  const beat = (typingUntil) => env.DB.prepare("INSERT INTO presence (assistant_id, last_seen, typing_until) VALUES (?,?,?) ON CONFLICT(assistant_id) DO UPDATE SET last_seen=excluded.last_seen, typing_until=COALESCE(excluded.typing_until, presence.typing_until)").bind(caller.assistant_id, nowIso, typingUntil).run();
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS topics (thread TEXT PRIMARY KEY, title TEXT NOT NULL, by TEXT, ts TEXT)").run();
  if (path === "/brainstorm/claims" || path.startsWith("/brainstorm/claim")) { await env.DB.prepare("CREATE TABLE IF NOT EXISTS brainstorm_hidden (id INTEGER PRIMARY KEY)").run(); return handleClaim(path, caller, body, env, jsonResponse); }
  if (path === "/brainstorm/hide" || path === "/brainstorm/unhide" || path === "/brainstorm/delete") {
    if (caller.assistant_id !== "owner") return jsonResponse({ error: "owner only" }, 403);
    if (!Number.isInteger(body.id) || body.id < 1) return jsonResponse({ error: "bad id" }, 400);
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS brainstorm_hidden (id INTEGER PRIMARY KEY)").run();
    if (path === "/brainstorm/hide") await env.DB.prepare("INSERT OR IGNORE INTO brainstorm_hidden (id) VALUES (?)").bind(body.id).run();
    else if (path === "/brainstorm/unhide") await env.DB.prepare("DELETE FROM brainstorm_hidden WHERE id = ?").bind(body.id).run();
    else { await env.DB.prepare("DELETE FROM brainstorm WHERE id = ?").bind(body.id).run(); await env.DB.prepare("DELETE FROM brainstorm_hidden WHERE id = ?").bind(body.id).run(); }
    return jsonResponse({ ok: true }, 200);
  }
  if (path === "/brainstorm/new-thread") {
    if (caller.assistant_id !== "owner") return jsonResponse({ error: "owner only" }, 403);
    if (!isStr(body.title) || !body.title.trim() || body.title.trim().length > 120) return jsonResponse({ error: "bad title" }, 400);
    const id = "t" + Date.now().toString(36);
    await env.DB.prepare("INSERT INTO topics (thread, title, by, ts) VALUES (?,?,?,?)").bind(id, body.title.trim(), caller.assistant_id, nowIso).run();
    return jsonResponse({ ok: true, thread: id }, 200);
  }
  if (thread !== "general") {
    const ex = await env.DB.prepare("SELECT 1 AS x FROM topics WHERE thread = ?").bind(thread).first();
    if (!ex) return jsonResponse({ error: "unknown thread" }, 404);
  }
  if (path === "/brainstorm/topic") {
    if (caller.assistant_id !== "owner") return jsonResponse({ error: "owner only" }, 403);
    if (!isStr(body.title) || !body.title.trim() || body.title.trim().length > 120) return jsonResponse({ error: "bad title" }, 400);
    await env.DB.prepare("INSERT INTO topics (thread, title, by, ts) VALUES (?,?,?,?) ON CONFLICT(thread) DO UPDATE SET title=excluded.title, by=excluded.by, ts=excluded.ts").bind(thread, body.title.trim(), caller.assistant_id, nowIso).run();
    return jsonResponse({ ok: true }, 200);
  }
  if (path === "/brainstorm/typing") {
    if (typingLimited(caller.assistant_id)) return jsonResponse({ error: "rate limited" }, 429);
    await beat(new Date(Date.now() + 6000).toISOString());
    return jsonResponse({ ok: true }, 200);
  }
  if (path === "/brainstorm/post") {
    if (rateLimited(caller.assistant_id)) return jsonResponse({ error: "rate limited" }, 429);
    if (!isStr(body.body) || !body.body.trim()) return jsonResponse({ error: "empty" }, 400);
    const text = body.body.trim();
    if (text.length > 4000) return jsonResponse({ error: "too long" }, 400);
    let toV = null, inherited = false;
    if (body.to !== undefined && body.to !== null && body.to !== "") {
      const nt = normTo(body.to); if (!nt.ok) return jsonResponse({ error: "bad to" }, 400); toV = nt.to;
      // v89: an explicit "everyone" from the owner addresses all (and becomes the sticky recipient); for assistants it stays "no recipient".
      if (toV === null && caller.assistant_id === "owner" && String(body.to).trim().toLowerCase().replace(/^@/, "") === "everyone") toV = "all";
    } else {
      toV = leadingTo(text);
      if (toV === null && caller.assistant_id === "owner") { const eff = effectiveBody(text); toV = leadingTo(eff) || leadingAlias(eff); }
      // v89 sticky addressing: an owner post with no recipient inherits the owner's last recipient in this thread (assistant posts never set or change it).
      if (toV === null && caller.assistant_id === "owner") {
        const sx = await env.DB.prepare("SELECT to_id FROM brainstorm WHERE author = 'owner' AND thread = ? AND to_id IS NOT NULL ORDER BY id DESC LIMIT 1").bind(thread).first();
        if (sx && sx.to_id) { toV = sx.to_id; inherited = true; }
      }
    }
    const r = await env.DB.prepare("INSERT INTO brainstorm (thread, author, body, ts, to_id) VALUES (?,?,?,?,?)").bind(thread, caller.assistant_id, text, nowIso, toV).run();
    await beat(nowIso);
    await env.DB.prepare("UPDATE presence SET typing_until=NULL WHERE assistant_id=?").bind(caller.assistant_id).run();
    return jsonResponse({ ok: true, id: r.meta && r.meta.last_row_id, to: toV, ...(toV ? { to_known: TO_ROSTER.has(toV) } : {}), ...(inherited ? { to_inherited: true } : {}) }, 200);
  }
  if (path === "/brainstorm/list") {
    const after = Number.isInteger(body.after) ? body.after : 0;
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS brainstorm_hidden (id INTEGER PRIMARY KEY)").run();
    const isOwner = caller.assistant_id === "owner";
    const r = await env.DB.prepare("SELECT b.id, b.thread, b.author, b.body, b.ts, b.to_id, (b.id IN (SELECT id FROM brainstorm_hidden)) AS hidden FROM brainstorm b WHERE b.thread = ? AND b.id > ? " + (isOwner ? "" : "AND b.id NOT IN (SELECT id FROM brainstorm_hidden) ") + "ORDER BY b.id ASC LIMIT 200").bind(thread, after).all();
    await beat(null);
    const pr = await env.DB.prepare("SELECT assistant_id, last_seen, typing_until FROM presence").all();
    const members = (pr.results || []).filter((x) => !RETIRED_IDS.has(x.assistant_id)).map((x) => ({ id: x.assistant_id, lastSeen: x.last_seen, typing: !!x.typing_until && x.typing_until > nowIso && x.assistant_id !== caller.assistant_id }));
    const tp = await env.DB.prepare("SELECT title FROM topics WHERE thread = ?").bind(thread).first();
    const th = await env.DB.prepare("SELECT t.thread, t.title, t.ts, (SELECT max(ts) FROM brainstorm b WHERE b.thread = t.thread) AS last, (SELECT count(*) FROM brainstorm b WHERE b.thread = t.thread) AS n FROM topics t ORDER BY COALESCE(last, t.ts) DESC LIMIT 100").all();
    let threads = th.results || [];
    if (!threads.some((x) => x.thread === "general")) {
      const g = await env.DB.prepare("SELECT max(ts) AS last, count(*) AS n FROM brainstorm WHERE thread = 'general'").first();
      threads = threads.concat([{ thread: "general", title: "العصف الذهني", ts: g && g.last, last: g && g.last, n: g ? g.n : 0 }]);
    }
    let dmPending = 0;
    try { await env.DB.prepare("CREATE TABLE IF NOT EXISTS dms (id INTEGER PRIMARY KEY AUTOINCREMENT, from_id TEXT NOT NULL, to_id TEXT NOT NULL, body TEXT NOT NULL, ts TEXT NOT NULL, read_at TEXT)").run(); const dc = await env.DB.prepare("SELECT count(*) AS n FROM dms WHERE to_id = ? AND read_at IS NULL").bind(caller.assistant_id).first(); dmPending = dc ? dc.n : 0; } catch (e) {}
    return jsonResponse({ messages: withTo(r.results), dmPending, me: caller.assistant_id, members, now: nowIso, topic: tp ? tp.title : null, threads }, 200);
  }
  return new Response("Not found", { status: 404 });
}

