import { test } from "node:test";
import assert from "node:assert/strict";
import { createStore, makeMistakeRecord, validateMistakeRecord, addMistake, setLearned, filterMistakes, exportBackup, importBackup, MAX_MISTAKES } from "../src/storage.js";
import { diffMasks, markSegments } from "../src/diff.js";
import { splitKanjiRuns, plainText, findMissing } from "../src/furigana.js";

const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const seg = (t, r = null) => ({ t, r });
const scenario = { id: "phone-call", title_en: "Taking a phone call" };
const rec = (over = {}, now = new Date("2026-12-10T10:00:00")) =>
  makeMistakeRecord({ scenario, mode: "scenario", original: [seg("私", "わたし"), seg("が"), seg("行", "い"), seg("きます")], correction: [seg("私", "わたし"), seg("は"), seg("行", "い"), seg("きます")], explanation: [seg("Use は for the topic.")], ...over }, now);

test("a mistake record round-trips through validation and keeps readings", () => {
  const r = rec();
  assert.equal(r.learned, false);
  assert.deepEqual(validateMistakeRecord(JSON.parse(JSON.stringify(r))), r);
  assert.throws(() => validateMistakeRecord({ ...r, id: "../x" }));
  assert.throws(() => validateMistakeRecord({ ...r, date: "yesterday" }));
  assert.throws(() => validateMistakeRecord({ ...r, original: "plain string" }));
});

test("list helpers: cap, learned toggle, filters and search", () => {
  let list = [];
  for (let i = 0; i < MAX_MISTAKES + 5; i++) list = addMistake(list, { ...rec(), id: `id${i}aa` });
  assert.equal(list.length, MAX_MISTAKES);
  const a = rec({}, new Date("2026-12-10T10:00:00"));
  const b = { ...rec({ scenario: { id: "soba", title_en: "Soba" }, explanation: [seg("Politeness level.")] }, new Date("2026-12-11T10:00:00")) };
  const marked = setLearned([a, b], b.id, true, new Date("2026-12-12"));
  assert.equal(marked[1].learned, true);
  assert.ok(marked[1].updatedAt > b.updatedAt);
  assert.equal(filterMistakes(marked, { filter: "todo" }).length, 1);
  assert.equal(filterMistakes(marked, { filter: "learned" }).length, 1);
  assert.equal(filterMistakes(marked, { filter: "all", scenario: "soba" }).length, 1);
  assert.equal(filterMistakes(marked, { filter: "all", q: "politeness" }).length, 1);
  assert.equal(filterMistakes(marked, { filter: "all", q: "行きます" }).length, 2);
});

test("mistakes travel in backups, and key-like text is still refused", () => {
  const store = createStore(memory());
  store.set("mistakes", [rec()]);
  const text = exportBackup(store);
  const other = createStore(memory());
  assert.equal(importBackup(other, text).mistakes, 1);
  assert.deepEqual(other.get("mistakes"), store.get("mistakes"));
  const bad = JSON.parse(text);
  bad.mistakes[0].explanation = [seg("sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123")];
  assert.throws(() => importBackup(createStore(memory()), JSON.stringify(bad)), /key-like/);
});

test("diff highlights only what changed, keeping readings attached to kanji", () => {
  const { a, b } = diffMasks("私が行きます", "私は行きます");
  assert.deepEqual(a, [false, true, false, false, false, false]);
  assert.deepEqual(b, [false, true, false, false, false, false]);
  const r = rec();
  const marks = markSegments(r.original, diffMasks(plainText(r.original), plainText(r.correction)).a);
  assert.equal(marks.filter((m) => m.changed).map((m) => m.seg.t).join(""), "が");
  assert.equal(marks.find((m) => m.seg.t === "私").seg.r, "わたし");
  assert.deepEqual(diffMasks("same", "same"), { a: [false, false, false, false], b: [false, false, false, false] });
});

test("typed text can be rebuilt into kanji runs for the furigana repair", () => {
  const runs = splitKanjiRuns("私は会議に行きます");
  assert.deepEqual(runs.map((s) => s.t), ["私", "は", "会議", "に", "行", "きます"]);
  assert.equal(findMissing([runs]).length, 3);
});
