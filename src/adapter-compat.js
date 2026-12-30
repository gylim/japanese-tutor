// Adapter for OpenAI-compatible chat-completions APIs (OpenAI, Google Gemini's compatibility
// endpoint, xAI, Mistral, Perplexity). Plain fetch: no third-party code. Only the two headers
// every provider's CORS policy allows are sent (Authorization, Content-Type). The key lives only
// inside this closure and is never put in a URL or body.
import { AppError } from "./errors.js";
import { redact } from "./redact.js";

const stripModelPrefix = (id) => String(id).replace(/^models\//, "");

export function createCompatAdapter(provider, key) {
  const headers = { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
  const host = new URL(provider.baseURL).host;

  /** One request. Throws AppError (status attached) with fixed, key-free text. */
  async function request(method, path, body, signal) {
    let res;
    try {
      res = await globalThis.fetch(provider.baseURL + path, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
        credentials: "omit",
        referrerPolicy: "no-referrer",
        cache: "no-store",
        signal,
      });
    } catch {
      throw new AppError(
        `Couldn't reach ${host}. Check your connection; if you're online, the provider may be blocking browser requests.`,
      );
    }
    if (res.ok) return res.json();
    let detail = "";
    try {
      const j = await res.json();
      detail = redact(j?.error?.message ?? j?.message ?? (typeof j?.error === "string" ? j.error : ""), [key]).slice(0, 200);
    } catch {
      /* no body */
    }
    let message;
    if (res.status === 401 || res.status === 403) message = `${provider.short} rejected the API key. Check it and try again.`;
    else if (res.status === 404) message = `${provider.short} says that model or endpoint wasn't found. Pick another model in Settings.${detail ? ` (${detail})` : ""}`;
    else if (res.status === 429) message = `${provider.short} rate limit or quota reached. Wait a moment or check your plan.`;
    else if (res.status === 400 || res.status === 422) message = `${provider.short} rejected the request (${res.status})${detail ? `: ${detail}` : "."}`;
    else message = `${provider.short} API error (${res.status}).`;
    const err = new AppError(message);
    err.status = res.status;
    throw err;
  }

  async function chat(body, signal) {
    const data = await request("POST", "/chat/completions", body, signal);
    const choice = data?.choices?.[0];
    const msg = choice?.message ?? {};
    let text = msg.content ?? "";
    if (Array.isArray(text)) text = text.map((p) => (typeof p === "string" ? p : p?.text ?? "")).join("");
    const finish = choice?.finish_reason;
    return {
      text: String(text),
      stop: msg.refusal || finish === "content_filter" ? "refusal" : finish === "length" ? "length" : "end",
      usage: { input: data?.usage?.prompt_tokens ?? 0, output: data?.usage?.completion_tokens ?? 0, cacheRead: 0, cacheWrite: 0 },
    };
  }

  return {
    /** Lists chat models; this is also how the key is validated. */
    async listModels() {
      if (provider.modelsPath) {
        try {
          const data = await request("GET", provider.modelsPath);
          const ids = (Array.isArray(data?.data) ? data.data : []).map((m) => stripModelPrefix(m?.id)).filter(Boolean);
          const chatModels = ids.filter(provider.isChatModel);
          return chatModels.length ? chatModels : ids;
        } catch (err) {
          if (err.status !== 404 && err.status !== 405) throw err;
          // fall through to the one-token check
        }
      }
      await chat({ model: provider.fallbackModel, messages: [{ role: "user", content: "hi" }], max_tokens: 1 });
      return provider.staticModels ?? [provider.fallbackModel];
    },

    async json({ model, system, messages, schema, signal }) {
      const sysText = [
        ...(Array.isArray(system) ? system.map((b) => b.text) : [String(system)]),
        "Respond with ONLY a single JSON object that conforms to this JSON Schema. No prose, no code fences:",
        JSON.stringify(schema),
      ].join("\n\n");
      const base = { model, messages: [{ role: "system", content: sysText }, ...messages] };
      try {
        return await chat(
          { ...base, response_format: { type: "json_schema", json_schema: { name: "response", strict: true, schema } } },
          signal,
        );
      } catch (err) {
        // Some models/providers don't accept json_schema: retry once in plain JSON mode (the schema
        // is already in the system text, and the app validates every field anyway).
        if (err.status !== 400 && err.status !== 422) throw err;
        return chat({ ...base, response_format: { type: "json_object" } }, signal);
      }
    },
  };
}
