import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { goalScope, type GoalScope } from "../../shared/goals/model.ts";
import { Action, Field, row, type Controls } from "./controls.tsx";
import { scopeDiff } from "./view.ts";

const initial: GoalScope = { title: "", objective: "", constraints: "", checkPr: false, criteria: [], requiresCode: true };

export function GoalEditor({
  c,
  busy,
  submit,
  before,
  changed,
  cancel,
  native,
  nativeRequired,
  canQueue,
  linked,
}: {
  linked: boolean;
  changed: boolean;
  before?: GoalScope;
  cancel: () => void;
  native: boolean;
  nativeRequired?: boolean;
  canQueue?: boolean;
} & Controls) {
  const propose = !native && nativeRequired;
  const [scope, setScope] = useState(before ?? initial);
  const [reason, setReason] = useState("");
  const change = (patch: Partial<GoalScope>) => setScope({ ...scope, ...patch });
  const parsed = goalScope.safeParse(scope);
  const diff = before ? scopeDiff(before, parsed.success ? parsed.data : scope) : [];
  const save = async (draft: boolean) => {
    if (changed || !parsed.success) return;
    const updated = before
      ? await submit({ kind: "revise", scope: parsed.data, reason: reason.trim() })
      : await submit({ kind: draft ? "propose" : "create", scope: parsed.data, original: parsed.data.objective });
    if (updated) cancel();
  };
  const check = (key: "checkPr" | "requiresCode", label: string) => {
    const checked = scope[key] ?? true;
    return (
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked }}
        onPress={() => change({ [key]: !checked })}
        style={{ paddingVertical: 6 }}
      >
        <Text style={{ color: c.foreground }}>
          {checked ? "☑" : "☐"} {label}
        </Text>
      </Pressable>
    );
  };
  return (
    <View style={{ gap: 10 }}>
      <Text accessibilityRole="header" style={{ color: c.foreground, fontSize: 16, fontWeight: "700" }}>
        {before ? "Revise goal" : "New goal"}
      </Text>
      <Field c={c} label="Title" value={scope.title} set={(title) => change({ title })} max={160} />
      <Field c={c} label="Desired outcome" value={scope.objective} set={(objective) => change({ objective })} max={1800} multi />
      <Field
        c={c}
        label="Constraints (optional)"
        value={scope.constraints}
        set={(constraints) => change({ constraints })}
        max={800}
        multi
      />
      <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>Add testable criteria. Leave out sensitive information.</Text>
      {scope.criteria.map((criterion, i) => (
        <View key={i} style={{ gap: 4 }}>
          <Field
            c={c}
            label={"Criterion " + (i + 1)}
            value={criterion}
            set={(text) => change({ criteria: scope.criteria.map((value, index) => (index === i ? text : value)) })}
            max={800}
            multi
          />
          <View style={row}>
            <Action
              c={c}
              label={"Remove criterion " + (i + 1)}
              icon="Trash2"
              onPress={() => change({ criteria: scope.criteria.filter((_, index) => index !== i) })}
            />
          </View>
        </View>
      ))}
      {scope.criteria.length < 30 && (
        <Action c={c} label="Add criterion" icon="Plus" onPress={() => change({ criteria: [...scope.criteria, ""] })} />
      )}

      {linked && check("checkPr", "Require all checks on the linked PR to pass")}
      {check("requiresCode", "Tie evidence to a clean Git commit")}
      <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>Turn this off only for tasks that do not change code.</Text>
      {before && (
        <>
          <Field c={c} label="Reason for the change" value={reason} set={setReason} max={300} />
          {!!diff.length && (
            <Text selectable style={{ color: c.foreground }}>
              {diff.join("\n")}
            </Text>
          )}
        </>
      )}
      {!parsed.success && <Text style={{ color: c.foregroundMuted }}>Enter a title, an outcome and text for each criterion.</Text>}
      {!before && (
        <Text style={{ color: c.foregroundMuted }}>
          {canQueue
            ? "Paseo can start this goal automatically once the chat is idle and the provider confirms there is no other goal."
            : propose
              ? "Native status unavailable. Save a proposal and refresh before starting."
              : native
                ? "Starting this goal may start the agent immediately."
                : "Tracking only. Paseo Goals will not start an execution loop."}
        </Text>
      )}
      <View style={row}>
        <Action
          c={c}
          primary
          icon={before || (propose && !canQueue) ? "Save" : canQueue || native ? "Play" : "Target"}
          label={before ? "Save changes" : canQueue ? "Start when idle" : propose ? "Save proposal" : native ? "Start goal" : "Track goal"}
          onPress={() => void save(!!propose && !canQueue)}
          disabled={changed || busy || !parsed.success || (!!before && (!reason.trim() || !diff.length))}
        />
        {!before && canQueue && (
          <Action c={c} label="Save proposal" icon="Save" onPress={() => void save(true)} disabled={busy || !parsed.success} />
        )}
        <Action c={c} label="Cancel" icon="Undo2" onPress={cancel} disabled={busy} />
      </View>
    </View>
  );
}
