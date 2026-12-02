// github-decisions.fixed.mjs: owner-only decision recorder (review-fixed copy of Musa's github-decisions.js).
// Records a decision as (1) a comment and (2) an owner-* label, both written with the OWNER's GitHub token.
// The room page treats a decision as real only when GitHub shows the owner login as the label actor.
// It never merges, deploys, edits data or permissions. Needs D1 tables ops_log and decisions (decisions_schema.sql).

const REPO_OWNER = "engmohamedgamalsaad-oss";
const REPO_NAME = "nourdeen-october-1973";
const ALLOWED_ORIGIN = "https://engmohamedgamalsaad-oss.github.io";
const MAX_NOTE_LEN = 2000;
const RATE_LIMIT_WINDOW_S = 600, RATE_LIMIT_MAX = 10;
const DECISIONS = { approve: ["موافق", "owner-approved"], reject: ["رفض", "owner-rejected"], "request-change": ["اطلب تعديل", "owner-changes"], "more-discussion": ["نقاش أكتر", null] };
const TYPES = ["discussion", "issue", "pull"];
const OWN_LABELS = ["owner-approved", "owner-rejected", "owner-changes"];

function cors(request) {
  const o = request.headers.get("Origin");
  return o === ALLOWED_ORIGIN
    ? { "Access-Control-Allow-Origin": o, "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Max-Age": "600", Vary: "Origin" }
    : { Vary: "Origin" };
}
let CORS = {};
const json = (b, s) => new Response(JSON.stringify(b), { status: s, headers: Object.assign({ "Content-Type": "application/json" }, CORS) });

// Returns {entry} for a known token, {} otherwise. Own-property lookup only.
function lookup(request, env) {
  const m = (request.headers.get("Authorization") || "").match(/^Bearer\s+(.+)$/);
  if (!m) return {};
  let map; try { map = JSON.parse(env.CALLER_TOKENS || "{}"); } catch { return {}; }
  if (!map || typeof map !== "object" || !Object.prototype.hasOwnProperty.call(map, m[1])) return {};
  const e = map[m[1]];
  return e && e.githubToken && e.assistant_id ? { entry: e } : {};
}

async function gql(token, query, variables) {
  const res = await fetch("https://api.github.com/graphql", { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "User-Agent": "war-room-decide" }, body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(10000) });
  const j = await res.json();
  if (!res.ok || (j.errors && j.errors.length)) throw new Error("GitHub failed: " + res.status);
  return j.data;
}

const TARGET_Q = {
  discussion: `query($o:String!,$r:String!,$n:Int!){ repository(owner:$o,name:$r){ t: discussion(number:$n){ id } } }`,
  issue: `query($o:String!,$r:String!,$n:Int!){ repository(owner:$o,name:$r){ t: issue(number:$n){ id } } }`,
  pull: `query($o:String!,$r:String!,$n:Int!){ repository(owner:$o,name:$r){ t: pullRequest(number:$n){ id } } }`,
};

export async function handleRoomDecide(request, env) {
  CORS = cors(request);
  const path = new URL(request.url).pathname;
  if (path !== "/decide") return new Response("Not found", { status: 404 });
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });

  const { entry } = lookup(request, env);
  if (!entry) return json({ error: "unauthorized" }, 401);
  if (entry.assistant_id !== "owner" || entry.githubLogin !== REPO_OWNER) return json({ error: "owner only" }, 403);
  // Fail closed: decisions need the D1 audit/replay table.
  if (!env.DB) return json({ error: "decision store unavailable" }, 503);

  if (Number(request.headers.get("Content-Length") || 0) > 16 * 1024) return json({ error: "payload too large" }, 413);
  let b; try { b = await request.json(); } catch { return json({ error: "bad json" }, 400); }
  if (!b || typeof b !== "object" || Array.isArray(b)) return json({ error: "bad json" }, 400);
  if (typeof b.targetType !== "string" || typeof b.decision !== "string" || (b.note != null && typeof b.note !== "string")) return json({ error: "bad types" }, 400);
  const targetType = b.targetType.trim(), decision = b.decision.trim(), note = (b.note || "").trim();
  const n = typeof b.targetNumber === "number" ? b.targetNumber : (typeof b.targetNumber === "string" && /^\d{1,9}$/.test(b.targetNumber) ? Number(b.targetNumber) : NaN);
  if (!TYPES.includes(targetType) || !Number.isInteger(n) || n <= 0 || !Object.prototype.hasOwnProperty.call(DECISIONS, decision)) return json({ error: "bad targetType, targetNumber or decision" }, 400);
  if (note.length > MAX_NOTE_LEN) return json({ error: "note too long" }, 400);

  try {
    // Rate limit in D1 (shared across isolates).
    const since = Math.floor(Date.now() / 1000) - RATE_LIMIT_WINDOW_S;
    const rc = await env.DB.prepare("SELECT count(*) AS c FROM ops_log WHERE assistant_id = ? AND operation LIKE 'decide:%' AND created_at > ?").bind("owner", since).first();
    if (rc && rc.c >= RATE_LIMIT_MAX) return json({ error: "rate limited" }, 429);
    // Replay / duplicate protection: one decision per target; a different decision needs supersede:true.
    const prev = await env.DB.prepare("SELECT decision, comment_url FROM decisions WHERE target_type = ? AND target_number = ?").bind(targetType, n).first();
    if (prev && b.supersede !== true) return json({ error: "decision already recorded", decision: prev.decision, url: prev.comment_url }, 409);

    // The token must really be the owner's account, whatever the secret's labels claim.
    const who = await gql(entry.githubToken, `{ viewer { login } }`);
    if (!who.viewer || who.viewer.login !== REPO_OWNER) return json({ error: "owner only" }, 403);

    const d = await gql(entry.githubToken, TARGET_Q[targetType], { o: REPO_OWNER, r: REPO_NAME, n });
    const target = d.repository && d.repository.t;
    if (!target) return json({ error: "target not found" }, 404);

    const [label, labelName] = DECISIONS[decision];
    const text = `🔔 قرار المالك: ${label}${note ? " — " + note : ""}\n(بواسطة @${who.viewer.login} · ${new Date().toISOString()})`;
    let commentUrl;
    if (targetType === "discussion") {
      const r = await gql(entry.githubToken, `mutation($input:AddDiscussionCommentInput!){ addDiscussionComment(input:$input){ comment{ url } } }`, { input: { discussionId: target.id, body: text } });
      commentUrl = r.addDiscussionComment.comment.url;
    } else {
      const r = await gql(entry.githubToken, `mutation($input:AddCommentInput!){ addComment(input:$input){ commentEdge{ node{ url } } } }`, { input: { subjectId: target.id, body: text } });
      commentUrl = r.addComment.commentEdge.node.url;
    }
    // Label with the owner token so GitHub records the owner as actor. Best effort: labels must already exist in the repo.
    let labeled = false;
    if (labelName) {
      try {
        const L = await gql(entry.githubToken, `query($o:String!,$r:String!){ repository(owner:$o,name:$r){ labels(first:50, query:"owner-"){ nodes{ id name } } } }`, { o: REPO_OWNER, r: REPO_NAME });
        const nodes = L.repository.labels.nodes, want = nodes.find((x) => x.name === labelName);
        if (want) {
          const stale = nodes.filter((x) => OWN_LABELS.includes(x.name) && x.name !== labelName).map((x) => x.id);
          if (stale.length) await gql(entry.githubToken, `mutation($i:RemoveLabelsFromLabelableInput!){ removeLabelsFromLabelable(input:$i){ clientMutationId } }`, { i: { labelableId: target.id, labelIds: stale } });
          await gql(entry.githubToken, `mutation($i:AddLabelsToLabelableInput!){ addLabelsToLabelable(input:$i){ clientMutationId } }`, { i: { labelableId: target.id, labelIds: [want.id] } });
          labeled = true;
        }
      } catch { labeled = false; }
    }
    const ts = Math.floor(Date.now() / 1000);
    let audited = false;
    try {
      await env.DB.prepare("INSERT OR REPLACE INTO decisions (target_type, target_number, decision, comment_url, created_at) VALUES (?, ?, ?, ?, ?)").bind(targetType, n, decision, commentUrl, ts).run();
      await env.DB.prepare("INSERT INTO ops_log (assistant_id, operation, target_url, created_at) VALUES (?, ?, ?, ?)").bind("owner", `decide:${decision}`, commentUrl, ts).run();
      audited = true;
    } catch { console.error("decision audit write failed"); }
    return json({ url: commentUrl, decision, labeled, auditLogged: audited }, 200);
  } catch (e) {
    return json({ error: "github unavailable" }, 502);
  }
}

