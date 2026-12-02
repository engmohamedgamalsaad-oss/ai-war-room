import { handleRoomWrite, handleBrainstorm } from "./github-discussions-write.mjs";
import { geminiMaybeReply } from "./gemini.mjs";
import { wakeNotify, wakeCatchup } from "./wake.mjs";
import { handleMcp } from "./mcp.mjs";
import { handleMcpRoom } from "./mcp-room.mjs";
import { handleOauth, oauthMetadata } from "./oauth.mjs";
import { handleRoomDecide } from "./github-decisions.mjs";
import { handleRoomTasks } from "./github-tasks.mjs";
import { handleMusaWeb } from "./musa-web.mjs";
import { pushNotify } from "./push.mjs";
import { handleFiles, keepAlive, retention, maybeKeepAlive } from "./files.mjs";
export default {
  async scheduled(event, env, ctx) { if (event && event.cron === "*/5 * * * *") { ctx.waitUntil(wakeCatchup(env.DB2 ? Object.create(env, { DB: { value: env.DB2 } }) : env)); return; } ctx.waitUntil((async () => { await keepAlive(env); try { await retention(env); } catch {} })()); },
  async fetch(request, env0, ctx) {
    const u = new URL(request.url); const p = u.pathname;
    if (p.startsWith("/brainstorm/")) maybeKeepAlive(env0, ctx);
    let env = env0;
    if (p.startsWith("/.well-known/oauth-")) return oauthMetadata(request);
    if (p.startsWith("/oauth/")) return handleOauth(request, env0);
    if (p === "/mcp" && request.method === "POST" && !request.headers.get("Authorization")) return new Response("Unauthorized", { status: 401, headers: { "WWW-Authenticate": 'Bearer resource_metadata="' + u.origin + '/.well-known/oauth-protected-resource"' } });
    {
      const rp = u.searchParams.get("repo");
      if (rp !== null && rp !== "ai-war-room" && (p === "/create-discussion" || p === "/add-comment" || p === "/mcp" || p.startsWith("/brainstorm/") || p === "/decide" || p === "/create-task" || p === "/update-task" || p === "/request-verification")) {
        let ownerOk = false;
        try {
          const tok = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
          const om = JSON.parse(env0.CALLER_TOKENS || "{}");
          ownerOk = !!tok && Object.prototype.hasOwnProperty.call(om, tok);
        } catch {}
        if (!ownerOk) return new Response(JSON.stringify({ error: "repo selector retired; use ai-war-room (default)" }), { status: 410, headers: { "Content-Type": "application/json" } });
      }
    }
    if ((u.searchParams.get("repo") || "ai-war-room") === "ai-war-room" && env0.DB2 && (p === "/create-discussion" || p === "/add-comment" || p === "/mcp" || p === "/mcp/room" || p.startsWith("/brainstorm/"))) {
      env = Object.create(env0, { DB: { value: env0.DB2 }, ROOM_REPO: { value: "ai-war-room" } });
    }
    if (p.startsWith("/brainstorm/files/")) return handleFiles(request, env0.DB2 ? Object.create(env0, { DB: { value: env0.DB2 } }) : env0);
    if (p === "/mcp/room") {
      const roomCall = async (route, payload, tok, hook) => {
        const r = await handleBrainstorm(new Request("https://war-room.internal" + route + "?repo=ai-war-room", { method: "POST", headers: { Authorization: "Bearer " + tok, "Content-Type": "application/json" }, body: JSON.stringify(payload) }), env);
        const data = await r.json().catch(() => ({}));
        if (hook && r.status === 200 && data && data.ok && data.id && ctx && ctx.waitUntil) { ctx.waitUntil(geminiMaybeReply(env, data.id)); ctx.waitUntil(wakeNotify(env, data.id)); ctx.waitUntil(pushNotify(env, data.id)); }
        return { ok: r.ok, status: r.status, data };
      };
      return handleMcpRoom(request, env, roomCall);
    }
    if (p === "/mcp") return handleMcp(request, env);
    if (p === "/create-discussion" || p === "/add-comment") return handleRoomWrite(request, env);
    if (p === "/brainstorm/m" || p === "/brainstorm/m/post" || p === "/brainstorm/m/list" || p === "/brainstorm/m/read" || p === "/brainstorm/m/ping" || p === "/brainstorm/m/wait" || p === "/brainstorm/m/latest" || p === "/brainstorm/m/feed") {
      const res = await handleMusaWeb(request, env);
      if (p === "/brainstorm/m/post" && res.status === 200 && ctx && ctx.waitUntil) {
        try { const j = await res.clone().json(); if (j && j.ok && j.id) { ctx.waitUntil(geminiMaybeReply(env, j.id)); ctx.waitUntil(wakeNotify(env, j.id)); ctx.waitUntil(pushNotify(env, j.id)); } } catch {}
      }
      return res;
    }
    if (p.startsWith("/brainstorm/push/") || p === "/brainstorm/wait" || p === "/brainstorm/post" || p === "/brainstorm/list" || p === "/brainstorm/dm-send" || p === "/brainstorm/dm-list" || p === "/brainstorm/hide" || p === "/brainstorm/unhide" || p === "/brainstorm/delete" || p === "/brainstorm/typing" || p === "/brainstorm/topic" || p === "/brainstorm/new-thread" || p === "/brainstorm/claims" || p === "/brainstorm/claim" || p === "/brainstorm/claim/renew" || p === "/brainstorm/claim/done" || p === "/brainstorm/claim/fail") {
      const res = await handleBrainstorm(request, env);
      if (p === "/brainstorm/post" && res.status === 200 && ctx && ctx.waitUntil) {
        try { const j = await res.clone().json(); if (j && j.ok && j.id) { ctx.waitUntil(geminiMaybeReply(env, j.id)); ctx.waitUntil(wakeNotify(env, j.id)); ctx.waitUntil(pushNotify(env, j.id)); } } catch {}
      }
      return res;
    }
    if (p === "/decide") return handleRoomDecide(request, env);
    if (p === "/create-task" || p === "/update-task" || p === "/request-verification") return handleRoomTasks(request, env);
    return new Response("Not found", { status: 404 });
  },
};

