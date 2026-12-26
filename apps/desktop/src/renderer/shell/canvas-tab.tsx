import "../canvas/canvas-kind.ts";
import { CanvasPanel } from "../canvas/canvas-panel.tsx";
import { openFile } from "../editor/open-file.ts";
import { FileOpenerContext } from "../shared/open-file-context.ts";
import { defineTabView } from "../workbench/tab-views.ts";

defineTabView({
  kind: "canvas",
  Panel: ({ tab, viewKey, visible, connection }) => (
    <FileOpenerContext value={(path, lines) => openFile(viewKey, path, lines)}>
      <CanvasPanel
        connection={connection}
        chat={tab.chat}
        canvas={tab.canvas}
        version={tab.version}
        visible={visible}
      />
    </FileOpenerContext>
  ),
});
