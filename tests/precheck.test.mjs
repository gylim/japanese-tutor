// Experiment P1: the optional ambiguity pre-check (stubbed fetch, no network).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as api from "../src/api.js";
import { computeProvenance, PROVENANCE_FIELDS } from "../evals/provenance.mjs";

const KEY = "sk-ant-api03-TESTKEY_abcdefghijklmnopqrstuvwxyz";
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const msg = (p) => json({ id: "m", type: "message", role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: JSON.stringify(p) }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } });
const seg = (t) => [{ t, r: null }];
const TURN = { status: "ok", original: null, correction: null, explanation: seg("fine"), clarifying_question: null, reply: seg("はい。"), vocab_used: [], scenario_complete: false };
const CLAR = { ...TURN, status: "needs_clarification", explanation: seg("unclear"), clarifying_question: seg("どちらですか。"), reply: [] };
const scenario = { id: "s", title_en: "T", title_ja: seg("電話"), setting: "s", tutor_role: "r", start: "s", end: "e", vocab: [{ ja: seg("伝言"), en: "message" }] };
const PROMPT = "AMBIGUITY PROMPT narrow";
const msgs = [
  { role: "user", content: "[START]" },
  { role: "assistant", content: JSON.stringify({ ...TURN, reply: "いらっしゃいませ。" }) },
  { role: "user", content: "あれをください。" },
];
const args = { tutorPrompt: "TUTOR", scenario, mode: "scenario", topic: "", apiMessages: msgs };

let calls, pre, tutor;
const systemText = (b) => (Array.isArray(b.system) ? b.system.map((x) => x.text).join("\n") : String(b.system ?? ""));
globalThis.fetch = async (url, init) => {
  if (init?.method !== "POST") return json({ data: [], has_more: false, first_id: null, last_id: null });
  const body = JSON.parse(init.body);
  calls.push(body);
  return systemText(body).includes(PROMPT) ? pre(body) : tutor(body);
};
beforeEach(async () => {
  calls = [];
  pre = () => msg({ ambiguous: false, readings: [] });
  tutor = () => msg(TURN);
  api.setReadingMode("model");
  await api.login("anthropic", KEY);
});

test("off by default: one call, no pre-check, request has no clarify note", async () => {
  const r = await api.chatTurn(args);
  assert.equal(calls.length, 1);
  assert.equal(r.precheck, null);
  assert.ok(!systemText(calls[0]).includes("Pre-check result"));
});

test("not ambiguous: pre-check runs, tutor call carries no note", async () => {
  const r = await api.chatTurn({ ...args, ambiguityPrompt: PROMPT });
  assert.equal(calls.length, 2);
  assert.deepEqual(r.precheck, { ambiguous: false, readings: [] });
  assert.ok(!systemText(calls[1]).includes("Pre-check result"));
  // the check sees the learner line and the tutor's last line, not the app's JSON history
  const sent = JSON.stringify(calls[0].messages);
  assert.ok(sent.includes("あれをください") && sent.includes("いらっしゃいませ") && !sent.includes("original"));
});

test("ambiguous with two readings: the tutor call is told to ask, naming them", async () => {
  pre = () => msg({ ambiguous: true, readings: ["the bag", "the umbrella"] });
  tutor = () => msg(CLAR);
  const r = await api.chatTurn({ ...args, ambiguityPrompt: PROMPT });
  assert.equal(r.precheck.ambiguous, true);
  const sys = systemText(calls[1]);
  assert.match(sys, /needs_clarification/);
  assert.ok(sys.includes('"the bag" / "the umbrella"'));
  assert.equal(r.turn.status, "needs_clarification");
});

test("ambiguous but fewer than two readings counts as not ambiguous", async () => {
  pre = () => msg({ ambiguous: true, readings: ["only one", "only one"] });
  const r = await api.chatTurn({ ...args, ambiguityPrompt: PROMPT });
  assert.equal(r.precheck.ambiguous, false);
  assert.ok(!systemText(calls[1]).includes("Pre-check result"));
});

test("a failed pre-check never blocks the turn and is recorded as an error", async () => {
  pre = () => json({ type: "error", error: { type: "api_error", message: "overloaded" } }, 529);
  const r = await api.chatTurn({ ...args, ambiguityPrompt: PROMPT });
  assert.deepEqual(r.precheck, { error: true });
  assert.equal(r.turn.status, "ok");
});

test("the opening ([START]) turn skips the pre-check", async () => {
  const r = await api.chatTurn({ ...args, apiMessages: [msgs[0]], ambiguityPrompt: PROMPT });
  assert.equal(calls.length, 1);
  assert.equal(r.precheck, null);
});

test("provenance: precheckHash is null when off and hashes ambiguity-prompt.md when on", () => {
  const root = new URL("..", import.meta.url).pathname;
  assert.ok(PROVENANCE_FIELDS.includes("precheckHash"));
  const off = computeProvenance({ root, cases: {}, rubricText: "r" });
  const on = computeProvenance({ root, cases: {}, rubricText: "r", precheck: true });
  assert.equal(off.precheckHash, null);
  assert.match(on.precheckHash, /^[0-9a-f]{12}$/);
});

test("the pre-check prompt uses no eval case text", async () => {
  const text = readFileSync(new URL("../ambiguity-prompt.md", import.meta.url), "utf8");
  const { GROUP_C } = await import("../evals/cases/groups.mjs");
  for (const c of GROUP_C) assert.ok(!text.includes(c.learner.replace(/[。.]$/, "")), `prompt contains ${c.id}`);
});
