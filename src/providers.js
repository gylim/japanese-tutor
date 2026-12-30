// Provider registry: pure data and pure functions (no DOM, no network). Shared by the browser app
// and by server.js (which builds a per-provider Content-Security-Policy from `origin`).

const HEADER_SAFE = /^[A-Za-z0-9_.~-]{16,300}$/;

const byVersionDesc = (a, b) => b.localeCompare(a, undefined, { numeric: true });

export const PROVIDERS = {
  anthropic: {
    id: "anthropic",
    name: "Anthropic (Claude)",
    short: "Anthropic",
    kind: "anthropic",
    origin: "https://api.anthropic.com",
    baseURL: "https://api.anthropic.com",
    keyHint: "sk-ant-…",
    where: "the Anthropic Console",
    fallbackModel: "claude-opus-5-5",
    modelPrefs: [/^claude-opus-5-5$/],
    isChatModel: (id) => id.startsWith("claude-"),
    checkKey(k) {
      if (!k.startsWith("sk-ant-")) return "That doesn't look like an Anthropic key (it should start with sk-ant-).";
      if (k.startsWith("sk-ant-admin")) return ADMIN_MSG;
      return null;
    },
  },
  openai: {
    id: "openai",
    name: "OpenAI",
    short: "OpenAI",
    kind: "compat",
    origin: "https://api.openai.com",
    baseURL: "https://api.openai.com/v1",
    modelsPath: "/models",
    keyHint: "sk-…",
    where: "the OpenAI platform dashboard",
    fallbackModel: "gpt-5",
    modelPrefs: [/^gpt-5(\.\d+)*$/, /^gpt-4\.1$/, /^gpt-4o$/],
    isChatModel: (id) =>
      /^(gpt-|o\d|chatgpt-)/.test(id) && !/(embed|tts|whisper|audio|image|realtime|transcribe|moderation|search|codex|instruct|dall)/.test(id),
    checkKey(k) {
      if (k.startsWith("sk-ant-")) return "That's an Anthropic key. Switch to the Anthropic provider.";
      if (k.startsWith("sk-admin-")) return ADMIN_MSG;
      if (!k.startsWith("sk-")) return "That doesn't look like an OpenAI key (it should start with sk-).";
      return null;
    },
  },
  google: {
    id: "google",
    name: "Google (Gemini)",
    short: "Google",
    kind: "compat",
    origin: "https://generativelanguage.googleapis.com",
    baseURL: "https://generativelanguage.googleapis.com/v1beta/openai",
    modelsPath: "/models",
    keyHint: "AIza…",
    where: "Google AI Studio",
    fallbackModel: "gemini-2.5-pro",
    modelPrefs: [/^gemini-[\d.]+-pro$/, /^gemini-[\d.]+-flash$/],
    isChatModel: (id) => /^gemini-/.test(id) && !/(embed|tts|image|live|aqa|imagen|veo|robotics|computer)/.test(id),
    checkKey(k) {
      if (/^(sk-|xai-|pplx-)/.test(k)) return "That doesn't look like a Google AI Studio key (they usually start with AIza).";
      return null;
    },
  },
  xai: {
    id: "xai",
    name: "xAI (Grok)",
    short: "xAI",
    kind: "compat",
    origin: "https://api.x.ai",
    baseURL: "https://api.x.ai/v1",
    modelsPath: "/models",
    keyHint: "xai-…",
    where: "the xAI Console",
    fallbackModel: "grok-4",
    modelPrefs: [/^grok-[\d.]+$/, /^grok-4$/],
    isChatModel: (id) => /^grok-/.test(id) && !/(image|imagine|video|voice|vision-only)/.test(id),
    checkKey(k) {
      if (!k.startsWith("xai-")) return "That doesn't look like an xAI key (it should start with xai-).";
      return null;
    },
  },
  mistral: {
    id: "mistral",
    name: "Mistral",
    short: "Mistral",
    kind: "compat",
    origin: "https://api.mistral.ai",
    baseURL: "https://api.mistral.ai/v1",
    modelsPath: "/models",
    keyHint: "(no prefix)",
    where: "the Mistral console",
    fallbackModel: "mistral-large-latest",
    modelPrefs: [/^mistral-large-latest$/, /^mistral-medium-latest$/],
    isChatModel: (id) => /^(mistral|ministral|magistral|open-|pixtral)/.test(id) && !/(embed|moderation|ocr|tts|voxtral)/.test(id),
    checkKey(k) {
      if (/^(sk-|xai-|pplx-|AIza)/.test(k)) return "That looks like a key from another provider. Pick its provider instead.";
      return null;
    },
  },
  perplexity: {
    id: "perplexity",
    name: "Perplexity",
    short: "Perplexity",
    kind: "compat",
    origin: "https://api.perplexity.ai",
    baseURL: "https://api.perplexity.ai",
    modelsPath: null, // no model-list endpoint; the key is validated with a one-token request
    staticModels: ["sonar-pro", "sonar", "sonar-reasoning-pro"],
    keyHint: "pplx-…",
    where: "the Perplexity API settings",
    fallbackModel: "sonar-pro",
    modelPrefs: [/^sonar-pro$/],
    isChatModel: () => true,
    note: "Sonar models are search-focused, so role-play and corrections may be weaker than with the other providers.",
    checkKey(k) {
      if (!k.startsWith("pplx-")) return "That doesn't look like a Perplexity key (it should start with pplx-).";
      return null;
    },
  },
};

const ADMIN_MSG =
  "Admin keys can manage your whole organization and are refused here. Create a regular, dedicated API key with a spend limit instead.";

const MODEL_RE = /^[A-Za-z0-9._:/-]{1,100}$/;
/** Model names go only in request bodies, but keep them plain: no "..", no leading slash. */
export const isValidModelName = (m) => typeof m === "string" && MODEL_RE.test(m) && !m.includes("..") && !m.startsWith("/");

export const PROVIDER_IDS = Object.keys(PROVIDERS);
export const DEFAULT_PROVIDER = "anthropic";
export const ALL_ORIGINS = PROVIDER_IDS.map((id) => PROVIDERS[id].origin);

export const providerById = (id) => (typeof id === "string" && Object.hasOwn(PROVIDERS, id) ? PROVIDERS[id] : null);

/** Provider chosen by `?provider=` (validated against the registry; anything else => default). */
export function providerFromSearch(search) {
  let id = null;
  try {
    id = new URLSearchParams(search ?? "").get("provider");
  } catch {
    /* ignore */
  }
  return providerById(id)?.id ?? DEFAULT_PROVIDER;
}

/** Best guess of which provider a pasted key belongs to (null when it can't be told). */
export function detectProvider(raw) {
  const k = String(raw ?? "").trim();
  if (k.startsWith("sk-ant-")) return "anthropic";
  if (k.startsWith("pplx-")) return "perplexity";
  if (k.startsWith("xai-")) return "xai";
  if (k.startsWith("AIza")) return "google";
  if (k.startsWith("sk-")) return "openai";
  return null;
}

/** Format check before any network call. Returns { ok, key } or { ok:false, reason }. */
export function checkKey(provider, raw) {
  const key = String(raw ?? "").trim();
  if (!HEADER_SAFE.test(key)) {
    return { ok: false, reason: "The key looks incomplete or contains unexpected characters. Paste it again." };
  }
  const reason = provider.checkKey(key);
  return reason ? { ok: false, reason } : { ok: true, key };
}

/** Pick the best chat model from a list using the provider's preferences. */
export function pickDefault(models, provider) {
  const list = [...models].sort(byVersionDesc);
  for (const re of provider.modelPrefs) {
    const hit = list.find((m) => re.test(m));
    if (hit) return hit;
  }
  return provider.fallbackModel;
}

/** Regexes (source strings) for key-shaped text across providers. Used for redaction and export checks. */
export const KEY_PATTERN_SOURCES = [
  "sk-ant-[A-Za-z0-9_-]{8,}",
  "sk-[A-Za-z0-9_-]{20,}",
  "xai-[A-Za-z0-9]{16,}",
  "pplx-[A-Za-z0-9]{16,}",
  "AIza[0-9A-Za-z_-]{20,}",
];
