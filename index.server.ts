import type { PluginServerContext } from "@getpaseo/plugin/server";
import { registerGoals } from "./server/goals/integration.ts";
import { preferences } from "./shared/settings.ts";
import { dataPath, singleWriter } from "./server/system.ts";
import { personalSession } from "./shared/goals/routing.ts";

export default function activate(server: PluginServerContext) {
  const settings = server.registerSettings(preferences);
  const folder = dataPath();
  const lock = singleWriter(folder);
  const module = registerGoals(server, {
    folder,
    owned: lock.owned,
    async settings() {
      const snapshot = await settings.read();
      return snapshot.status === "ready" ? snapshot.values : { goalMode: "off", goalStandaloneDisabled: false };
    },
  });
  const unsubscribe = settings.subscribe(() => module.goals.changedSettings());
  server.addHook("agent.open.before", async ({ request }) => {
    if (request.background || request.purpose === "history" || !personalSession(request.labels, request.metadata)) return;
    const goal = await module.opening(request, await lock.owned());
    if (!goal) return;
    return { ...request, appendSystemPrompt: [...(request.appendSystemPrompt ?? []), goal.prompt], tools: [...request.tools, goal.tool] };
  });
  server.addHook("agent.create.after", async ({ agent }) => module.goals.remember(agent.id, !!agent.parentAgentId));
  server.addHook("agent.turn.before", async ({ agent }) => module.goals.remember(agent.id, !!agent.parentAgentId));
  server.addHook("agent.turn.after", async ({ agent, outcome }, { paseo }) => {
    if (!agent.background && !agent.parentAgentId && personalSession({}, agent.metadata))
      module.ended(paseo, agent.id, outcome.kind === "completed");
  });
  server.addHook("agent.archive.after", async ({ agent }) => module.close(agent.id));
  return () => {
    unsubscribe();
    module.stop();
    lock.close();
  };
}
