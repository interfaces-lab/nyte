import type { Connection } from "@nyte-ai/sdk/connect";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@nyte-ai/ui/context-menu";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import type { FileTree as FileTreeModel } from "@nyte-ai/ui/trees";
import { FileTree, useFileTree } from "@nyte-ai/ui/trees/react";
import { createConfirmHandle } from "@nyte-ai/ui/alert-dialog";
import { toast } from "@nyte-ai/ui/toast";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { PIERRE_TREE_CSS } from "@nyte-ai/ui/worker-pool";
import { create, props } from "@stylexjs/stylex";
import { useRef, useState, useSyncExternalStore } from "react";
import type {
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  ReactElement,
} from "react";
import { createDragHold, saveDrop } from "../editing/tree-drop.ts";
import { createTreeFeed } from "./tree-feed.ts";
import type { TreeFeed } from "./tree-feed.ts";
import { confirmations } from "../lib/confirmations.ts";
import { usePersisted } from "../lib/persisted.ts";
import { useRevealHold } from "../lib/window-reveal.tsx";
import { useTreeStatusTheme } from "../workbench/tree-theme.ts";
import { fileRow } from "../workbench/tree-paths.ts";
import { workbenchStyles } from "../workbench/workbench.stylex.ts";
import {
  ExplorerActionBar,
  deleteEntry,
  ExplorerDeleteDialog,
  joinAbsolutePath,
  parentDirectory,
  stripTrailingSlash,
  warnMoved,
} from "./explorer-actions.tsx";
import type {
  ExplorerDeleteTarget,
  ExplorerPrompt,
  ExplorerPromptOutcome,
} from "./explorer-actions.tsx";
import { moveEntry } from "./move-entry.ts";
import type { WorkspaceFeed } from "./workspace-feed.ts";

const ROW_HEIGHT = 24;

export interface ExplorerCreateSignal {
  readonly kind: "file" | "folder";
  readonly seq: number;
}

interface ExplorerProps {
  readonly feed: WorkspaceFeed;
  readonly folder: string;
  readonly connection: Connection;
  readonly createSignal: ExplorerCreateSignal | undefined;
  readonly onOpen: (
    path: string,
    options: { readonly inSplit: boolean; readonly preview: boolean },
  ) => void;
  readonly onRenamed: (from: string, to: string) => void;
  readonly onDeleted: (path: string) => void;
}

type ExplorerMenuTarget =
  | { readonly kind: "file"; readonly path: string }
  | { readonly kind: "folder"; readonly path: string }
  | { readonly kind: "root" };

function resolveMenuTarget(event: Event): ExplorerMenuTarget {
  const pathNodes = event.composedPath();

  for (const node of pathNodes) {
    if (node instanceof HTMLElement) {
      const segment = node.dataset["itemFlattenedSubitem"];

      if (segment !== undefined && segment.length > 0) {
        return { kind: "folder", path: segment };
      }
    }
  }

  for (const node of pathNodes) {
    if (node instanceof HTMLElement && node.dataset["type"] === "item") {
      const path = node.dataset["itemPath"];

      if (path === undefined || path.length === 0) return { kind: "root" };

      if (node.dataset["itemType"] === "folder" || path.endsWith("/")) {
        return { kind: "folder", path };
      }

      return { kind: "file", path };
    }
  }

  return { kind: "root" };
}

function targetDirectory(target: ExplorerMenuTarget): string {
  switch (target.kind) {
    case "folder":
      return stripTrailingSlash(target.path);
    case "file":
      return parentDirectory(target.path);
    case "root":
      return "";
    default: {
      const exhaustive: never = target;

      return exhaustive;
    }
  }
}

function focusedTreeEntry(
  model: FileTreeModel,
): { readonly kind: "file" | "folder"; readonly path: string } | null {
  const focused = model.getFocusedItem();

  if (focused !== null) {
    return {
      kind: focused.isDirectory() ? "folder" : "file",
      path: focused.getPath(),
    };
  }

  const selected = model.getSelectedPaths().at(-1);

  if (selected === undefined) return null;
  const item = model.getItem(selected);

  if (item === null) return null;

  return {
    kind: item.isDirectory() ? "folder" : "file",
    path: item.getPath(),
  };
}

function selectedDirectory(model: FileTreeModel): string {
  const entry = focusedTreeEntry(model);

  if (entry === null) return "";

  return entry.kind === "folder" ? stripTrailingSlash(entry.path) : parentDirectory(entry.path);
}

function collapseAllFolders(model: FileTreeModel, files: readonly string[]): void {
  const directories = new Set<string>();
  const visibleCount = model.getVisibleCount();

  if (visibleCount > 0) {
    for (const row of model.getVisibleRows(0, visibleCount)) {
      if (row.kind === "directory") directories.add(row.path);
      for (const ancestor of row.ancestorPaths) directories.add(ancestor);
      if (row.flattenedSegments !== undefined) {
        for (const segment of row.flattenedSegments) directories.add(segment.path);
      }
    }
  }

  for (const path of files) {
    for (let slash = path.indexOf("/"); slash >= 0; slash = path.indexOf("/", slash + 1)) {
      directories.add(path.slice(0, slash + 1));
    }
  }

  for (const dirPath of [...directories].toSorted((left, right) => right.length - left.length)) {
    const item = model.getItem(dirPath);

    if (item !== null && "collapse" in item) {
      item.collapse();
    }
  }
}

function expandAncestors(model: FileTreeModel, path: string): void {
  for (let slash = path.indexOf("/"); slash >= 0; slash = path.indexOf("/", slash + 1)) {
    const item = model.getItem(path.slice(0, slash + 1));

    if (item !== null && "expand" in item) {
      item.expand();
    }
  }
}

export function Explorer({
  feed,
  folder,
  connection,
  createSignal,
  onOpen,
  onRenamed,
  onDeleted,
}: ExplorerProps): ReactElement {
  const snapshot = useSyncExternalStore(feed.subscribe, feed.get);
  useRevealHold(!snapshot.listed && snapshot.failure === null);
  const treeStatusTheme = useTreeStatusTheme();

  const [drag] = useState(createDragHold);
  const treeFeed = useRef<TreeFeed | null>(null);

  const { model } = useFileTree({
    paths: [],
    density: "compact",
    itemHeight: ROW_HEIGHT,
    unsafeCSS: PIERRE_TREE_CSS,
    flattenEmptyDirectories: true,
    initialExpansion: "closed",
    onExpandedChange: (path, expanded) => treeFeed.current?.expanded(path, expanded),
    search: false,
    dragAndDrop: {
      canDrag: () => {
        drag.hold();

        return true;
      },
      onDropComplete: (event) => {
        void saveDrop(model, event, async (move, entryKind) => {
          warnMoved(move.from, await moveEntry(connection, folder, { ...move, entryKind }));
        }).then((moves) => {
          for (const move of moves) onRenamed(move.from, move.to);
        });
      },
      onDropError: (message) => toast.add({ type: "error", title: message }),
    },
  });

  const { expansion } = feed;

  useMountEffect(() => {
    const stopRecording = expansion.attach(model);
    const tree = createTreeFeed(model, folder, {
      keepOpen: expansion.keepOpen,
      drag,
      ...(connection.supports("files.list") ? { list: feed.listFolder } : {}),
    });

    treeFeed.current = tree;
    const detach = feed.attachTree(tree);

    return () => {
      detach();
      tree.dispose();
      treeFeed.current = null;
      stopRecording();
      drag.dispose();
    };
  });

  const collapseAll = (): void => {
    collapseAllFolders(model, snapshot.files);
    expansion.clear();
  };

  const [menuTarget, setMenuTarget] = useState<ExplorerMenuTarget>({ kind: "root" });
  const confirmDelete = usePersisted(confirmations.deleteFile);
  const [deleteDialog] = useState(() => createConfirmHandle<ExplorerDeleteTarget>());
  const [promptState, setPromptState] = useState<{
    readonly signalSeq: number;
    readonly prompt: ExplorerPrompt | null;
  }>({ signalSeq: 0, prompt: null });

  const nextPromptId = useRef(1);
  const skipMenuFocusReturn = useRef(false);

  const signalActive =
    createSignal !== undefined &&
    createSignal.seq > 0 &&
    createSignal.seq !== promptState.signalSeq;

  const activePrompt: ExplorerPrompt | null = signalActive
    ? {
        kind: createSignal.kind === "file" ? "create-file" : "create-folder",
        id: -createSignal.seq,
        directory: selectedDirectory(model),
      }
    : promptState.prompt;

  const currentSignalSeq = createSignal?.seq ?? promptState.signalSeq;

  const openPrompt = (next: ExplorerPrompt): void => {
    setPromptState({ signalSeq: currentSignalSeq, prompt: next });
  };

  const closePrompt = (): void => {
    setPromptState({ signalSeq: currentSignalSeq, prompt: null });
  };

  const startCreate = (kind: "file" | "folder", directory: string): void => {
    const id = nextPromptId.current;

    nextPromptId.current += 1;
    openPrompt({
      kind: kind === "file" ? "create-file" : "create-folder",
      id,
      directory,
    });
  };

  const startRename = (sourcePath: string, entryKind: "file" | "folder"): void => {
    const id = nextPromptId.current;

    nextPromptId.current += 1;
    openPrompt({
      kind: "rename",
      id,
      sourcePath,
      entryKind,
    });
  };

  const handlePromptComplete = (outcome: ExplorerPromptOutcome): void => {
    closePrompt();

    switch (outcome.kind) {
      case "created-file":
        expandAncestors(model, outcome.path);
        onOpen(outcome.path, { inSplit: false, preview: false });

        return;
      case "created-folder":
        expandAncestors(model, outcome.path);

        return;
      case "renamed":
        onRenamed(outcome.from, outcome.to);

        return;
      default: {
        const exhaustive: never = outcome;

        return exhaustive;
      }
    }
  };

  const handleTreeKeyDown = (event: ReactKeyboardEvent<HTMLElement>): void => {
    if (
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey
    ) {
      return;
    }

    if (
      event.nativeEvent
        .composedPath()
        .some(
          (target) =>
            target instanceof HTMLElement &&
            target.matches('input, textarea, [contenteditable="true"]'),
        )
    ) {
      return;
    }

    if (event.key === "F2") {
      const entry = focusedTreeEntry(model);

      if (entry !== null) {
        event.preventDefault();
        startRename(entry.path, entry.kind);
      }

      return;
    }

    if (event.key === "Enter") {
      const focused = model.getFocusedItem();

      if (focused !== null && !focused.isDirectory()) {
        onOpen(focused.getPath(), { inSplit: false, preview: true });
      }
    }
  };

  const writeClipboard = (value: string): void => {
    void navigator.clipboard.writeText(value).catch(() => undefined);
  };

  const menuDirectory = targetDirectory(menuTarget);
  const menuRelativePath = menuTarget.kind === "root" ? "" : stripTrailingSlash(menuTarget.path);
  const menuFullPath = joinAbsolutePath(folder, menuRelativePath);

  return (
    <div {...props(styles.root)}>
      {activePrompt !== null && (
        <ExplorerActionBar
          key={activePrompt.id}
          prompt={activePrompt}
          connection={connection}
          folder={folder}
          onCancel={closePrompt}
          onComplete={handlePromptComplete}
        />
      )}

      {snapshot.failure !== null && (
        <div role="alert" {...props(styles.failure)}>
          {snapshot.failure}
        </div>
      )}

      <ContextMenu>
        <ContextMenuTrigger
          render={<div {...props(styles.treeRegion)} />}
          onContextMenu={(event) => {
            setMenuTarget(resolveMenuTarget(event.nativeEvent));
          }}
        >
          <FileTree
            model={model}
            onClick={(event: ReactMouseEvent<HTMLElement>) => {
              const path = fileRow(event.nativeEvent)?.dataset["itemPath"];

              if (path !== undefined) {
                onOpen(path, { inSplit: event.altKey, preview: !event.altKey });
              }
            }}
            onDoubleClick={(event: ReactMouseEvent<HTMLElement>) => {
              const path = fileRow(event.nativeEvent)?.dataset["itemPath"];

              if (path !== undefined) {
                onOpen(path, { inSplit: event.altKey, preview: false });
              }
            }}
            onKeyDown={handleTreeKeyDown}
            {...props(workbenchStyles.treeTheme, treeStatusTheme, styles.tree)}
          />
        </ContextMenuTrigger>
        <ContextMenuContent
          aria-label="Explorer actions"
          finalFocus={() => {
            if (skipMenuFocusReturn.current) {
              skipMenuFocusReturn.current = false;

              return false;
            }

            return true;
          }}
        >
          {menuTarget.kind === "file" && (
            <>
              <ContextMenuItem
                icon="split-right"
                onClick={() => {
                  skipMenuFocusReturn.current = true;
                  onOpen(menuTarget.path, { inSplit: true, preview: false });
                }}
              >
                Open in Split Right
              </ContextMenuItem>
              <ContextMenuSeparator />
            </>
          )}
          <ContextMenuItem
            icon="file-add"
            onClick={() => {
              skipMenuFocusReturn.current = true;
              startCreate("file", menuDirectory);
            }}
          >
            New File…
          </ContextMenuItem>
          <ContextMenuItem
            icon="folder-add"
            onClick={() => {
              skipMenuFocusReturn.current = true;
              startCreate("folder", menuDirectory);
            }}
          >
            New Folder…
          </ContextMenuItem>
          {menuTarget.kind !== "root" && (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem
                icon="pencil"
                meta="F2"
                onClick={() => {
                  skipMenuFocusReturn.current = true;
                  startRename(menuTarget.path, menuTarget.kind);
                }}
              >
                Rename…
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem icon="copy" onClick={() => writeClipboard(menuRelativePath)}>
                Copy Relative Path
              </ContextMenuItem>
              <ContextMenuItem onClick={() => writeClipboard(menuFullPath)}>
                Copy Full Path
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem
                icon="trash"
                variant="danger"
                onClick={() => {
                  const target = { path: menuTarget.path, entryKind: menuTarget.kind };

                  if (!confirmDelete) {
                    void deleteEntry(connection, folder, target, onDeleted);

                    return;
                  }
                  skipMenuFocusReturn.current = true;
                  deleteDialog.openWithPayload(target);
                }}
              >
                {confirmDelete ? "Delete…" : "Delete"}
              </ContextMenuItem>
            </>
          )}
          {menuTarget.kind === "root" && (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem icon="copy" onClick={() => writeClipboard(menuFullPath)}>
                Copy Full Path
              </ContextMenuItem>
              <ContextMenuItem icon="collapse" onClick={collapseAll}>
                Collapse Folders
              </ContextMenuItem>
            </>
          )}
        </ContextMenuContent>
      </ContextMenu>

      <ExplorerDeleteDialog
        handle={deleteDialog}
        connection={connection}
        folder={folder}
        onDeleted={onDeleted}
      />
    </div>
  );
}

const styles = create({
  root: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
  treeRegion: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
  tree: {
    "--trees-bg-override": "transparent",
    "--trees-border-radius-override": radius.indicator,
    "--trees-item-margin-x-override": "0px",
    "--trees-item-padding-x-override": "5px",
    "--trees-item-row-gap-override": "4px",
    "--trees-level-gap-override": "5px",
    "--trees-padding-inline-override": "6px",
    display: "block",
    flex: 1,
    width: "100%",
    minHeight: 0,
    paddingBlockStart: space.s0_5,
  },
  failure: {
    paddingBlock: space.s2,
    paddingInline: space.s3,
    color: role.contentSecondary,
    fontSize: type.fontSm,
  },
});
