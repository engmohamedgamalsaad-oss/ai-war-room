import { handleRoomWrite, handleBrainstorm } from "./github-discussions-write.mjs";
import { handleRoomDecide } from "./github-decisions.mjs";
import { handleRoomTasks } from "./github-tasks.mjs";
export default {
  async fetch(request, env) {
    const p = new URL(request.url).pathname;
    if (p === "/create-discussion" || p === "/add-comment") return handleRoomWrite(request, env);
    if (p === "/brainstorm/post" || p === "/brainstorm/list" || p === "/brainstorm/typing" || p === "/brainstorm/topic" || p === "/brainstorm/new-thread") return handleBrainstorm(request, env);
    if (p === "/decide") return handleRoomDecide(request, env);
    if (p === "/create-task" || p === "/update-task" || p === "/request-verification") return handleRoomTasks(request, env);
    return new Response("Not found", { status: 404 });
  },
};
