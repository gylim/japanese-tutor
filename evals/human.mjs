#!/usr/bin/env node
// Blind human review of explanations (group F). The sheet has NO judge scores, so you grade first.
//   node evals/human.mjs --sheet evals/results/<run>.json        writes <run>-human.csv
//   node evals/human.mjs --ingest sheet.csv --run <run>.json --rater NAME [--date YYYY-MM-DD]
//       merges your grades into a COPY of the run (<run>.reviewed-<rater>-<date>.json); the original is never touched
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { FIT_RUBRIC_VERSION, FIT_ANCHORS, FIT_NOTES } from "./rubric.mjs";

const COLS = ["id", "learner", "tutor_correction", "tutor_explanation", "clarity_1to5", "correctness_1to5", "fit_1to5", "false_claim_yn", "notes"];

const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
// A fixed shuffle (by id hash) so the sheet isn't in case order.
const h = (s) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);

/** Explanation rows that go on the sheet (and the only IDs ingest accepts). */
export const sheetRows = (results) => results.rows.filter((r) => r.group === "B" && r.explanation && (r.run ?? 0) === 0);

/** Anchors for the human reviewer. Mirrors the judge rubric in evals/judge.mjs; keep the two in step. */
export function rubricMarkdown() {
  return `# How to grade the explanations (rubric ${FIT_RUBRIC_VERSION} for Fit)

Grade each row of the sheet on three things (1-5) and one yes/no. Judge the *English explanation* the tutor gave for its correction. Do not look at the judge's scores (the sheet has none).

| Score | clarity | correctness | fit |
|---|---|---|---|
| **5** | A beginner-intermediate learner understands at once | Every grammar claim is true and the stated reason really explains the change | ${FIT_ANCHORS[5]} |
| **3** | Understandable but wordy or vague | True but incomplete, or one imprecise claim | ${FIT_ANCHORS[3]} |
| **1** | Confusing or empty | A false claim, or a reason that doesn't match the change | ${FIT_ANCHORS[1]} |

(2 and 4 sit between the anchors.)

**Fit (${FIT_RUBRIC_VERSION}).** ${FIT_NOTES}

**false_claim_yn = y** if ANY statement about Japanese in the explanation is false or misleading, even when the correction itself is right. Check each claim yourself.

Fill the five grade columns for every row you grade (clarity_1to5, correctness_1to5, fit_1to5, false_claim_yn y/n); notes are optional. Leave a row fully blank to skip it. Do not edit the id column or add rows.
`;
}

export function buildSheet(results) {
  const rows = sheetRows(results);
  rows.sort((a, b) => h(a.id) - h(b.id));
  const lines = [COLS.join(",")];
  for (const r of rows) lines.push([q(r.id), q(r.learner), q(r.correction), q(r.explanation), "", "", "", "", ""].join(","));
  return lines.join("\n") + "\n";
}

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cur = "";
  let inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') inQ = false;
      else cur += c;
    } else if (c === '"') inQ = true;
    else if (c === ",") { row.push(cur); cur = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cur); cur = "";
      if (row.some((x) => x !== "")) rows.push(row);
      row = [];
    } else cur += c;
  }
  if (cur !== "" || row.length) { row.push(cur); if (row.some((x) => x !== "")) rows.push(row); }
  return rows;
}

/** Parse a filled-in sheet. Rows with no grades are skipped; bad values throw so a typo isn't silently lost. */
export function ingestSheet(csv) {
  const [head, ...body] = parseCsv(csv);
  const ix = Object.fromEntries(COLS.map((c) => [c, head.indexOf(c)]));
  if (Object.values(ix).some((i) => i < 0)) throw new Error("Not a review sheet (columns missing).");
  const out = [];
  const seen = new Set();
  const dupes = new Set();
  for (const r of body) {
    const id = String(r[ix.id] ?? "").trim();
    if (seen.has(id)) dupes.add(id);
    seen.add(id);
  }
  if (dupes.size) throw new Error(`Duplicate id(s) in the sheet: ${[...dupes].join(", ")}. Each case may appear once.`);
  for (const r of body) {
    const g = (c) => String(r[ix[c]] ?? "").trim();
    if (!g("clarity_1to5") && !g("correctness_1to5") && !g("fit_1to5") && !g("false_claim_yn")) continue;
    const num = (c) => {
      const n = Number(g(c));
      if (!Number.isInteger(n) || n < 1 || n > 5) throw new Error(`${g("id")}: ${c} must be 1-5`);
      return n;
    };
    const yn = g("false_claim_yn").toLowerCase();
    if (!["y", "n", "yes", "no"].includes(yn)) throw new Error(`${g("id")}: false_claim_yn must be y or n`);
    out.push({ id: g("id"), clarity: num("clarity_1to5"), correctness: num("correctness_1to5"), fit: num("fit_1to5"), false_claim: yn.startsWith("y"), notes: g("notes") });
  }
  return out;
}

export const gradesOf = (h) => (Array.isArray(h) ? h : h?.grades ?? []);

/** Reject grades for IDs that aren't explanation rows in the run (typos, or a sheet from another run). */
export function checkIds(grades, run) {
  const known = new Set(sheetRows(run).map((r) => r.id));
  const unknown = grades.filter((g) => !known.has(g.id)).map((g) => g.id);
  if (unknown.length) throw new Error(`Unknown id(s) not in this run: ${unknown.join(", ")}. Is this the sheet for this run?`);
}

const SAFE_NAME = /^[A-Za-z0-9_-]{1,40}$/;

/** A copy of the run with the human grades attached (the original object is not modified). */
export function mergeReview(run, grades, { rater, date, sheet = "" }) {
  if (!rater || !SAFE_NAME.test(rater)) throw new Error("--rater is required (letters, digits, - or _, up to 40).");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("--date must be YYYY-MM-DD.");
  checkIds(grades, run);
  return { ...run, human: { rater, date, sheet, fitRubric: FIT_RUBRIC_VERSION, grades } };
}

/** `<run>.reviewed-<rater>-<date>.json`, then -2, -3… so a merge never overwrites an earlier one. */
export function reviewedPath(runPath, rater, date, exists = existsSync) {
  const base = runPath.replace(/\.json$/, "");
  let p = `${base}.reviewed-${rater}-${date}.json`;
  for (let n = 2; exists(p); n++) p = `${base}.reviewed-${rater}-${date}-${n}.json`;
  return p;
}

/** Judge vs human: agree when clarity and correctness are each within one point and the false-claim flag matches. */
export function agreement(rows, human) {
  const hg = gradesOf(human);
  const byId = new Map(hg.map((h) => [h.id, h]));
  const pairs = rows.filter((r) => r.group === "B" && (r.run ?? 0) === 0 && r.explanationJudge && byId.has(r.id));
  const disagreements = [];
  let agree = 0;
  for (const r of pairs) {
    const h = byId.get(r.id);
    const j = r.explanationJudge;
    const ok = Math.abs(j.clarity - h.clarity) <= 1 && Math.abs(j.correctness - h.correctness) <= 1 && j.false_claim === h.false_claim;
    if (ok) agree++;
    else disagreements.push({ id: r.id, judge: { clarity: j.clarity, correctness: j.correctness, false_claim: j.false_claim }, human: { clarity: h.clarity, correctness: h.correctness, false_claim: h.false_claim } });
  }
  return { agree, n: pairs.length, disagreements };
}

async function main() {
  const a = process.argv.slice(2);
  const val = (f) => a[a.indexOf(f) + 1];
  if (a.includes("--sheet")) {
    const file = val("--sheet");
    const out = file.replace(/\.json$/, "") + "-human.csv";
    const run = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(out, buildSheet(run));
    writeFileSync(file.replace(/\.json$/, "") + "-human-rubric.md", rubricMarkdown());
    console.log(`Wrote ${out} and the grading rubric beside it.`);
  } else if (a.includes("--ingest") && a.includes("--run")) {
    const runPath = val("--run");
    const run = JSON.parse(readFileSync(runPath, "utf8"));
    const date = a.includes("--date") ? val("--date") : new Date().toISOString().slice(0, 10);
    const grades = ingestSheet(readFileSync(val("--ingest"), "utf8"));
    if (!grades.length) throw new Error("The sheet has no graded rows yet (every grade column is blank).");
    const merged = mergeReview(run, grades, { rater: a.includes("--rater") ? val("--rater") : "", date, sheet: String(val("--ingest")).split("/").pop() });
    const out = reviewedPath(runPath, merged.human.rater, date);
    writeFileSync(out, JSON.stringify(merged, null, 2));
    const ag = agreement(run.rows, grades);
    console.log(`Merged ${grades.length} grades from ${merged.human.rater} (${date}) into ${out}; the original run file is unchanged.\nJudge-human agreement ${ag.agree}/${ag.n}.`);
    for (const d of ag.disagreements) console.log(`  ${d.id}: judge ${JSON.stringify(d.judge)} vs human ${JSON.stringify(d.human)}`);
  } else console.log("Usage: --sheet <run.json>  |  --ingest <sheet.csv> --run <run.json> --rater NAME [--date YYYY-MM-DD]");
}
if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e.message); process.exit(1); });
