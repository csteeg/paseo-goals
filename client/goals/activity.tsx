import { useEffect, useState } from "react";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Text, View } from "react-native";
import { attention } from "../../shared/goals/activity.ts";
import type { DecisionMode, GoalSummary, GoalDetail, ResultCard } from "../../shared/goals/model.ts";
import { goalCountLabel, goalQuestion, stepPercent } from "../../shared/goals/display.ts";
import { ReportedFiles } from "./files.tsx";
import { Action, Field, row, type Controls } from "./controls.tsx";

type Palette = PluginSurfaceProps["theme"]["colors"];

// One local wake-up at the earliest deadline. No repeated RPC or provider reads.
export function useStalled(goals: readonly GoalSummary[], minutes = 30) {
  const [tick, wake] = useState(0);
  const { stalled, next } = attention(goals, minutes, Date.now());
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => wake((n) => n + 1), Math.max(1, Math.min(next - Date.now(), 2147483647)));
    return () => clearTimeout(timer);
  }, [next, tick]);
  return stalled;
}

export function Question({
  goal,
  c,
  busy,
  submit,
  writable,
  mode,
}: { mode: DecisionMode; goal: GoalDetail; writable: boolean } & Controls) {
  const [answer, set] = useState("");
  const question = goalQuestion(goal);
  if (!question) return null;
  const canAnswer =
    writable &&
    !goal.incoming &&
    !goal.pendingScope &&
    (goal.state === "active" || goal.state === "blocked" || (goal.native && goal.state === "review"));
  const send = (value: string) => void submit({ kind: "answer", answer: value.trim() });
  return (
    <View style={{ gap: 8, padding: 12, borderRadius: 10, borderWidth: 1, borderColor: c.border }}>
      <Text style={{ color: c.statusDanger, fontSize: 12, fontWeight: "700" }}>Needs input</Text>
      <Text selectable style={{ color: c.foreground, fontWeight: "600" }}>
        {question}
      </Text>
      {goal.recommendation && <Text style={{ color: c.accent }}>Recommended · {goal.recommendation}</Text>}
      <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>
        {goal.state === "review"
          ? "The provider finished with an open question."
          : mode === "wait"
            ? "The agent should wait for your reply."
            : mode === "recommendation" && goal.reversible && goal.recommendation
              ? "The agent may use the recommended option for reversible local work."
              : "The agent can continue independent work."}
      </Text>
      {goal.response?.delivery === "unknown" ? (
        <Text style={{ color: c.statusWarning }}>Delivery uncertain. Check the original chat before replying there.</Text>
      ) : (
        canAnswer && (
          <>
            {!!goal.choices.length && (
              <>
                <Text style={{ color: c.foregroundMuted }}>Select an answer to send it to this session.</Text>
                <View style={row}>
                  {goal.choices.map((value) => (
                    <Action
                      key={value}
                      c={c}
                      label={value}
                      icon="MessageSquare"
                      primary={goal.recommendation === value}
                      disabled={busy}
                      onPress={() => send(value)}
                    />
                  ))}
                </View>
              </>
            )}
            <Field c={c} label="Your answer" value={answer} set={set} max={600} multi />
            <View style={row}>
              <Action c={c} label="Send answer" icon="Send" primary disabled={busy || !answer.trim()} onPress={() => send(answer)} />
            </View>
          </>
        )
      )}
    </View>
  );
}

export function Result({ goal, result, c, onOpened }: { onOpened?: () => void; goal: GoalSummary; result: ResultCard; c: Palette }) {
  if (goal.stale || !["completed", "verified"].includes(goal.state)) return null;
  const verified = goal.state === "verified";
  const unchecked = verified && goal.confirmed < goal.total;
  return (
    <View style={{ gap: 6, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface1 }}>
      <Text accessibilityRole="header" style={{ color: verified ? c.statusSuccess : c.foreground, fontWeight: "600" }}>
        {unchecked ? "Goal done" : verified ? "Goal verified" : "Completed without verification"}
      </Text>
      <Text selectable style={{ color: c.foreground, fontWeight: "600" }}>
        {goal.title}
      </Text>
      <Text style={{ color: c.foregroundMuted }}>
        {goalCountLabel(goal)} · Verification {result.verification}
        {result.approved ? " · Approved" : ""}
      </Text>
      {unchecked && <Text style={{ color: c.foregroundMuted }}>Closed on the agent’s evidence. You have not checked it yourself.</Text>}
      {!!result.report && (
        <Text selectable style={{ color: c.foreground }}>
          {result.report.summary}
        </Text>
      )}
      {result.report && <ReportedFiles goal={goal} files={result.report.files} c={c} onOpened={onOpened} />}
      {result.commit && (
        <Text selectable style={{ color: c.foregroundMuted }}>
          Commit {result.commit.slice(0, 12)}
        </Text>
      )}
    </View>
  );
}

export function StepProgress({ steps, c, showTime }: { showTime: boolean; steps: NonNullable<GoalSummary["steps"]>; c: Palette }) {
  const { total, done, blocked } = steps;
  const effort = steps.effort ?? steps;
  const left = showTime && steps.effort?.remaining;
  const percent = stepPercent(steps);
  if (percent === null) return null;
  return (
    <View style={{ gap: 4 }}>
      <Text style={{ color: blocked ? c.statusDanger : c.foregroundMuted }}>
        {percent}% · {done}/{total} steps done{steps.effort ? " · Weighted" : ""}
        {blocked ? " · " + blocked + " blocked" : ""}
      </Text>
      {!!left && (
        <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>
          About {left < 60 ? left + " min" : Math.floor(left / 60) + " h" + (left % 60 ? " " + (left % 60) + " min" : "")} of work left
        </Text>
      )}
      <View
        accessibilityRole="progressbar"
        accessibilityLabel="Execution steps"
        accessibilityValue={{ min: 0, max: 100, now: percent }}
        style={{ height: 4, borderRadius: 2, overflow: "hidden", backgroundColor: c.border, flexDirection: "row" }}
      >
        <View style={{ height: 4, width: `${(effort.done / effort.total) * 100}%`, backgroundColor: c.accent }} />
        {effort.partial > 0 && (
          <View style={{ height: 4, width: `${(effort.partial / effort.total) * 100}%`, backgroundColor: c.accent, opacity: 0.4 }} />
        )}
      </View>
    </View>
  );
}
