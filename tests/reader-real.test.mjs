// Regression tests against the REAL reading index (assets/readings.json), not a hand-made fixture. Each case decides
// explicitly whether the reader should READ the word or DEFER it (leave it unread so the model is asked). A deferral
// listed here is a deliberate choice: if the reader ever starts reading one, this test must be changed on purpose.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadReadingIndex, unloadReadingIndex, readText } from "../src/reader.js";
import { counterMatch, parseNum } from "../src/counters.js";

before(() => loadReadingIndex(JSON.parse(readFileSync(new URL("../assets/readings.json", import.meta.url), "utf8"))));
after(() => unloadReadingIndex());

const show = (t) => readText(t).segments.map((s) => (s.r ? `${s.t}[${s.r}]` : s.t)).join(" ");
const deferred = (t) => readText(t).deferred;

// ---- 4.1 numeral grammar: malformed numerals defer ----------------------------------------------

test("numeral grammar: well-formed numerals parse, malformed ones are null", () => {
  for (const [s, n] of [["三", 3], ["十", 10], ["十五", 15], ["二十", 20], ["三百六十五", 365], ["千", 1000], ["二千", 2000], ["九千九百九十九", 9999], ["一万", 10000], ["一万五千", 15000], ["三十万", 300000]]) {
    assert.equal(parseNum(s), n, s);
  }
  for (const s of ["一一", "十十", "二三", "一二三", "二〇二四", "一十", "一百", "一千", "万", "百十百", "十百", "五五十"]) assert.equal(parseNum(s), null, s);
});

test("malformed numeral + counter is deferred (no confident reading), well-formed is read", () => {
  for (const t of ["一一本", "十十本", "二三本", "一二三本", "万円", "二〇二四年", "一十円"]) {
    const out = readText(t);
    assert.ok(out.deferred > 0, `${t} should defer, got ${show(t)}`);
    assert.ok(out.segments.every((s) => !s.r), `${t} should have no reading, got ${show(t)}`);
  }
  assert.equal(counterMatch("一一本").ambiguous, true);
  assert.equal(counterMatch("一一本").reading, null);
  assert.equal(show("三十分"), "三十分[さんじゅっぷん]");
  assert.equal(show("三百六十五日"), "三百六十五日[さんびゃくろくじゅうごにち]");
  assert.equal(show("一万五千円"), "一万五千円[いちまんごせんえん]");
  assert.equal(show("二本"), "二本[にほん]");
});

// ---- 4.1 日間 is a duration, 日 is a date -------------------------------------------------------------

test("日間 (duration) vs 日 (calendar): 一日間 is いちにちかん, not ついたちかん", () => {
  assert.equal(show("一日間"), "一日間[いちにちかん]");
  assert.equal(show("二日間"), "二日間[ふつかかん]");
  assert.equal(show("十日間"), "十日間[とおかかん]");
  assert.equal(show("二十日間"), "二十日間[はつかかん]");
  assert.equal(show("三十日間"), "三十日間[さんじゅうにちかん]");
  assert.equal(show("何日間"), "何日間[なんにちかん]");
  // the calendar date keeps its own reading when the context says it is a date
  assert.equal(show("四月一日"), "四月[しがつ] 一日[ついたち]", "month + 一日 is the 1st");
});

test("calendar vs duration: month and week forms", () => {
  assert.equal(show("一週間"), "一週間[いっしゅうかん]");
  assert.equal(show("三か月"), "三[さん] か 月[げつ]", "さんかげつ, split around the kana か");
  assert.equal(show("三月"), "三月[さんがつ]");
});

// ---- 4.1 the cases the batch names: decide read vs defer --------------------------------------------

test("お客様: READ (the dictionary lists it with the kana honorific)", () => {
  assert.equal(show("お客様"), "お 客様[きゃくさま]");
  assert.equal(deferred("お客様が来ます。"), 0);
  assert.equal(show("お願いします"), "お 願[ねが] いします");
});

test("三十分間: READ (分間 is a counter of its own)", () => {
  assert.equal(show("三十分間"), "三十分間[さんじゅっぷんかん]");
  assert.equal(show("一分間"), "一分間[いっぷんかん]");
  assert.equal(show("五分間"), "五分間[ごふんかん]");
  assert.equal(show("十分間"), "十分間[じゅっぷんかん]", "十分間 is a duration, never 'enough'");
  assert.equal(show("何分間"), "何分間[なんぷんかん]");
});

test("前: READ as まえ only in the whitelisted contexts, otherwise DEFER", () => {
  // whitelist: after の or a kana verb ending, before a particle or the end
  for (const [t, r] of [["会議の前に", "会議[かいぎ] の 前[まえ] に"], ["食べる前に", "食[た] べる 前[まえ] に"], ["出発する前に", "出発[しゅっぱつ] する 前[まえ] に"], ["今日の前", "今日[きょう] の 前[まえ]"]]) {
    assert.equal(show(t), r, t);
  }
  // not whitelisted: suffix ぜん after a kanji, prefix before a kanji, bare 前, 前の
  for (const t of ["契約前に", "前社長", "前に", "前の会議", "三日前に"]) assert.ok(deferred(t) > 0, `${t} stays deferred, got ${show(t)}`);
  // other words containing 前 are unaffected
  assert.equal(show("午前"), "午前[ごぜん]");
});

test("私 and 家: DEFER on purpose (わたし/わたくし and いえ/うち are a choice of register, not decidable from text)", () => {
  for (const t of ["私は", "私は忙しいです", "家で", "家に"]) assert.ok(deferred(t) > 0, `${t} stays deferred, got ${show(t)}`);
  assert.ok(readText("私は").segments.every((s) => !s.r));
});
