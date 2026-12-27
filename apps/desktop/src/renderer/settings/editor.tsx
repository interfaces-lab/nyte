import type { ReactElement } from "react";
import { confirmations } from "../lib/confirmations.ts";
import { editorSettings } from "../lib/editor-settings.ts";
import { SettingsSection, SwitchRow } from "./rows.tsx";

export function EditorSettings(): ReactElement {
  return (
    <SettingsSection>
      <SwitchRow setting={editorSettings.lineNumbers} title="Line numbers" />
      <SwitchRow
        setting={editorSettings.wordWrap}
        title="Word wrap"
        description="In the editor and in code blocks in chat"
      />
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
