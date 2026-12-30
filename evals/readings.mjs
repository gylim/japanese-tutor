// Grades the *readings* the app shows (furigana correctness), not just their presence.
// A target is a word that must appear in the tutor's output (usually inside its correction of the learner's sentence).
import { normalizeAnswer } from "../src/drill.js";

const toHira = (s) => String(s).replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
const norm = (s) => toHira(normalizeAnswer(s));
const HAS_KANJI = /[\u3400-\u4dbf\u4e00-\u9fff々〆]/;

/** Kinds where declining ("?") or writing kana is acceptable; any other shown reading must be on the accept-list. */
export const UNCERTAIN_KINDS = new Set(["name", "ateji", "rare"]);
export const KNOWN_KINDS = new Set(["known", "context"]);

/**
 * Align `surface` to the segments of one field. Returns one status per occurrence:
 *  correct / wrong (reading shown, on / off the accept-list), unread (kanji left without a reading: shown as "?"),
 *  straddle (a segment crosses the span's edge, so its reading can't be attributed to the target).
 */
export function gradeOccurrences(segs, surface, accept) {
  const text = segs.map((s) => s.t).join("");
  const spans = [];
  let pos = 0;
  for (const s of segs) {
    spans.push([pos, pos + s.t.length]);
    pos += s.t.length;
  }
  const acc = new Set(accept.map(norm));
  const out = [];
  for (let from = text.indexOf(surface); from !== -1; from = text.indexOf(surface, from + 1)) {
    const to = from + surface.length;
    const inside = segs.map((s, i) => ({ s, a: spans[i][0], b: spans[i][1] })).filter((x) => x.a < to && x.b > from);
    if (inside.some((x) => x.a < from || x.b > to)) { out.push({ status: "straddle" }); continue; }
    if (inside.some((x) => HAS_KANJI.test(x.s.t) && !x.s.r)) { out.push({ status: "unread" }); continue; }
    const reading = inside.map((x) => (HAS_KANJI.test(x.s.t) ? x.s.r : x.s.t)).join("");
    out.push({ status: acc.has(norm(reading)) ? "correct" : "wrong", reading });
  }
  return out;
}

/**
 * Worst occurrence wins (wrong > declined > correct). If the surface never appears but an accepted reading does in kana,
 * the model rewrote the word ("kana"); otherwise the word is "absent" and not evaluable.
 */
export function gradeTarget(target, fields) {
  const occ = Object.values(fields).filter(Boolean).flatMap((segs) => gradeOccurrences(segs, target.surface, target.accept));
  const has = (st) => occ.some((o) => o.status === st);
  let outcome;
  let reading = null;
  if (has("wrong")) { outcome = "wrong"; reading = occ.find((o) => o.status === "wrong").reading; }
  else if (has("unread")) outcome = "declined";
  else if (has("correct")) { outcome = "correct"; reading = occ.find((o) => o.status === "correct").reading; }
  else if (occ.length) outcome = "unknown";
  else {
    const all = norm(Object.values(fields).filter(Boolean).flat().map((s) => s.t).join(""));
    outcome = target.accept.some((r) => all.includes(norm(r))) ? "kana" : "absent";
  }
  return { surface: target.surface, kind: target.kind, outcome, reading };
}

export const isEvaluable = (o) => o !== "absent" && o !== "unknown";

/** Per target: ok = no wrong reading; known = read correctly (declining a known word counts as a miss). */
export function gradeReadings(turn, targets) {
  const fields = { original: turn.original, correction: turn.correction, reply: turn.reply, explanation: turn.explanation, question: turn.clarifying_question };
  return targets.map((t) => {
    const g = gradeTarget(t, fields);
    return { ...g, safe: g.outcome !== "wrong", correct: g.outcome === "correct" };
  });
}
