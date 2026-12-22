import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { goalMode } from "./goals/model.ts";
export const preferences = defineSettings({
  id: "goals",
  scope: "host",
  version: 1,
  schema: z.object({ goalMode: goalMode.default("monitor"), goalStandaloneDisabled: z.boolean().default(false) }),
});
export type Preferences = z.output<typeof preferences.schema>;
