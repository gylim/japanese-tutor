// Import/export safety and boot shape validation (src/storage.js, src/dates.js, src/notify.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  createStore, makeScoreRecord, makeMistakeRecord, addVocab, exportBackup, importBackup, planImport, applyImport, describeReplaceLoss,
  deleteMistake, gradeMistake, validateScoreRecord, validateVocabRecord, validateSettings, loadSettings, sanitizeStore, describeRepairs,
  ImportError, MAX_BACKUP, MAX_SCORES, MAX_MISTAKES, DEFAULT_SETTINGS,
} from "../src/storage.js";
import { isRealDate, isClockTime } from "../src/dates.js";
import { shouldFire } from "../src/notify.js";

const memory = (over = {}) => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), _m: m, ...over }; };
const snapshot = (b) => JSON.stringify([...b._m].sort());
const seg = (t, r = null) => ({ t, r });
const scenario = { id: "phone-call", title_en: "Phone" };
const at = (d, h = 9) => new Date(`${d}T0${h}:00:00`);
const mistake = (when, text = "行きます") => makeMistakeRecord({ scenario, mode: "scenario", original: [seg("私", "わたし"), seg("が"), seg(text)], correction: [seg("私", "わたし"), seg("は"), seg(text)], explanation: [seg("Use は.")] }, at(when));
const score = (when, total = 70) => makeScoreRecord({ scenario, mode: "scenario", grammar: total, politeness: total, expression: total, summary: "ok" }, at(when));
const word = (ja, en) => ({ ja: [seg(ja)], en });
const stamp = (store, over = {}) => JSON.stringify({ ...JSON.parse(exportBackup(store, at("2026-12-01"))), ...over });

// ---- dates and times ------------------------------------------------------------------------------------------

test("impossible dates and clock times are rejected", () => {
  for (const d of ["2026-99-99", "2026-02-30", "2027-02-29", "2026-13-01", "2026-00-10", "0000-01-01", "2026-1-1", "yesterday", null, 20261201]) assert.equal(isRealDate(d), false, String(d));
  for (const d of ["2026-12-31", "2028-02-29", "2026-01-01"]) assert.equal(isRealDate(d), true, d);
  for (const t of ["99:99", "24:00", "23:60", "7:30", "12:5", "ab:cd", "", null]) assert.equal(isClockTime(t), false, String(t));
  for (const t of ["00:00", "07:05", "19:00", "23:59"]) assert.equal(isClockTime(t), true, t);
  assert.equal(validateSettings({ reminderTime: "99:99" }).reminderTime, DEFAULT_SETTINGS.reminderTime);
  assert.equal(validateSettings({ reminderTime: "07:45" }).reminderTime, "07:45");
  assert.equal(validateSettings({ lastReminderDate: "2026-99-99" }).lastReminderDate, "");
  const base = { now: new Date("2026-12-10T20:00:00"), enabled: true, practicedToday: false, lastFiredDate: "" };
  assert.equal(shouldFire({ ...base, time: "19:00" }), true);
  assert.equal(shouldFire({ ...base, time: "99:99" }), false, "99:99 never fires (it used to fire at once)");
  assert.throws(() => validateScoreRecord({ ...score("2026-12-01"), date: "2026-99-99" }), /date/);
  assert.equal(validateScoreRecord({ ...score("2026-12-01"), date: "2026-12-01" }).date, "2026-12-01");
  assert.equal(validateVocabRecord({ ...word("駅", "station"), box: 2, due: "2026-99-99", seen: 1 }).due, new Date().getFullYear() + "-" + validateVocabRecord({ ...word("駅", "x"), due: "bad" }).due.slice(5), "a bad due date becomes today");
  const text = stamp(Object.assign(createStore(memory()), {}), {});
  const bad = JSON.parse(text); bad.scores = [{ ...score("2026-12-01"), date: "2026-99-99" }];
  assert.throws(() => importBackup(createStore(memory()), JSON.stringify(bad)), /bad score date/);
});

// ---- stale import: merge, or warn and confirm ---------------------------------------------------------------------

function newerStore() {
  const store = createStore(memory());
  const a = mistake("2026-12-01"), b = mistake("2026-12-02", "来ます");
  store.set("mistakes", [a, b]);
  store.set("scores", [score("2026-12-01"), score("2026-12-20", 90)]);
  store.set("vocab", [{ ...word("駅", "station"), box: 3, due: "2026-12-25", seen: 4 }]);
  return { store, a, b };
}
function olderBackup(a) {
  const old = createStore(memory());
  old.set("mistakes", [a]);
  old.set("scores", [score("2026-12-01")]);
  old.set("vocab", [{ ...word("駅", "station"), box: 1, due: "2026-12-03", seen: 2 }, { ...word("店", "shop"), box: 0, due: "2026-12-01", seen: 1 }]);
  return exportBackup(old, at("2026-12-05"));
}

test("importing an older backup merges: newer records here are kept, missing ones are added", () => {
  const { store, a, b } = newerStore();
  // here, mistake a was graded later than the backup's copy
  store.set("mistakes", gradeMistake([a, b], a.id, true, {}, at("2026-12-20")));
  const text = olderBackup(a);
  const plan = planImport(store, text);
  assert.equal(plan.stale, true);
  assert.equal(plan.current.latest, "2026-12-20");
  assert.equal(plan.incoming.latest, "2026-12-01");
  assert.deepEqual(plan.added, { scores: 0, mistakes: 0, vocab: 1 });
  assert.ok(plan.wouldLose.scores >= 1 && plan.wouldLose.mistakes >= 1 && plan.wouldLose.vocab >= 1);
  importBackup(store, text);
  const m = store.get("mistakes");
  assert.equal(m.length, 2);
  assert.ok(m.find((x) => x.id === a.id).drill, "the newer grading is not overwritten by the backup's older copy");
  assert.equal(store.get("scores").length, 2, "the newer score survives");
  const v = store.get("vocab");
  assert.equal(v.length, 2, "the backup's extra word is added");
  const station = v.find((x) => x.ja[0].t === "駅");
  assert.equal(station.due, "2026-12-25", "the more recently reviewed copy wins");
  assert.equal(station.box, 3);
  assert.equal(station.seen, 4);
});

test("a backup copy edited later than ours wins the merge", () => {
  const { store, a } = newerStore();
  const edited = gradeMistake([a], a.id, true, {}, at("2026-12-28"));
  const other = createStore(memory());
  other.set("mistakes", edited);
  importBackup(store, exportBackup(other));
  assert.ok(store.get("mistakes").find((x) => x.id === a.id).drill, "newer edit from the backup is taken");
  assert.equal(store.get("mistakes").length, 2, "and our other mistake is kept");
});

test("merge twice is the same as merge once, and into an empty store it restores everything", () => {
  const { store, a } = newerStore();
  const text = olderBackup(a);
  importBackup(store, text);
  const once = JSON.stringify([store.get("scores"), store.get("mistakes"), store.get("vocab")]);
  importBackup(store, text);
  assert.equal(JSON.stringify([store.get("scores"), store.get("mistakes"), store.get("vocab")]), once);
  const fresh = createStore(memory());
  const n = importBackup(fresh, text);
  assert.deepEqual([n.scores, n.mistakes, n.vocab], [1, 1, 2]);
});

test("replace over newer history needs confirmation, says what it would discard, and works once confirmed", () => {
  const { store, a } = newerStore();
  const text = olderBackup(a);
  let err;
  try { importBackup(store, text, { mode: "replace" }); } catch (e) { err = e; }
  assert.ok(err instanceof ImportError);
  assert.equal(err.code, "confirm");
  assert.match(err.message, /would discard \d+ score/);
  assert.match(err.message, /older than what is here \(latest practice 2026-12-01 in the backup, 2026-12-20 here\)/);
  assert.equal(store.get("scores").length, 2, "refusing changed nothing");
  assert.match(describeReplaceLoss(planImport(store, text)), /missing from, or newer than/);
  importBackup(store, text, { mode: "replace", confirmed: true });
  assert.equal(store.get("scores").length, 1);
  assert.equal(store.get("vocab").length, 2);
  // an empty browser never needs confirmation
  assert.doesNotThrow(() => importBackup(createStore(memory()), text, { mode: "replace" }));
});

test("tombstones survive both merge and replace: a deleted mistake never comes back", () => {
  for (const mode of ["merge", "replace"]) {
    const store = createStore(memory());
    const a = mistake("2026-12-01"), b = mistake("2026-12-02", "来ます");
    const older = createStore(memory());
    older.set("mistakes", [a, b]);
    const text = exportBackup(older, at("2026-12-03"));
    const r = deleteMistake([a, b], [], a.id, at("2026-12-10"));
    store.set("mistakes", r.mistakes);
    store.set("deletedMistakes", r.tombstones);
    importBackup(store, text, { mode, confirmed: true });
    assert.deepEqual(store.get("mistakes").map((m) => m.id), [b.id], mode);
    assert.deepEqual(store.get("deletedMistakes").map((t) => t.id), [a.id], mode);
    // and a newer backup that records the deletion removes it elsewhere
    const other = createStore(memory());
    other.set("mistakes", [a, b]);
    importBackup(other, exportBackup(store), { mode, confirmed: true });
    assert.deepEqual(other.get("mistakes").map((m) => m.id), [b.id], `${mode} (deletion arrives via backup)`);
  }
});

test("existing settings are kept when merging; an empty browser takes the backup's", () => {
  const src = createStore(memory());
  src.set("settings", { ...DEFAULT_SETTINGS, reminderEnabled: true, reminderTime: "08:30" });
  const text = exportBackup(src);
  const here = createStore(memory());
  here.set("settings", { ...DEFAULT_SETTINGS, reminderTime: "21:00" });
  importBackup(here, text);
  assert.equal(here.get("settings").reminderTime, "21:00");
  importBackup(here, text, { mode: "replace", confirmed: true });
  assert.equal(here.get("settings").reminderTime, "08:30");
  const fresh = createStore(memory());
  importBackup(fresh, text);
  assert.equal(fresh.get("settings").reminderTime, "08:30");
});

// ---- atomic import -------------------------------------------------------------------------------------------------

test("a quota failure part-way through leaves the prior store exactly as it was, and says so", () => {
  const { store: seeded, a } = newerStore();
  const text = olderBackup(a);
  for (const failOn of ["scores", "vocab", "mistakes", "deletedMistakes"]) {
    for (const mode of ["merge", "replace"]) {
      const backend = memory();
      const store = createStore(backend, { onError: () => { throw new Error("banner must not be raised for an import that rolled back cleanly"); } });
      for (const k of ["mistakes", "scores", "vocab"]) store.set(k, seeded.get(k));
      store.set("deletedMistakes", [{ id: mistake("2026-11-01").id, at: 1 }]);
      const before = snapshot(backend);
      const real = backend.setItem;
      let writes = 0;
      backend.setItem = (k, v) => { if (k === `jt:${failOn}` && writes++ === 0) throw Object.assign(new Error("full"), { name: "QuotaExceededError" }); return real(k, v); };
      let err;
      try { importBackup(store, text, { mode, confirmed: true }); } catch (e) { err = e; }
      assert.ok(err, `${failOn}/${mode} should fail`);
      assert.equal(err.code, "quota");
      assert.match(err.message, /nothing was imported/);
      assert.match(err.message, /existing data is unchanged/);
      backend.setItem = real;
      assert.equal(snapshot(backend), before, `${failOn}/${mode}: the stored data is byte-for-byte what it was`);
    }
  }
});

test("a key that did not exist before is removed again when the import fails", () => {
  const src = createStore(memory());
  src.set("scores", [score("2026-12-01")]);
  src.set("settings", { ...DEFAULT_SETTINGS });
  const backend = memory();
  const store = createStore(backend);
  const real = backend.setItem;
  backend.setItem = (k, v) => { if (k === "jt:settings") throw Object.assign(new Error("full"), { name: "QuotaExceededError" }); return real(k, v); };
  assert.throws(() => importBackup(store, exportBackup(src)), /nothing was imported/);
  assert.equal(backend._m.size, 0, "scores, written before settings failed, was taken back out");
});

test("if even the rollback fails, the error names the keys it could not restore", () => {
  const { store: seeded, a } = newerStore();
  const backend = memory();
  const store = createStore(backend);
  store.set("scores", seeded.get("scores"));
  const real = backend.setItem;
  let calls = 0;
  backend.setItem = (k, v) => { calls++; if (calls >= 2) throw Object.assign(new Error("full"), { name: "QuotaExceededError" }); return real(k, v); };
  let err;
  try { importBackup(store, olderBackup(a)); } catch (e) { err = e; }
  assert.equal(err.code, "partial");
  assert.match(err.message, /could not be restored/);
});

test("planning and validating never write anything", () => {
  const { store, a } = newerStore();
  const before = JSON.stringify([store.get("scores"), store.get("mistakes"), store.get("vocab")]);
  planImport(store, olderBackup(a));
  assert.equal(JSON.stringify([store.get("scores"), store.get("mistakes"), store.get("vocab")]), before);
  assert.throws(() => planImport(store, "{not json"));
  const plan = planImport(store, olderBackup(a));
  assert.throws(() => applyImport(store, plan, "sideways"), /Unknown import mode/);
});

// ---- maximum-size export / import round trip -----------------------------------------------------------------------

function maxHistory() {
  const store = createStore(memory());
  const long = "あ".repeat(120);
  store.set("scores", Array.from({ length: MAX_SCORES }, (_, i) => ({ ...score("2026-12-01"), ts: 1_700_000_000_000 + i, title: "T".repeat(120), summary: "s".repeat(400) })));
  const sentence = (n) => Array.from({ length: n }, (_, i) => ({ t: "資料", r: "しりょう", ...(i % 3 ? { r: null, t: "を" } : {}) }));
  store.set("mistakes", Array.from({ length: MAX_MISTAKES }, (_, i) => ({ ...mistake("2026-12-02", long), id: `m-${String(i).padStart(6, "0")}`, ts: 1_700_000_000_000 + i, original: sentence(60), correction: sentence(60), explanation: sentence(60) })));
  store.set("vocab", Array.from({ length: 5000 }, (_, i) => ({ ja: [seg(`語${i}`, `ご${i}`)], en: "e".repeat(160), box: i % 6, due: "2026-12-30", seen: i })));
  return store;
}

test("maximum history: stays within the browser's own storage limit, exports under the cap, and round-trips", () => {
  const store = maxHistory();
  const stored = ["scores", "mistakes", "vocab"].reduce((n, k) => n + JSON.stringify(store.get(k)).length, 0);
  assert.ok(stored > 4_000_000 && stored < 8_000_000, `the test history should be at least a browser's whole storage quota (about 5 million characters), got ${stored}`);
  const text = exportBackup(store);
  assert.ok(text.length < MAX_BACKUP, `export ${text.length} chars vs cap ${MAX_BACKUP}`);
  const compact = JSON.stringify(JSON.parse(text)).length;
  assert.ok(compact < stored * 1.1 && compact < MAX_BACKUP / 2, `compact form (${compact}) is about the stored size (${stored}), so anything the browser can hold fits the cap`);
  const fresh = createStore(memory());
  const n = importBackup(fresh, text);
  assert.deepEqual([n.scores, n.mistakes, n.vocab], [MAX_SCORES, MAX_MISTAKES, 5000]);
  assert.deepEqual(fresh.get("mistakes").map((m) => m.id), store.get("mistakes").map((m) => m.id));
  assert.equal(fresh.get("scores").length, MAX_SCORES);
  // importing the same backup again over full history is a no-op merge, and replace of identical data loses nothing
  assert.deepEqual(planImport(fresh, text).added, { scores: 0, mistakes: 0, vocab: 0 });
  assert.doesNotThrow(() => importBackup(fresh, text, { mode: "replace" }));
});

test("an export over the import cap is refused before any file is made, with the sizes in the message", () => {
  const store = createStore(memory());
  const huge = Array.from({ length: 6 }, (_, k) => ({ t: String(k).repeat(600), r: null }));
  store.set("mistakes", Array.from({ length: MAX_MISTAKES }, (_, i) => ({ ...mistake("2026-12-02"), id: `m-${String(i).padStart(6, "0")}`, original: Array.from({ length: 6 }, () => huge).flat(), correction: Array.from({ length: 6 }, () => huge).flat(), explanation: Array.from({ length: 6 }, () => huge).flat() })));
  assert.throws(() => exportBackup(store), (e) => /over the 16 MB limit the importer accepts, so no file was made/.test(e.message) && /\d+\.\d MB/.test(e.message));
  assert.ok(MAX_BACKUP >= 16_000_000);
});

test("the Settings page checks the file size against the shared cap, and its Export reports a refusal", () => {
  const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
  assert.match(app, /MAX_BACKUP \* 3/);
  assert.match(app, /exportBackup\(store\)[^]*?catch \(ex\) \{ S\.notice = ex\.message/);
  assert.doesNotMatch(app, /importBackup\(store/, "the UI goes through planImport/applyImport so a replace is always confirmed");
});

// ---- boot: wrong-shape values fall back or are quarantined -----------------------------------------------------------

const good = () => ({ m: mistake("2026-12-01"), s: score("2026-12-01"), v: { ...word("駅", "station"), box: 1, due: "2026-12-02", seen: 1 } });

test("values of the wrong shape read as empty lists: no view can be handed an object, a string or a junk record", () => {
  const { m, s, v } = good();
  const store = createStore(memory());
  for (const junk of [{ a: 1 }, "oops", 5, true, [1, "x", null, {}], [{ id: 1 }]]) {
    for (const k of ["scores", "mistakes", "vocab", "deletedMistakes"]) {
      store.set(k, junk);
      const got = store.get(k, []);
      assert.ok(Array.isArray(got), `${k} <- ${JSON.stringify(junk)}`);
      assert.equal(got.length, 0, `${k} <- ${JSON.stringify(junk)}`);
    }
  }
  store.set("mistakes", [m, { ...m, id: "../x" }, { ...m, original: "no" }, { ...m, date: "2026-99-99" }, null]);
  assert.deepEqual(store.get("mistakes").map((x) => x.id), [m.id]);
  store.set("scores", [s, { ...s, date: "2026-99-99" }, { ...s, total: "NaN" }, 7]);
  assert.equal(store.get("scores").length, 1);
  store.set("vocab", [v, { ...v, ja: "駅" }, { ...v, due: "2026-02-30" }]);
  assert.equal(store.get("vocab").length, 1);
  store.set("settings", "text");
  assert.deepEqual(loadSettings(store), validateSettings({}));
  store.set("settings", [1]);
  assert.deepEqual(loadSettings(store), validateSettings({}));
});

test("boot repair: bad records are dropped, the original is quarantined, and a banner says so", () => {
  const { m, s, v } = good();
  const backend = memory();
  const store = createStore(backend);
  store.set("mistakes", [m, { id: "x" }, "junk", { ...m, id: "dup-1", date: "2026-99-99" }, m]);
  store.set("scores", { not: "a list" });
  store.set("vocab", [v, { ja: "駅", en: "x" }]);
  store.set("deletedMistakes", "none");
  store.set("settings", "bad");
  const rawMistakes = store.getUnguarded("mistakes");
  const report = sanitizeStore(store);
  const by = Object.fromEntries(report.map((r) => [r.key, r]));
  assert.equal(by.mistakes.kept, 1);
  assert.equal(by.mistakes.dropped, 4, "three unusable records plus the duplicate");
  assert.equal(by.scores.kept, 0);
  assert.equal(by.vocab.dropped, 1);
  assert.equal(by.deletedMistakes.dropped, 1);
  assert.equal(by.settings.dropped, 1);
  assert.ok(report.every((r) => r.quarantined));
  assert.deepEqual(store.getUnguarded("quarantine:mistakes").value, rawMistakes, "nothing is lost: the original is kept aside");
  assert.deepEqual(store.getUnguarded("quarantine:scores").value, { not: "a list" });
  assert.deepEqual(store.getUnguarded("mistakes").map((x) => x.id), [m.id], "and the live value is clean");
  assert.deepEqual(store.getUnguarded("scores"), []);
  assert.equal(store.getUnguarded("settings", "gone"), "gone");
  const banner = describeRepairs(report);
  assert.match(banner, /wrong shape and was repaired/);
  assert.match(banner, /4 of 5 mistakes couldn't be read/);
  assert.match(banner, /set aside in this browser \(not deleted\)/);
  assert.deepEqual(sanitizeStore(store), [], "a second boot finds nothing to repair");
  assert.ok(!exportBackup(store).includes("quarantine"), "quarantined data is not part of backups");
  assert.equal(describeRepairs([]), "");
});

test("clean data is left alone, and a record that only needed normalising is fixed without a banner", () => {
  const { m, s, v } = good();
  const store = createStore(memory());
  store.set("mistakes", [m]); store.set("scores", [s]); store.set("vocab", [v]);
  assert.deepEqual(sanitizeStore(store), []);
  assert.equal(store.getUnguarded("quarantine:mistakes", null), null);
  store.set("vocab", [{ ...v, due: "2026-99-99" }]);
  assert.deepEqual(sanitizeStore(store), [], "a bad due date is reset, not reported");
  assert.equal(store.get("vocab").length, 1, "the word is still there");
  assert.ok(isRealDate(store.get("vocab")[0].due));
});

test("if the quarantine copy can't be saved the banner says the original could not be set aside", () => {
  const backend = memory();
  const store = createStore(backend);
  store.set("scores", "junk");
  const real = backend.setItem;
  backend.setItem = (k, v) => { if (k.includes("quarantine")) throw Object.assign(new Error("full"), { name: "QuotaExceededError" }); return real(k, v); };
  const report = sanitizeStore(store);
  assert.equal(report[0].quarantined, false);
  assert.match(describeRepairs(report), /could not be set aside/);
  assert.deepEqual(store.get("scores"), []);
});

test("the app repairs stored data before the first view is built, and shows the banner", () => {
  const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
  const boot = app.slice(app.indexOf("async function boot"));
  assert.ok(boot.indexOf("sanitizeStore(store)") > -1 && boot.indexOf("sanitizeStore(store)") < boot.indexOf("render()"));
  assert.match(boot, /S\.storageWarning = describeRepairs\(repairs\)/);
});
