import { defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const prTemplates = {
  readiness: {
    title: "PR Readiness",
    criteria: [
      "Current, published PR",
      "Review on the current commit",
      "Enough approvals",
      "CI passed",
      "No conflicts",
      "No unresolved discussions",
      "No running or unconfirmed fix",
    ],
  },
  review: { title: "Review", criteria: ["Review recorded for this commit"] },
  autofix: { title: "Autofix", criteria: ["Round completed", "Trigger rechecked"] },
} as const;

export const prGoal = z.object({
  id: z.string(),
  template: z.enum(["readiness", "review", "autofix"]),
  parentId: z.string().nullable(),
  url: z.string(),
  head: z.string(),
  roundId: z.string().nullable(),
  state: z.enum(["waiting", "running", "verified", "blocked", "superseded", "closed"]),
  reason: z.string(),
  updatedAt: z.string(),
  attempts: z.array(
    z.object({
      agentId: z.string().nullable(),
      sessionId: z.string().nullable(),
      startedAt: z.string(),
      status: z.enum(["starting", "running", "completed", "failed", "blocked"]),
    }),
  ),
  criteria: z.array(z.object({ label: z.string(), met: z.boolean() })),
  usage: z.object({ reviews: z.number(), fixes: z.number(), repeats: z.number() }).nullable(),
});
export type PrGoal = z.output<typeof prGoal>;
export const prGoalsWatch = defineSubscription({
  name: "goals.pr.watch",
  input: z.object({}),
  event: z.object({ goals: z.array(prGoal), problem: z.string().nullable() }),
});
