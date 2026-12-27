import type { MenuItem, Point } from "../ui/menu.ts";
import type { Shell } from "../ui/shell.ts";

export type ExplorerRowView = {
  readonly label: string;
  readonly onContextMenu: (at: Point) => void;
};

/** A file's row in the explorer. */
export function explorerRow(
  path: string,
  openFile: (path: string) => void,
  shell: Shell,
): ExplorerRowView {
  const items: readonly MenuItem[] = [
    { kind: "action", label: "Open File", run: () => openFile(path) },
    { kind: "separator" },
    { kind: "action", label: "Copy Path", run: () => shell.copyText(path) },
    { kind: "action", label: "Reveal in Finder", run: () => shell.revealInFinder(path) },
  ];

  return {
    label: path.slice(path.lastIndexOf("/") + 1),
    onContextMenu: (at) => shell.showMenu(items, at),
  };
}
