// Short task prompts for the non-chat calls. The tutor's own behaviour lives in tutor-prompt.md.

const SEGMENT_RULES = `Japanese text is an array of segments {"t": text, "r": reading-or-null}. Every segment whose t contains kanji must have r = the full hiragana reading of that t; kana, punctuation and English go in segments with r null. Split so that okurigana sits in its own r-null segment (e.g. 食べます = {"t":"食","r":"た"},{"t":"べます","r":null}). Never guess a reading: if unsure, use kana or a more common word.`;

const SCORING_BODY = (TAIL) => `You are scoring a Japanese practice session for an English-speaking learner of business and general Japanese. You are given a transcript: each learner line with the tutor's verdict (ok / corrected / needs_clarification) and the corrected form.

Score three axes from 0 to 100, as integers:
- grammar: accuracy of particles, conjugation, word order, vocabulary choice.
- politeness: appropriateness of 丁寧語 / 敬語 for the setting (not too casual, not over-formal or misused).
- expression: naturalness, range, fluency, and how well the learner achieved the scenario's goal.

Use the whole range honestly (a session with many errors should score well below 80; do not inflate). Base scores only on the transcript. Count a needs_clarification turn as neutral. Give each axis a one-to-two sentence comment in plain English, then a two-to-three sentence summary and one concrete next focus. ${TAIL}`;

export const REFRESH_PROMPT = `You write role-play scenarios for practising conversational business and general Japanese. You are given the current scenarios as JSON. Return fresh variants of the same scenarios.

For each scenario you are asked to refresh:
- Keep the same "id" and the same theme/situation type, but change the concrete details (people, company, product, place, time, complication) so it does not feel stale.
- Keep it playable in about five minutes of real conversation (8-14 learner turns), with a clear start point (what happens first) and a clear end condition (what means it is finished).
- Introduce 1-3 NEW target vocabulary items appropriate for the scene, none of which appear in the "avoid" list. Each vocab item has "ja" (segments, every kanji with a reading) and "en" (a short English meaning).
- Fields title_en, setting, tutor_role, start, end and every vocab "en" are plain English strings and MUST NOT contain any Japanese kanji. If you need to mention a Japanese word there, write it in hiragana or katakana only.
- title_ja is a short Japanese title as segments.

${SEGMENT_RULES}`;

export const REPAIR_PROMPT = `You add furigana. You are given items, each with an id, a "text" (a Japanese word or phrase containing kanji) and its "context" (the sentence it appears in). For each item return the correct hiragana reading of that exact text as used in the context (the whole text, including any digits or okurigana inside it). Only give a reading you are certain of. Never guess: if the text is a rare kanji, an uncommon name, an ateji or anything whose reading is ambiguous in this context, return null as its reading for that item. A reading the learner sees must be right, and a visible gap is better than a wrong reading. Return one fix per item.`;

export const SCORING_PROMPT = SCORING_BODY(`Comments, summary and next_focus are segment arrays: quote any Japanese with readings.\n\n${SEGMENT_RULES}`);
/** Same task when the app adds furigana itself: plain strings, no segments, no readings. */
export const SCORING_PROMPT_PLAIN = SCORING_BODY(`Comments, summary and next_focus are plain strings. Write any Japanese as ordinary text; do not add readings or furigana (the app adds them).`);

/** Extra system block for chat turns when the app adds furigana itself. It overrides the "Furigana rules" section. */
export const PLAIN_TEXT_NOTE = `READINGS ARE ADDED BY THE APP. Ignore the "Furigana rules" section above and the segment format. Every text field is a plain string: write Japanese as ordinary text with kanji as usual and no readings, no furigana markup, and no romaji for Japanese words. The "original" field does not exist; do not output it. All other rules (status, correction, explanation, reply, vocab_used, scenario_complete, keeping to the scenario) still apply. Prefer common words: the app reads kanji from a dictionary, so uncommon names and rare kanji are slower to read for the learner.`;
