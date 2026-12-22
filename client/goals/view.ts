import { goalActionLabel, goalCountLabel, goalQuestion, goalStateLabel } from "../../shared/goals/display.ts";
import type { GoalScope, GoalSummary } from "../../shared/goals/model.ts";

export function terminal(goal: GoalSummary) {
  return goal.state === "stopped" || goal.state === "completed" || goal.state === "verified";
}

export const filters = [
  { value: "open", label: "Open" },
  { value: "all", label: "Alle" },
] as const;
export type Filter = (typeof filters)[number]["value"];

export function shown(goals: GoalSummary[], filter: Filter) {
  return goals
    .filter((goal) => filter === "all" || !terminal(goal))
    .sort((a, b) => Number(!!goalQuestion(b)) - Number(!!goalQuestion(a)) || b.updatedAt.localeCompare(a.updatedAt));
}

export function forAgent(goals: GoalSummary[], agentId: string) {
  const matches = goals.filter((g) => g.agentId === agentId);
  return shown(matches, "open")[0] ?? shown(matches, "all")[0];
}

export function pill(goal: GoalSummary | undefined) {
  if (!goal) return "Goal";
  const question = goalQuestion(goal);
  const title = goal.story ? "AB#" + goal.story.id : "Goal";
  const status = goal.total && !goal.stale ? goalCountLabel(goal) : goalStateLabel(goal);
  const action = goalActionLabel(goal);
  const text = question ?? [title, status, ...(action === status ? [] : [action])].join(" · ");
  const chars = Array.from(text);
  return chars.length > 46 ? chars.slice(0, 45).join("") + "…" : text;
}

/** Account for duplicates and reordering without suggesting unchanged criteria have disappeared. */
export function criteriaDiff(before: string[], after: string[]) {
  const added = after.slice();
  const removed = before.filter((item) => {
    const i = added.indexOf(item);
    if (i === -1) return true;
    added.splice(i, 1);
    return false;
  });
  return [...removed.map((text) => "− " + text), ...added.map((text) => "+ " + text)];
}

export function scopeDiff(before: GoalScope, after: GoalScope) {
  const changes = [];
  for (const key of ["title", "objective", "constraints"] as const) {
    if (before[key] === after[key]) continue;
    if (before[key]) changes.push("− " + before[key]);
    if (after[key]) changes.push("+ " + after[key]);
  }
  if ((before.requiresCode ?? true) !== (after.requiresCode ?? true))
    changes.push(((after.requiresCode ?? true) ? "+ " : "− ") + "Bewijs koppelen aan schone Git-commit");
  if (before.checkPr !== after.checkPr) changes.push((after.checkPr ? "+ " : "− ") + "Alle PR-checks groen");
  return [...changes, ...criteriaDiff(before.criteria, after.criteria)];
}

export function released(goal: GoalSummary) {
  return goal.state === "stopped" || ((goal.state === "completed" || goal.state === "verified") && !goal.native);
}

export function goalControls(goal: GoalSummary, writable: boolean, nativeAvailable: boolean) {
  const final = terminal(goal);
  const clearNative = final && !released(goal);
  const mutable = writable && !final && goal.state !== "pending" && goal.state !== "conflict";
  const canControl = mutable && (!goal.native || nativeAvailable);
  const conflict = goal.state === "conflict";
  const draft = goal.state === "draft";
  const pending = goal.state === "pending";
  const stop = writable && !final && (canControl || conflict || pending || draft);
  return {
    mutable,
    start: canControl && draft && !goal.stale && goal.total > 0,
    pause: canControl && goal.state === "active",
    resume:
      canControl &&
      !goal.stale &&
      (goal.state === "paused" || (goal.state === "blocked" && (!goal.native || goal.provider === "codex" || goal.provider === "claude"))),
    verify: writable && !final && !conflict,
    remove: stop || (writable && final),
    deleteHistory: released(goal),
    removeLabel: clearNative
      ? "Native Goal wissen"
      : final
        ? "Historie verwijderen"
        : draft
          ? "Voorstel negeren"
          : conflict
            ? "Lokaal loskoppelen"
            : "Stoppen",
    warning: clearNative
      ? "De geverifieerde Goal bij de provider wissen? De verificatie en lokale historie blijven bewaard."
      : final
        ? "Deze lokale Goal met alle versies en bewijs definitief verwijderen?"
        : conflict
          ? "De Goal lokaal loskoppelen? De agent kan bij de provider actief blijven."
          : draft
            ? "Dit voorstel negeren?"
            : pending
              ? "De wachtende wijziging annuleren en de Goal stoppen? Paseo Goals kan alleen annuleren vóór verzending."
              : goal.native
                ? "Het actieve doel bij de provider wissen? De lokale historie blijft bewaard."
                : "Het bijhouden stoppen? De agent kan blijven doorwerken.",
  };
}
