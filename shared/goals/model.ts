import { z } from "zod";

export const goalMode = z.enum(["off", "monitor", "manual", "suggest", "smart", "always"]);
export type GoalMode = z.infer<typeof goalMode>;
const text = (size: number) => z.string().trim().min(1).max(size);
export const storyKey = z.object({ organization: text(50), project: text(200), id: z.number().int().positive() });
export type StoryKey = z.infer<typeof storyKey>;
export function sameStory(a: StoryKey, b: StoryKey) {
  return a.id === b.id && a.organization.toLowerCase() === b.organization.toLowerCase() && a.project === b.project;
}
export const goalSummary = z.object({
  id: text(200),
  agentId: text(200),
  workspaceId: z.string().nullable(),
  provider: z.string(),
  title: text(160),
  state: z.enum(["draft", "active", "paused", "blocked", "limited", "review", "completed", "verified", "stopped", "pending", "conflict"]),
  confirmed: z.number(),
  total: z.number(),
  updatedAt: z.string(),
  story: storyKey.nullable(),
  step: z.string(),
  question: z.string().nullable(),
  stale: z.boolean(),
  revision: z.number(),
  native: z.boolean(),
  nativeStart: z.enum(["queued", "confirming", "unconfirmed", "failed"]).optional(),
});
export const verificationMode = z.enum(["off", "basic", "independent", "strict"]);
const percent = z.number().int().min(0).max(100).optional();
export const decisionMode = z.enum(["wait", "independent", "recommendation"]);
export type DecisionMode = z.infer<typeof decisionMode>;
const estimateMinutes = z.number().int().min(1).max(10_000).optional();
export const planStep = z.object({
  id: text(64).optional(),
  title: z.string(),
  status: z.string(),
  progress: percent,
  estimateMinutes,
});
export type PlanStep = z.infer<typeof planStep>;
const planItem = z.object({
  id: text(64).optional().describe("Stable step ID. Keep it when reordering or renaming."),
  estimateMinutes: estimateMinutes.describe("Estimated total effort in minutes, not time left. Keep stable across updates."),
  title: text(160),
  status: z.enum(["todo", "doing", "done", "blocked"]),
  progress: percent.describe("Measured percent for a running step. Only done closes a step."),
});
const choices = z.array(text(160)).max(5);
const deliverables = z.object({ summary: text(600), files: z.array(text(260)).max(12) });
export const resultCard = z.object({
  verification: verificationMode,
  approved: z.boolean(),
  report: deliverables.nullable(),
  commit: z.string().nullable(),
});
export type ResultCard = z.infer<typeof resultCard>;
export const liveGoal = goalSummary.extend({
  scopeChange: z.boolean().optional(),
  checking: z.boolean().optional(),
  reported: z.number().int().nonnegative().optional(),
  progressAt: z.string().optional(),
  steps: z
    .object({
      done: z.number(),
      total: z.number(),
      blocked: z.number(),
      partial: z.number(),
      effort: z.object({ total: z.number(), done: z.number(), partial: z.number(), remaining: z.number().optional() }).optional(),
    })
    .optional(),
});
export type GoalSummary = z.infer<typeof liveGoal>;
export const goalScope = z.object({
  title: text(160),
  objective: text(1800),
  constraints: z.string().trim().max(800),
  criteria: z.array(text(800)).max(30),
  checkPr: z.boolean(),
  requiresCode: z.boolean().optional(),
});
export type GoalScope = z.infer<typeof goalScope>;
export const criterion = z.object({
  id: text(80),
  text: text(4000),
  source: z.enum(["story", "user", "ci"]),
  status: z.enum(["open", "reported", "confirmed", "failed", "stale"]),
  note: z.string(),
  at: z.string(),
  head: z.string().nullable(),
});
export type Criterion = z.infer<typeof criterion>;
export const reportedCount = (items: Criterion[]) => items.filter((item) => item.status === "reported").length;
export const goalVersion = z.object({
  at: z.string(),
  actor: z.enum(["agent", "user", "provider"]),
  scope: goalScope,
  reason: z.string(),
  criteria: z.array(criterion),
  revision: z.number(),
});
export const verdict = z.strictObject({ criterionId: text(80), result: z.enum(["pass", "fail", "unknown"]), finding: text(600) });
export const report = z.strictObject({ items: z.array(verdict).min(1).max(81) });
export const audit = z.object({
  token: z.string(),
  fingerprint: z.string(),
  state: z.enum(["running", "passed", "failed", "error", "obsolete"]),
  reviewer: z.string().nullable(),
  at: z.string(),
  approved: z.boolean(),
  items: z.array(verdict),
  message: z.string(),
});
export const goalDetail = goalSummary.extend({
  progressAt: z.string().optional(),
  choices: choices.default([]),
  recommendation: text(160).optional(),
  reversible: z.boolean().optional(),
  timeline: z
    .array(planStep.extend({ key: z.string(), at: z.string(), removed: z.boolean().optional() }))
    .max(120)
    .default([]),
  response: z
    .object({ question: text(300), answer: text(600), delivery: z.enum(["unknown", "sent"]) })
    .nullable()
    .default(null),
  report: deliverables.nullable().default(null),
  verification: verificationMode.default("basic"),
  audit: audit.nullable().default(null),
  repairs: z.number().int().nonnegative().default(0),
  pendingScope: goalScope.nullable(),
  plan: z.array(planStep),
  scope: goalScope,
  original: z.string(),
  criteria: z.array(criterion),
  history: z.array(goalVersion),
  storyRevision: z.number().nullable(),
  incoming: z.array(z.string()).nullable(),
  prUrl: z.string().nullable(),
  head: z.string().nullable(),
  message: z.string(),
  seconds: z.number().nullable(),
});
export type GoalDetail = z.infer<typeof goalDetail>;
export const goalAction = z.discriminatedUnion("kind", [
  z.object({ kind: z.enum(["create", "propose"]), scope: goalScope, original: text(2000) }),
  z.object({ kind: z.literal("revise"), scope: goalScope, reason: text(300) }),
  z.object({
    kind: z.literal("step"),
    step: text(240),
    question: text(300).nullable(),
    recommendation: text(160).optional().describe("An exact match for one of the proposed choices."),
    reversible: z
      .boolean()
      .optional()
      .describe("True only for a safe, reversible local choice within approved scope. Never for permissions or external actions."),
    resolved: z.boolean().optional().describe("Set with question=null only after the user resolved the open question in chat."),
    choices: choices.optional().describe("Up to five distinct answers to the question. Omit for free text."),
    plan: z.array(planItem).max(30).optional().describe("Full current list of execution steps for a personal goal. Omit to keep the plan."),
    report: deliverables.optional().describe("Outcome and workspace-relative file paths. Use an empty files array for text-only work."),
  }),
  z.object({ kind: z.enum(["confirm", "reject", "evidence"]), criterionId: text(80), note: text(600) }),
  z.object({ kind: z.literal("answer"), answer: text(600) }),
  z.object({ kind: z.literal("mode"), mode: goalMode.nullable() }),
  z.object({
    kind: z.enum([
      "start",
      "pause",
      "resume",
      "stop",
      "verify",
      "finish",
      "acceptSource",
      "delete",
      "acceptRevision",
      "dismissRevision",
      "approveVerification",
    ]),
  }),
]);
export type GoalAction = z.infer<typeof goalAction>;
