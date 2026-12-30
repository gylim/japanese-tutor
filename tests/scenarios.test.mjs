import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseScenariosMd, serializeScenariosMd, validateScenario, scenarioBrief } from "../src/scenarios.js";
import { findMissing } from "../src/furigana.js";

const seedText = readFileSync(new URL("../scenarios.md", import.meta.url), "utf8");

test("seed scenarios.md has 10 valid scenarios and no parse errors", () => {
  const { scenarios, errors } = parseScenariosMd(seedText);
  assert.deepEqual(errors, []);
  assert.equal(scenarios.length, 10);
  assert.equal(new Set(scenarios.map((s) => s.id)).size, 10);
  for (const s of scenarios) assert.ok(s.vocab.length >= 1, `${s.id} needs new vocab`);
});

test("every kanji in the seed has a furigana reading (titles and vocab)", () => {
  const { scenarios } = parseScenariosMd(seedText);
  const arrays = scenarios.flatMap((s) => [s.title_ja, ...s.vocab.map((v) => v.ja)]);
  assert.deepEqual(findMissing(arrays), []);
});

test("serialise then parse round-trips", () => {
  const { scenarios } = parseScenariosMd(seedText);
  const again = parseScenariosMd(serializeScenariosMd(scenarios));
  assert.deepEqual(again.errors, []);
  assert.deepEqual(again.scenarios, scenarios);
});

test("validateScenario rejects bad ids and bare kanji in English fields", () => {
  const { scenarios } = parseScenariosMd(seedText);
  const good = scenarios[0];
  assert.throws(() => validateScenario({ ...good, id: "../etc" }));
  assert.throws(() => validateScenario({ ...good, setting: "A meeting about 会議" }));
  assert.throws(() => validateScenario({ ...good, vocab: [] }));
  assert.throws(() => validateScenario(null));
});

test("scenarioBrief includes start, end and indexed vocab", () => {
  const { scenarios } = parseScenariosMd(seedText);
  const brief = scenarioBrief(scenarios[0], { mode: "scenario" });
  assert.match(brief, /Start point:/);
  assert.match(brief, /End condition:/);
  assert.match(brief, /0\. 担当 = /);
  assert.match(scenarioBrief(null, { mode: "freestyle", topic: "weekend" }), /freestyle/);
});

test("the Freestyle card header has furigana on every kanji", async () => {
  const { FREESTYLE_CARD } = await import("../src/scenarios.js");
  assert.deepEqual(findMissing([FREESTYLE_CARD.title_ja]), []);
  assert.equal(FREESTYLE_CARD.title_ja.map((s) => s.t).join(""), "自由会話");
  assert.ok(FREESTYLE_CARD.title_en.length > 0);
});
