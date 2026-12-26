import type { RefObject } from "react";
import { flushSync } from "react-dom";
import { documentSlotKey } from "./cursors.ts";
import type { DocumentHandle } from "./document-handle.ts";
import { activateTab, focusedPane, listPanes, tabKey } from "./split-layout.ts";
import type { SplitLayout } from "./split-layout.ts";

/**
 * Brings a line of a file in view, where the file is open or else in a preview tab. The focus stays
 * where it is: a program stops while its owner types somewhere else.
 */
export function showLine(
  input: {
    readonly layout: SplitLayout;
    readonly setLayout: (change: (layout: SplitLayout) => SplitLayout) => void;
    readonly opened: RefObject<ReadonlyMap<string, DocumentHandle>>;
    readonly open: (
      path: string,
      options: { readonly line: number; readonly preview: true; readonly focus: false },
    ) => void;
  },
  path: string,
  line: number,
): void {
  const { layout } = input;
  const key = tabKey({ kind: "file", path });
  const pane = [focusedPane(layout), ...listPanes(layout.root)].find((held) =>
    held.content.tabs.some((tab) => tabKey(tab) === key),
  );

  if (pane === undefined) {
    input.open(path, { line, preview: true, focus: false });

    return;
  }
  if (pane.content.activeKey !== key) {
    flushSync(() => input.setLayout((current) => activateTab(current, pane.id, key)));
  }
  input.opened.current.get(documentSlotKey(pane.id, path))?.showLine(line);
}
