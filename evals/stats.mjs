// Aggregation across repeated trials. Pure functions, no I/O.
// Outcomes are per (case, trial): booleans (pass/fail) or numbers (scores). Trials of one case are NOT
// independent samples, so intervals are computed over cases (cluster bootstrap), never over pooled trials.
import { wilson } from "./graders.mjs";

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 95% percentile interval of the pooled rate when whole cases are resampled. Deterministic (seeded). */
export function clusterBootstrap(perCase, { resamples = 2000, seed = 12345 } = {}) {
  if (!perCase.length) return { lo: 0, hi: 0 };
  const rnd = mulberry32(seed);
  const rates = [];
  for (let i = 0; i < resamples; i++) {
    let k = 0, n = 0;
    for (let j = 0; j < perCase.length; j++) {
      const c = perCase[Math.floor(rnd() * perCase.length)];
      k += c.k;
      n += c.n;
    }
    rates.push(k / n);
  }
  rates.sort((a, b) => a - b);
  return { lo: rates[Math.floor(0.025 * resamples)], hi: rates[Math.min(resamples - 1, Math.ceil(0.975 * resamples) - 1)] };
}

/**
 * outcomes: [{caseId, trial, v}] with v boolean. Returns
 *  pooled      k/n over every completed (case, trial)
 *  allTrials   cases that passed in every trial, among cases with all `trials` trials completed
 *  flips       cases whose outcome differed between trials (needs >= 2 completed trials)
 *  worstTrial  lowest per-trial rate: a stress statistic, deliberately given no interval
 *  ci          Wilson for one trial; cluster bootstrap over cases for more
 */
export function aggregateBool(outcomes, { trials } = {}) {
  const T = trials ?? new Set(outcomes.map((o) => o.trial)).size;
  const byCase = new Map();
  for (const o of outcomes) {
    if (!byCase.has(o.caseId)) byCase.set(o.caseId, []);
    byCase.get(o.caseId).push(!!o.v);
  }
  const perCase = [...byCase.values()].map((vs) => ({ k: vs.filter(Boolean).length, n: vs.length }));
  const k = perCase.reduce((a, c) => a + c.k, 0);
  const n = perCase.reduce((a, c) => a + c.n, 0);
  const full = perCase.filter((c) => c.n === T);
  const perTrial = new Map();
  for (const o of outcomes) {
    const t = perTrial.get(o.trial) ?? { k: 0, n: 0 };
    t.n++;
    if (o.v) t.k++;
    perTrial.set(o.trial, t);
  }
  const worst = [...perTrial.values()].reduce((m, t) => Math.min(m, t.k / t.n), 1);
  return {
    kind: "bool", trials: T, cases: perCase.length,
    pooled: { k, n, rate: n ? k / n : null },
    allTrials: { k: full.filter((c) => c.k === c.n).length, n: full.length },
    flips: T > 1 ? perCase.filter((c) => c.n > 1 && c.k > 0 && c.k < c.n).length : null,
    worstTrial: n ? worst : null,
    ci: !n ? null : T <= 1 ? wilson(k, n) : clusterBootstrap(perCase),
  };
}

/** outcomes: [{caseId, trial, v}] with numeric v. Pooled mean plus the worst per-trial mean (stress). */
export function aggregateMean(outcomes) {
  const vs = outcomes.map((o) => o.v).filter(Number.isFinite);
  const perTrial = new Map();
  for (const o of outcomes) {
    if (!Number.isFinite(o.v)) continue;
    const t = perTrial.get(o.trial) ?? [];
    t.push(o.v);
    perTrial.set(o.trial, t);
  }
  const m = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
  return {
    kind: "mean", trials: perTrial.size, n: vs.length,
    pooled: { rate: vs.length ? m(vs) : null },
    worstTrial: perTrial.size ? Math.min(...[...perTrial.values()].map(m)) : null,
  };
}
