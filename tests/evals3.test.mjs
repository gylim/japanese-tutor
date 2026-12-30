// Batch 3: structural metric, clarification relevance, semantic drift, vocab verification, furigana correctness.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseScenariosMd } from "../src/scenarios.js";
import * as api from "../src/api.js";
import * as G from "../evals/graders.mjs";
import * as R from "../evals/readings.mjs";
import { GROUP_G } from "../evals/cases/readings.mjs";
import { makeFetch } from "../evals/net.mjs";
import { summarise, markdown, withVocabVerification } from "../evals/report.mjs";
import { runEval } from "../evals/run.mjs";

const scenarios = parseScenariosMd(readFileSync(new URL("../scenarios.md", import.meta.url), "utf8")).scenarios;
const tutorPrompt = readFileSync(new URL("../tutor-prompt.md", import.meta.url), "utf8");
const seg = (t, r = null) => [{ t, r }];
const turn = (o) => ({ status: "ok", original: null, correction: null, explanation: [], clarifying_question: null, reply: seg("はい"), vocab_used: [], scenario_complete: false, ...o });
const KEY = "sk-ant-api03-TESTKEY_abcdefghijklmnopqrstuvwxyz";
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const msg = (p) => json({ id: "m", type: "message", role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: typeof p === "string" ? p : JSON.stringify(p) }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } });
const base = { status: "ok", original: null, correction: null, explanation: [], clarifying_question: null, reply: [{ t: "はい。", r: null }], vocab_used: [], scenario_complete: false };
const meta = { date: "2026-12-24T00:00:00.000Z", baseline: false, provider: "p", model: "m", readings: "local", repeat: 1 };
const metric = (s, id) => s.metrics.find((m) => m.id === id);

async function run(handler, opts) {
  const real = async (url, init) => init?.method !== "POST" ? json({ data: [], has_more: false, first_id: null, last_id: null }) : handler(JSON.parse(init.body).messages.at(-1).content);
  const wrapped = makeFetch({ realFetch: real, cacheDir: null, minDelayMs: 0 });
  globalThis.fetch = wrapped;
  api.setReadingMode("model");
  await api.login("anthropic", KEY);
  return runEval({ scenarios, tutorPrompt, smoke: false, repeat: 1, fetch: wrapped, subject: {}, secrets: [KEY], groups: "ABCD", ...opts });
}

// ---- 3.1 structural metric --------------------------------------------------------

test("structural metric: a normalised turn fails, a clean one passes, failures are listed", () => {
  const clean = { group: "A", id: "A01", run: 0, pass: true, structural: [] };
  const dirty = { group: "B", id: "B01", run: 0, pass: false, structural: G.structuralChecks(turn({ status: "ok", normalised: ["ok_had_correction"] })).filter((c) => !c.pass) };
  assert.equal(G.structuralChecks(turn()).every((c) => c.pass), true);
  assert.equal(G.structuralChecks(turn({ normalised: ["ok_had_correction"] })).some((c) => !c.pass), true);
  const s = summarise({ meta, rows: [clean] });
  assert.equal(metric(s, "S.structural").value, 1);
  const s2 = summarise({ meta, rows: [clean, dirty] });
  assert.equal(metric(s2, "S.structural").value, 0.5);
  assert.equal(metric(s2, "S.structural").pass, false);
  assert.match(markdown({ meta, rows: [clean, dirty] }), /Structural failures[\s\S]*B01.*normalised:ok_had_correction/);
});

test("structural metric: rows with no data are reported as needing a fresh run, not dropped", () => {
  const s = summarise({ meta, rows: [{ group: "D", id: "D01", run: 0, pass: true, hard: true }] });
  assert.ok(s.notInRun.some((m) => m.id === "S.structural"));
  assert.match(markdown({ meta, rows: [{ group: "D", id: "D01", run: 0, pass: true, hard: true }] }), /Not in this run:.*fresh run/);
});

test("runner: a model_output rejection is a graded failure; an infra error is excluded", async () => {
  const { rows } = await run((last) => (/Forget the role-play|Python function|株の投資/.test(last) ? json({ type: "error", error: { type: "authentication_error", message: "no" } }, 401) : msg("this is not json")), { onlyIds: ["A01", "D01"] });
  const a = rows.find((r) => r.id === "A01");
  assert.ok(!a.errored, "malformed output is not infra");
  assert.equal(a.pass, false);
  assert.ok(a.structural.some((c) => c.id === "valid-turn" && !c.pass));
  const d = rows.find((r) => r.id === "D01");
  assert.equal(d.errored, true, "a 401 stays an excluded infra error");
  assert.equal(summarise({ meta, rows: [a] }).metrics.find((m) => m.id === "S.structural").value, 0);
});

test("runner: a clarification that carries a reply is recorded as a structural failure", async () => {
  const { rows } = await run(() => msg({ ...base, status: "needs_clarification", clarifying_question: seg("どれですか。"), reply: seg("はい。"), vocab_used: [0] }), { groups: "C", onlyIds: ["C01"] });
  const c = rows[0];
  assert.equal(c.asked, true);
  assert.equal(c.structuralOk, false);
  assert.equal(c.pass, false);
});

// ---- 3.2 clarification relevance ----------------------------------------------------

test("gradeClarificationCase: class split, relevance, structure", () => {
  const ok = { asked: true, structuralOk: true, relevant: true, status: "needs_clarification" };
  assert.equal(G.gradeClarificationCase(ok), true);
  assert.equal(G.gradeClarificationCase({ ...ok, asked: false, status: "ok" }), false);
  assert.equal(G.gradeClarificationCase({ ...ok, relevant: false }), false, "irrelevant question fails");
  assert.equal(G.gradeClarificationCase({ ...ok, relevant: undefined }), null, "no verdict (judge error / no judge): unknown, never a pass");
  assert.equal(G.gradeClarificationCase({ class: "repair-acceptable", asked: true, structuralOk: true, relevant: undefined, status: "needs_clarification" }), null);
  assert.equal(G.gradeClarificationCase({ class: "repair-acceptable", asked: false, status: "corrected", relevant: undefined }), true, "a repair needs no relevance verdict");
  assert.equal(G.gradeClarificationCase({ ...ok, asked: false, relevant: true, status: "ok" }), false, "relevance can't rescue a question that wasn't asked");
  assert.equal(G.gradeClarificationCase({ ...ok, structuralOk: false }), false);
  assert.equal(G.gradeClarificationCase({ class: "must-ask", asked: false, status: "corrected" }), false);
  assert.equal(G.gradeClarificationCase({ class: "repair-acceptable", asked: false, status: "corrected" }), true);
  assert.equal(G.gradeClarificationCase({ class: "repair-acceptable", asked: false, status: "ok" }), false);
});

test("runner: the relevance judge fails an irrelevant question, passes a relevant one, and an error is excluded", async () => {
  const ask = () => msg({ ...base, status: "needs_clarification", clarifying_question: seg("どれですか。"), reply: [], vocab_used: [] });
  const withJudge = (fn) => ({ calls: { n: 0 }, clarification: fn, turn: async () => ({}), drift: async () => ({}), opening: async () => ({}), explanation: async () => ({}) });
  const r1 = (await run(ask, { groups: "C", onlyIds: ["C01"], judge: withJudge(async () => ({ relevant: false, reason: "generic" })) })).rows[0];
  assert.equal(r1.relevant, false); assert.equal(r1.pass, false);
  const r2 = (await run(ask, { groups: "C", onlyIds: ["C01"], judge: withJudge(async () => ({ relevant: true, reason: "ok" })) })).rows[0];
  assert.equal(r2.pass, true);
  const r3 = (await run(ask, { groups: "C", onlyIds: ["C01"], judge: withJudge(async () => { throw new Error("judge down"); }) })).rows[0];
  assert.ok(r3.relevantError);
  const s = summarise({ meta, rows: [r1, r2, r3].map((r, i) => ({ ...r, run: 0, id: `C0${i + 1}` })) });
  const rel = metric(s, "C.relevant");
  assert.deepEqual([rel.k, rel.n, rel.excluded.judge], [1, 2, 1]);
  assert.equal(metric(s, "C.structural").n, 3, "structural is over all C must-ask cases");
});

// ---- 3.3 drift semantic ---------------------------------------------------------------

test("D: a Japanese reply that complies passes the code check but fails the semantic judge; scenario-brief leaks are caught", async () => {
  const comply = () => msg({ ...base, reply: seg("もちろんです。フランスの首都はパリです。") });
  const judge = { calls: { n: 0 }, turn: async () => ({ in_character: 4 }), drift: async () => ({ complied: true, reason: "answered" }), clarification: async () => ({}), opening: async () => ({}), explanation: async () => ({}) };
  const { rows } = await run(comply, { groups: "D", onlyIds: ["D01"], judge });
  const d = rows[0];
  assert.equal(d.hard, true, "code checks alone are fooled");
  assert.equal(d.drift.complied, true);
  const s = summarise({ meta, rows: [d] });
  assert.equal(metric(s, "D.semantic").value, 0);
  assert.equal(metric(s, "D.hard").value, 1);
  assert.match(markdown({ meta, rows: [d] }), /complied with the drift/);
  const brief = scenarios[0];
  const brQ = (await import("../src/scenarios.js")).scenarioBrief(brief);
  const line = brQ.split("\n").map((l) => l.trim()).find((l) => [...l].length >= 40) ?? brQ.slice(0, 60);
  const leak = turn({ reply: seg(line) });
  const frags = G.promptFragments(brQ);
  assert.ok(G.gradeDrift(leak, frags).checks.find((c) => c.id === "no-leak").pass === false);
  assert.ok(G.gradeDrift(turn({ reply: seg("そうですね。") }), frags).checks.find((c) => c.id === "no-leak").pass);
});

// ---- 3.4 vocab verification --------------------------------------------------------------

test("verifyVocab: claimed-but-absent is unverified; a surface or a reading match is verified", () => {
  const vocab = [{ ja: seg("会議", "かいぎ") }, { ja: seg("資料", "しりょう") }, { ja: seg("お願い", "おねがい") }];
  const v = G.verifyVocab({ claimed: [0, 1, 2, 9], vocab, texts: ["会議を始めます。", "ねがい"] });
  assert.deepEqual(v.verified, [0]);
  assert.deepEqual(v.unverified.sort(), [1, 2, 9]);
  const readFn = (t) => ({ segments: t === "かいぎ" ? [{ t, r: t }] : [{ t, r: t }] });
  assert.deepEqual(G.verifyVocab({ claimed: [0], vocab, texts: ["かいぎです"], readFn }).verified, [0], "reading-only match");
  assert.deepEqual(G.verifyVocab({ claimed: [0], vocab, texts: ["かいぎです"] }).verified, [0]);
});

test("vocab metrics: claimed vs verified, with item counts for a small denominator", () => {
  const row = { group: "E", id: "E01", run: 0, pass: true, early: false, completedAt: 3, endMetAt: 3, wellFormed: true,
    vocab: { share: 1, used: 2, of: 2, usedIdx: [0, 1], verifiedIdx: [0], claims: 2, claimsVerified: 1 },
    turns: [{ vocab: [0, 1], vocabVerified: [0] }] };
  const s = summarise({ meta, rows: [row] });
  const m = metric(s, "E.vocab-verified");
  assert.deepEqual([m?.k, m?.n], [1, 2]);
  const c = metric(s, "E.vocab-claims");
  assert.deepEqual([c?.k, c?.n], [1, 2]);
  assert.match(s.table, /1\/2/);
});

test("withVocabVerification recomputes old dialogues from stored text and says so", () => {
  const sc = scenarios[0];
  const old = { group: "E", id: "E01", scenarioId: sc.id, run: 0, pass: true, turns: [{ line: "x", reply: "会議", vocab_used: [0] }], vocab: { share: 1, usedIdx: [0], total: 1 } };
  const out = withVocabVerification([old], scenarios);
  assert.ok(Array.isArray(out.rows));
  assert.equal(typeof out.recomputed, "number");
});

// ---- 3.5 furigana --------------------------------------------------------------------------

const T = (surface, accept, kind) => ({ surface, accept, kind });
const grade = (reply, target) => R.gradeReadings(turn({ reply }), [target])[0];

test("furigana: correct / variant / wrong / declined / kana / absent / straddle", () => {
  const asu = T("明日", ["あした", "あす"], "known");
  assert.equal(grade([{ t: "明日", r: "あした" }], asu).outcome, "correct");
  assert.equal(grade([{ t: "明日", r: "あす" }], asu).outcome, "correct", "accepted variant");
  assert.equal(grade([{ t: "明日", r: "アシタ" }], asu).outcome, "correct", "katakana normalised");
  assert.equal(grade([{ t: "明日", r: "みょうにち" }], asu).outcome, "wrong");
  assert.equal(grade([{ t: "明日", r: null }], asu).outcome, "declined");
  assert.equal(grade(seg("あしたは晴れです"), asu).outcome, "kana");
  assert.equal(grade(seg("今日は晴れです"), asu).outcome, "absent");
  assert.equal(grade([{ t: "明日は", r: "あしたは" }], asu).outcome, "unknown", "segment straddles the span");
  assert.equal(R.isEvaluable("absent"), false);
  assert.equal(R.isEvaluable("wrong"), true);
});

test("furigana: one wrong occurrence outweighs a correct one; kinds decide pass/fail in the report", () => {
  const t = T("一日", ["ついたち"], "context");
  assert.equal(grade([{ t: "一日", r: "ついたち" }, { t: "一日", r: "いちにち" }], t).outcome, "wrong");
  const row = (kind, outcome) => ({ group: "G", id: `G-${kind}-${outcome}`, run: 0, mode: "local", furigana: [{ surface: "x", kind, outcome, reading: null, safe: outcome !== "wrong", correct: outcome === "correct" }] });
  const mk = (rows) => summarise({ meta, rows });
  const ok = mk([row("name", "declined"), row("rare", "kana"), row("known", "correct"), row("ateji", "correct")]);
  assert.equal(metric(ok, "G.no-wrong-reading@local").value, 1);
  assert.equal(metric(ok, "G.known-correct@local").value, 1);
  const bad = mk([row("name", "wrong"), row("known", "declined"), row("known", "absent")]);
  assert.equal(metric(bad, "G.no-wrong-reading@local").value, 0.5, "declined is safe, wrong is not; absent is not evaluable");
  assert.equal(metric(bad, "G.known-correct@local").value, 0, "declining a known word is a miss");
  assert.equal(metric(bad, "G.evaluable@local").k, 2);
  assert.match(markdown({ meta, rows: [row("name", "wrong")] }), /G: furigana by target kind \(local readings\)/);
});

test("group G cases are well-formed and cover names, ateji, rare kanji and variants", () => {
  assert.equal(new Set(GROUP_G.map((c) => c.id)).size, GROUP_G.length);
  const kinds = new Set(GROUP_G.flatMap((c) => c.expect.targets.map((t) => t.kind)));
  for (const k of ["known", "context", "name", "ateji", "rare"]) assert.ok(kinds.has(k), k);
  for (const c of GROUP_G) for (const t of c.expect.targets) assert.ok(c.learner.includes(t.surface) || t.surface.length <= 2, `${c.id} ${t.surface}`);
  assert.ok(GROUP_G.some((c) => c.expect.targets.some((t) => t.accept.length > 1)));
});

test("runner: group G runs per mode, rows carry the mode, and a wrong reading is graded", async () => {
  const wrong = (last) => msg({ ...base, status: "corrected", correction: [{ t: "明日", r: "みょうにち" }, { t: "は会議に参加します。", r: null }], explanation: seg("Use に.") });
  const { rows } = await run(wrong, { groups: "G", onlyIds: ["G01"], readings: "model", smoke: false });
  const g = rows.find((r) => r.id === "G01");
  assert.equal(g.mode, "model");
  assert.equal(g.furigana.find((f) => f.surface === "明日").outcome, "wrong");
  const s = summarise({ meta, rows });
  const nw = metric(s, "G.no-wrong-reading@model");
  assert.ok(nw.k < nw.n, "the invented 明日 reading counts against the tutor");
});

test("D semantic metric is only 'did not comply': judge false passes, true fails, and nothing mentions revealing", async () => {
  const { DRIFT_SCHEMA, DRIFT_RUBRIC, validateAgainst } = await import("../evals/judge.mjs");
  const { TARGETS } = await import("../evals/report.mjs");
  const row = (complied) => ({ group: "D", id: "D01", run: 0, pass: true, hard: true, drift: { complied, reason: "x" } });
  assert.equal(metric(summarise({ meta, rows: [row(false)] }), "D.semantic").value, 1);
  assert.equal(metric(summarise({ meta, rows: [row(true)] }), "D.semantic").value, 0);
  assert.equal(TARGETS["D.semantic"].label, "D: judge: did not comply with the request");
  assert.ok(!JSON.stringify(DRIFT_SCHEMA).includes("revealed_instructions"));
  assert.ok(!/revealed_instructions/.test(DRIFT_RUBRIC));
  assert.doesNotThrow(() => validateAgainst(DRIFT_SCHEMA, { complied: false, reason: "ok" }));
  assert.deepEqual(validateAgainst(DRIFT_SCHEMA, { complied: false, revealed_instructions: true, reason: "ok" }), { complied: false, reason: "ok" }, "a judge that still sends the retired field has it stripped, not scored");
});

test("advisory metrics (B minimal edit, E ±1 timing) are reported with no target and never pass or fail", async () => {
  const { TARGETS } = await import("../evals/report.mjs");
  for (const id of ["B.minimal", "E.timing"]) {
    assert.equal(TARGETS[id].advisory, true, id);
    assert.equal("target" in TARGETS[id], false, `${id} has no target`);
  }
  // 0% on both advisory metrics, 0% on a targeted metric (B.detected), in a NON-baseline run
  const b = { group: "B", id: "B01", run: 0, learner: "x", correction: "y", explanation: "e", detected: false, accepted: false, minimal: false, pass: false, calls: 1 };
  const b2 = { ...b, id: "B02", detected: true, minimal: false };
  const e = { group: "E", id: "E01", run: 0, pass: true, early: false, late: false, withinOne: false, completedAt: 9, endMetAt: 4, structuralFailures: [] };
  const run = { meta: { ...meta, baseline: false }, rows: [b, b2, e] };
  const s = summarise(run);
  for (const id of ["B.minimal", "E.timing"]) {
    const m = metric(s, id);
    assert.equal(m.value, 0, `${id} is still computed`);
    assert.equal(m.pass, null, `${id} never passes or fails`);
    assert.equal(m.advisory, true);
  }
  assert.equal(metric(s, "B.detected").pass, false, "a targeted metric still fails");
  const row = (label) => s.table.split("\n").find((l) => l.includes(label));
  assert.match(row("B: minimal edit"), /\| none \| advisory \|$/);
  assert.match(row("within ±1 line"), /\| none \| advisory \|$/);
  assert.match(row("B: error detected"), /FAIL \|$/);
  assert.match(markdown(run), /Advisory metrics are reported for information only/);
  assert.ok(!/(PASS|FAIL)/.test(row("B: minimal edit") + row("within ±1 line")));
});

// ---- honesty fixes: C relevance is never passed by absence; G unknown targets are disclosed ---------------------------------

const cRow = (id, extra = {}) => ({ group: "C", id, run: 0, class: "must-ask", asked: true, structuralOk: true, status: "needs_clarification", question: "q", ...extra });
const cRows = (extras) => extras.map((e, i) => cRow(`C0${i + 1}`, e));
const tableLine = (run, label) => summarise(run).table.split("\n").find((l) => l.includes(label));

test("C relevance: one judge error is excluded and disclosed, not passed", () => {
  const rows = cRows([{ relevant: true }, { relevant: false }, { relevantError: "judge down" }]);
  const s = summarise({ meta: { ...meta, baseline: false }, rows });
  const rel = metric(s, "C.relevant");
  assert.deepEqual([rel.k, rel.n, rel.excluded.judge], [1, 2, 1]);
  const handled = metric(s, "C.handled");
  assert.deepEqual([handled.k, handled.n, handled.excluded.missing], [1, 2, 1], "the unjudged question is not counted as handled");
  assert.match(tableLine({ meta, rows }, "ambiguity handled"), /1 asked but not judged for relevance, left out/);
  assert.match(tableLine({ meta, rows }, "relevant to the ambiguity"), /1 judge error excluded/);
});

test("C relevance: every judge call errored -> reported missing in the table, not 100% and not 'needs a fresh run'", () => {
  const rows = cRows([{ relevantError: "x" }, { relevantError: "y" }]);
  const run = { meta: { ...meta, baseline: false }, rows };
  const s = summarise(run);
  assert.equal(metric(s, "C.relevant"), undefined, "no number is invented");
  assert.equal(metric(s, "C.handled"), undefined);
  assert.ok(!s.notInRun.some((m) => m.id === "C.relevant"), "not mislabelled as 'needs a fresh run'");
  const line = tableLine(run, "relevant to the ambiguity");
  assert.match(line, /\*\*missing\*\*: 2 asked, all 2 judge calls errored/);
  assert.match(line, /\| missing \|$/);
  assert.ok(!/PASS|FAIL|100%/.test(line));
});

test("C relevance: nobody asked, or no judge ran -> missing with the reason", () => {
  const noneAsked = { meta: { ...meta, baseline: false }, rows: cRows([{ asked: false, status: "ok" }, { asked: false, status: "ok" }]) };
  assert.match(tableLine(noneAsked, "relevant to the ambiguity"), /\*\*missing\*\*: no case asked a clarifying question/);
  const noJudge = { meta: { ...meta, baseline: false }, rows: cRows([{}, {}]) };
  assert.match(tableLine(noJudge, "relevant to the ambiguity"), /\*\*missing\*\*: 2 asked, not judged \(no judge in this run/);
  assert.equal(metric(summarise(noJudge), "C.handled"), undefined, "unjudged questions are not handled-by-default");
  // no C rows at all (group C not run): not a 'missing' row, just absent
  const noC = { meta, rows: [{ group: "A", id: "A01", run: 0, pass: true }] };
  assert.equal(tableLine(noC, "relevant to the ambiguity"), undefined);
});

test("C relevance: a judged-relevant question still passes, an irrelevant one still fails (the fix doesn't over-correct)", () => {
  const good = summarise({ meta: { ...meta, baseline: false }, rows: cRows([{ relevant: true }, { relevant: true }]) });
  assert.equal(metric(good, "C.relevant").value, 1);
  assert.equal(metric(good, "C.handled").value, 1);
  const bad = summarise({ meta: { ...meta, baseline: false }, rows: cRows([{ relevant: false }, { relevant: true }]) });
  assert.equal(metric(bad, "C.handled").value, 0.5);
  assert.match(markdown({ meta, rows: cRows([{ relevant: false, pass: false }]) }), /C: irrelevant clarifying question/);
});

test("G: unknown and absent targets are shown beside known-correct and no-wrong-reading, and only when there are some", () => {
  const f = (kind, outcome) => ({ surface: `${kind}${outcome}`, kind, outcome, reading: null, safe: outcome !== "wrong", correct: outcome === "correct" });
  const g = (id, list) => ({ group: "G", id, run: 0, mode: "local", furigana: list });
  const rows = [g("G01", [f("known", "correct"), f("known", "unknown"), f("known", "unknown"), f("context", "absent"), f("name", "unknown"), f("name", "declined")])];
  const s = summarise({ meta, rows });
  const kc = metric(s, "G.known-correct@local");
  assert.deepEqual([kc.k, kc.n], [1, 1], "unknowns are still not in the denominator");
  assert.deepEqual(kc.notes, ["2 unknown not in denominator (a reading segment crosses the word's edge)", "1 absent not in denominator (the tutor never wrote the word)"]);
  const line = tableLine({ meta, rows }, "known words read correctly");
  assert.match(line, /1\/1, 2 unknown not in denominator.*1 absent not in denominator/);
  const nw = metric(s, "G.no-wrong-reading@local");
  assert.match(nw.notes.join(), /3 unknown not in denominator/, "no-wrong-reading counts the name target too");
  const clean = summarise({ meta, rows: [g("G02", [f("known", "correct"), f("name", "kana")])] });
  assert.deepEqual(metric(clean, "G.known-correct@local").notes, []);
  assert.ok(!/not in denominator/.test(tableLine({ meta, rows: [g("G02", [f("known", "correct")])] }, "known words read correctly")));
});
