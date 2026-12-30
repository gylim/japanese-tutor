// Local furigana: finds readings for kanji text from a compact JMdict index (assets/readings.json), with no model call.
// Longest-match word lookup + verb/adjective deinflection + number/counter rules + お/ご prefixes.
// Anything it is not sure about is returned unread (r: null) so the caller can ask the model: the model is the fallback.
//
// Data: JMdict (EDRDG), CC BY-SA 4.0, see assets/JMDICT-LICENSE.txt.
import { counterMatch } from "./counters.js";
import { VERIFIED_NAMES, NAME_CONTEXT_NOUNS, HONORIFIC_FOLLOW } from "./names.js";

const KANJI = /[㐀-䶿一-鿿豈-﫿々〆]/u;
const hasKanji = (s) => KANJI.test(s);
const kata2hira = (s) => s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
const MAX_LEN = 12;

let index = null; // Map<string, Entry[]>   Entry = { reading, key, classes:Set, intExp, ambiguous }
let meta = null;

export function isReady() {
  return index !== null;
}
export function readerInfo() {
  return meta;
}

function parseEntry(str, first) {
  const [reading, tagStr] = str.split("~");
  const e = { reading, key: 0, classes: new Set(), intExp: false, ambiguous: false };
  if (tagStr) {
    for (const t of tagStr.split(",")) {
      if (t === "a") e.ambiguous = first;
      else if (t === "i") e.intExp = true;
      else if (t[0] === "k" && /^k-?\d/.test(t)) e.key = Number(t.slice(1));
      else e.classes.add(t);
    }
  }
  return e;
}

/** Install an index from the parsed JSON of assets/readings.json. Throws if it isn't one. */
export function loadReadingIndex(data) {
  if (!data || data.v !== 1 || !data.words || typeof data.words !== "object") throw new Error("Bad reading index.");
  const map = new Map();
  for (const [text, value] of Object.entries(data.words)) {
    if (typeof value !== "string") continue;
    map.set(text, value.split("/").map((s, i) => parseEntry(s, i === 0)));
  }
  index = map;
  meta = { words: map.size, source: String(data.source ?? "") };
  return meta;
}

/** Fetch and install the index. Resolves to null (and leaves the reader off) if it can't be loaded. */
export async function fetchReadingIndex(url = "assets/readings.json", fetchFn = globalThis.fetch) {
  try {
    const res = await fetchFn(url, { credentials: "same-origin" });
    if (!res.ok) return null;
    return loadReadingIndex(await res.json());
  } catch {
    return null;
  }
}

let loading = null;
/**
 * Load the index once, however many callers ask (chat settings, Revision drills): concurrent calls share one fetch,
 * a loaded index is not fetched again, and a failed load is forgotten so the next call can retry. Resolves to the
 * index info, or null if it couldn't be loaded.
 */
export function ensureReadingIndex(url, fetchFn) {
  if (index) return Promise.resolve(meta);
  if (!loading) {
    loading = fetchReadingIndex(url, fetchFn).finally(() => { loading = null; });
  }
  return loading;
}

export function unloadReadingIndex() {
  index = null;
  meta = null;
}

// ---- deinflection ----------------------------------------------------------------------------------------
const ROWS = {
  う: ["い", "わ", "って", "った"], く: ["き", "か", "いて", "いた"], ぐ: ["ぎ", "が", "いで", "いだ"],
  す: ["し", "さ", "して", "した"], つ: ["ち", "た", "って", "った"], ぬ: ["に", "な", "んで", "んだ"],
  ぶ: ["び", "ば", "んで", "んだ"], む: ["み", "ま", "んで", "んだ"], る: ["り", "ら", "って", "った"],
};
const V5 = { v5u: "う", "v5u-s": "う", v5k: "く", "v5k-s": "く", v5g: "ぐ", v5s: "す", v5t: "つ", v5n: "ぬ", v5b: "ぶ", v5m: "む", v5r: "る", "v5r-i": "る", v5aru: "る" };
const RULES = [];
const rule = (suffix, baseEnd, cls) => RULES.push({ suffix, baseEnd, cls });
for (const x of ["ます", "ました", "ません", "ませんでした", "ない", "なかった", "なく", "なくて", "た", "て", "よう", "たい", "たくない", "られる", "られ", "させる", "させ", "れば", "ず", "ながら"]) rule(x, "る", ["v1", "v1-s"]);
for (const [cls, end] of Object.entries(V5)) {
  const [i, a, te, ta] = ROWS[end];
  const te_ = cls === "v5k-s" ? "って" : te;
  const ta_ = cls === "v5k-s" ? "った" : ta;
  for (const x of ["ます", "ました", "ません", "ませんでした", "たい", "ながら"]) rule(i + x, end, [cls]);
  rule(te_, end, [cls]);
  rule(ta_, end, [cls]);
  for (const x of ["ない", "なかった", "なく", "なくて", "れる", "せる"]) rule(a + x, end, [cls]);
  rule(i, end, [cls]);
}
for (const x of ["かった", "く", "くて", "くない", "くなかった", "ければ", "さ", "かったです"]) rule(x, "い", ["adj-i"]);

function deinflect(s, pre = "") {
  const out = [];
  for (const r of RULES) {
    if (s.length <= r.suffix.length || !s.endsWith(r.suffix)) continue;
    const stem = s.slice(0, s.length - r.suffix.length);
    if (!hasKanji(stem)) continue;
    const ents = index.get(pre + stem + r.baseEnd);
    if (!ents) continue;
    const e = ents.find((x) => r.cls.some((c) => x.classes.has(c)));
    if (!e || !e.reading.endsWith(r.baseEnd)) continue;
    out.push({ reading: e.reading.slice(0, e.reading.length - r.baseEnd.length) + s.slice(stem.length), score: e.key });
  }
  if (s[0] === "来" && s.length > 1) { // 来る is irregular: こ / き / く
    const t = s.slice(1);
    if (!hasKanji(t) && /^(ない|なかった|なく|られ|させ|ます|ました|ません|て|た|たい|よう|る|れば)/.test(t)) {
      out.push({ reading: (/^(な|られ|させ|よう)/.test(t) ? "こ" : /^(る|れば)/.test(t) ? "く" : "き") + t, score: 100 });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

// ---- segmentation ----------------------------------------------------------------------------------------

// Words whose close second reading can be settled from the characters around them. Each rule is deliberate and has
// examples in tests/reader-real.test.mjs; anything that doesn't match a rule stays unread (the model is asked).
//   前: まえ ("before / in front of") after の or a kana verb ending and before a particle (会議の前に, 食べる前に).
//       After a kanji it may be the suffix ぜん (契約前に), and before a kanji it is a prefix (前社長): left unread.
const CONTEXT = {
  前: (before, after) => /[のうくぐすつぬぶむる]$/.test(before) && /^(に|は|も|から|で|を|が|まで|、|。|$)/.test(after) ? "まえ" : null,
};
const HONORIFIC = /^[おご]/;

/** Word-level tokens: { s: surface, r: reading|null, flag: boolean }. r is null where nothing was found. */
function tokenize(text, nameContext = true) {
  const out = [];
  let i = 0;
  while (i < text.length) {
    if (!hasKanji(text[i])) {
      // Dictionary words that start with the kana honorific (お客様, お願い) are listed as such: try them before
      // treating お/ご as a bare particle character. Not after a kanji (that お would be okurigana).
      if (HONORIFIC.test(text[i]) && i + 1 < text.length && hasKanji(text[i + 1]) && !(i > 0 && hasKanji(text[i - 1]))) {
        let found = null;
        for (let L = Math.min(MAX_LEN, text.length - i); L >= 2 && !found; L--) {
          const e = index.get(text.slice(i, i + L));
          if (e && !e[0].intExp && e[0].reading.startsWith(text[i])) found = { len: L, r: e[0].reading, flag: e[0].ambiguous };
        }
        if (found) { out.push({ s: text.slice(i, i + found.len), r: found.r, flag: !!found.flag, word: true }); i += found.len; continue; }
      }
      out.push({ s: text[i], r: text[i], flag: false }); i++; continue;
    }
    let hit = null;
    const cm = counterMatch(text.slice(i), text.slice(0, i));
    const prev = i > 0 ? text[i - 1] : "";
    for (let L = Math.min(MAX_LEN, text.length - i); L >= 1 && !hit; L--) {
      if (cm && cm.len === L) { hit = { len: L, r: cm.reading, flag: !!cm.ambiguous }; break; }
      const s = text.slice(i, i + L);
      if (prev === "お" || prev === "ご") { // honorific prefix in kana: JMdict files these under 御…
        const dp = index.get("御" + s);
        if (dp && dp[0].reading.startsWith(prev)) { hit = { len: L, r: dp[0].reading.slice(1), flag: dp[0].ambiguous }; break; }
        const dip = deinflect(s, "御").filter((x) => x.reading.startsWith(prev));
        if (dip.length) { hit = { len: L, r: dip[0].reading.slice(1), flag: false }; break; }
      }
      // 長+さん is a title + honorific, not the noun 長さ (length) followed by ん; same for 〜さま (but not 強さまで).
      if (nameContext && L > 1 && s.endsWith("さ") && /^(ん|ま(?!で))/.test(text.slice(i + L))) continue;
      // 井+上さん (the word 上さん = かみさん, 'wife') is a surname + honorific: a word ending in さん glued to a kanji before it.
      if (nameContext && /(さん|さま)$/.test(s) && i > 0 && hasKanji(text[i - 1])) continue;
      const d = index.get(s);
      // An interjection/expression entry ending in a particle (今日は = こんにちは) loses to its shorter word.
      if (d && d[0].intExp && /[はがをにでともへ]$/.test(s) && index.has(s.slice(0, -1))) continue;
      if (d) {
        const ctx = d[0].ambiguous && CONTEXT[s]?.(text.slice(0, i).slice(-1), text.slice(i + L));
        hit = { len: L, r: ctx || d[0].reading, flag: ctx ? false : d[0].ambiguous, word: L > 1 };
        break;
      }
      const di = deinflect(s);
      if (di.length) hit = { len: L, r: di[0].reading, flag: di.length > 1 && di[1].reading !== di[0].reading && di[0].score - di[1].score < 1, word: true };
    }
    if (hit) { out.push({ s: text.slice(i, i + hit.len), r: hit.r, flag: !!hit.flag, word: hit.word }); i += hit.len; }
    else { out.push({ s: text[i], r: null, flag: true }); i++; }
  }
  // A run of kanji that falls apart into several pieces (田|中部|長) or into lone kanji is usually a name or an
  // unlisted compound, and the pieces' readings are unreliable (たちゅうぶちょう): don't trust any of it.
  const allKanji = (t) => [...t.s].every((c) => hasKanji(c));
  for (let k = 0; k < out.length; k++) {
    if (!allKanji(out[k])) continue;
    let e = k;
    while (e + 1 < out.length && allKanji(out[e + 1])) e++;
    const run = out.slice(k, e + 1);
    const chars = run.reduce((n, t) => n + t.s.length, 0);
    const lone = run.some((t) => t.s.length === 1 && !t.word);
    if (run.length >= 3 || (run.length === 2 && lone && chars >= 3) || (run.length >= 2 && run.every((t) => t.s.length === 1 && !t.word))) {
      for (const t of run) t.flag = true;
    }
    k = e;
  }
  if (nameContext) deferNames(out);
  return out;
}

// A kanji run right before さん / さま / 様 is probably a person's name, and the dictionary reading of a name's spelling
// is the common-noun one (御手洗 おてあらい, 四月一日 しがつついたち, 上田 じょうでん). So in that position the run is read only
// if it is a verified surname (VERIFIED_NAMES: that reading wins) or ends in an ordinary noun / title that takes さん
// (NAME_CONTEXT_NOUNS: 部長さん, お客さん). Anything else is deferred to the model.
function deferNames(out) {
  const allKanji = (t) => t.s.length > 0 && [...t.s].every((c) => hasKanji(c));
  for (let i = 1; i < out.length; i++) {
    const s = out[i].s;
    if (s !== "様" && s !== "さ" && s !== "ま") continue;
    const rest = out.slice(i, i + 3).map((t) => t.s).join("");
    const m = s === "様" ? rest.match(/^様/) : rest.match(/^(さん|さま)/);
    if (!m) continue;
    const after = rest.slice(2, 3);
    if (s !== "様" && /^[ぁ-ゟ]/.test(after) && !HONORIFIC_FOLLOW.test(after)) continue; // さんぽ, さまざま
    let j = i;
    while (j > 0 && allKanji(out[j - 1])) j--;
    const run = out.slice(j, i);
    if (!run.length) continue;
    const surface = run.map((t) => t.s).join("");
    const name = VERIFIED_NAMES[surface];
    if (name) { out.splice(j, run.length, { s: surface, r: name, flag: false, word: true }); i -= run.length - 1; continue; }
    if (NAME_CONTEXT_NOUNS.has(run[run.length - 1].s)) continue;
    for (const t of run) t.flag = true;
  }
}

/**
 * Split `surface` (kanji + okurigana) into furigana segments using its full `reading`
 * (食べました / たべました → 食=た, べました). Falls back to one segment when the kana don't line up.
 */
export function alignReading(surface, reading) {
  const runs = surface.match(/[㐀-䶿一-鿿豈-﫿々〆]+|[^㐀-䶿一-鿿豈-﫿々〆]+/gu) ?? [];
  const pattern = runs
    .map((r) => (hasKanji(r) ? "(.+?)" : kata2hira(r).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
    .join("");
  const m = new RegExp(`^${pattern}$`, "u").exec(reading);
  if (!m) return [{ t: surface, r: reading }];
  let g = 1;
  return runs.map((r) => (hasKanji(r) ? { t: r, r: m[g++] } : { t: r, r: null }));
}

const push = (segs, seg) => {
  const last = segs[segs.length - 1];
  if (last && last.r === null && seg.r === null && !hasKanji(last.t) && !hasKanji(seg.t)) last.t += seg.t;
  else segs.push(seg);
};

/**
 * Furigana segments for `text` ({t, r}), plus stats. Words the dictionary doesn't settle (rare, ambiguous, names,
 * unknown) come back as kanji runs with r: null so the caller can ask the model about just those.
 */
export function readText(text, { nameContext = true } = {}) {
  if (!index) return null;
  const segs = [];
  let known = 0;
  let deferred = 0;
  for (const tok of tokenize(String(text), nameContext)) {
    if (!hasKanji(tok.s)) { push(segs, { t: tok.s, r: null }); continue; }
    if (tok.r && !tok.flag) {
      known++;
      for (const s of alignReading(tok.s, tok.r)) push(segs, s);
    } else {
      deferred++;
      for (const m of tok.s.match(/[㐀-䶿一-鿿豈-﫿々〆]+|[^㐀-䶿一-鿿豈-﫿々〆]+/gu) ?? []) push(segs, { t: m, r: null });
    }
  }
  return { segments: segs, known, deferred };
}
