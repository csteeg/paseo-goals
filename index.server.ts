import type { PluginServerContext } from "@getpaseo/plugin/server";
import { registerGoals } from "./server/goals/integration.ts";
import { preferences } from "./shared/settings.ts";
import { dataPath, singleWriter } from "./server/system.ts";
import { eligible } from "./server/goals/policy.ts";
import { c4Sources, linkC4 } from "./server/goals/bridge.ts";

export default function activate(server: PluginServerContext) {
  const settings = server.registerSettings(preferences);
  const folder = dataPath();
  const lock = singleWriter(folder);
  const enabled = async () => {
    const s = await settings.read();
    return (
      s.status === "ready" &&
      s.values.c4 &&
      s.values.goalStandaloneDisabled &&
      s.values.goalMode !== "off" &&
      s.values.goalMode !== "monitor" &&
      (await lock.owned())
    );
  };
  const module = registerGoals(server, {
    sources: c4Sources(enabled),
    folder,
    owned: lock.owned,
    async settings() {
      const snapshot = await settings.read();
      return snapshot.status === "ready" ? snapshot.values : { goalMode: "off", goalStandaloneDisabled: false };
    },
  });
  const link = linkC4(server, module.goals, enabled, module.refresh);
  const unsubscribe = settings.subscribe(() => {
    link.reset();
    module.goals.changedSettings();
  });
  server.addHook("agent.open.before", async ({ request }, { paseo }) => {
    module.useHost(paseo);
    if (request.background || request.purpose === "history" || !eligible(request.labels, request.metadata)) return;
    const goal = await module.opening(request, await lock.owned());
    if (!goal) return;
    return { ...request, appendSystemPrompt: [...(request.appendSystemPrompt ?? []), goal.prompt], tools: [...request.tools, goal.tool] };
  });
  server.addHook("agent.create.after", async ({ agent }) => module.goals.remember(agent.id, !!agent.parentAgentId));
  server.addHook("agent.turn.before", async ({ agent }) => module.goals.remember(agent.id, !!agent.parentAgentId));
  server.addHook("agent.turn.after", async ({ agent, outcome }, { paseo }) => {
    if (!agent.background && !agent.parentAgentId) module.ended(paseo, agent.id, outcome.kind === "completed");
  });
  server.addHook("agent.archive.after", async ({ agent }) => module.close(agent.id));
  return () => {
    unsubscribe();
    link.stop();
    module.stop();
    lock.close();
  };
}
