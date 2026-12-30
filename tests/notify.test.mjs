import { test } from "node:test";
import assert from "node:assert/strict";
import { shouldFire } from "../src/notify.js";

const base = { time: "19:00", enabled: true, practicedToday: false, lastFiredDate: "" };
const at = (hhmm) => new Date(`2026-03-10T${hhmm}:00`);

test("fires at or after the reminder time, once per day", () => {
  assert.equal(shouldFire({ ...base, now: at("18:59") }), false);
  assert.equal(shouldFire({ ...base, now: at("19:00") }), true);
  assert.equal(shouldFire({ ...base, now: at("22:30") }), true);
  assert.equal(shouldFire({ ...base, now: at("22:30"), lastFiredDate: "2026-03-10" }), false);
  assert.equal(shouldFire({ ...base, now: at("22:30"), lastFiredDate: "2026-03-09" }), true);
});

test("does not fire when disabled, already practised, or the time is invalid", () => {
  assert.equal(shouldFire({ ...base, now: at("20:00"), enabled: false }), false);
  assert.equal(shouldFire({ ...base, now: at("20:00"), practicedToday: true }), false);
  assert.equal(shouldFire({ ...base, now: at("20:00"), time: "later" }), false);
});
