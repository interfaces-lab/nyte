import type { ContextMenuItem } from "@nyte-ai/ui/trees";
import { Menu, MenuContent, MenuItem, MenuSeparator } from "@nyte-ai/ui/menu";
import type { ReactElement } from "react";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { absolute } from "./explorer-operations.ts";
import type { Explorer } from "./explorer-operations.ts";
import { fileActions } from "./file-store.ts";

/** The explorer row a menu is open for, and where the row is. */
export interface RowMenuTarget {
  readonly item: ContextMenuItem;
  readonly anchor: DOMRect;
}

type RowMenuEntry =
  | { readonly kind: "separator" }
  | { readonly kind: "item"; readonly label: string; readonly run: () => void };

function revealLabel(platform: string): string {
  if (platform === "darwin") return "Reveal in Finder";

  return platform === "win32" ? "Reveal in File Explorer" : "Open Containing Folder";
}

/** The menu of an explorer row, under the row: open, make, reveal, copy the path, rename, duplicate and delete. */
export function ExplorerRowMenu({
  target,
  explorer,
  startNaming,
  duplicate,
  remove,
  onSearch,
  onCopyPath,
  onClose,
}: {
  readonly target: RowMenuTarget | undefined;
  readonly explorer: Explorer;
  readonly startNaming: (kind: "file" | "folder", folder: string) => void;
  readonly duplicate: (item: ContextMenuItem) => void;
  readonly remove: (item: ContextMenuItem) => void;
  readonly onSearch: () => void;
  readonly onCopyPath: (path: string) => void;
  readonly onClose: () => void;
}): ReactElement | null {
  if (target === undefined) return null;
  const item = target.item;
  const bridge = getShellBridge();
  const file = explorer.latest.current.files?.find((entry) => entry.displayPath === item.path);
  const relative = item.path.replace(/\/$/u, "");
  const absolutePath = file?.path ?? absolute(explorer, relative);

  const folder =
    item.kind === "directory" ? item.path : item.path.slice(0, item.path.lastIndexOf("/") + 1);

  const present = [
    file !== undefined &&
      item.kind === "file" && {
        kind: "item",
        label: "Open File",
        run: () => fileActions.open(explorer.viewKey, { path: file.path }),
      },
    { kind: "item", label: "New File\u2026", run: () => startNaming("file", folder) },
    { kind: "item", label: "New Folder\u2026", run: () => startNaming("folder", folder) },
    { kind: "separator" },
    absolutePath !== undefined &&
      bridge.platform !== "web" && {
        kind: "item",
        label: revealLabel(bridge.platform),
        run: () => void bridge.revealInFolder(absolutePath),
      },
    { kind: "item", label: "Search Files", run: onSearch },
    { kind: "separator" },
    absolutePath !== undefined && {
      kind: "item",
      label: "Copy Path",
      run: () => onCopyPath(absolutePath),
    },
    { kind: "item", label: "Copy Relative Path", run: () => onCopyPath(relative) },
    { kind: "separator" },
    { kind: "item", label: "Rename\u2026", run: () => explorer.model.startRenaming(item.path) },
    { kind: "item", label: "Duplicate", run: () => duplicate(item) },
    { kind: "item", label: "Move to Trash", run: () => remove(item) },
  ].filter((entry): entry is RowMenuEntry => entry !== false);

  return (
    <Menu open onOpenChange={(open) => !open && onClose()}>
      <MenuContent
        anchor={{ getBoundingClientRect: () => target.anchor }}
        align="start"
        aria-label={`${relative} actions`}
      >
        {present.map((entry, index) =>
          entry.kind === "separator" ? (
            <MenuSeparator key={index} inset />
          ) : (
            <MenuItem
              key={entry.label}
              layout="plain"
              onClick={() => {
                onClose();
                entry.run();
              }}
            >
              {entry.label}
            </MenuItem>
          ),
        )}
      </MenuContent>
    </Menu>
  );
}
