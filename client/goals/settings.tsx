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
      </SettingsCard>
    </SettingsSection>
  );
}
