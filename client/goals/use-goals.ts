import { useSubscription } from "@getpaseo/plugin/client";
import { useState } from "react";
import { goalsWatch } from "../../shared/rpc/goals.ts";
import type { GoalSummary } from "../../shared/goals/model.ts";
const input = {};
const empty = { goals: [] as GoalSummary[], c4Available: false };
export function useGoalFeed(hostId: string) {
  const [data, set] = useState<{ host: string; goals: GoalSummary[]; c4Available: boolean } | null>(null);
  if (data && data.host !== hostId) set(null);
  useSubscription(goalsWatch, input, ({ goals, c4Available = false }) => set({ host: hostId, goals, c4Available }));
  return data?.host === hostId ? data : empty;
}
export function useGoals(hostId: string): GoalSummary[] {
  return useGoalFeed(hostId).goals;
}
