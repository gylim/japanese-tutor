// Helpers that keep an API key from ever being shown, logged or exported.
import { KEY_PATTERN_SOURCES } from "./providers.js";

const PLACEHOLDER = "[redacted-key]";

/**
 * Replace anything that looks like a provider key, plus any exact secrets passed in
 * (needed for providers whose keys have no recognisable prefix, e.g. Mistral).
 */
export function redact(value, secrets = []) {
  let s = String(value ?? "");
  for (const secret of secrets) {
    if (typeof secret === "string" && secret.length >= 12) s = s.split(secret).join(PLACEHOLDER);
  }
  for (const src of KEY_PATTERN_SOURCES) s = s.replace(new RegExp(src, "g"), PLACEHOLDER);
  return s;
}

/** True if the text contains something shaped like a provider API key. */
export function looksLikeKey(value) {
  const s = String(value ?? "");
  return KEY_PATTERN_SOURCES.some((src) => new RegExp(src).test(s));
}
