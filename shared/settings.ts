import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { decisionMode, goalMode } from "./goals/model.ts";
export const preferences = defineSettings({
  id: "goals",
  scope: "host",
  version: 1,
  schema: z.object({
    decisionMode: decisionMode.default("independent"),
    stallMinutes: z.union([z.literal(0), z.literal(15), z.literal(30), z.literal(60), z.literal(120)]).optional(),
    goalMode: goalMode.default("smart"),
  }),
});
export type Preferences = z.output<typeof preferences.schema>;
