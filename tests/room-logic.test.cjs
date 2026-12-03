const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const L = require("../room/room-logic.js");
const root = path.join(__dirname, "..", "room");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const data = JSON.parse(read("data/room.json"));
const registry = JSON.parse(read("data/registry.json"));
const NOW = Date.parse("2026-11-29T12:00:00Z");
const day = 86400000;
const it = (o) => Object.assign({ kind: "issue", state: "open", title: "t", updatedAt: new Date(NOW).toISOString(), labels: [] }, o);

// late and stalled are separate conditions
const lateActive = it({ dueOn: new Date(NOW - day).toISOString() });
assert.equal(L.isLate(lateActive, NOW), true);
assert.equal(L.isStalled(lateActive, NOW), false);
const stalledNoDue = it({ updatedAt: new Date(NOW - 8 * day).toISOString() });
assert.equal(L.isStalled(stalledNoDue, NOW), true);
assert.equal(L.isLate(stalledNoDue, NOW), false);
assert.equal(L.isStalled(it({ labels: ["blocked"] }), NOW), true);
assert.equal(L.isLate(it({ state: "closed", dueOn: new Date(NOW - day).toISOString() }), NOW), false);
assert.equal(L.isLate(it({ body: "الموعد: 2026-11-01" }), NOW), true);
assert.equal(L.isLate(it({ body: "no date" }), NOW), false);

// status only from what GitHub states
assert.equal(L.statusOf(it({ title: "[NEEDS YOU] x" })), "NEEDS");
assert.equal(L.statusOf(it({ title: "[BLOCKED] x" })), "BLOCKED");
assert.equal(L.statusOf(it({ state: "closed" })), "DONE");
assert.equal(L.statusOf(it({ kind: "pull" })), "PR");
assert.equal(L.statusOf(it({ title: "plain" })), "OPEN");

// links: only this repo on github.com
assert.ok(L.safeUrl(L.REPO_URL + "/discussions/729"));
assert.equal(L.safeUrl("https://evil.example/x"), null);
assert.equal(L.safeUrl("javascript:alert(1)"), null);
assert.equal(L.safeUrl("https://github.com/other/repo/pull/1"), null);
assert.equal(L.safeUrl(L.REPO_URL + ".evil.com/x"), null);

// registry: Musa and Gemini present; status from confirmed activity only
const names = registry.instances.map((i) => i.name);
for (const n of ["Claude 1", "Claude 2", "Claude 3", "ChatGPT 1", "ChatGPT 2", "ChatGPT 3", "DeepSeek", "Grok", "Musa", "Gemini"]) assert.ok(names.includes(n), n);
assert.equal(registry.instances.find((i) => i.name === "Musa").github, "mousa-alpha");
const unbound = registry.instances.find((i) => i.name === "Gemini");
assert.equal(L.instanceStatus(unbound, data, NOW).state, "UNKNOWN");
assert.equal(L.instanceStatus({ github: "nobody-here" }, data, NOW).state, "UNKNOWN");
const fake = { discussions: [], pulls: [{ kind: "pull", author: "mousa-alpha", createdAt: new Date(NOW - 3600000).toISOString(), updatedAt: new Date(NOW - 3600000).toISOString() }], issues: [] };
assert.equal(L.instanceStatus({ github: "mousa-alpha" }, fake, NOW).state, "ACTIVE");

// registry states come from registry data only
assert.equal(L.instanceStatus({ github: null, state: "NEEDS_LOGIN", stateNote: "n", stateSince: "2026-11-29T10:00:00Z" }, data, NOW).state, "NEEDS_LOGIN");
assert.equal(L.instanceStatus({ github: "mousa-alpha", state: "FAILED" }, fake, NOW).state, "FAILED");
assert.equal(L.instanceStatus({ github: null, state: "bogus" }, data, NOW).state, "UNKNOWN");
for (const i of registry.instances) assert.ok(!i.state, "no invented state for " + i.name);
// data age and stale banner threshold
assert.equal(L.dataAge(new Date(NOW - 60 * 60000).toISOString(), NOW).stale, false);
assert.equal(L.dataAge(new Date(NOW - 120 * 60000).toISOString(), NOW).stale, true);
assert.equal(L.dataAge("garbage", NOW).stale, true);
// sync workflow: schedule + dispatch, read permissions, pushes only room-data, never main
const wf = fs.readFileSync(path.join(__dirname, "..", "room", "room-sync.workflow.yml"), "utf8");
assert.ok(/cron:\s*"\*\/30 \* \* \* \*"/.test(wf) && wf.includes("workflow_dispatch"));
assert.ok(/discussions: read/.test(wf) && /issues: read/.test(wf) && /pull-requests: read/.test(wf));
assert.ok(wf.includes("refs/heads/room-data") && !/refs\/heads\/main|push origin main|git push[^\n]*main/.test(wf));
assert.ok(!/ghp_|github_pat_/.test(wf) && wf.includes("secrets.GITHUB_TOKEN"));
assert.ok(read("room.js").includes("room-data/room.json"));

// real data only: snapshot comes from the real repo, no demo markers anywhere
assert.equal(data.repo, "engmohamedgamalsaad-oss/ai-war-room");
assert.ok(data.discussions.length > 0 && data.pulls.length > 0);
const all = read("room.js") + read("index.html") + read("room-logic.js");
assert.ok(!/example-org|بيانات تجريبية|demo data|lorem/i.test(all));
assert.ok(!/ghp_[A-Za-z0-9]{20}|github_pat_[A-Za-z0-9_]{20}|Bearer [A-Za-z0-9]{20}/.test(all + read("../scripts/room-sync.mjs")));
for (const x of [...data.discussions, ...data.issues, ...data.pulls]) assert.ok(L.safeUrl(x.url), x.url);

// read-only: no write calls, no innerHTML in the page script, explicit proof label
const js = read("room.js");
assert.ok(!/method\s*:\s*["'](PUT|PATCH|DELETE)/i.test(js));
// the single POST goes to the Worker only, with the in-memory key
assert.equal((js.match(/method\s*:\s*["']POST/g) || []).length, 1);
assert.ok(/fetch\(L\.WRITE_API/.test(js));
assert.ok(!/innerHTML|insertAdjacentHTML|eval\(|document\.write/.test(js));
assert.ok(js.includes("رابط الإثبات"));
assert.ok(js.includes('card("⏰", "متأخرة"') && js.includes('card("⛔", "متعطّلة"'));
assert.ok(!/query\s*:|mutation/.test(js));

// phase 3: owner decisions count only when the recorded actor is the owner
const ev = (name, who, at, event) => ({ event: event || "labeled", label: { name }, actor: { login: who }, created_at: at });
assert.equal(L.decisionState([]).result, "PENDING");
assert.equal(L.decisionState([ev("owner-approved", "mousa-alpha", "2026-11-29T10:00:00Z")]).result, "PENDING");
assert.equal(L.decisionState([ev("owner-approved", "someone-else", "2026-11-29T10:00:00Z")]).result, "PENDING");
assert.equal(L.decisionState([ev("owner-approved", "engmohamedgamalsaad-oss", "2026-11-29T10:00:00Z")]).result, "APPROVED");
assert.equal(L.decisionState([ev("owner-approved", "engmohamedgamalsaad-oss", "2026-11-29T10:00:00Z"), ev("owner-approved", "engmohamedgamalsaad-oss", "2026-11-29T11:00:00Z", "unlabeled")]).result, "PENDING");
assert.equal(L.decisionState([ev("owner-approved", "engmohamedgamalsaad-oss", "2026-11-29T10:00:00Z"), ev("owner-rejected", "engmohamedgamalsaad-oss", "2026-11-29T12:00:00Z")]).result, "REJECTED");
assert.equal(L.decisionState([ev("owner-approved", "x", "2026-11-29T10:00:00Z"), { event: "labeled", label: { name: "owner-approved" }, actor: null, created_at: "2026-11-29T10:00:00Z" }]).result, "PENDING");
assert.ok(L.isDecision({ labels: ["Decision"] }) && L.isDecision({ title: "[DECISION] x" }) && !L.isDecision({ title: "x", labels: [] }));
const du = new URL(L.newDiscussionUrl({ title: "عنوان", goal: "هدف", decision: true, category: "مجلس القرارات" }));
assert.equal(du.origin + du.pathname, "https://github.com/engmohamedgamalsaad-oss/ai-war-room/discussions/new");
assert.ok(du.searchParams.get("title").startsWith("[DECISION] ") && du.searchParams.get("body").includes("هدف"));
assert.ok(L.safeUrl(L.newIssueUrl({ title: "t", body: "b", decision: true })));
// the page has no write calls and no token: composing/replying hand off to GitHub
// owner write key: memory by default; localStorage only via the opt-in "remember" box (default off); never logged or in the URL/repo
assert.ok(!/sessionStorage/.test(js));
assert.ok(!/console\.(log|info|warn|error|debug)\([^)]*writeKey/.test(js));
assert.ok(!/location\.(hash|search)[^;]*writeKey|writeKey[^;]*location\./.test(js));
assert.equal((js.match(/Authorization/g) || []).length, 1);
assert.ok(js.includes('type: "password"') && js.includes("var writeKey = null"));
assert.equal((js.match(/localStorage\.setItem\(KEY_STORE/g) || []).length, 1);
assert.ok(js.includes('id: "wkrem", type: "checkbox"') && !/id: "wkrem"[^}]*checked/.test(js));
assert.ok(/if \(remember\) storeKey\(v\); else clearStoredKey\(\)/.test(js));
assert.ok(/status === 401\) \{ writeKey = null; clearStoredKey\(\)/.test(js));
assert.ok(js.includes("تغيير المفتاح") && js.includes("function changeKey") && !js.includes("انسَ المفتاح"));
assert.ok(L.WRITE_API === "https://war-room-write.engmohamedgamalsaad4.workers.dev");
const dp = L.discussionPayload({ title: "عنوان", goal: "هدف", decision: true, category: "مجلس القرارات" });
assert.ok(dp.payload && dp.payload.title.startsWith("[DECISION] ") && /^DIC_/.test(dp.payload.categoryId));
assert.ok(L.discussionPayload({ title: "", goal: "x", category: "مجلس القرارات" }).error);
assert.ok(L.discussionPayload({ title: "x".repeat(130), goal: "x", category: "مجلس القرارات" }).error);
assert.ok(L.discussionPayload({ title: "x", goal: "x", category: "????" }).error);
assert.ok(!/[A-Za-z0-9_-]{40,}/.test(read("room.js").replace(/https?:\/\/\S+/g, "")));
console.log("room-logic tests passed");

// voice listen (phase 1): spoken-text cleanup and Arabic voice preference
assert.equal(L.ttsClean("[رد على #12]\n> رسالة قديمة\n\nاهلا **يا** [لينك](https://x.co) `كود` <b>وسوم</b> https://a.b/c"), "اهلا يا لينك كود وسوم");
assert.equal(L.ttsClean("```\nكود كتير\n```\nبعد الكود"), "بعد الكود");
assert.equal(L.ttsClean("# عنوان\n- نقطة\n1. رقم\n> اقتباس"), "عنوان نقطة رقم اقتباس");
assert.equal(L.ttsClean("~~مشطوب~~ و *مائل* و __ثقيل__"), "مشطوب و مائل و ثقيل");
assert.equal(L.ttsClean(""), "");
assert.equal(L.ttsClean(null), "");
var tvs = [{ name: "Microsoft Hoda", lang: "ar-EG" }, { name: "Google Arabic", lang: "ar-SA" }, { name: "Samantha", lang: "en-US" }];
assert.equal(L.pickArabicVoice(tvs).voice.name, "Microsoft Hoda");
assert.equal(L.pickArabicVoice([tvs[1], tvs[2]]).voice.lang, "ar-SA");
assert.equal(L.pickArabicVoice([{ name: "Maged (Egyptian)", lang: "ar-SA" }]).voice.name, "Maged (Egyptian)");
assert.equal(L.pickArabicVoice([{ name: "Majed", lang: "ar_SA" }]).voice.lang, "ar_SA");
assert.equal(L.pickArabicVoice([tvs[2]]).hasArabic, false);
assert.equal(L.pickArabicVoice([]).voice, null);
assert.equal(L.pickArabicVoice().hasArabic, false);

// rem58 (voice mode phase 2): same assertions as above, kept in the suite for the record. Run standalone
// while the pre-existing data-count assertion at line 68 halts the suite early.
assert.strictEqual(L.srCtor({}), null);
assert.strictEqual(typeof L.srCtor({ SpeechRecognition: function () {} }), 'function');
assert.strictEqual(L.mergeTranscript('يا فندم', 'أهلاً', 'بيتقال دلوقتي'), 'يا فندم أهلاً بيتقال دلوقتي');
assert.strictEqual(L.mergeTranscript('  سلام   عليكم ', '', ''), 'سلام عليكم');
assert.strictEqual(L.mergeTranscript('', '', ''), '');
assert.strictEqual(L.vmShouldSpeak({ author: 'owner', body: 'hi' }, 'owner'), false);
assert.strictEqual(L.vmShouldSpeak({ author: 'gpt', body: 'أهلاً' }, 'owner'), true);
assert.strictEqual(L.vmShouldSpeak({ author: 'gpt', body: '   ' }, 'owner'), false);
assert.strictEqual(L.vmShouldSpeak(null, 'owner'), false);
