// Scenario model: parse/serialise scenarios.md, validate untrusted scenario objects.
import { parseMarkup, toMarkup, normalizeSegments, plainText, hasKanji } from "./furigana.js";

const ID_RE = /^[a-z0-9-]{1,40}$/;
const MAX_FILE = 200_000;

export const isScenarioId = (id) => typeof id === "string" && ID_RE.test(id);

/** Header text for the Freestyle card on the picker (every kanji carries its reading). */
export const FREESTYLE_CARD = {
  title_ja: [
    { t: "自由", r: "じゆう" },
    { t: "会話", r: "かいわ" },
  ],
  title_en: "Freestyle conversation",
};

function plainField(value, name, max = 500) {
  if (typeof value !== "string" || value.trim() === "" || value.length > max) {
    throw new Error(`Scenario field "${name}" is invalid`);
  }
  // English fields must not contain bare kanji (it would have no furigana).
  if (hasKanji(value)) throw new Error(`Scenario field "${name}" contains kanji without furigana`);
  return value.trim();
}

/** Validate an untrusted scenario object (from a file or the model). Returns a clean copy. */
export function validateScenario(s) {
  if (!s || typeof s !== "object") throw new Error("Scenario is not an object");
  if (typeof s.id !== "string" || !ID_RE.test(s.id)) throw new Error("Scenario id is invalid");
  const vocab = Array.isArray(s.vocab) ? s.vocab : [];
  if (vocab.length < 1 || vocab.length > 6) throw new Error("Scenario needs 1-6 vocabulary items");
  // Optional display label (e.g. "Work · Meeting"). Omitted entirely when absent so older data round-trips unchanged.
  const category = typeof s.category === "string" && s.category.trim() && s.category.length <= 40 && !hasKanji(s.category) ? { category: s.category.trim() } : {};
  return {
    id: s.id,
    ...category,
    title_en: plainField(s.title_en, "title_en", 120),
    title_ja: normalizeSegments(s.title_ja, "title_ja"),
    setting: plainField(s.setting, "setting"),
    tutor_role: plainField(s.tutor_role, "tutor_role"),
    start: plainField(s.start, "start"),
    end: plainField(s.end, "end"),
    vocab: vocab.map((v) => ({
      ja: normalizeSegments(v?.ja, "vocab word"),
      en: plainField(v?.en, "vocab meaning", 160),
    })),
  };
}

/** Parse the scenarios.md format. Invalid entries are skipped and reported. */
export function parseScenariosMd(text) {
  if (typeof text !== "string" || text.length > MAX_FILE) throw new Error("scenarios.md is too large");
  const scenarios = [];
  const errors = [];
  const sections = text.split(/^## /m).slice(1);
  for (const sec of sections) {
    const lines = sec.split("\n");
    const heading = lines.shift().replace(/^\d+\.\s*/, "").trim();
    const obj = { title_en: heading, vocab: [] };
    let inVocab = false;
    for (const line of lines) {
      if (/^vocab:\s*$/.test(line)) {
        inVocab = true;
        continue;
      }
      if (inVocab) {
        const m = line.match(/^-\s+(.+?)\s+=\s+(.+)$/);
        if (m) obj.vocab.push({ ja: parseMarkup(m[1]), en: m[2].trim() });
        continue;
      }
      const kv = line.match(/^([a-z_]+):\s*(.*)$/);
      if (!kv) continue;
      if (kv[1] === "ja") obj.title_ja = parseMarkup(kv[2]);
      else obj[kv[1]] = kv[2];
    }
    try {
      scenarios.push(validateScenario(obj));
    } catch (e) {
      errors.push(`${heading}: ${e.message}`);
    }
  }
  return { scenarios, errors };
}

export function serializeScenariosMd(scenarios) {
  const parts = [
    "# Scenarios",
    "",
    "Exported from the Japanese tutor. Format: `{漢字|かんじ}` marks kanji with its reading.",
    "",
  ];
  scenarios.forEach((s, i) => {
    parts.push(
      `## ${i + 1}. ${s.title_en}`,
      `id: ${s.id}`,
      ...(s.category ? [`category: ${s.category}`] : []),
      `ja: ${toMarkup(s.title_ja)}`,
      `setting: ${s.setting}`,
      `tutor_role: ${s.tutor_role}`,
      `start: ${s.start}`,
      `end: ${s.end}`,
      "vocab:",
      ...s.vocab.map((v) => `- ${toMarkup(v.ja)} = ${v.en}`),
      "",
    );
  });
  return parts.join("\n");
}

/** Text block describing the scenario, appended to the system prompt. */
export function scenarioBrief(scenario, { mode, topic } = {}) {
  if (mode === "freestyle" || !scenario) {
    return [
      "MODE: freestyle (no fixed scenario).",
      `Topic: ${topic?.trim() ? topic.trim() : "anything everyday or workplace-related; follow the learner's lead"}.`,
      "Set scenario_complete to true only if the learner asks to finish. The learner's first message may be [START].",
      "There are no target vocabulary items; use vocab_used: [].",
    ].join("\n");
  }
  return [
    "MODE: scenario",
    `Title: ${scenario.title_en} (${plainText(scenario.title_ja)})`,
    `Setting: ${scenario.setting}`,
    `Your role: ${scenario.tutor_role}`,
    `Start point: ${scenario.start}`,
    `End condition: ${scenario.end}`,
    "Target vocabulary (index. word = meaning):",
    ...scenario.vocab.map((v, i) => `${i}. ${plainText(v.ja)} = ${v.en}`),
  ].join("\n");
}
