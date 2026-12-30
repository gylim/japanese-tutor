// Optional "remember my key": AES-GCM encryption with a PBKDF2-derived key.
// Only ciphertext (plus salt/iv/iteration count) is ever stored; the passphrase is never stored.
const ITERATIONS = 600_000;
const MIN_ITER = 100_000;
const MAX_ITER = 5_000_000;

const enc = new TextEncoder();
const dec = new TextDecoder();

function toB64(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
function fromB64(str) {
  const s = atob(str);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

async function deriveKey(passphrase, salt, iter, subtle) {
  const base = await subtle.importKey("raw", enc.encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  return subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: iter, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function encryptKey(apiKey, passphrase, { iterations = ITERATIONS, c = globalThis.crypto } = {}) {
  const salt = c.getRandomValues(new Uint8Array(16));
  const iv = c.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt, iterations, c.subtle);
  const ct = new Uint8Array(await c.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(apiKey)));
  return { v: 1, iter: iterations, salt: toB64(salt), iv: toB64(iv), ct: toB64(ct) };
}

export async function decryptKey(blob, passphrase, { c = globalThis.crypto } = {}) {
  if (
    !blob ||
    blob.v !== 1 ||
    typeof blob.salt !== "string" ||
    typeof blob.iv !== "string" ||
    typeof blob.ct !== "string" ||
    !Number.isInteger(blob.iter) ||
    blob.iter < MIN_ITER ||
    blob.iter > MAX_ITER
  ) {
    throw new Error("Saved key is damaged.");
  }
  try {
    const key = await deriveKey(passphrase, fromB64(blob.salt), blob.iter, c.subtle);
    const pt = await c.subtle.decrypt({ name: "AES-GCM", iv: fromB64(blob.iv) }, key, fromB64(blob.ct));
    return dec.decode(pt);
  } catch {
    throw new Error("Wrong passphrase.");
  }
}
