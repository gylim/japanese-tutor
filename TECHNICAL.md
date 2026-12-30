# Technical notes

How the Japanese tutor works under the hood. For what the app does and how to use it, see [README.md](README.md); for how API keys are protected, see [SECURITY.md](SECURITY.md).

The app is plain HTML, CSS and ES modules with **no build step and no third-party dependencies** (the one vendored library is the Anthropic SDK). `server.js` is a small dependency-free static server for running it locally.

## Running and testing

```bash
node server.js          # Node 20+, no npm install; serves http://localhost:8080 (PORT to change it)
node --test tests/      # the whole test suite (the server tests bind a temporary loopback port)
```

Run the app on its own origin and do not host other apps on the same port: scenarios, scores, vocabulary and mistakes are stored per origin in `localStorage`.

## Project layout

| Path | What it holds |
|---|---|
| `index.html`, `styles.css` | The page shell (with a fallback Content-Security-Policy `<meta>`) and all styling. |
| `src/app.js` | UI and application state; every screen is built with `src/dom.js`, which only creates text nodes. |
| `src/api.js`, `src/adapter-*.js`, `src/providers.js` | Provider-agnostic model calls, the two adapters (Anthropic SDK; fetch-based OpenAI-compatible) and the provider registry. |
| `src/schema.js`, `src/prompts.js`, `tutor-prompt.md`, `scenarios.md` | Structured-output schemas, short task prompts, the tutor's system prompt and the scenarios. |
| `src/furigana.js`, `src/reader.js`, `src/counters.js`, `src/names.js`, `assets/readings.json` | Furigana validation and rendering, and the local dictionary reader. |
| `src/storage.js`, `src/scenarios.js`, `src/dates.js` | Local storage, scores, vocabulary, mistakes, backups, scenario parsing. |
| `src/drill.js`, `src/diff.js`, `src/ui-format.js`, `src/panel.js`, `src/progress.js`, `src/voice.js`, `src/notify.js` | Drill grading, change highlighting, wording helpers, score-panel state, step tracking, voice input, reminders. |
| `src/crypto.js`, `src/redact.js`, `src/headers.js`, `server.js` | Optional key encryption, key redaction, security headers, local server. |
| `evals/` | A manual evaluation of the tutor (see below). Not served and not part of `npm test`. |
| `scripts/` | `build-reading-index.mjs` (rebuilds the dictionary), `measure-name-deferral.mjs` (see Names), and packaging and static-build helpers. |
| `tests/` | The test suite. |

`assets/washi.svg` is still served but no longer used by the stylesheet.

## The tutor

The tutor's behaviour lives in **`tutor-prompt.md`**, loaded as the system prompt. It requires the tutor to never invent a reading, never over-correct acceptable business Japanese, and to ask a clarifying question when a sentence is ambiguous. Each turn is a structured reply: a status (`ok`, `corrected` or `needs_clarification`), the corrected sentence and explanation when needed, the tutor's reply, vocabulary used, and a `scenario_complete` flag that ends the session and triggers scoring.

- **Scenarios** (`scenarios.md`): ten, each with an id, English and Japanese titles, setting, tutor role, start, end condition and vocabulary. An optional `category:` line (for example `Work · Meeting`) is shown as the card's eyebrow; it is not sent to the model. Scenarios are refreshed with new details on load (Settings → *Refresh scenarios on load*) and again after one is completed; a refreshed scenario keeps its category.
- **Models:** the app lists the provider's chat models at login and picks a default (Claude Opus 5.5 for Anthropic, otherwise the best match for each provider's preferences, with a fixed fallback in `src/providers.js`). Change it in **Settings → Model**, or type any model name at login. Provider model names change often; if the default is not available to an account, pick another.
- **Structured output:** providers are asked for a JSON-schema response; if one rejects that, the app retries once in plain JSON mode. Every field is validated either way, and a reply that cannot be parsed is reported as a model-output problem.
- **Anthropic refusal fallback:** Claude requests use the server-side refusal-fallback beta (`USE_REFUSAL_FALLBACK` in `src/adapter-anthropic.js`). Set it to `false` if an account cannot use it.
- **Re-vendoring the SDK:** bundle `@anthropic-ai/sdk` with esbuild (`--bundle --format=esm --platform=browser --minify`) to `vendor/anthropic-sdk.js`, review it, and update the SHA-256 in `tests/security.test.mjs`. The current bundle is `@anthropic-ai/sdk` 1.17.0.
- **Cost display:** usage shows estimated dollars for Claude only; other providers show token counts.

## How furigana is guaranteed

In **Ask the model** mode the model returns all Japanese as segments `{t, r}` through a strict JSON schema. The app checks every segment: any kanji without a valid kana reading triggers one automatic repair request, and anything still missing is shown with a visible red `?` reading rather than bare kanji. A very long segment (a whole sentence in one `<ruby>`) is split into kanji runs so it can wrap.

## Furigana from a dictionary (fewer model calls)

By default the app reads kanji itself, from JMdict, and asks the model only about words it is not sure of (Settings → *Reading source*; choose *Ask the model* to get the old behaviour back).

- **What the model does:** it writes plain Japanese strings (no `{t, r}` segments), so replies are much shorter. When the learner's sentence is corrected, the app uses their own typed text as the "original", so the model no longer repeats it.
- **What the app does** (`src/reader.js`, `src/counters.js`): longest-match lookup in `assets/readings.json`, verb and adjective deinflection (食べました → 食 *た* べました), お/ご prefixes (お越し), number + counter rules (三十分 → さんじゅっぷん), and "commonality bias" (the common reading wins; prefixes, suffixes and counters rank lower).
- **What it will not guess:** words flagged as ambiguous (see the threshold below), numerals that are not well formed, names and other kanji runs that fall apart into pieces (田中部長), and kanji that are not in the dictionary are left unread. Only those words go to the model, in the same repair step as before; if the model declines, they show a red "?".
- **Numbers and counters** (`src/counters.js`): the numeral must be well formed. 千/百/十 each appear at most once, in decreasing order, with a digit 二–九 in front (三百六十五, 一万五千); a digit run (一一, 二三, 一二三), a repeated unit (十十), positional year digits (二〇二四), a leading 一 before a unit (一十, 一千) and a bare 万 (万円) are *deferred*, never given a confident reading. 日間 is a duration (一日間 いちにちかん, 二日間 ふつかかん) while 日 after a month is a date (四月一日 ついたち). 分間 is a counter of its own (三十分間 さんじゅっぷんかん).
- **Decided by context, on purpose:** お/ご + a word the dictionary lists with the kana prefix (お客様, お願い) is read as one word. 前 is read まえ only after の or a kana verb ending and before a particle (会議の前に, 食べる前に); after a kanji (契約前に: ぜん?), before a kanji (前社長) or on its own it stays unread. 私 (わたし/わたくし) and 家 (いえ/うち) stay unread: which one is right is a choice of register, not something the text settles. `tests/reader-real.test.mjs` pins each of these decisions against the real index, so changing one is deliberate.
- **The ambiguity threshold, honestly.** At build time each reading gets a commonality score (+4 if the kanji spelling is marked common, +2 if the reading is, minus a few points for rare or archaic forms). A word is flagged ambiguous only when its top two readings are *less than 1.0 apart*. The scores are whole numbers, so in practice that means an **exact tie**. In the current index, 1,613 of the 3,260 words with more than one reading are flagged. The rest are read with the top reading even when a second one is common in real text: 人 → ひと (not にん/じん), 上手 → じょうず (not うわて), 生 → なま; 下手 is flagged but 大事 → だいじ (not おおごと) is not. A word where one reading is "common" and the other is too, but the scores differ by even one point, is therefore read confidently. That is a known limitation, not a guarantee of correctness; the model check and your own eyes are still the backstop, and a context rule above is the fix for a word that matters. Settings and the turn details show, for example, "12 words read from the dictionary; no model call needed".
- **Fallback:** if `assets/readings.json` cannot be loaded, the app uses the model for readings.
- **Measured** in an early spike on 113 hand-checked sentences (the spike is not in this repository, and this is not a guarantee): about 83% of sentences were read entirely from the dictionary; of those, about 98% were correct. Known misses: slang pronunciations (映え → ばえ), and anything the dictionary does not list.
- **Rebuilding the dictionary:** download the `jmdict-eng` JSON from [jmdict-simplified](https://github.com/scriptin/jmdict-simplified/releases) and run `node scripts/build-reading-index.mjs path/to/jmdict-eng-<version>.json`. The result is about 7.5 MB (about 2.3 MB sent gzipped) and currently holds 211,538 spellings. There are no npm dependencies.
- **Licence:** `assets/readings.json` is derived from JMdict (© EDRDG, CC BY-SA 4.0); see `assets/JMDICT-LICENSE.txt` and [NOTICE.md](NOTICE.md). Keep that notice with the file if you share it.

### Names before さん / 様

A kanji run right before さん, さま or 様 is probably a name, and a name's reading is not the dictionary's common-noun reading (御手洗 is おてあらい in the dictionary but みたらし as a surname; 四月一日 is わたぬき, not しがつついたち). In that position the reader reads the run only if it is a verified surname or ends in an ordinary noun or title; otherwise it is left unread so the model is asked (or it shows `?`). Both lists are in `src/names.js` (`VERIFIED_NAMES`, `NAME_CONTEXT_NOUNS`) and are tested in `tests/reader-names.test.mjs`. A hiragana letter after さん/さま (さんぽ, さまざま) means a longer word, not the honorific, and a dictionary word such as 上さん glued to a kanji before it (井上さん) is treated as name + honorific. `node scripts/measure-name-deferral.mjs` reports the cost on the reader sentence set: +4 deferred words, and the surname list reads 10 words that used to defer (田中さん and similar), so the net is 6 fewer deferrals.

## Chat screen

- **Turn order:** for each learner message, the correction is shown as an inset inside the learner's own bubble (a more natural version plus one or two sentences of explanation, or "No correction needed"); the tutor's reply is the next bubble. A clarifying question stays in the tutor's bubble.
- **Progress while waiting:** while the tutor is thinking (or a session is being scored) the chat shows an animated indicator and a step card: *waiting for the model → checking the reply format → checking furigana*, each with a state icon, a live timer and a detail line. A step running past 30 s turns amber and the card opens; **Cancel** aborts the request, and a request with no answer after 120 s times out. When something fails, the card opens on the failing step with **Retry**, **Copy details** (a plain-text report with provider, model, step timings and the error; it never contains your key or your conversation) and a model switcher. Animations are disabled under the operating system's "reduce motion" setting.
- **Turn details:** once a reply has arrived, its bubble carries a collapsed "Reply ready · 2.8 s · Details" line. Expanded, it shows the provider and model, the three steps with timings, a proportional waterfall, and JMdict / model furigana source chips. Per-turn timings are kept in memory only. Switch it off in **Settings → Developer → Turn details** or the **人** menu (stored as the `turnDetails` setting, default on).
- **Score panel** (`src/panel.js`): a session is scored automatically when the tutor marks the scenario complete, or with **End & score**. The conversation stays on screen. On windows 900px wide or more it becomes a scrollable panel on the left with the score panel beside it on the right, and a "Session complete" bar pinned at the bottom of the conversation panel (**Hide score** / **Show score**). On narrower screens the score is a bottom sheet: a "✓ Session complete · 78/100 · View score ▲" bar sits above the tab bar, tapping it slides the score up (✕, the toggle or Escape collapse it). The breakpoint (899px) is mirrored in CSS and in `narrowMQ` in `src/app.js`; change both together.
- **Goal and scene** panels collapse after your first message; you can reopen them.

## Voice input (push-to-talk)

Hold the mic button (or focus it and hold Space/Enter) and speak Japanese; release to finish. What the browser heard is typed into the message box live, so you can edit it or re-record (holding again replaces it, or turn on the **Append voice to text** chip to add to it) before pressing Send. It uses the browser's built-in `SpeechRecognition` with `lang = "ja-JP"`: free, no API key. In Chrome and Edge the audio is transcribed by the browser vendor's own speech service (so it needs internet); Safari uses Apple's. This app never receives or stores audio. If the browser has no `SpeechRecognition` (for example Firefox), the mic is disabled with a clear message and typing works as before. The `Permissions-Policy` header allows the microphone for this site only.

**Troubleshooting.** "The speech service couldn't be reached" is raised by the browser itself, not this app. Brave and plain Chromium ship without the speech service, so voice never works there; a work network or VPN can also block it in Chrome or Edge. Where Chrome supports it (139+), the app uses on-device Japanese recognition (a one-time language pack download), which needs no network. Otherwise use Chrome, Edge or Safari on an open network, or dictate with your computer's own dictation into the message box.

## Progress, vocabulary and the Today strip

- **Progress:** average scores, streak, trend chart and history table, from the scores saved in the browser (the newest 2,000 are kept).
- **Vocabulary** is a simple Leitner system: boxes 0 to 5 with review intervals of 1, 2, 4, 8 and 16 days. The page has Due / All / Learned views and a search; review is a flashcard screen where *Again* puts the card back at the end of the current review (the grade is saved immediately).
- **Today (今日) strip** (Practise page only): *Review N words* (to the flashcards) and *Fix N sentences* (to the fix-it drill, at most 12 at a time). Each button disappears at zero, and the strip disappears when both are zero.
- **Reminder:** a browser notification at the chosen time while the app is open and nothing has been practised that day (`src/notify.js`). A reminder time such as `99:99` is rejected and falls back to the default.

## Revision (past mistakes)

Every time the tutor corrects one of your sentences, the app saves it (your sentence with furigana, the correction, and the English explanation) the moment the reply arrives, so even abandoned sessions count. The **Revision** page lists them newest first, grouped by day, with the changed characters highlighted in both your sentence and the correction, a speaker button to hear the correct version, and **Mark as learned**. Filter by To review / Learned / All and by scenario, or search the text. The newest 1,000 mistakes are kept. **Delete** (in the `···` menu, with a confirmation) removes one mistake. The deletion is remembered and written into backups as `deletedMistakes`, so importing an older backup does not bring it back.

### Fix-it drills

**Fix-it drill** shows the sentence you originally got wrong and asks you to type the corrected version from memory. It is its own screen and nothing is sent to the model.

- **Grading** (`src/drill.js`): your answer is compared with the stored correction, ignoring spaces, full-/half-width and punctuation. An answer in kana, or with some words in kana, also counts if it has the same reading (kanji are read with the local dictionary, and only when every one can be read with confidence). The drill loads the dictionary itself, whatever the *Reading source* setting; if it cannot be loaded, the drill says so and only the exact text (or an all-kana answer) is matched. If you retype the original mistake it says so; very similar answers are marked "close". Changed characters are highlighted.
- **Enter does not submit.** Enter only confirms an IME conversion; the **Check** button is the only way to grade an answer.
- **Hints, in two layers:** *Show hint* first reveals the tutor's explanation (the kind of mistake), then the opening words of the correct sentence. A right answer given after looking at a hint is recorded (`hints`) but does **not** advance the schedule: the box, right-count and due date stay as they were, the mistake goes to the back of the queue, and it must be answered right *without* a hint before it moves on or can become learned. A hinted wrong answer is just a wrong answer.
- **Override:** the stored correction is one good answer, not the only one. After any result you can flip it (*I was right: count it as correct*, or *I actually got it wrong*). Overrides are counted per mistake.
- **Scheduling:** right answers move a mistake up a box (due again after 1, 2, 4 days and so on); after three in a row it is marked learned. A wrong answer sends it back to box 0, due today, and re-opens a learned one. Progress is saved on the mistake and backs up with the rest of your history.

## Your data: storage, backups and repair

All history lives in `localStorage` in the browser; there is no server-side storage and no sync.

- **Import and export.** Importing never silently overwrites newer history. If this browser already has history, choosing a file shows both sides (counts and latest-practice dates, and a warning when the backup is older) and asks you to pick: **Merge** (the default) combines by record identity and keeps whichever copy was changed most recently: mistakes by id (latest edit wins), vocabulary words by text (the more recently reviewed copy wins), scores by session; settings already here are kept. **Replace everything** says what it would discard first. Deleted mistakes stay deleted either way. Import is all-or-nothing: the backup is validated and staged first, and if the browser's storage fills up part-way, everything written so far is put back and the message says nothing was imported. Export refuses, before making a file, if the backup would exceed the importer's 16 MB cap (a full history is far below it; a test round-trips a store at maximum size). Exports never contain the API key or the saved-key vault.
- **Saved data is checked at every start.** Scores, mistakes, vocabulary, deleted-mistake records and settings are validated record by record. Records of the wrong shape (or impossible dates such as `2026-99-99`) are dropped, the original value is kept aside under `jt:quarantine:<name>` (not part of backups, reachable through the browser's developer tools), and a banner says what was repaired. A value that is not a list at all reads as an empty list, so a view cannot crash on it. A full or blocked store shows a warning banner instead of an error.
- **Scenarios:** Settings can export `scenarios.md` and import one to replace the current scenarios.

## Interface

The look is a translucent washi-paper sheet (`rgba(251,247,238,.85)`) over a fixed watercolour garden picture (`assets/garden.jpg`), with a painting on the login page (`assets/login-bg.webp`). The design tokens are CSS custom properties at the top of `styles.css`. There is one light theme (no dark mode), so text stays readable on the picture; measured over the darkest part of the picture, body text is about 12:1 and muted text about 3.8:1, while the small furigana colour is about 2.9–3.1:1 in the worst case.

English and Latin text is set in **Hanken Grotesk** (SIL OFL) and Japanese in **Shippori Mincho** (SIL OFL), self-hosted as WOFF2 so the strict Content-Security-Policy stays unchanged. Switches are 48×28 px, furigana containers have a line height of at least 2.0, and no Japanese text is justified. On screens 820px wide or narrower the navigation becomes a fixed bottom tab bar. The vermilion accent is reserved for the primary action and due/overdue states. The server serves only `assets/*.svg|woff2|webp|jpg` and the three licence texts.

Navigation: Practise (練習), Progress (記録), Vocab (単語) and Revision (復習), the **Furigana** switch (always present), and the **人** menu (Settings, Turn details, Log out, Log out and forget saved key).

## Evaluating the tutor

`evals/` holds a manual eval of the scenario tutor (correction accuracy, clarification, staying in role, explanation quality, scenario pacing). It is not part of `npm test` and is not served. See `evals/README.md`. Your own run results and human-graded files in `evals/results/` are git-ignored.
