// State of the score panel shown next to a finished conversation.
//   wide windows:   "open" (right-hand panel) | "closed"
//   narrow windows: "sheet" (bottom sheet expanded) | "peek" (only the bar at the bottom)
// Pure functions so the transitions are easy to test.

export const initialPanel = (narrow) => (narrow ? "peek" : "open");

/** Re-map a state when the window crosses the width breakpoint (e.g. rotating a tablet). */
export function normalizePanel(state, narrow) {
  if (narrow) return state === "open" ? "sheet" : state === "closed" ? "peek" : state;
  return state === "sheet" ? "open" : state === "peek" ? "closed" : state;
}

export const isVisible = (state) => state === "open" || state === "sheet";

export function togglePanel(state) {
  return { open: "closed", closed: "open", sheet: "peek", peek: "sheet" }[state] ?? "closed";
}

export const closePanel = (state) => (state === "sheet" ? "peek" : state === "open" ? "closed" : state);

/** Text on the button that shows/hides the panel. */
export function panelToggleLabel(state) {
  return { open: "Hide score", closed: "Show score", sheet: "Hide score ▼", peek: "View score ▲" }[state] ?? "Show score";
}
