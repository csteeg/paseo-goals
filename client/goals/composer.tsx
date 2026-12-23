import {
  useAgent,
  useSettings,
  type PluginClientContext,
  type PluginComposerPillItemProps,
  type PluginComposerPillPopoverProps,
} from "@getpaseo/plugin/client";
import { ComposerPill, Icon, ScrollView, type PluginIconProps } from "@getpaseo/plugin/client/ui";
import { preferences } from "../../shared/settings.ts";
import { GoalPanel } from "./detail.tsx";
import { sessionFeed } from "./session-feed.ts";
import { Result, useStalled } from "./activity.tsx";
import { useMemo, type ComponentType } from "react";
import { Text, View } from "react-native";
import { actionPoint, forAgent, sessionKind, sessionStatus } from "./view.ts";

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
    const kind = goal && actionPoint(goal, stalled.has(goal.id))?.kind;
    const verified = goal?.state === "verified" && !goal.stale;
    const c = theme.colors;
    const icon = useMemo(() => {
      if (kind === "question" || kind === "blocked") {
        return function ActionBadge({ size }: PluginIconProps) {
          const diameter = Math.max(16, size);
          return (
            <View
              style={{
                width: diameter,
                height: diameter,
                borderRadius: diameter / 2,
                backgroundColor: c.statusDanger,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text
                allowFontScaling={false}
                style={{
                  color: "#fff",
                  fontWeight: "800",
                  fontSize: diameter * 0.8,
                  lineHeight: diameter,
                  textAlign: "center",
                  includeFontPadding: false,
                }}
              >
                {kind === "question" ? "?" : "!"}
              </Text>
            </View>
          );
        };
      }
      if (!verified && kind !== "stalled" && kind !== "review") return "Flag";
      return function ProgressIcon({ size }: PluginIconProps) {
        return (
          <Icon
            size={size}
            name={verified ? "CircleCheck" : kind === "stalled" ? "Clock" : "ClipboardCheck"}
            color={verified ? c.statusSuccess : kind === "stalled" ? c.statusWarning : c.accent}
          />
        );
      };
    }, [kind, verified, c.statusDanger, c.statusSuccess, c.statusWarning, c.accent]);
    if (story && !c4Available) return null;
    const { label, title } = goal ? sessionStatus(goal, stalled.has(goal.id)) : { label: "+", title: "Set a goal" };
    return <ComposerPill icon={icon} label={label} title={title} onPress={() => openPopover(Content)} />;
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
