import type { EditorSession, OpenFile } from "./session.ts";

export type TabView = {
  readonly label: string;
  readonly active: boolean;
  readonly italic: boolean;
  readonly onClick: () => void;
  readonly onDoubleClick: () => void;
  readonly onClose: () => void;
};

/** The tabs of an editor panel, in the order their files were opened. */
export function editorTabs(session: EditorSession): readonly TabView[] {
  return session.files().map((file) => tabView(file, session));
}

function tabView(file: OpenFile, session: EditorSession): TabView {
  return {
    label: file.unsaved ? `${file.name} •` : file.name,
    active: session.active() === file.path,
    italic: file.preview,
    onClick: () => session.activate(file.path),
    onDoubleClick: () => session.keepOpen(file.path),
    onClose: () => session.close(file.path),
  };
}
