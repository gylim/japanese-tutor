import { test } from "node:test";
import assert from "node:assert/strict";
import {
  hasKanji, isValidReading, findMissing, normalizeSegments, parseMarkup, toMarkup, renderSegments, plainText,
} from "../src/furigana.js";

// Minimal fake DOM: enough to inspect what renderSegments builds.
function fakeDoc() {
  const node = (tag) => ({ tag, children: [], className: "", textContent: "", append(...c) { this.children.push(...c); } });
  return {
    createDocumentFragment: () => node("#frag"),
    createElement: (t) => node(t),
    createTextNode: (text) => ({ tag: "#text", text }),
  };
}

test("hasKanji detects kanji, iteration marks and ignores kana/latin", () => {
  assert.equal(hasKanji("食べます"), true);
  assert.equal(hasKanji("人々"), true);
  assert.equal(hasKanji("〆切"), true);
  assert.equal(hasKanji("たべます"), false);
  assert.equal(hasKanji("カタカナ ABC 123"), false);
});

test("isValidReading accepts kana only", () => {
  assert.equal(isValidReading("かいぎ"), true);
  assert.equal(isValidReading("コーヒー"), true);
  assert.equal(isValidReading("kaigi"), false);
  assert.equal(isValidReading("会議"), false);
  assert.equal(isValidReading(""), false);
  assert.equal(isValidReading(null), false);
});

test("findMissing flags kanji segments without a valid reading", () => {
  const segs = [
    { t: "会議", r: "かいぎ" },
    { t: "で", r: null },
    { t: "資料", r: null },
    { t: "確認", r: "kakunin" },
  ];
  const missing = findMissing([segs]);
  assert.deepEqual(missing.map((m) => m.t), ["資料", "確認"]);
});

test("normalizeSegments rejects malformed input and copies valid input", () => {
  assert.throws(() => normalizeSegments("text"));
  assert.throws(() => normalizeSegments([{ t: 1, r: null }]));
  assert.throws(() => normalizeSegments([null]));
  const out = normalizeSegments([{ t: "会議", r: "かいぎ", extra: "x" }]);
  assert.deepEqual(out, [{ t: "会議", r: "かいぎ" }]);
});

test("markup round-trips", () => {
  const segs = parseMarkup("お{客様|きゃくさま}との{雑談|ざつだん}です");
  assert.deepEqual(segs.map((s) => s.t), ["お", "客様", "との", "雑談", "です"]);
  assert.equal(toMarkup(segs), "お{客様|きゃくさま}との{雑談|ざつだん}です");
  assert.equal(plainText(segs), "お客様との雑談です");
});

test("renderSegments never emits kanji outside <ruby>, and flags missing readings visibly", () => {
  const doc = fakeDoc();
  const frag = renderSegments(doc, [
    { t: "会議", r: "かいぎ" },
    { t: "の", r: null },
    { t: "資料", r: null }, // missing reading
  ]);
  for (const c of frag.children) {
    if (c.tag === "#text") assert.equal(hasKanji(c.text), false, "bare kanji text node");
  }
  const rubies = frag.children.filter((c) => c.tag === "ruby");
  assert.equal(rubies.length, 2);
  const rt = (r) => r.children.find((c) => c.tag === "rt");
  assert.equal(rt(rubies[0]).textContent, "かいぎ");
  assert.equal(rt(rubies[1]).textContent, "?");
  assert.equal(rt(rubies[1]).className, "missing");
});

test("readings with spaces, katakana or half-width kana are tidied; garbage still counts as missing", async () => {
  const { usableReading, normalizeSegments, findMissing, renderSegments, describeCodePoints } = await import("../src/furigana.js");
  assert.equal(usableReading("お せ わ"), "おせわ");
  assert.equal(usableReading("オセワ"), "オセワ"); // katakana is already a valid reading
  assert.equal(usableReading("ｵｾﾜ"), "おせわ"); // half-width is tidied
  assert.equal(usableReading("sewa"), null);
  const segs = normalizeSegments([{ t: "世話", r: "せ　わ" }, { t: "御", r: "go" }]);
  assert.equal(segs[0].r, "せわ");
  assert.deepEqual(findMissing([segs]).map((m) => m.t), ["御"]);
  assert.equal(describeCodePoints("御"), "U+5FA1");
});

test("a sentence-sized segment is split so every kanji word is read separately (and nothing can't wrap)", async () => {
  const { normalizeSegments, looksLikeProse, findMissing } = await import("../src/furigana.js");
  const segs = normalizeSegments([{ t: 'replaced "この間" with "世界的な部品不足の理由に"', r: "?" }]);
  assert.ok(segs.length > 3);
  assert.equal(segs.map((s) => s.t).join(""), 'replaced "この間" with "世界的な部品不足の理由に"');
  assert.deepEqual(findMissing([segs]).map((m) => m.t), ["間", "世界的", "部品不足", "理由"]);
  assert.equal(looksLikeProse("担当"), false);
  assert.deepEqual(normalizeSegments([{ t: "担当", r: "たんとう" }]), [{ t: "担当", r: "たんとう" }]);
});
