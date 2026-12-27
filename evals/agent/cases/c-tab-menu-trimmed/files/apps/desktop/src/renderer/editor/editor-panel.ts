import type { Shell } from "../ui/shell.ts";
import { editorTabs } from "./editor-tabs.ts";
import type { TabView } from "./editor-tabs.ts";
import { toolbarButtons } from "./editor-toolbar.ts";
import type { ToolbarButton } from "./editor-toolbar.ts";
import type { EditorSession } from "./session.ts";

export type EditorPanelView = {
  readonly tabs: readonly TabView[];
  readonly toolbar: readonly ToolbarButton[];
};

/** What an editor panel shows for its open files. */
export function editorPanel(session: EditorSession, shell: Shell): EditorPanelView {
  const open = session.files().find((file) => file.path === session.active());

  return {
    tabs: editorTabs(session),
    toolbar: open === undefined ? [] : toolbarButtons(open, session, shell),
  };
}
