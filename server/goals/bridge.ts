import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { z } from "zod";
import { fromGoals, linkedPrs, linkedSummary, storySnapshot } from "../../shared/goals/link.ts";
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
  const stop = maintain(
    "goals",
    enabled,
    async (raw) => {
      const input = fromGoals.parse(raw);
      await goals.init();
      if (input.kind === "summary") return linkedSummary.parse(goals.summaries().filter((g) => g.story));
      return goals.planOwner(input.story.id, input.agent, input.story);
    },
    async () => {
      try {
        const next = linkedPrs.parse(await query("c4", { kind: "prs" }));
        if (!(await enabled())) return;
        if (epoch !== next.epoch) {
          epoch = next.epoch;
          setAvailable(true);
          refresh(true);
        }
        publish({ goals: next.goals, problem: next.problem });
      } catch {
        if (epoch) {
          epoch = "";
          setAvailable(false);
          refresh(true);
          publish({ goals: [], problem: "Verbinding met C4 verbroken. Paseo Goals probeert opnieuw te verbinden." });
        }
      }
    },
  );
  return {
    stop,
    reset() {
      epoch = "";
      setAvailable(false);
      publish({ goals: [], problem: null });
    },
  };
}
