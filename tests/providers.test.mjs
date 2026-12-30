import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PROVIDERS, PROVIDER_IDS, providerById, providerFromSearch, detectProvider, checkKey, pickDefault,
} from "../src/providers.js";
import { parseJsonText } from "../src/jsonish.js";

test("registry has the six providers, each with an https origin and a key check", () => {
  assert.deepEqual(PROVIDER_IDS, ["anthropic", "openai", "google", "xai", "mistral", "perplexity"]);
  for (const id of PROVIDER_IDS) {
    const p = PROVIDERS[id];
    assert.match(p.origin, /^https:\/\/[a-z.]+$/, id);
    assert.ok(p.baseURL.startsWith(p.origin), id);
    assert.equal(typeof p.checkKey, "function");
    assert.ok(p.fallbackModel);
  }
});

test("providerFromSearch accepts only registered ids", () => {
  assert.equal(providerFromSearch("?provider=openai"), "openai");
  assert.equal(providerFromSearch("?provider=xai&x=1"), "xai");
  for (const bad of ["", "?provider=", "?provider=bogus", "?provider=__proto__", "?provider=constructor", "?provider=OPENAI", null, undefined]) {
    assert.equal(providerFromSearch(bad), "anthropic", String(bad));
  }
  assert.equal(providerById("toString"), null);
});

test("detectProvider recognises prefixed keys and leaves ambiguous ones alone", () => {
  assert.equal(detectProvider("sk-ant-api03-xxxxxxxxxxxxxxxxxxxx"), "anthropic");
  assert.equal(detectProvider("sk-proj-xxxxxxxxxxxxxxxxxxxx"), "openai");
  assert.equal(detectProvider("AIzaSyxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"), "google");
  assert.equal(detectProvider("xai-xxxxxxxxxxxxxxxxxxxxxxxx"), "xai");
  assert.equal(detectProvider("pplx-xxxxxxxxxxxxxxxxxxxxxxxx"), "perplexity");
  assert.equal(detectProvider(["aBcDeFgHiJkLmNoP", "qRsTuVwXyZ012345"].join("")), null);
  assert.equal(detectProvider(""), null);
});

test("checkKey accepts plausible keys per provider and refuses wrong-provider and admin keys", () => {
  const ok = {
    anthropic: "sk-ant-api03-abcdefghijklmnop_QRSTUV",
    openai: "sk-proj-abcdefghijklmnopqrstuvwxyz0123",
    google: "AIzaSyAbcdefghijklmnopqrstuvwxyz01234",
    xai: "xai-abcdefghijklmnopqrstuvwxyz0123456789",
    mistral: ["aBcDeFgHiJkLmNoP", "qRsTuVwXyZ012345"].join(""),
    perplexity: "pplx-abcdefghijklmnopqrstuvwxyz012345",
  };
  for (const [id, key] of Object.entries(ok)) {
    const r = checkKey(PROVIDERS[id], `  ${key}\n`);
    assert.equal(r.ok, true, id);
    assert.equal(r.key, key, id);
  }
  // wrong provider
  assert.equal(checkKey(PROVIDERS.openai, ok.anthropic).ok, false);
  assert.equal(checkKey(PROVIDERS.anthropic, ok.openai).ok, false);
  assert.equal(checkKey(PROVIDERS.mistral, ok.openai).ok, false);
  assert.equal(checkKey(PROVIDERS.mistral, ok.xai).ok, false);
  assert.equal(checkKey(PROVIDERS.xai, ok.perplexity).ok, false);
  assert.equal(checkKey(PROVIDERS.google, ok.openai).ok, false);
  // admin keys
  assert.match(checkKey(PROVIDERS.anthropic, "sk-ant-admin01-abcdefghijklmnopqrstuvwxyz").reason, /Admin keys/);
  assert.match(checkKey(PROVIDERS.openai, "sk-admin-abcdefghijklmnopqrstuvwxyz0123").reason, /Admin keys/);
  // malformed / header-injection attempts
  for (const bad of ["", "short", "sk-ant-api03-abc def ghijklmnopqrstuv", "sk-ant-api03-abcdefghijklmnop\r\nX-Evil: 1", "sk-ant-api03-ünïcödé-abcdefghijkl"]) {
    assert.equal(checkKey(PROVIDERS.anthropic, bad).ok, false, JSON.stringify(bad));
  }
});

test("pickDefault prefers the newest matching model and falls back to the provider default", () => {
  assert.equal(pickDefault(["gpt-4o", "gpt-5", "gpt-5.2", "gpt-5.10", "gpt-4.1"], PROVIDERS.openai), "gpt-5.10");
  assert.equal(pickDefault(["gpt-4o", "gpt-4.1"], PROVIDERS.openai), "gpt-4.1");
  assert.equal(pickDefault(["gemini-2.5-flash", "gemini-3-pro", "gemini-2.5-pro"], PROVIDERS.google), "gemini-3-pro");
  assert.equal(pickDefault([], PROVIDERS.mistral), "mistral-large-latest");
  assert.equal(pickDefault(["something-else"], PROVIDERS.xai), "grok-4");
});

test("model list filters keep chat models only", () => {
  assert.equal(PROVIDERS.openai.isChatModel("gpt-5"), true);
  assert.equal(PROVIDERS.openai.isChatModel("text-embedding-3-large"), false);
  assert.equal(PROVIDERS.openai.isChatModel("gpt-4o-transcribe"), false);
  assert.equal(PROVIDERS.google.isChatModel("gemini-2.5-pro"), true);
  assert.equal(PROVIDERS.google.isChatModel("text-embedding-004"), false);
  assert.equal(PROVIDERS.xai.isChatModel("grok-4"), true);
  assert.equal(PROVIDERS.xai.isChatModel("grok-imagine-image"), false);
  assert.equal(PROVIDERS.mistral.isChatModel("mistral-large-latest"), true);
  assert.equal(PROVIDERS.mistral.isChatModel("mistral-embed"), false);
});

test("parseJsonText copes with fences, think blocks and surrounding prose", () => {
  assert.deepEqual(parseJsonText('{"a":1}'), { a: 1 });
  assert.deepEqual(parseJsonText('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(parseJsonText('<think>hmm {"x":0}</think>\n{"a":2}'), { a: 2 });
  assert.deepEqual(parseJsonText('Sure! Here you go: {"a":3} Hope that helps.'), { a: 3 });
  assert.throws(() => parseJsonText("no json here"));
  assert.throws(() => parseJsonText(""));
});
