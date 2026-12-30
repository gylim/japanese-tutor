// Builds assets/readings.json, the compact reading index used by src/reader.js.
//
//   node scripts/build-reading-index.mjs path/to/jmdict-eng-<version>.json
//
// Input: the "jmdict-eng" JSON from https://github.com/scriptin/jmdict-simplified/releases (a re-packaging of
// JMdict). JMdict is the property of the Electronic Dictionary Research and Development Group and is used under
// CC BY-SA 4.0; the generated file is a derivative and carries the same licence (see assets/JMDICT-LICENSE.txt).
//
// Output (one JSON file): { v, source, license, words: { "<kanji form>": "<entry>/<entry>..." } }
//   entry = reading[~tag,tag,...]    tags: a = another common reading is a close second (ask the model),
//   i = interjection/expression only, k<n> = rank score, and JMdict verb/adjective classes (v1, v5k, adj-i, vk...)
// Ranking ("commonality bias") is baked in here, so the browser only does look-ups:
//   +4 common kanji form, +2 common kana form, -3 rarely-used forms, -3 entries that are only prefix/suffix/counter.
import fs from "node:fs";
import path from "node:path";

const input = process.argv[2];
if (!input) {
  console.error("usage: node scripts/build-reading-index.mjs path/to/jmdict-eng.json");
  process.exit(1);
}
const out = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "assets", "readings.json");
const jm = JSON.parse(fs.readFileSync(input, "utf8"));

const KANJI = /[\u4e00-\u9fff々〆]/;
const AFFIX = new Set(["pref", "suf", "n-pref", "n-suf", "ctr"]);
const CLASSES = new Set(["v1", "v1-s", "v5u", "v5u-s", "v5k", "v5k-s", "v5g", "v5s", "v5t", "v5n", "v5b", "v5m", "v5r", "v5r-i", "v5aru", "vk", "adj-i"]);
const kata2hira = (s) => s.replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

const index = new Map();
for (const w of jm.words) {
  const sensePos = w.sense.map((s) => s.partOfSpeech);
  const classes = new Set(sensePos.flat().filter((p) => CLASSES.has(p)));
  const affixOnly = sensePos.every((ps) => ps.length && ps.every((p) => AFFIX.has(p)));
  const intExpOnly = sensePos.every((ps) => ps.length && ps.every((p) => p === "int" || p === "exp"));
  for (const k of w.kanji ?? []) {
    if (!KANJI.test(k.text) || (k.tags ?? []).some((t) => t === "iK" || t === "sK")) continue;
    let best = null;
    for (const r of w.kana) {
      if ((r.tags ?? []).some((t) => t === "sk" || t === "ik")) continue;
      const ap = r.appliesToKanji ?? ["*"];
      if (!ap.includes("*") && !ap.includes(k.text)) continue;
      let score = (k.common ? 4 : 0) + (r.common ? 2 : 0);
      if ((k.tags ?? []).some((t) => t === "rK" || t === "oK")) score -= 3;
      if ((r.tags ?? []).some((t) => t === "rk" || t === "ok")) score -= 2;
      if (!best || score > best.score) best = { reading: kata2hira(r.text), score };
    }
    if (!best) continue;
    const key = best.score + (affixOnly ? -3 : 0);
    const e = { reading: best.reading, key, classes: [...classes], intExpOnly };
    (index.get(k.text) ?? index.set(k.text, []).get(k.text)).push(e);
  }
}

const words = {};
let entries = 0;
for (const [text, list] of index) {
  list.sort((a, b) => b.key - a.key);
  const kept = [];
  const seen = new Set();
  for (const e of list) {
    const sig = e.reading + "|" + e.classes.join(",");
    if (seen.has(sig) || kept.length >= 4) continue;
    seen.add(sig);
    kept.push(e);
  }
  const other = list.find((e) => e.reading !== list[0].reading);
  const ambiguous = !!other && list[0].key - other.key < 1.0;
  words[text] = kept
    .map((e, i) => {
      const tags = [];
      if (i === 0 && ambiguous) tags.push("a");
      if (e.intExpOnly) tags.push("i");
      if (e.classes.length) tags.push(`k${e.key}`, ...e.classes);
      return tags.length ? `${e.reading}~${tags.join(",")}` : e.reading;
    })
    .join("/");
  entries += kept.length;
}

const payload = {
  v: 1,
  source: `JMdict ${jm.dictDate ?? ""} via jmdict-simplified ${jm.version ?? ""}`.trim(),
  license: "CC BY-SA 4.0 (EDRDG JMdict). See assets/JMDICT-LICENSE.txt.",
  words,
};
fs.writeFileSync(out, JSON.stringify(payload));
const size = fs.statSync(out).size;
console.log(`wrote ${out}: ${Object.keys(words).length} keys, ${entries} entries, ${(size / 1e6).toFixed(1)} MB`);
