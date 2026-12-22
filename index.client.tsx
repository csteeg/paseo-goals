import { useSettings, type PluginClientContext, type PluginSurfaceProps, type PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { ScrollView, SidebarRow } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Text, View, Pressable } from "react-native";
import { preferences } from "./shared/settings.ts";
import { GoalSettings } from "./client/goals/settings.tsx";
import { addGoalComposer } from "./client/goals/composer.tsx";
import { useGoals } from "./client/goals/use-goals.ts";
import { GoalPanel } from "./client/goals/detail.tsx";
import { shown } from "./client/goals/view.ts";
import { goalStateLabel, goalCountLabel, goalActionLabel, goalQuestion } from "./shared/goals/display.ts";

function Settings({ theme }: PluginSurfaceProps) {
  const settings = useSettings(preferences);
  if (settings.status !== "ready")
    return (
      <Text style={{ padding: 16, color: theme.colors.foreground }}>
        {settings.status === "loading" ? "Laden…" : "Controleer de opgeslagen instellingen van Paseo Goals."}
      </Text>
    );
  return (
    <ScrollView contentContainerStyle={{ padding: 16 }}>
      <GoalSettings values={settings.values} save={(patch) => void settings.save({ ...settings.values, ...patch }, settings.revision)} />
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
  const items = shown(goals, filter === "all" ? "all" : "open").filter(
    (g) => filter !== "attention" || goalQuestion(g) || g.stale || ["review", "blocked", "conflict", "limited"].includes(g.state),
  );
  const buttons = [
    ["open", "Open"],
    ["attention", "Aandacht nodig"],
    ["all", "Alle"],
  ] as const;
  if (settings.status !== "ready" || settings.values.goalMode === "off")
    return <Text style={{ color: c.foreground, padding: 16 }}>Activeer Goals in de hostinstellingen.</Text>;
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: 18, gap: 16, maxWidth: 850, width: "100%", alignSelf: "center" }}
    >
      {current ? (
        <View style={{ gap: 14 }}>
          <Pressable onPress={() => select(null)} accessibilityRole="button">
            <Text style={{ color: c.accent, paddingVertical: 8 }}>← Alle doelen</Text>
          </Pressable>
          <GoalPanel
            key={current.id}
            agentId={current.agentId}
            id={current.id}
            c={c}
            hostId={host.id}
            close={() => select(null)}
            openAgent={navigation?.openAgent}
          />
        </View>
      ) : (
        <>
          <Text accessibilityRole="header" style={{ fontWeight: "700", fontSize: 24, color: c.foreground }}>
            Goals
          </Text>
          <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
            {buttons.map(([key, label]) => (
              <Pressable
                key={key}
                accessibilityRole="button"
                accessibilityState={{ selected: filter === key }}
                onPress={() => setFilter(key)}
                style={{
                  padding: 10,
                  borderRadius: 18,
                  borderWidth: 1,
                  borderColor: filter === key ? c.accent : c.border,
                  backgroundColor: filter === key ? c.surface2 : c.surface0,
                }}
              >
                <Text style={{ color: c.foreground }}>{label}</Text>
              </Pressable>
            ))}
          </View>
          {!items.length && (
            <Text style={{ color: c.foregroundMuted }}>
              {goals.length
                ? "Geen doelen voor dit filter."
                : settings.values.goalMode === "monitor"
                  ? "Je kijkt mee. Kies een actieve modus in de instellingen van Paseo Goals om doelen te starten."
                  : "Open een gewone chat en kies Goal naast het invoerveld."}
            </Text>
          )}
          {items.map((g) => (
            <Pressable
              key={g.id}
              accessibilityRole="button"
              onPress={() => select(g.id)}
              style={{ gap: 6, padding: 14, borderWidth: 1, borderRadius: 12, borderColor: c.border, backgroundColor: c.surface1 }}
            >
              <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>
                {g.provider} · {new Date(g.updatedAt).toLocaleString("nl-NL")}
              </Text>
              <Text style={{ color: c.foreground, fontSize: 17, fontWeight: "600" }}>{g.title}</Text>
              <Text style={{ color: g.state === "verified" && !g.stale ? c.statusSuccess : c.foreground }}>
                {goalStateLabel(g)} · {goalCountLabel(g)}
              </Text>
              {goalActionLabel(g) !== goalStateLabel(g) && (
                <Text style={{ color: goalQuestion(g) ? c.statusWarning : c.foregroundMuted }}>{goalActionLabel(g)}</Text>
              )}
            </Pressable>
          ))}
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
