import { useState } from "react";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import type { GoalMode } from "../../shared/goals/model.ts";

type Palette = PluginSurfaceProps["theme"]["colors"];
const choices = [
  { value: "off", label: "Off", detail: "Disable Paseo Goals. Existing native goals can keep running." },
  { value: "monitor", label: "Monitor", detail: "View existing goals only. The agent gets no goal instructions." },
  { value: "manual", label: "Manual", detail: "Create goals yourself or ask for a draft. You decide when to start." },
  { value: "suggest", label: "Suggest", detail: "The agent proposes goals for substantial tasks. You review and start them." },
  {
    value: "smart",
    label: "Smart",
    detail: "The agent starts clear multi-step tasks, including implementing an agreed plan. If unsure, it proposes a goal.",
  },
  {
    value: "always",
    label: "Always",
    detail: "The agent starts even short tasks with a clear outcome. Questions and brainstorming stay in chat.",
  },
] as const;

type Props = { c: Palette; disabled?: boolean } & (
  | { host: GoalMode; value: GoalMode | null; onChange: (value: GoalMode | null) => void }
  | { host?: undefined; value: GoalMode; onChange: (value: GoalMode) => void }
);
export function ModePicker(props: Props) {
  const [open, setOpen] = useState(false);
  const { c, value, host, disabled } = props;
  const current = choices.find((item) => item.value === (value ?? host))!;
  const inherited = choices.find((item) => item.value === host);
  const option = (mode: GoalMode | null, label: string, detail: string) => {
    const selected = value === mode;
    return (
      <Pressable
        key={mode ?? "host"}
        accessibilityRole="radio"
        accessibilityState={{ checked: selected, disabled }}
        disabled={disabled}
        onPress={() => {
          setOpen(false);
          if (selected) return;
          if (props.host) props.onChange(mode);
          else if (mode) props.onChange(mode);
        }}
        style={({ pressed }) => ({
          flexDirection: "row",
          alignItems: "flex-start",
          gap: 10,
          padding: 10,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: selected ? c.accent : c.border,
          backgroundColor: pressed ? c.surface0 : c.surface1,
        })}
      >
        <View
          style={{
            marginTop: 2,
            borderWidth: 1,
            borderColor: selected ? c.accent : c.foregroundMuted,
            width: 16,
            height: 16,
            borderRadius: 8,
            padding: 3,
          }}
        >
          {selected && <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: c.accent }} />}
        </View>
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={{ color: c.foreground, fontSize: 14, fontWeight: "600" }}>{label}</Text>
          <Text style={{ color: c.foregroundMuted, fontSize: 13, lineHeight: 18 }}>{detail}</Text>
        </View>
      </Pressable>
    );
  };
  return (
    <View style={{ gap: 8 }}>
      <Pressable
        accessibilityRole="button"
        disabled={disabled}
        accessibilityState={{ expanded: open, disabled }}
        onPress={() => setOpen(!open)}
        style={{ gap: 6, paddingVertical: 6 }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Text style={{ color: c.foregroundMuted, fontSize: 12, flex: 1 }}>{host ? "Mode for this session" : "Mode on this host"}</Text>
          <Icon name={open ? "ChevronUp" : "ChevronDown"} size={14} color={c.accent} />
          <Text style={{ color: c.accent, fontSize: 13, fontWeight: "600" }}>{open ? "Close" : "Change"}</Text>
        </View>
        {!open && (
          <>
            <Text style={{ color: c.foreground, fontSize: 15, fontWeight: "600" }}>
              {current.label}
              {value === null ? " · Host default" : ""}
            </Text>
            <Text style={{ color: c.foregroundMuted, fontSize: 13, lineHeight: 18 }}>{current.detail}</Text>
          </>
        )}
      </Pressable>
      {open && (
        <>
          {inherited && option(null, "Host default · " + inherited.label, "Follow this host’s current mode and future changes.")}
          {choices.map((item) => option(item.value, item.label, item.detail))}
        </>
      )}
      <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>
        {host ? "Reopen the chat after changing modes." : "Reopen existing chats after changing modes."}
      </Text>
    </View>
  );
}
