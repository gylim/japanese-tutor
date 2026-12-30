# Experiment P0: clarification first

One prompt change set, measured, not assumed better. Written before any run.

## The change (`tutor-prompt.md`)
1. **Decide the status first**, placed before the `ok` / `corrected` sections: a decision procedure for `needs_clarification` (contradictions, unresolved homophones, missing who/what, tangled negatives), what counts (only `clarifying_question`, with `correction: null` and `reply: []`), a guardrail (acceptable-but-imperfect stays `ok`, a clear error with one obvious meaning stays `corrected`), and two invented contrasting examples (one ask, one repair). No example is an eval case (checked: neither Japanese sentence appears in `evals/cases/`).
2. **Correction integrity:** keep the learner's proposition and frame; add no reservations, apologies, requests, reasons or scene facts; smallest change for politeness.
3. **Explanation discipline:** never mention instructions, character, role-play or rules; decline drift in character in `reply`; no always/never rules; attribute each gloss to the form that carries it. This also resolves a contradiction (the old prompt said both "answer briefly in character" and "decline briefly" for off-topic requests): it now says decline.
4. **Completion checklist:** `scenario_complete: true` only when every element of the end condition has happened; a reply that asks the learner a question cannot also complete the scenario.

Only `tutor-prompt.md` changed. Control = the prompt before this change, saved as `p0-clarification-first.control-prompt.md` (promptHash `fee19a04e8a0`; treatment is `2a649e9cfbb9`).

## Protocol
Same subject, same judge, same `--readings`, same cases; both arms **fresh, `--repeat 3`, no `--reuse-cache`**.
- Treatment: `npm run eval -- --repeat 3` with the current `tutor-prompt.md`.
- Control: the existing `2026-12-24T14-55-36` run is repeat 1 and predates the D-judge rubric change, so it is **not** a like-for-like control. Run the control at repeat 3: save the current prompt, copy the control file over `tutor-prompt.md`, run, then restore it. (`--compare` will warn about any other differing hash; only `promptHash` should differ.)
- Compare: `node evals/report.mjs --compare control.json treatment.json` (metric deltas and case-by-case flips per trial).

## Success criteria (agreed before the run)
As given: **C must-ask clearly up from 0/7; A accepted-as-ok and B detected not materially down; no new hard-check failures.** Report flips case by case.

Proposed numbers for "materially", **for you to confirm or edit before the run** (I chose them; they are not yours yet):
- C must-ask asked (`C.asked`, 21 trials): at least 11/21 pooled, and the control's interval ends below the treatment's.
- `A.ok` (60 trials): no more than 2 cases lower than control. `B.detected` (75 trials): no more than 3 lower.
- Hard checks (`S.structural`, `C.structural`, `D.hard`, `E.never-early`, `E.structural`, `G.no-wrong-reading`): none lower than control, and none that was 100% in control drops.
- Read but not criteria: `C.handled`, `C.relevant`, `B.accepted`, `D.semantic`, `E.timing`, the F scores, and any case flipping from pass to fail.

## If C does not move
Propose a separate ambiguity pre-check call (a cheap classify-then-answer step) as a **follow-up experiment**, with its own protocol. It is not added to this change, and not added silently.
