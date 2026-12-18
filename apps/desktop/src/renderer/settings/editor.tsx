import type { ReactElement } from "react";
import { editorSettings } from "../editor/editor-settings.ts";
import { SettingsSection, SwitchRow } from "./rows.tsx";

/** One set of switches for both editors, Nyte Code's and the Editor tab in Nyte; word wrap reaches chat code blocks too. */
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
        setting={editorSettings.outline}
        title="Outline"
        description="Symbols beside the editor"
      />
      <SwitchRow
        setting={editorSettings.gitBlame}
        title="Git blame"
        description="Who last changed the line under the cursor"
      />
    </SettingsSection>
  );
}
