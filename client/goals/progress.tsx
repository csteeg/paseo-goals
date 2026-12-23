import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Text, View } from "react-native";
import { goalCountLabel, goalProgress, goalStateLabel } from "../../shared/goals/display.ts";
import type { GoalSummary } from "../../shared/goals/model.ts";

type Props = { c: PluginSurfaceProps["theme"]["colors"]; goal: GoalSummary };

function ProgressBar({ c, goal }: Props) {
  const progress = goalProgress(goal);
  if (!progress) return null;
  const { confirmed, reported, total } = progress;
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel="Acceptance criteria"
      accessibilityValue={{ min: 0, max: total, now: confirmed, text: goalCountLabel(goal) }}
      style={{ height: 4, borderRadius: 2, overflow: "hidden", backgroundColor: c.border, flexDirection: "row" }}
    >
      <View style={{ width: `${(confirmed / total) * 100}%`, backgroundColor: goal.state === "verified" ? c.statusSuccess : c.accent }} />
      {reported > 0 && <View style={{ width: `${(reported / total) * 100}%`, backgroundColor: c.accent, opacity: 0.4 }} />}
    </View>
  );
}

export function GoalProgress({ c, goal }: Props) {
  return (
    <View style={{ gap: 5 }}>
      <Text
        style={{
          color: goal.stale
            ? c.foregroundMuted
            : goal.state === "verified"
              ? c.statusSuccess
              : goal.state === "blocked" || goal.state === "limited" || goal.nativeStart === "failed"
                ? c.statusDanger
                : c.foreground,
        }}
      >
        {[goalStateLabel(goal), goalCountLabel(goal)].filter(Boolean).join(" · ")}
      </Text>
      <ProgressBar c={c} goal={goal} />
    </View>
  );
}
