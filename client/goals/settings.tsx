import { SettingsCard, SettingsSection, SettingsSelect, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import type { Preferences } from "../../shared/settings.ts";

import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { ModePicker } from "./mode.tsx";

type SettingsProps = { c: PluginSurfaceProps["theme"]["colors"]; values: Preferences; save: (patch: Partial<Preferences>) => void };

export function GoalSettings({ c, values, save }: SettingsProps) {
  const { goalMode } = values;
  return (
    <SettingsSection title="Goals">
      <ModePicker c={c} value={goalMode} onChange={(mode) => save({ goalMode: mode })} />
      <SettingsCard>
        <SettingsSelect
          label="While waiting for an answer"
          value={values.decisionMode ?? "independent"}
          options={[
            { value: "independent", label: "Continue independently" },
            { value: "wait", label: "Wait" },
            { value: "recommendation", label: "Use recommendation" },
          ]}
          hint="Continue independent work, wait for a reply, or allow the recommended option for reversible local choices. Permission requests always require an answer."
          onValueChange={(decisionMode) => save({ decisionMode })}
        />
        <SettingsSelect
          label="Warn when progress stops"
          value={String(values.stallMinutes ?? 30)}
          options={([0, 15, 30, 60, 120] as const).map((n) => ({ value: String(n), label: n ? n + " minutes" : "Off" }))}
          hint="Flag active goals with no new step or evidence. The warning never restarts work."
          onValueChange={(value) => save({ stallMinutes: Number(value) as Preferences["stallMinutes"] })}
        />
        <SettingsSelect
          label="Verification for new goals"
          value={values.verification}
          options={[
            { value: "off", label: "Off" },
            { value: "basic", label: "Basic" },
            { value: "independent", label: "Independent" },
            { value: "strict", label: "Strict" },
          ]}
          hint="Basic requires confirmed evidence. Independent uses a separate Codex agent to check the request, criteria, evidence and code. This uses tokens. Strict also requires your approval."
          onValueChange={(verification) => save({ verification })}
        />
        {(values.verification === "strict" || values.verification === "independent") && (
          <>
            <SettingsSwitch
              label="Automatically fix failed checks"
              value={values.autoRepair}
              onValueChange={(autoRepair) => save({ autoRepair })}
              hint="Only for code with a clean commit. The original chat receives a repair request. C4 manages PR rounds."
            />
            {values.autoRepair && (
              <SettingsSelect
                label="Maximum repair attempts"
                value={String(values.repairBudget)}
                options={["0", "1", "2", "3", "4", "5"].map((value) => ({ value, label: value }))}
                onValueChange={(value) => save({ repairBudget: Number(value) })}
              />
            )}
          </>
        )}
      </SettingsCard>
    </SettingsSection>
  );
}
