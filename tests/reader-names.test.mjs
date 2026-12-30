// Name-context deferral (src/reader.js + src/names.js), against the REAL reading index. A kanji run right before
// さん / さま / 様 is probably a name, so the common-noun reading must not be shown: it defers to the model ("?")
// unless the run is a verified surname or ends in an ordinary noun / title (the two whitelists).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadReadingIndex, unloadReadingIndex, readText } from "../src/reader.js";
import { VERIFIED_NAMES, NAME_CONTEXT_NOUNS } from "../src/names.js";

before(() => loadReadingIndex(JSON.parse(readFileSync(new URL("../assets/readings.json", import.meta.url), "utf8"))));
after(() => unloadReadingIndex());

const show = (t, o) => readText(t, o).segments.map((s) => (s.r ? `${s.t}[${s.r}]` : s.t)).join(" ");
const unread = (t, surface) => {
  const segs = readText(t).segments;
  const hit = segs.filter((s) => surface.includes(s.t) && /[\u4e00-\u9fff]/.test(s.t));
  return hit.length > 0 && hit.every((s) => !s.r);
};

test("regression: 四月一日さん must not read しがつついたち, 御手洗さん must not read おてあらい", () => {
  assert.ok(unread("四月一日さん", "四月一日"), show("四月一日さん"));
  assert.ok(unread("御手洗さん", "御手洗"), show("御手洗さん"));
  for (const t of ["四月一日さんを会議で会いました。", "四月一日様", "御手洗様", "御手洗さまは来ました。"]) {
    assert.doesNotMatch(show(t), /しがつ|ついたち|おてあらい/, t);
    assert.ok(readText(t).deferred > 0, t);
  }
});

test("the same words keep their dictionary readings outside name context", () => {
  assert.equal(show("四月一日"), "四月[しがつ] 一日[ついたち]");
  assert.equal(show("御手洗に行く"), "御手洗[おてあらい] に 行[い] く");
  assert.equal(show("四月一日の会議"), "四月[しがつ] 一日[ついたち] の 会議[かいぎ]");
});

test("other unverified or unlisted names before さん/様 defer, with no reading shown", () => {
  for (const t of ["小鳥遊さん", "東海林さん", "十六夜さん", "新井さん", "中島様"]) {
    assert.ok(readText(t).deferred > 0, t);
    assert.ok(readText(t).segments.every((s) => !s.r), `${t} -> ${show(t)}`);
  }
});

test("verified surnames before さん/様 are read, and the name reading beats the common-noun one", () => {
  assert.equal(show("山本さん"), "山本[やまもと] さん");
  assert.equal(show("山口様"), "山口[やまぐち] 様");
  assert.equal(show("林さん"), "林[はやし] さん");
  assert.equal(show("田中さんは今いません。"), "田中[たなか] さんは 今[いま] いません。");
  assert.equal(show("伊藤様"), "伊藤[いとう] 様");
  assert.equal(show("上田さん"), "上田[うえだ] さん", "the dictionary says じょうでん");
  for (const [n, r] of Object.entries(VERIFIED_NAMES)) assert.equal(show(`${n}さん`), `${n}[${r}] さん`, n);
});

test("ordinary nouns and titles before さん keep their readings", () => {
  for (const [t, r] of [["部長さん", "部長[ぶちょう] さん"], ["お客さん", "お 客[きゃく] さん"], ["皆さん", "皆[みな] さん"], ["奥さん", "奥[おく] さん"],
    ["店員さん", "店員[てんいん] さん"], ["運転手さん", "運転手[うんてんしゅ] さん"], ["大家さん", "大家[おおや] さん"], ["お客様", "お 客様[きゃくさま]"], ["神様", "神様[かみさま]"]]) {
    assert.equal(show(t), r, t);
  }
  for (const n of NAME_CONTEXT_NOUNS) assert.equal(readText(`${n}さん`).deferred, 0, `${n}さん should read`);
});

test("the whitelists are deliberate: no entry is both a title and a surname, and surnames are kanji only", () => {
  for (const n of Object.keys(VERIFIED_NAMES)) {
    assert.ok(!NAME_CONTEXT_NOUNS.has(n), n);
    assert.match(n, /^[\u4e00-\u9fff々]+$/, n);
  }
});

test("a compound title after an unverified name defers the whole run; the title alone still reads", () => {
  for (const t of ["営業部長さん", "田中部長さん"]) {
    assert.ok(readText(t).deferred > 0, t);
    assert.ok(readText(t).segments.every((s) => !s.r), `${t} -> ${show(t)}`);
  }
  assert.equal(show("部長さん"), "部長[ぶちょう] さん");
});

test("only the honorific triggers it: さんぽ / さんざん / さまざま and 長さ are not name context", () => {
  assert.equal(show("散歩"), "散歩[さんぽ]");
  assert.equal(show("この川の長さまで"), "この 川[かわ] の 長[なが] さまで", "長さ is still a word before まで");
  assert.equal(show("御手洗さんぽ"), show("御手洗さんぽ", { nameContext: false }), "さんぽ is not the honorific");
  assert.equal(show("会議の資料さんざん"), show("会議の資料さんざん", { nameContext: false }));
});

test("the rule can be switched off for measurement (readText option)", () => {
  assert.equal(show("御手洗さん", { nameContext: false }), "御手洗[おてあらい] さん");
  assert.equal(show("四月一日さん", { nameContext: false }), "四月[しがつ] 一日[ついたち] さん");
});

test("measured on the reader sentence set: the rule costs few deferrals and the whitelist wins most back", async () => {
  const { execFileSync } = await import("node:child_process");
  const out = execFileSync(process.execPath, [new URL("../scripts/measure-name-deferral.mjs", import.meta.url).pathname], { encoding: "utf8" });
  const m = out.match(/of which \+(\d+) newly deferred .* and -(\d+) newly read/);
  assert.ok(m, out);
  assert.ok(Number(m[1]) <= 8, `unexpected deferral cost: +${m[1]}`);
  assert.ok(Number(m[2]) >= Number(m[1]), "the whitelist should offset the added deferrals on this set");
});
