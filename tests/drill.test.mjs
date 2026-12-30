import { test } from "node:test";
import assert from "node:assert/strict";
import { gradeAnswer, normalizeAnswer, readingOf } from "../src/drill.js";
import { makeMistakeRecord, validateMistakeRecord, dueMistakes, gradeMistake, DRILL_LEARNED_BOX, exportBackup, importBackup, createStore } from "../src/storage.js";

const seg = (t, r = null) => ({ t, r });
const original = [seg("私", "わたし"), seg("が"), seg("行", "い"), seg("きます。")];
const correction = [seg("私", "わたし"), seg("は"), seg("行", "い"), seg("きます。")];
const grade = (answer, extra = {}) => gradeAnswer({ answer, correction, original, ...extra });

test("exact answers are correct; spaces, width and punctuation don't matter", () => {
  assert.deepEqual(grade("私は行きます。"), { verdict: "correct", mode: "exact", similarity: 1 });
  assert.equal(grade("  私は 行きます ").verdict, "correct");
  assert.equal(grade("私は行きます").verdict, "correct"); // no 。
  assert.equal(normalizeAnswer("ＡＢＣ　１２３、。"), "ABC123");
});

test("an all-kana answer is accepted when it matches the stored reading", () => {
  const r = grade("わたしはいきます。");
  assert.equal(r.verdict, "correct");
  assert.equal(r.mode, "reading");
  assert.equal(grade("ワタシハイキマス").verdict, "correct"); // katakana folds to hiragana
  assert.equal(readingOf(correction), "わたしはいきます");
});

test("a kanji answer written differently is accepted by reading only if every kanji could be read", () => {
  const readFn = (t) => ({ segments: t === "私はいきます" ? [seg("私", "わたし"), seg("はいきます")] : [seg(t)], deferred: 0 });
  assert.equal(gradeAnswer({ answer: "私はいきます", correction, original, readFn }).verdict, "correct");
  const unsure = () => ({ segments: [seg("私", null)], deferred: 1 });
  assert.notEqual(gradeAnswer({ answer: "私わ行きます", correction, original, readFn: unsure }).verdict, "correct");
  assert.notEqual(gradeAnswer({ answer: "私わ行きます", correction, original, readFn: null }).verdict, "correct");
});

test("repeating the original mistake is reported as unchanged, not as a near miss", () => {
  assert.equal(grade("私が行きます。").verdict, "unchanged");
  assert.equal(grade("わたしがいきます").verdict, "unchanged");
});

test("close and wrong are separated by similarity, and 'close' is where an override is most likely", () => {
  const close = grade("私は行きましたか");
  assert.ok(["close", "wrong"].includes(close.verdict));
  assert.equal(grade("私はよく学校へ行きます").verdict, "wrong");
  const typo = gradeAnswer({ answer: "私は行ききます", correction: [seg("私は行きます")], original: [seg("私が行きます")] });
  assert.equal(typo.verdict, "close");
  assert.ok(typo.similarity >= 0.8 && typo.similarity < 1);
});

test("an empty answer is flagged, not graded", () => {
  assert.equal(grade("   ").verdict, "empty");
  assert.equal(grade("。").verdict, "empty");
});

// ---- scheduling and storage -----------------------------------------------------------------

const rec = (over = {}, now = new Date("2026-12-10T10:00:00")) =>
  makeMistakeRecord({ scenario: { id: "s", title_en: "S" }, mode: "scenario", original, correction, explanation: [seg("Use は.")], ...over }, now);

test("new records have no drill state and are due; drill state survives validation", () => {
  const r = rec();
  assert.equal(r.drill, null);
  assert.equal(dueMistakes([r], new Date("2026-12-10")).length, 1);
  const graded = gradeMistake([r], r.id, true, {}, new Date("2026-12-10T12:00:00"))[0];
  assert.deepEqual(validateMistakeRecord(JSON.parse(JSON.stringify(graded))), graded);
  const junk = validateMistakeRecord({ ...graded, drill: { box: 99, due: "tomorrow", right: -4, wrong: "x", overrides: 1.9, last: "later" } });
  assert.deepEqual(junk.drill, { box: 5, due: junk.drill.due, right: 0, wrong: 0, overrides: 1, last: null, hints: 0, retry: false });
  assert.match(junk.drill.due, /^\d{4}-\d{2}-\d{2}$/);
});

test("right answers climb the boxes, push the due date out, and mark it learned at the threshold", () => {
  let list = [rec()];
  const id = list[0].id;
  list = gradeMistake(list, id, true, {}, new Date("2026-12-10T09:00:00"));
  assert.equal(list[0].drill.box, 1);
  assert.equal(list[0].drill.due, "2026-12-11");
  assert.equal(list[0].learned, false);
  assert.equal(dueMistakes(list, new Date("2026-12-10T20:00:00")).length, 0);
  assert.equal(dueMistakes(list, new Date("2026-12-11T08:00:00")).length, 1);
  list = gradeMistake(list, id, true, {}, new Date("2026-12-11T09:00:00"));
  list = gradeMistake(list, id, true, {}, new Date("2026-12-13T09:00:00"));
  assert.equal(list[0].drill.box, DRILL_LEARNED_BOX);
  assert.equal(list[0].learned, true);
  assert.equal(list[0].drill.right, 3);
  assert.equal(dueMistakes(list, new Date("2027-01-30")).length, 0); // learned ones never come up
});

test("a wrong answer resets the box, is due again today, and re-opens a learned mistake", () => {
  let list = [{ ...rec(), learned: true }];
  list = gradeMistake(list, list[0].id, false, {}, new Date("2026-12-10T09:00:00"));
  assert.equal(list[0].learned, false);
  assert.equal(list[0].drill.box, 0);
  assert.equal(list[0].drill.due, "2026-12-10");
  assert.equal(list[0].drill.wrong, 1);
  assert.equal(dueMistakes(list, new Date("2026-12-10T23:00:00")).length, 1);
});

test("manual overrides are counted, and a right answer never un-learns a mistake", () => {
  let list = [{ ...rec(), learned: true }];
  list = gradeMistake(list, list[0].id, true, { overridden: true }, new Date("2026-12-10"));
  assert.equal(list[0].drill.overrides, 1);
  assert.equal(list[0].learned, true);
  assert.equal(gradeMistake(list, "other", true)[0], list[0]); // unknown id: nothing changes
});

test("grading bumps updatedAt", () => {
  const a = rec();
  const later = gradeMistake([a], a.id, false, {}, new Date("2026-12-12T09:00:00"))[0];
  assert.ok(later.updatedAt > a.updatedAt);
  assert.equal(later.drill.box, 0);
});

test("drill progress travels in backups", () => {
  const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
  const s = createStore(memory());
  const a = rec();
  s.set("mistakes", gradeMistake([a], a.id, true, { overridden: true }, new Date("2026-12-11")));
  const t = createStore(memory());
  importBackup(t, exportBackup(s));
  assert.equal(t.get("mistakes")[0].drill.overrides, 1);
});
