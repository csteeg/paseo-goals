import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import type { GoalAction } from "../../shared/goals/model.ts";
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
async function deliveredFile(cwd: string, name: string) {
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

export async function recordStep(g: SavedGoal, action: Extract<GoalAction, { kind: "step" }>, cwd: string) {
  const { step, question, choices = [], plan, report } = action;
  requireGoal((question || !choices.length) && new Set(choices).size === choices.length, "Add distinct choices to an open question.");
  if (plan) {
    requireGoal(!g.story && g.target == null, "Update the story plan using c4_progress.");
    requireGoal(
      plan.every((item) => item.progress == null || item.status === "done" || item.progress < 100),
      "Mark completed steps as done.",
    );
    g.plan = plan;
  }
  if (report) {
    const files = await Promise.all(report.files.map((file) => deliveredFile(cwd, file)));
    g.report = { summary: report.summary, files: [...new Set(files)] };
  }
  if (question !== g.question) g.response = null;
  g.step = step;
  g.question = question;
  g.choices = choices;
}
