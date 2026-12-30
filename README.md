# Japanese Tutor

A lightweight, browser-based tutor for practising **conversational business and general Japanese**. You bring your own API key from **Anthropic (Claude), OpenAI, Google (Gemini), xAI (Grok), Mistral or Perplexity**.

## Run it

```bash
cd japanese-tutor
node server.js          # Node 20+, no npm install needed
# open http://localhost:8080
```

Tests: `node --test tests/` (the `server.js` tests bind a temporary loopback port).

## What it does

- **Login:** pick your provider (tabs on the login screen), paste its API key and optionally name a model. The key is validated by listing the provider's models, then held in memory only. A key pasted under the wrong provider is refused locally, and the app points you to the right one.
- **10 scenarios** (`scenarios.md`), each about five minutes of conversation with a clear start point, end condition and at least one new vocabulary word. They are refreshed with new details every time the app loads and again after you complete a scenario. There is also a **freestyle** mode.
- **Chat:** the tutor answers in business-polite Japanese and stays in the scene. After each of your turns you see, in order: **corrected version** (or "no correction needed"), a **short English explanation**, then the **tutor's reply**. If your sentence is ambiguous the tutor asks a clarifying question instead of guessing.
- **Furigana everywhere:** every kanji has a reading. This is enforced in code, not just in the prompt (see below).
- **Scores:** at the end of a scenario you get grammar, politeness and expression scores. History, averages, streak and a trend chart are in **Progress**.
- **Vocabulary bank** with simple spaced-repetition review.
- **Daily reminder:** a browser notification at your chosen time (while the tab is open) plus an in-app banner when you haven't practised today.
- Extras: furigana show/hide, read replies aloud (browser speech), estimated API cost, export/import backup. Your history lives in this browser; the backup is how you keep it or move it to another browser.

The tutor's behaviour lives in **`tutor-prompt.md`**, loaded as the system prompt. It requires the tutor to never invent a reading, never over-correct acceptable business Japanese, and to ask a clarifying question when a sentence is ambiguous.

### How furigana is guaranteed

The model returns all Japanese as segments `{t, r}` through a strict JSON schema. The app checks every segment: any kanji without a valid kana reading triggers one automatic repair request, and anything still missing is shown with a visible red `?` reading rather than bare kanji.

## Furigana from a dictionary (fewer model calls)

By default the app reads kanji itself, from JMdict, and asks the model only about words it isn't sure of
(Settings → *Furigana readings*; choose *Ask the model* to get the old behaviour back).

- **What the model does:** it writes plain Japanese strings (no `{t, r}` segments), so replies are much shorter. When
  the learner's sentence is corrected, the app uses their own typed text as the "original", so the model no longer
  repeats it.
- **What the app does** (`src/reader.js`, `src/counters.js`): longest-match lookup in `assets/readings.json`, verb and
  adjective deinflection (食べました → 食 *た* べました), お/ご prefixes (お越し), number + counter rules
  (三十分 → さんじゅっぷん), and "commonality bias" (the common reading wins; prefixes, suffixes and counters rank lower).
- **What it won't guess:** words flagged as ambiguous (see "The ambiguity threshold" below), numerals that aren't
  well formed, names and other kanji runs that fall apart into pieces (田中部長), and kanji that aren't in the dictionary
  are left unread. Only those words go to the model, in the same repair step as before; if the model declines, they
  show a red "?" as before.
- **Numbers and counters** (`src/counters.js`): the numeral must be well formed. 千/百/十 each appear at most once, in
  decreasing order, with a digit 二–九 in front (三百六十五, 一万五千); a digit run (一一, 二三, 一二三), a repeated unit
  (十十), positional year digits (二〇二四), a leading 一 before a unit (一十, 一千) and a bare 万 (万円) are *deferred*,
  never given a confident reading. 日間 is a duration (一日間 いちにちかん, 二日間 ふつかかん) while 日 after a month is a
  date (四月一日 ついたち). 分間 is a counter of its own (三十分間 さんじゅっぷんかん).
- **Decided by context, on purpose:** お/ご + a word the dictionary lists with the kana prefix (お客様, お願い) is read as
  one word. 前 is read まえ only after の or a kana verb ending and before a particle (会議の前に, 食べる前に); after a
  kanji (契約前に: ぜん?), before a kanji (前社長) or on its own it stays unread. 私 (わたし/わたくし) and 家 (いえ/うち) stay
  unread: which one is right is a choice of register, not something the text settles. `tests/reader-real.test.mjs` pins
  each of these decisions against the real index, so changing one is deliberate.
- **The ambiguity threshold, honestly.** At build time each reading gets a commonality score (+4 if the kanji spelling is
  marked common, +2 if the reading is, minus a few points for rare or archaic forms). A word is flagged ambiguous only when
  its top two readings are *less than 1.0 apart*. The scores are whole numbers, so in practice that means an **exact tie**.
  In the current index, 1,613 of the 3,260 words with more than one reading are flagged. The rest are read with the top
  reading even when a second one is common in real text: 人 → ひと (not にん/じん), 上手 → じょうず (not うわて), 生 → なま,
  下手 is flagged but 大事 → だいじ (not おおごと) is not. A word where one reading is "common" and the other is
  too, but the scores differ by even one point, is therefore read confidently. That is a known limitation, not a
  guarantee of correctness; the model check and your own eyes are still the backstop, and a context rule above is the
  fix for a word that matters.
  The Progress card shows, for example, "12 words read from the dictionary; no model call needed".
- **Fallback:** if `assets/readings.json` can't be loaded, the app uses the model for readings, exactly as before.
- **Measured** on 113 hand-checked sentences (spike, not a guarantee): about 83% of sentences are read entirely from the
  dictionary; of those, ~98% are correct. Known misses: slang pronunciations (映え → ばえ), and anything the dictionary
  doesn't list.
- **Rebuilding the dictionary:** download the `jmdict-eng` JSON from
  [jmdict-simplified](https://github.com/scriptin/jmdict-simplified/releases) and run
  `node scripts/build-reading-index.mjs path/to/jmdict-eng-<version>.json`. The result is ~7.5 MB (about 2.3 MB sent
  gzipped). There are no npm dependencies.
- **Licence:** `assets/readings.json` is derived from JMdict (© EDRDG, CC BY-SA 4.0); see `assets/JMDICT-LICENSE.txt`.
  Keep that notice with the file if you share or deploy the app.

## Your API key: what protects it

| Layer | What it does |
|---|---|
| **Per-provider CSP** | `server.js` sends a Content-Security-Policy that allows network access to **only the provider you chose** (`/?provider=openai` allows `api.openai.com` and nothing else), plus `script-src 'self'`, no inline script/style, Trusted Types required. Even injected script could not send your key to another site, including another AI provider. Switching provider reloads the page. |
| **No third-party code** | Anthropic uses the official SDK, vendored (`vendor/anthropic-sdk.js`, SHA-256 pinned in `tests/security.test.mjs`) and loaded only for that provider. The other providers use a small `fetch` adapter (`src/adapter-compat.js`) that sends only `Authorization` and `Content-Type`, with no cookies and no referrer. No CDN, fonts, analytics or external images. |
| **No HTML injection** | All text is inserted as text nodes. A test fails if `src/` uses `innerHTML`-style sinks or `eval`. |
| **Memory only** | The key lives only inside the provider adapter's closure. Never in `localStorage`, `sessionStorage`, cookies, URLs, logs or exports. Gone on reload/close. |
| **Optional "remember"** | Encrypted with AES-GCM using a PBKDF2 (600k iterations) key from your passphrase, stored separately per provider. Protects against disk/profile theft, not against a running malicious script. |
| **Auto-lock & logout** | Key wiped after 30 idle minutes (configurable) and on Log out. |
| **Hardened server** | `server.js` binds `127.0.0.1` only, rejects unexpected `Host` headers (DNS rebinding), serves only an allow-list of files, GET/HEAD only, and sends `X-Frame-Options`, `nosniff`, `no-referrer`, COOP/CORP, `no-store`. |
| **Blast-radius limits** | Admin keys (Anthropic `sk-ant-admin…`, OpenAI `sk-admin-…`) are refused. Use a **dedicated key** with a **spend limit** where the provider offers one, and revoke it when you're done. |
| **Key-safe errors** | Error messages are fixed text. Anything key-shaped (every provider's prefix) and the exact key you typed (needed for prefix-less Mistral keys) are redacted before any message is shown. |
| **Untrusted input** | Imported backups, `scenarios.md` and model output are size-capped and validated before use. The model has no tools. |

**Residual risk:** this is a browser app, so malware on your machine, a malicious browser extension with page access, or someone using your unlocked browser can still get a key that is held in the page. Don't use it on shared computers. If you want the key to never enter page JavaScript, the alternative is a local proxy that holds the key server-side.

Run the app on its own origin (`http://localhost:8080`) and don't host other apps on the same port: scenarios, scores, vocabulary and mistakes are stored per origin in `localStorage`. There is no shared history file or sync: use **Settings → Export backup** / **Import backup** to keep or move your history.

**Import and export.** Importing never silently overwrites newer history. If this browser already has history, choosing a file shows both sides (counts and latest-practice dates, and a warning when the backup is older) and asks you to pick: **Merge** (the default) combines by record identity and keeps whichever copy was changed most recently: mistakes by id (latest edit wins), vocabulary words by text (the more recently reviewed copy wins), scores by session; settings already here are kept. **Replace everything** says what it would discard first. Deleted mistakes stay deleted either way. Import is all-or-nothing: the backup is validated and staged first, and if the browser's storage fills up part-way, everything written so far is put back and the message says nothing was imported. Export refuses, before making a file, if the backup would exceed the importer's 16 MB cap (a full history is far below it; a test round-trips a store at maximum size).

**Saved data is checked at every start.** Scores, mistakes, vocabulary, deleted-mistake records and settings are validated record by record. Records of the wrong shape (or impossible dates such as `2026-99-99`, or a reminder time like `99:99`) are dropped, the original value is kept aside under `jt:quarantine:<name>` (not part of backups), and a banner says what was repaired; a value that isn't a list at all reads as an empty list, so a view can't crash on it. A full or blocked store shows a warning banner instead of an error.

## Notes

- Scenario refresh on every load costs a small API call; turn it off in **Settings**.
- A closed browser can't show notifications without a push server, so the reminder works while the tab is open.
- **Models:** the app lists your provider's chat models at login and picks a sensible default (Claude Opus 5.5 for Anthropic). Change it in **Settings → Model**, or type any model name at login. Provider model names change often; if the default isn't available to your account, pick another.
- **Quality varies by model.** The tutor needs strict JSON output and accurate Japanese readings. Large, recent models work best; Perplexity's Sonar models are search-focused and may correct and role-play less well. Usage shows estimated dollars for Claude only; other providers show token counts.
- **Structured output:** providers are asked for a JSON-schema response; if one rejects that, the app retries once in plain JSON mode. Every field is validated either way.
- Anthropic refusal fallback: Claude requests use the server-side refusal fallback beta (`USE_REFUSAL_FALLBACK` in `src/adapter-anthropic.js`). Set it to `false` if your account can't use it.
- Re-vendoring the SDK: bundle `@anthropic-ai/sdk` with esbuild (`--bundle --format=esm --platform=browser --minify`) to `vendor/anthropic-sdk.js`, review it, and update the hash in `tests/security.test.mjs`. Current bundle: `@anthropic-ai/sdk` 1.17.0.

## Progress card and troubleshooting

While the tutor is thinking (or your session is being scored) the chat shows an animated indicator and a collapsible step card: *waiting for the model → checking the reply format → checking furigana*. Each step has a state icon (spinner, ✓, ✕), a live timer, and a detail line. If a step runs past 30 s it turns amber and the card opens; **Cancel** aborts the request, and a request with no answer after 120 s times out. When something fails, the card opens on the failing step with **Retry** and **Copy details** (a plain-text report with provider, model, step timings and the error; it never contains your key or your conversation). Animations are disabled under the OS "reduce motion" setting.

## Theme and fonts

The app uses a washi-paper look (`assets/washi.svg` tiled behind everything) and a misty ink-and-blossom landscape painting on the login page (`assets/login-bg.webp`). English/Latin text is set in **Hanken Grotesk** (HK Grotesk; SIL OFL, `assets/OFL-HankenGrotesk.txt`) and all Japanese characters in **Shippori Mincho** (SIL Open Font License; see `assets/OFL-ShipporiMincho.txt`), self-hosted as WOFF2 so the strict Content-Security-Policy stays unchanged. Latin text keeps the system font. The server serves only `assets/*.svg`, `assets/*.woff2` and `assets/*.webp`.

**Artwork credit:** both pictures (`assets/login-bg.webp` and `assets/garden.jpg`) are AI-generated images, made using existing images as a reference for style. They are the owner's to publish, and the app should say so wherever it is shared. The main app sits on the watercolour garden picture (`assets/garden.jpg`) under a light paper veil. The app uses one light paper theme (no dark mode) so text stays readable on the picture. The server serves only `assets/*.svg|woff2|webp|jpg`.

## Push-to-talk (voice input)

In a chat, hold the mic button (or focus it and hold Space/Enter) and speak Japanese; release to finish. What the browser heard is typed into the message box live, so you can edit it or re-record (hold again to replace it, or tick "Add to my text" to append) before pressing Send. It uses the browser's built-in `SpeechRecognition` with `lang = "ja-JP"`: free, no API key. In Chrome and Edge the audio is transcribed by the browser vendor's own speech service (so it needs internet); Safari uses Apple's. This app never receives or stores audio. If the browser has no SpeechRecognition (e.g. Firefox), the mic is disabled with a clear message and typing works as before. The server's `Permissions-Policy` allows the microphone for this site only.

**Voice input troubleshooting.** "The speech service couldn't be reached" is raised by the browser itself, not this app. Brave and plain Chromium ship without the speech service, so voice never works there; a work network or VPN can also block it in Chrome or Edge. Where Chrome supports it (139+), the app uses on-device Japanese recognition (a one-time language pack download), which needs no network. Otherwise use Chrome, Edge or Safari on an open network, or dictate with your computer's own dictation (on a Mac: the Dictation key, with Japanese added in System Settings → Keyboard → Dictation) into the message box.

## Revision (past mistakes)

Every time the tutor corrects one of your sentences, the app saves it (your sentence with furigana, the correction, and the English explanation) the moment the reply arrives, so even abandoned sessions count. The **Revision** page lists them newest first, with the changed characters highlighted in both your sentence and the correction, a 🔊 button to hear the correct version, and **Mark as learned** to move items out of your to-do list. Filter by To review / Learned / All and by scenario, or search the text. Mistakes are included in Export/Import backups, and the newest 1000 are kept. **Delete** (with a confirmation) removes one mistake. The deletion is remembered and written into backups as `deletedMistakes`, so importing an older backup, or one made before the deletion, does not bring it back.
### Fix-it drills

On the Revision page, **Fix-it drill** shows the sentence you originally got wrong and asks you to type the corrected version from memory (the hint button reveals the tutor's explanation). Nothing is sent to the model.

- **Grading** (`src/drill.js`): your answer is compared with the stored correction, ignoring spaces, full-/half-width and punctuation. An answer in kana, or with some words in kana, also counts if it has the same reading (kanji are read with the local dictionary, and only when every one can be read with confidence). The drill loads the dictionary itself, whatever the chat's *Furigana readings* setting; if it can't be loaded, the drill says so and only the exact text (or an all-kana answer) is matched. If you retype the original mistake it says so; very similar answers are marked "close". Changed characters are highlighted.
- **Enter does not submit.** Enter only confirms an IME conversion; the **Check** button is the only way to grade an answer.
- **Hints:** *Show hint* reveals the tutor's explanation. A right answer given after looking at it is recorded (`hints`) but does **not** advance the schedule: the box, right-count and due date stay as they were, the mistake goes to the back of the queue (this drill, and later drills), and it must be answered right *without* the hint before it moves on or can become learned. A hinted wrong answer is just a wrong answer.
- **Override:** the stored correction is one good answer, not the only one. After any result you can flip it (*I was right: count it as correct*, or *I actually got it wrong*). Overrides are counted per mistake.
- **Scheduling:** right answers move a mistake up a box (due again after 1, 2, 4 days...); after three in a row it is marked learned. A wrong answer sends it back to box 0, due today, and re-opens a learned one. Progress is saved on the mistake and backs up with the rest of your history.

## Score panel

When a session is scored (automatically at the end of a scenario, or with **End & score**) the conversation stays on screen so you can read the last corrections, explanations and the tutor's final reply. On wide windows the score appears in a panel to the right of the conversation (close it with ✕, bring it back with **Show score**). On narrow screens and phones it is a bottom sheet: a "✓ Session complete · 78/100 · View score ▲" bar sits at the bottom, and tapping it slides the score up over part of the screen (tap ✕, the toggle, or press Escape to collapse it). The score and new vocabulary are saved as before.

## Sharing a copy

`npm run package` writes `dist/japanese-tutor-<date>.zip` (one `japanese-tutor/` folder inside; unzip and run `node server.js`) and prints every file it included. It leaves out `node_modules/`, `spike/`, `evals/.cache/`, `data/`, every `.env` / `.env.*` file, every `.DS_Store`, the local `.claude/` folder, and every file in `evals/results/` except those of the latest run (the newest timestamp). It **refuses to build** if any included file contains an API-key-shaped string (the same patterns the app redacts), printing the file and the first characters of the match; the one exception is an obvious placeholder (`TESTKEY`, `xxxxxxxx`, `abcdef…`) inside `tests/`, which the redaction tests need. `npm run package -- --dry-run` lists the files without writing. No dependencies: the zip is written by `scripts/package.mjs` itself.

## Evaluating the tutor

`evals/` holds a manual eval of the scenario tutor (correction accuracy, clarification, staying in role, explanation quality, scenario pacing). It is not part of `npm test` and is not served. See `evals/README.md`.


## Interface (Washi & Sumi redesign)

The UI is a translucent washi sheet (`rgba(251,247,238,.85)`) over the fixed `assets/garden.jpg`, with design tokens as CSS custom properties at the top of `styles.css`. Presentation only: tutor prompts, scoring, Leitner and eval code are unchanged.

- **Practise** shows a 今日 strip when words or sentences are due: *Review N words* (Vocab review) and *Fix N sentences* (fix-it drill, at most 12 at a time). Each button disappears at zero; the strip disappears when both are zero.
- **Turn details** (Settings → Developer, or the 人 menu): each tutor reply carries a collapsed "Reply ready" disclosure with step timings, a waterfall and JMdict / model furigana source chips. Stored as the `turnDetails` setting (default on).
- **Scenario `category`** is an optional line in `scenarios.md` (e.g. `category: Work · Meeting`) shown as the card eyebrow. It is not sent to the model. Adding it changed `scenarios.md`, so eval runs report a different `scenariosHash` against older runs.
- The 人 menu offers *Log out* (saved key stays encrypted) and *Log out and forget saved key*.

### Names before さん / 様

A kanji run right before さん, さま or 様 is probably a name, and a name's reading is not the dictionary's common-noun reading (御手洗 is おてあらい in the dictionary but みたらし as a surname; 四月一日 is わたぬき, not しがつついたち). In that position the reader reads the run only if it is a verified surname or ends in an ordinary noun or title; otherwise it is left unread so the model is asked (or it shows `?`). Both lists are in `src/names.js` (`VERIFIED_NAMES`, `NAME_CONTEXT_NOUNS`) and are tested in `tests/reader-names.test.mjs`. `node scripts/measure-name-deferral.mjs` reports the cost on the reader sentence set: +4 deferred words, and the surname list reads 10 words that used to defer (田中さん and similar), so the net is 6 fewer deferrals.

## Deploying (Cloudflare Pages, free)

Two ways to deploy to the same kind of Cloudflare Pages project: **from your machine** with `wrangler` (below), or **from GitHub**, where Cloudflare builds and publishes on every push. Use one per project: Cloudflare cannot convert a Direct Upload project into a Git project (or back), so create a new project for the other route.

The app is static files plus security headers, so it runs on Cloudflare's free Pages plan: no card, unlimited static bandwidth, and its own `*.pages.dev` origin (so visitors' saved history is not shared with other sites). Nothing about a visitor is stored on the host: each person brings their own API key, it lives in their browser's memory only, and their scores, vocabulary and mistakes stay in their own browser.

What is published: only the files the local server also serves (`index.html`, `styles.css`, `src/*.js`, `vendor/`, `assets/`, `tutor-prompt.md`, `scenarios.md`), plus the three licence notices (JMdict, Hanken Grotesk, Shippori Mincho) the licences require you to ship. Tests, evals, `.git`, `.claude`, `scripts` and `functions` are never copied. The build refuses to run if any file to be published contains an API-key-shaped string.

### Deploy from your machine

1. `npm run build:static` builds `dist/site/` (about 16 MB, 40-odd files) and prints exactly what it will publish.
2. Log in once with `npx wrangler login`, then `npx wrangler pages deploy` (settings are in `wrangler.toml`; `npm run deploy` does both steps). The first deploy asks you to create the project. `wrangler` is run with `npx`; the app itself still has no dependencies.
3. Optional: add a custom domain under the project's *Custom domains* tab. Give the app its own (sub)domain: browser storage is per origin.

`functions/_middleware.js` runs for the page itself and sends the strict Content-Security-Policy narrowed to the provider chosen with `?provider=<id>` (so a key can only ever be sent to its own provider), the security headers and HSTS; `_headers` covers every other file. The policy code is shared with the local server (`src/headers.js`). To try it locally, `npm run build:static && npx wrangler pages dev dist/site`.

Notes: Cloudflare adds `Access-Control-Allow-Origin: *` to static files; they are public by design and the app sends the provider key only to the provider. The dictionary (`readings.json`, 7 MB) is compressed by Cloudflare and cached for a day; everything else revalidates on each load, so a new deploy shows up immediately. The Function only handles page loads (`_routes.json`), far below the free 100,000 requests a day.

Any Node host can also run `server.js`: it is loopback-only by default; set `HOST=0.0.0.0`, `PORT`, and `ALLOWED_HOSTS=your.domain` (comma-separated; refuses other Host names) behind HTTPS. Pre-publish checklist: the artwork credit above is in place; `npm test` passes; `npm run build:static` lists no file you did not expect.

### Deploy from GitHub (Cloudflare Pages Git integration)

Push this repository to GitHub, then in the Cloudflare dashboard go to **Workers & Pages → Create → Pages** (the Pages tab, not Workers) **→ Connect to Git**, grant the Cloudflare GitHub app access to just this repository, and enter:

| Setting | Value |
| --- | --- |
| Project name | `japanese-tutor` (must match `name` in `wrangler.toml`) |
| Production branch | `main` |
| Framework preset | None |
| Build command | `npm run build:static` |
| Build output directory | `dist/site` |
| Root directory | (leave blank) |
| Environment variables | none (do not add any API key) |

`wrangler.toml` supplies the output directory and compatibility date, and `.node-version` pins the build to Node 22. `functions/` at the repo root is picked up automatically, and `_headers` / `_routes.json` are generated by the build. Every push to another branch and every pull request gets a preview URL on its own `*.pages.dev` origin (so browser storage is separate); only `main` updates the production site. If you fork the repository, create your own Pages project from your fork with the same settings.

The GitHub Actions workflow (`.github/workflows/ci.yml`) runs the tests and the static build on every push and pull request; Cloudflare builds independently.

## Licence

The code and the artwork are MIT-licensed (`LICENSE`). Third-party material keeps its own terms: JMdict (CC BY-SA 4.0), the two fonts (SIL OFL 1.1) and the bundled Anthropic SDK (MIT); see `NOTICE.md`. The two pictures are AI-generated, made using existing images as a reference for style.
