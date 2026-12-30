// Integration test of src/api.js against a stubbed fetch (no network, no real key).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as api from "../src/api.js";
import { findMissing } from "../src/furigana.js";

const KEY = "sk-ant-api03-TESTKEY_abcdefghijklmnopqrstuvwxyz";
let calls = [];
let handler = () => json({});

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });
const message = (payload, stop_reason = "end_turn") =>
  json({
    id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-5",
    content: [{ type: "text", text: typeof payload === "string" ? payload : JSON.stringify(payload) }],
    stop_reason, stop_sequence: null,
    usage: { input_tokens: 1000, output_tokens: 500 },
  });

globalThis.fetch = async (url, init) => {
  const call = { signal: init?.signal, url: String(url), headers: new Headers(init?.headers), body: init?.body ? JSON.parse(init.body) : null };
  calls.push(call);
  return handler(call);
};
beforeEach(() => { calls = []; });

const scenario = {
  id: "phone-call", title_en: "Taking a phone call", title_ja: [{ t: "電話", r: "でんわ" }],
  setting: "s", tutor_role: "r", start: "s", end: "e",
  vocab: [{ ja: [{ t: "伝言", r: "でんごん" }], en: "message" }],
};
const turnArgs = { tutorPrompt: "PROMPT", scenario, mode: "scenario", topic: "", apiMessages: [{ role: "user", content: "[START]" }] };

test("login refuses bad keys locally and never calls the network", async () => {
  await assert.rejects(() => api.login("anthropic", "hello"), api.AppError);
  await assert.rejects(() => api.login("anthropic", "sk-ant-admin01-abcdefghijklmnopqrstuvwxyz"), /Admin keys/);
  assert.equal(calls.length, 0);
  assert.equal(api.isLoggedIn(), false);
});

test("a rejected key gives a fixed message that does not echo the key", async () => {
  handler = () => json({ type: "error", error: { type: "authentication_error", message: `invalid x-api-key ${KEY}` } }, 401);
  await assert.rejects(() => api.login("anthropic", KEY), (e) => e instanceof api.AppError && !e.message.includes("sk-ant") && /rejected/.test(e.message));
  assert.equal(api.isLoggedIn(), false);
});

test("login succeeds with a valid key and sends it only in the auth header, only to api.anthropic.com", async () => {
  handler = () => json({ data: [], has_more: false, first_id: null, last_id: null });
  await api.login("anthropic", `  ${KEY}  `);
  assert.equal(api.isLoggedIn(), true);
  assert.match(calls[0].url, /^https:\/\/api\.anthropic\.com\/v1\/models/);
  // The SDK carries the typed key in its auth header (Authorization: Bearer in this SDK release).
  const auth = calls[0].headers.get("authorization") ?? calls[0].headers.get("x-api-key");
  assert.ok(auth === KEY || auth === `Bearer ${KEY}`, "key must be sent in the auth header");
  assert.ok(!calls[0].url.includes("sk-ant"));
  assert.ok(!JSON.stringify(calls[0].body ?? "").includes("sk-ant"));
  for (const [name, value] of calls[0].headers) {
    if (name !== "authorization" && name !== "x-api-key") assert.ok(!value.includes("sk-ant"), `key leaked into header ${name}`);
  }
});

test("chatTurn: request shape, structured output, and automatic furigana repair", async () => {
  let n = 0;
  handler = () => {
    n += 1;
    if (n === 1) {
      return message({
        status: "corrected",
        correction: [{ t: "お世話", r: null }, { t: "になっております", r: null }], // missing reading
        explanation: [{ t: "Use the set phrase.", r: null }],
        clarifying_question: null,
        reply: [{ t: "はい", r: null }],
        vocab_used: [0, 7, -1],
        scenario_complete: false,
      });
    }
    return message({ fixes: [{ id: 0, reading: "おせわ" }] });
  };
  const { turn, assistantJson } = await api.chatTurn(turnArgs);
  assert.equal(calls.length, 2);
  const body = calls[0].body;
  assert.equal(new URL(calls[0].url).origin, "https://api.anthropic.com");
  assert.equal(new URL(calls[0].url).pathname, "/v1/messages");
  assert.equal(body.model, "claude-opus-5-5");
  assert.equal(body.output_config.format.type, "json_schema");
  assert.equal(body.output_config.effort, "medium");
  assert.equal(body.fallbacks, "default");
  assert.match(calls[0].headers.get("anthropic-beta"), /server-side-fallback-2026-07-01/);
  assert.equal(body.system[0].text, "PROMPT");
  assert.match(body.system[1].text, /End condition: e/);
  assert.deepEqual(body.system[1].cache_control, { type: "ephemeral" });
  assert.deepEqual(body.messages, turnArgs.apiMessages);
  assert.equal(body.thinking, undefined);
  assert.equal(body.temperature, undefined);

  assert.deepEqual(findMissing([turn.correction, turn.reply, turn.explanation]), []);
  assert.equal(turn.correction[0].r, "おせわ");
  assert.deepEqual(turn.vocab_used, [0]); // out-of-range indexes dropped
  assert.equal(JSON.parse(assistantJson).status, "corrected");
  assert.ok(api.usageSummary().cost > 0);
});

test("clarification turns never complete the scenario", async () => {
  handler = () => message({
    status: "needs_clarification", correction: null, explanation: [{ t: "Unclear.", r: null }],
    clarifying_question: [{ t: "どちらですか。", r: null }], reply: [], vocab_used: [], scenario_complete: true,
  });
  const { turn } = await api.chatTurn(turnArgs);
  assert.equal(turn.scenario_complete, false);
});

test("refusals, truncation, and malformed output become friendly errors", async () => {
  handler = () => message("{}", "refusal");
  await assert.rejects(() => api.chatTurn(turnArgs), /declined/);
  handler = () => message("{}", "max_tokens");
  await assert.rejects(() => api.chatTurn(turnArgs), /cut off/);
  handler = () => message("not json");
  await assert.rejects(() => api.chatTurn(turnArgs), /malformed/);
  handler = () => message({ status: "bogus" });
  await assert.rejects(() => api.chatTurn(turnArgs), /unexpected/);
});

test("scoring returns validated axes", async () => {
  const seg = (t) => [{ t, r: null }];
  handler = () => message({
    grammar: { score: 82, comment: seg("Good.") }, politeness: { score: 90, comment: seg("Polite.") },
    expression: { score: 70, comment: seg("Natural.") }, summary: seg("Nice."), next_focus: seg("Particles."),
  });
  const r = await api.scoreSession({ transcript: "Learner: x", scenario, mode: "scenario" });
  assert.equal(r.grammar.score, 82);
  assert.equal(calls[0].body.output_config.effort, "high");
});

test("refreshScenarios keeps only valid scenarios for the requested ids", async () => {
  const fresh = (id, setting) => ({
    id, title_en: "Phone", title_ja: [{ t: "電話", r: "でんわ" }], setting, tutor_role: "r", start: "s", end: "e",
    vocab: [{ ja: [{ t: "折", r: "お" }, { t: "り返し", r: null }], en: "calling back" }],
  });
  handler = () => message({ scenarios: [fresh("phone-call", "A new setting"), fresh("phone-call-2", "x"), fresh("phone-call", "bad 会議 kanji")] });
  const out = await api.refreshScenarios({ current: [scenario], avoidWords: ["伝言"], onlyId: "phone-call" });
  assert.equal(out.length, 1);
  assert.equal(out[0].setting, "A new setting");
});

test("logout drops the client; later calls are refused locally", async () => {
  api.logout();
  assert.equal(api.isLoggedIn(), false);
  calls = [];
  await assert.rejects(() => api.chatTurn(turnArgs), /Locked/);
  assert.equal(calls.length, 0);
});

const hangUntilAborted = (call) =>
  new Promise((_, reject) => {
    call.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
  });
async function relogin() {
  handler = () => json({ data: [], has_more: false, first_id: null, last_id: null });
  await api.login("anthropic", KEY);
}
const okTurn = () => message({
  status: "ok", correction: null, explanation: [{ t: "Fine.", r: null }], clarifying_question: null,
  reply: [{ t: "はい", r: null }], vocab_used: [], scenario_complete: false,
});

test("onStep reports request -> validate -> furigana in order", async () => {
  await relogin();
  handler = okTurn;
  const events = [];
  await api.chatTurn({ ...turnArgs, onStep: (id, state, detail) => events.push(`${id}:${state}${detail ? `:${detail}` : ""}`) });
  assert.deepEqual(events, [
    "request:active", "request:done",
    "validate:active", "validate:done",
    "furigana:active", "furigana:done:All kanji have readings",
  ]);
});

test("a malformed reply is attributed to the validate step", async () => {
  await relogin();
  handler = () => message({ status: "bogus" });
  const events = [];
  await assert.rejects(() => api.chatTurn({ ...turnArgs, onStep: (id, state) => events.push(`${id}:${state}`) }));
  assert.deepEqual(events.slice(-2), ["validate:active", "validate:error"]);
});

test("cancelling a request that is in flight gives 'Cancelled.'", async () => {
  await relogin();
  handler = hangUntilAborted;
  const ctl = new AbortController();
  const events = [];
  const p = api.chatTurn({ ...turnArgs, signal: ctl.signal, onStep: (id, state, d) => events.push(`${id}:${state}:${d ?? ""}`) });
  setTimeout(() => ctl.abort(), 20);
  await assert.rejects(() => p, /Cancelled\./);
  assert.ok(events.includes("request:error:Cancelled."));
});

test("a request that never answers times out with a clear message", async () => {
  await relogin();
  handler = hangUntilAborted;
  await assert.rejects(() => api.chatTurn({ ...turnArgs, timeoutMs: 30 }), /No reply from Anthropic after 0 seconds|No reply from Anthropic/);
});

test("furigana repair gets a second attempt and the step detail names anything left unfixed", async () => {
  await relogin();
  let n = 0;
  handler = () => {
    n += 1;
    if (n === 1) {
      return message({
        status: "ok", correction: null, explanation: [{ t: "Fine.", r: null }], clarifying_question: null,
        reply: [{ t: "御", r: null }, { t: "世話", r: null }], vocab_used: [], scenario_complete: false,
      });
    }
    if (n === 2) return message({ fixes: [{ id: 0, reading: "go" }, { id: 1, reading: "せ わ" }] }); // one bad, one tidy-able
    return message({ fixes: [{ id: 0, reading: "ご" }] });
  };
  const details = [];
  const { turn } = await api.chatTurn({ ...turnArgs, onStep: (id, st, d) => { if (id === "furigana" && st === "done") details.push(d); } });
  assert.equal(turn.reply[0].r, "ご");
  assert.equal(turn.reply[1].r, "せわ");
  assert.match(details[0], /Added 2 missing readings/);
  assert.equal(n, 3);
});

test("an unfixable reading is named (with code points) in the step detail", async () => {
  await relogin();
  handler = (call) =>
    call.body.output_config?.format?.schema?.properties?.fixes
      ? message({ fixes: [{ id: 0, reading: "x" }] })
      : message({
          status: "ok", correction: null, explanation: [{ t: "Fine.", r: null }], clarifying_question: null,
          reply: [{ t: "御", r: null }], vocab_used: [], scenario_complete: false,
        });
  const details = [];
  await api.chatTurn({ ...turnArgs, onStep: (id, st, d) => { if (id === "furigana" && st === "done") details.push(d); } });
  assert.match(details[0], /unavailable, shown as \?: 御 \(U\+5FA1\)/);
});

test("corrected turns carry the learner's own sentence with readings, rebuilt if the model altered it", async () => {
  await relogin();
  const corrected = (original) => message({
    status: "corrected", original, correction: [{ t: "私", r: "わたし" }, { t: "は", r: null }],
    explanation: [{ t: "Topic marker.", r: null }], clarifying_question: null, reply: [{ t: "はい", r: null }], vocab_used: [], scenario_complete: false,
  });
  const ask = { ...turnArgs, apiMessages: [{ role: "user", content: "私が" }] };
  handler = () => corrected([{ t: "私", r: "わたし" }, { t: "が", r: null }]);
  let { turn } = await api.chatTurn(ask);
  assert.deepEqual(turn.original, [{ t: "私", r: "わたし" }, { t: "が", r: null }]);
  // model returns something different from what was typed: rebuilt from the typed text, readings repaired
  let n = 0;
  handler = () => (++n === 1 ? corrected([{ t: "僕が", r: null }]) : message({ fixes: [{ id: 0, reading: "わたし" }] }));
  ({ turn } = await api.chatTurn(ask));
  assert.equal(turn.original.map((s) => s.t).join(""), "私が");
  assert.equal(turn.original[0].r, "わたし");
  // non-corrected turns have no original
  handler = okTurn;
  assert.equal((await api.chatTurn(ask)).turn.original, null);
});

test("the repair step may decline an uncertain reading: it stays '?' and is not re-asked", async () => {
  await relogin();
  let repairCalls = 0;
  handler = (call) => {
    if (call.body.output_config?.format?.schema?.properties?.fixes) {
      repairCalls++;
      return message({ fixes: [{ id: 0, reading: null }, { id: 1, reading: "ご" }] });
    }
    return message({
      status: "ok", original: null, correction: null, explanation: [{ t: "Fine.", r: null }], clarifying_question: null,
      reply: [{ t: "鵺", r: null }, { t: "御", r: null }], vocab_used: [], scenario_complete: false,
    });
  };
  const details = [];
  const { turn } = await api.chatTurn({ ...turnArgs, onStep: (id, st, d) => { if (id === "furigana" && st === "done") details.push(d); } });
  assert.equal(turn.reply[0].r, null); // declined, so the UI shows a visible "?"
  assert.equal(turn.reply[1].r, "ご");
  assert.equal(repairCalls, 1); // the declined item was not asked about again
  assert.match(details[0], /1 reading unavailable, shown as \?: 鵺/);
});

// ---- local (dictionary) readings ------------------------------------------------------------------

import { loadReadingIndex, unloadReadingIndex } from "../src/reader.js";
const READER_FIXTURE = { v: 1, source: "test", words: { 資料: "しりょう", 会議: "かいぎ", 田: "た", 中: "なか" } };
const plainTurn = (over = {}) => message({
  status: "ok", correction: null, explanation: "Good.", clarifying_question: null,
  reply: "資料を会議で見ましょう。", vocab_used: [], scenario_complete: false, ...over,
});

test("local readings: the model gets the plain schema, and the app adds the furigana without another call", async () => {
  await relogin();
  loadReadingIndex(READER_FIXTURE);
  api.setReadingMode("local");
  calls = [];
  handler = () => plainTurn({ reply: "資料と会議です。" });
  const events = [];
  const { turn, assistantJson } = await api.chatTurn({ ...turnArgs, onStep: (id, s, d) => events.push(`${id}:${s}:${d ?? ""}`) });
  assert.equal(calls.length, 1, "no repair call needed");
  const body = calls[0].body;
  assert.equal(body.output_config.format.schema.properties.original, undefined);
  assert.equal(body.output_config.format.schema.properties.reply.type, "string");
  assert.equal(body.system.length, 3);
  assert.match(body.system[2].text, /READINGS ARE ADDED BY THE APP/);
  assert.deepEqual(turn.reply, [
    { t: "資料", r: "しりょう" }, { t: "と", r: null }, { t: "会議", r: "かいぎ" }, { t: "です。", r: null },
  ]);
  assert.deepEqual(findMissing([turn.reply]), []);
  assert.equal(JSON.parse(assistantJson).reply, "資料と会議です。"); // history is plain text too
  assert.match(events.at(-1), /furigana:done:2 words read from the dictionary; no model call needed/);
  api.setReadingMode("model");
});

test("local readings: only the words the dictionary can't read are sent to the model", async () => {
  await relogin();
  loadReadingIndex(READER_FIXTURE);
  api.setReadingMode("local");
  calls = [];
  let n = 0;
  handler = () => {
    n += 1;
    if (n === 1) return plainTurn({ reply: "資料の鬱です。" });
    return message({ fixes: [{ id: 0, reading: "うつ" }] });
  };
  const { turn } = await api.chatTurn(turnArgs);
  assert.equal(calls.length, 2);
  const asked = JSON.parse(calls[1].body.messages[0].content);
  assert.deepEqual(asked.map((i) => i.text), ["鬱"]);
  assert.equal(turn.reply.find((s) => s.t === "資料").r, "しりょう");
  assert.equal(turn.reply.find((s) => s.t === "鬱").r, "うつ");
  api.setReadingMode("model");
});

test("local readings: a corrected turn keeps what the learner typed as `original`, read locally", async () => {
  await relogin();
  loadReadingIndex(READER_FIXTURE);
  api.setReadingMode("local");
  handler = () => plainTurn({ status: "corrected", correction: "会議です。", explanation: "Use です." });
  const { turn } = await api.chatTurn({ ...turnArgs, apiMessages: [{ role: "user", content: "資料会議" }] });
  assert.equal(plainTextOf(turn.original), "資料会議");
  assert.deepEqual(findMissing([turn.original, turn.correction]), []);
  api.setReadingMode("model");
});

test("local readings: a malformed plain reply is rejected, and a bad status is an unexpected reply", async () => {
  await relogin();
  loadReadingIndex(READER_FIXTURE);
  api.setReadingMode("local");
  handler = () => plainTurn({ reply: { t: "x" } });
  await assert.rejects(() => api.chatTurn(turnArgs), /malformed/);
  handler = () => message({ status: "bogus" });
  await assert.rejects(() => api.chatTurn(turnArgs), /unexpected/);
  api.setReadingMode("model");
});

test("local readings: if the dictionary isn't loaded the app behaves as before (model readings, segment schema)", async () => {
  await relogin();
  unloadReadingIndex();
  api.setReadingMode("local");
  assert.equal(api.localReadingsActive(), false);
  calls = [];
  handler = okTurn;
  await api.chatTurn(turnArgs);
  assert.equal(calls[0].body.output_config.format.schema.properties.original.anyOf.length, 2);
  assert.equal(calls[0].body.system.length, 2);
  api.setReadingMode("model");
});

test("local readings: scoring uses plain strings and the app reads them", async () => {
  await relogin();
  loadReadingIndex(READER_FIXTURE);
  api.setReadingMode("local");
  calls = [];
  handler = () => message({
    grammar: { score: 80, comment: "資料 was fine." }, politeness: { score: 90, comment: "Polite." },
    expression: { score: 70, comment: "Natural." }, summary: "会議 went well.", next_focus: "Particles.",
  });
  const r = await api.scoreSession({ transcript: "Learner: x", scenario, mode: "scenario" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.output_config.format.schema.properties.summary.type, "string");
  assert.deepEqual(r.summary[0], { t: "会議", r: "かいぎ" });
  assert.deepEqual(findMissing([r.grammar.comment, r.summary]), []);
  api.setReadingMode("model");
  unloadReadingIndex();
});
const plainTextOf = (segs) => segs.map((s) => s.t).join("");

// ---- status / field consistency (both validators) --------------------------------------------------------

const seg = (t) => [{ t, r: null }];
const modes = [
  { name: "segments", setup: () => { unloadReadingIndex(); api.setReadingMode("model"); }, text: (t) => seg(t) },
  { name: "plain", setup: () => { loadReadingIndex(READER_FIXTURE); api.setReadingMode("local"); }, text: (t) => t },
];
const base = (m, over) => ({
  status: "ok", correction: null, explanation: m.name === "plain" ? "" : [], clarifying_question: null, reply: m.text("はい。"),
  vocab_used: [], scenario_complete: false, ...(m.name === "plain" ? {} : { original: null }), ...over,
});

for (const m of modes) {
  test(`status consistency (${m.name}): ok clears a stray correction and records it`, async () => {
    await relogin();
    m.setup();
    handler = () => message(base(m, { status: "ok", correction: m.text("私は行きます。") }));
    const { turn } = await api.chatTurn(turnArgs);
    assert.equal(turn.correction, null);
    assert.deepEqual(turn.normalised, ["ok_had_correction"]);
  });

  test(`status consistency (${m.name}): corrected without a correction is rejected as a model-output error`, async () => {
    await relogin();
    m.setup();
    handler = () => message(base(m, { status: "corrected", correction: null }));
    await assert.rejects(() => api.chatTurn(turnArgs), (e) => e instanceof api.AppError && e.code === "model_output");
    handler = () => message(base(m, { status: "corrected", correction: m.name === "plain" ? "  " : [] }));
    await assert.rejects(() => api.chatTurn(turnArgs), (e) => e.code === "model_output");
  });

  test(`status consistency (${m.name}): needs_clarification clears reply/vocab/correction and never completes`, async () => {
    await relogin();
    m.setup();
    handler = () => message(base(m, {
      status: "needs_clarification", clarifying_question: m.text("どちらですか。"), correction: m.text("x"), reply: m.text("はい。"),
      vocab_used: [0], scenario_complete: true,
    }));
    const { turn } = await api.chatTurn(turnArgs);
    assert.equal(turn.correction, null);
    assert.deepEqual(turn.reply, []);
    assert.deepEqual(turn.vocab_used, []);
    assert.equal(turn.scenario_complete, false);
    assert.deepEqual(turn.normalised, ["clarification_had_correction", "clarification_had_reply", "clarification_had_vocab", "clarification_was_complete"]);
    handler = () => message(base(m, { status: "needs_clarification", clarifying_question: null }));
    await assert.rejects(() => api.chatTurn(turnArgs), (e) => e.code === "model_output");
  });

  test(`status consistency (${m.name}): a clean turn has nothing normalised, and history never carries the audit list`, async () => {
    await relogin();
    m.setup();
    handler = () => message(base(m, { status: "ok" }));
    const { turn, assistantJson } = await api.chatTurn(turnArgs);
    assert.deepEqual(turn.normalised, []);
    assert.ok(!assistantJson.includes("normalised"));
  });
}

test("only model-output failures carry the code; API failures do not", async () => {
  await relogin();
  api.setReadingMode("model");
  handler = () => message("not json at all");
  await assert.rejects(() => api.chatTurn(turnArgs), (e) => e.code === "model_output");
  handler = () => json({ type: "error", error: { type: "authentication_error", message: "bad" } }, 401);
  await assert.rejects(() => api.chatTurn(turnArgs), (e) => e instanceof api.AppError && e.code === undefined);
  assert.equal(new api.AppError("x").code, undefined);
});
