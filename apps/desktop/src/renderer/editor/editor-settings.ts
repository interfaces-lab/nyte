import { useSyncExternalStore } from "react";
import { Type } from "typebox";
import { persisted } from "../lib/persisted.ts";

/**
 * The Editor's own switches the old app kept in its file preferences: Git blame for the caret's line
 * in the status bar, off until turned on, and the outline under the explorer, open until closed.
 */
export const editorSettings = {
  gitBlame: persisted("nyte.desktop.editor.git-blame.v1", Type.Boolean(), false),
  outline: persisted("nyte.desktop.editor.outline.v1", Type.Boolean(), true),
};

export function useEditorSetting(setting: (typeof editorSettings)[keyof typeof editorSettings]) {
  return useSyncExternalStore(setting.subscribe, setting.get);
}
