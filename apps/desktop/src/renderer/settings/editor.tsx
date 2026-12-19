import type { ReactElement } from "react";
import { editorSettings } from "../editor/editor-settings.ts";
import { SettingsSection, SwitchRow } from "./rows.tsx";

/**
 * The editor settings page. One set of switches serves both editors, Nyte Code's and the Editor tab
 * in Nyte. Word wrap applies to code blocks in chat too.
 */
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
