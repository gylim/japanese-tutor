// Batch 4: sync removal, drills/revision (dictionary, hints, deletion, Enter), storage/boot hardening.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { gradeAnswer, readingGradingNote } from "../src/drill.js";
import { loadReadingIndex, unloadReadingIndex, ensureReadingIndex, isReady, readText } from "../src/reader.js";
import {
  createStore, makeMistakeRecord, validateMistakeRecord, gradeMistake, drillQueue, deleteMistake, validateTombstones,
  exportBackup, importBackup, loadSettings, validateSettings, newMistakeId, DEFAULT_SETTINGS,
} from "../src/storage.js";

const root = (p) => new URL(`../${p}`, import.meta.url);
const memory = (over = {}) => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), _m: m, ...over }; };
const seg = (t, r = null) => ({ t, r });
const scenario = { id: "phone-call", title_en: "Phone" };
const mk = (when = "2026-12-10T09:00:00") => makeMistakeRecord({ scenario, mode: "scenario", original: [seg("私", "わたし"), seg("が"), seg("行", "い"), seg("きます。")], correction: [seg("私", "わたし"), seg("は"), seg("行", "い"), seg("きます。")], explanation: [seg("Use は.")] }, new Date(when));
const day = (d) => new Date(`${d}T09:00:00`);

// ---- 4.2 sync removed ---------------------------------------------------------------------------------

test("sync is gone: no source file, server endpoint, UI or README section refers to it", () => {
  assert.equal(existsSync(root("src/sync.js")), false);
  assert.equal(existsSync(root("src/merge.js")), false);
  const files = ["server.js", ...readdirSync(root("src")).filter((f) => f.endsWith(".js")).map((f) => `src/${f}`)];
  for (const f of files) {
    const text = readFileSync(root(f), "utf8");
    assert.ok(!/api\/progress|createSync|syncNow|mergeSnapshots|syncmeta|progress\.json/.test(text), `${f} still mentions sync`);
  }
  assert.ok(!/Shared history across browsers|api\/progress/.test(readFileSync(root("README.md"), "utf8")));
});

// ---- 4.3 dictionary for drills regardless of chat reading mode -------------------------------------------

const TINY = { v: 1, source: "t", words: { 私: "わたし~a/わたくし", 行く: "いく~k6,v5k-s" } };
const okFetch = (calls) => async () => { calls.n++; return { ok: true, json: async () => TINY }; };

test("ensureReadingIndex: one fetch for concurrent callers, none once loaded, a failure can be retried", async () => {
  unloadReadingIndex();
  const calls = { n: 0 };
  const [a, b] = await Promise.all([ensureReadingIndex("x", okFetch(calls)), ensureReadingIndex("x", okFetch(calls))]);
  assert.equal(calls.n, 1);
  assert.equal(a.words, 2);
  assert.equal(b.words, 2);
  assert.equal(isReady(), true);
  await ensureReadingIndex("x", okFetch(calls));
  assert.equal(calls.n, 1, "already loaded: no second fetch");
  unloadReadingIndex();
  assert.equal(await ensureReadingIndex("x", async () => ({ ok: false })), null, "failure reports null");
  assert.equal(isReady(), false);
  assert.equal((await ensureReadingIndex("x", okFetch(calls))).words, 2, "and the next call retries");
  unloadReadingIndex();
});

test("drill grading: a kana answer is matched by reading only when the dictionary can read the kanji", () => {
  const correction = [seg("会議", "かいぎ"), seg("に"), seg("行", "い"), seg("きます。")];
  const real = JSON.parse(readFileSync(root("assets/readings.json"), "utf8"));
  unloadReadingIndex();
  // No dictionary (e.g. chat in "ask the model" mode and the drill never loaded it): the kanji answer can't be read
  const typed = "会議に行きます。";
  assert.equal(gradeAnswer({ answer: typed, correction, original: null, readFn: null }).verdict, "correct", "exact text always works");
  assert.equal(gradeAnswer({ answer: "かいぎにいきます。", correction, original: null, readFn: null }).mode, "reading", "all-kana needs no dictionary");
  assert.notEqual(gradeAnswer({ answer: "会議にいきます。", correction, original: null, readFn: null }).verdict, "correct", "mixed answers need the dictionary");
  loadReadingIndex(real);
  const mixed = gradeAnswer({ answer: "会議にいきます。", correction, original: null, readFn: readText });
  assert.equal(mixed.verdict, "correct");
  assert.equal(mixed.mode, "reading");
  unloadReadingIndex();
  assert.match(readingGradingNote(false), /dictionary isn't loaded/);
  assert.equal(readingGradingNote(true), "");
});

test("app: drills load the dictionary themselves and explain when it's missing", () => {
  const app = readFileSync(root("src/app.js"), "utf8");
  const start = app.slice(app.indexOf("async function startDrill"), app.indexOf("/** Typed text with the characters"));
  assert.match(start, /loadDictionary\(\)/, "startDrill loads the dictionary whatever the chat reading mode");
  assert.match(app, /readingGradingNote\(false\)/, "the drill view shows why kana answers may not match");
  assert.doesNotMatch(app.slice(app.indexOf("function applyReadingMode"), app.indexOf("function loadDictionary")), /fetchReadingIndex/);
});

// ---- 4.3 hints ----------------------------------------------------------------------------------------------

test("a hinted right answer does not advance the schedule and flags the mistake for a retry", () => {
  const m = mk();
  const aided = gradeMistake([m], m.id, true, { hinted: true }, day("2026-12-10"))[0];
  assert.equal(aided.drill.box, 0, "box unchanged");
  assert.equal(aided.drill.right, 0, "not counted as a right answer");
  assert.equal(aided.drill.hints, 1);
  assert.equal(aided.drill.retry, true);
  assert.equal(aided.drill.due, "2026-12-10", "still due today");
  assert.equal(aided.learned, false);
  // an unaided right answer advances and clears the flag
  const clean = gradeMistake([aided], m.id, true, {}, day("2026-12-10"))[0];
  assert.equal(clean.drill.box, 1);
  assert.equal(clean.drill.right, 1);
  assert.equal(clean.drill.retry, false);
  assert.equal(clean.drill.hints, 1, "the hint use stays on record");
  assert.equal(clean.drill.due, "2026-12-11");
});

test("hinted answers can never reach 'learned'; a hinted wrong answer is just wrong", () => {
  let list = [mk()];
  const id = list[0].id;
  for (let i = 0; i < 6; i++) list = gradeMistake(list, id, true, { hinted: true }, day("2026-12-10"));
  assert.equal(list[0].learned, false);
  assert.equal(list[0].drill.box, 0);
  assert.equal(list[0].drill.hints, 6);
  const wrong = gradeMistake(list, id, false, { hinted: true }, day("2026-12-10"))[0];
  assert.equal(wrong.drill.wrong, 1);
  assert.equal(wrong.drill.box, 0);
  assert.equal(wrong.drill.retry, false);
  // a control: the same three answers WITHOUT hints do reach learned
  let plain = [mk()];
  for (let i = 0; i < 3; i++) plain = gradeMistake(plain, plain[0].id, true, {}, day("2026-12-10"));
  assert.equal(plain[0].learned, true);
});

test("hint-assisted mistakes go to the back of the drill queue and survive validation", () => {
  const a = mk("2026-12-01T09:00:00");
  const b = mk("2026-12-02T09:00:00");
  const c = mk("2026-12-03T09:00:00");
  const list = gradeMistake([a, b, c], a.id, true, { hinted: true }, day("2026-12-10")); // a was oldest, now flagged
  const ids = drillQueue(list, {}, day("2026-12-10")).map((m) => m.id);
  assert.deepEqual(ids, [b.id, c.id, a.id], "oldest-first, but the hinted one is last");
  const again = validateMistakeRecord(JSON.parse(JSON.stringify(list[0])));
  assert.deepEqual([again.drill.hints, again.drill.retry], [1, true]);
  assert.equal(validateMistakeRecord({ ...list[0], drill: { box: 1, due: "2026-12-10" } }).drill.retry, false, "old records have no flag");
});

// ---- 4.3 deleting one mistake -----------------------------------------------------------------------------

test("deleting a mistake removes it and records the deletion; unknown ids change nothing", () => {
  const a = mk();
  const b = mk("2026-12-11T09:00:00");
  const r = deleteMistake([a, b], [], a.id, day("2026-12-12"));
  assert.deepEqual(r.mistakes.map((m) => m.id), [b.id]);
  assert.deepEqual(r.tombstones, [{ id: a.id, at: day("2026-12-12").getTime() }]);
  const same = deleteMistake([a, b], [], "nope", day("2026-12-12"));
  assert.deepEqual(same.mistakes, [a, b]);
  assert.deepEqual(same.tombstones, []);
  assert.throws(() => validateTombstones([{ id: "../x", at: 1 }]));
  assert.equal(validateTombstones([{ id: a.id, at: 1 }, { id: a.id, at: 5 }]).length, 1);
});

test("the deletion is in the exported backup, and an older backup can't bring the mistake back", () => {
  const a = mk();
  const b = mk("2026-12-11T09:00:00");
  const store = createStore(memory());
  store.set("mistakes", [a, b]);
  const before = exportBackup(store);
  const r = deleteMistake([a, b], [], a.id, day("2026-12-12"));
  store.set("mistakes", r.mistakes);
  store.set("deletedMistakes", r.tombstones);
  const after = JSON.parse(exportBackup(store));
  assert.deepEqual(after.mistakes.map((m) => m.id), [b.id]);
  assert.deepEqual(after.deletedMistakes.map((t) => t.id), [a.id], "the backup records the deletion");
  // importing the OLD backup (which still contains a) into this browser: a stays deleted
  importBackup(store, before);
  assert.deepEqual(store.get("mistakes").map((m) => m.id), [b.id]);
  // importing the NEW backup into a browser that still has a: a is removed
  const other = createStore(memory());
  other.set("mistakes", [a, b]);
  importBackup(other, JSON.stringify(after));
  assert.deepEqual(other.get("mistakes").map((m) => m.id), [b.id]);
  assert.deepEqual(other.get("deletedMistakes").map((t) => t.id), [a.id]);
  // a backup from before this feature (no deletedMistakes) still imports
  const legacy = JSON.parse(before);
  delete legacy.deletedMistakes;
  const fresh = createStore(memory());
  assert.doesNotThrow(() => importBackup(fresh, JSON.stringify(legacy)));
  assert.equal(fresh.get("mistakes").length, 2);
});

test("app: the Revision card has a confirmed Delete, and the Enter key no longer submits a drill", () => {
  const app = readFileSync(root("src/app.js"), "utf8");
  assert.match(app, /Yes, delete/);
  assert.match(app, /deleteMistake\(/);
  const drill = app.slice(app.indexOf("function viewDrill"), app.indexOf("function viewRevision"));
  assert.doesNotMatch(drill, /["']Enter["']/, "no Enter handler in the drill input");
  assert.doesNotMatch(drill, /onkeydown|onkeypress|onkeyup/i);
  assert.doesNotMatch(drill, /<form|h\("form"/, "no form: Enter has no implicit submit");
  assert.match(drill, /onclick: checkDrill/, "Check is the only way to grade");
});

// ---- 4.4 storage and boot hardening -------------------------------------------------------------------------

test("settings are validated at boot: corrupt or out-of-range stored values fall back to defaults", () => {
  const set = (v) => { const s = createStore(memory()); s.set("settings", v); return loadSettings(s); };
  assert.deepEqual(loadSettings(createStore(memory())), validateSettings({}), "nothing stored");
  for (const junk of ["a string", 42, [1, 2], null]) assert.deepEqual(set(junk), validateSettings({}), JSON.stringify(junk));
  const bad = set({ idleMinutes: 99999, reminderTime: "25:99x", readings: "evil", furigana: "yes", models: { openai: "bad name!!", nope: "x" }, extra: 1, lastReminderDate: "yesterday" });
  assert.equal(bad.idleMinutes, 240);
  assert.equal(bad.reminderTime, DEFAULT_SETTINGS.reminderTime);
  assert.equal(bad.readings, "local");
  assert.equal(bad.lastReminderDate, "");
  assert.deepEqual(bad.models, {});
  assert.equal("extra" in bad, false);
  const raw = memory();
  raw.setItem("jt:settings", "{not json");
  assert.deepEqual(loadSettings(createStore(raw)), validateSettings({}), "unparseable JSON");
  assert.match(readFileSync(root("src/app.js"), "utf8"), /settings: loadSettings\(store\)/, "boot uses the validating loader");
});

test("lastReminderDate survives validateSettings, export and import", () => {
  assert.equal(validateSettings({ lastReminderDate: "2026-12-24" }).lastReminderDate, "2026-12-24");
  assert.equal(validateSettings({ lastReminderDate: "2026-13-xx" }).lastReminderDate, "");
  const a = createStore(memory());
  a.set("settings", { ...DEFAULT_SETTINGS, lastReminderDate: "2026-12-24" });
  const b = createStore(memory());
  importBackup(b, exportBackup(a));
  assert.equal(b.get("settings").lastReminderDate, "2026-12-24");
  assert.equal(loadSettings(b).lastReminderDate, "2026-12-24");
});

test("a full or blocked localStorage never throws from the store; the failure is reported", () => {
  const quota = Object.assign(new Error("full"), { name: "QuotaExceededError" });
  const seen = [];
  const backend = memory({ setItem: () => { throw quota; }, removeItem: () => { throw quota; } });
  const store = createStore(backend, { onError: (key, e) => seen.push([key, e.name]) });
  assert.equal(store.set("scores", [1]), false);
  assert.deepEqual(seen, [["scores", "QuotaExceededError"]]);
  assert.deepEqual(store.lastError, { key: "scores", name: "QuotaExceededError" });
  assert.equal(store.get("scores", "fallback"), "fallback", "reads still work");
  assert.equal(store.remove("scores"), false);
  assert.doesNotThrow(() => createStore(backend, { onError: () => { throw new Error("handler bug"); } }).set("x", 1));
  assert.equal(createStore(memory()).set("x", 1), true);
});

test("import reports a full store clearly instead of throwing a raw quota error", () => {
  const src = createStore(memory());
  src.set("scores", []);
  const text = exportBackup(src);
  const full = createStore(memory({ setItem: () => { throw Object.assign(new Error("full"), { name: "QuotaExceededError" }); } }));
  assert.throws(() => importBackup(full, text), /Import failed: browser storage is full.*nothing was imported/);
});

test("mistake ids are random UUIDs, old ids still validate, junk ids don't", () => {
  const ids = new Set(Array.from({ length: 2000 }, () => mk().id));
  assert.equal(ids.size, 2000);
  for (const id of ids) assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  const m = mk();
  assert.equal(validateMistakeRecord(m).id, m.id);
  assert.equal(validateMistakeRecord({ ...m, id: "lx3k9a1b2" }).id, "lx3k9a1b2", "legacy id");
  for (const bad of ["../x", "a b", "UPPER", "ab", "x".repeat(65), ""]) assert.throws(() => validateMistakeRecord({ ...m, id: bad }), bad);
  // without randomUUID: 128 random bits from getRandomValues; with no random source at all it refuses rather than guess
  const viaValues = newMistakeId({ getRandomValues: (a) => a.fill(255) });
  assert.match(viaValues, /^[0-9a-f]{32}$/);
  assert.doesNotThrow(() => validateMistakeRecord({ ...m, id: viaValues }));
  assert.throws(() => newMistakeId({}), /secure random/);
});
