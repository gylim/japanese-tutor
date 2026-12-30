# Japanese Tutor

A practice partner for **conversational business and everyday Japanese**. You chat with an AI tutor in Japanese, play out realistic situations (a meeting, a phone call, a restaurant), and get gentle corrections, explanations and a score at the end. Every kanji comes with its reading (furigana), so you can follow along at any level.

It runs in your web browser. There is nothing to sign up for: you bring your own account key from an AI provider (Anthropic Claude, OpenAI, Google Gemini, xAI Grok, Mistral or Perplexity), and your practice history stays on your own computer.

If you don't want to download the repo, you can find the web version hosted at: https://japanese-tutor-90q.pages.dev

## What it does

- **Ten ready-made scenarios, plus free conversation.** Each scenario is about five minutes with a clear goal (for example, taking a phone message for a manager, or asking for directions) and some new vocabulary. The details are refreshed regularly so a scenario doesn't repeat word for word. Prefer to chat about anything? Choose **Freestyle** and name a topic.
- **A tutor that stays in the scene.** It replies in polite business Japanese, plays the other person in the situation, and asks you a clarifying question if what you wrote is ambiguous, instead of guessing.
- **Corrections you can learn from.** Under each of your messages the tutor shows a more natural version of your sentence (or confirms that no correction is needed) with a short explanation in English. It tries not to over-correct Japanese that is already acceptable.
- **Furigana on every kanji.** Readings appear above the kanji and can be switched on or off with the **Furigana** switch at the top of every screen. If the app is not sure how a word is read, it shows a red **?** rather than a wrong reading.
- **A score at the end of each scenario** for grammar, politeness and expression, with comments and suggestions. The **Progress** page shows your averages, your practice streak, a trend chart and a history table.
- **Revision of your past mistakes.** Every correction is saved automatically. On the **Revision** page you can review them, hear the correct sentence read aloud, mark ones as learned, and try a **fix-it drill**: you see the sentence you got wrong and type the corrected version from memory.
- **A vocabulary bank with flashcard review.** New words from your scenarios are collected, and spaced repetition brings them back just before you would forget them.
- **A daily nudge.** The **Today (今日)** strip on the Practise page tells you how many words and corrected sentences are due for review. You can also turn on a daily browser reminder.
- **Speak instead of typing.** Hold the microphone button and say your reply in Japanese; the words appear in the box so you can check and fix them before sending.
- **Hear the tutor.** Replies can be read aloud, and you can switch on automatic reading in Settings.
- **Backups.** Export your history to a file and import it into another browser; importing merges with what is already there and never overwrites newer progress without asking.

## Getting started

1. Get an API key from one of the supported AI providers. Using the tutor is billed by that provider (see the limitations below). Many providers let you set a spending limit, which is a good idea.
2. Install [Node.js](https://nodejs.org) (version 20 or newer, free), open a terminal in this folder and run `node server.js`. There is nothing else to install.
3. Open <http://localhost:8080> in your browser, choose your provider, paste your key and log in.

Your key is kept in your browser's memory only and is sent to nowhere except your chosen provider. See [SECURITY.md](SECURITY.md) for exactly how it is protected, and what to be careful about.

## Known limitations

- **You need your own API key, and it costs money.** The app itself is free, but most AI providers charge for each token. The top bar shows an estimate of what you have used (in dollars for Claude; as a token count for the other providers). Google Gemini has a decent free tier for some models, but be prepared for multiple 503 errors.
- **It needs an internet connection** for the tutor, and a modern browser. Desktop browsers work best; the layout adapts to phones, but the app is mainly designed for a computer.
- **The AI can be wrong.** The tutor is a language model: it can mis-correct a sentence, explain something poorly, or occasionally drift out of character. Treat it as a practice partner, not a replacement for a teacher or a textbook. Large, recent models work best; some providers' models (for example Perplexity's search models) role-play and correct less well.
- **Furigana is very good but not perfect.** Readings mostly come from a dictionary. In an early check, roughly one in fifty fully dictionary-read sentences contained a reading that would not be your first choice. **Names are often shown as "?"** because the same kanji can be read several ways. Small furigana is light grey and can be hard to read on some screens.
- **Your history lives in one browser only.** Scores, vocabulary and mistakes are stored in the browser you use, with no account and no syncing between devices. Clearing your browsing data deletes them, so use **Settings → Export backup** now and then.
- **The reminder needs the tab open.** A closed browser cannot show notifications.
- **Voice input depends on your browser.** It works in Chrome, Edge and Safari (usually through the browser company's own speech service, so it needs internet). It does not work in Firefox, and plain Chromium and Brave do not include the speech service. Typing always works.
- **One provider at a time.** Switching provider reloads the page and asks for that provider's key.
- **Light theme only,** and the scenarios are in business and everyday settings only; there is no beginner course, grammar lesson plan or kana trainer.

## Using the app

- **Practise:** pick a scenario (or Freestyle), chat, then press **End & score** when you are done (a scenario also ends by itself when its goal is reached). **Leave** abandons a session without a score, and **← All scenarios** pauses it so you can come back with **Resume**.
- **Settings** (open the **人** menu, top right): daily reminder, whether scenarios refresh each time you open the app, reading aloud, where furigana comes from (dictionary first, or ask the model every time), the model to use, backups, auto-lock, and logging out.
- **Log out** wipes your key from memory. If you chose to remember your key on this device, it is stored encrypted with a passphrase of your choice; **Log out and forget saved key** deletes that too.

## For developers and the curious

How the furigana, tutor prompt, scoring, drills, storage and layout work, and how to run the tests, is in [TECHNICAL.md](TECHNICAL.md). The tutor's instructions are in `tutor-prompt.md` and the scenarios are in `scenarios.md`; both are plain text you can read and edit.

## Credits and licence

The code and the artwork are under the MIT licence ([LICENSE](LICENSE)). The two pictures (the login and background paintings) are AI-generated, made using existing images as a reference for style. Readings come from the JMdict dictionary (EDRDG, CC BY-SA 4.0), the fonts are Hanken Grotesk and Shippori Mincho (SIL Open Font License), and the favicon is a Noto Emoji image (Apache 2.0). Full notices are in [NOTICE.md](NOTICE.md).
