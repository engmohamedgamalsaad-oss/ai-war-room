// Minimal OAuth 2.1 for the Codex MCP connector only (fixed client, PKCE, auto-consent).
// Access token = the Codex bearer already stored in ASSISTANT_CALLERS_*. Client secret = OAUTH_CLIENT_SECRET.
const CLIENT_ID = "codex-war-room-mcp";
const enc = new TextEncoder();
function b64u(buf) { let s = ""; for (const c of new Uint8Array(buf)) s += String.fromCharCode(c); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }
function fromB64u(s) { s = s.replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "="; return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); }
async function hmacKey(env) { return crypto.subtle.importKey("raw", enc.encode("war-room-oauth:" + (env.OAUTH_CLIENT_SECRET || "")), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]); }
async function sign(env, obj) { const p = b64u(enc.encode(JSON.stringify(obj))); const k = await hmacKey(env); return p + "." + b64u(await crypto.subtle.sign("HMAC", k, enc.encode(p))); }
async function verify(env, tok) {
  const [p, s] = String(tok || "").split("."); if (!p || !s) return null;
  try { const k = await hmacKey(env); if (!(await crypto.subtle.verify("HMAC", k, fromB64u(s), enc.encode(p)))) return null; const o = JSON.parse(new TextDecoder().decode(fromB64u(p))); return o.exp > Date.now() ? o : null; } catch { return null; }
}
function json(b, status = 200, extra = {}) { return new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*", ...extra } }); }
function codexToken(env) {
  for (const n of ["ASSISTANT_CALLERS", "ASSISTANT_CALLERS_2", "ASSISTANT_CALLERS_3", "ASSISTANT_CALLERS_4", "ASSISTANT_CALLERS_5", "ASSISTANT_CALLERS_6", "ASSISTANT_CALLERS_7"]) {
    try { const m = JSON.parse(env[n] || "{}"); for (const [t, v] of Object.entries(m)) if (v && v.assistant_id === "codex") return t; } catch {}
  }
  return null;
}
function redirectOk(u) {
  try { const x = new URL(u); if (x.protocol === "http:" && (x.hostname === "localhost" || x.hostname === "127.0.0.1")) return true; if (x.protocol !== "https:") return false; return /(^|\.)(chatgpt\.com|openai\.com)$/.test(x.hostname); } catch { return false; }
}
function eq(a, b) { a = String(a || ""); b = String(b || ""); if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }
export function oauthMetadata(request) {
  const o = new URL(request.url).origin; const p = new URL(request.url).pathname;
  if (p.startsWith("/.well-known/oauth-protected-resource")) return json({ resource: o + "/mcp?repo=ai-war-room", authorization_servers: [o], bearer_methods_supported: ["header"] });
  return json({ issuer: o, authorization_endpoint: o + "/oauth/authorize", token_endpoint: o + "/oauth/token", response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"], code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["client_secret_post", "client_secret_basic"], scopes_supported: ["mcp"] });
}
export async function handleOauth(request, env) {
  const u = new URL(request.url); const p = u.pathname;
  if (!env.OAUTH_CLIENT_SECRET) return json({ error: "server_error" }, 503);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type, Authorization", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" } });
  if (p === "/oauth/authorize") {
    const q = u.searchParams;
    if (q.get("client_id") !== CLIENT_ID || !redirectOk(q.get("redirect_uri"))) return new Response("invalid client or redirect", { status: 400 });
    const red = new URL(q.get("redirect_uri"));
    if (q.get("response_type") !== "code" || !q.get("code_challenge") || (q.get("code_challenge_method") || "S256") !== "S256") { red.searchParams.set("error", "invalid_request"); if (q.get("state")) red.searchParams.set("state", q.get("state")); return Response.redirect(red.toString(), 302); }
    const code = await sign(env, { t: "code", r: q.get("redirect_uri"), c: q.get("code_challenge"), exp: Date.now() + 120000 });
    red.searchParams.set("code", code); if (q.get("state")) red.searchParams.set("state", q.get("state"));
    return Response.redirect(red.toString(), 302);
  }
  if (p === "/oauth/token" && request.method === "POST") {
    const f = new URLSearchParams(await request.text());
    let cid = f.get("client_id"), cs = f.get("client_secret");
    const ba = (request.headers.get("Authorization") || "").match(/^Basic\s+(.+)$/i);
    if (ba) { try { const [a, b] = atob(ba[1]).split(/:(.*)/s); cid = decodeURIComponent(a); cs = decodeURIComponent(b || ""); } catch {} }
    if (cid !== CLIENT_ID || !eq(cs, env.OAUTH_CLIENT_SECRET)) return json({ error: "invalid_client" }, 401);
    const tok = codexToken(env); if (!tok) return json({ error: "server_error" }, 503);
    const gt = f.get("grant_type");
    if (gt === "authorization_code") {
      const c = await verify(env, f.get("code"));
      if (!c || c.t !== "code" || f.get("redirect_uri") !== c.r) return json({ error: "invalid_grant" }, 400);
      const h = b64u(await crypto.subtle.digest("SHA-256", enc.encode(f.get("code_verifier") || "")));
      if (!eq(h, c.c)) return json({ error: "invalid_grant" }, 400);
    } else if (gt === "refresh_token") {
      const r = await verify(env, f.get("refresh_token")); if (!r || r.t !== "refresh") return json({ error: "invalid_grant" }, 400);
    } else return json({ error: "unsupported_grant_type" }, 400);
    const refresh = await sign(env, { t: "refresh", exp: Date.now() + 90 * 86400000 });
    return json({ access_token: tok, token_type: "Bearer", expires_in: 86400, refresh_token: refresh, scope: "mcp" });
  }
  return new Response("Not found", { status: 404 });
}

