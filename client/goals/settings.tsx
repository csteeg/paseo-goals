import { SettingsCard, SettingsSection, SettingsSelect } from "@getpaseo/plugin/client/ui";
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
      </SettingsCard>
    </SettingsSection>
  );
}
