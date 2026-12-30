// Step tracker for one long-running operation (a tutor turn, scoring). Pure logic, no DOM: the UI
// renders it as a collapsible checklist, and `diagnostics()` produces a key-free report for troubleshooting.
import { redact } from "./redact.js";

export const SLOW_MS = 30_000; // an active step older than this is flagged as taking longer than usual

const STATES = new Set(["pending", "active", "done", "error", "skipped"]);

export function formatMs(ms) {
  return ms == null ? "" : `${(Math.max(0, ms) / 1000).toFixed(1)} s`;
}

/** @param {{id:string,label:string}[]} defs  @param {{now?:()=>number, clock?:()=>number}} [opts] */
export function createTracker(defs, { now = () => performance.now(), clock = () => Date.now() } = {}) {
  const steps = defs.map(({ id, label }) => ({ id, label, state: "pending", detail: "", startedAt: null, endedAt: null }));
  const byId = new Map(steps.map((s) => [s.id, s]));
  const startedWall = clock();

  const tracker = {
    steps,
    kind: "",

    set(id, state, detail) {
      const s = byId.get(id);
      if (!s || !STATES.has(state)) return;
      const t = now();
      s.state = state;
      if (typeof detail === "string") s.detail = detail;
      if (state === "active") {
        s.startedAt = t;
        s.endedAt = null;
      } else if (state !== "pending") {
        if (s.startedAt == null) s.startedAt = t;
        s.endedAt = t;
      }
    },

    /** Milliseconds a step has taken (still counting while it is active), or null if it hasn't started. */
    elapsed(id) {
      const s = byId.get(id);
      if (!s || s.startedAt == null) return null;
      return (s.endedAt ?? now()) - s.startedAt;
    },

    isSlow(id) {
      const s = byId.get(id);
      return !!s && s.state === "active" && this.elapsed(id) > SLOW_MS;
    },

    /** { phase: "idle" | "running" | "error" | "done", step? } */
    status() {
      const failed = steps.find((s) => s.state === "error");
      if (failed) return { phase: "error", step: failed };
      const active = steps.find((s) => s.state === "active");
      if (active) return { phase: "running", step: active };
      if (steps.every((s) => s.state === "done" || s.state === "skipped")) return { phase: "done" };
      return { phase: "idle" };
    },

    doneCount() {
      return steps.filter((s) => s.state === "done" || s.state === "skipped").length;
    },

    /** When the first step started (on the `now()` timeline), or null. */
    startedAt() {
      const started = steps.map((s) => s.startedAt).filter((t) => t != null);
      return started.length ? Math.min(...started) : null;
    },

    totalMs() {
      const first = this.startedAt();
      if (first == null) return 0;
      const ends = steps.map((s) => s.endedAt).filter((t) => t != null);
      const running = steps.some((s) => s.state === "active");
      const end = running || !ends.length ? now() : Math.max(...ends);
      return end - first;
    },

    /** Plain-text report for troubleshooting. Contains no key and none of the conversation. */
    diagnostics({ operation = "", provider = "", model = "" } = {}) {
      const icon = { pending: "[ ]", active: "[..]", done: "[ok]", error: "[x]", skipped: "[-]" };
      const lines = [
        "Japanese Tutor diagnostics",
        `Operation: ${operation || this.kind || "unknown"}`,
        `Provider: ${provider || "unknown"}${model ? ` · ${model}` : ""}`,
        `Started: ${new Date(startedWall).toISOString()}`,
        "",
        ...steps.map((s) => {
          const t = this.elapsed(s.id);
          return `${icon[s.state]} ${s.label}${t != null ? ` (${formatMs(t)})` : ""}${s.detail ? `: ${s.detail}` : ""}`;
        }),
        "",
        `Total: ${formatMs(this.totalMs())}`,
      ];
      return redact(lines.join("\n"));
    },
  };
  return tracker;
}
