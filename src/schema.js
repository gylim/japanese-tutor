// JSON schemas for structured outputs. All text is arrays of {t, r} segments so that
// furigana is a structural requirement, not just a prompt instruction.
const SEG = {
  type: "object",
  properties: {
    t: { type: "string" },
    r: { anyOf: [{ type: "string" }, { type: "null" }] },
  },
  required: ["t", "r"],
  additionalProperties: false,
};
export const SEGS = { type: "array", items: SEG };
const NULLABLE_SEGS = { anyOf: [SEGS, { type: "null" }] };

export const TURN_SCHEMA = {
  type: "object",
  properties: {
    status: { type: "string", enum: ["ok", "corrected", "needs_clarification"] },
    original: NULLABLE_SEGS,
    correction: NULLABLE_SEGS,
    explanation: SEGS,
    clarifying_question: NULLABLE_SEGS,
    reply: SEGS,
    vocab_used: { type: "array", items: { type: "integer" } },
    scenario_complete: { type: "boolean" },
  },
  required: ["status", "original", "correction", "explanation", "clarifying_question", "reply", "vocab_used", "scenario_complete"],
  additionalProperties: false,
};

// Plain-text variants, used when readings are added locally (see src/reader.js): the model writes ordinary
// Japanese strings, with no per-word segments, which is far fewer output tokens. The app adds the furigana.
const TEXT = { type: "string" };
const NULLABLE_TEXT = { anyOf: [{ type: "string" }, { type: "null" }] };

export const TURN_SCHEMA_PLAIN = {
  type: "object",
  properties: {
    status: { type: "string", enum: ["ok", "corrected", "needs_clarification"] },
    correction: NULLABLE_TEXT,
    explanation: TEXT,
    clarifying_question: NULLABLE_TEXT,
    reply: TEXT,
    vocab_used: { type: "array", items: { type: "integer" } },
    scenario_complete: { type: "boolean" },
  },
  required: ["status", "correction", "explanation", "clarifying_question", "reply", "vocab_used", "scenario_complete"],
  additionalProperties: false,
};

const SCORE_AXIS = {
  type: "object",
  properties: { score: { type: "integer" }, comment: SEGS },
  required: ["score", "comment"],
  additionalProperties: false,
};

const SCORE_AXIS_PLAIN = {
  type: "object",
  properties: { score: { type: "integer" }, comment: TEXT },
  required: ["score", "comment"],
  additionalProperties: false,
};

export const SCORE_SCHEMA_PLAIN = {
  type: "object",
  properties: {
    grammar: SCORE_AXIS_PLAIN,
    politeness: SCORE_AXIS_PLAIN,
    expression: SCORE_AXIS_PLAIN,
    summary: TEXT,
    next_focus: TEXT,
  },
  required: ["grammar", "politeness", "expression", "summary", "next_focus"],
  additionalProperties: false,
};

export const SCORE_SCHEMA = {
  type: "object",
  properties: {
    grammar: SCORE_AXIS,
    politeness: SCORE_AXIS,
    expression: SCORE_AXIS,
    summary: SEGS,
    next_focus: SEGS,
  },
  required: ["grammar", "politeness", "expression", "summary", "next_focus"],
  additionalProperties: false,
};

const SCENARIO = {
  type: "object",
  properties: {
    id: { type: "string" },
    title_en: { type: "string" },
    title_ja: SEGS,
    setting: { type: "string" },
    tutor_role: { type: "string" },
    start: { type: "string" },
    end: { type: "string" },
    vocab: {
      type: "array",
      items: {
        type: "object",
        properties: { ja: SEGS, en: { type: "string" } },
        required: ["ja", "en"],
        additionalProperties: false,
      },
    },
  },
  required: ["id", "title_en", "title_ja", "setting", "tutor_role", "start", "end", "vocab"],
  additionalProperties: false,
};

export const SCENARIOS_SCHEMA = {
  type: "object",
  properties: { scenarios: { type: "array", items: SCENARIO } },
  required: ["scenarios"],
  additionalProperties: false,
};

export const FIX_SCHEMA = {
  type: "object",
  properties: {
    fixes: {
      type: "array",
      items: {
        type: "object",
        properties: { id: { type: "integer" }, reading: { anyOf: [{ type: "string" }, { type: "null" }] } },
        required: ["id", "reading"],
        additionalProperties: false,
      },
    },
  },
  required: ["fixes"],
  additionalProperties: false,
};

// The ambiguity pre-check (experiment P1, off by default): one tiny decision, no tutoring.
export const AMBIGUITY_SCHEMA = {
  type: "object",
  properties: {
    ambiguous: { type: "boolean" },
    readings: { type: "array", items: { type: "string" } },
  },
  required: ["ambiguous", "readings"],
  additionalProperties: false,
};
