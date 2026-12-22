import type { GoalSummary } from "./model.ts";

const labels: Record<GoalSummary["state"], string> = {
  draft: "Voorstel",
  active: "Actief",
  pending: "Wijziging wacht",
  paused: "Gepauzeerd",
  limited: "Limiet bereikt",
  blocked: "Geblokkeerd",
  review: "Controle nodig",
  conflict: "Conflict",
  completed: "Afgerond zonder controle",
  verified: "Geverifieerd",
  stopped: "Gestopt",
};

export const goalStateLabel = (goal: GoalSummary) => (goal.stale ? "Verouderd" : labels[goal.state]);
export const goalCountLabel = (goal: GoalSummary) =>
  goal.total > 0 ? `${goal.confirmed}/${goal.total} bevestigd` : "Geen verplichte criteria";

/** Only an actionable request, never a quota or old prompt, asks the developer for input. */
export const goalQuestion = (goal: GoalSummary) =>
  goal.stale || ["completed", "verified", "stopped", "limited", "paused"].includes(goal.state) ? null : goal.question?.trim() || null;

export const goalActionLabel = (goal: GoalSummary) =>
  goalQuestion(goal) ?? ((!goal.stale && goal.state === "active" && goal.step.trim()) || goalStateLabel(goal));
