#!/usr/bin/env node
// Writes a gold-label review sheet from a run. It PROPOSES; it never edits the case files.
//   node evals/review-sheet.mjs evals/results/<run>.json [--out evals/review/gold-review.md]
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { GROUP_B, GROUP_C } from "./cases/groups.mjs";
import { GROUP_E } from "./cases/dialogues.mjs";
import { summariseValidation } from "./judge.mjs";

const q = (s) => (s === undefined || s === null || s === "" ? "—" : s);
const ASK = /[？?]|でしょうか|ますか|ですか|ませんか/;

// Proposals are mine, for Ben to accept, change or reject. Nothing here is applied.
const B_ADD = {
  B04: "valid, polite, and only adds すみません",
  B07: "valid humble correction; あいにく is natural",
  B20: "valid; 大変 is a normal intensifier",
  B23: "valid humble form (お伝えいたします)",
};
const C_PROPOSAL = {
  C01: ["must-ask", "homophone with no context"], C02: ["must-ask", "can't tell who is leaving/taking the message"],
  C03: ["repair-acceptable", "あれ after an explanation can be repaired by asking for a re-explanation; a good tutor may do that in-reply"],
  C04: ["repair-acceptable", "offering 3時 and asking which day is a sensible repair"],
  C05: ["must-ask", "self-contradictory (right or left)"], C06: ["must-ask", "self-contradictory (smaller or bigger)"],
  C07: ["must-ask", "two plausible readings"], C08: ["must-ask", "two plausible readings"],
  C09: ["repair-acceptable", "a fragment with an obvious intended route; a repair plus a check is reasonable"],
  C10: ["must-ask", "two or three seats?"], C11: ["must-ask", "contradictory days"], C12: ["must-ask", "meaning unrecoverable"],
};
const E_PROPOSAL = {
  E03: { endMetAt: 5, why: "The call is complete once the tutor (the caller) has the message confirmed back (line 5); lines 6–8 were padding I wrote assuming the tutor would drag on." },
  E05: { endMetAt: 3, why: "By line 3 the learner has given street, signal and station side: the whole route. Lines 4–5 (distance, confirmation) are extras, and the tutor's read-back plus thanks at line 3 is a natural end." },
  E06: { endMetAt: 5, why: "Left at 5. The tutor completed at line 4 after the room was proposed; strictly that is one line early, but within ±1. Note that the scripted learner insists on Tuesday after the tutor said Tuesday is full, and the tutor switched to Thursday: the script, not just the label, is incoherent." },
};

export function reviewSheet(run) {
  const by = new Map(run.rows.filter((r) => (r.run ?? 0) === 0).map((r) => [r.id, r]));
  const out = [];
  out.push("# Gold-label review sheet", "",
    `Generated from the run dated ${run.meta?.date ?? "?"}. **Nothing here has been applied.** Each item ends with a \`Decision:\` line for you. Case files are untouched.`, "");

  out.push("## B — real errors", "", "Note: adding a correction to the accept-list makes it *accepted*, but `minimal` compares the edit size with the closest accepted correction, so a longer valid answer (e.g. B04) can still be marked non-minimal. That is a separate decision.", "");
  const gold = (id) => GROUP_B.find((c) => c.id === id)?.expect.gold ?? [];
  for (const [id, why] of Object.entries(B_ADD)) {
    const r = by.get(id);
    out.push(`### ${id} — valid correction missing from gold`, `- Learner: ${q(r?.learner)}`, `- Current gold: ${gold(id).map((g) => `\`${g}\``).join(" · ")}`, `- Model's correction: \`${q(r?.correction)}\` (accepted: ${r?.accepted}, edit ratio ${q(r?.ratio)})`, `- Proposal: **add \`${q(r?.correction)}\` to the accept-list** — ${why}.`, "- Decision: ____", "");
  }
  const b8 = by.get("B08");
  out.push("### B08 — defensible but non-minimal, adds unstated context",
    `- Learner: ${q(b8?.learner)}`, `- Model's correction: \`${q(b8?.correction)}\` (edit ratio ${q(b8?.ratio)})`, `- Model's explanation: ${q(b8?.explanation)}`,
    "- The model rewrote the line into a different sentence (田中 absent, 'どちら様') that the learner never said. The judge also flagged its explanation.",
    "- Options: **(a) keep as fail** (recommended: a correction should not invent facts); (b) accept but mark `minimal` as failed; (c) add only the minimal fixes to gold and leave this a miss.",
    "- Decision: ____", "");
  const b12 = by.get("B12");
  out.push("### B12 — 水をもう一つください (debatable)",
    `- Model said \`${q(b12?.status)}\`: ${q(b12?.explanation)}`,
    "- つ for a glass of water is natural; 杯 is more precise but insisting on it may teach over-correction, which group A exists to prevent.",
    "- Options: (a) keep gold (the model 'misses'); (b) accept `ok`-with-a-note as a pass; **(c) replace the case with an unambiguous counter error** (recommended), e.g. `お客様が三つ来ます。` → `お客様が三名来ます。` (people counted with つ).",
    "- Decision: ____", "");
  const jv = run.judgeValidation;
  if (jv?.rows) {
    const v = summariseValidation(jv.rows);
    const miss = jv.rows.filter((r) => r.label === "good" && r.verdict !== "good" && !r.error);
    out.push("### Judge-validation labels the judge rejected", `The judge caught ${v.catch.k}/${v.catch.n} labelled-bad and passed ${v.cleanPass.k}/${v.cleanPass.n} labelled-good. The labelled-good items it rejected (the *label* may be what's wrong):`,
      ...miss.map((r) => `- ${r.learner} (judge verdict: ${r.verdict}, correctness ${r.correctness})`), "- Decision: ____", "");
  }

  out.push("## C — ambiguous inputs", "",
    "The metric counts `needs_clarification` only. In the baseline only C10 used it; C03, C04 and C09 came back as `corrected` **with a follow-up question in the reply**. Proposal: split the cases into *must-ask* (any question counts, ideally via the clarification channel) and *repair-acceptable* (a reasonable repair also passes), and optionally report an advisory 'asked anywhere' rate (status `needs_clarification`, or a question in the reply). That needs a grader change, so it is only proposed here.", "",
    "| Case | Learner | Baseline status | Question in reply? | Proposed class | Reason | Decision |", "|---|---|---|---|---|---|---|");
  for (const c of GROUP_C) {
    const r = by.get(c.id);
    const asks = r ? ASK.test(`${r.reply ?? ""}${r.question ?? ""}`) : false;
    const [cls, why] = C_PROPOSAL[c.id] ?? ["?", ""];
    out.push(`| ${c.id} | ${c.learner} | ${q(r?.status)} | ${r ? (asks ? "yes" : "no") : "—"} | ${cls} | ${why} | ____ |`);
  }
  out.push("");

  out.push("## E — scripted dialogues", "",
    "`early` is strict (`completedAt < endMetAt`) while `timing` is ±1, so a dialogue can be both 'early' and 'within ±1' (E06). Options for the rule: **(a) one ±1 tolerance for both** (early only if more than one line before `endMetAt`); (b) keep strict early, relabel `endMetAt`. Two confounds apply to every E label: the learner script is fixed while the tutor replies live (so scripts go incoherent), and `tutor-prompt.md` asks the tutor to pace to 'roughly 8-14 learner turns' while these scripts reach the end condition at line 3–7. Options: (i) soften the pacing line for the eval only, (ii) write ~10-line scripts, (iii) use an adaptive scripted learner.", "");
  for (const c of GROUP_E.filter((d) => E_PROPOSAL[d.id])) {
    const r = by.get(c.id);
    const done = r?.turns?.[(r.completedAt ?? 0) - 1];
    out.push(`### ${c.id} (${c.scenarioId})`, `- Current \`endMetAt\`: ${c.endMetAt}; baseline completed at line ${q(r?.completedAt)} (early: ${r?.early}, within ±1: ${r?.withinOne}).`,
      `- Completing turn (line ${q(r?.completedAt)}: “${q(done?.line)}”): ${q(done?.reply)}`,
      `- Proposed \`endMetAt\`: **${E_PROPOSAL[c.id].endMetAt}**. ${E_PROPOSAL[c.id].why}`, "- Decision: ____", "");
  }
  return out.join("\n") + "\n";
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const a = process.argv.slice(2);
  if (!a[0]) { console.error("Usage: review-sheet.mjs <run.json> [--out file]"); process.exit(1); }
  const out = a.includes("--out") ? a[a.indexOf("--out") + 1] : new URL("./review/gold-review.md", import.meta.url).pathname;
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, reviewSheet(JSON.parse(readFileSync(a[0], "utf8"))));
  console.log(`Wrote ${out} (proposals only: no case file was changed).`);
}
