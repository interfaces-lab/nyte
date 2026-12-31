import type { ContextMenuItem, FileTree } from "@nyte-ai/ui/trees";
import { Menu, MenuContent, MenuItem, MenuSeparator } from "@nyte-ai/ui/menu";
import type { ReactElement } from "react";
import { openPreview, opensInBrowser } from "../browser/browser-kind.ts";
import { confirmations } from "../lib/confirmations.ts";
import { usePersisted } from "../lib/persisted.ts";
import { canReveal, getShellBridge, revealLabel } from "../lib/shell-bridge.ts";
import type { WorkbenchViewKey } from "../workbench/model.ts";
import { absolutePath } from "../workbench/paths.ts";
import type { SelectedWorkspace } from "../workbench/workbench-workspace.tsx";
import { fileActions } from "./file-store.ts";

export interface RowMenuTarget {
  readonly item: ContextMenuItem;
  readonly anchor: DOMRect;
}

type RowMenuEntry =
  | { readonly kind: "separator"; readonly id: string }
  | { readonly kind: "item"; readonly label: string; readonly run: () => void };

export function ExplorerRowMenu({
  target,
  model,
  viewKey,
  workspace,
  startNaming,
  duplicate,
  remove,
  onSearch,
  onCopyPath,
  onClose,
}: {
  readonly target: RowMenuTarget | undefined;
  readonly model: FileTree;
  readonly viewKey: WorkbenchViewKey;
  readonly workspace: SelectedWorkspace;
  readonly startNaming: (kind: "file" | "folder", folder: string) => void;
  readonly duplicate: (item: ContextMenuItem) => void;
  readonly remove: (item: ContextMenuItem) => void;
  readonly onSearch: () => void;
  readonly onCopyPath: (path: string) => void;
  readonly onClose: () => void;
}): ReactElement | null {
  const confirms = usePersisted(confirmations.deleteFile);

  if (target === undefined) return null;
  const item = target.item;
  const bridge = getShellBridge();
  const relative = item.path.replace(/\/$/u, "");
  const path = absolutePath(relative, workspace.path);

  const folder =
    item.kind === "directory" ? item.path : item.path.slice(0, item.path.lastIndexOf("/") + 1);

  const present = [
    item.kind === "file" && {
      kind: "item",
      label: "Open File",
      run: () => fileActions.open(viewKey, { path }),
    },
    item.kind === "file" &&
      opensInBrowser(path) && {
        kind: "item",
        label: "Open in Browser",
        run: () => openPreview(viewKey, path),
      },
    { kind: "item", label: "New File\u2026", run: () => startNaming("file", folder) },
    { kind: "item", label: "New Folder\u2026", run: () => startNaming("folder", folder) },
    { kind: "separator", id: "after-new" },
    canReveal() && {
      kind: "item",
      label: revealLabel(bridge.platform),
      run: () => void bridge.revealInFolder(path),
    },
    { kind: "item", label: "Search Files", run: onSearch },
    { kind: "separator", id: "after-search" },
    { kind: "item", label: "Copy Path", run: () => onCopyPath(path) },
    { kind: "item", label: "Copy Relative Path", run: () => onCopyPath(relative) },
    { kind: "separator", id: "after-copy" },
    { kind: "item", label: "Rename\u2026", run: () => model.startRenaming(item.path) },
    { kind: "item", label: "Duplicate", run: () => duplicate(item) },
    {
      kind: "item",
      label: confirms ? "Move to Trash\u2026" : "Move to Trash",
      run: () => remove(item),
    },
  ].filter((entry): entry is RowMenuEntry => entry !== false);

  return (
    <Menu open onOpenChange={(open) => !open && onClose()}>
      <MenuContent
        anchor={{ getBoundingClientRect: () => target.anchor }}
        align="start"
        aria-label={`${relative} actions`}
      >
        {present.map((entry) =>
          entry.kind === "separator" ? (
            <MenuSeparator key={entry.id} inset />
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
