import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { decisionMode, goalMode, verificationMode } from "./goals/model.ts";
export const preferences = defineSettings({
  id: "goals",
  scope: "host",
  version: 1,
  schema: z.object({
    decisionMode: decisionMode.default("independent"),
    stallMinutes: z.union([z.literal(0), z.literal(15), z.literal(30), z.literal(60), z.literal(120)]).optional(),
    verification: verificationMode.default("basic"),
    autoRepair: z.boolean().default(false),
    repairBudget: z.number().int().min(0).max(5).default(2),
    goalMode: goalMode.default("smart"),
  }),
});
export type Preferences = z.output<typeof preferences.schema>;
