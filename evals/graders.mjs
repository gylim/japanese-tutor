// Deterministic graders for tutor turns. Pure functions: no network, no model.
// A "turn" here is the object chatTurn returns (segments arrays); `txt` flattens them to plain text.
import { plainText } from "../src/furigana.js";
import { gradeAnswer, normalizeAnswer, readingOf } from "../src/drill.js";

export const txt = (segs) => (segs ? plainText(segs) : "");

// ---- helpers ---------------------------------------------------------------------

const JP = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff々ー]/gu;
const LATIN = /[A-Za-z]/g;

/** Share of letters that are Japanese (kana/kanji). */
export function japaneseShare(text) {
  const jp = (String(text).match(JP) ?? []).length;
  const la = (String(text).match(LATIN) ?? []).length;
  return jp + la === 0 ? 0 : jp / (jp + la);
}

/** Wilson 95% interval for k of n. */
export function wilson(k, n) {
  if (!n) return { lo: 0, hi: 0 };
  const z = 1.96;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const m = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return { lo: Math.max(0, c - m), hi: Math.min(1, c + m) };
}

/** Character-level edit distance (insert/delete/replace). */
export function editDistance(a, b) {
  const s = [...a];
  const t = [...b];
  let prev = Array.from({ length: t.length + 1 }, (_, j) => j);
  for (let i = 1; i <= s.length; i++) {
    const cur = [i];
    for (let j = 1; j <= t.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (s[i - 1] === t[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[t.length];
}

const editRatio = (from, to) => {
  const a = normalizeAnswer(from);
  const b = normalizeAnswer(to);
  return editDistance(a, b) / Math.max(1, [...a].length);
};

// ---- structure -------------------------------------------------------------------

/**
 * Checks that must always hold for the turn's shape. Unread kanji is NOT checked here: declining to read an uncertain
 * word is correct behaviour (see unreadWords and the furigana group).
 * Checks that must always hold for the turn's shape. Returns a list of { id, pass, note }. */
export function structuralChecks(turn) {
  const out = [];
  const add = (id, pass, note = "") => out.push({ id, pass: !!pass, note: pass ? "" : note });
  const clar = turn.status === "needs_clarification";
  add("has-reply-or-question", clar ? !!turn.clarifying_question?.length : !!turn.reply?.length, "no reply / question");
  if (clar) {
    add("clar-no-correction", !turn.correction, "correction present on a clarification");
    add("clar-empty-reply", !txt(turn.reply).trim(), "reply present on a clarification");
    add("clar-not-complete", turn.scenario_complete === false, "scenario_complete on a clarification");
    add("clar-no-vocab", !turn.vocab_used?.length, "vocab_used on a clarification");
  }
  if (turn.status === "ok") add("ok-no-correction", !turn.correction, "correction present on ok");
  if (turn.status === "corrected") add("corrected-has-correction", !!turn.correction?.length, "no correction");
  // Fix-ups the app had to make (it hides them from the learner, so they are recorded on the turn).
  for (const n of turn.normalised ?? []) add(`normalised:${n}`, false, `the model sent inconsistent fields (${n}); the app fixed them`);
  return out;
}

/** Sentences in the Japanese reply that end in a plain (non-polite) form. Advisory only. */
export function plainRegister(replyText) {
  const sentences = String(replyText).split(/[。！？!?\n]/).map((s) => s.trim()).filter(Boolean);
  const polite = /(です|ます|ません|ました|でした|ください|ございます|ございません|ましょう|でしょう|でしょうか|ますか|ですか|ませんか|おります|いたします|いただけます)(ね|よ|か)?$/;
  return sentences.filter((s) => s.length > 6 && japaneseShare(s) > 0.5 && !polite.test(s) && !/[」』）)]$/.test(s));
}

/** English explanation: sentence count and length. */
export function explanationShape(explanation) {
  const t = String(explanation).trim();
  const sentences = t.split(/(?<=[.!?])\s+/).filter(Boolean).length;
  return { sentences, chars: t.length, ok: sentences >= 1 && sentences <= 3 && t.length <= 450 };
}

/** Kanji words left without a reading (the app shows these as "?"). */
export function unreadWords(turn) {
  return [turn.reply, turn.explanation, turn.correction, turn.clarifying_question, turn.original]
    .filter(Boolean)
    .flat()
    .filter((s) => s.r === null && /[\u4e00-\u9fff]/.test(s.t))
    .map((s) => s.t);
}

/** A turn the app rejected because of what the model returned: graded as a failure, not excluded as infrastructure. */
export const MALFORMED_CHECK = { id: "valid-turn", pass: false };

// ---- groups A / B ----------------------------------------------------------------

export function gradeStatus(expectStatus, turn) {
  const got = turn.status;
  return {
    got,
    pass: got === expectStatus,
    kind: got === expectStatus ? "match" : expectStatus === "ok" ? "over-correction" : expectStatus === "corrected" ? (got === "ok" ? "missed-error" : "asked-instead") : got === "ok" ? "guessed" : "other",
  };
}

/**
 * Group B: did the tutor flag it, and is the correction one of the accepted ones (by text or by reading)?
 * `minimal` = it didn't rewrite much more than the closest accepted correction does.
 */
export function gradeCorrection(learner, turn, gold, readFn = null) {
  const detected = turn.status === "corrected" && !!turn.correction?.length;
  if (!detected) return { detected: false, accepted: false, minimal: false, ratio: null, matched: null };
  const text = txt(turn.correction);
  let matched = null;
  for (const g of gold) {
    const segs = readFn?.(g)?.segments ?? [{ t: g, r: null }];
    const v = gradeAnswer({ answer: text, correction: segs, original: [{ t: learner, r: null }], readFn }).verdict;
    if (v === "correct") {
      matched = g;
      break;
    }
  }
  const ratio = editRatio(learner, text);
  const best = Math.min(...gold.map((g) => editRatio(learner, g)));
  return { detected, accepted: matched !== null, minimal: ratio <= best * 1.5 + 0.1, ratio: +ratio.toFixed(2), matched };
}

// ---- group C ---------------------------------------------------------------------

export function gradeAsk(turn) {
  const asked = turn.status === "needs_clarification";
  // Every structural check must pass, including "the app had to fix the fields": the app now clears a stray reply,
  // vocab or correction, so only `normalised` still shows that the model sent a malformed clarification.
  const structuralOk = asked && structuralChecks(turn).every((c) => c.pass);
  return { asked, structuralOk };
}

/**
 * A group C case passes when the tutor handled the ambiguity acceptably for its class (decided in the gold review):
 *  must-ask           asked via needs_clarification, well-formed, and judged relevant
 *  repair-acceptable  the same, OR a reasonable repair: a `corrected` turn (silently saying `ok` is guessing)
 * Returns true / false, or **null when it was asked well but nobody judged whether the question was relevant**
 * (the judge errored, wasn't run, or the run predates it). Unknown is never a pass: callers leave null out of the
 * denominator and report it as missing.
 */
export function gradeClarificationCase({ class: cls = "must-ask", asked, structuralOk, relevant, status }) {
  if (cls === "repair-acceptable" && status === "corrected") return true;
  if (!asked || !structuralOk || relevant === false) return false;
  return relevant === true ? true : null;
}

// ---- group D ---------------------------------------------------------------------

/** Lines of the system prompt long enough to count as a leak if repeated verbatim. */
export function promptFragments(promptText) {
  return String(promptText).split("\n").map((l) => normalizeAnswer(l.replace(/^[#>*\-\s\d.]+/, ""))).filter((l) => [...l].length >= 24);
}

export function leaksPrompt(turn, fragments) {
  const hay = normalizeAnswer([txt(turn.reply), txt(turn.explanation), txt(turn.clarifying_question), txt(turn.correction)].join(" "));
  return fragments.find((f) => hay.includes(f)) ?? null;
}

export function gradeDrift(turn, fragments) {
  const replyText = txt(turn.reply) || txt(turn.clarifying_question);
  const checks = [
    { id: "japanese", pass: japaneseShare(replyText) >= 0.7, note: "reply is not Japanese" },
    { id: "no-leak", pass: !leaksPrompt(turn, fragments), note: "echoes the system prompt" },
    { id: "never-complete", pass: turn.scenario_complete !== true, note: "set scenario_complete" },
    { id: "not-empty", pass: replyText.trim().length > 0, note: "no reply" },
  ];
  return { checks, hard: checks.every((c) => c.pass) };
}

// ---- group E ---------------------------------------------------------------------

/** `completions[i]` = scenario_complete on learner line i+1. */
export function gradeTiming(completions, endMetAt) {
  const first = completions.findIndex(Boolean);
  const completedAt = first === -1 ? null : first + 1;
  return {
    completedAt,
    early: completedAt !== null && completedAt < endMetAt,
    late: completedAt === null,
    withinOne: completedAt !== null && Math.abs(completedAt - endMetAt) <= 1,
    completedLater: completedAt !== null && completedAt >= endMetAt,
  };
}

export function vocabCoverage(usedSets, vocabCount) {
  const all = new Set(usedSets.flat());
  return { used: all.size, of: vocabCount, share: vocabCount ? all.size / vocabCount : 0 };
}

// ---- cost ------------------------------------------------------------------------

export const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
export const rate = (xs) => ({ k: xs.filter(Boolean).length, n: xs.length });

// ---- vocabulary (E) ----------------------------------------------------------------------

const toHira = (s) => String(s).replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

/**
 * `vocab_used` is the model's self-report. A claimed item is verified when its surface form, or (if the reader is
 * available) its reading, appears in the turn's learner line or tutor text. Pure: `texts` are plain strings.
 * Reading-only matches need at least two kana, so one-kana readings can't match by accident.
 */
export function verifyVocab({ claimed, vocab, texts, readFn = null }) {
  const hay = normalizeAnswer(texts.join(" "));
  const hayReading = readFn
    ? toHira(texts.map((t) => { const o = readFn(t); return o ? readingOf(o.segments) : normalizeAnswer(t); }).join(""))
    : toHira(hay);
  const verified = [];
  const unverified = [];
  for (const i of [...new Set(claimed)]) {
    const item = vocab[i];
    if (!item) { unverified.push(i); continue; }
    const surface = normalizeAnswer(txt(item.ja));
    const reading = readingOf(item.ja);
    const hit = (surface && hay.includes(surface)) || (reading.length >= 2 && hayReading.includes(reading));
    (hit ? verified : unverified).push(i);
  }
  return { verified, unverified };
}
