// The Fit rubric, in one place so the judge prompt and the human-sheet anchors carry identical wording.
// Bump FIT_RUBRIC_VERSION whenever any of this text changes; runs record it so Fit scores are never
// compared across definitions silently. v1 (until 2026-12-23) was "one idea, plain English, at most three
// sentences / two ideas or a bit long / a lecture or off-point".
export const FIT_RUBRIC_VERSION = "fit-rubric-v2";
export const FIT_V1_LABEL = "fit-rubric-v1";

export const FIT_ANCHORS = {
  5: "Focused on the main mistake, or on tightly related points the correction actually made; concise. Briefly explaining two genuine mistakes can still score 4–5.",
  3: "Covers secondary points at some length, or is slightly long, but everything explained is relevant to the correction.",
  1: "A lecture, unrelated grammar, or explanation of things the correction did not change.",
};

export const FIT_NOTES =
  "Fit measures respect for the learner's attention, not how many mistakes the learner happened to make. Do not penalise an explanation merely for covering more than one genuine, related mistake. Conversely, silently fixing a second mistake without mentioning it is a correctness deduction (incomplete), not also a fit deduction: do not double-penalise.";

/** What a run's meta says about the Fit definition; runs recorded before versioning used v1. */
export const fitVersionOf = (meta) => meta?.rubrics?.fit ?? FIT_V1_LABEL;
