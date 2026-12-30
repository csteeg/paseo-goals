import {
  useAgent,
  useSettings,
  type PluginClientContext,
  type PluginComposerPillItemProps,
  type PluginComposerPillPopoverProps,
} from "@getpaseo/plugin/client";
import { ComposerPill, Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { preferences } from "../../shared/settings.ts";
import { GoalPanel } from "./detail.tsx";
import { sessionFeed } from "./session-feed.ts";
import { useStalled } from "./activity.tsx";
import { useMemo } from "react";
import { ringColor, ringMark, ringSvg } from "./ring.ts";
import { forAgent, sessionKind, sessionStatus } from "./view.ts";

function Content(props: PluginComposerPillPopoverProps) {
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

export function addGoalComposer(client: PluginClientContext) {
  const useSession = sessionFeed(client);

  function SessionGoal({
    theme,
    host,
    agentId,
    openPopover,
    story,
    minutes,
  }: PluginComposerPillItemProps & { story: boolean; minutes?: number }) {
    const { goals, c4Available } = useSession(host.id, agentId);
    const stalled = useStalled(goals, minutes);
    const goal = forAgent(goals, agentId);
    const late = !!goal && stalled.has(goal.id);
    const { percent, title } = sessionStatus(goal, late);
    const mark = ringMark(goal, late);
    const color = ringColor(mark, theme.colors);
    const icon = useMemo(() => {
      const vector = { svg: ringSvg(mark, percent) };
      return function ProgressRing() {
        return <Icon size={16} color={color} icon={vector} />;
      };
    }, [mark, percent, color]);
    if (story && !c4Available) return null;
    return <ComposerPill icon={icon} label={percent === null ? "" : percent + "%"} title={title} onPress={() => openPopover(Content)} />;
  }

  function GoalComposer(props: PluginComposerPillItemProps) {
    const settings = useSettings(preferences);
    const kind = useAgent(props.agentId, (agent) => sessionKind(agent, props.host.id, props.workspaceId));
    if (!kind || settings.status !== "ready" || settings.values.goalMode === "off") return null;
    return <SessionGoal {...props} story={kind === "story"} minutes={settings.values.stallMinutes} />;
  }

  return client.addComposerPillItem({ id: "paseo-goals", title: "Paseo Goal", Component: GoalComposer });
}
