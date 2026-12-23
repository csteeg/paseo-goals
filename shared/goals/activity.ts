import type { GoalSummary, GoalDetail, ResultCard } from "./model.ts";

export function countSteps(plan: ReadonlyArray<{ status: string; progress?: number }>) {
  if (!plan.length) return undefined;
  let done = 0,
    blocked = 0,
    partial = 0;
  for (const item of plan) {
    if (item.status === "done") done++;
    if (item.status === "blocked") blocked++;
    if (item.status === "doing" || item.status === "blocked") partial += Math.min(item.progress ?? 0, 99) / 100;
  }
  return { done, blocked, total: plan.length, partial };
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
