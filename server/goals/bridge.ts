import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { z } from "zod";
import { fromGoals, linkedPrs, linkedSummary, storySnapshot, prDelta } from "../../shared/goals/link.ts";
import { sameStory } from "../../shared/goals/model.ts";
import { prGoalsWatch, type PrGoal } from "../../shared/goals/pr.ts";
import { query, maintain } from "./channel.ts";
import type { GoalSources } from "./ports.ts";
import type { Goals } from "./service.ts";

export function c4Sources(enabled: () => Promise<boolean>, call = query): GoalSources {
  const rows = new Map<number, z.infer<typeof storySnapshot>>();
  async function load(id: number, criteria: boolean) {
    try {
      if (!(await enabled())) throw Error();
      const row = storySnapshot.parse(await call("c4", { kind: "story", id, criteria }));
      if (row.key.id !== id || !(await enabled())) throw Error();
      rows.set(id, row);
      return row;
    } catch {
      rows.delete(id);
      return null;
    }
  }
  return {
    prepare: async (id) => !!(await load(id, false)),
    resolve: (id) => (id === null ? null : (rows.get(id)?.key ?? null)),
    plan: (id) => rows.get(id)?.plan,
    story: async (key) => {
      const row = await load(key.id, true);
      if (!row?.source || !sameStory(key, row.key)) throw Error();
      return row.source;
    },
    checks: (key, url) => {
      const row = key && rows.get(key.id);
      return row && key && sameStory(row.key, key) && row.check && (!url || url === row.check.url) ? row.check : null;
    },
  };
}
export function linkC4(
  server: PluginServerContext,
  goals: Goals,
  enabled: () => Promise<boolean>,
  refresh: (story: boolean) => void,
  setAvailable: (available: boolean) => void,
) {
  let version = crypto.randomUUID();
  let since = "",
    checks = "",
    plans = "";
  let epoch = "",
    state: { goals: PrGoal[]; problem: string | null } = { goals: [], problem: null };
  const listeners = new Set<() => void>();
  function publish(next: typeof state) {
    if (JSON.stringify(next) === JSON.stringify(state)) return;
    state = next;
    for (const listener of listeners) listener();
  }
  server.handle(prGoalsWatch, (_input, { signal, push }) => {
    const update = () => {
      if (!signal.aborted) void push(state).catch(() => {});
    };
    listeners.add(update);
    signal.addEventListener("abort", () => listeners.delete(update), { once: true });
    update();
  });
  const channel = maintain(
    "goals",
    enabled,
    async (raw) => {
      const input = fromGoals.parse(raw);
      await goals.init();
      if (input.kind === "summary") {
        if (input.since === version) return { version, goals: null };
        const rows = linkedSummary.parse(goals.summaries().filter((g) => g.story));
        return input.since === undefined ? rows : { version, goals: rows };
      }
      return goals.planOwner(input.story.id, input.agent, input.story);
    },
    async () => {
      try {
        const result = await query("c4", { kind: "prs", since });
        const next = typeof result === "object" && result && "version" in result ? prDelta.parse(result) : null;
        const legacy = next ? null : linkedPrs.parse(result);
        if (!(await enabled())) return;
        const current = next?.epoch ?? legacy!.epoch;
        if (epoch !== current) {
          epoch = current;
          setAvailable(true);
          refresh(true);
        } else if (next && checks !== next.checks) refresh(false);
        if (next && plans && plans !== next.plans) {
          // A missed or batched event may cover multiple plans. In that case reload active plans once.
          await goals.updatePlans(next.lastPlan?.previous === plans ? next.lastPlan.id : undefined);
        }
        checks = next?.checks ?? "";
        plans = next?.plans ?? "";
        since = next?.version ?? "";
        const data = next?.data ?? legacy;
        if (data) publish({ goals: data.goals, problem: data.problem });
        if (legacy) return "legacy" as const;
      } catch {
        if (epoch) {
          epoch = since = checks = plans = "";
          setAvailable(false);
          refresh(true);
          publish({ goals: [], problem: "C4 disconnected. Paseo Goals will try to reconnect." });
        }
      }
    },
  );
  const unsubscribe = goals.listen((story) => {
    if (!story) return;
    version = crypto.randomUUID();
    channel.signal();
  });
  return {
    stop() {
      unsubscribe();
      channel.stop();
    },
    reset() {
      epoch = since = checks = plans = "";
      channel.wake();
      setAvailable(false);
      publish({ goals: [], problem: null });
    },
  };
}
