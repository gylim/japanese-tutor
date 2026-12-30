// h-row counters (本 杯 匹 分): the sound before the counter picks the form.
//   after ん (三, 千, 万)  -> voiced b:  さんぼん, せんぼん, いちまんぼん   (分: ぷん)
//   after じゅう/ひゃく, and for 1 6 8 -> geminate p: じゅっぽん, ひゃっぽん, いっぽん, ろっぷん
//   otherwise the plain h: にほん, ごはい
import { test } from "node:test";
import assert from "node:assert/strict";
import { counterMatch } from "../src/counters.js";

const r = (t) => counterMatch(t)?.reading;
const table = (rows) => { for (const [text, want] of rows) assert.equal(r(text), want, text); };

test("千 and 万 take the voiced form (the sound before the counter is ん), not p", () => {
  table([
    ["千本", "せんぼん"], ["二千本", "にせんぼん"], ["三千本", "さんぜんぼん"], ["四千本", "よんせんぼん"], ["八千本", "はっせんぼん"],
    ["一万本", "いちまんぼん"], ["三万本", "さんまんぼん"], ["十万本", "じゅうまんぼん"], ["一万五千本", "いちまんごせんぼん"], ["百万本", "ひゃくまんぼん"],
    ["千杯", "せんばい"], ["一万杯", "いちまんばい"], ["二千杯", "にせんばい"],
    ["千匹", "せんびき"], ["一万匹", "いちまんびき"], ["三千匹", "さんぜんびき"],
  ]);
});

test("分 after 千/万 is ぷん (its b form is also ぷん), never ふん", () => {
  table([["千分", "せんぷん"], ["一万分", "いちまんぷん"], ["三千分", "さんぜんぷん"]]);
});

test("after じゅう / ひゃく the h-row still geminates, including inside bigger numbers", () => {
  table([
    ["十本", "じゅっぽん"], ["二十本", "にじゅっぽん"], ["百本", "ひゃっぽん"], ["三百本", "さんびゃっぽん"], ["六百本", "ろっぴゃっぽん"], ["八百本", "はっぴゃっぽん"],
    ["千百本", "せんひゃっぽん"], ["千十本", "せんじゅっぽん"], ["一万十本", "いちまんじゅっぽん"], ["一万千本", "いちまんせんぼん"],
    ["十杯", "じゅっぱい"], ["百匹", "ひゃっぴき"], ["二十分", "にじゅっぷん"], ["百分", "ひゃっぷん"], ["三百分", "さんびゃっぷん"],
  ]);
});

test("single digits are unchanged: 1 6 8 geminate, 3 voices, the rest are plain h", () => {
  table([
    ["一本", "いっぽん"], ["二本", "にほん"], ["三本", "さんぼん"], ["四本", "よんほん"], ["五本", "ごほん"], ["六本", "ろっぽん"], ["七本", "ななほん"], ["八本", "はっぽん"], ["九本", "きゅうほん"],
    ["一杯", "いっぱい"], ["三杯", "さんばい"], ["五杯", "ごはい"], ["一匹", "いっぴき"], ["三匹", "さんびき"], ["二匹", "にひき"],
    ["一分", "いっぷん"], ["三分", "さんぷん"], ["四分", "よんぷん"], ["五分", "ごふん"],
  ]);
});

test("何 + h-row counter is unchanged, and numerals that aren't well formed still defer", () => {
  table([["何本", "なんぼん"], ["何杯", "なんばい"], ["何匹", "なんびき"], ["何分", "なんぷん"]]);
  for (const t of ["一千本", "万本", "千千本"]) assert.equal(counterMatch(t).reading, null, t);
});

test("ひゃく geminates only before k and h counters (the 百 fix this change needed): 百回 ひゃっかい but 百歳 ひゃくさい", () => {
  table([
    ["百回", "ひゃっかい"], ["三百回", "さんびゃっかい"], ["六百個", "ろっぴゃっこ"], ["百件", "ひゃっけん"],
    ["百歳", "ひゃくさい"], ["三百冊", "さんびゃくさつ"], ["百冊", "ひゃくさつ"], ["百点", "ひゃくてん"], ["百週", "ひゃくしゅう"],
    ["十歳", "じゅっさい"], ["十冊", "じゅっさつ"], ["十回", "じゅっかい"], ["二十点", "にじゅってん"],
  ]);
});
