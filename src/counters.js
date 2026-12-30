// Number + counter readings (三十分 → さんじゅっぷん, 一本 → いっぽん ...). Table-driven and written from scratch;
// no third-party code. counterMatch() returns the reading when a kanji numeral (or 何) is followed by a known counter.
// Returns the reading of a kanji numeral followed by a counter, or null when it is not one.
const DIG = { '〇':0,'一':1,'二':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9 };
const ONES = ['','いち','に','さん','よん','ご','ろく','なな','はち','きゅう'];
// Numeral grammar (strict, so malformed strings defer instead of getting a confident wrong reading):
//   small  = [千 with optional digit 二-九] [百 with optional digit 二-九] [十 with optional digit 二-九] [digit 一-九]
//            units appear at most once, in decreasing order; a lone digit is fine (三). 〇 is never accepted.
//   whole  = [small 万] [small]   (万 needs a numeral before it: 一万, 三十万; a bare 万 is not read)
// Rejected on purpose: 一一, 十十, 二三, 一二三 (digit runs), 二〇二四 (positional year digits), 一十 / 一百 / 一千
// (a leading 一 before a unit is rare and its reading varies: いっせん), and a bare 万.
const SMALL_RE = /^(?:([二三四五六七八九])?千)?(?:([二三四五六七八九])?百)?(?:([二三四五六七八九])?十)?([一二三四五六七八九])?$/;
function parseSmall(s) { // 1..9999, kanji, or null when it is not a well-formed numeral
  if (!s) return null;
  const m = SMALL_RE.exec(s);
  if (!m) return null;
  const [, th, h, t, u] = m;
  const unitAt = (ch) => s.includes(ch);
  const val = (d) => (d ? DIG[d] : 1);
  const total = (unitAt('千') ? val(th) * 1000 : 0) + (unitAt('百') ? val(h) * 100 : 0) + (unitAt('十') ? val(t) * 10 : 0) + (u ? DIG[u] : 0);
  return total > 0 ? total : null;
}
function parseNum(s) {
  const m = s.split('万');
  if (m.length > 2) return null;
  if (m.length === 1) return parseSmall(s);
  if (!m[0]) return null; // a bare 万 (万円, 数万円) is not a numeral on its own
  const hi = parseSmall(m[0]), lo = m[1] ? parseSmall(m[1]) : 0;
  if (hi === null || lo === null) return null;
  return hi * 10000 + lo;
}
// reading of n (<10000). opts.unit(u) overrides the ones digit; opts.gem turns a final じゅう/ひゃく into じゅっ/ひゃっ
function small(n, o = {}) {
  let r = '';
  const th = Math.floor(n / 1000), h = Math.floor(n / 100) % 10, t = Math.floor(n / 10) % 10, u = n % 10;
  if (th) r += th === 1 ? 'せん' : th === 3 ? 'さんぜん' : th === 8 ? 'はっせん' : ONES[th] + 'せん';
  if (h) r += h === 1 ? 'ひゃく' : h === 3 ? 'さんびゃく' : h === 6 ? 'ろっぴゃく' : h === 8 ? 'はっぴゃく' : ONES[h] + 'ひゃく';
  if (t) r += (t === 1 ? '' : ONES[t]) + 'じゅう';
  if (u) r += o.unit ? o.unit(u) : ONES[u];
  // じゅう geminates before any k/s/t/h counter (じゅっさい, じゅっぽん); ひゃく only before k and h (ひゃっかい, さんびゃっぽん)
  // but not s/t (ひゃくさい, ひゃくさつ, ひゃくてん), hence the separate flag.
  if (o.gem && !u) r = r.replace(/じゅう$/, 'じゅっ');
  if (o.gemHyaku && !u) r = r.replace(/([ひびぴ]ゃ)く$/, '$1っ');
  return r;
}
function full(n, o = {}) {
  if (n >= 10000) {
    const hi = Math.floor(n / 10000), lo = n % 10000;
    return small(hi, { unit: u => ONES[u] }).replace(/^$/, 'いち') + 'まん' + (lo ? small(lo, o) : '');
  }
  return small(n, o);
}
// "voicing" of the ones digit before a counter: yomi variants for 4/7/9
const YO = u => (u === 4 ? 'よ' : u === 7 ? 'しち' : u === 9 ? 'く' : ONES[u]);       // じ, ねん, がつ-like
const YON = u => (u === 4 ? 'よん' : u === 7 ? 'なな' : u === 9 ? 'きゅう' : ONES[u]);  // 本, 回 ...

// classes: which ones digits geminate / take p / b forms
function geminating(base, voiced3, gemDigits = [1, 6, 8]) { // k/s/t-row counters: いっさつ, ろっかい, はっさい, じゅっさい
  return n => {
    const u = n % 10;
    if (u === 0) return full(n, { gem: true, gemHyaku: /^[かこけ]/.test(base) }) + base;
    if (gemDigits.includes(u)) return full(n, { unit: x => x === 1 ? 'いっ' : x === 6 ? 'ろっ' : x === 8 ? 'はっ' : ONES[x] }) + base;
    if (u === 3 && voiced3) return full(n, { unit: () => 'さん' }) + voiced3;
    return full(n, { unit: YON }) + base;
  };
}
function hrow(p, b, p4 = false) { // h-row counters: 本 (ほん/ぽん/ぼん), 杯 (はい/ぱい/ばい), 匹 (ひき/ぴき/びき), 分 (ふん/ぷん)
  return n => {
    const u = n % 10, tail = (kind) => kind === 'p' ? p : kind === 'b' ? b : null;
    if (u === 0) {
      // The sound before the counter decides it: after ん (…せん, …まん) the h-row voices to b (せんぼん, いちまんぼん);
      // after じゅう / ひゃく it geminates to p (じゅっぽん, ひゃっぽん).
      if (n % 1000 === 0) return full(n, {}) + b;
      return full(n, { gem: true, gemHyaku: true }) + p;
    }
    if (u === 1 || u === 6 || u === 8) return full(n, { unit: x => x === 1 ? 'いっ' : x === 6 ? 'ろっ' : 'はっ' }) + p;
    if (u === 3) return full(n, { unit: () => 'さん' }) + b;
    if (u === 4 && p4) return full(n, { unit: YON }) + p;
    return full(n, { unit: YON }) + (p.replace(/^[ぱぴぷぺぽ]/, c => 'はひふへほ'['ぱぴぷぺぽ'.indexOf(c)]));
  };
}
const H = { ぽん: 'ほん', ぱい: 'はい', ぴき: 'ひき', ぷん: 'ふん' };
const COUNTERS = {
  '本': hrow('ぽん', 'ぼん'), '杯': hrow('ぱい', 'ばい'), '匹': hrow('ぴき', 'びき'), '分': hrow('ぷん', 'ぷん', true),
  '冊': geminating('さつ'), '歳': n => n === 20 ? 'はたち' : geminating('さい')(n), '才': geminating('さい'),
  '回': geminating('かい'), '個': geminating('こ'), '階': geminating('かい', 'がい'), '件': geminating('けん', 'げん'), '軒': geminating('けん', 'げん'),
  '週': geminating('しゅう'), '点': geminating('てん', null, [1, 8]), '足': geminating('そく', 'ぞく', [1, 8]),
  '週間': geminating('しゅうかん'), 'か月': geminating('かげつ'), 'ヶ月': geminating('かげつ'), 'ケ月': geminating('かげつ'), 'カ月': geminating('かげつ'),
  '枚': n => full(n, { unit: YON }) + 'まい', '台': n => full(n, { unit: YON }) + 'だい', '度': n => full(n, { unit: YON }) + 'ど',
  '円': n => full(n, { unit: u => u === 4 ? 'よ' : ONES[u] }) + 'えん', '年': n => full(n, { unit: YO }) + 'ねん', '年間': n => full(n, { unit: YO }) + 'ねんかん',
  '時': n => n > 24 ? null : full(n, { unit: YO }) + 'じ', '時間': n => full(n, { unit: YO }) + 'じかん',
  '秒': n => full(n, { unit: YON }) + 'びょう', '号': n => full(n, { unit: YON }) + 'ごう', '倍': n => full(n, { unit: YON }) + 'ばい',
  // A duration: 一日間 is いちにちかん (not the calendar ついたち); 二日間 ふつかかん … 十日間 とおかかん are the same as the dates.
  '日間': n => (n === 1 ? 'いちにち' : DAYS[n] || full(n, { unit: YON }) + 'にち') + 'かん',
  '分間': n => COUNTERS['分'](n) + 'かん',
  '月': n => n >= 1 && n <= 12 ? full(n, { unit: u => u === 4 ? 'し' : YO(u) }) + 'がつ' : null,
  '人': n => n === 1 ? 'ひとり' : n === 2 ? 'ふたり' : full(n, { unit: u => u === 4 ? 'よ' : u === 7 ? 'しち' : ONES[u] }) + 'にん',
  '日': n => DAYS[n] || (n === 31 ? 'さんじゅういちにち' : full(n, { unit: u => u === 4 ? 'よっ' : ONES[u] }) + 'にち'),
};
const DAYS = {1:'ついたち',2:'ふつか',3:'みっか',4:'よっか',5:'いつか',6:'むいか',7:'なのか',8:'ようか',9:'ここのか',10:'とおか',14:'じゅうよっか',20:'はつか',24:'にじゅうよっか'};
// 何 + counter: behaves like "3" for voicing (なんぷん, なんぼん, なんがい); なん + plain for the rest
const NAN = {
  '分': 'なんぷん', '分間': 'なんぷんかん', '日間': 'なんにちかん', '本': 'なんぼん', '杯': 'なんばい', '匹': 'なんびき', '階': 'なんがい', '件': 'なんげん', '軒': 'なんげん', '足': 'なんぞく',
  '日': 'なんにち', '人': 'なんにん', '月': 'なんがつ', '時': 'なんじ', '時間': 'なんじかん', '年': 'なんねん', '歳': 'なんさい', '才': 'なんさい', '回': 'なんかい',
  '個': 'なんこ', '冊': 'なんさつ', '枚': 'なんまい', '台': 'なんだい', '円': 'なんえん', '週間': 'なんしゅうかん', '週': 'なんしゅう', '度': 'なんど', '号': 'なんごう',
};
const COUNTER_KEYS = Object.keys(COUNTERS).concat(Object.keys(NAN)).filter((v, i, a) => a.indexOf(v) === i).sort((a, b) => b.length - a.length);
const RE = new RegExp('^([〇一二三四五六七八九十百千万]+|何)(' + COUNTER_KEYS.map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')');

// Words where "number + counter" is ambiguous with an ordinary word; decided from nearby text, otherwise flagged
function disambiguate(span, before, after) {
  if (span === '十分') {
    if (/^(な|に|だ|で[はも]|すぎ|過ぎ)/.test(after)) return { reading: 'じゅうぶん', ambiguous: false };
    return { reading: 'じゅうぶん', ambiguous: true }; // "10 minutes" (じゅっぷん) vs "enough": needs context
  }
  if (span === '一日') {
    if (/月$/.test(before)) return { reading: 'ついたち', ambiguous: false };
    if (/^(中|じゅう|休|かけ|間|がかり|で|を)/.test(after)) return { reading: 'いちにち', ambiguous: false };
    return { reading: 'いちにち', ambiguous: true };
  }
  return null;
}
// text = string starting at the numeral; before = text before it (for context)
function counterMatch(text, before = '') {
  const m = RE.exec(text); if (!m) return null;
  const [all, num, ctr] = m;
  const after = text.slice(all.length);
  const d = disambiguate(all, before, after); if (d) return { len: all.length, ...d, src: 'counter' };
  if (num === '何') { const r = NAN[ctr]; return r ? { len: all.length, reading: r, ambiguous: false, src: 'counter' } : null; }
  const n = parseNum(num);
  // A numeral that isn't well formed (一一本, 十十本, 二三本, 二〇二四年, 万円) must not get a confident reading:
  // claim the whole span and flag it, so the caller leaves it unread.
  if (!n) return { len: all.length, reading: null, ambiguous: true, src: 'counter', malformed: true };
  const fn = COUNTERS[ctr]; const r = fn ? fn(n) : null;
  return r ? { len: all.length, reading: r, ambiguous: false, src: 'counter' } : null;
}
export { counterMatch, parseNum, COUNTERS };
