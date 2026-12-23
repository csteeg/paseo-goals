import type { GoalAction, GoalMode } from "../../shared/goals/model.ts";
import type { Preferences } from "./ports.ts";
import { personalSession } from "../../shared/goals/routing.ts";
import { storySession, targetOf } from "../../shared/goals/story-session.ts";
export { targetOf };
export function eligible(labels: Readonly<Record<string, string>>, metadata: Readonly<Record<string, unknown>>) {
  return personalSession(labels, metadata) || storySession(labels, metadata);
}
export const toolName = "paseo_goal";
export function effectiveMode(settings: Preferences, override: GoalMode | undefined, passive: boolean): GoalMode {
  if (settings.goalMode === "off") return "off";
  if (settings.goalMode === "monitor" || passive) return "monitor";
  return override ?? settings.goalMode;
}
export function agentAllowed(mode: GoalMode, a: GoalAction["kind"]) {
  if (mode === "off" || mode === "monitor") return false;
  if (a === "create") return mode === "smart" || mode === "always";
  if (a === "propose") return true;
  return ["step", "evidence", "evidenceBatch", "verify", "revise", "pause"].includes(a);
}

export function sensitive(input: unknown): boolean {
  return /Bearer\s+[\w.~-]{8,}|(?:gh[pousr]_|github_pat_|sk-(?:proj-)?)[a-zA-Z0-9_-]{16,}|-----BEGIN [^"]*PRIVATE KEY-----|[?&](?:access_token|sig|token)=|(?:password|client_secret|api[_-]?key)\s*[:=]\s*[^\s]{5,}/i.test(
    JSON.stringify(input),
  );
}
