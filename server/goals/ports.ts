import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import type { GoalMode, StoryKey } from "../../shared/goals/model.ts";

export type Host = PluginHandlerContext["paseo"];
export type Preferences = {
  goalMode: GoalMode;
  goalStandaloneDisabled: boolean;
  verification?: "off" | "basic" | "independent" | "strict";
  autoRepair?: boolean;
  repairBudget?: number;
};
export type StorySource = { revision: number; criteria: string[] };
export type CheckResult = { url: string; head: string; checks: string; at: string | null };
/** A host integration can supply verified work item data and read-only build information.
 * No tracker credentials, platform clients or network access are required by the engine. */
export interface GoalSources {
  prepare?(id: number): Promise<boolean>;
  resolve(id: number | null): StoryKey | null;
  story(key: StoryKey): Promise<StorySource>;
  checks(key: StoryKey | null, url: string | null): CheckResult | null;
  plan(id: number):
    | {
        agentId?: string | null;
        story?: StoryKey | null;
        ticker?: string | null;
        tickets: ReadonlyArray<{ title: string; status: string }>;
      }
    | null
    | undefined;
}
