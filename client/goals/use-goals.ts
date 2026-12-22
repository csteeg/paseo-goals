import { useSubscription } from "@getpaseo/plugin/client";
import { useState } from "react";
import { goalsWatch } from "../../shared/rpc/goals.ts";
import type { GoalSummary } from "../../shared/goals/model.ts";
const input = {};
const empty: GoalSummary[] = [];
export function useGoals(hostId: string): GoalSummary[] {
  const [data, set] = useState<{ host: string; goals: GoalSummary[] } | null>(null);
  if (data && data.host !== hostId) set(null);
  useSubscription(goalsWatch, input, ({ goals }) => set({ host: hostId, goals }));
  return data?.host === hostId ? data.goals : empty;
}
