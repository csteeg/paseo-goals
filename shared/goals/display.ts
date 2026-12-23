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

export const goalStateLabel = (goal: GoalSummary) => (goal.stale ? "Out of date" : labels[goal.state]);
export function goalProgress(goal: GoalSummary) {
  if (goal.stale || goal.total <= 0) return null;
  const confirmed = Math.min(goal.total, Math.max(0, goal.confirmed));
  const reported = Math.min(goal.total - confirmed, Math.max(0, goal.reported ?? 0));
  return { confirmed, reported, total: goal.total };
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
