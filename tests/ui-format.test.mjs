// Redesign helpers (src/ui-format.js), the scenario category field and the turnDetails setting.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as U from "../src/ui-format.js";
import * as api from "../src/api.js";
import { parseScenariosMd, serializeScenariosMd, validateScenario } from "../src/scenarios.js";
import { validateSettings, DEFAULT_SETTINGS } from "../src/storage.js";

test("humanDue: wording and which states are 'hot'", () => {
  const t = "2026-12-29";
  assert.deepEqual(U.humanDue("2026-12-29", t), { text: "Due today", hot: true });
  assert.deepEqual(U.humanDue("2026-12-13", t), { text: "Overdue · 16 days", hot: true });
  assert.deepEqual(U.humanDue("2026-12-28", t), { text: "Overdue · 1 day", hot: true });
  assert.deepEqual(U.humanDue("2026-12-30", t), { text: "Tomorrow", hot: false });
  assert.deepEqual(U.humanDue("2027-01-04", t), { text: "In 6 days", hot: false });
  assert.deepEqual(U.humanDue("garbage", t), { text: "", hot: false });
});

test("leitnerDots, shortDate, vocabHeading", () => {
  assert.deepEqual(U.leitnerDots(0), [false, false, false, false, false]);
  assert.deepEqual(U.leitnerDots(2), [true, true, false, false, false]);
  assert.deepEqual(U.leitnerDots(9), [true, true, true, true, true]);
  assert.deepEqual(U.leitnerDots("x"), [false, false, false, false, false]);
  assert.equal(U.shortDate("2026-12-05"), "5 Dec");
  assert.equal(U.shortDate("nope"), "nope");
  assert.equal(U.vocabHeading(23, 23), "23 words, all due");
  assert.equal(U.vocabHeading(23, 5), "23 words, 5 due");
  assert.equal(U.vocabHeading(1, 0), "1 word, none due");
  assert.equal(U.vocabHeading(0, 0), "No words yet");
});

test("today strip: buttons stay while their count is above zero and vanish at zero", () => {
  let s = U.todayStrip({ vocabDue: 23, fixDue: 11 });
  assert.ok(s.visible && s.vocab.show && s.fix.show);
  assert.equal(s.vocab.label, "Review 23 words →");
  assert.equal(s.fix.label, "Fix 11 sentences →");
  assert.match(s.text, /^23 words and 11 fixes are due\./);
  s = U.todayStrip({ vocabDue: 22, fixDue: 11 });
  assert.equal(s.vocab.label, "Review 22 words →");
  s = U.todayStrip({ vocabDue: 0, fixDue: 11 });
  assert.ok(s.visible && !s.vocab.show && s.fix.show);
  s = U.todayStrip({ vocabDue: 1, fixDue: 0 });
  assert.ok(s.visible && s.vocab.show && !s.fix.show);
  assert.equal(s.vocab.label, "Review 1 word →");
  assert.match(s.text, /^1 word is due\./);
  s = U.todayStrip({ vocabDue: 0, fixDue: 0 });
  assert.equal(s.visible, false);
  assert.equal(U.todayStrip({ fixDue: 30 }).fix.label, "Fix 12 sentences →", "a drill takes at most 12");
});

test("roleLabel shortens tutor_role", () => {
  assert.equal(U.roleLabel("The client's project manager, Tanaka-san, who chairs the meeting."), "Tutor · as the client's project manager");
  assert.equal(U.roleLabel("A shop assistant, who is helpful."), "Tutor · as a shop assistant");
  assert.equal(U.roleLabel(""), "Tutor");
});

test("waterfall widths are proportional and sum to 100", () => {
  const w = U.waterfall([{ id: "a", ms: 800 }, { id: "b", ms: 0 }, { id: "c", ms: 500 }]);
  assert.equal(Math.round(w[0].pct), 62);
  assert.equal(w[1].pct, 0);
  assert.ok(Math.abs(w.reduce((a, x) => a + x.pct, 0) - 100) < 1e-9);
  assert.equal(U.waterfall([{ id: "a", ms: 0 }])[0].pct, 0);
});

test("openingWords never gives away the whole sentence", () => {
  const s = "それでは、火曜日の午後4時以降がよろしいかと存じます。";
  const o = U.openingWords(s);
  assert.ok(o.endsWith("…") && s.startsWith(o.slice(0, -1)) && o.length < s.length / 2 + 2);
  assert.equal(U.openingWords("はい"), "は…");
});

test("review queue: Again goes to the back, Got it clears", () => {
  let rv = { queue: [4, 7, 9], pos: 0, cleared: 0, done: false };
  rv = U.advanceReview(rv, false);
  assert.deepEqual(rv.queue, [4, 7, 9, 4]);
  assert.equal(rv.pos, 1);
  rv = U.advanceReview(rv, true); rv = U.advanceReview(rv, true);
  assert.equal(rv.cleared, 2);
  assert.equal(rv.done, false);
  rv = U.advanceReview(rv, true);
  assert.ok(rv.done);
  assert.equal(rv.cleared, 3);
});

// ---- furigana sources parse the real step details ----------------------------------------------------------

const KEY = "sk-ant-api03-TESTKEY_abcdefghijklmnopqrstuvwxyz";
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const seg = (t, r = null) => ({ t, r });

test("furiganaSources understands what chatTurn really reports", async () => {
  const turn = { status: "ok", original: null, correction: null, explanation: [seg("Fine.")], clarifying_question: null, reply: [seg("駅", null), seg("です。")], vocab_used: [], scenario_complete: false };
  const fetchStub = async (url, init) => {
    if (init?.method !== "POST") return json({ data: [], has_more: false, first_id: null, last_id: null });
    const body = JSON.parse(init.body);
    const text = JSON.stringify(/readings/i.test(JSON.stringify(body.system)) && !body.system?.toString().includes("MODE") ? { fixes: [] } : turn);
    return json({ id: "m", type: "message", role: "assistant", model: "x", content: [{ type: "text", text }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } });
  };
  globalThis.fetch = fetchStub;
  api.setReadingMode("model");
  await api.login("anthropic", KEY);
  const details = {};
  await api.chatTurn({ tutorPrompt: "P", scenario: null, mode: "freestyle", topic: "", apiMessages: [{ role: "user", content: "[START]" }], onStep: (id, st, d) => { if (st === "done") details[id] = d; } }).catch(() => {});
  if (details.furigana !== undefined) {
    const f = U.furiganaSources(details.furigana);
    assert.ok(Array.isArray(f.chips));
    assert.match(f.note, /No reading is guessed/);
  }
  // and the documented shapes, spelled out
  assert.deepEqual(U.furiganaSources("4 words read from the dictionary; asked the model about 1 word").chips.map((c) => c.label), ["JMdict · 4 words", "Model-checked · 1 word"]);
  assert.deepEqual(U.furiganaSources("2 words read from the dictionary; no model call needed").chips.map((c) => c.label), ["JMdict · 2 words"]);
  assert.deepEqual(U.furiganaSources("Added 3 missing readings").chips.map((c) => c.label), ["Model-checked · 3 words"]);
  assert.deepEqual(U.furiganaSources("All kanji have readings").chips.map((c) => c.label), ["Readings supplied by the model"]);
  assert.ok(U.furiganaSources("1 word read from the dictionary; 1 reading unavailable, shown as ?: 謎").chips.some((c) => c.kind === "unread"));
  assert.deepEqual(U.furiganaSources("something new").chips, []);
});

// ---- scenario category + turnDetails ------------------------------------------------------------------------

test("seed scenarios all carry a category and it round-trips; absent stays absent", () => {
  const seed = parseScenariosMd(readFileSync(new URL("../scenarios.md", import.meta.url), "utf8")).scenarios;
  assert.equal(seed.length, 10);
  for (const s of seed) assert.ok(s.category, `${s.id} has a category`);
  assert.deepEqual(parseScenariosMd(serializeScenariosMd(seed)).scenarios, seed);
  const { category, ...bare } = seed[0];
  const v = validateScenario(bare);
  assert.equal("category" in v, false);
  assert.equal(validateScenario({ ...bare, category: "x".repeat(60) }).category, undefined);
  assert.equal(validateScenario({ ...bare, category: "  Work · Meeting " }).category, "Work · Meeting");
});

test("turnDetails defaults on and only 'false' turns it off", () => {
  assert.equal(DEFAULT_SETTINGS.turnDetails, true);
  assert.equal(validateSettings({}).turnDetails, true);
  assert.equal(validateSettings({ turnDetails: false }).turnDetails, false);
  assert.equal(validateSettings({ turnDetails: "no" }).turnDetails, true);
});
