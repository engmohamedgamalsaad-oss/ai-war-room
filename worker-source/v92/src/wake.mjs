// Free wake notifier: a new chat message (not from Gemini or Insta) adds one comment on a dedicated GitHub
// Discussion, which GitHub emails to the owner's Gmail (watched by Insta). Max 1 comment per 5 minutes.
// The comment never contains the chat text (ids and author only).
import { handleRoomWrite } from "./github-discussions-write.mjs";
export async function wakeNotify(env, id) {
  try {
    if (!env.WAKE_BEARER || !env.WAKE_DISCUSSION_ID || !env.DB) return;
    const db = env.DB;
    const row = await db.prepare("SELECT id, thread, author FROM brainstorm WHERE id = ?").bind(id).first();
    if (!row) return;
    if (["gemini", "insta", "insta-2"].includes(row.author)) return; // no loops
    await db.prepare("CREATE TABLE IF NOT EXISTS wake_rate (ts INTEGER NOT NULL)").run();
    const now = Date.now();
    await db.prepare("DELETE FROM wake_rate WHERE ts < ?").bind(now - 86400000).run();
    const win = row.author === "owner" ? 15000 : 300000; // owner: short safety cap only; others keep 300s
    const m = await db.prepare("SELECT count(*) n FROM wake_rate WHERE ts > ?").bind(now - win).first();
    const d = await db.prepare("SELECT count(*) n FROM wake_rate").first();
    if ((m && m.n >= 1) || (d && d.n >= 100)) return;
    await db.prepare("INSERT INTO wake_rate (ts) VALUES (?)").bind(now).run();
    const body = "[آلي/Worker] رسالة جديدة في شات Brain storm: id " + row.id + "، المؤلف: " + String(row.author).replace(/[^a-z0-9_-]/gi, "").slice(0, 30) + "، الثريد: " + String(row.thread).replace(/[^a-z0-9-]/g, "").slice(0, 40) + ". اقرأ الشات بعد id " + (row.id - 1) + ".";
    const req = new Request("https://war-room.internal/add-comment?repo=ai-war-room", {
      method: "POST",
      headers: { Authorization: "Bearer " + env.WAKE_BEARER, "Content-Type": "application/json" },
      body: JSON.stringify({ discussionId: env.WAKE_DISCUSSION_ID, body }),
    });
    await handleRoomWrite(req, Object.create(env, { ROOM_REPO: { value: "ai-war-room" } }));
  } catch {}
}