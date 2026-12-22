import type { PluginAgentSnapshot } from "@getpaseo/plugin";
import {
  useAgents,
  useComposer,
  useSettings,
  type PluginClientContext,
  type PluginButtonRegistration,
  type PluginButtonContentProps,
  type PluginComposerItemProps,
} from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef } from "react";
import { storySession } from "../../shared/goals/story-session.ts";
import { personalSession } from "../../shared/goals/routing.ts";
import { preferences } from "../../shared/settings.ts";

import { GoalPanel } from "./detail.tsx";
import { useGoals } from "./use-goals.ts";
import { goalQuestion } from "../../shared/goals/display.ts";
import { forAgent, pill } from "./view.ts";

const eligible = (linked: boolean) => ({
  where: (agent: PluginAgentSnapshot) =>
    !agent.background &&
    !agent.parentAgentId &&
    agent.status !== "closed" &&
    (personalSession(agent.labels, agent.metadata) || (linked && storySession(agent.labels, agent.metadata))),
  groupBy: (agent: PluginAgentSnapshot) => agent.workspaceId,
});

function Content(props: PluginButtonContentProps) {
  if (props.context !== "agent") return null;
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      style={{ maxHeight: props.layout.compact ? 500 : 540, ...(!props.layout.compact && { width: 360 }) }}
      contentContainerStyle={{ padding: 14 }}
    >
      <GoalPanel
        key={props.host.id + props.agentId}
        hostId={props.host.id}
        c={props.theme.colors}
        agentId={props.agentId}
        close={props.close}
      />
    </ScrollView>
  );
}

/** Bind only to a mounted chat composer. Drafts have no agent identity yet. */
function Binding({ host, client }: PluginComposerItemProps & { client: PluginClientContext }) {
  const composer = useComposer();
  const settings = useSettings(preferences);
  const groups = useAgents(eligible(settings.status === "ready" && settings.values.c4));
  const goals = useGoals(host.id);
  const registration = useRef<PluginButtonRegistration | null>(null);
  const known = useRef<string | null>(null);
  const matches = (id: string) => client.composers({ agentId: id }).includes(composer);
  const cached =
    known.current && matches(known.current) && groups.some((g) => g.items.some((a) => a.hostId === host.id && a.id === known.current))
      ? known.current
      : null;
  const group = groups.find((g) => g.items.some((item) => item.hostId === host.id && (cached ? item.id === cached : matches(item.id))));
  const agentId = cached ?? group?.items.find((item) => item.hostId === host.id && matches(item.id))?.id;
  const workspaceId = group?.key;
  const goal = agentId ? forAgent(goals, agentId) : undefined;
  const label = pill(goal);
  useEffect(() => {
    if (!agentId || !workspaceId) return;
    known.current = agentId;
    const button = client.addComposerPill({
      id: "paseo-goal-" + agentId,
      workspaceId,
      agentId,
      button: { title: "Paseo Goal", icon: "Target", behavior: { kind: "popover", Content } },
    });
    registration.current = button;
    return () => {
      button.remove();
      registration.current = null;
      known.current = null;
    };
  }, [agentId, workspaceId]);
  useEffect(() => {
    registration.current?.update({ label, title: goal ? goalQuestion(goal) || goal.title : "Paseo Goal" });
  }, [agentId, workspaceId, label, goal?.question, goal?.title, goal?.state, goal?.stale]);
  return null;
}
export function addGoalComposer(client: PluginClientContext) {
  function GoalComposer(props: PluginComposerItemProps) {
    const settings = useSettings(preferences);
    const composer = useComposer();
    if (composer.context !== "agent" || settings.status !== "ready" || settings.values.goalMode === "off") return null;
    return <Binding {...props} client={client} />;
  }
  return client.addComposerItem({ id: "paseo-goals", Component: GoalComposer });
}
