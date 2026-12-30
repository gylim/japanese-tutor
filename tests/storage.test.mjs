import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createStore, makeScoreRecord, practicedToday, streak, averages, addVocab, dueVocab, gradeVocab,
  exportBackup, importBackup, getNewIds, addNewId, clearNewId,
} from "../src/storage.js";
import { looksLikeKey } from "../src/redact.js";
import { localDate } from "../src/dates.js";

function memoryBackend() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), _m: m };
}

const scenario = {
  id: "phone-call", title_en: "Taking a phone call",
  title_ja: [{ t: "電話", r: "でんわ" }],
  setting: "s", tutor_role: "r", start: "s", end: "e",
  vocab: [{ ja: [{ t: "伝言", r: "でんごん" }], en: "message" }],
};
const rec = (date, g = 80, p = 70, e = 60) =>
  ({ ...makeScoreRecord({ scenario, mode: "scenario", grammar: g, politeness: p, expression: e, summary: "ok" }, new Date(`${date}T12:00:00`)), date });

test("score record clamps and averages", () => {
  const r = makeScoreRecord({ scenario, mode: "scenario", grammar: 150, politeness: -5, expression: 60, summary: "x" });
  assert.equal(r.grammar, 100);
  assert.equal(r.politeness, 0);
  assert.equal(r.total, 53);
  assert.deepEqual(averages([rec("2026-01-01", 80, 60, 40), rec("2026-01-02", 60, 40, 20)]), { grammar: 70, politeness: 50, expression: 30, total: 50 });
});

test("practicedToday and streak", () => {
  const now = new Date("2026-03-10T09:00:00");
  assert.equal(practicedToday([rec("2026-03-09")], now), false);
  assert.equal(practicedToday([rec("2026-03-10")], now), true);
  assert.equal(streak([rec("2026-03-10"), rec("2026-03-09"), rec("2026-03-08"), rec("2026-03-06")], now), 3);
  // Not practised yet today: yesterday still counts so the streak isn't lost until the day ends.
  assert.equal(streak([rec("2026-03-09"), rec("2026-03-08")], now), 2);
  assert.equal(streak([rec("2026-03-01")], now), 0);
});

test("vocab bank: no duplicates, due scheduling, leitner grading", () => {
  const now = new Date("2026-03-10T09:00:00");
  let bank = addVocab([], scenario.vocab, now);
  bank = addVocab(bank, scenario.vocab, now);
  assert.equal(bank.length, 1);
  assert.equal(bank[0].seen, 2);
  assert.equal(dueVocab(bank, now).length, 1);
  const good = gradeVocab(bank[0], true, now);
  assert.equal(good.box, 1);
  assert.equal(good.due, "2026-03-11");
  assert.equal(dueVocab([good], now).length, 0);
  assert.equal(gradeVocab({ ...good, box: 4 }, false, now).box, 0);
});

test("export never contains the API key or the encrypted vault, and round-trips", () => {
  const a = createStore(memoryBackend());
  a.set("scenarios", [scenario]);
  a.set("scores", [rec("2026-03-10")]);
  a.set("vocab", addVocab([], scenario.vocab));
  a.set("settings", { reminderEnabled: true, reminderTime: "08:30" });
  a.set("vault", { v: 1, iter: 600000, salt: "AAAA", iv: "BBBB", ct: "CCCC" });
  a.set("apiKey", "sk-ant-api03-SHOULDNEVERBEHERE");
  const text = exportBackup(a);
  assert.equal(looksLikeKey(text), false);
  assert.ok(!text.includes("vault"));
  assert.ok(!text.includes("apiKey"));

  const b = createStore(memoryBackend());
  const summary = importBackup(b, text);
  assert.equal(summary.scenarios, 1);
  assert.deepEqual(b.get("scores"), a.get("scores"));
  assert.equal(b.get("settings").reminderTime, "08:30");
});

test("export refuses if key-like text sneaks into the data", () => {
  const s = createStore(memoryBackend());
  s.set("scores", [{ ...rec("2026-03-10"), title: "sk-ant-api03-LEAKEDKEYVALUE123" }]);
  assert.throws(() => exportBackup(s), /key-like/);
});

test("import rejects hostile or malformed files", () => {
  const s = createStore(memoryBackend());
  assert.throws(() => importBackup(s, "not json"));
  assert.throws(() => importBackup(s, JSON.stringify({ app: "other", version: 1 })));
  assert.throws(() => importBackup(s, "x".repeat(2_100_000)));
  assert.throws(() => importBackup(s, JSON.stringify({ app: "japanese-tutor", version: 1, scenarios: [{ id: "../x" }] })));
  assert.throws(() => importBackup(s, JSON.stringify({ app: "japanese-tutor", version: 1, scores: [{ date: "yesterday" }] })));
  assert.throws(() => importBackup(s, JSON.stringify({ app: "japanese-tutor", version: 1, settings: { note: "sk-ant-api03-ABCDEFGHIJKLMNOP" } })));
  assert.equal(s.get("scenarios"), null);
});

test("localDate formats YYYY-MM-DD", () => {
  assert.equal(localDate(new Date(2026, 0, 5)), "2026-01-05");
});

test("New! flags: add without duplicates, clear, ignore bad ids, persist, and stay out of backups", () => {
  const backend = memoryBackend();
  const s = createStore(backend);
  assert.deepEqual(getNewIds(s), []);
  addNewId(s, "phone-call");
  addNewId(s, "phone-call");
  addNewId(s, "restaurant-order");
  addNewId(s, "../etc/passwd");
  addNewId(s, 42);
  assert.deepEqual(getNewIds(s), ["phone-call", "restaurant-order"]);
  // survives a "reload" (new store over the same storage)
  assert.deepEqual(getNewIds(createStore(backend)), ["phone-call", "restaurant-order"]);
  clearNewId(s, "phone-call");
  clearNewId(s, "not-there");
  assert.deepEqual(getNewIds(s), ["restaurant-order"]);
  // corrupted storage is tolerated
  s.set("newIds", ["ok-id", "BAD ID", 7, null]);
  assert.deepEqual(getNewIds(s), ["ok-id"]);
  s.set("newIds", "oops");
  assert.deepEqual(getNewIds(s), []);
  // not part of the exported backup
  addNewId(s, "phone-call");
  assert.ok(!exportBackup(s).includes("newIds"));
});

test("the furigana-readings setting defaults to the dictionary and only accepts 'local' or 'model'", async () => {
  const { validateSettings, DEFAULT_SETTINGS } = await import("../src/storage.js");
  assert.equal(DEFAULT_SETTINGS.readings, "local");
  assert.equal(validateSettings({}).readings, "local");
  assert.equal(validateSettings({ readings: "model" }).readings, "model");
  assert.equal(validateSettings({ readings: "<script>" }).readings, "local");
  // survives a backup round trip
  const s = createStore(memoryBackend());
  s.set("settings", { readings: "model" });
  const text = exportBackup(s);
  const t = createStore(memoryBackend());
  importBackup(t, text);
  assert.equal(t.get("settings").readings, "model");
});
