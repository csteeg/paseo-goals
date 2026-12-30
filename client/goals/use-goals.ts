import { useSubscription } from "@getpaseo/plugin/client";
import { useState } from "react";
import { goalsWatch } from "../../shared/rpc/goals.ts";
import type { GoalSummary } from "../../shared/goals/model.ts";
type Feed = { suggestion?: "waiting" | "empty" | "uncertain"; goals: GoalSummary[] };
const empty: Feed = { goals: [] };
export function useGoalFeed(hostId: string, agentId?: string): Feed {
  const [data, set] = useState<(Feed & { host: string; agentId?: string }) | null>(null);
  useSubscription(goalsWatch, agentId ? { agentId } : {}, ({ goals, suggestion }) => set({ host: hostId, agentId, goals, suggestion }));
  return data?.host === hostId && data.agentId === agentId ? data : empty;
}
export function useGoals(hostId: string): GoalSummary[] {
  return useGoalFeed(hostId).goals;
}
