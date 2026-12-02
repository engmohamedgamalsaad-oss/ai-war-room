import { DatabaseSync } from "node:sqlite";
import { handleBrainstorm, handleRoomWrite } from "../src/github-discussions-write.mjs";
import { geminiMaybeReply } from "../src/gemini.mjs";
import { leadingAlias } from "../src/aliases.mjs";
const sq = new DatabaseSync(":memory:");
sq.exec("CREATE TABLE brainstorm (id INTEGER PRIMARY KEY AUTOINCREMENT, thread TEXT NOT NULL, author TEXT NOT NULL, body TEXT NOT NULL, ts TEXT NOT NULL, to_id TEXT); CREATE TABLE brainstorm_hidden (id INTEGER PRIMARY KEY); CREATE TABLE gemini_rate (ts INTEGER NOT NULL); CREATE TABLE topics (thread TEXT PRIMARY KEY, title TEXT NOT NULL, by TEXT, ts TEXT)");
const mk = (sql) => { let a = []; const o = { bind: (...x) => { a = x; return o; }, run: async () => { const r = sq.prepare(sql).run(...a); return { meta: { last_row_id: Number(r.lastInsertRowid), changes: Number(r.changes) } }; }, first: async () => sq.prepare(sql).get(...a) || null, all: async () => ({ results: sq.prepare(sql).all(...a) }) }; return o; };
const DB = { prepare: mk };
const toks = { o: { githubToken: "x", assistant_id: "owner" }, i: { githubToken: "x", assistant_id: "insta" }, m: { githubToken: "x", assistant_id: "musa" }, c: { githubToken: "x", assistant_id: "chatgpt-3" }, r1: { githubToken: "x", assistant_id: "chatgpt-1" }, r2: { githubToken: "x", assistant_id: "claude-1" } };
let geminiCalls = 0, liveCalls = 0;
globalThis.fetch = async (u) => { if (String(u).includes("generativelanguage")) { geminiCalls++; return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "رد تجريبي" }] } }] }), { status: 200 }); } liveCalls++; throw new Error("unexpected fetch " + u); };
const env = { DB, ROOM_REPO: "ai-war-room", CALLER_TOKENS: JSON.stringify(toks), GEMINI_API_KEY: "fake", GEMINI_TRIGGER_AUTHORS: "owner", ASSISTANT_CALLERS_8: JSON.stringify({ n4: { assistant_id: "chatgpt-4", roomOnly: true }, k4: { assistant_id: "claude-4", roomOnly: true } }), ASSISTANT_CALLERS: JSON.stringify({ old1: { assistant_id: "chatgpt-1", githubToken: "x" }, oldc1: { assistant_id: "claude-1", githubToken: "x" } }) };
let n = 0;
const post = async (who, body, extra = {}) => { const r = await handleBrainstorm(new Request("https://x/brainstorm/post?repo=ai-war-room", { method: "POST", headers: { Authorization: "Bearer " + who, "Content-Type": "application/json" }, body: JSON.stringify({ body, ...extra }) }), env); const j = await r.json(); return j; };
const hook = async (id) => { sq.exec("DELETE FROM gemini_rate"); const before = geminiCalls; await geminiMaybeReply(env, id); return geminiCalls - before; };
let pass = 0, fail = 0; const ok = (name, cond, info) => { (cond ? pass++ : fail++); console.log((cond ? "PASS " : "FAIL ") + name + (info ? " " + info : "")); };
let j, g;
j = await post("o", "كلام عادي بدون اسم"); ok("no sticky yet -> null", j.to == null, JSON.stringify(j)); g = await hook(j.id); ok("gemini silent on null+no name", g === 0);
j = await post("o", "يا موسى شوف ده", { to: "musa" }); ok("explicit to=musa", j.to === "musa");
j = await post("o", "رسالة تانية بدون اسم"); ok("inherits musa", j.to === "musa" && j.to_inherited === true, JSON.stringify(j)); g = await hook(j.id); ok("gemini silent when sticky=musa", g === 0);
j = await post("i", "رسالة من انستا"); ok("assistant post: no recipient, not inherited", j.to == null && !j.to_inherited);
j = await post("o", "بعد رسالة انستا"); ok("assistant post did not change sticky", j.to === "musa");
j = await post("o", "يا جيميناى ردى"); ok("alias sets gemini", j.to === "gemini" && !j.to_inherited, JSON.stringify(j)); g = await hook(j.id); ok("gemini replies to alias", g === 1);
j = await post("o", "ورد على ده كمان"); ok("inherits gemini", j.to === "gemini" && j.to_inherited); g = await hook(j.id); ok("gemini replies to inherited", g === 1);
j = await post("o", "ما تردش دلوقتي"); ok("silence phrase inherits", j.to === "gemini"); g = await hook(j.id); ok("silence phrase blocks gemini", g === 0);
j = await post("o", "@claude-1 تعالى"); ok("@name switches", j.to === "claude-1"); g = await hook(j.id); ok("gemini silent for claude-1", g === 0);
j = await post("o", "تابع"); ok("inherits claude-1", j.to === "claude-1");
j = await post("o", "يا جيمي ", { thread: "general" }); ok("back to gemini", j.to === "gemini");
j = await post("o", "كلكم اسمعوا", { to: "all" }); ok("explicit all", j.to === "all"); g = await hook(j.id); ok("gemini may reply on all", g === 1);
j = await post("o", "كمان للكل"); ok("inherits all", j.to === "all" && j.to_inherited); g = await hook(j.id); ok("gemini replies on inherited all", g === 1);
j = await post("o", "ما تردش", { to: "all" }); g = await hook(j.id); ok("silence phrase still blocks on all", g === 0);
j = await post("o", "to everyone", { to: "everyone" }); ok("owner everyone -> all", j.to === "all");
j = await post("c", "رد من chatgpt", { to: "everyone" }); ok("assistant everyone stays null", j.to == null);
j = await post("o", "[رد على #3 · انستا]\n> جيمي فلان\nنص الرد"); ok("reply header + quote does not trigger alias; inherits all", j.to === "all" && j.to_inherited);
j = await post("o", "[رد على #3 · انستا]\n> x\nيا جيمي ردّ"); ok("alias after reply header", j.to === "gemini" && !j.to_inherited);
j = await post("m", "يا جيمي من موسى"); ok("non-owner alias ignored", j.to == null);
// legacy null path: owner row with to_id null and a name inside -> old logic still works
sq.exec("INSERT INTO brainstorm (thread, author, body, ts, to_id) VALUES ('general','owner','يا جيمي قديم','2026-01-01',NULL)"); const lid = sq.prepare("select max(id) m from brainstorm").get().m; g = await hook(lid); ok("legacy null row + name -> replies", g === 1);
// threads independent
sq.exec("INSERT INTO topics (thread,title,by,ts) VALUES ('t1','x','owner','2026-01-01')"); j = await post("o", "في ثريد تاني", { thread: "t1" }); ok("sticky is per thread", j.to == null);
// non-owner author never triggers gemini
j = await post("c", "يا جيمي من شات جي بي تي"); g = await hook(j.id); ok("non-owner author never triggers", g === 0);
// v90 tests
sq.exec("DELETE FROM brainstorm"); sq.exec("DELETE FROM gemini_rate");
j = await post("o", "تمهيد", { to: "musa" });
j = await post("c", "يا جيمي من شات جي بي تي بدون to"); g = await hook(j.id); ok("v90 assistant, no to, name only -> silent", g === 0);
j = await post("c", "سؤال", { to: "all" }); g = await hook(j.id); ok("v90 assistant to=all -> silent", g === 0);
j = await post("i", "سؤال لجيمي", { to: "gemini" }); ok("assistant to=gemini stored", j.to === "gemini"); g = await hook(j.id); ok("v90 assistant to=gemini -> replies (1)", g === 1);
j = await post("c", "تاني", { to: "gemini" }); g = await hook(j.id); ok("v90 second consecutive reply (2)", g === 1);
j = await post("i", "تالت", { to: "gemini" }); g = await hook(j.id); ok("v90 third without owner post -> blocked", g === 0);
j = await post("o", "يا جيمي كمل"); g = await hook(j.id); ok("owner post still replies", g === 1);
j = await post("i", "بعد المالك", { to: "gemini" }); g = await hook(j.id); ok("owner post resets guard (gemini count after owner =1)", g === 1);
j = await post("i", "ما تردش يا جيمي", { to: "gemini" }); g = await hook(j.id); ok("silence phrase blocks assistant call", g === 0);
sq.exec("INSERT INTO brainstorm (thread, author, body, ts, to_id) VALUES ('general','gemini','x','2026-01-01','gemini')"); { const gid = sq.prepare("select max(id) m from brainstorm").get().m; g = await hook(gid); ok("gemini author never triggers itself", g === 0); }
// caps
{ sq.exec("DELETE FROM gemini_rate"); const now = Date.now(); for (let k = 0; k < 299; k++) sq.exec("INSERT INTO gemini_rate (ts) VALUES (" + (now - 20000 - k) + ")");
  j = await post("o", "يا جيمي 300"); const b0 = geminiCalls; await geminiMaybeReply(env, j.id); ok("cap: 299 used -> 300th allowed", geminiCalls - b0 === 1);
  sq.exec("DELETE FROM gemini_rate WHERE ts > " + (now - 5000) + ""); for (let k = 0; k < 300; k++) sq.exec("INSERT INTO gemini_rate (ts) VALUES (" + (now - 20000 - k) + ")");
  j = await post("o", "يا جيمي 301"); const b1 = geminiCalls; await geminiMaybeReply(env, j.id); ok("cap: 300 used -> 301st blocked", geminiCalls - b1 === 0);
  sq.exec("DELETE FROM gemini_rate"); sq.exec("INSERT INTO gemini_rate (ts) VALUES (" + (Date.now() - 5000) + ")");
  j = await post("o", "يا جيمي rate"); const b2 = geminiCalls; await geminiMaybeReply(env, j.id); ok("rate: 5s ago -> blocked (10s)", geminiCalls - b2 === 0);
  sq.exec("DELETE FROM gemini_rate"); sq.exec("INSERT INTO gemini_rate (ts) VALUES (" + (Date.now() - 12000) + ")");
  j = await post("o", "يا جيمي rate2"); const b3 = geminiCalls; await geminiMaybeReply(env, j.id); ok("rate: 12s ago -> allowed", geminiCalls - b3 === 1); }
ok("jimi alef maqsura alias", leadingAlias("جيمى") === "gemini" && leadingAlias("يا جيمى") === "gemini" && leadingAlias("جيمى ردى") === "gemini");
j = await post("o", "جيمى اسمع"); ok("owner 'جيمى' sets to=gemini", j.to === "gemini" && !j.to_inherited); g = await hook(j.id); ok("owner 'جيمى' gets reply", g === 1);
// v91 identity tests
{ const api = async (path, tok, body) => { const r = await handleBrainstorm(new Request("https://x" + path + "?repo=ai-war-room", { method: "POST", headers: { Authorization: "Bearer " + tok, "Content-Type": "application/json" }, body: JSON.stringify(body || {}) }), env); return { s: r.status, j: await r.json().catch(() => ({})) }; };
  let r = await api("/brainstorm/post", "n4", { body: "من chatgpt-4" }); ok("chatgpt-4 key posts", r.s === 200 && r.j.ok === true, JSON.stringify(r.j));
  r = await api("/brainstorm/list", "n4", { thread: "general" }); ok("chatgpt-4 lists, me=chatgpt-4", r.s === 200 && r.j.me === "chatgpt-4");
  r = await api("/brainstorm/post", "k4", { body: "من claude-4", to: "chatgpt-4" }); ok("claude-4 key posts to chatgpt-4 (roster known)", r.s === 200 && r.j.to === "chatgpt-4" && r.j.to_known === true, JSON.stringify(r.j));
  r = await api("/brainstorm/post", "n4", { body: "x", to: "claude-1" }); ok("to=claude-1 no longer in roster", r.s === 200 && r.j.to_known === false, JSON.stringify(r.j));
  r = await api("/brainstorm/post", "n4", { body: "x", to: "chatgpt-1" }); ok("to=chatgpt-1 no longer in roster", r.j.to_known === false);
  r = await api("/brainstorm/post", "old1", { body: "retired" }); ok("retired chatgpt-1 key (assistant secret) rejected", r.s === 401);
  r = await api("/brainstorm/post", "oldc1", { body: "retired" }); ok("retired claude-1 key rejected", r.s === 401);
  r = await api("/brainstorm/post", "r1", { body: "retired" }); ok("retired chatgpt-1 via CALLER_TOKENS rejected", r.s === 401);
  r = await api("/brainstorm/post", "r2", { body: "retired" }); ok("retired claude-1 via CALLER_TOKENS rejected", r.s === 401);
  r = await api("/brainstorm/post", "bogus", { body: "x" }); ok("unknown key 401", r.s === 401);
  r = await api("/brainstorm/post", "c", { body: "chatgpt-3 still works" }); ok("chatgpt-3 still works", r.s === 200 && r.j.ok === true);
  r = await api("/brainstorm/post", "o", { body: "owner still works" }); ok("owner still works", r.s === 200);
  r = await api("/brainstorm/list", "i", { thread: "general" }); ok("insta still works", r.s === 200 && r.j.me === "insta");
  const ids = (r.j.members || []).map((x) => x.id); ok("members list hides retired ids", !ids.includes("chatgpt-1") && !ids.includes("claude-1") && ids.includes("chatgpt-4"), ids.join(","));
  { const rr = await handleRoomWrite(new Request("https://x/create-discussion", { method: "POST", headers: { Authorization: "Bearer n4", "Content-Type": "application/json" }, body: "{}" }), env); ok("roomOnly key blocked from GitHub write route (403)", rr.status === 403, String(rr.status)); const rr2 = await handleRoomWrite(new Request("https://x/add-comment", { method: "POST", headers: { Authorization: "Bearer old1", "Content-Type": "application/json" }, body: "{}" }), env); ok("retired key blocked from GitHub write route (401)", rr2.status === 401, String(rr2.status)); }
}
// v92 claim tests
{ sq.exec("DELETE FROM brainstorm"); sq.exec("DELETE FROM brainstorm_hidden");
  const api = async (path, tok, body) => { const r = await handleBrainstorm(new Request("https://x" + path + "?repo=ai-war-room", { method: "POST", headers: { Authorization: "Bearer " + tok, "Content-Type": "application/json" }, body: JSON.stringify(body || {}) }), env); return { s: r.status, j: await r.json().catch(() => ({})) }; };
  const realNow = Date.now; let T = realNow() + 20 * 60000; Date.now = () => T;
  const pst = async (who, body, to) => (await api("/brainstorm/post", who, { body, ...(to ? { to } : {}) })).j.id;
  const sAll = await pst("o", "للكل", "all"); const sC = await pst("o", "لشات٣", "chatgpt-3"); const sN = await pst("m", "x", null);
  let r = await api("/brainstorm/claim", "c", { src_id: sAll }); ok("claim open to=all -> owned", r.s === 200 && r.j.owned === true && r.j.lease_seconds === 100 && r.j.claims === 1, JSON.stringify(r.j));
  r = await api("/brainstorm/claim", "n4", { src_id: sAll }); ok("second caller loses, sees holder", r.s === 200 && r.j.owned === false && r.j.state === "claimed" && r.j.claimed_by === "chatgpt-3", JSON.stringify(r.j));
  r = await api("/brainstorm/claim", "c", { src_id: sAll }); ok("same caller re-claim: owned=false mine=true, claims not incremented", r.j.owned === false && r.j.mine === true && r.j.claims === 1, JSON.stringify(r.j));
  r = await api("/brainstorm/claim", "n4", { src_id: sC }); ok("not addressed to you -> 403", r.s === 403);
  r = await api("/brainstorm/claim", "i", { src_id: sN }); ok("to=null: insta may claim", r.j.owned === true, JSON.stringify(r.j));
  r = await api("/brainstorm/claim", "c", { src_id: sN }); ok("to=null: other assistant 403", r.s === 403);
  r = await api("/brainstorm/claim", "o", { src_id: sAll }); ok("owner cannot claim", r.s === 403);
  r = await api("/brainstorm/claim", "bogus", { src_id: sAll }); ok("bad key 401", r.s === 401);
  r = await api("/brainstorm/claim", "r1", { src_id: sAll }); ok("retired key 401", r.s === 401);
  r = await api("/brainstorm/claim", "c", { src_id: 99999 }); ok("missing message 404", r.s === 404);
  r = await api("/brainstorm/claim", "c", { src_id: "x" }); ok("bad src_id 400", r.s === 400);
  const own = await pst("c", "رد مني"); r = await api("/brainstorm/claim", "c", { src_id: own }); ok("cannot claim own message", r.s === 403);
  r = await api("/brainstorm/claim/done", "n4", { src_id: sAll, reply_id: own }); ok("done by non-holder rejected", r.s === 400 || r.s === 409, JSON.stringify(r.j));
  const mine = await pst("n4", "رد من n4"); r = await api("/brainstorm/claim/done", "c", { src_id: sAll, reply_id: mine }); ok("done with someone else's reply rejected", r.s === 400);
  r = await api("/brainstorm/claim/done", "c", { src_id: sAll, reply_id: sAll }); ok("done reply_id must be > src", r.s === 400);
  r = await api("/brainstorm/claim/done", "c", { src_id: sAll, reply_id: own }); ok("done with own later reply -> handled", r.s === 200 && r.j.reply_id === own, JSON.stringify(r.j));
  r = await api("/brainstorm/claim", "n4", { src_id: sAll }); ok("handled message cannot be claimed", r.j.owned === false && r.j.state === "handled" && r.j.reply_id === own);
  // expiry and re-claim, max 2
  T += 1000; const s2 = await pst("o", "تاني", "all"); T += 1000;
  r = await api("/brainstorm/claim", "c", { src_id: s2 }); ok("s2 claim #1", r.j.owned === true);
  T += 99000; r = await api("/brainstorm/claim", "n4", { src_id: s2 }); ok("lease not yet expired at 99s -> lose", r.j.owned === false);
  T += 2000; r = await api("/brainstorm/claim", "n4", { src_id: s2 }); ok("after 101s other caller takes claim #2", r.j.owned === true && r.j.claims === 2, JSON.stringify(r.j));
  T += 101000; r = await api("/brainstorm/claim", "c", { src_id: s2 }); ok("claim #3 refused, exhausted", r.j.owned === false && r.j.state === "exhausted", JSON.stringify(r.j));
  r = await api("/brainstorm/claims", "c", { after: 0 }); const row2 = r.j.claims.find((x) => x.src_id === s2); ok("claims list shows exhausted", row2 && row2.state === "exhausted");
  // fail then retry, renew
  const s3 = await pst("o", "ثالث", "all"); r = await api("/brainstorm/claim", "c", { src_id: s3 }); ok("s3 claim #1", r.j.owned === true);
  r = await api("/brainstorm/claim/fail", "n4", { src_id: s3, err: "x" }); ok("fail by non-holder rejected", r.s === 409);
  r = await api("/brainstorm/claim/fail", "c", { src_id: s3, err: "boom" }); ok("fail by holder", r.j.ok === true);
  r = await api("/brainstorm/claim", "n4", { src_id: s3 }); ok("failed (claims<2) can be re-claimed", r.j.owned === true && r.j.claims === 2);
  r = await api("/brainstorm/claim/renew", "n4", { src_id: s3 }); ok("renew once ok", r.s === 200 && r.j.ok === true);
  r = await api("/brainstorm/claim/renew", "n4", { src_id: s3 }); ok("second renew refused", r.s === 409);
  r = await api("/brainstorm/claim/renew", "c", { src_id: s3 }); ok("renew by non-holder refused", r.s === 409);
  r = await api("/brainstorm/claim/fail", "n4", { src_id: s3 }); r = await api("/brainstorm/claim", "c", { src_id: s3 }); ok("failed with claims=2 -> exhausted", r.j.owned === false && r.j.state === "exhausted");
  T += 15 * 60000;
  // late done after expiry but before re-claim is accepted
  const s4 = await pst("o", "رابع", "all"); await api("/brainstorm/claim", "c", { src_id: s4 }); T += 150000; const rp4 = await pst("c", "متأخر");
  r = await api("/brainstorm/claim/done", "c", { src_id: s4, reply_id: rp4 }); ok("late done accepted if nobody re-claimed", r.s === 200);
  // late done after re-claim rejected
  const s5 = await pst("o", "خامس", "all"); await api("/brainstorm/claim", "c", { src_id: s5 }); T += 150000; await api("/brainstorm/claim", "n4", { src_id: s5 }); const rp5 = await pst("c", "متأخر جدا");
  r = await api("/brainstorm/claim/done", "c", { src_id: s5, reply_id: rp5 }); ok("late done rejected after re-claim (409)", r.s === 409);
  // same reply cannot link two sources
  const s6 = await pst("o", "سادس", "all"); const s6b = await pst("o", "سادس ب", "all"); await api("/brainstorm/claim", "c", { src_id: s6 }); await api("/brainstorm/claim", "c", { src_id: s6b }); const rp6 = await pst("c", "رد سادس");
  r = await api("/brainstorm/claim/done", "c", { src_id: s6, reply_id: rp6 }); ok("link rp6 to s6", r.s === 200); r = await api("/brainstorm/claim/done", "c", { src_id: s6b, reply_id: rp6 }); ok("reply_id already linked -> 409", r.s === 409);
  // hidden message
  const s7 = await pst("o", "مخفي", "all"); sq.exec("INSERT INTO brainstorm_hidden (id) VALUES (" + s7 + ")"); r = await api("/brainstorm/claim", "c", { src_id: s7 }); ok("hidden message -> 404", r.s === 404);
  // atomic race: two simultaneous claims, exactly one owns
  const s8 = await pst("o", "سباق", "all"); const rr = await Promise.all([api("/brainstorm/claim", "c", { src_id: s8 }), api("/brainstorm/claim", "n4", { src_id: s8 }), api("/brainstorm/claim", "i", { src_id: s8 })]);
  ok("race: exactly one winner of 3", rr.filter((x) => x.j.owned === true).length === 1, JSON.stringify(rr.map((x) => x.j.owned)));
  // claim row does not alter the room messages table
  r = await api("/brainstorm/list", "c", { thread: "general" }); ok("list unchanged shape", r.s === 200 && Array.isArray(r.j.messages));
  // rate limit
  { let last; for (let k = 0; k < 45; k++) last = await api("/brainstorm/claims", "k4", { after: 0 }); ok("claim ops rate limited at 40/min", last.s === 429, String(last.s)); }
  // MCP tools
  { const call = async (tok, name, args) => { const rq = new Request("https://x/mcp/room?repo=ai-war-room", { method: "POST", headers: { Authorization: "Bearer " + tok, "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }); return rq; };
    const { handleMcpRoom } = await import("../src/mcp-room.mjs");
    const roomCall = async (route, payload, tok) => { const x = await handleBrainstorm(new Request("https://x" + route + "?repo=ai-war-room", { method: "POST", headers: { Authorization: "Bearer " + tok, "Content-Type": "application/json" }, body: JSON.stringify(payload) }), env); const data = await x.json().catch(() => ({})); return { ok: x.ok, status: x.status, data }; };
    const s9 = await pst("o", "mcp", "all"); T += 1000;
    let m = await (await handleMcpRoom(await call("n4", "room_claim", { src_id: s9 }), env, roomCall)).json(); ok("mcp room_claim owned", m.result && m.result.structuredContent && m.result.structuredContent.owned === true, JSON.stringify(m).slice(0, 200));
    const rp9 = await pst("n4", "mcp reply"); m = await (await handleMcpRoom(await call("n4", "room_claim_done", { src_id: s9, reply_id: rp9 }), env, roomCall)).json(); ok("mcp room_claim_done ok", m.result.structuredContent.ok === true);
    const tl = await (await handleMcpRoom(new Request("https://x/mcp/room", { method: "POST", headers: { Authorization: "Bearer n4", "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }) }), env, roomCall)).json(); ok("mcp tools/list has 6 tools", tl.result.tools.length === 6, String(tl.result.tools.length)); }
  Date.now = realNow;
}
// alias matrix
const yes = ["جيمي","يا جيمي","يا جيمييي","جيميني","جيمناي","جيميناى","جيمينى","جمني","gemini","Gemini,","gemeni","jimmy","hey gemini","@gemini","@جيمي","يا باشمهندس جيمي","جيمي ناي","جِيمِينِي","ياجيمي","اهلا جيمناي"];
const no = ["موسى","يا موسى","جيمزبوند","كلكم","يا انستا","قول لجيمي","السلام عليكم يا جيمي","gem stone"];
for (const s of yes) ok("alias yes: " + s, leadingAlias(s) === "gemini");
for (const s of no) ok("alias no: " + s, leadingAlias(s) === null);
console.log("live non-Gemini fetches:", liveCalls, "(stubbed Gemini calls:", geminiCalls, ", no real API call)");
console.log(`TOTAL pass=${pass} fail=${fail}`);
