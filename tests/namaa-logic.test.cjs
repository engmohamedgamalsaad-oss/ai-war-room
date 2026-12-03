// NAMAA client logic tests (draft). Standalone: node tests/namaa-logic.test.cjs
const assert = require("node:assert/strict");
const N = require("../room/namaa-logic.js");

// joinBody: data order and defaults, null reference voice, fn_index 2
const b = JSON.parse(N.joinBody("أهلاً", null, "sess1"));
assert.deepStrictEqual(b.data, ["أهلاً", null, 0.5, 0.8, 0, 0.5]);
assert.strictEqual(b.fn_index, 2);
assert.strictEqual(b.session_hash, "sess1");
const b2 = JSON.parse(N.joinBody("x", { exaggeration: 0.9, temperature: 1, cfgw: 0.3, seed: 7 }, "s"));
assert.deepStrictEqual(b2.data, ["x", null, 0.9, 1, 7, 0.3]);

// parseSse: estimation, success with url, success with path only, quota error, generic error
const est = N.parseSse('data: {"msg":"estimation","event_id":"e1","rank":0,"rank_eta":5.0}');
assert.strictEqual(est.msg, "estimation"); assert.strictEqual(est.eta, 5.0);
const ok = N.parseSse('data: {"msg":"process_completed","event_id":"e1","success":true,"output":{"data":[{"url":"https://x.hf.space/gradio_api/file=/tmp/a.wav"}]}}');
assert.strictEqual(ok.audioUrl, "https://x.hf.space/gradio_api/file=/tmp/a.wav");
const okPath = N.parseSse('data: {"msg":"process_completed","event_id":"e1","success":true,"output":{"data":[{"path":"/tmp/b.wav"}]}}');
assert.strictEqual(okPath.audioUrl, N.DEFAULT_BASE + "/gradio_api/file=/tmp/b.wav");
const quota = N.parseSse('data: {"msg":"process_completed","event_id":"e1","output":{"error":"You have exceeded your ZeroGPU runs limit.","title":"ZeroGPU quota exceeded"},"success":false}');
assert.ok(quota.error); assert.ok(N.isQuotaError(quota.error));
assert.strictEqual(quota.audioUrl, undefined);
const bad = N.parseSse('data: not json');
assert.strictEqual(bad, null);
assert.ok(!N.isQuotaError("network down"));

// fileUrl
assert.strictEqual(N.fileUrl({ url: "u" }), "u");
assert.strictEqual(N.fileUrl({ path: "/p" }), N.DEFAULT_BASE + "/gradio_api/file=/p");
assert.strictEqual(N.fileUrl({}), null);

// namaaParams: stays in range at the extremes, higher pitch -> more exaggeration
const lo = N.namaaParams({ pitch: 0.8, rate: 0.9 }), hi = N.namaaParams({ pitch: 1.25, rate: 1.1 });
[lo, hi].forEach(p => { assert.ok(p.exaggeration >= 0.2 && p.exaggeration <= 0.9); assert.ok(p.temperature >= 0.6 && p.temperature <= 1.0); assert.ok(p.cfgw >= 0.3 && p.cfgw <= 0.7); });
assert.ok(hi.exaggeration > lo.exaggeration);
assert.ok(hi.temperature > lo.temperature);
assert.deepStrictEqual(Object.keys(N.namaaParams(null)).sort(), ["cfgw", "exaggeration", "seed", "temperature"]);

// chooseSource
assert.strictEqual(N.chooseSource({}), "namaa");
assert.strictEqual(N.chooseSource({ circuitOpen: true }), "browser");
assert.strictEqual(N.chooseSource({ error: "x" }), "browser");
assert.strictEqual(N.chooseSource({ timedOut: true }), "browser");
assert.strictEqual(N.chooseSource(null), "browser");

console.log("namaa tests passed");
