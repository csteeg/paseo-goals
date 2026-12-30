import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import type { DecisionMode, GoalMode } from "../../shared/goals/model.ts";

export type Host = PluginHandlerContext["paseo"];
export type Preferences = {
  goalMode: GoalMode;
  decisionMode?: DecisionMode;
};
