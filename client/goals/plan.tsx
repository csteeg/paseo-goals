import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import type { GoalDetail, PlanStep } from "../../shared/goals/model.ts";
import { countSteps, stepKey } from "../../shared/goals/activity.ts";
import { StepProgress } from "./activity.tsx";

const labels: Record<string, string> = { todo: "To do", doing: "In progress", done: "Done", blocked: "Blocked" };
function summary(step: PlanStep) {
  return [
    labels[step.status] ?? step.status,
    (step.status === "doing" || step.status === "blocked") && step.progress != null && step.progress + "%",
    step.estimateMinutes && step.estimateMinutes + " min est.",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function Plan({ goal, c, showTime }: { goal: GoalDetail; c: PluginSurfaceProps["theme"]["colors"]; showTime: boolean }) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const steps = countSteps(goal.plan);
  const timeline = goal.timeline ?? [];
  if (goal.stale || (!steps && !timeline.length)) return null;
  const rows = goal.plan.map((item, i) => ({ item, key: stepKey(goal.plan, i) }));
  const current = new Set(rows.map((row) => row.key));
  const removed = new Set(timeline.filter((event) => event.removed && !current.has(event.key)).map((event) => event.key));
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ color: c.foreground, fontWeight: "600" }}>Execution plan</Text>
      {steps && <StepProgress c={c} steps={steps} showTime={showTime} />}
      {rows.map(({ item, key }) => {
        const history = timeline.filter((event) => event.key === key).reverse();
        const open = expanded === key;
        return (
          <View key={key} style={{ gap: 4 }}>
            <Pressable
              disabled={!history.length}
              accessibilityRole={history.length ? "button" : undefined}
              accessibilityState={{ expanded: open }}
              onPress={() => setExpanded(open ? null : key)}
              style={{ gap: 4, paddingVertical: 5 }}
            >
              <Text style={{ color: c.foreground, fontWeight: "500" }}>{item.title}</Text>
              <Text style={{ fontSize: 12, color: item.status === "blocked" ? c.statusDanger : c.foregroundMuted }}>
                {summary(item)}
                {history.length ? "  ·  " + (open ? "Hide timeline" : "Timeline (" + history.length + ")") : ""}
              </Text>
            </Pressable>
            {open && (
              <View style={{ paddingLeft: 10, borderLeftWidth: 2, borderColor: c.border, gap: 6 }}>
                {history.map((event, i) => (
                  <Text key={i} style={{ color: c.foregroundMuted, fontSize: 12 }}>
                    {new Date(event.at).toLocaleString("en-GB")} · {event.title !== item.title ? event.title + " · " : ""}
                    {event.removed ? "Removed" : summary(event)}
                  </Text>
                ))}
              </View>
            )}
          </View>
        );
      })}
      {removed.size > 0 && (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: expanded === "removed" }}
          onPress={() => setExpanded(expanded === "removed" ? null : "removed")}
        >
          <Text style={{ color: c.foregroundMuted }}>Removed steps ({removed.size})</Text>
          {expanded === "removed" &&
            timeline
              .filter((item) => removed.has(item.key))
              .reverse()
              .map((item, i) => (
                <Text key={i} style={{ color: c.foregroundMuted }}>
                  {new Date(item.at).toLocaleString("en-GB")} · {item.title} · {item.removed ? "Removed" : summary(item)}
                </Text>
              ))}
        </Pressable>
      )}
    </View>
  );
}
