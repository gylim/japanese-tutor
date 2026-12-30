// UI and application state. All DOM is built with src/dom.js (text nodes only).
import { h, svg } from "./dom.js";
import * as api from "./api.js";
import { renderSegments, plainText } from "./furigana.js";
import * as reader from "./reader.js";
import { gradeAnswer, VERDICT_TEXT, readingGradingNote } from "./drill.js";
import {
  createStore,
  loadSettings,
  makeScoreRecord,
  makeMistakeRecord,
  addMistake,
  setLearned,
  filterMistakes,
  dueMistakes,
  drillQueue,
  deleteMistake,
  gradeMistake,
  practicedToday,
  streak,
  averages,
  addVocab,
  getNewIds,
  addNewId,
  clearNewId,
  dueVocab,
  gradeVocab,
  exportBackup,
  planImport,
  applyImport,
  describeReplaceLoss,
  sanitizeStore,
  describeRepairs,
  MAX_BACKUP,
} from "./storage.js";
import { parseScenariosMd, serializeScenariosMd, validateScenario, FREESTYLE_CARD } from "./scenarios.js";
import { encryptKey, decryptKey } from "./crypto.js";
import * as notify from "./notify.js";
import { createTracker, formatMs, SLOW_MS } from "./progress.js";
import { diffMasks, markSegments } from "./diff.js";
import { initialPanel, normalizePanel, isVisible, togglePanel, closePanel, panelToggleLabel } from "./panel.js";
import { createVoice, getRecognitionCtor, UNSUPPORTED_MESSAGE, DICTATION_HINT } from "./voice.js";
import { PROVIDERS, PROVIDER_IDS, providerById, providerFromSearch, detectProvider } from "./providers.js";
import { localDate } from "./dates.js";
import * as U from "./ui-format.js";

// Full or blocked browser storage never throws into the UI: the store reports it here and we show a banner.
const store = createStore(undefined, {
  onError: () => {
    S.storageWarning = "Couldn't save to this browser's storage (it may be full, or blocked in private mode). Recent changes may be lost on reload: use Settings → Export backup.";
    setTimeout(() => { if (S.view !== "chat" && S.view !== "login") render(); }, 0);
  },
});
// The provider is fixed per page load (?provider=<id>): the server narrows the Content-Security-Policy
// to that provider's host, so switching provider means a fresh page load.
const PROVIDER = providerById(providerFromSearch(location.search));
const vaultKey = `vault:${PROVIDER.id}`;
const app = document.getElementById("app");
const MAX_FILE = 2_000_000;

const S = {
  view: "login", // login | picker | chat | result | progress | vocab | settings
  settings: loadSettings(store), // validated at boot: a hand-edited or corrupt value falls back to the defaults
  storageWarning: "",
  scenarios: [],
  seed: [],
  tutorPrompt: "",
  session: null,
  panel: "closed", // score panel state, see src/panel.js
  notice: "",
  fatal: "",
  refreshing: false,
  refreshError: "",
  refreshStatus: "",
  refreshedThisLoad: false,
  lastActive: Date.now(),
  draft: "",
  topic: "",
  review: null,
};

// ---------- small helpers ----------------------------------------------------------

const ja = (segs, cls = "ja") => h("span", { class: cls }, renderSegments(document, segs));
const scores = () => store.get("scores", []);
const saveSettings = () => store.set("settings", S.settings);

// Furigana source: dictionary first (src/reader.js, assets/readings.json) or the model only. The dictionary loads in the
// background; until it is ready (or if it can't load) the app quietly uses the model, exactly as before.
function applyReadingMode() {
  api.setReadingMode(S.settings.readings);
  if (S.settings.readings === "local" && !reader.isReady()) loadDictionary();
}

// The dictionary is also what grades kana answers in Revision drills, so the drills load it whatever the chat's
// reading mode is (the chat only uses it when the mode is "dictionary first").
function loadDictionary() {
  if (reader.isReady() || S.readerState === "loading") return reader.ensureReadingIndex();
  S.readerState = "loading";
  return reader.ensureReadingIndex().then((info) => {
    S.readerState = info ? "ready" : "failed";
    if (S.view === "settings") render();
    return info;
  });
}
const errMsg = (e) => (e instanceof api.AppError ? e.message : "Something went wrong.");

async function fetchText(path) {
  const res = await fetch(path, { cache: "no-store" });
  if (!res.ok) throw new Error("load failed");
  return res.text();
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h("a", { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function speak(segs) {
  if (!("speechSynthesis" in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(plainText(segs));
  u.lang = "ja-JP";
  speechSynthesis.speak(u);
}

function setView(v) {
  voice?.abort();
  S.view = v;
  if (v !== "vocab" && S.review?.done) S.review = null; // a finished review doesn't linger
  S.menuOpen = false;
  S.notice = "";
  render();
}

// ---------- idle lock ----------------------------------------------------------------

function touch() {
  S.lastActive = Date.now();
}
for (const ev of ["pointerdown", "keydown"]) document.addEventListener(ev, touch, { passive: true });
setInterval(() => {
  if (!api.isLoggedIn()) return;
  if (Date.now() - S.lastActive > S.settings.idleMinutes * 60_000) lock("Locked after inactivity. Enter your key to continue.");
}, 15_000);

// Live clocks on the step card: update the text in place (no re-render), and open the card once if a step drags on.
setInterval(() => {
  const ses = S.session;
  if (!ses?.run) return;
  const t = performance.now();
  for (const el of document.querySelectorAll("[data-since]")) el.textContent = formatMs(t - Number(el.dataset.since));
  const st = ses.run.status();
  if (st.phase === "running" && ses.run.isSlow(st.step.id) && !ses.slowNotified) {
    ses.slowNotified = true;
    S.stepsOpen = true;
    render();
  }
}, 250);

function lock(msg) {
  api.logout();
  S.view = "login";
  S.notice = msg;
  render();
}

function logoutAndClear(msg = "Logged out. Your key was removed from memory.") {
  api.logout();
  S.session = null;
  S.panel = "closed";
  S.view = "login";
  S.menuOpen = false;
  S.notice = msg;
  render();
}

/** Log out and also delete the encrypted saved key from this device. */
function logoutAndForget() {
  store.remove(vaultKey);
  logoutAndClear("Logged out. Your saved key was deleted from this device.");
}

// A transient message (e.g. "Logged out"). Lives outside #app so re-renders don't drop it.
let toastTimer = 0;
function showToast(msg) {
  document.getElementById("toast")?.remove();
  clearTimeout(toastTimer);
  const el = h("div", { id: "toast", class: "toast", role: "status" }, h("span", {}, msg),
    h("button", { type: "button", onclick: () => el.remove(), "aria-label": "Dismiss message" }, "OK"));
  document.body.append(el);
  toastTimer = setTimeout(() => el.remove(), 7000);
}

// ---------- scenarios refresh ----------------------------------------------------------

// Model-refreshed scenarios have no category: keep the label the scenario already had.
const keepCategory = (next, old) => (next && !next.category && old?.category ? { ...next, category: old.category } : next);

// `markNew`: flag the regenerated scenarios with a "New!" bubble on the picker until they're started.
async function refresh(onlyId, { markNew = false } = {}) {
  if (S.refreshing || !api.isLoggedIn()) return;
  S.refreshing = true;
  S.refreshError = "";
  try {
    const avoid = [...S.scenarios.flatMap((s) => s.vocab), ...store.get("vocab", [])].map((v) => plainText(v.ja));
    const fresh = await api.refreshScenarios({ current: S.scenarios, avoidWords: avoid, onlyId });
    const byId = new Map(fresh.map((s) => [s.id, s]));
    S.scenarios = S.scenarios.map((s) => keepCategory(byId.get(s.id), s) ?? s);
    store.set("scenarios", S.scenarios);
    if (markNew) for (const s of fresh) addNewId(store, s.id);
    // Not shown visually (the "New!" bubble does that); read out for screen-reader users only.
    S.refreshStatus = fresh.length ? `Refreshed ${fresh.length} scenario${fresh.length > 1 ? "s" : ""}.` : "";
  } catch (e) {
    S.refreshError = `Couldn't refresh scenarios (${errMsg(e)}) Using the current ones.`;
  } finally {
    S.refreshing = false;
    if (S.view === "picker") render();
  }
}

// ---------- practice session -----------------------------------------------------------

async function startSession(scenario, topic = "") {
  if (scenario) clearNewId(store, scenario.id);
  S.session = {
    scenario,
    mode: scenario ? "scenario" : "freestyle",
    topic,
    apiMessages: [{ role: "user", content: "[START]" }],
    turns: [],
    busy: false,
    scoring: false,
    error: "",
  };
  S.draft = "";
  S.ui = {};
  S.openDetails = new Set();
  setView("chat");
  await runTurn();
}

// Step checklist for the current operation (a tutor turn or scoring), shown as a card in the chat.
function beginRun(ses, kind) {
  const info = api.sessionInfo();
  const who = `${PROVIDER.short}${info?.model ? ` (${info.model})` : ""}`;
  const run = createTracker([
    { id: "request", label: kind === "score" ? `Scoring your session with ${who}` : `Waiting for ${who} to reply` },
    { id: "validate", label: "Checking the reply format" },
    { id: "furigana", label: "Checking furigana on every kanji" },
  ]);
  run.kind = kind;
  run.provider = info?.name ?? PROVIDER.name;
  run.model = info?.model ?? "";
  ses.run = run;
  ses.abort = new AbortController();
  ses.slowNotified = false;
  return run;
}

/** What the "Turn details" disclosure shows for a finished reply. Kept in memory with the turn; never stored. */
function snapshotRun(run) {
  return {
    provider: run.provider, model: run.model, totalMs: run.totalMs(),
    steps: run.steps.map((x) => ({ id: x.id, label: x.label, ms: run.elapsed(x.id) ?? 0, detail: x.detail, state: x.state })),
  };
}

const stepHandler = (run) => (id, state, detail) => {
  run.set(id, state, detail);
  if (state === "error") S.stepsOpen = true; // show what failed without the user having to dig
  render();
};

// If something threw outside a reported step, still pin the failure on the request step.
function failRun(run, message) {
  if (run.status().phase !== "error") run.set("request", "error", message);
  S.stepsOpen = true;
}

async function runTurn() {
  const ses = S.session;
  if (!ses) return;
  ses.busy = true;
  ses.error = "";
  const run = beginRun(ses, "chat");
  render();
  let complete = false;
  try {
    const { turn, assistantJson } = await api.chatTurn({
      tutorPrompt: S.tutorPrompt,
      scenario: ses.scenario,
      mode: ses.mode,
      topic: ses.topic,
      apiMessages: ses.apiMessages,
      onStep: stepHandler(run),
      signal: ses.abort.signal,
    });
    ses.apiMessages.push({ role: "assistant", content: assistantJson });
    ses.turns.push({ kind: "tutor", turn, details: snapshotRun(run) });
    // Keep every corrected sentence for the Revision page, even if the session is abandoned later.
    if (turn.status === "corrected" && turn.original?.length && turn.correction?.length) {
      store.set("mistakes", addMistake(store.get("mistakes", []), makeMistakeRecord({
        scenario: ses.scenario, mode: ses.mode, original: turn.original, correction: turn.correction, explanation: turn.explanation,
      })));
    }
    if (S.settings.speak && turn.reply.length) speak(turn.reply);
    complete = turn.scenario_complete;
  } catch (e) {
    ses.error = errMsg(e);
    failRun(run, ses.error);
  }
  ses.busy = false;
  render();
  if (complete) await finish();
}

async function sendUser() {
  const ses = S.session;
  const text = S.draft.trim();
  if (!ses || ses.busy || ses.scoring || ses.done || !text || S.voice.state !== "idle") return;
  S.draft = "";
  ses.turns.push({ kind: "user", text });
  ses.apiMessages.push({ role: "user", content: text });
  await runTurn();
}

function buildTranscript(ses) {
  const lines = [];
  let learner = null;
  for (const t of ses.turns) {
    if (t.kind === "user") {
      learner = t.text;
    } else if (learner !== null) {
      const fix = t.turn.correction ? ` | corrected: ${plainText(t.turn.correction)}` : "";
      lines.push(`Learner: ${learner}`, `Tutor verdict: ${t.turn.status}${fix}`, "");
      learner = null;
    }
  }
  return lines.join("\n").slice(0, 12_000);
}

async function finish() {
  const ses = S.session;
  if (!ses || ses.scoring) return;
  if (!ses.turns.some((t) => t.kind === "user")) {
    S.session = null;
    return setView("picker");
  }
  ses.scoring = true;
  ses.error = "";
  const run = beginRun(ses, "score");
  render();
  try {
    const result = await api.scoreSession({
      transcript: buildTranscript(ses),
      scenario: ses.scenario,
      mode: ses.mode,
      onStep: stepHandler(run),
      signal: ses.abort.signal,
    });
    const rec = makeScoreRecord({
      scenario: ses.scenario,
      mode: ses.mode,
      grammar: result.grammar.score,
      politeness: result.politeness.score,
      expression: result.expression.score,
      summary: plainText(result.summary),
    });
    store.set("scores", [...scores(), rec].slice(-2000));
    if (ses.scenario) store.set("vocab", addVocab(store.get("vocab", []), ses.scenario.vocab));
    // Keep the conversation on screen and show the score beside it (a bottom sheet on narrow screens).
    ses.done = { result, rec };
    ses.scoring = false;
    S.panel = initialPanel(narrowMQ.matches);
    render();
    focusPanel();
    if (ses.scenario) refresh(ses.scenario.id, { markNew: true });
    return;
  } catch (e) {
    ses.error = errMsg(e);
    failRun(run, ses.error);
  }
  ses.scoring = false;
  render();
}

// ---------- views ------------------------------------------------------------------------

function viewLogin() {
  const vault = store.get(vaultKey);
  if (S.notice) { const m = S.notice; S.notice = ""; setTimeout(() => showToast(m), 0); } // the lock / logout message is a toast, not a banner
  const unlocking = !!vault && S.unlock === true;
  const providerTiles = h("div", { class: "providers", role: "navigation", "aria-label": "Provider" },
    PROVIDER_IDS.map((id) => h("a", {
      href: `/?provider=${id}`, class: id === PROVIDER.id ? "prov active" : "prov",
      "aria-current": id === PROVIDER.id ? "page" : null,
    }, PROVIDERS[id].short)));
  const keyIn = h("input", {
    type: "password", id: "api-key", autocomplete: "off", spellcheck: "false",
    placeholder: PROVIDER.keyHint, "aria-label": `${PROVIDER.short} API key`,
  });
  const mismatch = h("p", { class: "notice", "aria-live": "polite" });
  keyIn.addEventListener("input", () => {
    // Never navigate with the key (it must not end up in a URL): just point to the right provider.
    const guess = detectProvider(keyIn.value);
    mismatch.replaceChildren();
    if (guess && guess !== PROVIDER.id) {
      mismatch.append("That looks like a ", PROVIDERS[guess].short, " key. ",
        h("a", { href: `/?provider=${guess}` }, `Switch to ${PROVIDERS[guess].short}`), " (you'll need to paste it again).");
    }
  });
  const modelIn = h("input", {
    type: "text", id: "model", autocomplete: "off", spellcheck: "false", maxlength: "100",
    placeholder: `Auto (default: ${PROVIDER.fallbackModel})`, value: S.settings.models?.[PROVIDER.id] ?? "",
    "aria-label": "Model (optional)",
  });
  const remember = h("input", { type: "checkbox", role: "switch", class: "switch", id: "remember", "aria-labelledby": "remember-label" });
  const pass = h("input", {
    type: "password", id: "pass", autocomplete: "off", placeholder: "Passphrase (10+ characters)",
    "aria-label": "Passphrase to encrypt the saved key",
  });
  const passRow = h("div", { class: "hidden" }, pass);
  remember.addEventListener("change", () => passRow.classList.toggle("hidden", !remember.checked));
  const err = h("p", { class: "error", role: "alert" });

  const submit = async (e) => {
    e.preventDefault();
    err.textContent = "";
    const key = keyIn.value;
    try {
      if (remember.checked && pass.value.length < 10) throw new api.AppError("Choose a passphrase of at least 10 characters.");
      const info = await api.login(PROVIDER.id, key, { model: modelIn.value });
      if (remember.checked) store.set(vaultKey, await encryptKey(key.trim(), pass.value));
      S.settings.models = { ...S.settings.models, [PROVIDER.id]: modelIn.value.trim() };
      saveSettings();
      keyIn.value = "";
      pass.value = "";
      afterLogin(info);
    } catch (ex) {
      err.textContent = errMsg(ex);
    }
  };

  const heading = [
    h("div", { class: "logo" }, h("div", { class: "hanko jp" }, "語"), h("div", {}, h("b", {}, "Japanese Tutor"), h("span", { class: "sub-brand" }, "日本語会話"))),
    h("h1", {}, unlocking ? "Unlock your saved key" : "Log in with your API key"),
    h("p", { class: "sub" }, unlocking ? "Enter the passphrase you chose. The key never leaves this device except to call your provider." : "Bring your own key. It stays in this browser and talks only to your provider."),
  ];

  let body;
  if (unlocking) {
    const up = h("input", { type: "password", autocomplete: "off", placeholder: "Passphrase", "aria-label": "Passphrase" });
    const uerr = h("p", { class: "error", role: "alert" });
    body = h("form", { onsubmit: async (e) => {
      e.preventDefault();
      uerr.textContent = "";
      try {
        const key = await decryptKey(vault, up.value);
        const info = await api.login(PROVIDER.id, key, { model: S.settings.models?.[PROVIDER.id] });
        up.value = "";
        afterLogin(info);
      } catch (ex) {
        uerr.textContent = errMsg(ex) === "Something went wrong." ? ex.message : errMsg(ex);
      }
    } },
      providerTiles, up, uerr,
      h("button", { type: "submit", class: "primary" }, "Unlock"),
      h("p", { class: "login-links" },
        h("button", { type: "button", class: "link plain", onclick: () => { S.unlock = false; render(); } }, "Use a key instead"), " · ",
        h("button", { type: "button", class: "link plain", onclick: () => { store.remove(vaultKey); S.unlock = false; render(); } }, "Forget saved key")));
  } else {
    body = h("form", { onsubmit: submit },
      providerTiles,
      h("label", { for: "api-key" }, `${PROVIDER.short} API key`), keyIn, mismatch,
      h("div", { class: "note" },
        `Held in memory only, gone on reload or log out. This page may connect only to ${new URL(PROVIDER.origin).host}. `,
        h("details", {}, h("summary", {}, "How your key is kept safe"),
          h("ul", {},
            h("li", {}, `Create a dedicated key just for this app (in ${PROVIDER.where}), with a spend limit if the provider offers one.`),
            h("li", {}, "Never use an admin key (they are refused). Revoke the key when you're done."),
            h("li", {}, "Don't use this on a shared or untrusted computer, or with browser extensions you don't trust.")))),
      PROVIDER.note ? h("p", { class: "notice" }, PROVIDER.note) : null,
      h("div", { class: "setrow" },
        h("div", { class: "txt" }, h("b", { id: "remember-label" }, "Remember on this device"), h("p", {}, "Encrypted with a passphrase you choose.")),
        h("div", { class: "ctl fixed" }, remember)),
      passRow,
      h("details", {}, h("summary", {}, "Model & advanced"), h("label", { for: "model" }, "Model (optional)"), modelIn),
      err,
      h("button", { type: "submit", class: "primary", id: "login-btn" }, "Log in"),
      vault ? h("p", { class: "login-links" }, "Have a saved key? ",
        h("button", { type: "button", class: "link", onclick: () => { S.unlock = true; render(); } }, "Unlock it instead")) : null);
  }
  return h("section", { class: "loginwrap" },
    h("div", { class: "loginart", "aria-hidden": "true" }, h("span", { class: "vtext" }, "日本語会話の練習")),
    h("div", { class: "loginform" }, ...heading, body,
      h("p", { class: "credit" }, "Artwork is AI-generated, using existing images as a style reference.")));
}

function afterLogin() {
  S.view = S.session ? "chat" : "picker";
  S.notice = "";
  touch();
  render();
  if (S.settings.refreshOnLoad && !S.refreshedThisLoad) {
    S.refreshedThisLoad = true;
    refresh();
  }
}

// ---- vocab pill tooltips on touch screens: tap a pill to see its meaning ----------------------
// On hover devices the tooltip is pure CSS (:hover) and clicking a pill just starts the scenario like
// any other part of the card. On touch devices (no hover) a tap opens the tooltip and does NOT start
// the scenario; a tap anywhere else only closes it.
const noHover = () => window.matchMedia("(hover: none)").matches;
const closePills = () => document.querySelectorAll(".chip.open").forEach((p) => p.classList.remove("open"));

function togglePill(e) {
  if (!noHover()) return;
  e.stopPropagation(); // keep the tap from reaching the card's own click (start scenario)
  const pill = e.currentTarget;
  const wasOpen = pill.classList.contains("open");
  closePills();
  if (!wasOpen) {
    // Pills in the right half open their tooltip towards the left so it stays on screen.
    pill.classList.toggle("align-end", pill.getBoundingClientRect().left > window.innerWidth / 2);
    pill.classList.add("open");
  }
}

// Capture phase, so it runs before the card's handler: while a tooltip is open, a tap outside the pills
// only dismisses it.
document.addEventListener("click", (e) => {
  if (!document.querySelector(".chip.open")) return;
  if (e.target instanceof Element && e.target.closest(".chip")) return; // pills handle their own taps
  closePills();
  e.stopPropagation();
  e.preventDefault();
}, true);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closePills(); });

// Account dropdown: close on outside click or Escape (focus goes back to the icon).
document.addEventListener("click", (e) => {
  if (S.menuOpen && !e.target.closest?.(".menu-wrap")) { S.menuOpen = false; render(); }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && S.menuOpen) { S.menuOpen = false; render(); document.getElementById("profile-btn")?.focus(); }
});

/** Open the vocab flashcard review for everything due (used by the 今日 strip and the Vocab toolbar). */
function startVocabReview() {
  const bank = store.get("vocab", []);
  const due = dueVocab(bank);
  if (!due.length) return;
  S.review = { queue: bank.map((v, i) => [v, i]).filter(([v]) => due.includes(v)).map(([, i]) => i), pos: 0, revealed: false, cleared: 0, total: due.length, done: false };
  setView("vocab");
}

/** Open the fix-it drill on its own screen (used by the 今日 strip). */
async function startFixDrill() {
  if (!dueMistakes(store.get("mistakes", [])).length) return;
  setView("revision");
  await startDrill(false);
}

/** The 今日 strip: Practise only. A button shows while its count is above zero; with both at zero the strip is gone. */
function todayStripEl() {
  const t = U.todayStrip({ vocabDue: dueVocab(store.get("vocab", [])).length, fixDue: dueMistakes(store.get("mistakes", [])).length, drillMax: DRILL_MAX });
  if (!t.visible) return null;
  return h("section", { class: "today", "aria-label": "Due today" },
    h("span", { class: "jp", "aria-hidden": "true" }, "今日"),
    h("p", {}, t.parts.map((x, i) => [i ? " and " : "", h("b", {}, x)]), ` ${t.tail}`),
    h("div", { class: "acts" },
      t.vocab.show ? h("button", { type: "button", class: "primary", id: "today-vocab", onclick: startVocabReview }, t.vocab.label) : null,
      t.fix.show ? h("button", { type: "button", class: "matcha", id: "today-fix", onclick: startFixDrill }, t.fix.label) : null));
}

function viewPicker() {
  const newIds = new Set(getNewIds(store));
  const cards = S.scenarios.map((s) =>
    h("button", { class: "card scenario", type: "button", onclick: () => startSession(s) },
      h("span", { class: "cat" }, h("span", {}, s.category ?? ""), newIds.has(s.id) ? h("span", { class: "stamp" }, "New") : null),
      ja(s.title_ja, "ja title-ja"),
      h("strong", { class: "title-en" }, s.title_en),
      h("span", { class: "desc" }, s.setting),
      // Pills show only the word (kanji + furigana). The English meaning is a CSS tooltip on hover (data-tip), a tap on
      // touch screens, and is also in the text for screen readers (.sr-only).
      h("span", { class: "chips" }, s.vocab.map((v) =>
        h("span", { class: "chip", "data-tip": v.en, onclick: togglePill }, ja(v.ja), h("span", { class: "sr-only" }, ` (${v.en})`)))),
      h("span", { class: "arrow", "aria-hidden": "true" }, "→"),
    ),
  );
  // Freestyle is a different kind of thing from a scenario, so it is a full-width row with the topic inline.
  const startFreestyle = () => startSession(null, S.topic);
  const topic = h("input", {
    type: "text", id: "freestyle-topic", maxlength: "120", autocomplete: "off", placeholder: "Optional topic, e.g. weekend plans",
    value: S.topic, "aria-label": "Freestyle topic",
    oninput: (e) => { S.topic = e.target.value; },
    onkeydown: (e) => { if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); startFreestyle(); } },
  });
  const freestyle = h("div", { class: "free" },
    h("div", {}, ja(FREESTYLE_CARD.title_ja, "ja free-title"), h("div", { class: "muted" }, FREESTYLE_CARD.title_en)),
    topic, h("button", { type: "button", class: "primary", onclick: startFreestyle }, "Start"));
  const live = S.session;
  return h("section", {},
    todayStripEl(),
    live ? h("div", { class: "resume" }, h("span", {}, "Session in progress: ", h("b", {}, live.scenario ? live.scenario.title_en : "Freestyle")),
      h("button", { type: "button", onclick: () => setView("chat") }, "Resume")) : null,
    h("div", { class: "eyebrow" }, "Choose a scenario"),
    h("h1", {}, "What shall we ", h("span", { class: "jp" }, "練習"), " today?"),
    h("p", { class: "sub" }, "Business situations first, everyday ones when you want a lighter session."),
    h("p", { class: "touch-hint muted" }, "Tap a word to see its meaning."), // shown on touch screens only
    S.refreshError ? h("p", { class: "error", role: "alert" }, S.refreshError) : null,
    h("p", { class: "sr-only", "aria-live": "polite" }, S.refreshStatus),
    h("div", { class: "grid" }, cards, freestyle),
  );
}

// Small line icon helper (drawn with createElementNS only).
const icon = (shapes, size = 16, sw = "2") => svg("svg", { viewBox: "0 0 24 24", width: String(size), height: String(size), fill: "none", stroke: "currentColor", "stroke-width": sw, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }, ...shapes);
const listenIcon = () => icon([svg("path", { d: "M11 5 6 9H3v6h3l5 4z", fill: "currentColor", stroke: "none" }), svg("path", { d: "M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" })]);
const listenBtn = (segs, label = "Listen") => h("button", { class: "listen", type: "button", title: label, "aria-label": label, onclick: () => speak(segs) }, listenIcon());

S.ui = {}; // per-session view state: { goal, scene } = user override of the auto-collapse
S.openDetails = new Set(); // tutor turns whose "Turn details" are expanded

const STATE_TEXT = { pending: "Waiting", active: "In progress", done: "Done", error: "Failed", skipped: "Skipped" };
const STATE_GLYPH = { done: "✓", error: "✕", skipped: "–" };

function stepIcon(state, slow) {
  return h("span", { class: `icon${slow ? " slow" : ""}`, "aria-hidden": "true" }, STATE_GLYPH[state] ?? "");
}

/** The quiet "✓ Reply ready · 1.3 s · Details ▾" line under a tutor reply; expands to the step timings and furigana sources. */
function turnDetails(d, key) {
  const wf = U.waterfall(d.steps);
  const fur = d.steps.find((x) => x.id === "furigana");
  const src = U.furiganaSources(fur?.detail);
  const bar = h("div", { class: "waterfall", role: "img", "aria-label": d.steps.map((x) => `${x.label} ${formatMs(x.ms)}`).join(", ") },
    wf.map((w) => { const i = h("i", { class: `w-${w.id}` }); i.style.width = `${w.pct}%`; return i; }));
  return h("details", { class: "debug", open: S.openDetails.has(key), ontoggle: (e) => { e.currentTarget.open ? S.openDetails.add(key) : S.openDetails.delete(key); } },
    h("summary", {}, h("span", { class: "ok", "aria-hidden": "true" }, "✓"), `Reply ready · ${formatMs(d.totalMs)}`, h("span", { "aria-hidden": "true" }, "·"), "Details", h("span", { class: "chev", "aria-hidden": "true" }, "▾")),
    h("div", { class: "debugpanel" },
      h("div", { class: "dhead" }, h("b", {}, "Turn details"), h("span", {}, [d.provider, d.model].filter(Boolean).join(" · "))),
      h("ol", { class: "steps-list" }, d.steps.map((x) => h("li", { class: `step step-${x.state}` },
        stepIcon(x.state), h("span", {}, x.label), h("span", { class: "elapsed" }, formatMs(x.ms))))),
      bar,
      h("div", { class: "dnote" }, src.chips.map((c) => h("span", { class: "src" }, c.label)), h("br"), src.note)));
}

function tutorBubble(entry, key, first, ses) {
  const turn = entry.turn;
  const speakable = turn.reply.length ? turn.reply : turn.clarifying_question ?? [];
  const parts = [];
  if (!first && turn.status === "needs_clarification" && turn.clarifying_question?.length) {
    parts.push(h("div", { class: "clarify" }, h("div", { class: "label" }, "I need to check what you meant"), h("p", { class: "say" }, ja(turn.clarifying_question))));
  }
  if (turn.reply.length) parts.push(h("p", { class: "say" }, ja(turn.reply)));
  return h("div", { class: "turn tutor" }, h("div", { class: "who tutor", "aria-hidden": "true" }, "師"),
    h("div", { class: "bubble" },
      h("div", { class: "label" }, h("span", {}, U.roleLabel(ses.scenario?.tutor_role)), speakable.length ? listenBtn(speakable) : null),
      parts, S.settings.turnDetails && entry.details ? turnDetails(entry.details, key) : null));
}

/** Your message, with the tutor's correction (from the next tutor turn) as an inset inside the same bubble. */
function learnerBubble(text, next) {
  const t = next?.turn;
  let inset = null;
  if (t?.status === "corrected" && t.correction) {
    inset = h("div", { class: "fix" }, h("div", { class: "label" }, "より自然に · More natural"), h("p", { class: "say" }, ja(t.correction)),
      t.explanation.length ? h("p", { class: "why-text" }, ja(t.explanation, "en")) : null);
  } else if (t?.status === "ok") {
    inset = h("div", { class: "okline" }, "✓ No correction needed", t.explanation.length ? h("span", { class: "muted" }, " · ", ja(t.explanation, "en")) : null);
  }
  return h("div", { class: "turn you" }, h("div", { class: "who you", "aria-hidden": "true" }, "私"),
    h("div", { class: "bubble" }, h("div", { class: "label" }, h("span", {}, "You")), h("p", { class: "say small jp" }, text), inset));
}

/** On a failed step: switch model and retry without leaving (or losing) the conversation. */
function modelSwitcher(retry) {
  const info = api.sessionInfo();
  const listId = "retry-model-list";
  const input = h("input", { type: "text", list: listId, value: info?.model ?? "", maxlength: "100", spellcheck: "false", autocomplete: "off", "aria-label": "Model to retry with" });
  const msg = h("span", { class: "notice", role: "alert" });
  const go = () => {
    try {
      switchModel(input.value);
    } catch (e) {
      msg.textContent = errMsg(e);
      return;
    }
    retry();
  };
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); go(); } });
  return h("div", { class: "model-switch" },
    h("label", { class: "muted" }, "Or try a different model:"),
    h("div", { class: "row" }, input, h("datalist", { id: listId }, (info?.models ?? []).map((m) => h("option", { value: m }))),
      h("button", { type: "button", onclick: go }, "Retry with this model")),
    msg);
}

/** Live states only: a thinking bubble while a request runs, an inline error panel if it fails. Finished replies live in the tutor bubble. */
function stepsCard(ses) {
  const run = ses.run;
  if (!run) return null;
  const st = run.status();
  const running = st.phase === "running";
  const failed = st.phase === "error";
  if (!running && !failed) return null;
  const scoring = run.kind === "score";

  const live = (id, state) => {
    const startedAt = run.steps.find((x) => x.id === id).startedAt;
    return state === "active" && startedAt != null
      ? h("span", { class: "elapsed", "data-since": String(startedAt) }, formatMs(run.elapsed(id)))
      : h("span", { class: "elapsed" }, run.elapsed(id) != null ? formatMs(run.elapsed(id)) : "");
  };
  const list = h("ol", { class: "steps-list" },
    run.steps.map((x) => {
      const isSlow = run.isSlow(x.id);
      return h("li", { class: `step step-${x.state}${isSlow ? " step-slow" : ""}` },
        stepIcon(x.state, isSlow),
        h("span", { class: "step-label" }, x.label, h("span", { class: "sr-only" }, ` — ${STATE_TEXT[x.state]}`)),
        live(x.id, x.state),
        x.detail ? h("span", { class: "detail" }, x.detail) : null,
        isSlow ? h("span", { class: "detail warn" }, `Taking longer than usual (over ${SLOW_MS / 1000} s). You can keep waiting or cancel.`) : null);
    }));

  const diag = failed ? run.diagnostics({ operation: scoring ? "scoring" : "tutor turn", provider: run.provider, model: run.model }) : "";
  const retry = scoring || (ses.turns.some((t) => t.kind === "tutor") && ses.apiMessages.at(-1).role === "assistant") ? finish : runTurn;

  if (running) {
    const title = h("span", { class: "typing-label" }, scoring ? "Scoring your session…" : "Tutor is thinking…");
    const head = h("summary", {}, h("span", { class: "dots", "aria-hidden": "true" }, h("i"), h("i"), h("i")), title,
      h("span", { class: "muted" }, ` · step ${run.doneCount() + 1} of ${run.steps.length} · `, h("span", { "data-since": String(run.startedAt() ?? performance.now()) }, formatMs(run.totalMs()))));
    return h("div", { class: "turn tutor steps-card running", role: "status" }, h("div", { class: "who tutor", "aria-hidden": "true" }, "師"),
      h("div", { class: "bubble" },
        h("details", { class: "debug", open: S.stepsOpen, ontoggle: (e) => { S.stepsOpen = e.currentTarget.open; } }, head, list),
        h("div", { class: "steps-actions" }, h("button", { type: "button", onclick: () => ses.abort?.abort() }, "Cancel"))));
  }
  const copyBtn = h("button", { type: "button", onclick: async (e) => {
    const b = e.currentTarget;
    try { await navigator.clipboard.writeText(diag); b.textContent = "Copied ✓"; } catch { b.textContent = "Select the text below"; }
    setTimeout(() => { b.textContent = "Copy details"; }, 2000);
  } }, "Copy details");
  return h("div", { class: "turn tutor steps-card failed", role: "alert" }, h("div", { class: "who tutor", "aria-hidden": "true" }, "師"),
    h("div", { class: "bubble failed-box" },
      h("div", { class: "label" }, h("span", {}, `Stuck at: ${st.step.label}`)), list, h("pre", { class: "diag" }, diag),
      h("div", { class: "steps-actions" }, h("button", { class: "primary", type: "button", onclick: retry }, "Retry"), copyBtn),
      modelSwitcher(retry)));
}

// ---------- push-to-talk (browser SpeechRecognition, ja-JP) ------------------------------

S.voice = { state: "idle", error: "", interim: "", note: "", append: false, hint: false };
const VoiceCtor = getRecognitionCtor();
let voiceBase = ""; // text already in the box when an "add to my text" take starts

// Updated in place (never via render()) so the button the user is holding isn't replaced mid-press.
function paintVoice() {
  const btn = document.getElementById("mic-btn");
  if (btn) {
    btn.classList.toggle("listening", S.voice.state === "listening");
    btn.setAttribute("aria-pressed", S.voice.state === "listening" || S.voice.state === "starting" ? "true" : "false");
  }
  const st = document.getElementById("voice-status");
  if (st) st.replaceChildren(...voiceStatusNodes());
  const box = document.getElementById("chat-input");
  if (box && box.value !== S.draft) box.value = S.draft;
}

const voice = VoiceCtor
  ? createVoice({
      Ctor: VoiceCtor,
      lang: "ja-JP",
      onState: (st) => { S.voice.state = st; if (st === "starting") { S.voice.error = ""; S.voice.hint = false; S.voice.note = ""; S.voice.interim = ""; } paintVoice(); },
      onText: ({ final, interim }) => {
        S.voice.interim = interim;
        S.draft = voiceBase + final + interim; // what was heard goes straight into the editable box
        paintVoice();
      },
      onError: (msg, code) => { S.voice.error = msg; S.voice.hint = code === "network"; paintVoice(); },
      onNotice: (msg) => { S.voice.error = ""; S.voice.note = msg; paintVoice(); },
      onDone: (text) => {
        S.voice.interim = "";
        S.draft = voiceBase + text;
        S.voice.note = text ? "Check what was heard. Hold the mic to say it again, edit the text, or press Send." : "";
        if (!text && !S.voice.error) S.voice.error = "I didn't catch anything. Hold the button, speak, then release.";
        paintVoice();
        document.getElementById("chat-input")?.focus();
      },
    })
  : null;

function voiceStatusNodes() {
  const v = S.voice;
  if (!voice) return [h("span", { class: "voice-msg warn" }, UNSUPPORTED_MESSAGE), h("span", { class: "voice-hint" }, DICTATION_HINT)];
  if (v.error) return [h("span", { class: "voice-msg warn" }, v.error), v.hint ? h("span", { class: "voice-hint" }, DICTATION_HINT) : null].filter(Boolean);
  if (v.state === "starting") return [h("span", { class: "voice-msg" }, "Starting the microphone…")];
  if (v.state === "listening") return [h("span", { class: "voice-msg live" }, "Listening… release to finish.", v.interim ? h("em", {}, ` ${v.interim}`) : null)];
  if (v.state === "processing") return [h("span", { class: "voice-msg" }, "Finishing…")];
  return [h("span", { class: "voice-msg" }, v.note || "Hold the mic button (or Space on it) and speak Japanese. Your words appear in the box so you can fix them before sending.")];
}

function startVoice() {
  const ses = S.session;
  if (!voice || !ses || ses.busy || ses.scoring || S.voice.state !== "idle") return;
  voiceBase = S.voice.append && S.draft.trim() ? S.draft.trim() + " " : "";
  voice.start();
}
const stopVoice = () => voice?.stop();

function micButton(ses) {
  let lastKey = 0;
  return h("button", {
    id: "mic-btn", type: "button", class: `mic${S.voice.state === "listening" ? " listening" : ""}`,
    disabled: !voice || ses.busy || ses.scoring,
    "aria-pressed": S.voice.state === "listening" ? "true" : "false",
    "aria-label": voice ? "Hold to talk (Japanese)" : "Voice input unavailable",
    title: voice ? "Hold to talk. Audio is transcribed by your browser's speech service." : "Voice input isn't supported in this browser",
    onpointerdown: (e) => { if (e.button > 0) return; e.preventDefault(); e.currentTarget.setPointerCapture?.(e.pointerId); startVoice(); },
    onpointerup: stopVoice, onpointercancel: stopVoice, oncontextmenu: (e) => e.preventDefault(),
    onkeydown: (e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); lastKey = Date.now(); startVoice(); } },
    onkeyup: (e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); stopVoice(); } },
    onblur: stopVoice,
    // Screen readers can send a plain click with no key/pointer events: treat it as a toggle.
    onclick: (e) => { if (e.detail === 0 && Date.now() - lastKey > 600) (S.voice.state === "idle" ? startVoice() : stopVoice()); },
  }, svg("svg", { viewBox: "0 0 24 24", width: "20", height: "20", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" },
    svg("rect", { x: "9", y: "3", width: "6", height: "11", rx: "3" }), svg("path", { d: "M5 11a7 7 0 0 0 14 0M12 18v3" })));
}

/** Hint, append-voice chip, mic and Send share one row under the text box. */
function composerRow(ses) {
  return h("div", { class: "dock-row" },
    h("div", { id: "voice-status", class: "voice-status", role: "status", "aria-live": "polite" }, ...voiceStatusNodes()),
    voice ? h("button", { type: "button", class: "appendchip", id: "append-chip", "aria-pressed": S.voice.append ? "true" : "false",
      title: "Keep existing text and append your voice transcript instead of replacing it",
      onclick: (e) => { S.voice.append = !S.voice.append; e.currentTarget.setAttribute("aria-pressed", S.voice.append ? "true" : "false"); } }, "Append voice to text") : null,
    micButton(ses),
    h("button", { class: "primary", type: "button", id: "send-btn", onclick: sendUser, disabled: ses.busy || ses.scoring }, "Send"));
}

function viewChat() {
  const ses = S.session;
  if (!ses) return viewPicker();
  const sc = ses.scenario;
  const learnerCount = ses.turns.filter((t) => t.kind === "user").length;
  const goalCollapsed = S.ui.goal ?? learnerCount > 0; // collapses once the conversation is under way; your click wins
  const sceneCollapsed = S.ui.scene ?? learnerCount > 0;
  let firstSeen = false;
  const log = [];
  ses.turns.forEach((t, i) => {
    if (t.kind === "user") { log.push(learnerBubble(t.text, ses.turns[i + 1]?.kind === "tutor" ? ses.turns[i + 1] : null)); return; }
    const first = !firstSeen;
    firstSeen = true;
    if (first && (t.turn.explanation.length || sc?.setting)) {
      log.push(h("div", { class: `scene${sceneCollapsed ? " collapsed" : ""}` },
        h("div", { class: "label" }, "Scene", h("button", { type: "button", class: "toggle-btn", "aria-expanded": sceneCollapsed ? "false" : "true", onclick: () => { S.ui.scene = !sceneCollapsed; render(); } }, sceneCollapsed ? "Show" : "Hide")),
        h("div", { class: "scene-text" }, t.turn.explanation.length ? ja(t.turn.explanation, "en") : sc.setting)));
    }
    log.push(tutorBubble(t, i, first, ses));
  });
  const input = h("textarea", {
    id: "chat-input", rows: "2", maxlength: "1000", placeholder: "Type your reply in Japanese…", value: S.draft,
    disabled: ses.busy || ses.scoring, "aria-label": "Your message",
    oninput: (e) => {
      S.draft = e.target.value;
      e.target.style.height = "auto"; // auto-grow
      e.target.style.height = `${Math.min(e.target.scrollHeight, Math.round(window.innerHeight * 0.4))}px`;
    },
    onkeydown: (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); sendUser(); }
    },
  });
  const done = ses.done;
  const toggle = () => setPanel(togglePanel(S.panel));
  const title = sc ? ja(sc.title_ja, "ja") : h("span", {}, "Freestyle");
  const head = h("div", {},
    h("button", { type: "button", class: "back", onclick: () => setView("picker") }, "← All scenarios"),
    h("div", { class: "sesshead" },
      h("div", {}, h("div", { class: "eyebrow" }, sc?.category ?? (sc ? "Scenario" : "Freestyle")), h("h1", {}, title),
        h("p", { class: "sub", id: "session-sub" }, sc ? sc.title_en : (ses.topic || "Free conversation"))),
      h("div", { class: "acts" },
        done
          ? h("button", { type: "button", onclick: toggle, "aria-expanded": isVisible(S.panel) ? "true" : "false" }, panelToggleLabel(S.panel))
          : h("button", { type: "button", onclick: finish, disabled: ses.busy || ses.scoring }, "End & score"),
        h("button", { class: "link", type: "button", onclick: () => { if (done || confirm("Leave without scoring?")) { S.session = null; setView("picker"); } } }, "Leave"))));
  const goal = sc ? h("div", { class: `goal${goalCollapsed ? " collapsed" : ""}` },
    h("span", { class: "jp", "aria-hidden": "true" }, "目標"),
    h("p", {}, h("b", {}, "Goal: "), sc.end),
    goalCollapsed ? null : h("span", { class: "chips" }, sc.vocab.map((v) => h("span", { class: "chip", "data-tip": v.en, onclick: togglePill }, ja(v.ja), h("span", { class: "sr-only" }, ` (${v.en})`)))),
    h("button", { type: "button", class: "toggle-btn", "aria-expanded": goalCollapsed ? "false" : "true", onclick: () => { S.ui.goal = !goalCollapsed; render(); } }, goalCollapsed ? "Show" : "Hide")) : null;
  const conversation = h("div", { class: "chat-col session" },
    head, goal,
    h("div", { class: "log", id: "log", "aria-live": "polite" }, log, stepsCard(ses)),
    // Sticky at the bottom of the sheet, so you can reply without scrolling to the end of the conversation.
    done
      ? h("div", { class: "dock done-bar" },
          h("span", {}, `✓ Session complete · ${done.rec.total}/100`),
          h("button", { class: "primary", type: "button", onclick: toggle, "aria-expanded": isVisible(S.panel) ? "true" : "false" }, panelToggleLabel(S.panel)))
      : h("div", { class: "dock" }, input, composerRow(ses)));
  return h("section", { class: `chat chat-layout${done && S.panel === "open" ? " panel-open" : ""}` }, conversation, done ? scorePanel(ses) : null);
}

function axisRow(label, axis) {
  const bar = h("div", { class: "bar-fill" });
  bar.style.width = `${Math.max(0, Math.min(100, axis.score))}%`;
  return h("div", { class: "axis" },
    h("div", { class: "row" }, h("strong", {}, label), h("span", {}, `${axis.score}/100`)),
    h("div", { class: "bar" }, bar), ja(axis.comment, "en"));
}

// ---------- score panel (beside the conversation; a bottom sheet on narrow screens) ----------

const narrowMQ = window.matchMedia("(max-width: 899px)");
narrowMQ.addEventListener("change", () => {
  if (!S.session?.done) return;
  S.panel = normalizePanel(S.panel, narrowMQ.matches);
  render();
});

function focusPanel() {
  setTimeout(() => document.getElementById("score-heading")?.focus({ preventScroll: true }), 50);
}

function setPanel(next) {
  S.panel = next;
  render();
  if (isVisible(next)) focusPanel();
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && S.session?.done && S.panel === "sheet") setPanel(closePanel(S.panel));
});

function scorePanel(ses) {
  const { result, rec } = ses.done;
  const leave = (view) => { S.session = null; setView(view); };
  return h("aside", { class: `score-panel state-${S.panel}`, role: "complementary", "aria-label": "Session score", "aria-hidden": isVisible(S.panel) ? null : "true" },
    h("div", { class: "sheet-handle", "aria-hidden": "true" }),
    h("div", { class: "row" },
      h("h2", { id: "score-heading", tabindex: "-1" }, "Session complete: ", rec.total, "/100"),
      h("button", { class: "link", type: "button", "aria-label": "Close score panel", onclick: () => setPanel(closePanel(S.panel)) }, "✕")),
    h("p", { class: "muted" }, ses.scenario ? ses.scenario.title_en : "Freestyle"),
    axisRow("Grammar", result.grammar), axisRow("Politeness", result.politeness), axisRow("Expression", result.expression),
    h("h3", {}, "Summary"), ja(result.summary, "en"),
    h("h3", {}, "Next focus"), ja(result.next_focus, "en"),
    ses.scenario ? [h("h3", {}, "New vocabulary"), h("ul", {}, ses.scenario.vocab.map((v) => h("li", {}, ja(v.ja), " = ", v.en)))] : null,
    h("div", { class: "row" },
      h("button", { class: "primary", onclick: () => leave("picker") }, "Practise another"),
      h("button", { onclick: () => leave("progress") }, "See progress")));
}

function chart(list) {
  const pts = list.slice(-30);
  const W = 640, H = 220, L = 40, R = 20, T = 20, B = 20;
  if (pts.length < 2) return h("p", { class: "muted" }, "Complete at least two sessions to see a trend.");
  const lo = Math.min(50, Math.floor(Math.min(...pts.flatMap((p) => [p.grammar, p.politeness, p.expression])) / 10) * 10);
  const x = (i) => L + (i * (W - L - R)) / (pts.length - 1);
  const y = (v) => H - B - ((Math.max(lo, v) - lo) / (100 - lo)) * (H - T - B);
  const line = (key, cls) => svg("polyline", { class: cls, fill: "none", "stroke-width": 2.5, "stroke-linejoin": "round", "stroke-linecap": "round",
    points: pts.map((p, i) => `${x(i)},${y(p[key])}`).join(" ") });
  const grid = [50, 75, 100].map((v) => svg("g", {}, svg("line", { class: "grid-line", x1: L, x2: W - R, y1: y(v), y2: y(v) }),
    svg("text", { class: "tick", x: 4, y: y(v) + 4 }, String(v))));
  const peakIdx = pts.reduce((best, p, i) => (p.total > pts[best].total ? i : best), 0);
  return svg("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Score trend over recent sessions" },
    ...grid, line("grammar", "s-grammar"), line("politeness", "s-politeness"), line("expression", "s-expression"),
    svg("circle", { class: "peak-dot", cx: x(peakIdx), cy: y(pts[peakIdx].total), r: 4 }));
}

function viewProgress() {
  const list = scores();
  if (!list.length) {
    return h("section", {}, h("div", { class: "eyebrow" }, "Progress · 記録"), h("h1", {}, "Your progress"),
      h("p", { class: "sub" }, "Finish a scenario and score it to see your averages and trend here."));
  }
  const avg = averages(list);
  const n = streak(list);
  const peak = list.slice(-30).reduce((best, p) => (p.total > best.total ? p : best), list[Math.max(0, list.length - 30)]);
  const axes = [["Grammar", "grammar"], ["Politeness", "politeness"], ["Expression", "expression"]];
  const lowest = axes.reduce((a, b) => (avg[b[1]] < avg[a[1]] ? b : a));
  const skill = ([label, key]) => {
    const fill = h("div", { class: `bar-fill s-${key}` });
    fill.style.width = `${Math.max(0, Math.min(100, avg[key]))}%`;
    return h("div", { class: "skill" }, h("span", {}, label), h("div", { class: "bar" }, fill), h("b", {}, String(avg[key])));
  };
  return h("section", {},
    h("div", { class: "eyebrow" }, "Progress · 記録"), h("h1", {}, "Your progress"),
    h("p", { class: "sub" }, `${list.length} session${list.length === 1 ? "" : "s"} since ${U.shortDate(list[0].date)} · last practised ${U.shortDate(list.at(-1).date)}${n ? ` · ${n}-day streak` : ""}`),
    h("div", { class: "prow" },
      h("div", { class: "panel" }, h("div", { class: "label" }, "Average score"), h("div", { class: "big" }, String(avg.total), h("small", {}, " / 100")),
        axes.map(skill), h("p", { class: "muted" }, `${lowest[0]} is your lowest average so far.`)),
      h("div", { class: "panel" }, h("div", { class: "label" }, "Score by session"), chart(list),
        h("div", { class: "chart-legend" }, h("span", { class: "l-grammar" }, "● Grammar"), h("span", { class: "l-politeness" }, "● Politeness"), h("span", { class: "l-expression" }, "● Expression"),
          list.length > 1 ? h("span", { class: "peak" }, `${U.shortDate(peak.date)} peak: ${peak.title}, ${peak.total}`) : null))),
    h("div", { class: "panel table-wrap" }, h("table", {}, h("thead", {}, h("tr", {}, ["Date", "Scenario", "Grammar", "Politeness", "Expression", "Total"].map((c) => h("th", {}, c)))),
      h("tbody", {}, [...list].reverse().slice(0, 60).map((s) => h("tr", {}, h("td", {}, U.shortDate(s.date)), h("td", {}, s.title),
        h("td", {}, s.grammar), h("td", {}, s.politeness), h("td", {}, s.expression),
        h("td", {}, h("span", { class: `score${s.total < 60 ? " low" : ""}` }, String(s.total)))))))));
}

// ---------- Revision: past mistakes with their corrections ------------------------------

S.rev = { filter: "todo", scenario: "all", q: "" };
S.vocabUI = { filter: null, q: "" }; // filter null = Due when something is due, else All

/** A sentence with the changed characters highlighted (readings stay attached to their kanji). */
function jaMarked(segs, mask, cls) {
  const wrap = h("span", { class: cls });
  for (const { seg, changed } of markSegments(segs, mask)) {
    const frag = renderSegments(document, [seg]);
    wrap.append(changed ? h("mark", { class: "chg" }, frag) : frag);
  }
  return wrap;
}

/** Delete one mistake. The deletion is remembered (deletedMistakes) so backups carry it and an older backup can't bring it back. */
function removeMistake(id) {
  const r = deleteMistake(store.get("mistakes", []), store.get("deletedMistakes", []), id);
  store.set("mistakes", r.mistakes);
  store.set("deletedMistakes", r.tombstones);
  S.rev.confirmDelete = null;
  S.rev.more = null;
  render();
}

// The overflow menu closes on any click outside it.
document.addEventListener("click", (e) => {
  if (S.rev?.more && !e.target.closest?.(".revhead .sp")) { S.rev.more = null; S.rev.confirmDelete = null; render(); }
});

function mistakeCard(m) {
  const masks = diffMasks(plainText(m.original), plainText(m.correction));
  const when = `${U.shortDate(m.date)} · ${new Date(m.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
  const open = S.rev.more === m.id;
  const menu = open
    ? h("div", { class: "more", role: "menu" },
        S.rev.confirmDelete === m.id
          ? [h("p", { class: "muted" }, "Delete this mistake?"),
             h("button", { type: "button", role: "menuitem", onclick: () => removeMistake(m.id) }, "Yes, delete"),
             h("button", { type: "button", role: "menuitem", onclick: () => { S.rev.confirmDelete = null; S.rev.more = null; render(); } }, "Keep")]
          : h("button", { type: "button", role: "menuitem", onclick: () => { S.rev.confirmDelete = m.id; render(); } }, "Delete"))
    : null;
  return h("article", { class: `rev${m.learned ? " learned" : ""}` },
    h("div", { class: "revhead" }, h("b", {}, m.title), h("span", {}, when),
      h("span", { class: "sp" },
        listenBtn(m.correction, "Listen to the correction"),
        h("button", { type: "button", class: "learn", onclick: () => {
          store.set("mistakes", setLearned(store.get("mistakes", []), m.id, !m.learned));
          render();
        } }, m.learned ? "Undo learned" : "✓ Mark as learned"),
        h("button", { type: "button", "aria-label": "More actions", "aria-haspopup": "menu", "aria-expanded": open ? "true" : "false",
          onclick: (e) => { e.stopPropagation(); S.rev.more = open ? null : m.id; S.rev.confirmDelete = null; render(); } }, "···"),
        menu)),
    h("div", { class: "label" }, "Say it this way"), h("p", { class: "corrected" }, jaMarked(m.correction, masks.b, "ja")),
    h("div", { class: "label" }, "You said"), h("p", { class: "yousaid said" }, jaMarked(m.original, masks.a, "ja")),
    m.explanation.length ? [h("div", { class: "label" }, "Why"), h("div", { class: "why" }, ja(m.explanation, "en"))] : null,
    m.drill ? h("p", { class: "muted drill-stat" }, `Drilled: ${m.drill.right} right, ${m.drill.wrong} wrong${m.drill.hints ? `, ${m.drill.hints} with a hint` : ""}${m.drill.retry ? " · needs one right answer without the hint" : ""}${m.learned ? "" : ` · next due ${U.shortDate(m.drill.due)}`}`) : null);
}

function revisionList() {
  const all = store.get("mistakes", []);
  const shown = filterMistakes(all, S.rev).sort((a, b) => b.ts - a.ts);
  if (!shown.length) {
    return [h("p", { class: "muted" }, all.length
      ? "Nothing matches these filters."
      : "No mistakes saved yet. When the tutor corrects one of your sentences during practice, it appears here so you can look back at it.")];
  }
  const out = [];
  let day = "";
  for (const m of shown) {
    if (m.date !== day) { day = m.date; out.push(h("h3", { class: "day" }, U.shortDate(day))); }
    out.push(mistakeCard(m));
  }
  return out;
}

// ---------- Fix-it drills: re-type your corrected sentence, graded against the stored correction -------------------

S.drill = null; // { queue: [ids], pos, answer, hint, hintLevel, result: null | { verdict, mode, similarity, counted }, tally, finished }
const DRILL_MAX = 12;

async function startDrill(anyTodo) {
  // Longest-waiting first; mistakes that were only right with a hint go to the back (see drillQueue).
  const queue = drillQueue(store.get("mistakes", []), { all: anyTodo, max: DRILL_MAX }).map((m) => m.id);
  if (!queue.length) return;
  // Kana answers are graded by reading, which needs the dictionary whatever the chat's reading mode is.
  if (!reader.isReady()) { S.drillLoading = true; render(); await loadDictionary(); S.drillLoading = false; }
  S.drill = { queue, pos: 0, answer: "", hint: false, result: null, tally: { right: 0, wrong: 0, hinted: 0, overrides: 0, learned: 0 }, finished: false };
  render();
}

/** Typed text with the characters that differ from the stored correction highlighted (no furigana: it's the learner's own text). */
function plainMarked(text, mask) {
  const wrap = h("span", { class: "ja" });
  const chars = Array.from(text);
  let i = 0;
  while (i < chars.length) {
    let j = i;
    while (j < chars.length && !!mask[j] === !!mask[i]) j++;
    const run = chars.slice(i, j).join("");
    wrap.append(mask[i] ? h("mark", { class: "chg" }, run) : document.createTextNode(run));
    i = j;
  }
  return wrap;
}

/** The mistake being drilled; skips any that have since vanished (e.g. deleted from the Revision page). */
function drillMistake() {
  const d = S.drill;
  while (d.pos < d.queue.length) {
    const m = store.get("mistakes", []).find((x) => x.id === d.queue[d.pos]);
    if (m) return m;
    d.pos += 1;
    d.answer = "";
    d.result = null;
  }
  d.finished = true;
  return null;
}

function checkDrill() {
  const d = S.drill;
  const m = drillMistake();
  if (!m) { render(); return; }
  const res = gradeAnswer({ answer: d.answer, correction: m.correction, original: m.original, readFn: reader.isReady() ? reader.readText : null });
  if (res.verdict === "empty") { d.empty = true; render(); return; }
  d.empty = false;
  d.result = { ...res, counted: res.verdict === "correct", auto: res.verdict === "correct", hinted: d.hint };
  render();
}

/** Move on. `record` = save the (possibly overridden) result; false = skip without grading. */
function nextDrill(record = true) {
  const d = S.drill;
  const id = d.queue[d.pos];
  if (record && d.result) {
    const overridden = d.result.counted !== d.result.auto;
    const before = store.get("mistakes", []).find((x) => x.id === id);
    const hinted = !!d.result.hinted;
    const next = gradeMistake(store.get("mistakes", []), id, d.result.counted, { overridden, hinted });
    store.set("mistakes", next);
    if (d.result.counted && hinted) {
      // Right, but only with the hint: it doesn't advance the schedule, and it comes round again at the back of this drill.
      d.tally.hinted += 1;
      d.queue.push(id);
    } else d.tally[d.result.counted ? "right" : "wrong"] += 1;
    if (overridden) d.tally.overrides += 1;
    if (d.result.counted && before && !before.learned && next.find((x) => x.id === id)?.learned) d.tally.learned += 1;
  }
  d.pos += 1;
  d.answer = "";
  d.hint = false;
  d.hintLevel = 0;
  d.result = null;
  d.empty = false;
  if (d.pos >= d.queue.length) d.finished = true;
  render();
}

function viewDrill() {
  const d = S.drill;
  if (!d.finished) drillMistake();
  const exit = () => { S.drill = null; render(); };
  const back = h("button", { class: "back", type: "button", onclick: exit }, "← Back to Revision");
  if (d.finished) {
    const t = d.tally;
    return h("section", { class: "page-narrow" }, back, h("div", { class: "eyebrow" }, "Fix-it drill · 復習"), h("h1", {}, "Drill complete"),
      h("div", { class: "drill center" },
        h("p", { class: "big" }, `${t.right} right`), h("p", { class: "muted" }, `${t.wrong} to practise again`),
        t.hinted ? h("p", {}, `${t.hinted} right with the hint: they don't count until you get them right without it.`) : null,
        t.learned ? h("p", {}, `${t.learned} mistake${t.learned === 1 ? "" : "s"} now counted as learned.`) : null,
        t.overrides ? h("p", { class: "muted" }, `You overrode the automatic grade ${t.overrides} time${t.overrides === 1 ? "" : "s"}.`) : null,
        h("button", { class: "primary", type: "button", onclick: exit }, "Back to Revision")));
  }
  const m = drillMistake();
  const r = d.result;
  const input = h("input", {
    type: "text", id: "drill-input", lang: "ja", autocomplete: "off", spellcheck: "false", maxlength: "300", class: "drill-input",
    placeholder: "Type the corrected sentence in Japanese", "aria-label": "Your corrected sentence", value: d.answer, disabled: !!r,
    oninput: (e) => { d.answer = e.target.value; },
    // Enter does NOT submit: it confirms an IME conversion and nothing else. Grading is only ever the Check button.
  });
  const bar = h("i", {});
  bar.style.width = `${Math.round((d.pos / d.queue.length) * 100)}%`;
  const parts = [
    h("div", { class: "meta-row" }, h("span", {}, h("b", {}, "Fix-it drill"), ` · ${d.pos + 1} of ${d.queue.length} · ${m.title}`)),
    h("div", { class: "progressline", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(d.queue.length), "aria-valuenow": String(d.pos) }, bar),
    h("p", {}, "Type the corrected sentence from memory."),
    reader.isReady() ? null : h("p", { class: "muted", role: "note" }, readingGradingNote(false)),
    h("div", { class: "prompt-box" }, h("div", { class: "label" }, "You said"), ja(m.original)),
    input,
  ];
  if (!r) {
    // Hints reveal one layer at a time: first the kind of mistake, then how the sentence begins.
    const layers = [];
    if (m.explanation.length) layers.push(["The kind of mistake", ja(m.explanation, "en")]);
    layers.push(["How it begins", h("span", { class: "ja" }, U.openingWords(plainText(m.correction)))]);
    const level = Math.min(d.hintLevel ?? 0, layers.length);
    parts.push(
      d.empty ? h("p", { class: "notice", role: "status" }, VERDICT_TEXT.empty) : null,
      ...layers.slice(0, level).map(([title, body]) => h("div", { class: "why hint-box" }, h("div", { class: "label" }, title), body)),
      h("div", { class: "actions" },
        h("button", { class: "primary", type: "button", onclick: checkDrill }, "Check"),
        level < layers.length ? h("button", { type: "button", title: "A right answer after a hint won't advance this mistake's schedule", onclick: () => { d.hintLevel = level + 1; d.hint = true; render(); } }, level ? "Show more" : "Show hint") : null,
        h("span", { class: "sp" }),
        h("button", { class: "link", type: "button", onclick: () => nextDrill(false) }, "Skip →")));
  } else {
    const typed = d.answer.normalize("NFKC").replace(/\s+/g, "");
    const masks = diffMasks(typed, plainText(m.correction));
    // The grader ignores punctuation, so don't highlight it as a difference.
    const unmark = (text, mask) => Array.from(text).map((c, i) => mask[i] && !/[、。，．,.！？!?「」『』（）()〜~…・:：;；"'“”‘’]/.test(c));
    const ok = r.counted;
    const label = r.verdict === "correct" ? `${VERDICT_TEXT.correct}${r.mode === "reading" ? " (same reading)" : ""}` : VERDICT_TEXT[r.verdict];
    const verdictText = r.counted !== r.auto ? (r.counted ? "Counted as correct (your override)" : "Counted as wrong (your override)") : label;
    parts.push(
      h("p", { class: `verdict ${ok ? "ok" : "bad"}`, role: "status" }, `${ok ? "✓" : "✗"} ${verdictText}`),
      ok && r.hinted ? h("p", { class: "muted" }, "You used the hint, so this won't advance the schedule. It comes round again at the end: answer it without the hint to move it on.") : null,
      r.verdict !== "correct" || r.counted !== r.auto
        ? [h("div", { class: "label" }, "Your answer"), h("p", { class: "yousaid said" }, plainMarked(typed, unmark(typed, masks.a)))] : null,
      h("div", { class: "label" }, "Say it this way"), h("p", { class: "corrected" }, jaMarked(m.correction, unmark(plainText(m.correction), masks.b), "ja")),
      m.explanation.length ? [h("div", { class: "label" }, "Why"), h("div", { class: "why" }, ja(m.explanation, "en"))] : null,
      h("div", { class: "actions" },
        h("button", { class: "primary", type: "button", id: "drill-next", onclick: () => nextDrill(true) }, d.pos + 1 >= d.queue.length ? "Finish" : "Next"),
        // Override either way: the stored correction is one good answer, not the only one.
        r.auto
          ? h("button", { class: "link", type: "button", onclick: () => { r.counted = !r.counted; render(); } }, r.counted ? "I actually got it wrong" : "Undo")
          : h("button", { type: "button", onclick: () => { r.counted = !r.counted; render(); } }, r.counted ? "Undo override" : "I was right: count it as correct")));
  }
  return h("section", { class: "page-narrow" }, back, h("div", { class: "eyebrow" }, "Fix-it drill · 復習"), h("h1", {}, "From memory, no peeking"), h("div", { class: "drill" }, ...parts));
}

function viewRevision() {
  if (S.drill) return viewDrill();
  const all = store.get("mistakes", []);
  const todo = all.filter((m) => !m.learned).length;
  const due = dueMistakes(all).length;
  const scenarios = [...new Map(all.map((m) => [m.scenarioId, m.title])).entries()];
  const select = h("select", { "aria-label": "Scenario", onchange: (e) => { S.rev.scenario = e.target.value; render(); } },
    h("option", { value: "all" }, "All scenarios"),
    scenarios.map(([id, title]) => h("option", { value: id, selected: S.rev.scenario === id }, title)));
  const seg = (id, label) => h("button", { type: "button", class: S.rev.filter === id ? "on" : "", "aria-pressed": S.rev.filter === id ? "true" : "false", onclick: () => { S.rev.filter = id; render(); } }, label);
  const search = h("input", { type: "search", class: "search", id: "rev-search", placeholder: "Search sentences, corrections, explanations…", value: S.rev.q, "aria-label": "Search",
    oninput: (e) => { S.rev.q = e.target.value; document.getElementById("rev-list")?.replaceChildren(...revisionList()); } });
  return h("section", {},
    h("div", { class: "eyebrow" }, "Revision · 復習"),
    h("h1", {}, todo ? `${todo} fix${todo === 1 ? "" : "es"} to make your own` : "Revision"),
    h("p", { class: "sub" }, all.length ? "Corrected sentence first: that is the one to remember." : "Look back at what the tutor corrected."),
    S.drillLoading ? h("p", { class: "muted", role: "status" }, "Loading the reading dictionary…") : null,
    h("div", { class: "toolbar" },
      h("div", { class: "seg" }, seg("todo", `To review · ${todo}`), seg("learned", "Learned"), seg("all", "All")),
      all.length ? select : null, search,
      todo ? (due ? h("button", { class: "primary", type: "button", onclick: () => startDrill(false) }, `Fix-it drill · ${Math.min(due, DRILL_MAX)} due`)
                  : h("button", { type: "button", title: "Nothing is due today", onclick: () => startDrill(true) }, "Fix-it drill: practise anyway")) : null),
    h("div", { id: "rev-list" }, revisionList()));
}

function viewVocab() {
  const bank = store.get("vocab", []);
  const due = dueVocab(bank);
  if (S.review) return viewVocabReview(bank);
  const today = localDate();
  const ui = S.vocabUI;
  const filter = ui.filter ?? (due.length ? "due" : "all");
  const matching = () => bank.filter((v) => (filter === "due" ? due.includes(v) : filter === "learned" ? v.box >= 5 : true)
    && (!ui.q.trim() || plainText(v.ja).toLowerCase().includes(ui.q.trim().toLowerCase()) || v.en.toLowerCase().includes(ui.q.trim().toLowerCase())));
  const seg = (id, label) => h("button", { type: "button", class: filter === id ? "on" : "", "aria-pressed": filter === id ? "true" : "false", onclick: () => { ui.filter = id; render(); } }, label);
  const search = h("input", { type: "search", class: "search", id: "vocab-search", placeholder: "Search words or meanings…", value: ui.q, "aria-label": "Search vocabulary",
    oninput: (e) => { ui.q = e.target.value; document.getElementById("vocab-list")?.replaceChildren(...vocabRows()); } });
  const row = (v) => {
    const d = U.humanDue(v.due, today);
    return h("div", { class: "vrow" }, h("span", { class: "word" }, ja(v.ja)), h("span", { class: "mean" }, v.en),
      h("span", { class: "ldots", role: "img", "aria-label": `${Math.min(5, v.box)} of 5` }, U.leitnerDots(v.box).map((f) => h("i", { class: f ? "f" : "" }))),
      h("span", { class: `due${d.hot ? " hot" : ""}` }, d.text));
  };
  const vocabRows = () => {
    if (!bank.length) return [h("p", { class: "muted" }, "Words from scenarios you complete are added here.")];
    const rows = matching();
    return rows.length ? [h("div", { class: "vgrid" }, rows.map(row))] : [h("p", { class: "muted" }, filter === "due" ? "Nothing due. Switch to All to see every word." : "No words match.")];
  };
  return h("section", {},
    h("div", { class: "eyebrow" }, "Vocabulary · 単語"), h("h1", {}, U.vocabHeading(bank.length, due.length)),
    h("p", { class: "sub" }, "Dots show Leitner box progress: five filled means learned."),
    h("div", { class: "toolbar" }, search,
      h("div", { class: "seg" }, seg("due", `Due ${due.length}`), seg("all", `All ${bank.length}`), seg("learned", "Learned")),
      due.length ? h("button", { class: "primary", type: "button", id: "vocab-review", onclick: startVocabReview }, `Review ${due.length} due →`) : null),
    h("div", { id: "vocab-list" }, vocabRows()));
}

/** Anki-style flashcards on their own screen: English first, say it, reveal, grade yourself. */
function viewVocabReview(bank) {
  const rv = S.review;
  const back = h("button", { class: "back", type: "button", onclick: () => { S.review = null; render(); } }, "← Back to Vocab");
  const head = [back, h("div", { class: "eyebrow" }, "Vocab review · 単語"), h("h1", {}, "Recall it before you reveal it")];
  const bar = h("i", {});
  bar.style.width = `${Math.round((rv.cleared / Math.max(1, rv.total)) * 100)}%`;
  const progress = h("div", { class: "progressline", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(rv.total), "aria-valuenow": String(rv.cleared) }, bar);
  const item = rv.done ? null : bank[rv.queue[rv.pos]];
  if (!rv.done && !item) { S.review = null; return viewVocab(); }
  if (rv.done) {
    return h("section", { class: "page-narrow" }, ...head,
      h("div", { class: "flash" }, h("div", { class: "meta-row" }, h("b", {}, "Review complete"), h("span", {}, `${dueVocab(bank).length} due`)), progress,
        h("p", { class: "mean" }, h("span", { class: "jp" }, "お疲れ様でした"), ` · ${rv.cleared} word${rv.cleared === 1 ? "" : "s"} cleared.`),
        h("div", { class: "row" }, h("button", { class: "primary", type: "button", onclick: () => { S.review = null; render(); } }, "Back to Vocab"))));
  }
  const grade = (good) => {
    bank[rv.queue[rv.pos]] = gradeVocab(item, good);
    store.set("vocab", bank);
    S.review = { ...U.advanceReview(rv, good), revealed: false };
    render();
  };
  return h("section", { class: "page-narrow" }, ...head,
    h("p", { class: "sub" }, "English first, like Anki. Say the Japanese in your head, then show it and grade yourself honestly."),
    h("div", { class: "flash" },
      h("div", { class: "meta-row" }, h("b", {}, `Review ${Math.min(rv.cleared + 1, rv.total)} / ${rv.total}`), h("span", {}, `${dueVocab(bank).length} due`)), progress,
      h("p", { class: "mean" }, item.en),
      h("div", { class: "answer" }, h("span", { class: `word${rv.revealed ? "" : " concealed"}`, "aria-hidden": rv.revealed ? null : "true" }, ja(item.ja))),
      rv.revealed
        ? h("div", { class: "row" }, h("button", { type: "button", id: "review-again", onclick: () => grade(false) }, "Again"), h("span", { class: "sp" }),
            h("button", { class: "stop link", type: "button", onclick: () => { S.review = null; render(); } }, "Stop"),
            h("button", { class: "matcha", type: "button", id: "review-got", onclick: () => grade(true) }, "Got it"))
        : h("div", { class: "row" }, h("button", { class: "primary", type: "button", id: "review-show", onclick: () => { S.review = { ...rv, revealed: true }; render(); } }, "Show Japanese"),
            h("button", { class: "stop link", type: "button", onclick: () => { S.review = null; render(); } }, "Stop"))));
}

/** Use another model from now on (this session and later ones). Throws AppError for an invalid name. */
function switchModel(name) {
  const m = String(name ?? "").trim();
  api.setModel(m);
  S.settings.models = { ...S.settings.models, [PROVIDER.id]: m };
  saveSettings();
}

function modelControl() {
  const info = api.sessionInfo();
  const listId = "model-list";
  const input = h("input", { type: "text", list: listId, value: info?.model ?? "", maxlength: "100", spellcheck: "false", "aria-label": "Model" });
  const msg = h("span", { class: "muted", "aria-live": "polite" });
  const apply = () => {
    try {
      api.setModel(input.value);
      S.settings.models = { ...S.settings.models, [PROVIDER.id]: input.value.trim() };
      saveSettings();
      msg.textContent = "Saved.";
    } catch (e) {
      msg.textContent = errMsg(e);
    }
  };
  return [input, h("datalist", { id: listId }, (info?.models ?? []).map((m) => h("option", { value: m }))), h("button", { type: "button", onclick: apply }, "Use"), msg];
}

function readerNote() {
  if (S.settings.readings !== "local") return "The model supplies every reading, which makes each reply longer.";
  if (reader.isReady()) return `JMdict dictionary first (${reader.readerInfo().words.toLocaleString()} words); the model is asked only about words the dictionary isn't sure of. JMdict © EDRDG, CC BY-SA 4.0.`;
  return S.readerState === "failed" ? "The dictionary couldn't be loaded, so the model is supplying readings." : "Loading the dictionary…";
}

const IDLE_CHOICES = [5, 15, 30, 60, 120, 240];
const idleLabel = (m) => (m >= 60 && m % 60 === 0 ? `${m / 60} hour${m === 60 ? "" : "s"}` : `${m} min`);

/** Apply a staged import (atomic: on a full store nothing changes) and refresh what the app holds in memory. */
function finishImport(plan, mode) {
  try {
    applyImport(store, plan, mode);
    S.settings = loadSettings(store);
    applyReadingMode();
    S.scenarios = store.get("scenarios", S.scenarios);
    const a = plan.added;
    S.notice = mode === "replace"
      ? `Replaced this browser's history with the backup (${plan.incoming.scores} scores, ${plan.incoming.mistakes} mistakes, ${plan.incoming.vocab} words).`
      : `Merged the backup: added ${a.scores} score${a.scores === 1 ? "" : "s"}, ${a.mistakes} mistake${a.mistakes === 1 ? "" : "s"} and ${a.vocab} word${a.vocab === 1 ? "" : "s"}. Nothing newer here was overwritten.`;
  } catch (ex) { S.notice = ex.message; } // quota failure: the store is exactly as it was, and the message says so
  S.importPlan = null;
}

/** The choice shown after picking a backup file when this browser already has history. */
function importBox(plan) {
  const n = (k, w) => `${k} ${w}${k === 1 ? "" : "s"}`;
  const line = (label, c, when) => h("p", {}, h("b", {}, label), ` ${n(c.scores, "score")}, ${n(c.mistakes, "mistake")}, ${n(c.vocab, "word")}`, c.latest ? `; latest practice ${c.latest}` : "", when ?? "");
  return h("div", { class: "importbox", role: "alertdialog", "aria-label": "Import backup" },
    plan.stale ? h("p", { class: "warn" }, "This backup is older than the history in this browser.") : null,
    line("Backup", plan.incoming, plan.exportedAt ? ` (exported ${plan.exportedAt.slice(0, 10)})` : ""),
    line("This browser", plan.current),
    h("p", {}, `Merge adds ${n(plan.added.scores, "score")}, ${n(plan.added.mistakes, "mistake")} and ${n(plan.added.vocab, "word")}, keeps everything already here, and keeps deleted mistakes deleted. `, describeReplaceLoss(plan)),
    h("div", { class: "ctl" },
      h("button", { type: "button", class: "primary", onclick: () => { finishImport(plan, "merge"); render(); } }, "Merge (recommended)"),
      h("button", { type: "button", onclick: () => { finishImport(plan, "replace"); render(); } }, "Replace everything"),
      h("button", { type: "button", class: "link", onclick: () => { S.importPlan = null; render(); } }, "Cancel")));
}

function viewSettings() {
  const st = S.settings;
  const set = (k, v) => { st[k] = v; saveSettings(); };
  const permission = notify.permission();
  const vault = !!store.get(vaultKey);
  const fileIn = (accept, label, onText, maxBytes = MAX_FILE) => h("input", { type: "file", accept, "aria-label": label, onchange: async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      if (f.size > maxBytes) throw new Error("File is too large.");
      onText(await f.text());
    } catch (ex) { S.notice = ex.message; }
    e.target.value = "";
    render();
  } });
  const sw = (checked, label, onchange) => h("div", { class: "ctl fixed" }, h("input", { type: "checkbox", role: "switch", class: "switch", checked, "aria-label": label, onchange: (e) => onchange(e.target.checked) }));
  const row = (title, desc, ...ctl) => h("div", { class: "setrow" }, h("div", { class: "txt" }, h("b", {}, title), desc ? h("p", {}, desc) : null), ...ctl);
  const idle = [...new Set([...IDLE_CHOICES, st.idleMinutes])].sort((a, b) => a - b);
  return h("section", { class: "settings" },
    h("div", { class: "eyebrow" }, "Settings · 設定"), h("h1", {}, "Settings"),
    S.notice ? h("p", { class: "notice", role: "status" }, S.notice) : null,
    h("div", { class: "group" }, h("div", { class: "label" }, "Practice"),
      row("Daily reminder", `Browser notification at ${st.reminderTime} while the tab is open. Notifications: ${permission}.`,
        h("div", { class: "ctl" },
          h("input", { type: "time", value: st.reminderTime, "aria-label": "Reminder time", onchange: (e) => set("reminderTime", e.target.value) }),
          permission === "default" ? h("button", { type: "button", onclick: async () => { await notify.requestPermission(); render(); } }, "Allow") : null),
        sw(st.reminderEnabled, "Daily reminder", (v) => set("reminderEnabled", v))),
      row("Refresh scenarios on load", "Generates fresh scenarios each visit. Uses a few tokens.", sw(st.refreshOnLoad, "Refresh scenarios on load", (v) => set("refreshOnLoad", v))),
      row("Read tutor replies aloud", "Speak each reply as it arrives.", sw(st.speak, "Read tutor replies aloud", (v) => set("speak", v)))),
    h("div", { class: "group" }, h("div", { class: "label" }, "Reading"),
      row("Furigana", "Show readings above kanji. Also in the navbar.", sw(st.furigana, "Furigana", setFurigana)),
      row("Reading source", readerNote(),
        h("div", { class: "ctl" }, h("select", { "aria-label": "Furigana readings", onchange: (e) => { set("readings", e.target.value); applyReadingMode(); render(); } },
          h("option", { value: "local", selected: st.readings === "local" }, "Dictionary first"),
          h("option", { value: "model", selected: st.readings === "model" }, "Ask the model"))))),
    h("div", { class: "group" }, h("div", { class: "label" }, "Model"),
      row(`${PROVIDER.short} model`, "Pick from the list or type a model name. Applies from your next message.", h("div", { class: "ctl" }, ...modelControl()))),
    h("div", { class: "group" }, h("div", { class: "label" }, "Your data"),
      row("Backup", "Scores, vocabulary and mistakes live in this browser only. Exports never include your API key.",
        h("div", { class: "ctl" },
          h("button", { type: "button", onclick: () => {
            try { download("japanese-tutor-backup.json", exportBackup(store), "application/json"); }
            catch (ex) { S.notice = ex.message; render(); } // e.g. over the import size limit: say so before making a file
          } }, "Export backup"),
          h("button", { type: "button", onclick: () => download("scenarios.md", serializeScenariosMd(S.scenarios), "text/markdown") }, "Export scenarios.md"))),
      row("Import backup", "Restore a backup (.json) exported from this app. If this browser already has history you choose how: merge keeps everything newer here.", h("div", { class: "ctl" },
        fileIn(".json", "Import backup (.json)", (t) => {
          const plan = planImport(store, t);
          if (!plan.hasHistory) return finishImport(plan, "merge"); // nothing here to overwrite
          S.importPlan = plan;
        }, MAX_BACKUP * 3))), // bytes: Japanese text is up to 3 bytes a character
      S.importPlan ? importBox(S.importPlan) : null,
      row("Import scenarios", "Replace the scenarios with a scenarios.md file.", h("div", { class: "ctl" },
        fileIn(".md", "Import scenarios.md", (t) => {
          const { scenarios, errors } = parseScenariosMd(t);
          if (!scenarios.length) throw new Error("No valid scenarios found.");
          S.scenarios = scenarios; store.set("scenarios", scenarios);
          S.notice = `Imported ${scenarios.length} scenarios${errors.length ? ` (${errors.length} skipped)` : ""}.`;
        })))),
    h("div", { class: "group" }, h("div", { class: "label" }, "Developer"),
      row("Turn details", "Show timing and furigana-source details under each tutor reply. Collapsed to one quiet line; expand for the step breakdown.", sw(st.turnDetails, "Turn details", setTurnDetails))),
    h("div", { class: "group" }, h("div", { class: "label" }, "About"),
      row("Credits", "Artwork: AI-generated, using existing images as a reference for style. Fonts: Hanken Grotesk and Shippori Mincho (SIL Open Font License). Readings: JMdict © EDRDG (CC BY-SA 4.0).")),
    h("div", { class: "secpanel" }, h("b", { class: "sec-title" }, "Security"),
      row("Auto lock duration", "You will be logged out of this app after this much inactivity.",
        h("div", { class: "ctl" }, h("select", { "aria-label": "Lock after", onchange: (e) => set("idleMinutes", Number(e.target.value)) },
          idle.map((m) => h("option", { value: String(m), selected: m === st.idleMinutes }, idleLabel(m)))))),
      row("Log out", "Removes your key from memory. Your saved key stays encrypted on this device, so you can unlock it with your passphrase next time.",
        h("div", { class: "ctl" }, h("button", { type: "button", id: "logout-btn", onclick: () => logoutAndClear() }, "Log out"))),
      row("Log out and forget saved key", vault ? "Also deletes the encrypted saved key from this device. You will need to paste your API key again next time." : `No ${PROVIDER.short} key is saved on this device.`,
        h("div", { class: "ctl" }, h("button", { type: "button", class: "primary", id: "forget-btn", disabled: !vault, onclick: logoutAndForget }, "Log out & forget")))));
}

// ---------- shell ----------------------------------------------------------------------------

function usageLabel() {
  const u = api.usageSummary();
  return u.cost != null ? `≈ $${u.cost.toFixed(2)}` : `${u.tokens.toLocaleString()} tokens`;
}

/** Furigana on/off. Updates the chip(s) in place (no re-render, so the conversation doesn't jump) and the Settings switch. */
function setFurigana(on) {
  S.settings.furigana = on;
  saveSettings();
  document.body.classList.toggle("no-furigana", !on);
  for (const chip of document.querySelectorAll("button.furi")) {
    chip.setAttribute("aria-checked", String(on));
    chip.querySelector(".sw")?.classList.toggle("on", on);
  }
  if (S.view === "settings") render();
}

function setTurnDetails(on) {
  S.settings.turnDetails = on;
  saveSettings();
  render();
}

function goPractise() {
  if (S.view === "picker") return;
  setView(S.session && S.view !== "chat" ? "chat" : "picker");
}

function header() {
  const practise = S.view === "picker" || S.view === "chat";
  const nav = (active, kanji, label, go) => h("button", { type: "button", class: active ? "nav active" : "nav", onclick: go, "aria-current": active ? "page" : null },
    h("small", { "aria-hidden": "true" }, kanji), label);
  const furiOn = S.settings.furigana;
  const chip = h("button", { type: "button", class: "furi", role: "switch", "aria-checked": String(furiOn), title: "Show or hide furigana readings", onclick: () => setFurigana(!S.settings.furigana) },
    h("span", { class: "kana", "aria-hidden": "true" }, "あ"), h("span", { class: "furi-label" }, "Furigana"), h("span", { class: `sw${furiOn ? " on" : ""}`, "aria-hidden": "true" }));
  const gear = icon([svg("circle", { cx: "12", cy: "12", r: "3" }),
    svg("path", { d: "M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3h0a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9v0a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" })], 18, "1.8");
  const door = icon([svg("path", { d: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" }), svg("path", { d: "M16 17l5-5-5-5" }), svg("path", { d: "M21 12H9" })], 18, "1.8");
  const vault = !!store.get(vaultKey);
  const detailsOn = S.settings.turnDetails;
  const menu = S.menuOpen
    ? h("div", { class: "menu", id: "profile-menu", role: "menu" },
        h("div", { class: "menu-info" }, h("b", {}, `${PROVIDER.short} · ${api.sessionInfo()?.model ?? ""}`), h("span", {}, vault ? "Saved key on this device" : "No key saved on this device")),
        h("button", { class: "menu-item", role: "menuitem", type: "button", onclick: () => setView("settings") }, h("span", { class: "mi" }, gear), "Settings"),
        h("button", { class: "menu-item", role: "menuitemcheckbox", type: "button", "aria-checked": String(detailsOn), onclick: () => setTurnDetails(!S.settings.turnDetails) },
          h("span", { class: "mi", "aria-hidden": "true" }, "◐"), h("span", {}, "Turn details", h("small", {}, "Timing and furigana sources under each reply")), h("span", { class: `sw${detailsOn ? " on" : ""}`, "aria-hidden": "true" })),
        h("div", { class: "menu-div" }),
        h("button", { class: "menu-item", role: "menuitem", type: "button", onclick: () => logoutAndClear() }, h("span", { class: "mi" }, door),
          h("span", {}, "Log out", h("small", {}, vault ? "Saved key stays encrypted on this device" : "Removes your key from memory"))),
        h("button", { class: "menu-item forget", role: "menuitem", type: "button", disabled: !vault, onclick: logoutAndForget }, h("span", { class: "mi", "aria-hidden": "true" }, "✕"),
          h("span", {}, "Log out and forget saved key", vault ? null : h("small", {}, "No saved key on this device"))))
    : null;
  return h("header", {},
    h("div", { class: "logo" }, h("div", { class: "hanko jp", "aria-hidden": "true" }, "語"), h("div", {}, h("b", {}, "Japanese Tutor"), h("span", { class: "sub-brand" }, "日本語会話"))),
    h("nav", { "aria-label": "Sections" },
      nav(practise, "練習", "Practise", goPractise), nav(S.view === "progress", "記録", "Progress", () => setView("progress")),
      nav(S.view === "vocab", "単語", "Vocab", () => setView("vocab")), nav(S.view === "revision", "復習", "Revision", () => setView("revision"))),
    h("div", { class: "meta" },
      h("span", { class: "tokens", title: "Usage this visit" }, usageLabel()), chip,
      h("span", { class: "menu-wrap" },
        h("button", { class: "account", id: "profile-btn", type: "button", "aria-label": "Account menu", "aria-haspopup": "menu", "aria-expanded": S.menuOpen ? "true" : "false",
          "aria-controls": S.menuOpen ? "profile-menu" : null, onclick: () => { S.menuOpen = !S.menuOpen; render(); } }, "人"),
        menu)));
}

function storageAlert() {
  if (!S.storageWarning) return null;
  return h("div", { class: "alert", role: "alert" }, S.storageWarning, " ",
    h("button", { class: "link", type: "button", onclick: () => { S.storageWarning = ""; render(); } }, "Dismiss"));
}

function render() {
  if (S.view !== "login" && !api.isLoggedIn()) S.view = "login";
  if (S.fatal) { app.replaceChildren(h("p", { class: "error" }, S.fatal)); return; }
  const views = { login: viewLogin, picker: viewPicker, chat: viewChat, progress: viewProgress, vocab: viewVocab, revision: viewRevision, settings: viewSettings };
  const logged = S.view !== "login";
  document.body.classList.toggle("view-login", !logged); // the login page gets the river-gorge ink wash
  // Keep the cursor in the freestyle topic box if a background refresh re-renders the page while typing.
  const active = document.activeElement;
  const keep = active?.id === "freestyle-topic" ? { start: active.selectionStart, end: active.selectionEnd } : null;
  app.replaceChildren(logged ? h("div", { class: "sheet" }, header(), storageAlert(), h("main", {}, views[S.view]())) : views.login());
  if (keep) {
    const t = document.getElementById("freestyle-topic");
    if (t) {
      t.focus();
      t.setSelectionRange(keep.start ?? t.value.length, keep.end ?? t.value.length);
    }
  }
  if (S.view === "revision" && S.drill && !S.drill.finished) {
    const el = document.getElementById(S.drill.result ? "drill-next" : "drill-input");
    if (el && !el.disabled) el.focus();
  }
  if (S.view === "chat") {
    // The page itself scrolls now (the input is pinned): jump to the newest message.
    const scroller = document.scrollingElement;
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
    const input = document.getElementById("chat-input");
    if (input && !input.disabled) input.focus();
  }
}

// The garden watercolour, fixed behind the whole app at full strength (hidden on the login page).
function addBackground() {
  document.body.prepend(h("div", { class: "bg-stage", "aria-hidden": "true" }, h("div", { class: "bg-art" })));
}

async function boot() {
  const repairs = sanitizeStore(store); // wrong-shaped saved data is repaired (and set aside) before any view reads it
  if (repairs.length) S.storageWarning = describeRepairs(repairs);
  addBackground();
  document.body.classList.toggle("no-furigana", !S.settings.furigana);
  applyReadingMode();
  try {
    const [prompt, md] = await Promise.all([fetchText("/tutor-prompt.md"), fetchText("/scenarios.md")]);
    S.tutorPrompt = prompt;
    S.seed = parseScenariosMd(md).scenarios;
  } catch {
    S.fatal = "Couldn't load the app files. Is the server running?";
  }
  const stored = store.get("scenarios", []);
  const kept = [];
  for (const s of Array.isArray(stored) ? stored : []) {
    try { kept.push(validateScenario(s)); } catch { /* fall back to the seed for this one */ }
  }
  const have = new Set(kept.map((s) => s.id));
  const seedById = new Map(S.seed.map((s) => [s.id, s]));
  S.scenarios = [...kept.map((s) => keepCategory(s, seedById.get(s.id))), ...S.seed.filter((s) => !have.has(s.id))];
  render();
  notify.startReminder({
    getSettings: () => S.settings,
    hasPracticedToday: () => practicedToday(scores()),
    markFired: (d) => { S.settings.lastReminderDate = d; saveSettings(); if (S.view !== "login") render(); },
  });
}

boot();
