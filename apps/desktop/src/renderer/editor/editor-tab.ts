import { deferredComponent } from "../lib/deferred-component.ts";
import { workbench } from "../workbench/store.ts";
import { defineTabView } from "../workbench/tab-views.ts";
import { fileActions } from "./file-store.ts";

const Panel = deferredComponent(async () => (await import("./editor-panel.tsx")).EditorPanel);

defineTabView({
  kind: "editor",
  Panel,
  launch: {
    repeats: false,
    open: (view) =>
      workbench.dispatch(view, {
        kind: "open",
        tab: { id: crypto.randomUUID(), kind: "editor" },
        activate: true,
      }),
  },
});

defineTabView({
  kind: "file",
  Panel,
  close: async (view, tab) => fileActions.close(view, tab.id),
});
