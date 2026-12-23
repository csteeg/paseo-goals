import type { PluginAgentSnapshot } from "@getpaseo/plugin";
import { storySession } from "../../shared/goals/story-session.ts";
import { personalSession } from "../../shared/goals/routing.ts";
import { goalActionLabel, goalCountLabel, goalProgress, goalQuestion, goalStateLabel } from "../../shared/goals/display.ts";
import type { GoalAction, GoalScope, GoalSummary } from "../../shared/goals/model.ts";

export function terminal(goal: GoalSummary) {
  return goal.state === "stopped" || goal.state === "completed" || goal.state === "verified";
}

export const filters = [
  { value: "open", label: "Open" },
  { value: "all", label: "All" },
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

type Session = Pick<PluginAgentSnapshot, "hostId" | "workspaceId" | "background" | "parentAgentId" | "status" | "labels" | "metadata">;

export function sessionKind(agent: Session, hostId: string, workspaceId: string) {
  if (agent.hostId !== hostId || agent.workspaceId !== workspaceId || agent.background || agent.parentAgentId || agent.status === "closed")
    return null;
  if (personalSession(agent.labels, agent.metadata)) return "personal";
  return storySession(agent.labels, agent.metadata) ? "story" : null;
}

export function sessionStatus(goal: GoalSummary, stalled = false) {
  const status = goalStateLabel(goal);
  const question = goalQuestion(goal);
  const action = goalActionLabel(goal);
  const progress = goalProgress(goal);
  const count = progress ? `${progress.confirmed}/${progress.total}` : "";
  const state = goal.state === "completed" && !goal.stale ? "Unverified" : status;
  const steps = !goal.stale && goal.steps ? `${goal.steps.done}/${goal.steps.total} steps` : "";
  const blocked = goal.state === "active" && !goal.stale && !!goal.steps?.blocked;
  const prefix = goal.nativeStart
    ? status
    : question
      ? "Needs input"
      : blocked
        ? "Step blocked"
        : stalled
          ? "No progress"
          : goal.state === "active" && goal.native && count
            ? ""
            : state;
  return {
    label: [prefix, goal.nativeStart ? "" : count].filter(Boolean).join(" · "),
    title: [
      goal.story ? "AB#" + goal.story.id : "Goal",
      goal.title,
      status,
      steps,
      goalCountLabel(goal),
      stalled && "No recent progress",
      action !== status && action,
    ]
      .filter(Boolean)
      .join(" · "),
    action: action !== status ? action : "",
    attention:
      goal.nativeStart === "failed" ||
      stalled ||
      blocked ||
      !!question ||
      goal.stale ||
      ["blocked", "limited", "conflict", "review"].includes(goal.state),
  };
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
    changes.push(((after.requiresCode ?? true) ? "+ " : "− ") + "Tie evidence to a clean Git commit");
  if (before.checkPr !== after.checkPr) changes.push((after.checkPr ? "+ " : "− ") + "All PR checks passing");
  return [...changes, ...criteriaDiff(before.criteria, after.criteria)];
}

export function released(goal: GoalSummary) {
  return goal.state === "stopped" || ((goal.state === "completed" || goal.state === "verified") && !goal.native);
}

export function changeTarget(goal: GoalSummary | null | undefined, kind: GoalAction["kind"]) {
  if (!goal || kind === "create" || kind === "propose" || kind === "mode") return { revision: 0 };
  return { id: goal.id, revision: goal.revision };
}

export function canRevise(goal: GoalSummary) {
  return goal.state === "active" || goal.state === "draft" || goal.state === "review";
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
    start: canControl && (nativeAvailable || !["codex", "claude"].includes(goal.provider)) && draft && !goal.stale && goal.total > 0,
    pause: canControl && goal.state === "active",
    resume:
      canControl &&
      !goal.stale &&
      (goal.state === "paused" || (goal.state === "blocked" && (!goal.native || goal.provider === "codex" || goal.provider === "claude"))),
    verify: writable && !final && !conflict,
    remove: stop || (writable && final),
    deleteHistory: released(goal),
    removeLabel: clearNative
      ? "Clear native goal"
      : final
        ? "Delete history"
        : draft
          ? "Dismiss proposal"
          : conflict
            ? "Unlink locally"
            : "Stop",
    warning: clearNative
      ? "Clear the verified goal at the provider? Verification and local history will be preserved."
      : final
        ? "Permanently delete this local goal, all versions and all evidence?"
        : conflict
          ? "Unlink this goal locally? The agent may keep running at the provider."
          : draft
            ? "Dismiss this proposal?"
            : pending
              ? "Cancel the pending change and stop the goal? Paseo Goals can only cancel a change before it is sent."
              : goal.native
                ? "Clear the active goal at the provider? Local history will be preserved."
                : "Stop tracking this goal? The agent may keep working.",
  };
}
