import { useSubscription } from "@getpaseo/plugin/client";
import { useState } from "react";
import { goalsWatch } from "../../shared/rpc/goals.ts";
import type { GoalDetail, GoalSummary } from "../../shared/goals/model.ts";
type Feed = { goals: GoalSummary[]; plan?: GoalDetail["plan"] };
const empty: Feed = { goals: [] };
export function useGoalFeed(hostId: string, agentId?: string): Feed {
  const [data, set] = useState<(Feed & { host: string; agentId?: string }) | null>(null);
  useSubscription(goalsWatch, agentId ? { agentId, includePlan: true } : {}, ({ goals, plan }) =>
    set({ host: hostId, agentId, goals, plan }),
  );
  return data?.host === hostId && data.agentId === agentId ? data : empty;
}
export function useGoals(hostId: string): GoalSummary[] {
  return useGoalFeed(hostId).goals;
}
