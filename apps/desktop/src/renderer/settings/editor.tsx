import type { ReactElement } from "react";
import { editorSettings } from "../editor/editor-settings.ts";
import { SettingsSection, SwitchRow } from "./rows.tsx";

/** One set of switches for both editors: Nyte Code's, and the Editor tab in Nyte. */
export function EditorSettings(): ReactElement {
  return (
    <>
      <SettingsSection>
        <SwitchRow
          setting={editorSettings.lineNumbers}
          title="Line numbers"
          description="Number each line in the gutter"
        />
        <SwitchRow
          setting={editorSettings.wordWrap}
          title="Word wrap"
          description="Wrap long lines at the edge of the editor"
        />
      </SettingsSection>
      <SettingsSection title="Around the code">
        <SwitchRow
          setting={editorSettings.outline}
          title="Outline"
          description="Show the open file's symbols under the explorer"
        />
        <SwitchRow
          setting={editorSettings.gitBlame}
          title="Git blame"
          description="Show who last changed the caret's line, in the status bar"
        />
      </SettingsSection>
    </>
  );
}
