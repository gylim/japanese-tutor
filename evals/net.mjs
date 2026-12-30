// A fetch wrapper for the eval runner only (the app itself has no retry/cache):
//  - disk cache of successful POST replies, keyed by URL + body (never the auth headers);
//  - a minimum delay between real network calls, and retry with backoff on 429/5xx/network errors.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function makeFetch({ realFetch = globalThis.fetch, cacheDir = null, minDelayMs = 1500, retries = 5, baseBackoffMs = 2000, refresh = false, sleepFn = sleep } = {}) {
  if (cacheDir) mkdirSync(cacheDir, { recursive: true });
  const stats = { calls: 0, cached: 0, network: 0, retries: 0 };
  let last = 0;

  async function wrapped(url, init = {}) {
    stats.calls++;
    const body = typeof init.body === "string" ? init.body : null;
    const cacheable = cacheDir && !wrapped.noCache && body && (init.method ?? "GET").toUpperCase() === "POST";
    const file = cacheable ? join(cacheDir, `${createHash("sha256").update(`${url}\n${wrapped.salt}\n${body}`).digest("hex")}.json`) : null;
    if (file && !refresh && existsSync(file)) {
      const hit = JSON.parse(readFileSync(file, "utf8"));
      stats.cached++;
      return new Response(hit.body, { status: hit.status, headers: { "content-type": hit.type ?? "application/json" } });
    }
    for (let attempt = 0; ; attempt++) {
      const wait = last + minDelayMs - Date.now();
      if (wait > 0) await sleepFn(wait);
      last = Date.now();
      stats.network++;
      let res;
      try {
        res = await realFetch(url, init);
      } catch (err) {
        if (init.signal?.aborted || attempt >= retries) throw err;
        stats.retries++;
        await sleepFn(baseBackoffMs * 2 ** attempt);
        continue;
      }
      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        stats.retries++;
        const ra = Number(res.headers.get("retry-after"));
        await sleepFn(ra > 0 && ra < 120 ? ra * 1000 : baseBackoffMs * 2 ** attempt);
        continue;
      }
      if (file && res.ok) {
        const text = await res.clone().text();
        writeFileSync(file, JSON.stringify({ status: res.status, type: res.headers.get("content-type"), body: text }));
      }
      return res;
    }
  }
  wrapped.stats = stats;
  wrapped.noCache = false; // true = neither read nor write the cache (e.g. judge validation must be fresh)
  wrapped.salt = ""; // set to a different value to get a fresh (uncached) sample, e.g. for --repeat
  return wrapped;
}
