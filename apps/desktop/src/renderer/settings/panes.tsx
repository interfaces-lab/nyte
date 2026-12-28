import { Toggle } from "@nyte-ai/ui/toggle";
import { ToggleGroup } from "@nyte-ai/ui/toggle-group";
import type { ReactElement } from "react";
import { usePersisted } from "../lib/persisted.ts";
import { preferences } from "../theme/appearance-store.ts";
import { OptionSelect, SettingsRow } from "./rows.tsx";
import { settingsStyles } from "./settings.stylex.ts";

const PANE_STYLES = [
  { value: "comfortable", label: "Comfortable", icon: "canvas-grid" },
  { value: "compact", label: "Compact", icon: "split-right" },
] as const;

const PANE_HEADERS = [
  { value: "always", label: "Always show" },
  { value: "hover", label: "Show on hover" },
] as const;

/** The rows that pick how panes are drawn and when a chat pane shows its header. */
export function PaneRows(): ReactElement {
  const style = usePersisted(preferences.paneStyle);
  const header = usePersisted(preferences.paneHeader);

  return (
    <>
      <SettingsRow title="Pane Style">
        <ToggleGroup
          aria-label="Pane style"
          value={[style]}
          onValueChange={(values) => {
            const picked = PANE_STYLES.find((option) => option.value === values.at(-1));

            if (picked !== undefined) preferences.paneStyle.set(picked.value);
          }}
        >
          {PANE_STYLES.map((option) => (
            <Toggle key={option.value} value={option.value} size="sm" icon={option.icon}>
              {option.label}
            </Toggle>
          ))}
        </ToggleGroup>
      </SettingsRow>
      <SettingsRow title="Pane Header">
        <OptionSelect
          label="Pane header"
          options={PANE_HEADERS}
          value={header}
          xstyle={settingsStyles.valueField}
          onValueChange={(next) => preferences.paneHeader.set(next)}
        />
      </SettingsRow>
    </>
  );
}
