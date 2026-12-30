import { test } from "node:test";
import assert from "node:assert/strict";
import { createVoice, getRecognitionCtor, describeVoiceError, UNSUPPORTED_MESSAGE, DICTATION_HINT } from "../src/voice.js";

class FakeRec {
  static last = null;
  constructor() { FakeRec.last = this; this.started = false; }
  start() { this.started = true; queueMicrotask(() => this.onstart?.()); }
  stop() { queueMicrotask(() => this.onend?.()); }
  abort() { queueMicrotask(() => { this.onerror?.({ error: "aborted" }); this.onend?.(); }); }
  say(parts) { this.onresult({ results: parts.map(([t, f]) => Object.assign([{ transcript: t }], { isFinal: f })) }); }
}
const tick = () => new Promise((r) => setTimeout(r, 0));

test("feature detection and the fallback message", () => {
  assert.equal(getRecognitionCtor({}), null);
  assert.equal(getRecognitionCtor({ webkitSpeechRecognition: FakeRec }), FakeRec);
  assert.equal(createVoice({ Ctor: null }).supported, false);
  assert.equal(createVoice({ Ctor: null }).start(), false);
  assert.match(UNSUPPORTED_MESSAGE, /keep typing/);
});

test("configures ja-JP with interim results and delivers the transcript on release", async () => {
  const states = [];
  const texts = [];
  let done = null;
  const v = createVoice({ Ctor: FakeRec, onState: (s) => states.push(s), onText: (t) => texts.push(t), onDone: (t) => { done = t; } });
  assert.equal(v.start(), true);
  const rec = FakeRec.last;
  assert.equal(rec.lang, "ja-JP");
  assert.equal(rec.interimResults, true);
  await tick();
  rec.say([["はじめまして。", true], ["田中です", false]]);
  assert.deepEqual(texts.at(-1), { final: "はじめまして。", interim: "田中です" });
  v.stop();
  await tick();
  assert.equal(done, "はじめまして。田中です");
  assert.deepEqual(states, ["starting", "listening", "processing", "idle"]);
});

test("releasing before the microphone is ready still stops cleanly", async () => {
  let done = "unset";
  const v = createVoice({ Ctor: FakeRec, onDone: (t) => { done = t; } });
  v.start();
  v.stop(); // before onstart
  await tick();
  assert.equal(v.state, "idle");
  assert.equal(done, "");
});

test("errors give clear messages and suppress the done callback; abort is silent", async () => {
  const errors = [];
  let done = false;
  const v = createVoice({ Ctor: FakeRec, onError: (m, c) => errors.push(c), onDone: () => { done = true; } });
  v.start();
  await tick();
  FakeRec.last.onerror({ error: "not-allowed" });
  FakeRec.last.onend();
  assert.deepEqual(errors, ["not-allowed"]);
  assert.equal(done, false);
  assert.match(describeVoiceError("not-allowed"), /blocked/);
  assert.match(describeVoiceError("weird"), /type instead/);
  v.start();
  await tick();
  v.abort();
  await tick();
  assert.deepEqual(errors, ["not-allowed"]);
  assert.equal(done, false);
});

test("network errors explain the likely cause: Brave-specific, otherwise firewall/VPN, plus the dictation hint exists", () => {
  assert.match(describeVoiceError("network", { brave: true }), /Brave doesn't include/);
  assert.match(describeVoiceError("network"), /work network or VPN/);
  assert.match(DICTATION_HINT, /Dictation/);
});

test("after a network failure the speech service is not retried until the cooldown passes", async () => {
  let t = 0;
  const errors = [];
  class Cloud extends FakeRec { static count = 0; constructor() { super(); Cloud.count++; } }
  const v = createVoice({ Ctor: Cloud, win: { navigator: { brave: { isBrave: async () => true } } }, now: () => t, onError: (m, c) => errors.push([c, m]) });
  await tick();
  v.start();
  await tick();
  Cloud.last.onerror({ error: "network" });
  Cloud.last.onend();
  assert.match(errors[0][1], /Brave/);
  assert.equal(v.start(), false); // blocked, no new recogniser
  assert.equal(Cloud.count, 1);
  t = 61_000;
  assert.equal(v.start(), true);
  assert.equal(Cloud.count, 2);
});

test("on-device recognition is used when the browser says it is available (no network needed)", async () => {
  class Local extends FakeRec { static available = async (o) => { Local.asked = o; return "available"; }; }
  const v = createVoice({ Ctor: Local });
  await tick();
  v.start();
  assert.equal(Local.last.processLocally, true);
  assert.deepEqual(Local.asked, { langs: ["ja-JP"], processLocally: true });
  class NoLocal extends FakeRec { static available = async () => { throw new Error("nope"); }; }
  const v2 = createVoice({ Ctor: NoLocal });
  await tick();
  v2.start();
  assert.notEqual(NoLocal.last.processLocally, true);
});

test("a downloadable on-device pack is installed on first press, with a notice", async () => {
  const notices = [];
  class Dl extends FakeRec { static available = async () => "downloadable"; static install = async () => true; }
  const v = createVoice({ Ctor: Dl, onNotice: (m) => notices.push(m) });
  await tick();
  assert.equal(v.start(), false);
  await tick();
  assert.match(notices[0], /Downloading/);
  assert.match(notices[1], /ready/);
  assert.equal(v.start(), true);
  assert.equal(Dl.last.processLocally, true);
});
