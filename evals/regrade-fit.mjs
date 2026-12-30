#!/usr/bin/env node
// Re-grade ONLY the Fit dimension of a finished run's frozen explanations with the current (v2) judge prompt.
// The run file is never modified: results go to <run>.fit-v2.json / .md, reported apart from the original scores.
//   JUDGE_PROVIDER=… JUDGE_API_KEY=… [JUDGE_MODEL=…] node evals/regrade-fit.mjs <run.json> [--human <reviewed-run.json>]
// Correctness and false-claim scores are not regraded (the amendment doesn't touch them).
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createJudge } from "./judge.mjs";
import { makeFetch } from "./net.mjs";
import { redact } from "../src/redact.js";
import { FIT_RUBRIC_VERSION, fitVersionOf } from "./rubric.mjs";

const SCORES = [1, 2, 3, 4, 5];
const dist = (xs) => SCORES.map((s) => xs.filter((x) => x === s).length);
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** The frozen items: trial-0 explanations the original judge graded. */
export const frozenItems = (run) => run.rows.filter((r) => r.group === "B" && (r.run ?? 0) === 0 && r.explanationJudge && !r.errored && !r.error);

/** Pure: build the comparison from the original run, the v2 regrades [{id, fit_v2}], and optional human grades. */
export function compareFit({ run, regrades, human = [] }) {
  const items = frozenItems(run);
  const v2 = new Map(regrades.filter((g) => !g.error).map((g) => [g.id, g.fit_v2]));
  const rows = items.filter((r) => v2.has(r.id)).map((r) => ({ id: r.id, v1: r.explanationJudge.fit, v2: v2.get(r.id) }));
  const hum = new Map(human.map((h) => [h.id, h.fit]));
  const agree = (key) => {
    const p = rows.filter((r) => hum.has(r.id));
    return { n: p.length, exact: p.filter((r) => r[key] === hum.get(r.id)).length, withinOne: p.filter((r) => Math.abs(r[key] - hum.get(r.id)) <= 1).length };
  };
  return {
    n: rows.length, errors: regrades.filter((g) => g.error).length,
    v1: { version: fitVersionOf(run.meta), dist: dist(rows.map((r) => r.v1)), mean: mean(rows.map((r) => r.v1)) },
    v2: { version: FIT_RUBRIC_VERSION, dist: dist(rows.map((r) => r.v2)), mean: mean(rows.map((r) => r.v2)) },
    changed: rows.filter((r) => r.v1 !== r.v2),
    humanAgreement: human.length ? { likeForLike: agree("v2"), crossDefinition: agree("v1") } : null,
  };
}

export function fitMarkdown(c, meta = {}) {
  const f = (d) => d.map((n, i) => `${i + 1}: ${n}`).join(" · ");
  const out = [`# Fit regrade (${c.v2.version}) of the frozen baseline explanations`, "",
    `Original run: ${meta.date ?? "?"}. Regraded with the ${c.v2.version} judge prompt: ${c.n} explanations${c.errors ? `, ${c.errors} judge error(s) excluded` : ""}. The original scores are untouched; they used **${c.v1.version}**${c.v1.version === "fit-rubric-v1" ? " (the old \"one idea\" definition)" : ""}.`, "",
    `- Original Fit (${c.v1.version}), mean ${c.v1.mean?.toFixed(2)}: ${f(c.v1.dist)}`,
    `- Regraded Fit (${c.v2.version}), mean ${c.v2.mean?.toFixed(2)}: ${f(c.v2.dist)}`,
    `- Changed score: ${c.changed.length}/${c.n}${c.changed.length ? ` (${c.changed.map((r) => `${r.id} ${r.v1}→${r.v2}`).join(", ")})` : ""}`];
  if (c.humanAgreement) {
    const a = c.humanAgreement.likeForLike, x = c.humanAgreement.crossDefinition;
    out.push("", `Fit agreement with your v2 human grades (like-for-like): exact ${a.exact}/${a.n}, within ±1 ${a.withinOne}/${a.n}.`,
      `For reference only (cross-definition, NOT like-for-like): original ${c.v1.version} judge vs your v2 grades: exact ${x.exact}/${x.n}, within ±1 ${x.withinOne}/${x.n}.`);
  } else out.push("", "No human grades supplied (`--human <reviewed-run.json>`), so no Fit agreement number yet.");
  return out.join("\n") + "\n";
}

const nextPath = (base, ext) => { let p = `${base}.fit-v2${ext}`; for (let n = 2; existsSync(p); n++) p = `${base}.fit-v2-${n}${ext}`; return p; };

async function main() {
  const a = process.argv.slice(2);
  if (!a[0]) { console.error("Usage: regrade-fit.mjs <run.json> [--human <reviewed-run.json>]"); process.exit(1); }
  const run = JSON.parse(readFileSync(a[0], "utf8"));
  const humanFile = a.includes("--human") ? a[a.indexOf("--human") + 1] : null;
  const humanRun = humanFile ? JSON.parse(readFileSync(humanFile, "utf8")) : run;
  const hg = Array.isArray(humanRun.human) ? humanRun.human : humanRun.human?.grades ?? [];
  const env = process.env;
  const need = (k) => { if (!env[k]) throw new Error(`Set ${k} in the environment.`); return env[k]; };
  const cfg = { provider: need("JUDGE_PROVIDER"), key: need("JUDGE_API_KEY"), model: env.JUDGE_MODEL || "" };
  const wrapped = makeFetch({ minDelayMs: Number(env.EVAL_MIN_DELAY_MS ?? 1500) });
  wrapped.salt = randomUUID().slice(0, 8);
  globalThis.fetch = wrapped;
  const judge = await createJudge(cfg);
  const regrades = [];
  for (const r of frozenItems(run)) {
    try {
      const g = await judge.explanation({ learner: r.learner, correction: r.correction, explanation: r.explanation, point: r.point });
      regrades.push({ id: r.id, fit_v2: g.fit });
    } catch (e) { regrades.push({ id: r.id, error: redact(e.message, [cfg.key]) }); }
    console.log(`${r.id} fit ${r.explanationJudge.fit} → ${regrades.at(-1).fit_v2 ?? "ERROR"}`);
  }
  const c = compareFit({ run, regrades, human: hg });
  const base = a[0].replace(/\.json$/, "");
  const jsonPath = nextPath(base, ".json"), mdPath = nextPath(base, ".md");
  writeFileSync(jsonPath, redact(JSON.stringify({ meta: { sourceRun: a[0].split("/").pop(), date: new Date().toISOString(), judge: { provider: judge.provider, model: judge.model }, rubrics: { fit: FIT_RUBRIC_VERSION } }, regrades, comparison: c }, null, 2), [cfg.key]));
  writeFileSync(mdPath, redact(fitMarkdown(c, run.meta), [cfg.key]));
  console.log(`\n${fitMarkdown(c, run.meta)}\nWrote ${jsonPath} and ${mdPath}. The original run is unchanged.`);
}
if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(redact(e?.message ?? e)); process.exit(1); });
