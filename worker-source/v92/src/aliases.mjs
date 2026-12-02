// v89: owner recipient helpers. Alias matching for Gemini (first words of an owner message) and the effective-body rule shared by the post handler and the Gemini hook.
export function normAlias(v) {
  return String(v || "").normalize("NFKC").toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")   // tashkeel, superscript alef, tatweel
    .replace(/[أإآٱ]/g, "ا").replace(/[ىئي]/g, "ي").replace(/ة/g, "ه").replace(/[ؤ]/g, "و").replace(/ک/g, "ك").replace(/گ/g, "ج")
    .replace(/(.)\1+/g, "$1")                                    // collapse repeats (جيمييي, gemmini)
    .replace(/[^\p{L}\p{N}]/gu, "");
}
const GEMINI_RAW = [
  // Arabic
  "جيمي","جيمني","جيميني","جيمناي","جيميناي","جيميناى","جيمينى","جيمنى","جيمنيي","جيمناى","جيميني","جيمينا","جيمنا","جيميا","جيمو","جيمين","جيميه","جيميني","جيمينيه","جيمنيه","جيميني","جيمايني","جيماني","جيميناي",
  "جمني","جميني","جمناي","جميناي","جمنى","جمينى","جمينا","جمنا","جمي","جمين","جيمنا","جيمنايي","جيمينيي","جيمنايه","جيميني فلاش","جيميني لايت","جيمي ناي","جيمي ني","جيم ناي","جيم ني","جيمينى","جمناى","جيميناي","جيمناي","جيمنايي",
  "جمنايي","جيمنيه","جيميناى","جيمنين","جيمنيني","جيمنو","جيميني","جيمو","جيمي","جيميوو","جيميهه","جيميشو","جيميتو","جيمايي","جيميناااي",
  "جيميناي","جيمينه","جيمنه","جميني","جيمنى","جيمينايي","جيمينه","جيميننا","جميناى","جيمنئ","جيميني","جيمنائ","جيمناء","جيميناء","جيميني","جيميني",
  "جيميناي فلاش","جيميني فلاش لايت","جيمني فلاش","جيمناي فلاش","جيمي فلاش","جيمي لايت",
  // English / transliterations
  "gemini","gemeni","geminy","gemni","gemin","gemine","geminie","geminai","gemminy","gemmini","gimini","giminy","gimni","gimeni","gimnai",
  "jemini","jeminy","jemeni","jemni","jemnai","jeminai","jimini","jiminy","jimeni","jimni","jimnai","jiminai","jimmy","jimy","jimi","jimmi","jemmy","jemi","jemy","gemi","gemy","gemmy","gimmy","gimi","gmini","gmni","gmn","jmini","jmni",
  "geminiflash","geminiflashlite","gemini31","gemini3","gemini25","gemini2","geminipro","gemini-flash-lite","gemini flash lite","gemini flash","gemini lite","google gemini","googlegemini","gemini ai","geminiai","gemini bot","geminibot","gemini google","ai gemini",
  "جوجل جيميني","جوجل جيمناي","جوجل جيمني","جيميني جوجل","جيميني ai","جيميني بوت","جيمي بوت","جيمي ai","gemini assistant","gemini-assistant","@gemini","@جيمي","@جيميني","@جيمناي","@جيميناي",
];
const GEMINI_SET = new Set(GEMINI_RAW.map(normAlias).filter(Boolean));
const OPENERS = new Set(["يا","يااا","ya","yaa","yo","hey","hi","hello","ok","okay","اهلا","مرحبا","هاي","هلا","ايه","يا استاذ","استاذ","يا اخ","يا بشمهندس","باشمهندس","بشمهندس","مهندس","باشا","غالي","صديقي","حبيبي","نجم","اوكي","طيب","تمام","بص","اسمع","سمع","يا باشا","يا غالي","يا صديقي","يا حبيبي","يا نجم"].map(normAlias));
// Effective body: drop quoted lines (">") and a leading "[رد على #N ...]" / "[reply to #N ...]" header, as the Gemini hook always did.
export function effectiveBody(text) {
  const lines = String(text || "").split(/\r?\n/);
  const active = lines.filter((l) => !l.trimStart().startsWith(">"));
  const first = (active[0] || "").trimStart().toLowerCase();
  if (first.startsWith("[رد على #") || first.startsWith("[reply to #")) active.shift();
  return active.join("\n").trim();
}
// Returns "gemini" when the first words of the (effective) body name Gemini, else null.
export function leadingAlias(text) {
  const eff = effectiveBody(text).replace(/^[\s@"'“”‘’(\[{*_\-–—.,:;!؟?،]+/u, "");
  if (!eff) return null;
  const toks = eff.split(/[\s,:;!؟?،.()\[\]{}"'“”‘’]+/u).filter(Boolean).slice(0, 6);
  let i = 0;
  while (i < toks.length && i < 3 && OPENERS.has(normAlias(toks[i]))) i++;
  const cand = (j) => toks[j] === undefined ? null : toks[j];
  const t0 = cand(i), t1 = cand(i + 1), t2 = cand(i + 2);
  if (t0 === null) return null;
  const tries = [t0];
  if (t1 !== null) tries.push(t0 + " " + t1);
  if (t1 !== null && t2 !== null) tries.push(t0 + " " + t1 + " " + t2);
  for (const s of tries) if (GEMINI_SET.has(normAlias(s))) return "gemini";
  // attached "يا" / "ya" prefix: "ياجيمي", "يا@جيمي"
  const n0 = normAlias(t0);
  for (const p of ["يا", "ya", "yo", "hey"]) if (n0.startsWith(normAlias(p)) && n0.length > normAlias(p).length && GEMINI_SET.has(n0.slice(normAlias(p).length))) return "gemini";
  return null;
}
export const GEMINI_ALIAS_COUNT = GEMINI_SET.size;
