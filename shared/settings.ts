import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { decisionMode, goalMode } from "./goals/model.ts";
export const preferences = defineSettings({
  id: "goals",
  scope: "host",
  version: 1,
  schema: z.object({
    decisionMode: decisionMode.default("independent"),
    // Removed modes: Monitor only watched, so it is Off. The others created goals, so they are Smart.
    goalMode: z
      .preprocess(
        (saved) => (saved === "monitor" ? "off" : saved === "manual" || saved === "suggest" || saved === "always" ? "smart" : saved),
        goalMode,
      )
      .default("smart"),
  }),
});
export type Preferences = z.output<typeof preferences.schema>;
