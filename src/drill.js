// Fix-it drills: the learner re-types the corrected sentence from their original mistake, and the app grades it
// against the stored correction. No model call. Pure functions (the reader is passed in), so they're easy to test.
import { diffMasks } from "./diff.js";
import { hasKanji, plainText } from "./furigana.js";

const PUNCT = /[、。，．,.！？!?「」『』（）()〜~…・:：;；"'“”‘’]/g;
const kata2hira = (s) => s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

/** Comparable form of typed or stored text: NFKC (full-width/half-width), no spaces, no punctuation. */
export function normalizeAnswer(s) {
  return String(s ?? "").normalize("NFKC").replace(/\s+/g, "").replace(PUNCT, "");
}

/** Kana-only form of stored segments (kanji replaced by their readings). */
export function readingOf(segs) {
  return kata2hira(normalizeAnswer(segs.map((s) => (s.r ? s.r : s.t)).join("")));
}

/**
 * Kana form of what the learner typed, or null if some kanji can't be read with confidence.
 * `readFn(text)` is reader.readText: it returns { segments, deferred } or null when the dictionary isn't loaded.
 */
function answerReading(answer, readFn) {
  if (!hasKanji(answer)) return kata2hira(answer);
  const out = readFn?.(answer);
  if (!out || out.deferred > 0) return null;
  return readingOf(out.segments);
}

/**
 * Grade a typed answer against the stored correction.
 *  correct   – same text, or (when the kanji can be read) the same reading, ignoring spaces and punctuation
 *  unchanged – the answer is the original mistake again
 *  close     – very similar to the correction (a typo, or a different but acceptable wording?): the learner may override
 *  wrong     – anything else
 *  empty     – nothing typed
 * `similarity` is 0..1 (shared characters / longer length).
 */
export function gradeAnswer({ answer, correction, original, readFn = null }) {
  const a = normalizeAnswer(answer);
  if (!a) return { verdict: "empty", mode: null, similarity: 0 };
  const target = normalizeAnswer(plainText(correction));
  const m = diffMasks(a, target);
  const shared = m.a.filter((c) => !c).length;
  const similarity = shared / Math.max(Array.from(a).length, Array.from(target).length, 1);
  if (a === target) return { verdict: "correct", mode: "exact", similarity: 1 };
  const targetReading = readingOf(correction);
  const aReading = answerReading(a, readFn);
  if (aReading && aReading === targetReading) return { verdict: "correct", mode: "reading", similarity: 1 };
  const orig = original ? normalizeAnswer(plainText(original)) : "";
  if (orig && (a === orig || (aReading && aReading === readingOf(original)))) return { verdict: "unchanged", mode: null, similarity };
  return { verdict: similarity >= 0.8 ? "close" : "wrong", mode: null, similarity };
}

export const VERDICT_TEXT = {
  correct: "Correct",
  unchanged: "That's your original sentence",
  close: "Close, but not the stored correction",
  wrong: "Not quite",
  empty: "Type your corrected sentence first",
};

/**
 * Why kana answers may not be accepted. Reading-equivalence grading needs the dictionary to read the learner's kanji,
 * so when it isn't loaded the drill says so instead of silently marking a correct kana answer wrong.
 */
export function readingGradingNote(dictionaryReady) {
  return dictionaryReady
    ? ""
    : "The reading dictionary isn't loaded, so only the exact text counts: an answer written in kana (or partly in kana) won't be matched by its reading. If you were right, use \"I was right\" after checking.";
}
