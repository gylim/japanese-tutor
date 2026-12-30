// Furigana: segment validation, markup parsing, and safe <ruby> rendering.
// A "segment" is { t: string, r: string | null }. Any segment whose t contains kanji
// must carry a hiragana/katakana reading r.

const KANJI_RE = /[㐀-䶿一-鿿豈-﫿々〆]/u;
const READING_RE = /^[ぁ-ゖァ-ヺー・]+$/u;
const MAX_SEGMENTS = 400;
const MAX_TEXT = 600;

export function hasKanji(text) {
  return KANJI_RE.test(String(text ?? ""));
}

export function isValidReading(r) {
  return typeof r === "string" && READING_RE.test(r);
}

/**
 * Tidy a reading a model gave us: half-width kana become full-width, spaces and zero-width characters
 * are dropped, katakana becomes hiragana. Returns the cleaned string (it may still be invalid).
 */
export function normalizeReading(r) {
  if (typeof r !== "string") return "";
  return r
    .normalize("NFKC")
    .replace(/[\s\u200b-\u200d\ufeff]/g, "")
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

/** A valid reading for `r`, tidying it first if needed; null if it can't be made valid. */
export function usableReading(r) {
  if (isValidReading(r)) return r;
  const n = normalizeReading(r);
  return isValidReading(n) ? n : null;
}

export function describeCodePoints(text) {
  return [...String(text)].map((c) => `U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}`).join(" ");
}

export function segmentNeedsReading(seg) {
  return hasKanji(seg.t) && !usableReading(seg.r);
}

/** Validate and copy an untrusted segment array. Throws on malformed input. */
export function normalizeSegments(value, what = "text") {
  if (!Array.isArray(value) || value.length > MAX_SEGMENTS) {
    throw new Error(`Malformed ${what}`);
  }
  return value.flatMap((seg) => {
    if (!seg || typeof seg !== "object" || typeof seg.t !== "string" || seg.t.length > MAX_TEXT) {
      throw new Error(`Malformed ${what}`);
    }
    const r = typeof seg.r === "string" && seg.r.length <= MAX_TEXT ? seg.r : null;
    // A sentence-sized segment with kanji: drop its (unreliable) reading and read each kanji word separately.
    if (hasKanji(seg.t) && looksLikeProse(seg.t)) return splitKanjiRuns(seg.t);
    return [{ t: seg.t, r: r !== null && hasKanji(seg.t) ? usableReading(r) ?? r : r }];
  });
}

/** Locate every segment that has kanji but no valid reading. */
export function findMissing(arrays) {
  const missing = [];
  arrays.forEach((segs, a) => {
    segs.forEach((seg, i) => {
      if (segmentNeedsReading(seg)) missing.push({ a, i, t: seg.t });
    });
  });
  return missing;
}

/**
 * A "segment" should be one word. If a model puts a whole sentence in one (English words, or a long run),
 * a <ruby> around it can't wrap and runs off the page. Such segments are broken into kanji runs + plain text.
 */
export function looksLikeProse(text) {
  const t = String(text ?? "");
  return /[A-Za-z]/.test(t) || [...t].length > 12;
}

/** Split text into alternating kanji runs and everything else, as unread segments (for repair requests). */
export function splitKanjiRuns(text) {
  const out = [];
  for (const ch of String(text)) {
    const isK = hasKanji(ch);
    const last = out[out.length - 1];
    if (last && hasKanji(last.t) === isK) last.t += ch;
    else out.push({ t: ch, r: null });
  }
  return out;
}

export function plainText(segs) {
  return segs.map((s) => s.t).join("");
}

/** Plain English/Japanese text with no readings: kanji present => needs furigana. */
export function textHasKanji(text) {
  return hasKanji(text);
}

// ---- markup:  {漢字|かんじ} ------------------------------------------------

const MARKUP_RE = /\{([^{}|]+)\|([^{}|]+)\}/g;

export function parseMarkup(str) {
  const out = [];
  let last = 0;
  const s = String(str ?? "");
  for (const m of s.matchAll(MARKUP_RE)) {
    if (m.index > last) out.push({ t: s.slice(last, m.index), r: null });
    out.push({ t: m[1], r: m[2] });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ t: s.slice(last), r: null });
  return out;
}

export function toMarkup(segs) {
  return segs
    .map((s) => {
      const t = s.t.replace(/[{}|]/g, "");
      return s.r && hasKanji(t) ? `{${t}|${s.r.replace(/[{}|]/g, "")}}` : t;
    })
    .join("");
}

// ---- rendering (DOM nodes only; never HTML strings) ------------------------

/**
 * Build a DocumentFragment of text nodes and <ruby> elements. Kanji is never emitted bare:
 * if a reading is missing, the <rt> shows a visible "?" instead.
 */
export function renderSegments(doc, segs) {
  const frag = doc.createDocumentFragment();
  // Safety net for data saved before normalisation: never wrap a whole sentence in one <ruby>.
  const flat = segs.flatMap((s) => (hasKanji(s.t) && looksLikeProse(s.t) ? splitKanjiRuns(s.t) : [s]));
  for (const seg of flat) {
    if (!hasKanji(seg.t)) {
      frag.append(doc.createTextNode(seg.t));
      continue;
    }
    const ruby = doc.createElement("ruby");
    ruby.append(doc.createTextNode(seg.t));
    const ok = isValidReading(seg.r);
    const rp1 = doc.createElement("rp");
    rp1.textContent = "(";
    const rt = doc.createElement("rt");
    rt.textContent = ok ? seg.r : "?";
    if (!ok) {
      rt.className = "missing";
      // Hover to see exactly what was wrong (helps report/troubleshoot a stray "?").
      rt.title = `No valid reading for ${describeCodePoints(seg.t)}; the model gave: ${seg.r ? JSON.stringify(seg.r) : "nothing"}`;
    }
    const rp2 = doc.createElement("rp");
    rp2.textContent = ")";
    ruby.append(rp1, rt, rp2);
    frag.append(ruby);
  }
  return frag;
}
