import { handleRoomWrite, handleBrainstorm } from "./github-discussions-write.mjs";
import { handleMcp } from "./mcp.mjs";

// This source tree currently contains no decision/task handlers, so do not import
// missing modules or advertise those routes from the Worker entry point.
const BRAINSTORM_ROUTES = new Set([
  "/brainstorm/read",
  "/brainstorm/wait",
  "/brainstorm/guest-post",
  "/brainstorm/post",
  "/brainstorm/list",
  "/brainstorm/dm-send",
  "/brainstorm/dm-list",
  "/brainstorm/hide",
  "/brainstorm/unhide",
  "/brainstorm/delete",
  "/brainstorm/typing",
  "/brainstorm/topic",
  "/brainstorm/new-thread",
]);

export default {
  async fetch(request, env0) {
    const u = new URL(request.url);
    const p = u.pathname;
    let env = env0;
    if (
      u.searchParams.get("repo") === "ai-war-room" &&
      env0.DB2 &&
      (p === "/create-discussion" || p === "/add-comment" || p === "/mcp" || p.startsWith("/brainstorm/"))
    ) {
      env = Object.create(env0, {
        DB: { value: env0.DB2 },
        ROOM_REPO: { value: "ai-war-room" },
      });
    }
    if (p === "/mcp") return handleMcp(request, env);
    if (p === "/create-discussion" || p === "/add-comment") return handleRoomWrite(request, env);
    if (BRAINSTORM_ROUTES.has(p)) return handleBrainstorm(request, env);
    return new Response("Not found", { status: 404 });
  },
};
