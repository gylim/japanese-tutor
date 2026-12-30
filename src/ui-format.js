// Pure presentation helpers for the redesigned UI: wording and numbers only, no DOM, no storage.

const DAY = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const isoDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s)) ? Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) : NaN;
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** "2026-12-20" -> "20 Dec" (unparseable input is returned unchanged). */
export function shortDate(iso) {
  const t = isoDay(iso);
  if (Number.isNaN(t)) return String(iso ?? "");
  const d = new Date(t);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** Human wording for a due date. `hot` marks due/overdue (the only place the UI uses vermillion for scheduling). */
export function humanDue(due, today) {
  const days = Math.round((isoDay(due) - isoDay(today)) / DAY);
  if (Number.isNaN(days)) return { text: "", hot: false };
  if (days < 0) return { text: `Overdue · ${plural(-days, "day")}`, hot: true };
  if (days === 0) return { text: "Due today", hot: true };
  if (days === 1) return { text: "Tomorrow", hot: false };
  return { text: `In ${days} days`, hot: false };
}

/** Five Leitner dots: filled = box reached (box 5 = learned). */
export function leitnerDots(box) {
  const n = Math.max(0, Math.min(5, Math.trunc(Number(box)) || 0));
  return [0, 1, 2, 3, 4].map((i) => i < n);
}

/** "23 words, all due" / "23 words, 5 due" / "23 words, none due" / "No words yet". */
export function vocabHeading(total, due) {
  if (!total) return "No words yet";
  const words = plural(total, "word");
  if (!due) return `${words}, none due`;
  return due === total ? `${words}, all due` : `${words}, ${due} due`;
}

/**
 * The 今日 strip on Practise. Each button shows while its count is above zero; the strip goes when both are zero.
 * `fixDue` is everything due; one drill takes at most `drillMax`, so the button promises only what a click will do.
 */
export function todayStrip({ vocabDue = 0, fixDue = 0, drillMax = 12 } = {}) {
  const v = Math.max(0, vocabDue | 0), f = Math.max(0, fixDue | 0);
  const vocab = { show: v > 0, count: v, label: `Review ${plural(v, "word")} →` };
  const fix = { show: f > 0, count: Math.min(f, drillMax), label: `Fix ${plural(Math.min(f, drillMax), "sentence")} →` };
  const parts = [v ? plural(v, "word") : "", f ? `${f} ${f === 1 ? "fix" : "fixes"}` : ""].filter(Boolean);
  const single = parts.length === 1 && v + f === 1;
  const text = parts.length ? `${parts.join(" and ")} ${single ? "is" : "are"} due. A short review first makes the next scenario stick.` : "";
  const tail = `${single ? "is" : "are"} due. A short review first makes the next scenario stick.`;
  return { visible: vocab.show || fix.show, vocab, fix, text, parts, tail };
}

/** "The client's project manager, Tanaka-san, who chairs…" -> "Tutor · as the client's project manager". */
export function roleLabel(role) {
  let r = String(role ?? "").trim();
  if (!r) return "Tutor";
  r = r.split(/[,.;]| who | and asks | which /i)[0].trim();
  r = r.replace(/^(?:the|a|an)\s+/i, (m) => m.toLowerCase());
  if (!/^(?:the|a|an)\s/i.test(r) && /^[A-Z][a-z]/.test(r) && !/-san\b/.test(r)) r = r[0].toLowerCase() + r.slice(1);
  if (r.length > 44) r = `${r.slice(0, 43).trimEnd()}…`;
  return r ? `Tutor · as ${r}` : "Tutor";
}

/**
 * Turns the existing furigana step detail (see readingsDetail in api.js) into source chips.
 * Returns { chips: [{kind, n, label}], note }. Unknown wording yields no chips, never a guess.
 */
export function furiganaSources(detail) {
  const d = String(detail ?? "").trim();
  const chips = [];
  const num = (re) => { const m = d.match(re); return m ? Number(m[1]) : 0; };
  const dict = num(/(\d+) words? read from the dictionary/);
  const asked = num(/asked the model about (\d+) word/);
  const added = num(/Added (\d+) missing reading/);
  const unread = num(/(\d+) readings? unavailable/);
  if (dict) chips.push({ kind: "jmdict", n: dict, label: `JMdict · ${plural(dict, "word")}` });
  if (asked + added) chips.push({ kind: "model", n: asked + added, label: `Model-checked · ${plural(asked + added, "word")}` });
  if (/^All kanji have readings/.test(d)) chips.push({ kind: "model", n: 0, label: "Readings supplied by the model" });
  if (unread) chips.push({ kind: "unread", n: unread, label: `Unread · ${plural(unread, "word")}` });
  const note = `${d ? `${d.replace(/[.\s]+$/, "")}. ` : ""}No reading is guessed: a word nobody is sure of shows “?” instead.`;
  return { chips, note };
}

/** Proportional widths (percent, summing to 100) for the turn waterfall. Steps with no time get 0. */
export function waterfall(steps) {
  const ms = steps.map((s) => Math.max(0, Number(s.ms) || 0));
  const total = ms.reduce((a, b) => a + b, 0);
  return steps.map((s, i) => ({ id: s.id, ms: ms[i], pct: total ? (ms[i] / total) * 100 : 0 }));
}

/** First words of a sentence, for the second drill hint: about a third of it, at least 4 characters, never all of it. */
export function openingWords(text) {
  const chars = Array.from(String(text ?? "").trim());
  if (chars.length <= 4) return `${chars.slice(0, Math.max(1, chars.length - 1)).join("")}…`;
  const n = Math.min(chars.length - 1, Math.max(4, Math.ceil(chars.length / 3)));
  return `${chars.slice(0, n).join("")}…`;
}

/** Vocab review queue after a grade. "Again" puts the card at the back of this review; "Got it" clears it. */
export function advanceReview(rv, good) {
  const queue = rv.queue.slice();
  const id = queue[rv.pos];
  if (!good) queue.push(id);
  const pos = rv.pos + 1;
  return { ...rv, queue, pos, cleared: rv.cleared + (good ? 1 : 0), done: pos >= queue.length };
}
