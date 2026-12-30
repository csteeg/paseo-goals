import type { DecisionMode, GoalDetail, ResultCard } from "./model.ts";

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
    report: goal.report,
    commit: goal.head,
  };
}
