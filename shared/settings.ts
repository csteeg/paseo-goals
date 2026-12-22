import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { goalMode, verificationMode } from "./goals/model.ts";
export const preferences = defineSettings({
  id: "goals",
  scope: "host",
  version: 1,
  schema: z.object({
    verification: verificationMode.default("basic"),
    autoRepair: z.boolean().default(false),
    repairBudget: z.number().int().min(0).max(5).default(2),
    c4: z.boolean().default(false),
    goalMode: goalMode.default("monitor"),
    goalStandaloneDisabled: z.boolean().default(false),
  }),
});
export type Preferences = z.output<typeof preferences.schema>;
