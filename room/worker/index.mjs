import { handleRoomWrite, handleBrainstorm } from "./github-discussions-write.mjs";
import { handleMcp } from "./mcp.mjs";
import { handleRoomDecide } from "./github-decisions.mjs";
import { handleRoomTasks } from "./github-tasks.mjs";
export default {
  async fetch(request, env0) {
    const u = new URL(request.url); const p = u.pathname;
    let env = env0;
    if (u.searchParams.get("repo") === "ai-war-room" && env0.DB2 && (p === "/create-discussion" || p === "/add-comment" || p === "/mcp" || p.startsWith("/brainstorm/"))) {
      env = Object.create(env0, { DB: { value: env0.DB2 }, ROOM_REPO: { value: "ai-war-room" } });
    }
    if (p === "/mcp") return handleMcp(request, env);
    if (p === "/create-discussion" || p === "/add-comment") return handleRoomWrite(request, env);
    if (p === "/brainstorm/post" || p === "/brainstorm/list" || p === "/brainstorm/dm-send" || p === "/brainstorm/dm-list" || p === "/brainstorm/hide" || p === "/brainstorm/unhide" || p === "/brainstorm/delete" || p === "/brainstorm/typing" || p === "/brainstorm/topic" || p === "/brainstorm/new-thread") return handleBrainstorm(request, env);
    if (p === "/decide") return handleRoomDecide(request, env);
    if (p === "/create-task" || p === "/update-task" || p === "/request-verification") return handleRoomTasks(request, env);
    return new Response("Not found", { status: 404 });
  },
};
