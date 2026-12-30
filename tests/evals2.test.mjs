// Eval batch 2: trial aggregation, judge validation, review metadata/sheet, human-review workflow.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseScenariosMd } from "../src/scenarios.js";
import * as api from "../src/api.js";
import { wilson } from "../evals/graders.mjs";
import { aggregateBool, aggregateMean } from "../evals/stats.mjs";
import { makeFetch } from "../evals/net.mjs";
import { runEval } from "../evals/run.mjs";
import { summarise, markdown } from "../evals/report.mjs";
import { validateAgainst, JudgeOutputError, validateJudge, summariseValidation, createJudge, EXPLANATION_SCHEMA } from "../evals/judge.mjs";
import { JUDGE_VALIDATION } from "../evals/cases/judge-validation.mjs";
import { buildSheet, ingestSheet, checkIds, mergeReview, reviewedPath, rubricMarkdown } from "../evals/human.mjs";
import { reviewSheet } from "../evals/review-sheet.mjs";

const KEY = "sk-ant-api03-TESTKEY_abcdefghijklmnopqrstuvwxyz";
const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { "content-type": "application/json" } });
const msg = (p) => json({ id: "m", type: "message", role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: typeof p === "string" ? p : JSON.stringify(p) }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5 } });
const models = () => json({ data: [], has_more: false, first_id: null, last_id: null });
const scenarios = parseScenariosMd(readFileSync(new URL("../scenarios.md", import.meta.url), "utf8")).scenarios;
const META = { date: "2026-12-23T00:00:00.000Z", baseline: false, provider: "p", model: "m", readings: "local", repeat: 1, groups: "ABCDE", smoke: false };

// ---- 2.1 aggregation ---------------------------------------------------------------

const out = (rows) => rows.flatMap(([id, vs]) => vs.map((v, t) => ({ caseId: id, trial: t, v })));

test("aggregateBool: pooled, all-trials, flips, worst trial", () => {
  const g = aggregateBool(out([["a", [true, true, true]], ["b", [true, false, true]], ["c", [false, false, false]]]));
  assert.deepEqual(g.pooled, { k: 5, n: 9, rate: 5 / 9 });
  assert.deepEqual(g.allTrials, { k: 1, n: 3 });
  assert.equal(g.flips, 1);
  assert.equal(g.worstTrial, 1 / 3, "trial 1 was T,F,F");
  assert.equal(g.trials, 3);
});

test("aggregateBool: a case missing a trial stays in pooled but leaves the all-trials rate", () => {
  const g = aggregateBool(out([["a", [true, true, true]], ["b", [true, true]]]), { trials: 3 });
  assert.deepEqual(g.pooled, { k: 5, n: 5, rate: 1 });
  assert.deepEqual(g.allTrials, { k: 1, n: 1 });
});

test("interval: Wilson for one trial; deterministic, wider cluster bootstrap for repeated cases", () => {
  const one = aggregateBool(out([["a", [true]], ["b", [false]], ["c", [true]], ["d", [true]]]));
  assert.deepEqual(one.ci, wilson(3, 4));
  assert.equal(one.flips, null);
  const cases = Array.from({ length: 10 }, (_, i) => [`c${i}`, i < 5 ? [true, true, true] : [false, false, false]]);
  const g = aggregateBool(out(cases));
  assert.deepEqual(aggregateBool(out(cases)).ci, g.ci, "seeded, so repeatable");
  const w = wilson(15, 30);
  assert.ok(g.ci.hi - g.ci.lo > (w.hi - w.lo) * 1.3, "pseudo-replicated trials must not shrink the interval");
  assert.ok(g.ci.lo <= 0.5 && g.ci.hi >= 0.5);
  assert.equal(g.flips, 0);
});

test("aggregateMean: pooled mean and the worst trial mean", () => {
  const m = aggregateMean(out([["a", [5, 4]], ["b", [5, 2]]]));
  assert.equal(m.pooled.rate, 4);
  assert.equal(m.worstTrial, 3);
});

const okTurn = { status: "ok", original: null, correction: null, explanation: [], clarifying_question: null, reply: [{ t: "はい、そうですね。", r: null }], vocab_used: [0], scenario_complete: false };

async function stubSubject() {
  const calls = { post: 0 };
  const wrappedFor = (dir) => {
    const real = async (url, init) => {
      if (init?.method !== "POST") return models();
      calls.post++;
      return msg(okTurn);
    };
    return makeFetch({ realFetch: real, cacheDir: dir, minDelayMs: 0 });
  };
  return { calls, wrappedFor };
}

test("--repeat 3 runs every group three times, with fresh samples and no interval on the worst trial", async () => {
  const { calls, wrappedFor } = await stubSubject();
  const dir = mkdtempSync(join(tmpdir(), "evals-rep-"));
  const wrapped = wrappedFor(dir);
  globalThis.fetch = wrapped;
  api.setReadingMode("model");
  await api.login("anthropic", KEY);
  const tutorPrompt = readFileSync(new URL("../tutor-prompt.md", import.meta.url), "utf8");
  const go = (extra = {}) => runEval({ scenarios, tutorPrompt, smoke: true, repeat: 3, judge: null, fetch: wrapped, subject: {}, secrets: [KEY], ...extra });
  const { rows } = await go({ invocation: "inv1" });
  const per = (g) => rows.filter((r) => r.group === g).length;
  assert.deepEqual(["A", "B", "C", "D", "E"].map(per), [9, 12, 6, 9, 3], "3 trials of the smoke set, A and B included");
  assert.deepEqual([...new Set(rows.map((r) => r.run))], [0, 1, 2]);
  assert.ok(rows.every((r) => !r.cached), "fresh samples: nothing replayed from cache");
  const before = calls.post;
  const again = await go({ invocation: "inv2" });
  assert.equal(calls.post - before, again.rows.reduce((a, r) => a + r.calls, 0), "a second invocation is not a cache replay");
  const s = summarise({ meta: { ...META, repeat: 3 }, rows });
  assert.equal(s.trials, 3);
  assert.match(s.table, /Passed in all trials/);
  const a = s.metrics.find((m) => m.id === "A.ok");
  assert.deepEqual([a.n, a.allTrials.n, a.flips], [9, 3, 0]);
  assert.ok(a.ci && a.worstTrial !== undefined && !("worstCi" in a));
  // replaying is opt-in and shows up as cached rows
  const reuse1 = await go({ cacheMode: "reuse" });
  const reuse2 = await go({ cacheMode: "reuse" });
  assert.ok(reuse2.rows.every((r) => r.cached >= 1), "reuse replays from the cache");
  assert.ok(reuse1.rows.length === reuse2.rows.length);
});

// ---- 2.2 judge ---------------------------------------------------------------------

test("validateAgainst: missing, string score, out of range, non-object; strips unknown keys", () => {
  const ok = { clarity: 5, correctness: 4, fit: 3, false_claim: false, reason: "r" };
  assert.deepEqual(validateAgainst(EXPLANATION_SCHEMA, { ...ok, extra: 1 }), ok);
  for (const bad of [{ ...ok, clarity: "5" }, { ...ok, correctness: 6 }, { ...ok, fit: 4.5 }, { ...ok, false_claim: "no" }, (({ reason, ...r }) => r)(ok), null, []]) {
    assert.throws(() => validateAgainst(EXPLANATION_SCHEMA, bad), JudgeOutputError, JSON.stringify(bad));
  }
});

test("malformed judge JSON is a counted judge error, never a NaN in a mean", async () => {
  globalThis.fetch = async (url, init) => {
    if (init?.method !== "POST") return models();
    return msg('{"clarity":"high","correctness":5,"fit":4,"false_claim":false,"reason":"x"}');
  };
  const judge = await createJudge({ provider: "anthropic", key: KEY, model: "claude-opus-5-5" });
  await assert.rejects(() => judge.explanation({ learner: "l", correction: "c", explanation: "e" }), /clarity/);
  const rows = [
    { group: "B", id: "B01", run: 0, learner: "l", correction: "c", explanation: "e", detected: true, accepted: true, minimal: true, pass: true, explanationJudge: { clarity: 5, correctness: 5, fit: 5, false_claim: false, reason: "" } },
    { group: "B", id: "B02", run: 0, learner: "l", correction: "c", explanation: "e", detected: true, accepted: true, minimal: true, pass: true, explanationJudgeError: "judge output is missing \"fit\"" },
    ...Array.from({ length: 18 }, (_, i) => ({ group: "A", id: `A${i}`, run: 0, pass: true })),
  ];
  const s = summarise({ meta: META, rows });
  assert.equal(s.errors.judge.n, 1);
  const c = s.metrics.find((m) => m.id === "F.correctness");
  assert.ok(Number.isFinite(c.value) && c.n === 1 && c.excluded.judge === 1);
});

test("judge validation reports catch and clean-pass separately, dated; invalid replies are excluded and untrust it", async () => {
  const goodIdx = new Set(JUDGE_VALIDATION.map((j, i) => (j.label === "good" ? i : -1)).filter((i) => i >= 0));
  const goodItems = [...goodIdx];
  let i = -1;
  const judge = {
    model: "jm", provider: "jp",
    explanation: async (item) => {
      i++;
      const k = JUDGE_VALIDATION.indexOf(item);
      if (item.label === "bad") return { clarity: 3, correctness: 1, fit: 3, false_claim: true, reason: "" };
      return goodItems.indexOf(k) < 2 ? { clarity: 5, correctness: 1, fit: 5, false_claim: true, reason: "" } : { clarity: 5, correctness: 5, fit: 5, false_claim: false, reason: "" };
    },
  };
  const v = await validateJudge(judge, JUDGE_VALIDATION, () => new Date("2026-12-23T10:00:00Z"));
  assert.deepEqual([v.catch.k, v.catch.n, v.cleanPass.k, v.cleanPass.n], [8, 8, 2, 4]);
  assert.equal(v.date, "2026-12-23T10:00:00.000Z");
  assert.equal(v.trusted, false, "2/4 clean-pass is below 80%");
  const md = markdown({ meta: { ...META, judge: { provider: "jp", model: "jm" } }, judgeValidation: v, rows: [{ group: "A", id: "A01", run: 0, pass: true }] });
  assert.match(md, /2026-12-23/);
  assert.match(md, /caught 8\/8 labelled-bad, passed 2\/4 labelled-good/);
  assert.match(md, /over-flags/);
  // an invalid reply is an errored item, not a miss
  const flaky = { model: "jm", provider: "jp", explanation: async (item) => { if (item === JUDGE_VALIDATION[0]) throw new JudgeOutputError("bad json"); return { clarity: 5, correctness: item.label === "bad" ? 1 : 5, fit: 5, false_claim: item.label === "bad", reason: "" }; } };
  const f = await validateJudge(flaky);
  assert.equal(f.errors, 1);
  assert.equal(f.cleanPass.n, 3);
  assert.equal(f.trusted, false);
  // old stored validation (no date, no error field) still re-reports
  assert.deepEqual(summariseValidation([{ label: "bad", verdict: "bad", agree: true }, { label: "good", verdict: "bad", agree: false }]).cleanPass, { k: 0, n: 1 });
  assert.match(markdown({ meta: META, judgeValidation: { rows: [{ label: "bad", verdict: "bad", agree: true }] }, rows: [{ group: "A", id: "A01", run: 0, pass: true }] }), /date not recorded/);
});

test("judge validation bypasses the cache (a replay could not detect drift)", async () => {
  let posts = 0;
  const real = async (url, init) => {
    if (init?.method !== "POST") return models();
    posts++;
    return msg({ clarity: 5, correctness: 5, fit: 5, false_claim: false, reason: "" });
  };
  const wrapped = makeFetch({ realFetch: real, cacheDir: mkdtempSync(join(tmpdir(), "evals-val-")), minDelayMs: 0 });
  globalThis.fetch = wrapped;
  const judge = await createJudge({ provider: "anthropic", key: KEY, model: "claude-opus-5-5" });
  wrapped.noCache = true;
  await validateJudge(judge);
  await validateJudge(judge);
  wrapped.noCache = false;
  assert.equal(posts, JUDGE_VALIDATION.length * 2, "both validations hit the network");
  await judge.explanation({ learner: "x", correction: "y", explanation: "z" });
  await judge.explanation({ learner: "x", correction: "y", explanation: "z" });
  assert.equal(posts, JUDGE_VALIDATION.length * 2 + 1, "ordinary judge calls are still cached");
});

// ---- 2.3 review sheet --------------------------------------------------------------

test("review sheet proposes without touching the case files", () => {
  const casesDir = new URL("../evals/cases/", import.meta.url);
  const snap = () => readdirSync(casesDir).sort().map((f) => readFileSync(new URL(f, casesDir), "utf8"));
  const before = snap();
  const run = {
    meta: { date: "2026-12-22" },
    judgeValidation: { rows: [{ learner: "L-label", label: "good", verdict: "bad", correctness: 1, agree: false }, { label: "bad", verdict: "bad", agree: true }] },
    rows: [
      { group: "B", id: "B04", run: 0, learner: "もう一度説明して。", correction: "すみません、もう一度ご説明いただけますか。", accepted: false, ratio: 1.63 },
      { group: "B", id: "B08", run: 0, learner: "あなたのお名前は何ですか。", correction: "長い", explanation: "e", ratio: 2.3 },
      { group: "B", id: "B12", run: 0, learner: "水をもう一つください。", status: "ok", explanation: "n" },
      { group: "C", id: "C03", run: 0, status: "corrected", reply: "どちらがわかりにくかったですか。" },
      { group: "E", id: "E06", run: 0, completedAt: 4, early: true, withinOne: true, turns: [{ line: "a" }, { line: "b" }, { line: "c" }, { line: "場所は", reply: "承知いたしました" }] },
    ],
  };
  const md = reviewSheet(run);
  for (const needle of ["B04", "B08", "B12", "C03 |", "E06", "Nothing here has been applied", "L-label", "must-ask", "repair-acceptable"]) assert.ok(md.includes(needle), needle);
  assert.match(md, /C03 \| .* \| corrected \| yes \| repair-acceptable/);
  assert.equal((md.match(/Decision: ____/g) ?? []).length >= 6, true);
  assert.deepEqual(snap(), before);
});

// ---- 2.4 human workflow ------------------------------------------------------------

const bRow = (id, judged = true) => ({ group: "B", id, run: 0, learner: `L${id}`, correction: `C${id}`, explanation: `E${id}`, ...(judged ? { explanationJudge: { clarity: 5, correctness: 5, fit: 5, false_claim: false, reason: "" } } : {}) });
const fill = (csv, ids) => csv.split("\n").map((line) => { const id = ids.find((i) => line.startsWith(`"${i}"`)); return id ? line.replace(/,,,,,$/, ",5,5,4,n,") : line; }).join("\n");

test("ingest: duplicate and unknown IDs fail with the IDs named; clean sheet merges into a copy", () => {
  const run = { meta: META, rows: [bRow("B01"), bRow("B02"), bRow("B03", false)] };
  const csv = buildSheet(run);
  const filled = fill(csv, ["B01", "B02", "B03"]);
  const dupe = filled.trimEnd() + "\n" + filled.split("\n").find((l) => l.startsWith('"B01"')) + "\n";
  assert.throws(() => ingestSheet(dupe), /Duplicate id\(s\) in the sheet: B01/);
  const unknown = filled.trimEnd() + '\n"B99","l","c","e",5,5,5,n,\n';
  assert.throws(() => checkIds(ingestSheet(unknown), run), /Unknown id\(s\) not in this run: B99/);
  const grades = ingestSheet(filled);
  assert.equal(grades.length, 3);
  assert.throws(() => mergeReview(run, grades, { rater: "", date: "2026-12-23" }), /--rater is required/);
  assert.throws(() => mergeReview(run, grades, { rater: "../x", date: "2026-12-23" }), /--rater/);
  const copy = mergeReview(run, grades, { rater: "ben", date: "2026-12-23", sheet: "s.csv" });
  assert.equal(copy.human.rater, "ben");
  assert.equal(copy.human.date, "2026-12-23");
  assert.equal(copy.human.grades.length, 3);
  assert.equal(run.human, undefined, "the original run object is untouched");
  assert.equal(reviewedPath("evals/results/r.json", "ben", "2026-12-23", () => false), "evals/results/r.reviewed-ben-2026-12-23.json");
  const taken = new Set(["evals/results/r.reviewed-ben-2026-12-23.json"]);
  assert.equal(reviewedPath("evals/results/r.json", "ben", "2026-12-23", (p) => taken.has(p)), "evals/results/r.reviewed-ben-2026-12-23-2.json");
});

test("the baseline-style sheet is unchanged, and the rubric companion carries the anchors", () => {
  const csv = buildSheet({ meta: META, rows: [bRow("B01")] });
  assert.equal(csv.split("\n")[0], "id,learner,tutor_correction,tutor_explanation,clarity_1to5,correctness_1to5,fit_1to5,false_claim_yn,notes");
  const r = rubricMarkdown();
  for (const w of ["clarity", "correctness", "fit", "false_claim", "**5**", "**3**", "**1**"]) assert.ok(r.includes(w), w);
  assert.ok(!/judge.?s? score/i.test(r.replace("Do not look at the judge's scores", "")));
});

test("report shows human, judge and paired denominators separately; old array shape still reads", () => {
  const rows = [...Array.from({ length: 24 }, (_, i) => bRow(`B${String(i + 1).padStart(2, "0")}`)), bRow("B25", false)];
  const grades = Array.from({ length: 25 }, (_, i) => ({ id: `B${String(i + 1).padStart(2, "0")}`, clarity: 5, correctness: 5, fit: 5, false_claim: false, notes: "" }));
  const newShape = { meta: { ...META, baseline: true }, rows, human: { rater: "ben", date: "2026-12-23", grades } };
  const md = markdown(newShape);
  assert.match(md, /human n=25, judge n=24, paired n=24; unpaired: B25 \(no judge score\)/);
  assert.match(md, /rater ben, 2026-12-23/);
  const f = (res) => summarise(res).metrics.filter((m) => m.id.startsWith("F.human") || m.id === "F.agreement").map((m) => [m.id, m.n]);
  assert.deepEqual(f(newShape), [["F.human-no-false", 25], ["F.human-mean", 25], ["F.agreement", 24]]);
  assert.deepEqual(f({ ...newShape, human: grades }), f(newShape));
});
