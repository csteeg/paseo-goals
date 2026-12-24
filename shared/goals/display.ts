import type { GoalSummary } from "./model.ts";

const labels: Record<GoalSummary["state"], string> = {
  draft: "Proposed",
  active: "Active",
  pending: "Change pending",
  paused: "Paused",
  limited: "Limit reached",
  blocked: "Blocked",
  review: "Needs review",
  conflict: "Conflict",
  completed: "Completed without verification",
  verified: "Verified",
  stopped: "Stopped",
};

const startLabels = {
  queued: "Native start queued",
  confirming: "Awaiting provider",
  unconfirmed: "Start unconfirmed",
  failed: "Not started",
};
export function goalStateLabel(goal: GoalSummary) {
  if (goal.nativeStart) return startLabels[goal.nativeStart];
  if (goal.stale) return "Out of date";
  if (goal.state === "active") return goal.native ? "Native active" : "Tracking only";
  // Closed on the agent's evidence, not on anyone's check.
  if (goal.state === "verified" && goal.confirmed < goal.total) return "Done";
  return labels[goal.state];
}
export function goalProgress(goal: GoalSummary) {
  if (goal.stale || goal.total <= 0) return null;
  const confirmed = Math.min(goal.total, Math.max(0, goal.confirmed));
  const reported = Math.min(goal.total - confirmed, Math.max(0, goal.reported ?? 0));
  return { confirmed, reported, total: goal.total };
}

// Only a finished last step can take an almost complete plan to 100%.
export function stepPercent(steps: NonNullable<GoalSummary["steps"]>) {
  const { done, partial, total } = steps.effort ?? steps;
  if (total <= 0) return null;
  return done >= total ? 100 : Math.min(99, Math.round(((done + partial) / total) * 100));
}

export function goalCountLabel(goal: GoalSummary) {
  const progress = goalProgress(goal);
  if (!progress) return goal.stale ? "" : "No required criteria";
  const { confirmed, total, reported } = progress;
  return `${confirmed}/${total} confirmed` + (reported ? ` · ${reported} reported` : "");
}

/** Only an actionable request, never a quota or old prompt, asks the developer for input. */
export const goalQuestion = (goal: GoalSummary) =>
  goal.stale || ["completed", "verified", "stopped", "limited", "paused"].includes(goal.state) ? null : goal.question?.trim() || null;

export const goalActionLabel = (goal: GoalSummary) =>
  goalQuestion(goal) ?? ((!goal.stale && goal.state === "active" && goal.step.trim()) || goalStateLabel(goal));
