import { test } from "node:test";
import assert from "node:assert/strict";
import { createTracker, formatMs, SLOW_MS } from "../src/progress.js";

function make() {
  let t = 0;
  const tr = createTracker([{ id: "a", label: "Step A" }, { id: "b", label: "Step B" }], { now: () => t, clock: () => 0 });
  return { tr, advance: (ms) => { t += ms; } };
}

test("tracker walks idle -> running -> done with durations", () => {
  const { tr, advance } = make();
  assert.equal(tr.status().phase, "idle");
  tr.set("a", "active");
  assert.equal(tr.status().phase, "running");
  advance(1500);
  assert.equal(tr.elapsed("a"), 1500);
  tr.set("a", "done", "ok");
  advance(500);
  tr.set("b", "active");
  advance(200);
  tr.set("b", "done");
  assert.equal(tr.status().phase, "done");
  assert.equal(tr.doneCount(), 2);
  assert.equal(tr.totalMs(), 2200);
  assert.equal(formatMs(1700), "1.7 s");
});

test("an errored step is reported and slow detection fires only for active steps", () => {
  const { tr, advance } = make();
  tr.set("a", "active");
  advance(SLOW_MS + 1);
  assert.equal(tr.isSlow("a"), true);
  tr.set("a", "error", "boom");
  assert.equal(tr.isSlow("a"), false);
  assert.deepEqual([tr.status().phase, tr.status().step.id], ["error", "a"]);
});

test("diagnostics list every step and never contain key-shaped text", () => {
  const { tr } = make();
  tr.set("a", "error", "failed with sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789");
  const d = tr.diagnostics({ operation: "tutor turn", provider: "Anthropic", model: "m" });
  assert.match(d, /\[x\] Step A/);
  assert.match(d, /\[ \] Step B/);
  assert.doesNotMatch(d, /sk-ant-api03-abcdef/);
});
