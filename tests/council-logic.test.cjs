// Council screen logic tests (phase 2, draft). Standalone: node tests/council-logic.test.cjs
const assert = require("node:assert/strict");
const CL = require("../room/council-logic.js");

// fixed cast: unique ids, unique colors, every member has name/pitch/rate
const ids = CL.COUNCIL.map(c => c.id), colors = CL.COUNCIL.map(c => c.color);
assert.strictEqual(new Set(ids).size, ids.length);
// Musa Beta deliberately shares Musa Alpha's color (owner request, 7 Dec 2026): same model, same marker.
const castColors = CL.COUNCIL.filter(c => c.id !== "musa-b").map(c => c.color);
assert.strictEqual(new Set(castColors).size, castColors.length);
CL.COUNCIL.forEach(c => { assert.ok(c.name); assert.ok(c.pitch > 0 && c.pitch <= 2); assert.ok(c.rate > 0 && c.rate <= 2); });

// councilVoiceFor: exact, family (claude-2 -> claude color family is not in the cast but the fallback works), fallback
assert.strictEqual(CL.councilVoiceFor("gemini").color, "#4f6fe0");
assert.strictEqual(CL.councilVoiceFor("claude-1").pitch, 1.0);
assert.strictEqual(CL.councilVoiceFor("unknown-bot").id, "unknown-bot");
assert.strictEqual(CL.councilVoiceFor(null).pitch, 1.0);

// state cycle
assert.strictEqual(CL.nextState("listening"), "thinking");
assert.strictEqual(CL.nextState("thinking"), "speaking");
assert.strictEqual(CL.nextState("speaking"), "listening");

// rotation covers the whole cast exactly once, starting anywhere
const rot = CL.rotation(CL.COUNCIL, 3);
assert.deepStrictEqual([...rot].sort((a, b) => a - b), CL.COUNCIL.map((_, i) => i));
assert.strictEqual(rot[0], 3);

// parseTurns: named lines, continuation lines, unknown names, empty input
const t = CL.parseTurns("كلود: أول كلام\nتكملة من غير اسم\nجيميناي: رد تاني\n\nحد مش معروف: يتنسب لجيميناي");
assert.strictEqual(t.length, 4);
assert.strictEqual(t[0].id, "claude-1");
assert.strictEqual(t[1].id, "claude-1");
assert.strictEqual(t[2].id, "gemini");
assert.strictEqual(t[3].id, "gemini"); // unknown name falls to the current speaker
assert.strictEqual(CL.parseTurns("").length, 0);
assert.strictEqual(CL.parseTurns("سطر واحد من غير اسم")[0].id, CL.COUNCIL[0].id);

// recorded clips: exact fixed line + matching assistant only
assert.strictEqual(CL.clipFor("musa", CL.CLIPS[1].text).src, "audio/musa-ahmed.mp3");
assert.strictEqual(CL.clipFor("chatgpt-2", "  " + CL.CLIPS[3].text + "\n").src, "audio/chat-mariam.mp3");
assert.strictEqual(CL.clipFor("claude-1", CL.CLIPS[3].text), null); // wrong speaker
assert.strictEqual(CL.clipFor("gemini", "جملة تانية"), null);
// Claude = Sarah: only for its own fixed line
assert.strictEqual(CL.clipFor("claude-1", CL.CLIPS[4].text).src, "audio/claude-sarah.mp3");
assert.strictEqual(CL.clipFor("claude-2", " " + CL.CLIPS[4].text + " ").voice, "Sarah");
assert.strictEqual(CL.clipFor("claude-1", CL.CLIPS[1].text), null); // Musa's line, not Claude's
assert.strictEqual(CL.CLIPS[4].id, "claude");
CL.CLIPS.forEach(function (c) { assert.ok(require("fs").existsSync(require("path").join(__dirname, "..", "room", c.src)), c.src); });

console.log("council tests passed");
