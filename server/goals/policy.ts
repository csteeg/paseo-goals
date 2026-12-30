import type { GoalAction, GoalMode } from "../../shared/goals/model.ts";
import { personalSession } from "../../shared/goals/routing.ts";
import { storySession, targetOf } from "../../shared/goals/story-session.ts";
export { targetOf };
export function eligible(labels: Readonly<Record<string, string>>, metadata: Readonly<Record<string, unknown>>) {
  return personalSession(labels, metadata) || storySession(labels, metadata);
}
export const toolName = "paseo_goal";
export function agentAllowed(mode: GoalMode, a: GoalAction["kind"]) {
  return mode === "smart" && ["create", "step", "evidence", "evidenceBatch", "verify", "revise", "pause"].includes(a);
}

export function sensitive(input: unknown): boolean {
  return /Bearer\s+[\w.~-]{8,}|(?:gh[pousr]_|github_pat_|sk-(?:proj-)?)[a-zA-Z0-9_-]{16,}|-----BEGIN [^"]*PRIVATE KEY-----|[?&](?:access_token|sig|token)=|(?:password|client_secret|api[_-]?key)\s*[:=]\s*[^\s]{5,}/i.test(
    JSON.stringify(input),
  );
}
