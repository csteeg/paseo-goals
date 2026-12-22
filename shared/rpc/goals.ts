import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";
import { goalSummary, goalDetail, goalAction, goalMode } from "../goals/model.ts";
const agentId = z.string().min(1).max(200);
const goalRequest = z.object({ agentId, id: z.string().min(1).max(200).optional() });
export const goalResponse = z.object({
  goal: goalDetail.nullable(),
  mode: goalMode,
  override: goalMode.nullable().optional(),
  message: z.string(),
  writable: z.boolean(),
  nativeAvailable: z.boolean(),
  linked: z.boolean().optional(),
});
export type GoalResponse = z.infer<typeof goalResponse>;
export const goalRead = defineRpc({ name: "goals.read", input: goalRequest, output: goalResponse });
export const goalChange = defineRpc({
  name: "goals.change",
  input: goalRequest.extend({ revision: z.number().int().nonnegative(), requestId: z.string().min(1).max(100), action: goalAction }),
  output: goalResponse,
});
export const goalsWatch = defineSubscription({
  name: "goals.watch",
  input: z.object({}),
  event: z.object({ goals: z.array(goalSummary), c4Available: z.boolean().optional() }),
});
