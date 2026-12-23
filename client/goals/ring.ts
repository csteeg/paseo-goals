import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import type { GoalSummary } from "../../shared/goals/model.ts";
import { actionPoint } from "./view.ts";

// Draw on a 24-unit grid so the marks stay legible in Paseo's 16px composer slot.
// The host applies the theme color. No user text or theme values are interpolated into the SVG.
const marks = {
  progress: "",
  add: '<path d="M12 7v10M7 12h10"/>',
  question:
    '<path d="M8.8 9.2C9 5.2 15.4 5.2 15.4 9.1C15.4 11.6 12 11.8 12 13.8"/><circle cx="12" cy="17.5" r="1.45" fill="currentColor" stroke="none"/>',
  blocked: '<path d="M12 6.7v6.8" stroke-width="3"/><circle cx="12" cy="17.5" r="1.55" fill="currentColor" stroke="none"/>',
  review:
    '<path d="M5.5 12Q12 3.9 18.5 12Q12 20.1 5.5 12Z" stroke-width="2"/><circle cx="12" cy="12" r="1.9" fill="currentColor" stroke="none"/>',
  verified: '<path d="m6.8 12.1 3.4 3.5 7-7.3" stroke-width="2.8"/>',
  stalled: '<path d="M12 6.5V12l3.8 2.4"/>',
  paused: '<path d="M9.6 8v8M14.4 8v8" stroke-width="2.8"/>',
  pending: '<path d="M7.5 12h.1M12 12h.1M16.5 12h.1" stroke-width="3"/>',
  stopped: '<rect x="8" y="8" width="8" height="8" rx="1.5" fill="currentColor" stroke="none"/>',
  status: '<path d="M8 12h8"/>',
};
type Mark = keyof typeof marks;
type Colors = PluginSurfaceProps["theme"]["colors"];

export function ringMark(goal: GoalSummary | undefined, stalled = false): Mark {
  if (!goal) return "add";
  if (goal.stale || goal.state === "conflict") return "status";
  const point = actionPoint(goal, stalled);
  if (point) return point.kind;
  if (goal.checking) return "pending";
  switch (goal.state) {
    case "pending":
    case "paused":
    case "stopped":
    case "verified":
      return goal.state;
    default:
      return "progress";
  }
}

export function ringColor(mark: Mark, c: Colors) {
  switch (mark) {
    case "question":
    case "blocked":
      return c.statusDanger;
    case "review":
      return "#9274ec";
    case "verified":
      return c.statusSuccess;
    case "stalled":
      return c.statusWarning;
    case "status":
    case "stopped":
    case "paused":
      return c.foregroundMuted;
    default:
      return c.accent;
  }
}

const circle = '<circle cx="12" cy="12" r="10.5"';
function arc(percent: number | null) {
  if (percent === null || percent <= 0) return "";
  if (percent >= 100) return circle + "/>";
  // Start at twelve o'clock. Leave a visible gap near completion.
  const angle = (percent * Math.PI) / 50;
  const x = (12 + 10.5 * Math.sin(angle)).toFixed(3);
  const y = (12 - 10.5 * Math.cos(angle)).toFixed(3);
  return `<path d="M12 1.5A10.5 10.5 0 ${percent > 50 ? 1 : 0} 1 ${x} ${y}" stroke-linecap="${percent > 93 ? "butt" : "round"}"/>`;
}

export function ringSvg(mark: Mark, percent: number | null) {
  const track = percent === null ? 'stroke-dasharray="3 3.6" stroke-opacity=".6"' : 'stroke-opacity=".25"';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">${circle} ${track}/>${arc(percent)}${marks[mark]}</svg>`;
}
