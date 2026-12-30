// What a run was made of: hashes of every input that changes tutor or judge behaviour, so two runs
// can be compared honestly. Short sha256 prefixes; `null` when a file isn't part of the run.
import { createHash } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

export const PROVENANCE_FIELDS = ["promptHash", "scenariosHash", "appPromptsHash", "schemaHash", "apiHash", "casesHash", "rubricHash", "readingsHash", "precheckHash"];
// api.js hardcodes these (no temperature is sent); recorded as text so the report shows them.
export const SAMPLING = "provider-default temperature; effort=medium, maxTokens=16000 (set in src/api.js)";

export const hash = (s) => createHash("sha256").update(s).digest("hex").slice(0, 12);

// Review metadata is bookkeeping, not content: changing it must not change the hash.
const META_KEYS = new Set(["reviewed", "provenance", "confidence"]);
const stripReviewed = (v) => JSON.parse(JSON.stringify(v, (k, x) => (META_KEYS.has(k) ? undefined : x)));

/** `cases` = the case arrays/objects; `rubricText` = judge rubrics+schemas as one string. */
export function computeProvenance({ root, cases, rubricText, judgeUsed = true, readings = "local", precheck = false }) {
  const file = (rel) => (existsSync(join(root, rel)) ? hash(readFileSync(join(root, rel))) : null);
  return {
    promptHash: file("tutor-prompt.md"),
    scenariosHash: file("scenarios.md"),
    appPromptsHash: file("src/prompts.js"),
    schemaHash: file("src/schema.js"),
    apiHash: file("src/api.js"),
    casesHash: hash(JSON.stringify(stripReviewed(cases))),
    rubricHash: judgeUsed ? hash(rubricText) : null,
    readingsHash: readings !== "model" ? file("assets/readings.json") : null,
    precheckHash: precheck ? file("ambiguity-prompt.md") : null,
  };
}
