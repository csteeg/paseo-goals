import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import { stepKey } from "../../shared/goals/activity.ts";
import type { DecisionMode, GoalAction, PlanStep } from "../../shared/goals/model.ts";
import { requireGoal, type SavedGoal } from "./state.ts";

export function progressTime(previous: SavedGoal | undefined, g: SavedGoal, now: string) {
  if (
    !previous ||
    g.state !== previous.state ||
    g.step !== previous.step ||
    g.question !== previous.question ||
    g.stale !== previous.stale ||
    !same(g.plan, previous.plan) ||
    !same(g.report, previous.report) ||
    !same(g.scope, previous.scope) ||
    g.criteria.length !== previous.criteria.length ||
    g.criteria.some((c, i) => {
      const old = previous.criteria[i]!;
      return c.id !== old.id || c.status !== old.status || c.note !== old.note;
    })
  )
    return now;
  return previous.progressAt ?? previous.updatedAt;
}

// Only check metadata for explicit reports. Never open a file or follow a symlink.
export async function deliveredFile(cwd: string, name: string) {
  const parts = name.replaceAll("\\", "/").split("/");
  requireGoal(
    !!cwd && parts.every((p) => p && p !== "." && p !== ".." && !/[:\x00-\x1f]/.test(p) && !/[. ]$/.test(p)),
    "Use workspace-relative file paths.",
  );
  let path = cwd;
  for (const [i, part] of parts.entries()) {
    path = join(path, part);
    const stat = await lstat(path).catch(() => null);
    requireGoal(
      stat && !stat.isSymbolicLink() && (i === parts.length - 1 ? stat.isFile() : stat.isDirectory()),
      "List only existing workspace files outside symlinks.",
    );
  }
  return parts.join("/");
}

export function recordPlan(g: SavedGoal, plan: PlanStep[], at: string) {
  const prior = new Map(g.plan.map((item, i) => [stepKey(g.plan, i), item]));
  for (const [i, item] of plan.entries()) {
    const key = stepKey(plan, i);
    if (!same(prior.get(key), item)) g.timeline.push({ ...item, key, at });
    prior.delete(key);
  }
  for (const [key, item] of prior) g.timeline.push({ ...item, key, at, removed: true });
  g.timeline = g.timeline.slice(-120);
  g.plan = plan;
}

export function clearQuestion(g: SavedGoal) {
  g.question = null;
  g.choices = [];
  delete g.recommendation;
  delete g.reversible;
}

export async function recordStep(
  g: SavedGoal,
  action: Extract<GoalAction, { kind: "step" }>,
  cwd: string,
  mode: DecisionMode = "independent",
) {
  const { step, question, choices = [], plan, report } = action;
  requireGoal((question || !choices.length) && new Set(choices).size === choices.length, "Add distinct choices to an open question.");
  const newQuestion = question !== g.question;
  // A progress update is not an answer. Preserve a decision until an explicit resolution.
  requireGoal(
    !(g.response?.delivery === "unknown" && newQuestion && question),
    "Check the original chat before replacing a question with uncertain delivery.",
  );
  const keep =
    !!g.question &&
    !action.resolved &&
    (!question || (!newQuestion && !action.choices && !action.recommendation && action.reversible == null));
  requireGoal(!action.resolved || (!question && !!g.question), "Resolve only an existing question.");
  requireGoal(!action.recommendation || choices.includes(action.recommendation), "Recommend one of the proposed choices.");
  requireGoal(!action.reversible || !!action.recommendation, "A reversible choice needs a recommendation.");
  requireGoal(!(g.question && !action.resolved && mode === "wait" && (plan || report)), "Wait for the user's answer.");
  if (plan) {
    const ids = plan.flatMap((item) => (item.id ? [item.id] : []));
    requireGoal(new Set(ids).size === ids.length, "Use a different ID for each step.");
    requireGoal(!g.story && g.target == null, "Update the story plan using c4_progress.");
    requireGoal(
      plan.every((item) => item.progress == null || item.status === "done" || item.progress < 100),
      "Mark completed steps as done.",
    );
    recordPlan(g, plan, new Date().toISOString());
  }
  if (report) {
    const files = await Promise.all(report.files.map((file) => deliveredFile(cwd, file)));
    g.report = { summary: report.summary, files: [...new Set(files)] };
  }
  g.step = step;
  if (keep) return;
  if (newQuestion) g.response = null;
  clearQuestion(g);
  if (question) {
    g.question = question;
    g.choices = choices;
    if (action.recommendation) g.recommendation = action.recommendation;
    if (action.reversible) g.reversible = true;
  }
}
