// localStorage wrapper plus pure helpers for scores, streaks, vocab and backups.
// The API key is never stored here. Export uses an allow-list of keys, so nothing else can leak.
import { localDate, addDays, isRealDate, isClockTime } from "./dates.js";
import { validateScenario, isScenarioId } from "./scenarios.js";
import { normalizeSegments, plainText } from "./furigana.js";
import { looksLikeKey } from "./redact.js";
import { providerById, isValidModelName } from "./providers.js";

const NS = "jt:";
let READ_GUARD = {}; // per-key shape guards for reads, filled in below the record validators
export const BACKUP_KEYS = ["scenarios", "scores", "vocab", "settings", "mistakes", "deletedMistakes"];
export const MAX_MISTAKES = 1000;
export const MAX_TOMBSTONES = 1000;
export const MAX_SCORES = 2000;
// The import cap. Browser storage holds roughly 5 million characters per origin, and a pretty-printed backup of a
// full store is a few times that, so the cap sits well above any history this app can hold (tested at maximum size).
export const MAX_BACKUP = 16_000_000;

export const DEFAULT_SETTINGS = {
  reminderEnabled: false,
  reminderTime: "19:00",
  idleMinutes: 30,
  refreshOnLoad: true,
  furigana: true,
  speak: false,
  turnDetails: true, // show the collapsed "Turn details" line under each tutor reply
  readings: "local", // where furigana readings come from: "local" dictionary first, or "model" only
  lastReminderDate: "",
  models: {}, // preferred model per provider id (not secret)
};

function cleanModels(m) {
  const out = {};
  if (m && typeof m === "object") {
    for (const [id, name] of Object.entries(m)) {
      if (providerById(id) && typeof name === "string" && (name === "" || isValidModelName(name))) out[id] = name;
    }
  }
  return out;
}

/**
 * localStorage wrapper. Reads never throw (a missing or corrupt value gives the fallback). Writes never throw either:
 * a full or blocked store (QuotaExceededError, private mode, disabled storage) makes `set` return false, remembers the
 * failure in `lastError`, and calls `onError(key, error)` so the UI can tell the learner, instead of an exception
 * escaping into a click handler or render.
 */
export function createStore(backend = globalThis.localStorage, { onError } = {}) {
  const store = {
    lastError: null,
    /** The stored value exactly as parsed, without the shape guard (boot repair and import rollback need to see it). */
    getUnguarded(key, fallback = null) {
      try {
        const raw = backend.getItem(NS + key);
        return raw == null ? fallback : JSON.parse(raw);
      } catch {
        return fallback;
      }
    },
    get(key, fallback = null) {
      try {
        const raw = backend.getItem(NS + key);
        if (raw == null) return fallback;
        const value = JSON.parse(raw);
        return READ_GUARD[key] ? READ_GUARD[key](value) : value;
      } catch {
        return fallback;
      }
    },
    /** @returns {boolean} true if the value was saved. `quiet` skips the onError banner (the caller reports it itself). */
    set(key, value, { quiet = false } = {}) {
      try {
        backend.setItem(NS + key, JSON.stringify(value));
        store.lastError = null;
        return true;
      } catch (e) {
        store.lastError = { key, name: String(e?.name ?? "Error") };
        try { if (!quiet) onError?.(key, e); } catch { /* a failing error handler must not become the next error */ }
        return false;
      }
    },
    remove(key) {
      try {
        backend.removeItem(NS + key);
        return true;
      } catch {
        return false;
      }
    },
  };
  return store;
}

// ---- scores ----------------------------------------------------------------

const clamp = (n) => Math.max(0, Math.min(100, Math.round(Number(n) || 0)));
const int = (v, max) => Math.max(0, Math.min(max, Math.trunc(Number(v) || 0)));
const isDate = isRealDate;

export function makeScoreRecord({ scenario, mode, grammar, politeness, expression, summary }, now = new Date()) {
  const g = clamp(grammar);
  const p = clamp(politeness);
  const e = clamp(expression);
  return {
    date: localDate(now),
    ts: now.getTime(),
    scenarioId: mode === "freestyle" ? "freestyle" : scenario.id,
    title: mode === "freestyle" ? "Freestyle" : scenario.title_en,
    grammar: g,
    politeness: p,
    expression: e,
    total: Math.round((g + p + e) / 3),
    summary: String(summary ?? "").slice(0, 400),
  };
}

export function validateScoreRecord(r) {
  if (!r || typeof r !== "object") throw new Error("bad score");
  if (!isDate(r.date)) throw new Error("bad score date");
  return {
    date: r.date,
    ts: Number(r.ts) || 0,
    scenarioId: String(r.scenarioId ?? "").slice(0, 40),
    title: String(r.title ?? "").slice(0, 120),
    grammar: clamp(r.grammar),
    politeness: clamp(r.politeness),
    expression: clamp(r.expression),
    total: clamp(r.total),
    summary: String(r.summary ?? "").slice(0, 400),
  };
}

export function practicedToday(scores, now = new Date()) {
  const today = localDate(now);
  return scores.some((s) => s.date === today);
}

/** Consecutive practice days ending today (or yesterday, if you haven't practised yet today). */
export function streak(scores, now = new Date()) {
  const days = new Set(scores.map((s) => s.date));
  let day = localDate(now);
  if (!days.has(day)) day = addDays(day, -1);
  let n = 0;
  while (days.has(day)) {
    n++;
    day = addDays(day, -1);
  }
  return n;
}

export function averages(scores) {
  if (!scores.length) return { grammar: 0, politeness: 0, expression: 0, total: 0 };
  const avg = (k) => Math.round(scores.reduce((a, s) => a + s[k], 0) / scores.length);
  return { grammar: avg("grammar"), politeness: avg("politeness"), expression: avg("expression"), total: avg("total") };
}

// ---- mistakes (the Revision section) ------------------------------------------------

/** A collision-resistant id: a random UUID (lower-case hex and hyphens), or 128 random bits if randomUUID is missing. */
export function newMistakeId(c = globalThis.crypto) {
  if (typeof c?.randomUUID === "function") return c.randomUUID();
  if (typeof c?.getRandomValues === "function") return Array.from(c.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  throw new Error("No secure random source is available to make a mistake id.");
}

export function makeMistakeRecord({ scenario, mode, original, correction, explanation }, now = new Date()) {
  const ts = now.getTime();
  return {
    id: newMistakeId(),
    ts,
    date: localDate(now),
    scenarioId: mode === "freestyle" ? "freestyle" : scenario.id,
    title: mode === "freestyle" ? "Freestyle" : scenario.title_en,
    original,
    correction,
    explanation,
    learned: false,
    drill: null,
    updatedAt: ts,
  };
}

const MISTAKE_ID_RE = /^[a-z0-9-]{4,64}$/; // old ids were 4-32 chars of [a-z0-9]; new ones are UUIDs
const MISTAKE_ID = { test: (id) => typeof id === "string" && MISTAKE_ID_RE.test(id) }; // a string only: String({}) is "undefined", which would pass

export function validateMistakeRecord(r) {
  if (!r || typeof r !== "object") throw new Error("bad mistake");
  if (!MISTAKE_ID.test(r.id)) throw new Error("bad mistake id");
  if (!isDate(r.date)) throw new Error("bad mistake date");
  return {
    id: r.id,
    ts: Number(r.ts) || 0,
    date: r.date,
    scenarioId: String(r.scenarioId ?? "").slice(0, 40),
    title: String(r.title ?? "").slice(0, 120),
    original: normalizeSegments(r.original, "original"),
    correction: normalizeSegments(r.correction, "correction"),
    explanation: normalizeSegments(r.explanation ?? [], "explanation"),
    learned: r.learned === true,
    drill: validateDrill(r.drill),
    updatedAt: Number(r.updatedAt) || Number(r.ts) || 0,
  };
}

// Fix-it drill progress on one mistake: Leitner box, next due date, and a tally.
// `hints` counts answers given after looking at the hint; `retry` is true after a right answer that used the hint,
// until the learner answers it right again without one.
function validateDrill(d) {
  if (!d || typeof d !== "object") return null;
  return { box: int(d.box, 5), due: isDate(d.due) ? d.due : localDate(), right: int(d.right, 9999), wrong: int(d.wrong, 9999), overrides: int(d.overrides, 9999), last: isDate(d.last) ? d.last : null, hints: int(d.hints, 9999), retry: d.retry === true };
}

/** After this many right answers in a row (box 3), a mistake counts as learned. */
export const DRILL_LEARNED_BOX = 3;

/** Mistakes worth drilling today: not learned, and never drilled or due. */
export function dueMistakes(list, now = new Date()) {
  const today = localDate(now);
  return list.filter((m) => !m.learned && (!m.drill || m.drill.due <= today));
}

/**
 * Record a drill result. Right moves the mistake up a box (and it becomes "learned" at DRILL_LEARNED_BOX);
 * wrong sends it back to box 0, due today, and re-opens it if it had been marked learned.
 * `overridden` records that the learner overrode the automatic grade.
 * `hinted`: the learner looked at the hint first. A hinted right answer is recorded (hints, last) but does NOT advance
 * the schedule: the box, right-count and due date stay as they were, the mistake stays due today and is flagged
 * `retry`, so it goes to the back of the queue until it is answered right without a hint. A hinted wrong answer is
 * just a wrong answer.
 */
export function gradeMistake(list, id, correct, { overridden = false, hinted = false } = {}, now = new Date()) {
  const today = localDate(now);
  return list.map((m) => {
    if (m.id !== id) return m;
    const d = m.drill ?? { box: 0, due: today, right: 0, wrong: 0, overrides: 0, last: null, hints: 0, retry: false };
    if (correct && hinted) {
      const drill = { ...d, due: m.drill ? d.due : today, overrides: d.overrides + (overridden ? 1 : 0), last: today, hints: (d.hints ?? 0) + 1, retry: true };
      return { ...m, drill, updatedAt: now.getTime() };
    }
    const box = correct ? Math.min(5, d.box + 1) : 0;
    const drill = {
      box,
      due: addDays(today, correct ? INTERVALS[box] || 1 : 0),
      right: d.right + (correct ? 1 : 0),
      wrong: d.wrong + (correct ? 0 : 1),
      overrides: d.overrides + (overridden ? 1 : 0),
      last: today,
      hints: (d.hints ?? 0) + (hinted ? 1 : 0),
      retry: false, // an unaided right answer clears it, and a wrong one restarts the mistake from box 0
    };
    return { ...m, drill, learned: correct ? m.learned || box >= DRILL_LEARNED_BOX : false, updatedAt: now.getTime() };
  });
}

/**
 * The mistakes to drill, in order: oldest due first, with mistakes that were only right *with a hint* at the back.
 * `all` drills every unlearned mistake, not just the ones due today.
 */
export function drillQueue(list, { all = false, max = 12 } = {}, now = new Date()) {
  const pool = all ? list.filter((m) => !m.learned) : dueMistakes(list, now);
  const retry = (m) => (m.drill?.retry ? 1 : 0);
  return [...pool].sort((x, y) => retry(x) - retry(y) || (x.drill?.due ?? "").localeCompare(y.drill?.due ?? "") || x.ts - y.ts).slice(0, max);
}

export const addMistake = (list, rec) => [...list, rec].slice(-MAX_MISTAKES);

// ---- deleting a mistake: the deletion is remembered so backups carry it ----------------------------

/** A list of {id, at}: unknown shapes are dropped, newest MAX_TOMBSTONES kept, one entry per id. */
export function validateTombstones(list) {
  if (list == null) return [];
  if (!Array.isArray(list) || list.length > 5000) throw new Error("Bad deleted-mistakes list.");
  const byId = new Map();
  for (const t of list) {
    if (!t || typeof t !== "object" || !MISTAKE_ID.test(t.id)) throw new Error("Bad deleted mistake.");
    const at = Number(t.at) || 0;
    if (!byId.has(t.id) || at > byId.get(t.id)) byId.set(t.id, at);
  }
  return [...byId].map(([id, at]) => ({ id, at })).sort((a, b) => a.at - b.at).slice(-MAX_TOMBSTONES);
}

/** Remove one mistake and record that it was deleted. Pure: returns the new mistakes and tombstones. */
export function deleteMistake(list, tombstones, id, now = new Date()) {
  if (!list.some((m) => m.id === id)) return { mistakes: list, tombstones };
  return { mistakes: list.filter((m) => m.id !== id), tombstones: validateTombstones([...tombstones, { id, at: now.getTime() }]) };
}

export function setLearned(list, id, learned, now = new Date()) {
  return list.map((m) => (m.id === id ? { ...m, learned, updatedAt: now.getTime() } : m));
}

/** Filter helper for the Revision page. */
export function filterMistakes(list, { filter = "todo", scenario = "all", q = "" } = {}) {
  const needle = q.trim().toLowerCase();
  return list.filter((m) => {
    if (filter === "todo" && m.learned) return false;
    if (filter === "learned" && !m.learned) return false;
    if (scenario !== "all" && m.scenarioId !== scenario) return false;
    if (!needle) return true;
    return [m.original, m.correction, m.explanation].some((segs) => plainText(segs).toLowerCase().includes(needle));
  });
}

// ---- vocab bank (simple Leitner boxes) ---------------------------------------

const INTERVALS = [0, 1, 2, 4, 8, 16];

export function vocabKey(ja) {
  return plainText(ja);
}

export function validateVocabRecord(v) {
  if (!v || typeof v !== "object") throw new Error("bad vocab");
  return {
    ja: normalizeSegments(v.ja, "vocab word"),
    en: String(v.en ?? "").slice(0, 160),
    box: Math.max(0, Math.min(5, Math.trunc(Number(v.box) || 0))),
    due: isDate(v.due) ? v.due : localDate(),
    seen: Math.max(0, Math.trunc(Number(v.seen) || 0)),
  };
}

/** Add words to the bank (no duplicates). Returns the new bank. */
export function addVocab(bank, words, now = new Date()) {
  const next = bank.map((v) => ({ ...v }));
  for (const w of words) {
    const key = vocabKey(w.ja);
    const existing = next.find((v) => vocabKey(v.ja) === key);
    if (existing) {
      existing.seen += 1;
    } else {
      next.push({ ja: w.ja, en: w.en, box: 0, due: localDate(now), seen: 1 });
    }
  }
  return next;
}

export function dueVocab(bank, now = new Date()) {
  const today = localDate(now);
  return bank.filter((v) => v.due <= today);
}

export function gradeVocab(rec, good, now = new Date()) {
  const box = good ? Math.min(5, rec.box + 1) : 0;
  return { ...rec, box, due: addDays(localDate(now), INTERVALS[box] || 1) };
}

// ---- "New!" flags: scenarios regenerated after you finished them, until you start them ----------

export function getNewIds(store) {
  const ids = store.get("newIds", []);
  return Array.isArray(ids) ? ids.filter(isScenarioId) : [];
}

export function addNewId(store, id) {
  if (!isScenarioId(id)) return;
  const ids = getNewIds(store);
  if (!ids.includes(id)) store.set("newIds", [...ids, id].slice(-50));
}

export function clearNewId(store, id) {
  const ids = getNewIds(store);
  if (ids.includes(id)) store.set("newIds", ids.filter((x) => x !== id));
}

// ---- shape guards: wrong-shaped stored values never reach a view -----------------------------------------------
// Cheap structural checks applied on every read of these keys (the full validation runs once at boot, in
// sanitizeStore). A value of the wrong shape reads as an empty list, and a list drops items that aren't records.
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const segsOk = (a) => Array.isArray(a) && a.every((x) => isObj(x) && typeof x.t === "string");
const scoreOk = (r) => isObj(r) && isDate(r.date) && ["grammar", "politeness", "expression", "total"].every((k) => Number.isFinite(r[k])) && typeof r.title === "string";
const mistakeOk = (m) => isObj(m) && MISTAKE_ID.test(m.id) && isDate(m.date) && segsOk(m.original) && segsOk(m.correction) && segsOk(m.explanation ?? []) && (m.drill == null || (isObj(m.drill) && isDate(m.drill.due)));
const vocabOk = (v) => isObj(v) && segsOk(v.ja) && typeof v.en === "string" && isDate(v.due) && Number.isFinite(v.box);
const listOf = (ok) => (value) => (Array.isArray(value) ? value.filter(ok) : []);
READ_GUARD = {
  scores: listOf(scoreOk),
  mistakes: listOf(mistakeOk),
  vocab: listOf(vocabOk),
  deletedMistakes: listOf((t) => isObj(t) && MISTAKE_ID.test(t.id)),
  scenarios: (v) => (Array.isArray(v) ? v : []),
  settings: (v) => (isObj(v) ? v : {}),
};

const ABSENT = Symbol("absent");
const tolerant = (validate) => (items) => {
  const kept = [];
  for (const item of items) {
    try { kept.push(validate(item)); } catch { /* dropped; counted by the caller */ }
  }
  return kept;
};
const tombstone = (t) => {
  if (!isObj(t) || !MISTAKE_ID.test(t.id)) throw new Error("bad tombstone");
  return { id: t.id, at: Number(t.at) || 0 };
};
const SANITIZERS = {
  scores: { each: tolerant(validateScoreRecord), cap: MAX_SCORES, what: "scores" },
  mistakes: { each: tolerant(validateMistakeRecord), cap: MAX_MISTAKES, what: "mistakes" },
  vocab: { each: tolerant(validateVocabRecord), cap: 5000, what: "vocabulary words" },
  deletedMistakes: { each: tolerant(tombstone), cap: MAX_TOMBSTONES, what: "deleted-mistake records" },
};

/**
 * Boot check of everything the views read. Each stored list is validated record by record: unusable records are
 * dropped, and a value that isn't a list at all becomes an empty list. Before anything is changed the original value is
 * copied to `quarantine:<key>` (not part of backups), so nothing is lost silently. Settings of the wrong shape are
 * quarantined and replaced by the defaults the same way.
 * @returns {{key:string, what:string, kept:number, dropped:number, quarantined:boolean}[]} one entry per repaired key
 */
export function sanitizeStore(store) {
  const report = [];
  const quarantine = (key, raw) => store.set(`quarantine:${key}`, { at: new Date().toISOString(), value: raw }, { quiet: true });
  for (const [key, { each, cap, what }] of Object.entries(SANITIZERS)) {
    const raw = store.getUnguarded(key, null);
    if (raw === null) continue;
    let kept;
    let dropped;
    if (!Array.isArray(raw)) { kept = []; dropped = 1; }
    else {
      kept = each(raw);
      dropped = raw.length - kept.length;
      if (key === "mistakes" || key === "deletedMistakes") {
        const seen = new Set();
        const before = kept.length;
        kept = kept.filter((r) => (seen.has(r.id) ? false : seen.add(r.id)));
        dropped += before - kept.length;
      }
      if (kept.length > cap) kept = kept.slice(-cap); // the same caps the app applies when it writes
    }
    if (!dropped) {
      // nothing unusable, but a record was normalised (a bad due date reset to today, say): save that quietly
      if (JSON.stringify(kept) !== JSON.stringify(raw)) store.set(key, kept, { quiet: true });
      continue;
    }
    const quarantined = quarantine(key, raw);
    store.set(key, kept, { quiet: true });
    report.push({ key, what, kept: kept.length, dropped, quarantined });
  }
  const s = store.getUnguarded("settings", null);
  if (s !== null && !isObj(s)) {
    const quarantined = quarantine("settings", s);
    store.remove("settings");
    report.push({ key: "settings", what: "settings", kept: 0, dropped: 1, quarantined });
  }
  return report;
}

/** One sentence for the banner after sanitizeStore repaired something. */
export function describeRepairs(report) {
  if (!report.length) return "";
  const parts = report.map((r) => (r.key === "settings" ? "your settings were unreadable and the defaults are in use" : `${r.dropped} of ${r.kept + r.dropped} ${r.what} couldn't be read`));
  const kept = report.every((r) => r.quarantined) ? "The original data was set aside in this browser (not deleted)." : "The original data could not be set aside (storage is full): export a backup if you have one.";
  return `Some saved data had the wrong shape and was repaired: ${parts.join("; ")}. ${kept}`;
}

// ---- backup: export ----------------------------------------------------------------------------------------------

export function exportBackup(store, now = new Date()) {
  const data = { app: "japanese-tutor", version: 1, exportedAt: now.toISOString() };
  for (const k of BACKUP_KEYS) data[k] = store.get(k, null);
  let text = JSON.stringify(data, null, 2); // readable by default; compact only if that is what keeps it importable
  if (text.length > MAX_BACKUP) text = JSON.stringify(data);
  if (text.length > MAX_BACKUP) {
    throw new Error(`This backup would be ${(text.length / 1e6).toFixed(1)} MB, over the ${(MAX_BACKUP / 1e6).toFixed(0)} MB limit the importer accepts, so no file was made. Delete old mistakes or scores, then export again.`);
  }
  if (looksLikeKey(text)) throw new Error("Refusing to export: key-like text found in data.");
  return text;
}

/** Validate untrusted settings; unknown keys are dropped. Throws if it isn't an object. */
export function validateSettings(s) {
  if (!s || typeof s !== "object" || Array.isArray(s)) throw new Error("Bad settings.");
  return {
    ...DEFAULT_SETTINGS,
    reminderEnabled: s.reminderEnabled === true,
    reminderTime: isClockTime(s.reminderTime) ? s.reminderTime : DEFAULT_SETTINGS.reminderTime,
    idleMinutes: Math.max(1, Math.min(240, Math.trunc(Number(s.idleMinutes)) || 30)),
    refreshOnLoad: s.refreshOnLoad !== false,
    furigana: s.furigana !== false,
    speak: s.speak === true,
    turnDetails: s.turnDetails !== false,
    readings: s.readings === "model" ? "model" : "local",
    lastReminderDate: isDate(s.lastReminderDate) ? s.lastReminderDate : "",
    models: cleanModels(s.models),
  };
}

/** Settings as stored, validated: anything missing, malformed or out of range falls back to the defaults. */
export function loadSettings(store) {
  try {
    return validateSettings(store.get("settings", {}));
  } catch {
    return validateSettings({});
  }
}


// ---- backup: import (validate, plan, then apply atomically) --------------------------------------------------------

/** Validate untrusted backup text. Throws on any problem; nothing is written. */
function parseBackup(text) {
  if (typeof text !== "string" || text.length > MAX_BACKUP) throw new Error("Backup file is too large.");
  if (looksLikeKey(text)) throw new Error("Backup contains key-like text and was rejected.");
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("Backup file is not valid JSON.");
  }
  if (!data || data.app !== "japanese-tutor" || data.version !== 1) throw new Error("Not a Japanese tutor backup.");
  const out = {};
  if (data.scenarios != null) {
    if (!Array.isArray(data.scenarios) || data.scenarios.length > 50) throw new Error("Bad scenarios in backup.");
    out.scenarios = data.scenarios.map(validateScenario);
  }
  if (data.scores != null) {
    if (!Array.isArray(data.scores) || data.scores.length > 5000) throw new Error("Bad scores in backup.");
    out.scores = data.scores.map(validateScoreRecord).slice(-MAX_SCORES);
  }
  if (data.vocab != null) {
    if (!Array.isArray(data.vocab) || data.vocab.length > 5000) throw new Error("Bad vocab in backup.");
    out.vocab = data.vocab.map(validateVocabRecord);
  }
  if (data.mistakes != null) {
    if (!Array.isArray(data.mistakes) || data.mistakes.length > 5000) throw new Error("Bad mistakes in backup.");
    out.mistakes = data.mistakes.map(validateMistakeRecord).slice(-MAX_MISTAKES);
  }
  if (data.settings != null) out.settings = validateSettings(data.settings);
  if (data.deletedMistakes != null) out.deletedMistakes = validateTombstones(data.deletedMistakes);
  return { out, exportedAt: typeof data.exportedAt === "string" ? data.exportedAt : null };
}

// Record identity: a mistake is its id, a vocabulary word is its text, a score is when and what it was.
const scoreKey = (r) => `${r.ts}|${r.date}|${r.scenarioId}|${r.total}`;
const wordKey = (v) => vocabKey(v.ja);

/** Union by identity. Scores are append-only, so a record is either the same or a different session. */
export function mergeScores(current, incoming) {
  const seen = new Set();
  const all = [...current, ...incoming].filter((r) => (seen.has(scoreKey(r)) ? false : seen.add(scoreKey(r))));
  return all.map((r, i) => ({ r, i })).sort((a, b) => a.r.ts - b.r.ts || a.r.date.localeCompare(b.r.date) || a.i - b.i).map((x) => x.r).slice(-MAX_SCORES);
}

/** Union by id; where both have the mistake, the one edited (graded, marked learned) most recently wins. */
export function mergeMistakes(current, incoming) {
  const byId = new Map(current.map((m) => [m.id, m]));
  for (const m of incoming) {
    const have = byId.get(m.id);
    if (!have || m.updatedAt > have.updatedAt) byId.set(m.id, m);
  }
  return [...byId.values()].sort((a, b) => a.ts - b.ts).slice(-MAX_MISTAKES);
}

/** Union by word. For a word in both, the copy with the later due date (the more recently reviewed) wins; `seen` is the larger. */
export function mergeVocab(current, incoming) {
  const byKey = new Map(current.map((v) => [wordKey(v), v]));
  for (const v of incoming) {
    const have = byKey.get(wordKey(v));
    if (!have) { byKey.set(wordKey(v), v); continue; }
    const win = v.due > have.due || (v.due === have.due && v.box > have.box) ? v : have;
    byKey.set(wordKey(v), { ...win, seen: Math.max(v.seen, have.seen) });
  }
  return [...byKey.values()];
}

/** Tolerant (never throws): bad entries are dropped, one per id, newest MAX_TOMBSTONES kept. */
export function cleanTombstones(items) {
  return validateTombstones(READ_GUARD.deletedMistakes(items));
}

const list = (store, key) => { const v = store.get(key, []); return Array.isArray(v) ? v : []; };
const latestDay = (scores, mistakes) => [...scores.map((s) => s.date), ...mistakes.map((m) => m.date)].sort().pop() ?? null;

function stage(store, parsed, mode) {
  const cur = { scenarios: list(store, "scenarios"), scores: list(store, "scores"), vocab: list(store, "vocab"), mistakes: list(store, "mistakes") };
  const inc = parsed.out;
  const out = {};
  if (mode === "replace") Object.assign(out, inc);
  else {
    if (inc.scenarios) out.scenarios = cur.scenarios.length ? [...cur.scenarios, ...inc.scenarios.filter((s) => !cur.scenarios.some((c) => c.id === s.id))].slice(0, 50) : inc.scenarios;
    if (inc.scores) out.scores = mergeScores(cur.scores, inc.scores);
    if (inc.vocab) out.vocab = mergeVocab(cur.vocab, inc.vocab);
    if (inc.mistakes) out.mistakes = mergeMistakes(cur.mistakes, inc.mistakes);
    // settings carry no timestamps, so the ones already here win; a browser with none stored takes the backup's
    if (inc.settings && !Object.keys(store.get("settings", {})).length) out.settings = inc.settings;
  }
  // A deleted mistake stays deleted: ids deleted here, or listed as deleted in the file, are dropped from whatever
  // mistakes end up stored, even if an older backup still contains them.
  const tombstones = validateTombstones([...cleanTombstones(store.get("deletedMistakes", [])), ...(inc.deletedMistakes ?? [])]);
  if (tombstones.length) {
    const gone = new Set(tombstones.map((t) => t.id));
    const mistakes = out.mistakes ?? cur.mistakes;
    const kept = mistakes.filter((m) => !gone.has(m.id));
    if (out.mistakes || kept.length !== mistakes.length) out.mistakes = kept;
    out.deletedMistakes = tombstones;
  }
  return out;
}

/**
 * Read and validate a backup against what is stored now. Writes nothing. The plan holds both outcomes staged (`merge`,
 * `replace`) plus what a learner needs to choose: counts and latest-practice dates on each side, how much a replace
 * would discard, and how many records a merge adds.
 */
export function planImport(store, text) {
  const parsed = parseBackup(text);
  const cur = { scores: list(store, "scores"), mistakes: list(store, "mistakes"), vocab: list(store, "vocab") };
  const inc = { scores: parsed.out.scores ?? [], mistakes: parsed.out.mistakes ?? [], vocab: parsed.out.vocab ?? [] };
  const incIds = new Map(inc.mistakes.map((m) => [m.id, m]));
  const incWords = new Map(inc.vocab.map((v) => [wordKey(v), v]));
  const incScores = new Set(inc.scores.map(scoreKey));
  const wouldLose = {
    scores: parsed.out.scores ? cur.scores.filter((r) => !incScores.has(scoreKey(r))).length : 0,
    mistakes: parsed.out.mistakes ? cur.mistakes.filter((m) => !incIds.has(m.id) || incIds.get(m.id).updatedAt < m.updatedAt).length : 0,
    vocab: parsed.out.vocab ? cur.vocab.filter((v) => !incWords.has(wordKey(v)) || incWords.get(wordKey(v)).due < v.due).length : 0,
  };
  const merge = stage(store, parsed, "merge");
  const added = {
    scores: (merge.scores ?? cur.scores).length - cur.scores.length,
    mistakes: (merge.mistakes ?? cur.mistakes).length - cur.mistakes.length,
    vocab: (merge.vocab ?? cur.vocab).length - cur.vocab.length,
  };
  const currentLatest = latestDay(cur.scores, cur.mistakes);
  const backupLatest = latestDay(inc.scores, inc.mistakes);
  return {
    exportedAt: parsed.exportedAt,
    current: { scores: cur.scores.length, mistakes: cur.mistakes.length, vocab: cur.vocab.length, latest: currentLatest },
    incoming: { scores: inc.scores.length, mistakes: inc.mistakes.length, vocab: inc.vocab.length, latest: backupLatest },
    wouldLose, added,
    hasHistory: cur.scores.length + cur.mistakes.length + cur.vocab.length > 0,
    stale: !!(currentLatest && backupLatest && backupLatest < currentLatest) || (!!currentLatest && !backupLatest),
    staged: { merge, replace: stage(store, parsed, "replace") },
  };
}

const lossCount = (plan) => plan.wouldLose.scores + plan.wouldLose.mistakes + plan.wouldLose.vocab;

/** What a replace would discard, in words; the confirm prompt and the guard error both use it. */
export function describeReplaceLoss(plan) {
  const l = plan.wouldLose;
  const n = (k, one, many) => (l[k] ? `${l[k]} ${l[k] === 1 ? one : many}` : null);
  const bits = [n("scores", "score", "scores"), n("mistakes", "mistake", "mistakes"), n("vocab", "word", "words")].filter(Boolean);
  const dates = plan.stale && plan.current.latest ? ` This backup is older than what is here (latest practice ${plan.incoming.latest ?? "none"} in the backup, ${plan.current.latest} here).` : "";
  return `${bits.length ? `Replacing would discard ${bits.join(", ")} that are missing from, or newer than, the backup.` : "Replacing would not discard any records."}${dates}`;
}

export class ImportError extends Error {
  constructor(message, code, details = {}) {
    super(message);
    this.name = "ImportError";
    this.code = code;
    Object.assign(this, details);
  }
}

/**
 * Write a staged import all-or-nothing. Every key is written in turn; if any write fails (storage full or blocked), the
 * keys already written are put back as they were and the import fails with the store as it was before.
 */
function commit(store, staged) {
  const keys = Object.keys(staged);
  const before = new Map(keys.map((k) => [k, store.getUnguarded(k, ABSENT)]));
  const touched = [];
  for (const k of keys) {
    touched.push(k);
    if (store.set(k, staged[k], { quiet: true })) continue;
    const stuck = [];
    for (const t of touched) {
      const prior = before.get(t);
      const ok = prior === ABSENT ? store.remove(t) : store.set(t, prior, { quiet: true });
      if (!ok) stuck.push(t);
    }
    throw new ImportError(
      stuck.length
        ? `Import failed: browser storage is full or blocked, and ${stuck.join(", ")} could not be restored to what it was. Export a backup of this browser now if you can.`
        : "Import failed: browser storage is full or blocked, so nothing was imported. Your existing data is unchanged. Free some space and try again.",
      stuck.length ? "partial" : "quota", { failedKey: k, stuck });
  }
  return Object.fromEntries(keys.map((k) => [k, Array.isArray(staged[k]) ? staged[k].length : 1]));
}

/** Apply a plan from planImport. `mode`: "merge" (default, loses nothing) or "replace" (the backup becomes the history). */
export function applyImport(store, plan, mode = "merge") {
  if (mode !== "merge" && mode !== "replace") throw new Error("Unknown import mode.");
  return commit(store, plan.staged[mode]);
}

/**
 * Validate and import a backup in one call. Merges by default; "replace" over history it would discard throws
 * (code "confirm") unless `confirmed` is true. Throws ImportError if storage can't hold it, with the store unchanged.
 */
export function importBackup(store, text, { mode = "merge", confirmed = false } = {}) {
  const plan = planImport(store, text);
  if (mode === "replace" && !confirmed && plan.hasHistory && (plan.stale || lossCount(plan) > 0)) {
    throw new ImportError(`${describeReplaceLoss(plan)} Merge instead, or confirm the replacement.`, "confirm", { plan });
  }
  return applyImport(store, plan, mode);
}
