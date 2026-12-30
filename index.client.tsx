import { useSettings, type PluginClientContext, type PluginSurfaceProps, type PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { Icon, ScrollView, SidebarRow } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Text, View, Pressable } from "react-native";
import { preferences } from "./shared/settings.ts";
import { GoalSettings } from "./client/goals/settings.tsx";
import { addGoalComposer } from "./client/goals/composer.tsx";
import { useGoals } from "./client/goals/use-goals.ts";
import { GoalPanel } from "./client/goals/detail.tsx";
import { ringColor, ringMark, ringSvg } from "./client/goals/ring.ts";
import { boardActions, sessionPercent, shown } from "./client/goals/view.ts";
import { GoalProgress } from "./client/goals/progress.tsx";
import { goalStateLabel, goalActionLabel, goalQuestion } from "./shared/goals/display.ts";

function Settings({ theme }: PluginSurfaceProps) {
  const settings = useSettings(preferences);
  if (settings.status !== "ready")
    return (
      <Text style={{ padding: 16, color: theme.colors.foreground }}>
        {settings.status === "loading" ? "Loading…" : "Check the saved Paseo Goals settings."}
      </Text>
    );
  return (
    <ScrollView contentContainerStyle={{ padding: 16 }}>
      <GoalSettings
        c={theme.colors}
        values={settings.values}
        save={(patch) => void settings.save({ ...settings.values, ...patch }, settings.revision)}
      />
    </ScrollView>
  );
}
function Link({ currentScreen, openScreen }: PluginSidebarItemProps) {
  const s = useSettings(preferences);
  if (s.status !== "ready" || s.values.goalMode === "off") return null;
  return (
    <SidebarRow
      label="Goals"
      icon="Target"
      active={currentScreen?.screenId === "goals"}
      onPress={() => openScreen({ screenId: "goals" })}
    />
  );
}
function List({ host, theme, navigation }: PluginSurfaceProps) {
  const c = theme.colors;
  const settings = useSettings(preferences);
  const goals = useGoals(host.id);
  const [selected, select] = useState<string | null>(null);
  const [filter, setFilter] = useState<"open" | "attention" | "all">("open");
  const current = goals.find((g) => g.id === selected);
  const actions = boardActions(goals);
  const items = shown(goals, filter === "all" ? "all" : "open").filter((g) => filter !== "attention" || actions.has(g.id));
  const questions = [...actions.values()].filter((a) => a.kind === "question").length;
  const blockers = [...actions.values()].filter((a) => a.kind === "blocked").length;
  const buttons = [
    ["open", "Open", "CircleDot"],
    ["attention", "Needs attention (" + actions.size + ")", "Bell"],
    ["all", "All", "List"],
  ] as const;
  if (settings.status !== "ready" || settings.values.goalMode === "off")
    return <Text style={{ color: c.foreground, padding: 16 }}>Enable Goals in the host settings.</Text>;
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: 18, gap: 16, maxWidth: 850, width: "100%", alignSelf: "center" }}
    >
      {current ? (
        <View style={{ gap: 14 }}>
          <Pressable
            onPress={() => select(null)}
            accessibilityRole="button"
            style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 8 }}
          >
            <Icon name="ArrowLeft" size={14} color={c.accent} />
            <Text style={{ color: c.accent }}>All goals</Text>
          </Pressable>
          <GoalPanel
            key={current.id}
            agentId={current.agentId}
            id={current.id}
            c={c}
            hostId={host.id}
            close={() => select(null)}
            openAgent={navigation?.openAgent}
            openWorkspace={navigation?.openWorkspace}
          />
        </View>
      ) : (
        <>
          <Text accessibilityRole="header" style={{ fontWeight: "700", fontSize: 24, color: c.foreground }}>
            Goals
          </Text>
          <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
            {buttons.map(([key, label, icon]) => (
              <Pressable
                key={key}
                accessibilityRole="button"
                accessibilityState={{ selected: filter === key }}
                onPress={() => setFilter(key)}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  padding: 10,
                  borderRadius: 18,
                  borderWidth: 1,
                  borderColor: filter === key ? c.accent : c.border,
                  backgroundColor: filter === key ? c.surface2 : c.surface0,
                }}
              >
                <Icon name={icon} size={14} color={c.foreground} />
                <Text style={{ color: c.foreground }}>{label}</Text>
              </Pressable>
            ))}
          </View>
          {(questions > 0 || blockers > 0) && (
            <Pressable
              accessibilityRole="button"
              onPress={() => setFilter("attention")}
              style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 4 }}
            >
              <Text style={{ color: c.statusDanger, fontWeight: "700" }}>
                {[questions > 0 && questions + " " + (questions === 1 ? "question" : "questions"), blockers > 0 && blockers + " blocked"]
                  .filter(Boolean)
                  .join("  ·  ")}
              </Text>
              <Text style={{ color: c.foregroundMuted }}>View actions →</Text>
            </Pressable>
          )}
          {!items.length && (
            <Text style={{ color: c.foregroundMuted }}>
              {goals.length ? "No goals match this filter." : "Open a regular chat and select the ring next to the message box."}
            </Text>
          )}
          {items.map((g) => {
            const point = actions.get(g.id);
            const mark = ringMark(g);
            return (
              <Pressable
                key={g.id}
                accessibilityRole="button"
                onPress={() => select(g.id)}
                style={{ gap: 6, padding: 14, borderWidth: 1, borderRadius: 12, borderColor: c.border, backgroundColor: c.surface1 }}
              >
                <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>
                  {g.provider} · {new Date(g.updatedAt).toLocaleString("en-GB")}
                </Text>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 9 }}>
                  <Icon size={26} color={ringColor(mark, c)} icon={{ svg: ringSvg(mark, sessionPercent(g)) }} />
                  <Text style={{ color: c.foreground, fontSize: 17, fontWeight: "600", flex: 1 }}>{g.title}</Text>
                </View>
                {point && point.label !== goalStateLabel(g) && point.kind !== "status" && (
                  <Text style={{ color: point.kind === "review" ? c.accent : c.statusDanger, fontWeight: "600" }}>{point.label}</Text>
                )}
                <GoalProgress c={c} goal={g} />
                {goalActionLabel(g) !== goalStateLabel(g) && (
                  <Text style={{ color: goalQuestion(g) ? c.foreground : c.foregroundMuted }}>{goalActionLabel(g)}</Text>
                )}
              </Pressable>
            );
          })}
        </>
      )}
    </ScrollView>
  );
}
export default function activate(client: PluginClientContext) {
  const items = [
    addGoalComposer(client),
    client.addSettingsScreen({ id: "settings", title: "Paseo Goals", icon: "Target", Component: Settings }),
    client.addSidebarHeaderItem({ id: "goals", title: "Goals", Component: Link }),
    client.addScreen({ id: "goals", title: "Goals", Component: (props) => <List key={props.host.id} {...props} /> }),
  ];
  return () => items.forEach((remove) => remove());
}
