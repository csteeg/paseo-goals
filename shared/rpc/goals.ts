import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";
import { liveGoal, resultCard, goalDetail, goalAction, goalMode } from "../goals/model.ts";
const agentId = z.string().min(1).max(200);
const goalRequest = z.object({ agentId, id: z.string().min(1).max(200).optional() });
export const goalResponse = z.object({
  goal: goalDetail.nullable(),
  mode: goalMode,
  override: goalMode.nullable().optional(),
  message: z.string(),
  writable: z.boolean(),
  nativeAvailable: z.boolean(),
  nativeCanQueue: z.boolean().optional(),
  nativeRequired: z.boolean().optional(),
  linked: z.boolean().optional(),
});
export type GoalResponse = z.infer<typeof goalResponse>;
export const goalFile = defineRpc({
  name: "goals.file",
  input: z.object({ agentId, id: agentId, name: z.string().min(1).max(260) }),
  output: z.object({ workspaceId: z.string(), path: z.string() }),
});
export const goalRead = defineRpc({ name: "goals.read", input: goalRequest, output: goalResponse });
export const goalChange = defineRpc({
  name: "goals.change",
  input: goalRequest.extend({ revision: z.number().int().nonnegative(), requestId: z.string().min(1).max(100), action: goalAction }),
  output: goalResponse,
});
export const goalsWatch = defineSubscription({
  name: "goals.watch",
  input: z.object({ agentId: agentId.optional(), includePlan: z.boolean().optional() }),
  event: z.object({
    goals: z.array(liveGoal),
    result: resultCard.optional(),
    plan: goalDetail.shape.plan.optional(),
    suggestion: z.enum(["waiting", "empty", "uncertain"]).optional(),
    c4Available: z.boolean().optional(),
  }),
});
