// Character-level diff used by the Revision page to highlight what changed between what the learner said
// and the correction. Pure functions (no DOM), so they're easy to test.
import { hasKanji } from "./furigana.js";

/**
 * Which characters of `a` and `b` are not part of their longest common subsequence.
 * Returns { a: boolean[], b: boolean[] } indexed by code point (true = changed).
 */
export function diffMasks(a, b) {
  const x = Array.from(a);
  const y = Array.from(b);
  const n = x.length;
  const m = y.length;
  if (n * m > 250_000) return { a: x.map(() => x.join("") !== y.join("")), b: y.map(() => x.join("") !== y.join("")) };
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = x[i] === y[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const ma = new Array(n).fill(true);
  const mb = new Array(m).fill(true);
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) { ma[i] = false; mb[j] = false; i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
    else j++;
  }
  return { a: ma, b: mb };
}

/**
 * Split segments so plain kana/punctuation segments become one segment per character (kanji + reading
 * stay together), then say which pieces overlap a changed character.
 * Returns [{ seg, changed }] and reproduces the same text and readings.
 */
export function markSegments(segs, mask) {
  const pieces = [];
  for (const seg of segs) {
    if (!hasKanji(seg.t) && seg.r == null) for (const ch of seg.t) pieces.push({ t: ch, r: null });
    else pieces.push(seg);
  }
  let pos = 0;
  return pieces.map((seg) => {
    const len = Array.from(seg.t).length;
    const changed = mask.slice(pos, pos + len).some(Boolean);
    pos += len;
    return { seg, changed };
  });
}
