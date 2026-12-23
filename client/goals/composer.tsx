import {
  useAgent,
  useSettings,
  type PluginClientContext,
  type PluginComposerPillItemProps,
  type PluginComposerPillPopoverProps,
} from "@getpaseo/plugin/client";
import { ComposerPill, ScrollView } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import { preferences } from "../../shared/settings.ts";
import { GoalPanel } from "./detail.tsx";
import { ProgressBar } from "./progress.tsx";
import { sessionFeed } from "./session-feed.ts";
import { Result, useStalled } from "./activity.tsx";
import type { ComponentType } from "react";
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

type FooterProps = Pick<PluginComposerPillItemProps, "host" | "agentId" | "theme">;
type FooterApi = { addChatFooterItem?: (item: { id: string; Component: ComponentType<FooterProps> }) => () => void };

export function addGoalComposer(client: PluginClientContext) {
  const useSession = sessionFeed(client);

  function SessionGoal({
    host,
    agentId,
    theme,
    layout,
    openPopover,
    story,
    minutes,
  }: PluginComposerPillItemProps & { story: boolean; minutes?: number }) {
    const { goals, c4Available } = useSession(host.id, agentId);
    const stalled = useStalled(goals, minutes);
    if (story && !c4Available) return null;
    const goal = forAgent(goals, agentId);
    const open = () => openPopover(Content);
    if (!goal) return <ComposerPill icon="Target" label="Goal" title="Paseo Goal" onPress={open} />;

    const c = theme.colors;
    const { label, title, action, attention } = sessionStatus(goal, stalled.has(goal.id));
    // Paseo caps the native pill at 160 px. Give the objective its own space beside the counter.
    return (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <ComposerPill icon={attention ? "CircleAlert" : "Target"} label={label} title={title} onPress={open} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={title}
          onPress={open}
          style={{ minWidth: 80, maxWidth: layout.compact ? 168 : 340, paddingVertical: 4, paddingHorizontal: 2, gap: 3 }}
        >
          <Text numberOfLines={1} style={{ color: c.foreground, fontWeight: "600", fontSize: 13 }}>
            {goal.story && !layout.compact && <Text style={{ color: c.foregroundMuted }}>AB#{goal.story.id} · </Text>}
            {goal.title}
            {!!goal.steps && !goal.stale && (
              <Text style={{ color: c.foregroundMuted }}>
                {" "}
                · {goal.steps.done}/{goal.steps.total} steps
              </Text>
            )}
            {!!action && !layout.compact && (
              <Text style={{ color: attention ? c.statusWarning : c.foregroundMuted, fontWeight: "400" }}> · {action}</Text>
            )}
          </Text>
          <ProgressBar goal={goal} c={c} />
        </Pressable>
      </View>
    );
  }

  function GoalComposer(props: PluginComposerPillItemProps) {
    const settings = useSettings(preferences);
    const kind = useAgent(props.agentId, (agent) => sessionKind(agent, props.host.id, props.workspaceId));
    if (!kind || settings.status !== "ready" || settings.values.goalMode === "off") return null;
    return <SessionGoal {...props} story={kind === "story"} minutes={settings.values.stallMinutes} />;
  }

  function Footer({ host, agentId, theme }: FooterProps) {
    const settings = useSettings(preferences);
    const kind = useAgent(agentId, (a) => sessionKind(a, host.id, a.workspaceId));
    if (!kind || settings.status !== "ready" || settings.values.goalMode === "off") return null;
    return <SessionResult host={host} agentId={agentId} theme={theme} story={kind === "story"} />;
  }
  function SessionResult({ host, agentId, theme, story }: FooterProps & { story: boolean }) {
    const { goals, result, c4Available } = useSession(host.id, agentId);
    const goal = forAgent(goals, agentId);
    if (!goal || !result || (story && !c4Available)) return null;
    return <Result goal={goal} result={result} c={theme.colors} />;
  }
  const remove = client.addComposerPillItem({ id: "paseo-goals", title: "Paseo Goal", Component: GoalComposer });
  const footer = (client as PluginClientContext & FooterApi).addChatFooterItem?.({ id: "paseo-goal-result", Component: Footer });
  return () => {
    footer?.();
    remove();
  };
}
