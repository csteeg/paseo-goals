import { SettingsCard, SettingsSection, SettingsSelect, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import type { Preferences } from "../../shared/settings.ts";

export const modes = [
  { value: "off", label: "Uit" },
  { value: "monitor", label: "Monitor" },
  { value: "manual", label: "Manual" },
  { value: "suggest", label: "Suggest" },
  { value: "smart", label: "Smart" },
  { value: "always", label: "Always" },
] as const;

const hints = {
  off: "Een lopend doel bij de provider kan actief blijven. Pauzeer het eerst als je wilt stoppen.",
  monitor: "Bekijk de status. De agent krijgt geen extra instructies van Paseo Goals.",
  manual: "Start alleen op jouw uitdrukkelijke verzoek of via de Goal-knop.",
  suggest: "De agent mag een voorstel doen. Jij kiest of het doel start.",
  smart: "Start bij een duidelijke opdracht met toetsbaar resultaat en vervolgwerk. Bij twijfel doet de agent een voorstel.",
  always: "Ook voor korte uitvoerbare opdrachten. Vragen blijven gewone chatberichten.",
};

type SettingsProps = { values: Preferences; save: (patch: Partial<Preferences>) => void };

export function GoalSettings({ values, save }: SettingsProps) {
  const { goalMode, goalStandaloneDisabled } = values;
  return (
    <SettingsSection title="Goals">
      <SettingsCard>
        <SettingsSwitch
          label="Geen andere Goal-plugin beheert mijn gewone chats"
          hint="Controleer dit in Plugins voordat je Paseo Goals laat starten. Bij bevestigen wordt Smart voorgeselecteerd."
          value={goalStandaloneDisabled}
          onValueChange={(checked) =>
            save({
              goalStandaloneDisabled: checked,
              goalMode: checked
                ? goalMode === "off" || goalMode === "monitor"
                  ? "smart"
                  : goalMode
                : goalMode === "off"
                  ? "off"
                  : "monitor",
            })
          }
        />
        <SettingsSelect
          label="Modus op deze host"
          value={goalMode}
          options={goalStandaloneDisabled ? modes : modes.slice(0, 2)}
          hint={hints[goalMode] + " Heropen bestaande sessies om de instructies bij te werken."}
          onValueChange={(mode) => save({ goalMode: mode })}
        />
        <SettingsSelect
          label="Verificatie voor nieuwe doelen"
          value={values.verification}
          options={[
            { value: "off", label: "Uit" },
            { value: "basic", label: "Basic" },
            { value: "independent", label: "Independent" },
            { value: "strict", label: "Strict" },
          ]}
          hint="Basic vereist bevestigd bewijs. Independent laat een aparte Codex-agent de opdracht, criteria, bewijs en code controleren. Dit kost tokens. Strict vraagt daarna je akkoord."
          onValueChange={(verification) => save({ verification })}
        />
        {(values.verification === "strict" || values.verification === "independent") && (
          <>
            <SettingsSwitch
              label="Automatisch herstel na afkeuring"
              value={values.autoRepair}
              onValueChange={(autoRepair) => save({ autoRepair })}
              hint="Alleen voor code met een schone commit. De oorspronkelijke chat krijgt een herstelopdracht. PR-rondes blijven bij C4."
            />
            {values.autoRepair && (
              <SettingsSelect
                label="Maximaal aantal herstelrondes"
                value={String(values.repairBudget)}
                options={["0", "1", "2", "3", "4", "5"].map((value) => ({ value, label: value }))}
                onValueChange={(value) => save({ repairBudget: Number(value) })}
              />
            )}
          </>
        )}
        <SettingsSwitch
          label="C4 koppelen"
          value={values.c4}
          onValueChange={(c4) => save({ c4 })}
          hint="Zet ook de koppeling in C4 aan en kies in beide plugins een actieve modus. Deel alleen samenvattingen van gekoppelde storydoelen. Heropen daarna de storychat."
        />
      </SettingsCard>
    </SettingsSection>
  );
}
