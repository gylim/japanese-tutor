// Provider-agnostic model calls. The adapter (and therefore the API key) is private to this module:
// it is never exported, never stored anywhere, and is dropped on logout/lock.
import { AppError } from "./errors.js";
import { providerById, checkKey, pickDefault, isValidModelName } from "./providers.js";
import { parseJsonText } from "./jsonish.js";
import { normalizeSegments, findMissing, usableReading, plainText, describeCodePoints, splitKanjiRuns, hasKanji, segmentNeedsReading } from "./furigana.js";
import { TURN_SCHEMA, TURN_SCHEMA_PLAIN, SCORE_SCHEMA, SCORE_SCHEMA_PLAIN, SCENARIOS_SCHEMA, FIX_SCHEMA, AMBIGUITY_SCHEMA } from "./schema.js";
import { SCORING_PROMPT, SCORING_PROMPT_PLAIN, PLAIN_TEXT_NOTE, REFRESH_PROMPT, REPAIR_PROMPT } from "./prompts.js";
import { isReady as readerReady, readText } from "./reader.js";
import { scenarioBrief, validateScenario } from "./scenarios.js";
import { createAnthropicAdapter } from "./adapter-anthropic.js";
import { createCompatAdapter } from "./adapter-compat.js";

export { AppError };

// Where furigana readings come from. "local": the app reads kanji from a dictionary (src/reader.js) and the model
// only writes plain text, then is asked about just the words the dictionary isn't sure of. "model": the model
// supplies every reading (the original behaviour). Local mode quietly becomes model mode if the dictionary isn't loaded.
let readingMode = "model";
export function setReadingMode(mode) {
  readingMode = mode === "local" ? "local" : "model";
}
export const localReadingsActive = () => readingMode === "local" && readerReady();

let session = null; // { provider, adapter, model, models } : the only place the key's adapter lives
const usage = { provider: null, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

export const isLoggedIn = () => session !== null;
export const logout = () => {
  session = null;
};

/** Non-secret view of the current session, for the UI. */
export function sessionInfo() {
  return session ? { provider: session.provider.id, name: session.provider.name, model: session.model, models: session.models } : null;
}

export function setModel(model) {
  const m = String(model ?? "").trim();
  if (!session || !isValidModelName(m)) throw new AppError("That model name isn't valid.");
  session.model = m;
}

/** Tokens used this page-load, and an estimated USD cost where prices are known (Claude Opus 5.5 only). */
export function usageSummary() {
  const tokens = usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
  const cost =
    usage.provider === "anthropic"
      ? (usage.input * 4 + usage.output * 20 + usage.cacheRead * 0.2 + usage.cacheWrite * 5) / 1_000_000
      : null;
  return { tokens, cost, input: usage.input, output: usage.output, cacheRead: usage.cacheRead, cacheWrite: usage.cacheWrite };
}

function addUsage(u) {
  if (!u) return;
  usage.input += u.input ?? 0;
  usage.output += u.output ?? 0;
  usage.cacheRead += u.cacheRead ?? 0;
  usage.cacheWrite += u.cacheWrite ?? 0;
}

/** Validate the key by listing models, then start a session. Returns non-secret session info. */
export async function login(providerId, rawKey, { model } = {}) {
  const provider = providerById(providerId);
  if (!provider) throw new AppError("Unknown provider.");
  const checked = checkKey(provider, rawKey);
  if (!checked.ok) throw new AppError(checked.reason);
  const adapter =
    provider.kind === "anthropic" ? await createAnthropicAdapter(checked.key) : createCompatAdapter(provider, checked.key);
  const models = await adapter.listModels(); // throws AppError if the key is rejected
  const wanted = String(model ?? "").trim();
  if (wanted && !isValidModelName(wanted)) throw new AppError("That model name isn't valid.");
  session = { provider, adapter, model: wanted || pickDefault(models, provider), models };
  Object.assign(usage, { provider: provider.id, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
  return sessionInfo();
}

const MODEL_OUTPUT = { code: "model_output" };

export const REQUEST_TIMEOUT_MS = 120_000; // give up on a model that never answers

async function callJson({ system, messages, schema, effort = "medium", maxTokens = 16000, signal, timeoutMs = REQUEST_TIMEOUT_MS }) {
  const s = session;
  if (!s) throw new AppError("Locked. Please log in again.");
  if (signal?.aborted) throw new AppError("Cancelled.");
  // One controller covers both the caller's Cancel button and the timeout.
  const ctl = new AbortController();
  let timedOut = false;
  const onAbort = () => ctl.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    ctl.abort();
  }, timeoutMs);
  let r;
  try {
    r = await s.adapter.json({ model: s.model, system, messages, schema, effort, maxTokens, signal: ctl.signal });
  } catch (err) {
    if (timedOut) {
      throw new AppError(
        `No reply from ${s.provider.short} after ${Math.round(timeoutMs / 1000)} seconds. Try again, or choose a faster model in Settings.`,
      );
    }
    if (signal?.aborted) throw new AppError("Cancelled.");
    throw err;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
  addUsage(r.usage);
  if (r.stop === "refusal") throw new AppError("The model declined this request.", MODEL_OUTPUT);
  if (r.stop === "length") throw new AppError("The response was cut off. Please try again.", MODEL_OUTPUT);
  if (!r.text) throw new AppError("The model returned no text.", MODEL_OUTPUT);
  try {
    return parseJsonText(r.text);
  } catch {
    throw new AppError("The model returned malformed data. Please try again.", MODEL_OUTPUT);
  }
}

// ---- furigana repair ---------------------------------------------------------

/**
 * Ask the model for readings of any segments that have kanji but no valid reading (up to two attempts).
 * The model may decline (null) when it isn't sure: those are left as a visible "?" and never re-asked.
 */
/**
 * Fill readings from the local dictionary for any array where the model supplied none (plain-text mode).
 * Words the dictionary isn't sure of stay unread (r: null) so the model is asked about just those.
 */
function fillLocally(arrays) {
  let known = 0;
  let deferred = 0;
  if (!localReadingsActive()) return { known, deferred };
  arrays.forEach((segs, a) => {
    const needs = segs.some(segmentNeedsReading);
    const anyRead = segs.some((s) => hasKanji(s.t) && usableReading(s.r));
    if (!needs || anyRead) return; // the model already gave readings here: keep them
    const out = readText(plainText(segs));
    if (!out) return;
    arrays[a].splice(0, segs.length, ...out.segments);
    known += out.known;
    deferred += out.deferred;
  });
  return { known, deferred };
}

async function ensureReadings(arrays, opts = {}) {
  const local = fillLocally(arrays);
  const first = findMissing(arrays);
  if (!first.length) return { missing: 0, fixed: 0, left: [], local: local.known, asked: 0 };
  const declined = new Set();
  for (let attempt = 0; attempt < 2; attempt++) {
    const missing = findMissing(arrays).filter((m) => !declined.has(`${m.a}:${m.i}`));
    if (!missing.length) break;
    const items = missing.map((m, id) => ({ id, text: m.t, context: plainText(arrays[m.a]).slice(0, 200) }));
    try {
      const out = await callJson({
        system: REPAIR_PROMPT,
        messages: [{ role: "user", content: JSON.stringify(items) }],
        schema: FIX_SCHEMA,
        effort: "low",
        maxTokens: 4000,
        signal: opts.signal,
        timeoutMs: opts.timeoutMs,
      });
      for (const fix of Array.isArray(out.fixes) ? out.fixes : []) {
        const m = missing[fix?.id];
        if (!m) continue;
        if (fix.reading == null) declined.add(`${m.a}:${m.i}`);
        else {
          const reading = usableReading(fix.reading);
          if (reading) arrays[m.a][m.i].r = reading;
        }
      }
    } catch {
      if (opts.signal?.aborted) throw new AppError("Cancelled.");
      // Try once more; if it still fails the UI shows a visible "?" rather than bare kanji.
    }
  }
  const left = findMissing(arrays).map((m) => m.t);
  return { missing: first.length, fixed: first.length - left.length, left, local: local.known, asked: first.length };
}

/** Wraps a step so `onStep(id, state, detail)` reports active -> done/error. */
function stepper(onStep) {
  return async (id, fn, detailOf) => {
    onStep?.(id, "active");
    try {
      const r = await fn();
      onStep?.(id, "done", detailOf ? detailOf(r) : "");
      return r;
    } catch (e) {
      onStep?.(id, "error", e instanceof AppError ? e.message : "Unexpected error.");
      throw e;
    }
  };
}

function readingsDetail({ missing, fixed, left, local = 0, asked = 0 }) {
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const fromDict = local ? `${plural(local, "word")} read from the dictionary` : "";
  if (!missing) return fromDict ? `${fromDict}; no model call needed` : "All kanji have readings";
  const lead = fromDict ? `${fromDict}; ` : "";
  if (!left.length) return `${lead}${fromDict ? "asked the model about" : "Added"} ${plural(fixed, fromDict ? "word" : "missing reading")}`;
  const shown = left.slice(0, 3).map((t) => `${t} (${describeCodePoints(t)})`).join(", ");
  return `${lead}${plural(left.length, "reading")} unavailable, shown as ?: ${shown}`;
}

// ---- chat turn ------------------------------------------------------------------

const STATUSES = new Set(["ok", "corrected", "needs_clarification"]);

/**
 * Make the fields agree with the status, whatever the model sent (shared by both validators):
 *  ok                  -> no correction
 *  corrected           -> a correction is required (it can't be invented, so a turn without one is rejected)
 *  needs_clarification -> a question is required; no correction, reply or vocab; never complete
 * Every fix-up is listed in `turn.normalised` so the eval can count the model's violation even though the app hides it.
 */
export function enforceStatus(turn) {
  const normalised = [];
  if (turn.status === "ok") {
    if (turn.correction?.length) normalised.push("ok_had_correction");
    turn.correction = null;
  } else if (turn.status === "corrected") {
    if (!turn.correction?.length) throw new Error("missing correction");
  } else {
    if (!turn.clarifying_question?.length) throw new Error("missing question");
    if (turn.correction?.length) normalised.push("clarification_had_correction");
    if (turn.reply?.length) normalised.push("clarification_had_reply");
    if (turn.vocab_used.length) normalised.push("clarification_had_vocab");
    if (turn.scenario_complete) normalised.push("clarification_was_complete");
    Object.assign(turn, { correction: null, reply: [], vocab_used: [], scenario_complete: false });
  }
  turn.normalised = normalised;
}

const squash = (s) => String(s).replace(/\s+/g, "");

function validateTurn(raw, vocabCount, learnerText = "") {
  if (!raw || !STATUSES.has(raw.status)) throw new AppError("The model returned an unexpected reply.", MODEL_OUTPUT);
  try {
    const turn = {
      status: raw.status,
      original: null,
      correction: raw.correction == null ? null : normalizeSegments(raw.correction, "correction"),
      explanation: normalizeSegments(raw.explanation ?? [], "explanation"),
      clarifying_question:
        raw.clarifying_question == null ? null : normalizeSegments(raw.clarifying_question, "question"),
      reply: normalizeSegments(raw.reply ?? [], "reply"),
      vocab_used: (Array.isArray(raw.vocab_used) ? raw.vocab_used : []).filter(
        (i) => Number.isInteger(i) && i >= 0 && i < vocabCount,
      ),
      scenario_complete: raw.scenario_complete === true,
    };
    enforceStatus(turn);
    if (turn.status === "corrected") {
      // The learner's own words, with readings. Trust the model's version only if it reproduces what was typed;
      // otherwise rebuild it from the typed text and let the furigana repair step fill in the readings.
      let original = null;
      try {
        original = raw.original == null ? null : normalizeSegments(raw.original, "original");
      } catch {
        original = null;
      }
      const typed = String(learnerText).trim();
      if (!original || squash(plainText(original)) !== squash(typed)) original = typed ? splitKanjiRuns(typed) : null;
      turn.original = original;
    }
    return turn;
  } catch {
    throw new AppError("The model returned a malformed reply. Please try again.", MODEL_OUTPUT);
  }
}

const MAX_PLAIN = 2000;
const plainSegs = (value) => {
  if (value == null) return null;
  if (typeof value !== "string" || value.length > MAX_PLAIN) throw new Error("bad text");
  const t = value.trim();
  return t ? [{ t, r: null }] : [];
};

/** Validate a turn from the plain-text schema. Segments come back unread; fillLocally/ensureReadings add readings. */
function validatePlainTurn(raw, vocabCount, learnerText = "") {
  if (!raw || !STATUSES.has(raw.status)) throw new AppError("The model returned an unexpected reply.", MODEL_OUTPUT);
  try {
    const turn = {
      status: raw.status,
      original: null,
      correction: plainSegs(raw.correction),
      explanation: plainSegs(raw.explanation ?? "") ?? [],
      clarifying_question: plainSegs(raw.clarifying_question),
      reply: plainSegs(raw.reply ?? "") ?? [],
      vocab_used: (Array.isArray(raw.vocab_used) ? raw.vocab_used : []).filter((i) => Number.isInteger(i) && i >= 0 && i < vocabCount),
      scenario_complete: raw.scenario_complete === true,
    };
    if (turn.correction && !turn.correction.length) turn.correction = null;
    if (turn.clarifying_question && !turn.clarifying_question.length) turn.clarifying_question = null;
    enforceStatus(turn);
    if (turn.status === "corrected") {
      // The learner's own words are what they typed; no need to ask the model to repeat them.
      const typed = String(learnerText).trim();
      turn.original = typed ? [{ t: typed, r: null }] : null;
    }
    return turn;
  } catch {
    throw new AppError("The model returned a malformed reply. Please try again.", MODEL_OUTPUT);
  }
}

// ---- ambiguity pre-check (experiment P1; off unless the caller passes `ambiguityPrompt`) -------------

/** Plain text of the tutor's last line, from the JSON the app stores in history (segments or a string). */
function lastTutorLine(apiMessages) {
  const m = apiMessages.findLast((x) => x.role === "assistant");
  if (!m) return "";
  try {
    const reply = JSON.parse(m.content).reply;
    return Array.isArray(reply) ? reply.map((s) => s.t).join("") : String(reply ?? "");
  } catch {
    return "";
  }
}

/**
 * A separate, narrow model call: could the learner's last message mean two or more incompatible things?
 * Returns { ambiguous, readings } (ambiguous only when at least two distinct readings came back).
 * Throws on a failed call; chatTurn catches that and carries on without the pre-check.
 */
export async function precheckAmbiguity({ ambiguityPrompt, scenario, mode, topic, apiMessages, signal, timeoutMs }) {
  const learner = String(apiMessages.findLast((m) => m.role === "user")?.content ?? "");
  const system = [
    { type: "text", text: ambiguityPrompt },
    { type: "text", text: scenarioBrief(scenario, { mode, topic }), cache_control: { type: "ephemeral" } },
  ];
  const messages = [{ role: "user", content: `Tutor's last line: ${lastTutorLine(apiMessages) || "(none)"}\nLearner's message: ${learner}` }];
  const raw = await callJson({ system, messages, schema: AMBIGUITY_SCHEMA, effort: "low", maxTokens: 1000, signal, timeoutMs });
  const readings = [...new Set((Array.isArray(raw?.readings) ? raw.readings : []).map((r) => String(r).trim()).filter(Boolean))].slice(0, 3);
  return { ambiguous: raw?.ambiguous === true && readings.length >= 2, readings: raw?.ambiguous === true ? readings : [] };
}

const clarifyNote = (readings) =>
  `Pre-check result for this message: it is ambiguous. Set status to "needs_clarification" and ask ONE short question in clarifying_question that offers exactly these readings: ${readings.map((r) => `"${r}"`).join(" / ")}. Do not correct, guess or repair it, and leave reply empty.`;

/**
 * One tutor turn. `apiMessages` is the running conversation (user text, and the tutor's previous
 * turns as JSON strings). Returns { turn, assistantJson }.
 */
export async function chatTurn({ tutorPrompt, scenario, mode, topic, apiMessages, onStep, signal, timeoutMs, ambiguityPrompt = null }) {
  const step = stepper(onStep);
  const plain = localReadingsActive();
  // Experiment P1: optional separate ambiguity check. Skipped for the opening ([START]) turn; a failed check never blocks the turn.
  let precheck = null;
  const isOpening = apiMessages.length === 1 && apiMessages[0]?.content === "[START]";
  if (ambiguityPrompt && !isOpening) {
    try {
      precheck = await step("precheck", () => precheckAmbiguity({ ambiguityPrompt, scenario, mode, topic, apiMessages, signal, timeoutMs }));
    } catch (err) {
      if (signal?.aborted) throw err;
      precheck = { error: true };
    }
  }
  const system = [
    { type: "text", text: tutorPrompt },
    { type: "text", text: scenarioBrief(scenario, { mode, topic }), cache_control: { type: "ephemeral" } },
    ...(plain ? [{ type: "text", text: PLAIN_TEXT_NOTE }] : []),
    ...(precheck?.ambiguous ? [{ type: "text", text: clarifyNote(precheck.readings) }] : []),
  ];
  const raw = await step("request", () =>
    callJson({ system, messages: apiMessages, schema: plain ? TURN_SCHEMA_PLAIN : TURN_SCHEMA, effort: "medium", signal, timeoutMs }),
  );
  const learnerText = apiMessages.findLast((m) => m.role === "user")?.content ?? "";
  const turn = await step("validate", async () =>
    plain ? validatePlainTurn(raw, scenario?.vocab?.length ?? 0, learnerText) : validateTurn(raw, scenario?.vocab?.length ?? 0, learnerText),
  );
  const arrays = [turn.explanation, turn.reply];
  if (turn.original) arrays.push(turn.original);
  if (turn.correction) arrays.push(turn.correction);
  if (turn.clarifying_question) arrays.push(turn.clarifying_question);
  await step("furigana", () => ensureReadings(arrays, { signal, timeoutMs }), readingsDetail);
  const assistantJson = plain
    ? JSON.stringify({
        status: turn.status,
        correction: turn.correction ? plainText(turn.correction) : null,
        explanation: plainText(turn.explanation),
        clarifying_question: turn.clarifying_question ? plainText(turn.clarifying_question) : null,
        reply: plainText(turn.reply),
        vocab_used: turn.vocab_used,
        scenario_complete: turn.scenario_complete,
      })
    : JSON.stringify({ ...turn, original: null, normalised: undefined }); // history doesn't need the learner's words twice
  return { turn, assistantJson, precheck };
}

// ---- scoring --------------------------------------------------------------------

export async function scoreSession({ transcript, scenario, mode, onStep, signal, timeoutMs }) {
  const step = stepper(onStep);
  const header =
    mode === "freestyle"
      ? "Mode: freestyle conversation."
      : `Scenario: ${scenario.title_en}. Goal / end condition: ${scenario.end}`;
  const plain = localReadingsActive();
  const raw = await step("request", () =>
    callJson({
      system: plain ? SCORING_PROMPT_PLAIN : SCORING_PROMPT,
      messages: [{ role: "user", content: `${header}\n\nTranscript:\n${transcript}` }],
      schema: plain ? SCORE_SCHEMA_PLAIN : SCORE_SCHEMA,
      effort: "high",
      signal,
      timeoutMs,
    }),
  );
  const result = await step("validate", async () => {
    try {
      const segs = (v, what) => (plain ? plainSegs(v) ?? [] : normalizeSegments(v, what));
      return {
      grammar: { score: raw.grammar.score, comment: segs(raw.grammar.comment, "comment") },
      politeness: { score: raw.politeness.score, comment: segs(raw.politeness.comment, "comment") },
      expression: { score: raw.expression.score, comment: segs(raw.expression.comment, "comment") },
      summary: segs(raw.summary, "summary"),
      next_focus: segs(raw.next_focus, "next focus"),
      };
    } catch {
      throw new AppError("The score came back malformed. Please try again.");
    }
  });
  await step(
    "furigana",
    () =>
      ensureReadings(
        [result.grammar.comment, result.politeness.comment, result.expression.comment, result.summary, result.next_focus],
        { signal, timeoutMs },
      ),
    readingsDetail,
  );
  return result;
}

// ---- scenario refresh -----------------------------------------------------------

/**
 * Regenerate scenarios. Returns only the validated ones, matched by id to `current`;
 * anything the model got wrong is dropped so the caller keeps the existing scenario.
 */
export async function refreshScenarios({ current, avoidWords, onlyId }) {
  const targets = onlyId ? current.filter((s) => s.id === onlyId) : current;
  if (!targets.length) return [];
  const brief = targets.map((s) => ({
    id: s.id,
    title_en: s.title_en,
    setting: s.setting,
    tutor_role: s.tutor_role,
    start: s.start,
    end: s.end,
  }));
  const raw = await callJson({
    system: REFRESH_PROMPT,
    messages: [
      {
        role: "user",
        content: JSON.stringify({ refresh: brief, avoid: avoidWords.slice(0, 200) }),
      },
    ],
    schema: SCENARIOS_SCHEMA,
    effort: "medium",
  });
  const wanted = new Set(targets.map((s) => s.id));
  const drafts = (Array.isArray(raw.scenarios) ? raw.scenarios : []).filter((s) => wanted.has(s?.id));
  const arrays = [];
  for (const d of drafts) {
    try {
      d.title_ja = normalizeSegments(d.title_ja, "title");
      arrays.push(d.title_ja);
      for (const v of d.vocab ?? []) {
        v.ja = normalizeSegments(v.ja, "vocab");
        arrays.push(v.ja);
      }
    } catch {
      d.invalid = true;
    }
  }
  await ensureReadings(arrays);
  const out = [];
  for (const d of drafts) {
    if (d.invalid) continue;
    try {
      out.push(validateScenario(d));
    } catch {
      // keep the existing scenario for this id
    }
  }
  return out;
}
