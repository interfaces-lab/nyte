import { create, props } from "@stylexjs/stylex";
import type { ReactElement, RefObject } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { WorkbenchViewKey } from "../workbench/model.ts";
import { WorkspaceFileEditor } from "./file-editor.tsx";
import type { FileEditorHandle } from "./file-editor.tsx";
import type { FileTab } from "./file-store.ts";

const styles = create({
  filePanel: { position: "absolute", inset: 0, display: "flex", minWidth: 0, minHeight: 0 },
});

/** One file tab's panel and its editor, which registers its handle while mounted. */
export function FileTabPanel({
  connection,
  viewKey,
  file,
  activeId,
  editors,
  shown,
  onGoToLine,
}: {
  readonly connection: Connection;
  readonly viewKey: WorkbenchViewKey;
  readonly file: FileTab;
  /** The tab the Editor shows. */
  readonly activeId: string | undefined;
  readonly editors: RefObject<Map<string, FileEditorHandle>>;
  readonly shown: boolean;
  readonly onGoToLine: () => void;
}): ReactElement {
  return (
    <div
      id={`${viewKey}-file-panel-${file.id}`}
      role="tabpanel"
      aria-labelledby={`${viewKey}-file-tab-${file.id}`}
      hidden={file.id !== activeId}
      {...props(styles.filePanel)}
    >
      <WorkspaceFileEditor
        key={file.path}
        ref={(editor) => {
          if (editor === null) editors.current.delete(file.id);
          else editors.current.set(file.id, editor);
        }}
        connection={connection}
        viewKey={viewKey}
        file={file}
        active={shown && file.id === activeId}
        visible={file.id === activeId}
        onGoToLine={onGoToLine}
      />
    </div>
  );
}
