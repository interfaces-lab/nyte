import type { ReactElement } from "react";
import { confirmations } from "../lib/confirmations.ts";
import { editorSettings } from "../lib/editor-settings.ts";
import { usePersisted } from "../lib/persisted.ts";
import { OptionSelect, SettingsRow, SettingsSection, SwitchRow } from "./rows.tsx";
import { settingsStyles } from "./settings.stylex.ts";

const DELAYS = [
  { value: "1000", label: "1 second" },
  { value: "2000", label: "2 seconds" },
  { value: "5000", label: "5 seconds" },
] as const;

export function EditorSettings(): ReactElement {
  const autoSave = usePersisted(editorSettings.autoSave);
  const delay = String(usePersisted(editorSettings.autoSaveDelay));

  return (
    <SettingsSection>
      <SwitchRow setting={editorSettings.lineNumbers} title="Line numbers" />
      <SwitchRow
        setting={editorSettings.wordWrap}
        title="Word wrap"
        description="Editor and chat code blocks"
      />
      <SwitchRow
        setting={editorSettings.inlayHints}
        title="Inline type hints"
        description="Parameter names and inferred types, from the language server"
      />
      <SwitchRow setting={editorSettings.autoSave} title="Auto save" />
      {autoSave && (
        <SettingsRow title="Auto save delay">
          <OptionSelect
            label="Auto save delay"
            options={DELAYS}
            value={DELAYS.find((option) => option.value === delay)?.value ?? null}
            xstyle={settingsStyles.valueField}
            onValueChange={(next) => editorSettings.autoSaveDelay.set(Number(next))}
          />
        </SettingsRow>
      )}
      <SwitchRow setting={editorSettings.formatOnSave} title="Format on save" />
      <SwitchRow setting={editorSettings.outline} title="Symbol outline" />
      <SwitchRow setting={editorSettings.gitBlame} title="Git blame" />
      <SwitchRow setting={confirmations.deleteFile} title="Confirm before moving files to Trash" />
    </SettingsSection>
  );
}
