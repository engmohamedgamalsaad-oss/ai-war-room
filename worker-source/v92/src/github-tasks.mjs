// github-tasks.fixed.mjs: review-fixed copy of Musa's github-tasks.js.
// Creates/updates tasks as GitHub Issues with the CALLER's own token. Never marks DONE, never closes, merges, deploys or edits permissions.
// Needs D1 table ops_log. Status labels use the names the room page reads: doing, blocked, needs-owner.

const REPO_OWNER = "engmohamedgamalsaad-oss";
const REPO_NAME = "nourdeen-october-1973";
const ALLOWED_ORIGIN = "https://engmohamedgamalsaad-oss.github.io";
const MAX_TITLE_LEN = 120, MAX_BODY_LEN = 20000;
const RATE_LIMIT_WINDOW_S = 600, RATE_LIMIT_MAX = 30;
// Who may be assigned. Keep in sync with room/data/registry.json bound logins.
const ASSIGNABLE = new Set(["engmohamedgamalsaad-oss", "mousa-alpha"]);
const STATUS_LABEL = { open: null, doing: "doing", blocked: "blocked", "needs-you": "needs-owner" };
const STATUS_MANAGED = ["doing", "in-progress", "blocked", "needs-owner", "needs-you", "status:open", "status:doing", "status:blocked", "status:needs-you"];
const PRIORITIES = ["low", "normal", "high", "urgent"];
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

function cors(request) {
  const o = request.headers.get("Origin");
  return o === ALLOWED_ORIGIN
    ? { "Access-Control-Allow-Origin": o, "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Max-Age": "600", Vary: "Origin" }
    : { Vary: "Origin" };
}
let CORS = {};
const json = (b, s) => new Response(JSON.stringify(b), { status: s, headers: Object.assign({ "Content-Type": "application/json" }, CORS) });

function lookup(request, env) {
  const m = (request.headers.get("Authorization") || "").match(/^Bearer\s+(.+)$/);
  if (!m) return null;
  let map; try { map = JSON.parse(env.CALLER_TOKENS || "{}"); } catch { return null; }
  if (!map || typeof map !== "object" || !own(map, m[1])) return null;
  const e = map[m[1]];
  return e && e.githubToken && e.assistant_id && e.githubLogin ? e : null;
}

async function gh(token, path, method, body, tolerate) {
  const res = await fetch(`https://api.github.com${path}`, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/vnd.github+json", "User-Agent": "war-room-tasks" }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10000) });
  if (tolerate && tolerate.includes(res.status)) return null;
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error("GitHub failed: " + res.status);
  return j;
}

// Titles/bodies are data. Non-owner callers may not forge page statuses or decisions through the title, and cannot ping arbitrary users.
const STATUS_PREFIX = /^\s*\[(OPEN|NEEDS YOU|DOING|BLOCKED|DONE|DECISION)\]/i;
function neutralizeMentions(t) { return t.replace(/@([A-Za-z0-9][A-Za-z0-9-]*)/g, (m, u) => (ASSIGNABLE.has(u) ? m : "@\u200b" + u)); }
function validDate(d) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const t = Date.parse(d + "T00:00:00Z"); return !isNaN(t) && new Date(t).toISOString().slice(0, 10) === d;
}
// Replace any existing due line, then append one (the page reads the first match, so duplicates would keep an old date).
function withDueDate(body, due) {
  const clean = (body || "").replace(/^\s*(?:الموعد(?: النهائي)?|Due)\s*[:：].*$/gim, "").trim();
  return (clean ? clean + "\n\n" : "") + `الموعد: ${due}`;
}
const strOrEmpty = (v) => (v == null ? "" : typeof v === "string" ? v.trim() : null);
function issueNum(v) { const n = typeof v === "number" ? v : (typeof v === "string" && /^\d{1,9}$/.test(v) ? Number(v) : NaN); return Number.isInteger(n) && n > 0 ? n : null; }

export async function handleRoomTasks(request, env) {
  CORS = cors(request);
  const path = new URL(request.url).pathname;
  if (!["/create-task", "/update-task", "/request-verification"].includes(path)) return new Response("Not found", { status: 404 });
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const caller = lookup(request, env);
  if (!caller) return json({ error: "unauthorized" }, 401);
  const isOwner = caller.assistant_id === "owner" && caller.githubLogin === REPO_OWNER;
  if (!env.DB) return json({ error: "audit store unavailable" }, 503);
  if (Number(request.headers.get("Content-Length") || 0) > 64 * 1024) return json({ error: "payload too large" }, 413);
  let b; try { b = await request.json(); } catch { return json({ error: "bad json" }, 400); }
  if (!b || typeof b !== "object" || Array.isArray(b)) return json({ error: "bad json" }, 400);

  try {
    const since = Math.floor(Date.now() / 1000) - RATE_LIMIT_WINDOW_S;
    const rc = await env.DB.prepare("SELECT count(*) AS c FROM ops_log WHERE assistant_id = ? AND created_at > ?").bind(caller.assistant_id, since).first();
    if (rc && rc.c >= RATE_LIMIT_MAX) return json({ error: "rate limited" }, 429);
    // The token must really belong to the claimed login.
    const me = await gh(caller.githubToken, "/user", "GET");
    if (me.login !== caller.githubLogin) return json({ error: "identity mismatch" }, 403);
    const R = `/repos/${REPO_OWNER}/${REPO_NAME}`;
    const log = async (op, url) => { try { await env.DB.prepare("INSERT INTO ops_log (assistant_id, operation, target_url, created_at) VALUES (?, ?, ?, ?)").bind(caller.assistant_id, op, url, Math.floor(Date.now() / 1000)).run(); return true; } catch { console.error("ops_log write failed"); return false; } };
    // Non-owners act only on tasks they created or are assigned to. PRs are never touched here.
    const mayAct = (issue) => !issue.pull_request && (isOwner || (issue.user && issue.user.login === caller.githubLogin) || (issue.assignees || []).some((a) => a.login === caller.githubLogin));

    if (path === "/create-task") {
      const title = strOrEmpty(b.title), body = strOrEmpty(b.body), assignee = strOrEmpty(b.assignee), due = strOrEmpty(b.dueDate);
      const priority = b.priority == null ? "normal" : b.priority;
      if (title === null || body === null || assignee === null || due === null || typeof priority !== "string") return json({ error: "bad types" }, 400);
      if (!title || title.length > MAX_TITLE_LEN || body.length > MAX_BODY_LEN) return json({ error: "bad title or body" }, 400);
      if (!isOwner && STATUS_PREFIX.test(title)) return json({ error: "status prefixes in titles are owner-only" }, 400);
      if (!PRIORITIES.includes(priority)) return json({ error: "bad priority" }, 400);
      if (due && !validDate(due)) return json({ error: "bad dueDate" }, 400);
      if (assignee && !ASSIGNABLE.has(assignee)) return json({ error: "assignee not allowed" }, 400);
      let text = isOwner ? body : neutralizeMentions(body);
      if (due) text = withDueDate(text, due);
      const payload = { title: isOwner ? title : neutralizeMentions(title), body: text, labels: ["priority:" + priority] };
      if (assignee) payload.assignees = [assignee];
      const issue = await gh(caller.githubToken, `${R}/issues`, "POST", payload);
      return json({ url: issue.html_url, number: issue.number, auditLogged: await log("create-task", issue.html_url) }, 200);
    }

    const n = issueNum(b.issueNumber);
    if (!n) return json({ error: "bad issueNumber" }, 400);
    const cur = await gh(caller.githubToken, `${R}/issues/${n}`, "GET");
    if (!mayAct(cur)) return json({ error: "not allowed on this item" }, 403);
    const names = (cur.labels || []).map((l) => (typeof l === "string" ? l : l.name));

    if (path === "/update-task") {
      const status = strOrEmpty(b.status), assignee = strOrEmpty(b.assignee), priority = strOrEmpty(b.priority), due = strOrEmpty(b.dueDate);
      if (status === null || assignee === null || priority === null || due === null) return json({ error: "bad types" }, 400);
      if (status && !own(STATUS_LABEL, status)) return json({ error: "bad status (use /decide for done)" }, 400);
      if (priority && !PRIORITIES.includes(priority)) return json({ error: "bad priority" }, 400);
      if (due && !validDate(due)) return json({ error: "bad dueDate" }, 400);
      if (assignee && !ASSIGNABLE.has(assignee)) return json({ error: "assignee not allowed" }, 400);
      // Targeted label changes (no full-set overwrite, so owner-*, decision and other labels are never dropped).
      if (status) {
        for (const l of names.filter((x) => STATUS_MANAGED.includes(x))) await gh(caller.githubToken, `${R}/issues/${n}/labels/${encodeURIComponent(l)}`, "DELETE", null, [404]);
        if (STATUS_LABEL[status]) await gh(caller.githubToken, `${R}/issues/${n}/labels`, "POST", { labels: [STATUS_LABEL[status]] });
      }
      if (priority) {
        for (const l of names.filter((x) => x.startsWith("priority:"))) await gh(caller.githubToken, `${R}/issues/${n}/labels/${encodeURIComponent(l)}`, "DELETE", null, [404]);
        await gh(caller.githubToken, `${R}/issues/${n}/labels`, "POST", { labels: ["priority:" + priority] });
      }
      const patch = {};
      if (assignee) patch.assignees = [assignee];
      if (due) patch.body = withDueDate(cur.body || "", due);
      const issue = Object.keys(patch).length ? await gh(caller.githubToken, `${R}/issues/${n}`, "PATCH", patch) : cur;
      return json({ url: issue.html_url, auditLogged: await log("update-task", issue.html_url) }, 200);
    }

    // /request-verification
    if (names.includes("needs-verification")) return json({ error: "verification already requested" }, 409);
    if (cur.state !== "open") return json({ error: "task is not open" }, 409);
    await gh(caller.githubToken, `${R}/issues/${n}/labels`, "POST", { labels: ["needs-verification"] });
    const comment = await gh(caller.githubToken, `${R}/issues/${n}/comments`, "POST", { body: "🔔 طلب تحقق: صاحب المهمة بيقول إنها خلصت ومحتاجة مراجعة المالك قبل ما تتقفل." });
    return json({ url: comment.html_url, auditLogged: await log("request-verification", comment.html_url) }, 200);
  } catch (e) {
    return json({ error: "github unavailable" }, 502);
  }
}

