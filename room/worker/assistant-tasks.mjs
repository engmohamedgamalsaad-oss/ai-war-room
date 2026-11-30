// Durable assistant task queue for the AI War Room.
// This module is intentionally separate from the deployed Worker until the owner
// wires and tests the Insta 5 wake adapter. It never opens model sessions itself.
//
// Required bindings/secrets:
//   DB: existing Cloudflare D1 binding
//   TASK_ORCHESTRATOR_TOKEN: random secret shared only with the trusted orchestrator
// Optional:
//   INSTA5_WAKE_URL: HTTPS endpoint that accepts a signed task-wake POST
//   TASK_WAKE_SECRET: HMAC-SHA256 secret for the wake receiver
//
// Routes (POST, Authorization: Bearer <TASK_ORCHESTRATOR_TOKEN>):
//   /tasks/enqueue    {discussionId, discussionUrl, documentUrl, assistantId, round, prompt}
//   /tasks/claim      {workerId, limit?}
//   /tasks/checkpoint {taskId, leaseToken, phase, sessionId?, draftResponse?}
//   /tasks/complete   {taskId, leaseToken, githubCommentId, githubCommentUrl}
//   /tasks/fail       {taskId, leaseToken, error, retryable?}
//   /tasks/status     {taskId}
//
// Claim leases are time-limited. A saved draft is returned as PUBLISH_SAVED_DRAFT
// after a lease expires, so the assistant is not asked to regenerate an existing answer.

const TABLE = "assistant_tasks";
const LEASE_SECONDS = 300;
const MAX_ATTEMPTS = 5;
const MAX_PROMPT = 12000;
const MAX_DRAFT = 20000;
const ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
const PHASES = new Set(["SESSION_OPENED", "READING", "DRAFT_READY", "PUBLISHING"]);

export function makeTaskKey(discussionId, assistantId, round) {
  return [discussionId, assistantId, String(round)].join(":");
}

export function retryDelaySeconds(attemptCount) {
  return Math.min(3600, 30 * (2 ** Math.max(0, Number(attemptCount || 1) - 1)));
}

export function nextAction(task) {
  return task && task.draft_response ? "PUBLISH_SAVED_DRAFT" : "START_ASSISTANT_SESSION";
}

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra },
  });
}

function equalSecret(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function validUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === "https:" && !u.username && !u.password;
  } catch { return false; }
}

function validDiscussionUrl(value) {
  if (!validUrl(value)) return false;
  const u = new URL(value);
  return u.hostname === "github.com" &&
    /^\\/engmohamedgamalsaad-oss\\/ai-war-room\\/discussions\\/\\d+(?:#.*)?$/.test(u.pathname + u.hash);
}

function validDocumentUrl(value) {
  return value === "https://github.com/engmohamedgamalsaad-oss/ai-war-room/blob/main/room/BRAINSTORM.md";
}

function validCommentUrl(value) {
  if (!validUrl(value)) return false;
  const u = new URL(value);
  return u.hostname === "github.com" &&
    /^\\/engmohamedgamalsaad-oss\\/ai-war-room\\/discussions\\/\\d+/.test(u.pathname);
}

async function authorized(request, env) {
  const expected = env.TASK_ORCHESTRATOR_TOKEN;
  const match = (request.headers.get("Authorization") || "").match(/^Bearer\s+(.+)$/);
  return !!expected && !!match && equalSecret(match[1], expected);
}

async function ensureSchema(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS ${TABLE} (
    id TEXT PRIMARY KEY,
    task_key TEXT NOT NULL UNIQUE,
    discussion_id TEXT NOT NULL,
    discussion_url TEXT NOT NULL,
    document_url TEXT NOT NULL,
    assistant_id TEXT NOT NULL,
    round INTEGER NOT NULL CHECK (round IN (1,2)),
    prompt TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','CLAIMED','COMPLETED','FAILED')),
    phase TEXT NOT NULL DEFAULT 'QUEUED',
    session_id TEXT,
    draft_response TEXT,
    github_comment_id TEXT,
    github_comment_url TEXT,
    attempt_count INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT ${MAX_ATTEMPTS},
    lease_owner TEXT,
    lease_token_hash TEXT,
    lease_expires_at TEXT,
    next_attempt_at TEXT NOT NULL,
    last_error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    completed_at TEXT
  )`).run();
  await env.DB.prepare(`CREATE INDEX IF NOT EXISTS idx_assistant_tasks_ready
    ON ${TABLE}(status, next_attempt_at, created_at)`).run();
  await env.DB.prepare(`CREATE INDEX IF NOT EXISTS idx_assistant_tasks_lease
    ON ${TABLE}(status, lease_expires_at)`).run();
}

async function hashToken(token) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}

function publicTask(row) {
  if (!row) return null;
  return {
    taskId: row.id,
    taskKey: row.task_key,
    discussionId: row.discussion_id,
    discussionUrl: row.discussion_url,
    documentUrl: row.document_url,
    assistantId: row.assistant_id,
    round: row.round,
    prompt: row.prompt,
    status: row.status,
    phase: row.phase,
    sessionId: row.session_id,
    draftResponse: row.draft_response,
    githubCommentId: row.github_comment_id,
    githubCommentUrl: row.github_comment_url,
    attemptCount: row.attempt_count,
    maxAttempts: row.max_attempts,
    nextAttemptAt: row.next_attempt_at,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
  };
}

async function verifyLease(env, taskId, leaseToken) {
  if (!ID_RE.test(taskId || "") || typeof leaseToken !== "string" || leaseToken.length < 20) return null;
  const row = await env.DB.prepare(`SELECT * FROM ${TABLE} WHERE id=?`).bind(taskId).first();
  if (!row || row.status !== "CLAIMED" || !row.lease_expires_at || row.lease_expires_at <= new Date().toISOString()) return null;
  const hash = await hashToken(leaseToken);
  return equalSecret(hash, row.lease_token_hash || "") ? row : null;
}

async function enqueue(request, env, body) {
  const { discussionId, discussionUrl, documentUrl, assistantId, round, prompt } = body;
  if (!ID_RE.test(discussionId || "") || !ID_RE.test(assistantId || "") ||
      !validDiscussionUrl(discussionUrl) || !validDocumentUrl(documentUrl) ||
      ![1, 2].includes(round) || typeof prompt !== "string" || !prompt.trim() || prompt.length > MAX_PROMPT) {
    return json({ error: "invalid task fields" }, 400);
  }
  const now = new Date().toISOString();
  const taskKey = makeTaskKey(discussionId, assistantId, round);
  const id = crypto.randomUUID();
  await env.DB.prepare(`INSERT INTO ${TABLE}
    (id, task_key, discussion_id, discussion_url, document_url, assistant_id, round, prompt,
     status, phase, next_attempt_at, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?, 'PENDING','QUEUED',?,?,?)
    ON CONFLICT(task_key) DO NOTHING`)
    .bind(id, taskKey, discussionId, discussionUrl, documentUrl, assistantId, round, prompt, now, now, now).run();
  const row = await env.DB.prepare(`SELECT * FROM ${TABLE} WHERE task_key=?`).bind(taskKey).first();
  const wake = await sendWake(env, row);
  return json({ task: publicTask(row), created: row.id === id, wakeSent: wake.sent, wakeError: wake.error || null }, 202);
}

async function sendWake(env, row) {
  if (!env.INSTA5_WAKE_URL) return { sent: false, error: "INSTA5_WAKE_URL not configured; task remains queued" };
  if (!env.TASK_WAKE_SECRET) return { sent: false, error: "TASK_WAKE_SECRET not configured; wake was not sent" };
  let u;
  try { u = new URL(env.INSTA5_WAKE_URL); } catch { return { sent: false, error: "invalid wake URL" }; }
  if (u.protocol !== "https:") return { sent: false, error: "wake URL must use HTTPS" };
  const payload = JSON.stringify({
    type: "AI_WAR_ROOM_TASK",
    taskId: row.id,
    assistantId: row.assistant_id,
    round: row.round,
    discussionUrl: row.discussion_url,
    documentUrl: row.document_url,
    taskApi: "/tasks/claim",
  });
  const headers = { "content-type": "application/json" };
  if (env.TASK_WAKE_SECRET) {
    const sig = await crypto.subtle.sign("HMAC", await crypto.subtle.importKey(
      "raw", new TextEncoder().encode(env.TASK_WAKE_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
    ), new TextEncoder().encode(payload));
    headers["x-war-room-signature"] = "sha256=" + Array.from(new Uint8Array(sig), b => b.toString(16).padStart(2, "0")).join("");
  }
  try {
    const res = await fetch(u.toString(), { method: "POST", headers, body: payload, signal: AbortSignal.timeout(8000) });
    return res.ok ? { sent: true } : { sent: false, error: "wake receiver returned HTTP " + res.status };
  } catch {
    return { sent: false, error: "wake receiver unavailable; task remains queued" };
  }
}

async function claim(env, body) {
  const workerId = typeof body.workerId === "string" && ID_RE.test(body.workerId) ? body.workerId : "";
  const limit = Math.max(1, Math.min(5, Number.isInteger(body.limit) ? body.limit : 1));
  if (!workerId) return json({ error: "workerId required" }, 400);
  const now = new Date();
  const nowIso = now.toISOString();
  const leaseUntil = new Date(now.getTime() + LEASE_SECONDS * 1000).toISOString();
  const tasks = [];
  // Expired final attempts must not remain stuck in CLAIMED forever.
  await env.DB.prepare(`UPDATE ${TABLE} SET status='FAILED', phase='FAILED',
    last_error=COALESCE(last_error,'lease expired after maximum attempts'),
    lease_owner=NULL, lease_token_hash=NULL, lease_expires_at=NULL, updated_at=?
    WHERE attempt_count>=max_attempts AND
      ((status='CLAIMED' AND lease_expires_at<=?) OR status='PENDING')`)
    .bind(nowIso, nowIso).run();
  for (let i = 0; i < limit; i++) {
    const token = crypto.randomUUID() + crypto.randomUUID();
    const tokenHash = await hashToken(token);
    const row = await env.DB.prepare(`UPDATE ${TABLE}
      SET status='CLAIMED', lease_owner=?, lease_token_hash=?, lease_expires_at=?,
          attempt_count=attempt_count+1, updated_at=?
      WHERE id = (
        SELECT id FROM ${TABLE}
        WHERE ((status='PENDING' AND next_attempt_at<=?)
          OR (status='CLAIMED' AND lease_expires_at<=?))
          AND attempt_count < max_attempts
        ORDER BY created_at ASC LIMIT 1
      )
      RETURNING *`).bind(workerId, tokenHash, leaseUntil, nowIso, nowIso, nowIso).first();
    if (!row) break;
    tasks.push({ ...publicTask(row), leaseToken: token, leaseExpiresAt: leaseUntil, action: nextAction(row) });
  }
  return json({ tasks, leaseSeconds: LEASE_SECONDS });
}

async function checkpoint(env, body) {
  const row = await verifyLease(env, body.taskId, body.leaseToken);
  if (!row) return json({ error: "invalid or expired lease" }, 409);
  if (!PHASES.has(body.phase)) return json({ error: "invalid phase" }, 400);
  if (body.sessionId !== undefined && (typeof body.sessionId !== "string" || body.sessionId.length > 200)) return json({ error: "invalid sessionId" }, 400);
  if (body.draftResponse !== undefined && (typeof body.draftResponse !== "string" || !body.draftResponse.trim() || body.draftResponse.length > MAX_DRAFT)) return json({ error: "invalid draftResponse" }, 400);
  const now = new Date().toISOString();
  const draft = body.draftResponse === undefined ? row.draft_response : body.draftResponse.trim();
  await env.DB.prepare(`UPDATE ${TABLE} SET phase=?, session_id=COALESCE(?,session_id),
    draft_response=?, updated_at=? WHERE id=? AND lease_token_hash=?`)
    .bind(body.phase, body.sessionId || null, draft, now, row.id, row.lease_token_hash).run();
  return json({ ok: true, taskId: row.id, phase: body.phase, draftSaved: !!draft });
}

async function complete(env, body) {
  const row = await verifyLease(env, body.taskId, body.leaseToken);
  if (!row) return json({ error: "invalid or expired lease" }, 409);
  if (!row.draft_response) return json({ error: "save draft before completing" }, 409);
  if (typeof body.githubCommentId !== "string" || !body.githubCommentId.trim() ||
      !validCommentUrl(body.githubCommentUrl)) return json({ error: "GitHub comment proof required" }, 400);
  const now = new Date().toISOString();
  await env.DB.prepare(`UPDATE ${TABLE} SET status='COMPLETED', phase='PUBLISHED',
    github_comment_id=?, github_comment_url=?, lease_owner=NULL, lease_token_hash=NULL,
    lease_expires_at=NULL, completed_at=?, updated_at=?, last_error=NULL
    WHERE id=? AND lease_token_hash=?`)
    .bind(body.githubCommentId, body.githubCommentUrl, now, now, row.id, row.lease_token_hash).run();
  return json({ ok: true, taskId: row.id, status: "COMPLETED", proofUrl: body.githubCommentUrl });
}

async function fail(env, body) {
  const row = await verifyLease(env, body.taskId, body.leaseToken);
  if (!row) return json({ error: "invalid or expired lease" }, 409);
  const message = typeof body.error === "string" ? body.error.trim().slice(0, 1000) : "unspecified failure";
  const retryable = body.retryable !== false && row.attempt_count < row.max_attempts;
  const now = new Date();
  const retryAt = new Date(now.getTime() + retryDelaySeconds(row.attempt_count) * 1000).toISOString();
  await env.DB.prepare(`UPDATE ${TABLE} SET status=?, phase=?, next_attempt_at=?,
    last_error=?, lease_owner=NULL, lease_token_hash=NULL, lease_expires_at=NULL, updated_at=?
    WHERE id=? AND lease_token_hash=?`)
    .bind(retryable ? "PENDING" : "FAILED", retryable ? "RETRY_WAIT" : "FAILED",
      retryable ? retryAt : now.toISOString(), message, now.toISOString(), row.id, row.lease_token_hash).run();
  return json({ ok: true, taskId: row.id, status: retryable ? "PENDING" : "FAILED",
    retryAt: retryable ? retryAt : null, actionOnRetry: nextAction(row) });
}

async function status(env, body) {
  if (!ID_RE.test(body.taskId || "")) return json({ error: "invalid taskId" }, 400);
  const row = await env.DB.prepare(`SELECT * FROM ${TABLE} WHERE id=?`).bind(body.taskId).first();
  return row ? json({ task: publicTask(row) }) : json({ error: "not found" }, 404);
}

export async function dispatchPendingTasks(env, limit = 10) {
  if (!env.DB) throw new Error("D1 binding DB is missing");
  await ensureSchema(env);
  const rows = await env.DB.prepare(`SELECT * FROM ${TABLE}
    WHERE status='PENDING' AND next_attempt_at<=?
    ORDER BY created_at ASC LIMIT ?`).bind(new Date().toISOString(), Math.max(1, Math.min(25, limit))).all();
  const results = [];
  for (const row of rows.results || []) {
    const wake = await sendWake(env, row);
    results.push({ taskId: row.id, ...wake });
  }
  return results;
}

export async function handleAssistantTasks(request, env) {
  if (request.method !== "POST") return json({ error: "method not allowed" }, 405, { allow: "POST" });
  if (!(await authorized(request, env))) return json({ error: "unauthorized" }, 401);
  if (!env.DB) return json({ error: "D1 binding DB is missing" }, 500);
  const length = Number(request.headers.get("content-length") || 0);
  if (length > 64 * 1024) return json({ error: "payload too large" }, 413);
  let body;
  try { body = await request.json(); } catch { return json({ error: "invalid JSON" }, 400); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return json({ error: "invalid JSON body" }, 400);
  try {
    await ensureSchema(env);
    switch (new URL(request.url).pathname) {
      case "/tasks/enqueue": return await enqueue(request, env, body);
      case "/tasks/claim": return await claim(env, body);
      case "/tasks/checkpoint": return await checkpoint(env, body);
      case "/tasks/complete": return await complete(env, body);
      case "/tasks/fail": return await fail(env, body);
      case "/tasks/status": return await status(env, body);
      default: return json({ error: "not found" }, 404);
    }
  } catch (error) {
    console.error("assistant task handler failed", String(error && error.message || error).slice(0, 300));
    return json({ error: "task storage operation failed" }, 500);
  }
}
