// OpenAI-compatible providers (OpenAI, Google, xAI, Mistral, Perplexity) through src/api.js,
// against a stubbed fetch: no network, no real keys.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as api from "../src/api.js";
import { PROVIDERS } from "../src/providers.js";
import { findMissing } from "../src/furigana.js";

const KEYS = {
  openai: "sk-proj-TESTKEYabcdefghijklmnopqrstuvwx",
  google: "AIzaSyTESTKEYabcdefghijklmnopqrstuv",
  xai: "xai-TESTKEYabcdefghijklmnopqrstuvwxyz",
  mistral: "TESTKEYaBcDeFgHiJkLmNoPqRsTuVw",
  perplexity: "pplx-TESTKEYabcdefghijklmnopqrstuvw",
};
const MODELS = {
  openai: [{ id: "gpt-4o" }, { id: "gpt-5" }, { id: "text-embedding-3-large" }],
  google: [{ id: "models/gemini-2.5-flash" }, { id: "models/gemini-2.5-pro" }, { id: "models/text-embedding-004" }],
  xai: [{ id: "grok-4" }, { id: "grok-imagine-image" }],
  mistral: [{ id: "mistral-large-latest" }, { id: "mistral-embed" }],
};
const EXPECT_MODEL = { openai: "gpt-5", google: "gemini-2.5-pro", xai: "grok-4", mistral: "mistral-large-latest", perplexity: "sonar-pro" };

let calls = [];
let handler = () => json({});
const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });
const completion = (content, extra = {}) =>
  json({
    id: "c1", object: "chat.completion",
    choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop", ...extra }],
    usage: { prompt_tokens: 120, completion_tokens: 80, total_tokens: 200 },
  });

globalThis.fetch = async (url, init = {}) => {
  const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const call = { url: String(url), method: init.method, headers, credentials: init.credentials, body: init.body ? JSON.parse(init.body) : null, raw: init.body ?? "" };
  calls.push(call);
  return handler(call);
};
beforeEach(() => { calls = []; api.logout(); });

const okHandler = (id) => (call) => {
  if (call.method === "GET") return json({ data: MODELS[id] });
  return completion("{}");
};

const scenario = {
  id: "phone-call", title_en: "Taking a phone call", title_ja: [{ t: "電話", r: "でんわ" }],
  setting: "s", tutor_role: "r", start: "s", end: "e",
  vocab: [{ ja: [{ t: "伝言", r: "でんごん" }], en: "message" }],
};
const turnArgs = { tutorPrompt: "PROMPT TEXT", scenario, mode: "scenario", topic: "", apiMessages: [{ role: "user", content: "[START]" }] };
const turn = {
  status: "ok", correction: null, explanation: [{ t: "Welcome.", r: null }],
  clarifying_question: null, reply: [{ t: "もしもし", r: null }], vocab_used: [], scenario_complete: false,
};

for (const id of Object.keys(KEYS)) {
  const p = PROVIDERS[id];

  test(`${id}: login validates the key, sends only Authorization + Content-Type, and picks a default model`, async () => {
    handler = id === "perplexity" ? () => completion("ok") : okHandler(id);
    const info = await api.login(id, `  ${KEYS[id]} `);
    assert.equal(info.provider, id);
    assert.equal(info.model, EXPECT_MODEL[id]);
    assert.equal(api.isLoggedIn(), true);
    const c = calls[0];
    if (p.modelsPath) {
      assert.equal(c.method, "GET");
      assert.equal(c.url, p.baseURL + "/models");
      assert.ok(!info.models.some((m) => /embed|imagine/.test(m)), "non-chat models are filtered out");
      assert.ok(!info.models.some((m) => m.startsWith("models/")), "models/ prefix is stripped");
    } else {
      // Perplexity has no model-list endpoint: the key is validated with a one-token request.
      assert.equal(c.method, "POST");
      assert.equal(c.url, p.baseURL + "/chat/completions");
      assert.equal(c.body.max_tokens, 1);
    }
    // CORS-friendly and minimal: exactly these two headers, no cookies, no referrer, key only in the header.
    assert.deepEqual(Object.keys(c.headers).sort(), ["authorization", "content-type"]);
    assert.equal(c.headers.authorization, `Bearer ${KEYS[id]}`);
    assert.equal(c.credentials, "omit");
    assert.ok(!c.url.includes(KEYS[id]) && !c.raw.includes(KEYS[id]));
    assert.ok(c.url.startsWith(p.origin), "requests only go to the provider's own host");
  });

  test(`${id}: chat turn request/response handling`, async () => {
    handler = id === "perplexity" ? () => completion("ok") : okHandler(id);
    await api.login(id, KEYS[id]);
    calls = [];
    // Fenced JSON and a reasoning block are tolerated.
    handler = () => completion("<think>planning…</think>\n```json\n" + JSON.stringify(turn) + "\n```");
    const r = await api.chatTurn(turnArgs);
    assert.equal(r.turn.status, "ok");
    assert.equal(calls.length, 1);
    const b = calls[0].body;
    assert.equal(calls[0].url, p.baseURL + "/chat/completions");
    assert.equal(b.model, EXPECT_MODEL[id]);
    assert.equal(b.messages[0].role, "system");
    assert.match(b.messages[0].content, /PROMPT TEXT/);
    assert.match(b.messages[0].content, /End condition: e/);
    assert.match(b.messages[0].content, /JSON Schema/);
    assert.deepEqual(b.messages.slice(1), turnArgs.apiMessages);
    assert.equal(b.response_format.type, "json_schema");
    assert.equal(b.response_format.json_schema.strict, true);
    assert.equal(b.response_format.json_schema.schema.type, "object");
    for (const k of ["temperature", "max_tokens", "stream", "tools", "thinking", "output_config", "betas"]) assert.equal(b[k], undefined, k);
    const u = api.usageSummary();
    assert.equal(u.cost, null); // prices are only known for Claude
    assert.ok(u.tokens >= 200);
  });
}

test("openai: furigana repair works through a compat provider", async () => {
  handler = okHandler("openai");
  await api.login("openai", KEYS.openai);
  let n = 0;
  handler = () => {
    n += 1;
    return n === 1
      ? completion(JSON.stringify({ ...turn, correction: [{ t: "資料", r: null }], status: "corrected" }))
      : completion(JSON.stringify({ fixes: [{ id: 0, reading: "しりょう" }] }));
  };
  const r = await api.chatTurn(turnArgs);
  assert.deepEqual(findMissing([r.turn.correction]), []);
  assert.equal(r.turn.correction[0].r, "しりょう");
});

test("a provider that rejects json_schema gets one retry in plain JSON mode", async () => {
  handler = okHandler("mistral");
  await api.login("mistral", KEYS.mistral);
  calls = [];
  handler = (call) =>
    call.body.response_format.type === "json_schema"
      ? json({ message: "response_format json_schema is not supported by this model" }, 400)
      : completion(JSON.stringify(turn));
  const r = await api.chatTurn(turnArgs);
  assert.equal(r.turn.status, "ok");
  assert.equal(calls.length, 2);
  assert.equal(calls[1].body.response_format.type, "json_object");
});

test("errors are friendly, fixed text and never echo the key (even for prefix-less Mistral keys)", async () => {
  handler = okHandler("mistral");
  await api.login("mistral", KEYS.mistral);
  const cases = [
    [() => json({ error: { message: `bad key ${KEYS.mistral}` } }, 401), /rejected the API key/],
    [() => json({ error: { message: `bad key ${KEYS.mistral}` } }, 403), /rejected the API key/],
    [() => json({ error: { message: "no such model" } }, 404), /wasn't found/],
    [() => json({ error: { message: "slow down" } }, 429), /rate limit/i],
    [() => json({}, 500), /API error \(500\)/],
    [() => json({ message: `invalid request for ${KEYS.mistral}` }, 422), /rejected the request \(422\): invalid request for \[redacted-key\]/],
    [() => { throw new TypeError("Failed to fetch"); }, /Couldn't reach api\.mistral\.ai/],
    [() => completion("{}", { finish_reason: "length" }), /cut off/],
    [() => completion("{}", { finish_reason: "content_filter" }), /declined/],
    [() => completion("not json at all"), /malformed/],
    [() => completion(""), /no text/],
  ];
  for (const [h, re] of cases) {
    handler = h;
    await assert.rejects(
      () => api.chatTurn(turnArgs),
      (e) => e instanceof api.AppError && re.test(e.message) && !e.message.includes(KEYS.mistral),
      String(re),
    );
  }
  // OpenAI-style refusal field.
  handler = () => json({ choices: [{ message: { role: "assistant", content: null, refusal: "I can't help" }, finish_reason: "stop" }] });
  await assert.rejects(() => api.chatTurn(turnArgs), /declined/);
});

test("a rejected key at login leaves the app logged out", async () => {
  handler = () => json({ error: { message: "Incorrect API key" } }, 401);
  await assert.rejects(() => api.login("openai", KEYS.openai), /OpenAI rejected the API key/);
  assert.equal(api.isLoggedIn(), false);
});

test("keys for the wrong provider are refused locally with no network call", async () => {
  handler = () => { throw new Error("network must not be touched"); };
  await assert.rejects(() => api.login("openai", "sk-ant-api03-abcdefghijklmnop_QRSTUV"), /Anthropic key/);
  await assert.rejects(() => api.login("xai", KEYS.openai), /xai-/);
  await assert.rejects(() => api.login("perplexity", KEYS.xai), /pplx-/);
  await assert.rejects(() => api.login("mistral", KEYS.openai), /another provider/);
  await assert.rejects(() => api.login("openai", "sk-admin-abcdefghijklmnopqrstuvwxyz0123"), /Admin keys/);
  await assert.rejects(() => api.login("nope", "x"), /Unknown provider/);
  assert.equal(calls.length, 0);
});

test("model override and setModel are validated; logout drops the session", async () => {
  handler = okHandler("openai");
  const info = await api.login("openai", KEYS.openai, { model: "gpt-4o" });
  assert.equal(info.model, "gpt-4o");
  api.setModel("gpt-4.1");
  assert.equal(api.sessionInfo().model, "gpt-4.1");
  assert.throws(() => api.setModel("bad model name!"), /isn't valid/);
  assert.throws(() => api.setModel("x".repeat(200)));
  await assert.rejects(() => api.login("openai", KEYS.openai, { model: "../evil" }), /isn't valid/);
  api.logout();
  assert.equal(api.sessionInfo(), null);
  calls = [];
  await assert.rejects(() => api.chatTurn(turnArgs), /Locked/);
  assert.equal(calls.length, 0);
});
