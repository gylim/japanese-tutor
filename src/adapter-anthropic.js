// Anthropic adapter: uses the official SDK (vendored, loaded only when this provider is chosen).
// The key lives only inside this closure.
import { AppError } from "./errors.js";
import { redact } from "./redact.js";

// Server-side refusal fallback (beta): if a safety classifier declines a request, the API retries it
// on a fallback model inside the same call. Set to false if your account/key can't use the beta.
const USE_REFUSAL_FALLBACK = true;
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

export async function createAnthropicAdapter(key) {
  const { default: Anthropic } = await import("../vendor/anthropic-sdk.js");
  // baseURL is pinned so the key can only ever be sent to Anthropic (matches the CSP connect-src).
  const client = new Anthropic({
    apiKey: key,
    authToken: null, // only the key the user typed is ever used (nothing implicit from the environment)
    baseURL: "https://api.anthropic.com",
    dangerouslyAllowBrowser: true,
    maxRetries: 2,
  });

  function describe(err) {
    if (err instanceof Anthropic.AuthenticationError) return "The API key was rejected. Check it and try again.";
    if (err instanceof Anthropic.PermissionDeniedError) return "This API key isn't allowed to use this model.";
    if (err instanceof Anthropic.RateLimitError) return "Rate limited by the API. Wait a moment and try again.";
    if (err instanceof Anthropic.BadRequestError) return `The API rejected the request (400): ${redact(err.message, [key]).slice(0, 200)}`;
    if (err instanceof Anthropic.APIConnectionError) return "Couldn't reach api.anthropic.com. Check your connection.";
    if (err instanceof Anthropic.APIError) return `API error (${err.status ?? "unknown"}).`;
    return "Unexpected error.";
  }

  return {
    /** Also validates the key (an invalid key is rejected here). */
    async listModels() {
      try {
        const page = await client.models.list({ limit: 100 });
        return page.data.map((m) => m.id);
      } catch (err) {
        throw new AppError(describe(err));
      }
    },

    async json({ model, system, messages, schema, effort = "medium", maxTokens = 16000, signal }) {
      let res;
      try {
        res = await client.beta.messages.create(
          {
            model,
            max_tokens: maxTokens,
            ...(USE_REFUSAL_FALLBACK ? { betas: [FALLBACK_BETA], fallbacks: "default" } : {}),
            system,
            messages,
            output_config: { effort, format: { type: "json_schema", schema } },
          },
          { signal },
        );
      } catch (err) {
        throw new AppError(describe(err));
      }
      const block = res.content.find((b) => b.type === "text");
      return {
        text: block?.text ?? "",
        stop: res.stop_reason === "refusal" ? "refusal" : res.stop_reason === "max_tokens" ? "length" : "end",
        usage: {
          input: res.usage?.input_tokens ?? 0,
          output: res.usage?.output_tokens ?? 0,
          cacheRead: res.usage?.cache_read_input_tokens ?? 0,
          cacheWrite: res.usage?.cache_creation_input_tokens ?? 0,
        },
      };
    },
  };
}
