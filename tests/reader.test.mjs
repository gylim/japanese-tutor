import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { loadReadingIndex, unloadReadingIndex, readText, alignReading, isReady, fetchReadingIndex } from "../src/reader.js";

// A tiny hand-made index in the same format as assets/readings.json (see scripts/build-reading-index.mjs).
const FIXTURE = {
  v: 1,
  source: "test",
  words: {
    会議: "かいぎ", 資料: "しりょう", 今日: "きょう", 今日は: "こんにちは~i",
    食べる: "たべる~k6,v1", 行く: "いく~k6,v5k-s", 行う: "おこなう~k5,v5u", 待つ: "まつ~k6,v5t",
    御客様: "おきゃくさま", 客: "きゃく", 様: "さま", 御越し: "おこし", 越し: "ごし",
    前: "まえ~a/ぜん", 田: "た", 中: "なか", 長: "ちょう", 中部: "ちゅうぶ", 打ち合わせ: "うちあわせ", 部長: "ぶちょう",
  },
};
beforeEach(() => loadReadingIndex(FIXTURE));
after(() => unloadReadingIndex());

const read = (t) => readText(t).segments.map((s) => (s.r ? `${s.t}[${s.r}]` : s.t)).join("");

test("not ready until an index is loaded; readText returns null", () => {
  unloadReadingIndex();
  assert.equal(isReady(), false);
  assert.equal(readText("会議"), null);
});

test("rejects data that isn't a reading index", () => {
  assert.throws(() => loadReadingIndex({ v: 2, words: {} }));
  assert.throws(() => loadReadingIndex(null));
  assert.throws(() => loadReadingIndex({ v: 1 }));
});

test("known words get readings, kana and punctuation pass through", () => {
  assert.equal(read("資料を会議で。"), "資料[しりょう]を会議[かいぎ]で。");
  const out = readText("資料を会議で。");
  assert.equal(out.known, 2);
  assert.equal(out.deferred, 0);
});

test("okurigana is split off: 食べました reads 食=た and leaves べました plain", () => {
  assert.equal(read("食べました"), "食[た]べました");
  assert.deepEqual(readText("食べました").segments, [{ t: "食", r: "た" }, { t: "べました", r: null }]);
});

test("the more common verb wins when two bases fit (行った is 行く, not 行う)", () => {
  assert.equal(read("行った"), "行[い]った");
});

test("a greeting ending in a particle loses to the shorter word (今日は = きょう + は)", () => {
  assert.equal(read("今日は"), "今日[きょう]は");
});

test("an honorific お/ご prefix in kana uses the 御… entry", () => {
  assert.equal(read("お客様"), "お客様[きゃくさま]");
  assert.equal(read("お越し"), "お越[こ]し");
});

test("counters: number + counter reads as one unit, with sound changes", () => {
  assert.equal(read("三十分です"), "三十分[さんじゅっぷん]です");
  assert.equal(read("一本"), "一本[いっぽん]");
  assert.equal(read("二人"), "二人[ふたり]");
});

test("ambiguous words are left unread for the model, not guessed", () => {
  const out = readText("前に");
  assert.deepEqual(out.segments, [{ t: "前", r: null }, { t: "に", r: null }]);
  assert.equal(out.deferred, 1);
  // 十分 can be じゅうぶん or じゅっぷん depending on context
  assert.equal(readText("十分です").deferred, 1);
});

test("a kanji run that breaks into pieces (a name?) is left unread", () => {
  const out = readText("田中部長");
  assert.equal(out.known, 0);
  assert.ok(out.deferred >= 1);
  assert.ok(out.segments.every((s) => s.r === null));
});

test("kanji with no dictionary entry are left unread", () => {
  const out = readText("鬱");
  assert.deepEqual(out.segments, [{ t: "鬱", r: null }]);
});

test("alignReading puts each reading on its own kanji and falls back to one segment", () => {
  assert.deepEqual(alignReading("打ち合わせ", "うちあわせ"), [
    { t: "打", r: "う" }, { t: "ち", r: null }, { t: "合", r: "あ" }, { t: "わせ", r: null },
  ]);
  assert.deepEqual(alignReading("食べる", "ぜんぜん"), [{ t: "食べる", r: "ぜんぜん" }]); // kana don't line up
});

test("fetchReadingIndex installs the index, and returns null (reader off) on any failure", async () => {
  unloadReadingIndex();
  const ok = await fetchReadingIndex("x", async () => ({ ok: true, json: async () => FIXTURE }));
  assert.equal(ok.words, Object.keys(FIXTURE.words).length);
  assert.equal(isReady(), true);
  unloadReadingIndex();
  assert.equal(await fetchReadingIndex("x", async () => ({ ok: false })), null);
  assert.equal(await fetchReadingIndex("x", async () => { throw new Error("offline"); }), null);
  assert.equal(await fetchReadingIndex("x", async () => ({ ok: true, json: async () => ({ v: 9 }) })), null);
  assert.equal(isReady(), false);
});
