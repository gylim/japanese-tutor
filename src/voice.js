// Push-to-talk voice input using the browser's built-in SpeechRecognition (no paid API, no key).
// Note: Chrome/Edge send the audio to the browser vendor's own speech service to transcribe it; Safari
// uses Apple's. Nothing goes to any other server and nothing is stored by this app.

export function getRecognitionCtor(win = globalThis) {
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

export const UNSUPPORTED_MESSAGE =
  "Voice input isn't available in this browser (it needs SpeechRecognition: use Chrome, Edge or Safari). You can keep typing your answers instead.";

export const DICTATION_HINT =
  "You can dictate with your computer instead: on a Mac, press the Dictation key (or Edit → Start Dictation) after adding Japanese in System Settings → Keyboard → Dictation. The text lands in the message box and you can correct it before sending.";

const BRAVE_MESSAGE =
  "Brave doesn't include the speech service this feature needs, so voice input can't work in it. Use Chrome, Edge or Safari for voice, or dictate with your computer (see below).";
const NETWORK_MESSAGE =
  "The browser's speech service couldn't be reached. On a work network or VPN it is often blocked, and some browsers (such as Brave or plain Chromium) don't include it. Try another browser or network, or dictate with your computer (see below).";

const ERROR_MESSAGES = {
  "not-allowed": "The microphone is blocked. Allow microphone access for this site in your browser's settings, then try again. You can type instead.",
  "service-not-allowed": "Your browser's speech service isn't allowed to run here. You can type instead.",
  "audio-capture": "No microphone was found. Check that one is connected, or type instead.",
  "no-speech": "I didn't hear anything. Hold the button, speak, then release.",
  "language-not-supported": "This browser can't recognise Japanese (ja-JP). You can type instead.",
};

export function describeVoiceError(code, { brave = false } = {}) {
  if (code === "network") return brave ? BRAVE_MESSAGE : NETWORK_MESSAGE;
  return ERROR_MESSAGES[code] ?? `Voice input stopped (${String(code).slice(0, 40)}). You can type instead.`;
}

const NETWORK_COOLDOWN_MS = 60_000; // after a "network" failure, don't hammer the speech service on every press

async function detectBrave(win) {
  try {
    return !!(await win.navigator?.brave?.isBrave?.());
  } catch {
    return false;
  }
}

/**
 * @param {{ Ctor: any, lang?: string,
 *   onText?: (t: {final: string, interim: string}) => void,
 *   onState?: (s: "idle"|"starting"|"listening"|"processing") => void,
 *   onError?: (message: string, code: string) => void,
 *   onDone?: (text: string) => void }} opts
 */
export function createVoice({ Ctor, lang = "ja-JP", win = globalThis, now = () => Date.now(), onText, onState, onError, onNotice, onDone }) {
  let rec = null;
  let brave = false;
  let local = "none"; // on-device recognition: "none" | "available" | "downloadable"
  let blockedUntil = 0;
  if (Ctor) {
    detectBrave(win).then((b) => { brave = b; });
    // Newer Chrome can recognise on the device itself: no network, works behind firewalls.
    Promise.resolve()
      .then(() => (typeof Ctor.available === "function" ? Ctor.available({ langs: [lang], processLocally: true }) : "unavailable"))
      .then((a) => { local = a === "available" ? "available" : a === "downloadable" || a === "downloading" ? "downloadable" : "none"; })
      .catch(() => { local = "none"; });
  }
  let state = "idle";
  let stopWanted = false;
  let heard = { final: "", interim: "" };
  let failed = false;

  const setState = (s) => {
    state = s;
    onState?.(s);
  };

  return {
    get supported() {
      return !!Ctor;
    },
    get state() {
      return state;
    },

    start() {
      if (!Ctor || state !== "idle") return false;
      if (local === "downloadable" && typeof Ctor.install === "function") {
        // One-time language pack for on-device recognition (needs a user gesture, which this press is).
        onNotice?.("Downloading the on-device Japanese speech pack (one time). Try again in a moment.");
        Promise.resolve(Ctor.install({ langs: [lang], processLocally: true }))
          .then((ok) => { local = ok === false ? "none" : "available"; if (local === "available") onNotice?.("The on-device Japanese speech pack is ready. Hold the mic and speak."); })
          .catch(() => { local = "none"; });
        return false;
      }
      if (local !== "available" && now() < blockedUntil) {
        onError?.(describeVoiceError("network", { brave }), "network");
        return false;
      }
      stopWanted = false;
      failed = false;
      heard = { final: "", interim: "" };
      try {
        rec = new Ctor();
        rec.lang = lang;
        rec.continuous = true; // keep listening through short pauses while the button is held
        rec.interimResults = true; // show the words as they are recognised
        rec.maxAlternatives = 1;
        if (local === "available") rec.processLocally = true;
      } catch {
        onError?.(describeVoiceError("audio-capture"), "audio-capture");
        return false;
      }
      rec.onstart = () => {
        if (stopWanted) {
          setState("processing");
          rec.stop();
        } else setState("listening");
      };
      rec.onresult = (e) => {
        // In continuous mode e.results holds everything heard so far, so rebuild from scratch each time.
        let final = "";
        let interim = "";
        for (let i = 0; i < e.results.length; i++) {
          const r = e.results[i];
          const text = r[0]?.transcript ?? "";
          if (r.isFinal) final += text;
          else interim += text;
        }
        heard = { final, interim };
        onText?.(heard);
      };
      rec.onerror = (e) => {
        if (e.error === "aborted") return;
        failed = true;
        if (e.error === "network" && local !== "available") blockedUntil = now() + NETWORK_COOLDOWN_MS;
        onError?.(describeVoiceError(e.error, { brave }), e.error);
      };
      rec.onend = () => {
        const text = (heard.final + heard.interim).trim();
        rec = null;
        setState("idle");
        if (!failed) onDone?.(text);
      };
      setState("starting");
      try {
        rec.start();
      } catch {
        rec = null;
        setState("idle");
        onError?.("Couldn't start the microphone. Try again.", "start-failed");
        return false;
      }
      return true;
    },

    /** Button released: finish and deliver the transcript. */
    stop() {
      if (state === "idle" || !rec) return;
      stopWanted = true;
      if (state === "listening") {
        setState("processing");
        rec.stop();
      } // while "starting", onstart will stop it
    },

    /** Throw the take away (e.g. the user left the page). */
    abort() {
      if (!rec) return;
      failed = true;
      try {
        rec.abort();
      } catch {
        /* already stopped */
      }
    },
  };
}
