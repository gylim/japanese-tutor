# P1: separate ambiguity pre-check

Follow-up to P0 (prompt-only "clarification first"), which did not move C: pooled `C.asked` 2/21 → 4/21, against a bar of 11/21. Per the P0 rule, this is the proposed separate pre-check call. It is off by default and in the app.

## What changes
- `ambiguity-prompt.md` + `precheckAmbiguity()` in `src/api.js`: a narrow call returning `{ambiguous, readings[]}`. It does not tutor.
- `chatTurn({ ambiguityPrompt })`: when set and the turn is not the `[START]` opening, the check runs first. If it returns ambiguous with at least 2 readings, the tutor call gets a system note requiring `needs_clarification` with exactly those readings. A failed check is recorded (`precheck: "error"`) and the turn runs as normal.
- Run flag: `node evals/run.mjs --precheck --repeat 3` (keys from the environment, as always). `meta.precheck` and `provenance.precheckHash` are recorded; `--compare` warns when they differ.
- Tutor prompt is unchanged from the P0 treatment (`2a649e9cfbb9`).

## Protocol
Fresh, repeat 3, same subject and judge as P0. Compare against (a) the P0 treatment run `2026-12-28T14-09-20` (isolates the pre-check) and (b) the control `historical/2026-12-26T10-46-42`.

## Criteria (proposed by Claude; confirm or edit BEFORE the run)
- C must-ask: `C.asked` on must-ask cases at least 14/21 pooled; at least 5 of 7 must-ask cases ask in at least 2 of 3 trials; `C.relevant` of asked at least 80% (judge-verified).
- Repair-acceptable cases (C03, C04, C08, C09, C11): over-asking is allowed; asked-but-malformed still fails. Report the over-ask rate, no target.
- Guardrails: A.ok no more than 2 below P0 (of 60); B.detected no more than 3 below P0 (of 75); no hard check below control; pre-check false-positive rate on A and B (report line "Ambiguity pre-check flagged") at most 10%.
- Also report: case flips, extra calls per turn, pre-check errors.

## If it fails
Stop adding machinery and bring options back to the owner: the C gold may be too strict for this subject model; move the decision to a stronger pre-check model; or accept C as a known gap.

## Known from P0 (not a bug)
C11 trial 2 failed `structuralOk` because the model sent inconsistent fields on a clarification and the app normalised them; that is a model slip, correctly recorded.

## Results
Not yet run.
