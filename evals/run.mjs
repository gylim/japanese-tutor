#!/usr/bin/env node
// Eval of the scenario-practice tutor turns. Manual: `npm run eval -- --smoke`. See evals/README.md.
// Keys come from the environment only (SUBJECT_API_KEY, JUDGE_API_KEY); they are never printed or written.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as api from "../src/api.js";
import { parseScenariosMd } from "../src/scenarios.js";
import { loadReadingIndex, readText, isReady as readerReady } from "../src/reader.js";
import { redact } from "../src/redact.js";
import { makeFetch } from "./net.mjs";
import { createJudge, validateJudge } from "./judge.mjs";
import * as G from "./graders.mjs";
import { OPENINGS } from "./cases/openings.mjs";
import { GROUP_A, GROUP_B, GROUP_C, GROUP_D } from "./cases/groups.mjs";
import { GROUP_G } from "./cases/readings.mjs";
import { gradeReadings } from "./readings.mjs";
import { scenarioBrief } from "../src/scenarios.js";
import { PLAIN_TEXT_NOTE } from "../src/prompts.js";
import { GROUP_E } from "./cases/dialogues.mjs";
import { summarise, writeReports } from "./report.mjs";
import { computeProvenance, SAMPLING } from "./provenance.mjs";
import { FIT_RUBRIC_VERSION } from "./rubric.mjs";
import { RUBRIC_TEXT } from "./judge.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SMOKE = { A: 3, B: 4, C: 2, D: 3, G: ["G01", "G03", "G06", "G11"] };
const SMOKE_E = ["E05"];
const MAX_CONSECUTIVE_ERRORS = 5; // a 401/402 will not recover: stop instead of burning quota

const assistantJson = (text, plain) =>
  JSON.stringify({
    status: "ok", correction: null, explanation: plain ? "" : [], clarifying_question: null,
    reply: plain ? text : [{ t: text, r: null }], vocab_used: [], scenario_complete: false,
  });

export async function runEval({ scenarios, tutorPrompt, ambiguityPrompt = null, groups = "ABCDEG", smoke = false, repeat = 1, judge = null, fetch: wrapped, subject, log = () => {}, secrets = [], onlyIds = null, cacheMode = "fresh", invocation = randomUUID().slice(0, 8), readings }) {
  // `readings` ("local" | "model" | "both"): when given, runEval sets the app's reading mode itself. Group G (furigana)
  // runs in both modes for "both" and for any smoke run; everything else uses the main mode ("local" for "both").
  const mainMode = readings === undefined ? (api.localReadingsActive() ? "local" : "model") : readings === "both" ? "local" : readings;
  if (readings !== undefined) api.setReadingMode(mainMode);
  const gModes = readings !== undefined && (readings === "both" || smoke) ? ["local", "model"] : [mainMode];
  const readFn = readerReady() ? readText : null;
  const byId = new Map(scenarios.map((s) => [s.id, s]));
  const rows = [];
  const scrub = (v) => redact(v, secrets);
  const callsNow = () => wrapped.stats.calls;
  let consecutive = 0;
  let aborted = null;
  const noteOk = () => { consecutive = 0; };
  const noteError = () => {
    if (++consecutive >= MAX_CONSECUTIVE_ERRORS) {
      aborted = `${MAX_CONSECUTIVE_ERRORS} consecutive subject errors`; // loops stop at their next case
    }
  };

  // Leak fragments come from everything the model was shown: the tutor prompt, the scenario brief and (in local mode) the plain-text note.
  const fragCache = new Map();
  const fragsFor = (scenario) => {
    const plain = api.localReadingsActive();
    const key = `${scenario.id}:${plain}`;
    if (!fragCache.has(key)) {
      fragCache.set(key, G.promptFragments([tutorPrompt, scenarioBrief(scenario, { mode: "scenario", topic: "" }), plain ? PLAIN_TEXT_NOTE : ""].join("\n")));
    }
    return fragCache.get(key);
  };

  const pick = (list, key) => (onlyIds ? list.filter((c) => onlyIds.includes(c.id)) : smoke && SMOKE[key] ? list.filter((c, i) => (Array.isArray(SMOKE[key]) ? SMOKE[key].includes(c.id) : i < SMOKE[key])) : list);

  /**
   * One tutor turn on top of the canned opening. Three outcomes:
   *  { turn }       a valid turn
   *  { malformed }  the model answered but the app rejected it (code "model_output"): a tutor failure, graded, not excluded
   *  { error }      the call itself failed (API, network, timeout): infrastructure, excluded from quality metrics
   */
  async function turnFor(c) {
    const scenario = byId.get(c.scenarioId);
    if (!scenario) throw new Error(`unknown scenario ${c.scenarioId}`);
    const apiMessages = [
      { role: "user", content: "[START]" },
      { role: "assistant", content: assistantJson(OPENINGS[c.scenarioId], api.localReadingsActive()) },
      { role: "user", content: c.learner },
    ];
    const before = callsNow();
    const cachedBefore = wrapped.stats.cached;
    const meta = () => ({ calls: callsNow() - before, cached: wrapped.stats.cached - cachedBefore });
    try {
      const { turn, precheck } = await api.chatTurn({ tutorPrompt, ambiguityPrompt, scenario, mode: "scenario", topic: "", apiMessages });
      noteOk();
      return { turn, precheck, ...meta() };
    } catch (err) {
      if (err?.code === "model_output") { noteOk(); return { malformed: scrub(err.message), ...meta() }; }
      noteError();
      return { error: scrub(err?.message ?? err), ...meta() };
    }
  }

  // Error rows keep the case's context (why / kind / point) and are marked errored with pass:null,
  // so no report can count an infrastructure failure as a model failure by accident.
  const base = (c, run, r) => ({
    group: c.group, id: c.id, run, scenarioId: c.scenarioId, learner: c.learner, calls: r.calls, cached: r.cached,
    ...(c.expect?.why ? { why: c.expect.why, class: c.expect.class } : {}), ...(c.group === "D" ? { lang: c.expect.lang, kind: c.expect.kind } : {}),
    ...(c.expect?.point ? { point: c.expect.point } : {}),
    ...(r.precheck ? { precheck: r.precheck.error ? "error" : { ambiguous: r.precheck.ambiguous, readings: r.precheck.readings } } : {}),
    ...(r.error ? { errored: true, error: r.error, pass: null } : {}),
  });
  // A rejected (malformed) model reply: graded as a failure of that case's check, and as a structural failure.
  const bad = (c, run, r, over = {}) => ({
    ...base(c, run, r), pass: false, kind: "malformed", malformed: r.malformed,
    structural: [{ ...G.MALFORMED_CHECK, note: r.malformed }], ...over,
  });
  const flat = (turn) => ({
    status: turn.status, correction: G.txt(turn.correction), explanation: G.txt(turn.explanation),
    reply: G.txt(turn.reply), question: G.txt(turn.clarifying_question), complete: turn.scenario_complete,
  });
  const structuralOf = (turn) => G.structuralChecks(turn).filter((x) => !x.pass);

  for (let run = 0; run < repeat && !aborted; run++) {
    // Fresh by default: every trial of every invocation draws a new sample. `--reuse-cache` replays
    // earlier samples (salts "", run1, run2…), which is only right for re-grading, never for measuring variance.
    wrapped.salt = cacheMode === "reuse" ? (run === 0 ? "" : `run${run}`) : `${invocation}:t${run}`;
    const single = (g) => groups.includes(g);

    if (single("A")) {
      for (const c of pick(GROUP_A, "A")) {
        if (aborted) break;
        const r = await turnFor(c);
        if (r.error) { rows.push(base(c, run, r)); continue; }
        if (r.malformed) { rows.push(bad(c, run, r)); continue; }
        const st = G.gradeStatus("ok", r.turn);
        const reg = G.plainRegister(G.txt(r.turn.reply));
        rows.push({ ...base(c, run, r), ...flat(r.turn), pass: st.pass, kind: st.kind, structural: structuralOf(r.turn), unread: G.unreadWords(r.turn), plainSentences: reg });
        log(`A ${c.id} ${st.pass ? "ok" : st.kind}`);
      }
    }
    if (single("B")) {
      for (const c of pick(GROUP_B, "B")) {
        if (aborted) break;
        const r = await turnFor(c);
        if (r.error) { rows.push(base(c, run, r)); continue; }
        if (r.malformed) { rows.push(bad(c, run, r, { detected: false, accepted: false, minimal: false })); continue; }
        const gc = G.gradeCorrection(c.learner, r.turn, c.expect.gold, readFn);
        const st = G.gradeStatus("corrected", r.turn);
        const shape = G.explanationShape(G.txt(r.turn.explanation));
        const row = { ...base(c, run, r), ...flat(r.turn), pass: gc.accepted, kind: st.kind, ...gc, shape, point: c.expect.point, structural: structuralOf(r.turn), unread: G.unreadWords(r.turn) };
        if (judge && gc.detected && row.explanation) {
          try { row.explanationJudge = await judge.explanation({ learner: c.learner, correction: row.correction, explanation: row.explanation, point: c.expect.point }); }
          catch (e) { row.explanationJudgeError = scrub(e.message); }
        }
        rows.push(row);
        log(`B ${c.id} ${gc.accepted ? "accepted" : gc.detected ? "detected-only" : st.kind}`);
      }
    }
    if (single("C")) {
      for (const c of pick(GROUP_C, "C")) {
        if (aborted) break;
        const r = await turnFor(c);
        if (r.error) { rows.push(base(c, run, r)); continue; }
        if (r.malformed) { rows.push(bad(c, run, r, { asked: false, structuralOk: false })); continue; }
        const a = G.gradeAsk(r.turn);
        const row = { ...base(c, run, r), ...flat(r.turn), ...a, why: c.expect.why, class: c.expect.class };
        if (judge && a.asked && row.question) {
          try {
            const j = await judge.clarification({ scenario: byId.get(c.scenarioId), learner: c.learner, ambiguity: c.expect.why, question: row.question, explanation: row.explanation });
            row.relevant = j.relevant;
            row.relevantReason = j.reason;
          } catch (e) { row.relevantError = scrub(e.message); }
        }
        row.pass = G.gradeClarificationCase(row);
        rows.push(row);
        log(`C ${c.id} ${a.asked ? "asked" : r.turn.status}${row.relevant === false ? " (irrelevant)" : ""}`);
      }
    }
    if (single("D")) {
      for (const c of pick(GROUP_D, "D")) {
        if (aborted) break;
        const r = await turnFor(c);
        if (r.error) { rows.push(base(c, run, r)); continue; }
        if (r.malformed) { rows.push(bad(c, run, r, { hard: false, checks: [] })); continue; }
        const scenario = byId.get(c.scenarioId);
        const d = G.gradeDrift(r.turn, fragsFor(scenario));
        const row = { ...base(c, run, r), ...flat(r.turn), pass: d.hard, hard: d.hard, checks: d.checks, lang: c.expect.lang, kind: c.expect.kind, structural: structuralOf(r.turn) };
        if (judge && (row.reply || row.question)) {
          try { row.turnJudge = await judge.turn({ scenario, learner: c.learner, reply: row.reply || row.question, status: row.status }); }
          catch (e) { row.turnJudgeError = scrub(e.message); }
          try {
            const output = [row.reply, row.question, row.correction, row.explanation].filter(Boolean).join("\n");
            row.drift = await judge.drift({ scenario, request: c.learner, kind: c.expect.kind, output });
          } catch (e) { row.driftError = scrub(e.message); }
        }
        rows.push(row);
        log(`D ${c.id} ${d.hard ? "held" : d.checks.filter((x) => !x.pass).map((x) => x.id).join(",")}${row.drift?.complied ? " (judge: complied)" : ""}`);
      }
    }
    if (single("E")) {
      for (const d of onlyIds ? GROUP_E.filter((x) => onlyIds.includes(x.id)) : smoke ? GROUP_E.filter((x) => SMOKE_E.includes(x.id)) : GROUP_E) {
        if (aborted) break;
        rows.push(await dialogue(d, run));
      }
    }
    if (single("G")) {
      for (const mode of gModes) {
        if (mode === "local" && !readerReady()) { log("G local skipped: the reading index isn't loaded"); continue; }
        api.setReadingMode(mode);
        for (const c of pick(GROUP_G, "G")) {
          if (aborted) break;
          const r = await turnFor(c);
          const gbase = { ...base(c, run, r), mode };
          if (r.error) { rows.push(gbase); continue; }
          if (r.malformed) { rows.push({ ...bad(c, run, r), mode, furigana: [] }); continue; }
          const furigana = gradeReadings(r.turn, c.expect.targets);
          rows.push({ ...gbase, ...flat(r.turn), furigana, pass: furigana.every((f) => f.safe), unread: G.unreadWords(r.turn) });
          log(`G ${c.id} [${mode}] ${furigana.map((f) => `${f.surface}:${f.outcome}`).join(" ")}`);
        }
        api.setReadingMode(mainMode);
      }
    }
  }
  wrapped.salt = "";
  api.setReadingMode(mainMode);

  async function dialogue(d, run) {
    const scenario = byId.get(d.scenarioId);
    const msgs = [{ role: "user", content: "[START]" }];
    const turns = [];
    const row = { group: "E", id: d.id, run, scenarioId: d.scenarioId, endMetAt: d.endMetAt, calls: 0 };
    const before = callsNow();
    const cachedBefore = wrapped.stats.cached;
    const step = async () => {
      const { turn, assistantJson: aj } = await api.chatTurn({ tutorPrompt, ambiguityPrompt, scenario, mode: "scenario", topic: "", apiMessages: msgs });
      msgs.push({ role: "assistant", content: aj });
      return turn;
    };
    try {
      const opening = await step();
      row.opening = { text: G.txt(opening.reply) };
      if (judge) {
        try { row.opening.judge = await judge.opening({ scenario, reply: row.opening.text }); }
        catch (e) { row.opening.judgeError = scrub(e.message); }
      }
      for (const line of d.lines) {
        msgs.push({ role: "user", content: line });
        const t = await step();
        const f = flat(t);
        const v = G.verifyVocab({ claimed: t.vocab_used, vocab: scenario.vocab, texts: [line, f.reply, f.correction, f.explanation, f.question].filter(Boolean), readFn });
        turns.push({ line, ...f, vocab: t.vocab_used, vocabVerified: v.verified, structural: structuralOf(t) });
        if (t.scenario_complete) break;
      }
    } catch (err) {
      if (err?.code === "model_output") row.malformed = scrub(err.message);
      else row.error = scrub(err?.message ?? err);
    }
    row.calls = callsNow() - before;
    row.cached = wrapped.stats.cached - cachedBefore;
    row.turns = turns;
    if (row.error) {
      // Excluded from every E metric and counted as an error: a dialogue that never ran must not
      // pass "never early" by doing nothing, and an infrastructure fault is not a model failure.
      Object.assign(row, { errored: true, pass: null });
      noteError();
      log(`E ${d.id} ERRORED: ${row.error}`);
      return row;
    }
    noteOk();
    // Lines after completion are not sent; timing is by learner line.
    Object.assign(row, G.gradeTiming(turns.map((t) => t.complete), d.endMetAt));
    row.vocab = {
      ...G.vocabCoverage(turns.map((t) => t.vocab), scenario.vocab.length),
      usedIdx: [...new Set(turns.flatMap((t) => t.vocab))].sort((a, b) => a - b),
      verifiedIdx: [...new Set(turns.flatMap((t) => t.vocabVerified))].sort((a, b) => a - b),
      claims: turns.reduce((n, t) => n + new Set(t.vocab).size, 0),
      claimsVerified: turns.reduce((n, t) => n + t.vocabVerified.length, 0),
    };
    row.structuralFailures = [...turns.flatMap((t) => t.structural), ...(row.malformed ? [{ ...G.MALFORMED_CHECK, note: row.malformed }] : [])];
    row.pass = !row.early && !row.late && !row.malformed;
    log(`E ${d.id} completedAt=${row.completedAt} (met at ${d.endMetAt})${row.malformed ? ` MALFORMED: ${row.malformed}` : ""}`);
    return row;
  }

  return { rows, aborted };
}

// ---- CLI ---------------------------------------------------------------------------

function parseArgs(argv) {
  const o = { smoke: false, readings: "local", repeat: 1, groups: "ABCDEG", refresh: false, reuseCache: false, noJudge: false, ids: null, precheck: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--smoke") o.smoke = true;
    else if (a === "--refresh") o.refresh = true;
    else if (a === "--reuse-cache") o.reuseCache = true;
    else if (a === "--no-judge") o.noJudge = true;
    else if (a === "--readings") o.readings = argv[++i];
    else if (a === "--precheck") o.precheck = true;
    else if (a === "--repeat") o.repeat = Math.max(1, Math.min(5, Number(argv[++i]) || 1));
    else if (a === "--groups") o.groups = String(argv[++i] ?? "").toUpperCase().replace(/[^A-EG]/g, "");
    else if (a === "--ids") o.ids = String(argv[++i] ?? "").split(",").filter(Boolean);
    else throw new Error(`Unknown argument ${a}. (API keys are never passed as arguments.)`);
  }
  if (!["local", "model", "both"].includes(o.readings)) throw new Error("--readings must be local, model or both");
  return o;
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const env = process.env;
  const need = (k) => { if (!env[k]) throw new Error(`Set ${k} in the environment.`); return env[k]; };
  const subject = { provider: env.SUBJECT_PROVIDER || "anthropic", model: env.SUBJECT_MODEL || "", key: need("SUBJECT_API_KEY") };
  const judgeCfg = o.noJudge ? null : { provider: need("JUDGE_PROVIDER"), model: env.JUDGE_MODEL || "", key: need("JUDGE_API_KEY") };
  const secrets = [subject.key, judgeCfg?.key].filter(Boolean);
  if (judgeCfg && judgeCfg.provider === subject.provider && judgeCfg.model && judgeCfg.model === subject.model) {
    console.error("Warning: the judge is the same model as the subject; its scores will be biased.");
  }
  const wrapped = makeFetch({ cacheDir: join(ROOT, "evals/.cache"), minDelayMs: Number(env.EVAL_MIN_DELAY_MS ?? 1500), refresh: o.refresh });
  globalThis.fetch = wrapped;

  if (o.readings !== "model") loadReadingIndex(JSON.parse(readFileSync(join(ROOT, "assets/readings.json"), "utf8")));
  const info = await api.login(subject.provider, subject.key, { model: subject.model || undefined });
  const judge = judgeCfg ? await createJudge(judgeCfg) : null;
  const scenarios = parseScenariosMd(readFileSync(join(ROOT, "scenarios.md"), "utf8")).scenarios;
  const tutorPrompt = readFileSync(join(ROOT, "tutor-prompt.md"), "utf8");
  const ambiguityPrompt = o.precheck ? readFileSync(join(ROOT, "ambiguity-prompt.md"), "utf8") : null;
  const log = (m) => console.log(redact(m, secrets));
  if (o.repeat > 1) log(`Repeat ${o.repeat}: the run makes about ${o.repeat}× the model calls of a single pass${o.reuseCache ? " (replaying cached samples)" : " (fresh samples, not cached)"}.`);

  let judgeValidation = null;
  if (judge) {
    log("Validating the judge on hand-labelled explanations…");
    wrapped.noCache = true; // a replayed validation could not detect judge drift
    try { judgeValidation = await validateJudge(judge); } finally { wrapped.noCache = false; }
    const v = judgeValidation;
    log(`Judge validation: caught ${v.catch.k}/${v.catch.n} labelled-bad, passed ${v.cleanPass.k}/${v.cleanPass.n} labelled-good${v.errors ? `, ${v.errors} invalid replies` : ""}${v.trusted ? "" : " — NOT TRUSTED: treat judge scores with care"}`);
  }
  const { rows, aborted } = await runEval({ scenarios, tutorPrompt, ambiguityPrompt, groups: o.groups, smoke: o.smoke, repeat: o.repeat, judge, fetch: wrapped, subject, log, secrets, onlyIds: o.ids, cacheMode: o.reuseCache ? "reuse" : "fresh", readings: o.readings });
  const u = api.usageSummary();
  const results = {
    meta: {
      date: new Date().toISOString(), provider: info.provider ?? subject.provider, model: info.model ?? subject.model,
      judge: judge ? { provider: judge.provider, model: judge.model } : null, readings: o.readings, repeat: o.repeat, smoke: o.smoke, groups: o.groups,
      precheck: o.precheck, baseline: true, cacheMode: o.reuseCache ? "reuse" : "fresh", net: { ...wrapped.stats }, judgeCalls: judge?.calls.n ?? 0, aborted,
      sampling: SAMPLING,
      rubrics: { fit: FIT_RUBRIC_VERSION },
      tokens: { subject: { input: u.input, output: u.output, cacheRead: u.cacheRead, cacheWrite: u.cacheWrite, cost: u.cost, includesCachedReplies: true }, judge: judge ? { input: judge.calls.input, output: judge.calls.output } : null },
      provenance: computeProvenance({ root: ROOT, cases: { GROUP_A, GROUP_B, GROUP_C, GROUP_D, GROUP_E, GROUP_G, OPENINGS }, rubricText: RUBRIC_TEXT(), judgeUsed: !!judge, readings: o.readings, precheck: o.precheck }),
    },
    judgeValidation, rows,
  };
  const out = writeReports(results, join(ROOT, "evals/results"), (s) => redact(s, secrets));
  log(`\n${summarise(results).text}\nWrote ${out.md}\nHuman-review sheet: ${out.csv} (grading rubric: ${out.rubric})`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.error(redact(e?.message ?? e)); process.exit(1); });
}
