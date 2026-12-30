import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { decisionMode, goalMode } from "./goals/model.ts";
export const preferences = defineSettings({
  id: "goals",
  scope: "host",
  version: 1,
  schema: z.object({
    decisionMode: decisionMode.default("independent"),
    goalMode: goalMode.default("smart"),
  }),
});
export type Preferences = z.output<typeof preferences.schema>;
