import { defineTabView } from "../workbench/tab-views.ts";
import "./canvas-kind.ts";
import { CanvasPanel } from "./canvas-panel.tsx";

defineTabView({
  kind: "canvas",
  Panel: ({ tab, visible, connection }) => (
    <CanvasPanel
      connection={connection}
      chat={tab.chat}
      canvas={tab.canvas}
      version={tab.version}
      visible={visible}
    />
  ),
});
