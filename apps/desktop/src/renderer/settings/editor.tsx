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
        description="In the editor and in code blocks in chat"
      />
      <SwitchRow
        setting={editorSettings.autoSave}
        title="Auto save"
        description="Saves a file once you stop typing"
      />
      {autoSave && (
        <SettingsRow title="Auto save after">
          <OptionSelect
            label="Auto save after"
            options={DELAYS}
            value={DELAYS.find((option) => option.value === delay)?.value ?? null}
            xstyle={settingsStyles.valueField}
            onValueChange={(next) => editorSettings.autoSaveDelay.set(Number(next))}
          />
        </SettingsRow>
      )}
      <SwitchRow
        setting={editorSettings.formatOnSave}
        title="Format on save"
        description="With the project's own formatter, or gofmt for Go"
      />
      <SwitchRow
        setting={editorSettings.outline}
        title="Outline"
        description="Symbols beside the editor"
      />
      <SwitchRow
        setting={editorSettings.gitBlame}
        title="Git blame"
        description="Who last changed the line under the cursor"
      />
      <SwitchRow
        setting={confirmations.deleteFile}
        title="Confirm before deleting files"
        description="In Nyte Code. Deleted files go to the Trash"
      />
    </SettingsSection>
  );
}
