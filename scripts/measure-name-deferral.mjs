// Measures what the name-context rule costs: how many kanji words the reader defers (leaves for the model) on the
// reader sentence set, with the rule off and on, and which sentences changed.
//   node scripts/measure-name-deferral.mjs
// Sentence set = every Japanese string (containing kanji) in the eval cases (learner lines, accepted corrections,
// canned tutor openings) plus the seed scenarios' Japanese text. Deterministic; needs no keys or network.
import fs from "node:fs";
import { loadReadingIndex, readText } from "../src/reader.js";
import { parseScenariosMd } from "../src/scenarios.js";
import { GROUP_A, GROUP_B, GROUP_C, GROUP_D } from "../evals/cases/groups.mjs";
import { GROUP_E } from "../evals/cases/dialogues.mjs";
import { GROUP_G } from "../evals/cases/readings.mjs";
import { OPENINGS } from "../evals/cases/openings.mjs";
import { JUDGE_VALIDATION } from "../evals/cases/judge-validation.mjs";

const root = new URL("../", import.meta.url);
loadReadingIndex(JSON.parse(fs.readFileSync(new URL("assets/readings.json", root), "utf8")));

const KANJI = /[㐀-䶿一-鿿豈-﫿々〆]/u;
const strings = new Set();
const walk = (v) => {
  if (typeof v === "string") { for (const part of v.split(/\n+/)) if (KANJI.test(part)) strings.add(part.trim()); }
  else if (Array.isArray(v)) v.forEach(walk);
  else if (v && typeof v === "object") Object.values(v).forEach(walk);
};
[GROUP_A, GROUP_B, GROUP_C, GROUP_D, GROUP_E, GROUP_G, OPENINGS, JUDGE_VALIDATION].forEach(walk);
try {
  const parsed = parseScenariosMd(fs.readFileSync(new URL("scenarios.md", root), "utf8"));
  walk(parsed.scenarios ?? parsed);
} catch (e) { console.error("scenarios.md not included:", e.message); }

const show = (r) => r.segments.map((s) => (s.r ? `${s.t}[${s.r}]` : s.t)).join(" ");
let off = 0, on = 0, known = [0, 0], changed = [];
for (const t of strings) {
  const a = readText(t, { nameContext: false }), b = readText(t);
  off += a.deferred; on += b.deferred; known[0] += a.known; known[1] += b.known;
  if (show(a) !== show(b)) changed.push({ t, before: show(a), after: show(b), d: b.deferred - a.deferred });
}
const words = (k) => known[k] + (k ? on : off);
console.log(`sentences: ${strings.size}`);
console.log(`rule off: ${known[0]} read, ${off} deferred  (deferral rate ${(100 * off / words(0)).toFixed(2)}%)`);
console.log(`rule on:  ${known[1]} read, ${on} deferred  (deferral rate ${(100 * on / words(1)).toFixed(2)}%)`);
console.log(`cost: ${on - off >= 0 ? "+" : ""}${on - off} deferred words, ${(100 * (on / words(1) - off / words(0))).toFixed(2)} percentage points; ${changed.length} sentence(s) changed`);
const up = changed.filter((c) => c.d > 0).reduce((n, c) => n + c.d, 0), down = changed.filter((c) => c.d < 0).reduce((n, c) => n - c.d, 0);
console.log(`  of which +${up} newly deferred (name-context deferral) and -${down} newly read (verified-name whitelist)`);
for (const c of changed) console.log(`\n${c.d >= 0 ? "+" : ""}${c.d}  ${c.t}\n   off: ${c.before}\n   on:  ${c.after}`);
