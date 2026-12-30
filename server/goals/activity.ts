import { lstat } from "node:fs/promises";
import { join } from "node:path";
import type { DecisionMode, GoalAction } from "../../shared/goals/model.ts";
import { requireGoal, type SavedGoal } from "./state.ts";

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

export function clearQuestion(g: SavedGoal) {
  g.question = null;
  g.choices = [];
  delete g.recommendation;
  delete g.reversible;
}

type StepAction = Extract<GoalAction, { kind: "step" }>;
export async function recordStep(g: SavedGoal, action: StepAction, cwd: string, mode: DecisionMode = "independent") {
  const { step, question, choices = [], report } = action;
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
  requireGoal(!(g.question && !action.resolved && mode === "wait" && report), "Wait for the user's answer.");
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
