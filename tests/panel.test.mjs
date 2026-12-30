import { test } from "node:test";
import assert from "node:assert/strict";
import { initialPanel, normalizePanel, togglePanel, closePanel, isVisible, panelToggleLabel } from "../src/panel.js";

test("wide windows start open, narrow windows start as a peek bar", () => {
  assert.equal(initialPanel(false), "open");
  assert.equal(initialPanel(true), "peek");
});

test("toggle and close move between the two states of each mode", () => {
  assert.equal(togglePanel("open"), "closed");
  assert.equal(togglePanel("closed"), "open");
  assert.equal(togglePanel("peek"), "sheet");
  assert.equal(togglePanel("sheet"), "peek");
  assert.equal(closePanel("sheet"), "peek");
  assert.equal(closePanel("open"), "closed");
  assert.equal(closePanel("peek"), "peek");
  assert.deepEqual(["open", "sheet", "closed", "peek"].map(isVisible), [true, true, false, false]);
});

test("resizing across the breakpoint keeps the panel's visible/hidden intent", () => {
  assert.equal(normalizePanel("open", true), "sheet");
  assert.equal(normalizePanel("closed", true), "peek");
  assert.equal(normalizePanel("sheet", false), "open");
  assert.equal(normalizePanel("peek", false), "closed");
  assert.equal(normalizePanel("open", false), "open");
  assert.match(panelToggleLabel("peek"), /View score/);
});
