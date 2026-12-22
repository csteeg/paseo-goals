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
  linked,
}: { linked: boolean; changed: boolean; before?: GoalScope; cancel: () => void; native: boolean } & Controls) {
  const [scope, setScope] = useState(before ?? initial);
  const [reason, setReason] = useState("");
  const change = (patch: Partial<GoalScope>) => setScope({ ...scope, ...patch });
  const parsed = goalScope.safeParse(scope);
  const diff = before ? scopeDiff(before, parsed.success ? parsed.data : scope) : [];
  const save = async () => {
    if (changed || !parsed.success) return;
    const updated = before
      ? await submit({ kind: "revise", scope: parsed.data, reason: reason.trim() })
      : await submit({ kind: "create", scope: parsed.data, original: parsed.data.objective });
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
        {before ? "Goal bijsturen" : "Nieuwe Goal"}
      </Text>
      <Field c={c} label="Titel" value={scope.title} set={(title) => change({ title })} max={160} />
      <Field c={c} label="Gewenst resultaat" value={scope.objective} set={(objective) => change({ objective })} max={1800} multi />
      <Field
        c={c}
        label="Randvoorwaarden (optioneel)"
        value={scope.constraints}
        set={(constraints) => change({ constraints })}
        max={800}
        multi
      />
      <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>Voeg toetsbare criteria toe. Laat gevoelige gegevens weg.</Text>
      {scope.criteria.map((criterion, i) => (
        <View key={i} style={{ gap: 4 }}>
          <Field
            c={c}
            label={"Criterium " + (i + 1)}
            value={criterion}
            set={(text) => change({ criteria: scope.criteria.map((value, index) => (index === i ? text : value)) })}
            max={800}
            multi
          />
          <View style={row}>
            <Action
              c={c}
              label={"Criterium " + (i + 1) + " weglaten"}
              onPress={() => change({ criteria: scope.criteria.filter((_, index) => index !== i) })}
            />
          </View>
        </View>
      ))}
      {scope.criteria.length < 30 && (
        <Action c={c} label="Criterium toevoegen" onPress={() => change({ criteria: [...scope.criteria, ""] })} />
      )}

      {linked && check("checkPr", "Alle controles van de gekoppelde PR moeten slagen")}
      {check("requiresCode", "Bewijs koppelen aan schone Git-commit")}
      <Text style={{ color: c.foregroundMuted, fontSize: 12 }}>Zet de koppeling alleen uit voor resultaten zonder codewijzigingen.</Text>
      {before && (
        <>
          <Field c={c} label="Aanleiding voor de wijziging" value={reason} set={setReason} max={300} />
          {!!diff.length && (
            <Text selectable style={{ color: c.foreground }}>
              {diff.join("\n")}
            </Text>
          )}
        </>
      )}
      {!parsed.success && <Text style={{ color: c.foregroundMuted }}>Vul een titel, resultaat en alle toegevoegde criteria in.</Text>}
      {!before && (
        <Text style={{ color: c.foregroundMuted }}>
          {native ? "Starten kan de agent direct aan het werk zetten." : "Alleen bijhouden. Paseo Goals start geen uitvoeringslus."}
        </Text>
      )}
      <View style={row}>
        <Action
          c={c}
          primary
          label={before ? "Wijzigingen opslaan" : native ? "Goal starten" : "Goal vastleggen"}
          onPress={() => void save()}
          disabled={changed || busy || !parsed.success || (!!before && (!reason.trim() || !diff.length))}
        />
        <Action c={c} label="Annuleren" onPress={cancel} disabled={busy} />
      </View>
    </View>
  );
}
