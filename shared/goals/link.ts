import { z } from "zod";
import { goalSummary, storyKey } from "./model.ts";
import { prGoal } from "./pr.ts";

export const fromC4 = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("prs"), since: z.string().optional() }),
  z.object({ kind: z.literal("story"), id: z.number().int().positive(), criteria: z.boolean() }),
]);
export const fromGoals = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("summary"), since: z.string().optional() }),
  z.object({ kind: z.literal("owner"), agent: z.string().min(1), story: storyKey }),
]);
export const linkedSummary = z.array(goalSummary.extend({ story: storyKey }));
export const linkedPrs = z.object({ goals: z.array(prGoal), problem: z.string().nullable(), epoch: z.string() });
// Only peers providing a cursor receive a conditional response. Older clients still get the v1 payload.
export const summaryDelta = z.object({ version: z.string(), goals: linkedSummary.nullable() });
export const prDelta = z.object({
  version: z.string(),
  epoch: z.string(),
  checks: z.string(),
  plans: z.string(),
  lastPlan: z.object({ previous: z.string(), id: z.number().int().positive() }).nullable(),
  data: z.object({ goals: z.array(prGoal), problem: z.string().nullable() }).nullable(),
});
export const storySnapshot = z.object({
  key: storyKey,
  plan: z
    .object({
      agentId: z.string().nullish(),
      story: storyKey.nullish(),
      ticker: z.string().nullish(),
      tickets: z.array(z.object({ title: z.string(), status: z.string() })),
    })
    .nullable(),
  check: z.object({ url: z.string(), head: z.string(), checks: z.string(), at: z.string().nullable() }).nullable(),
  source: z.object({ revision: z.number().int(), criteria: z.array(z.string().max(4000)).max(50) }).nullable(),
});
