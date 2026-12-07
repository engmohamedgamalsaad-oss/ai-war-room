/* Council screen logic (phase 2, draft). Pure helpers, no DOM, no network: the fixed cast of assistants
   (name + fixed color, matching the room bubble palette), the per-assistant voice character (pitch/rate
   starting points for the browser speech voice), the speaker state cycle, and the discussion rotation.
   Browser and Node both load this file; tests run it standalone. */
(function (root) {
  "use strict";

  // Fixed cast: id -> { name, color, pitch, rate }. Colors match BR_PAL av in room.js. Pitch/rate are
  // character starting points (1 = neutral); the device voice decides how audible the difference is.
  var COUNCIL = [
    { id: "claude-1",  name: "كلود",        color: "#d1569a", pitch: 1.0,  rate: 1.0  },
    { id: "chatgpt-1", name: "شاتي 1",       color: "#10a37f", pitch: 1.15, rate: 1.05 },
    { id: "chatgpt-2", name: "شاتي 2",       color: "#8aa62a", pitch: 1.2,  rate: 1.08 },
    { id: "chatgpt-3", name: "شاتي 3",       color: "#1f9a9a", pitch: 1.1,  rate: 1.02 },
    { id: "gemini",    name: "جيميناي",      color: "#4f6fe0", pitch: 0.9,  rate: 0.95 },
    { id: "deepseek",  name: "ديب سيك",     color: "#2d9bb5", pitch: 1.25, rate: 1.1  },
    { id: "codex",     name: "كودكس",       color: "#4a5690", pitch: 0.95, rate: 1.0  },
    { id: "grok",      name: "جروك",        color: "#e07a2f", pitch: 0.8,  rate: 1.05 },
    { id: "insta",     name: "انستا",       color: "#b3261e", pitch: 1.05, rate: 1.0  },
    { id: "musa",      name: "موسى ألفا",   color: "#7a6200", pitch: 0.85, rate: 0.95 },
    { id: "musa-b",    name: "موسى بيتا",   color: "#7a6200", pitch: 0.9,  rate: 1.0  }
  ];

  function councilVoiceFor(id) {
    var f = String(id || "").replace(/-\d+$/, "");
    var hit = COUNCIL.filter(function (c) { return c.id === id || c.id.replace(/-\d+$/, "") === f; })[0];
    if (hit) return hit;
    return { id: String(id || "other"), name: String(id || "مساعد"), color: "#14264a", pitch: 1.0, rate: 1.0 };
  }

  // The three states a member shows. listening = waiting for the owner's word, thinking = preparing,
  // speaking = the active talker in the center.
  var STATES = ["listening", "thinking", "speaking"];
  function nextState(s) { var i = STATES.indexOf(s); return STATES[(i + 1) % STATES.length]; }

  // Deterministic rotation for a group discussion: start at a member and walk the cast in order.
  function rotation(cast, startIndex) {
    var n = (cast || COUNCIL).length, out = [];
    for (var i = 0; i < n; i++) out.push((startIndex + i) % n);
    return out;
  }

  // Split a pasted discussion into turns: each line "الاسم: الكلام" maps to a cast member when the name
  // matches; unmatched lines go to the previous speaker (or the first member). Lines without any text
  // are dropped.
  function parseTurns(text, cast) {
    var list = cast || COUNCIL, turns = [], cur = null;
    String(text || "").split(/\n+/).forEach(function (line) {
      line = line.replace(/^\s+|\s+$/g, "");
      if (!line) return;
      var m = /^([^:：]{1,30})[:：]\s*(.+)$/.exec(line), member = null, body = line;
      if (m) {
        var who = m[1].replace(/\s+/g, "");
        member = list.filter(function (c) { return c.name.replace(/\s+/g, "") === who || c.id === who; })[0] || null;
        if (member) body = m[2];
      }
      if (member) { cur = member.id; turns.push({ id: member.id, body: body }); }
      else if (cur) turns.push({ id: cur, body: line });
      else turns.push({ id: list[0].id, body: line });
    });
    return turns;
  }

  // Recorded clips (VoiceTut-TTS, see audio/README.md). A clip plays only for its fixed line: the line text must match
  // exactly (whitespace collapsed), spoken by the matching assistant. Anything else uses the normal voice.
  var CLIPS = [
    { id: "musa", src: "audio/welcome-ahmed.mp3", voice: "Ahmed", text: "أهلاً يا محمد — دي نسخة موسى ألفا من شاشة مجلس المساعدين. جرّب تدوس على دايرة، أو على المايك، أو على نقاش جماعي." },
    { id: "musa", src: "audio/musa-ahmed.mp3", voice: "Ahmed", text: "أنا موسى ألفا. التصميم ده مركز على الوضوح: المتكلم في النص، والحالة مكتوبة، والمايك بمراجعة قبل الإرسال." },
    { id: "gemini", src: "audio/gemini-hadeer.mp3", voice: "Hadeer", text: "أنا جيمي. الشاشة دي بتخلي التركيز على اللي بيتكلم، والموجة بتوضح مستوى الصوت لحظياً." },
    { id: "chatgpt", src: "audio/chat-mariam.mp3", voice: "Mariam", text: "أنا شات. الواجهة هادية وواضحة، والحالة مكتوبة مش بس لون، وفيه زر كتم وتقليل حركة." },
    { id: "claude",  src: "audio/claude-sarah.mp3", voice: "Sarah", text: "أنا كلود. الأولوية عندي للوضوح والتحكم والخصوصية: مفيش تسجيل مستمر ولا إرسال قبل المراجعة." }
  ];
  function normLine(t) { return String(t || "").replace(/\s+/g, " ").replace(/^\s+|\s+$/g, ""); }
  function clipFor(id, text) {
    var f = String(id || "").replace(/-\d+$/, ""), n = normLine(text);
    return CLIPS.filter(function (c) { return c.id === f && normLine(c.text) === n; })[0] || null;
  }

  var API = { CLIPS: CLIPS, clipFor: clipFor, COUNCIL: COUNCIL, STATES: STATES, councilVoiceFor: councilVoiceFor, nextState: nextState, rotation: rotation, parseTurns: parseTurns };
  root.CouncilLogic = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})(typeof window !== "undefined" ? window : globalThis);
