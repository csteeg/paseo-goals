import { Icon, TextInput } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
type Palette = PluginSurfaceProps["theme"]["colors"];
import type { GoalAction } from "../../shared/goals/model.ts";

export type Controls = { c: Palette; busy: boolean; submit: (action: GoalAction) => Promise<boolean> };

export function Action({
  c,
  label,
  icon,
  onPress,
  disabled,
  danger = false,
  primary = false,
}: {
  c: Palette;
  label: string;
  /** Lucide icon name. */
  icon: string;
  onPress: () => void;
  disabled?: boolean;
  danger?: boolean;
  primary?: boolean;
}) {
  const color = danger ? c.statusDanger : primary ? c.accentForeground : c.foreground;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        opacity: disabled ? 0.45 : pressed ? 0.7 : 1,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: danger ? c.statusDanger : primary ? c.accent : c.border,
        minHeight: 38,
        paddingHorizontal: 12,
        paddingVertical: 8,
        backgroundColor: primary ? c.accent : c.surface1,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
      })}
    >
      <Icon name={icon} size={14} color={color} />
      <Text style={{ fontWeight: "600", color, fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
}

export function Field({
  c,
  label,
  value,
  set,
  max,
  multi = false,
}: {
  c: Palette;
  label: string;
  value: string;
  set: (text: string) => void;
  max: number;
  multi?: boolean;
}) {
  return (
    <View style={{ gap: 4 }}>
      <Text style={{ fontSize: 13, fontWeight: "500", color: c.foreground }}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={set}
        accessibilityLabel={label}
        multiline={multi}
        maxLength={max}
        style={{
          padding: 9,
          minHeight: multi ? 76 : 40,
          textAlignVertical: multi ? "top" : "center",
          borderRadius: 8,
          borderWidth: 1,
          borderColor: c.border,
          color: c.foreground,
          backgroundColor: c.surface0,
          fontSize: 14,
        }}
      />
    </View>
  );
}

export const row = { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 } as const;
