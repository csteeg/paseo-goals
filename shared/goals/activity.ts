import type { DecisionMode, PlanStep, GoalSummary, GoalDetail, ResultCard } from "./model.ts";

export function countSteps(plan: ReadonlyArray<Pick<PlanStep, "status" | "progress" | "estimateMinutes">>): GoalSummary["steps"] {
  if (!plan.length) return undefined;
  let done = 0,
    blocked = 0,
    partial = 0;
  let totalMinutes = 0,
    doneMinutes = 0,
    partialMinutes = 0;
  let estimated = false,
    measurable = false,
    completeEstimates = true;
  for (const item of plan) {
    // Match C4's default for a ticket without an estimate. Never use that default for time left.
    const weight = item.estimateMinutes ?? 30;
    estimated ||= item.estimateMinutes != null;
    totalMinutes += weight;
    if (item.status === "done") {
      done++;
      doneMinutes += weight;
      continue;
    }
    if (!item.estimateMinutes) completeEstimates = false;
    if (item.status === "blocked") blocked++;
    if (item.status === "doing" || item.status === "blocked") {
      const fraction = Math.min(item.progress ?? 0, 99) / 100;
      partial += fraction;
      partialMinutes += weight * fraction;
      if (fraction > 0) measurable = true;
      else completeEstimates = false;
    }
  }
  const counts = { done, blocked, total: plan.length, partial };
  if (!estimated) return counts;
  const remaining =
    completeEstimates && measurable && !blocked ? Math.max(1, Math.round(totalMinutes - doneMinutes - partialMinutes)) : undefined;
  return { ...counts, effort: { total: totalMinutes, done: doneMinutes, partial: partialMinutes, remaining } };
}

export function stepKey(plan: readonly PlanStep[], index: number) {
  const item = plan[index]!;
  if (item.id) return "id:" + item.id;
  const occurrence = plan.slice(0, index).filter((s) => !s.id && s.title === item.title).length;
  return JSON.stringify([item.title, occurrence]);
}

export function decision(mode: DecisionMode, goal: Pick<GoalDetail, "question" | "recommendation" | "choices" | "reversible">) {
  if (!goal.question) return null;
  if (mode === "wait") return "Wait for the user's answer before continuing.";
  if (mode === "recommendation" && goal.reversible && goal.recommendation && goal.choices.includes(goal.recommendation))
    return "You may use the recommended option provisionally for a reversible local choice within the approved scope. Keep the question open for correction. Never infer permission, change scope or take external or irreversible actions.";
  return "Continue only work independent of this decision. Keep the question open and wait before any dependent action.";
}

export function completion(goal: GoalDetail): ResultCard | undefined {
  if (goal.stale || (goal.state !== "verified" && goal.state !== "completed")) return;
  return {
    verification: goal.verification,
    approved: goal.state === "verified" && !!goal.audit?.approved,
    report: goal.report,
    commit: goal.head,
  };
}

export function attention(goals: readonly GoalSummary[], minutes: number, now: number) {
  const stalled = new Set<string>();
  let next = Infinity;
  if (minutes > 0)
    for (const goal of goals) {
      if (goal.state !== "active" || goal.question || goal.stale || goal.steps?.blocked) continue;
      const due = Date.parse(goal.progressAt ?? goal.updatedAt) + minutes * 60_000;
      if (!Number.isFinite(due)) continue;
      if (due <= now) stalled.add(goal.id);
      else next = Math.min(next, due);
    }
  return { stalled, next };
}
