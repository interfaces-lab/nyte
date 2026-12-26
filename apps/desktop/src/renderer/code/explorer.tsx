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
import { Button } from "@nyte-ai/ui/button";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { toast } from "@nyte-ai/ui/toast";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { PIERRE_TREE_CSS } from "@nyte-ai/ui/worker-pool";
import { create, props } from "@stylexjs/stylex";
import { useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type {
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  ReactElement,
} from "react";
import { errorMessage } from "../../shared/error-message.ts";
import { copyPath } from "../editing/copy-path.ts";
import { createDragHold, saveDrop } from "../editing/tree-drop.ts";
import { createTreeFeed } from "./tree-feed.ts";
import type { TreeFeed } from "./tree-feed.ts";
import { confirmations } from "../lib/confirmations.ts";
import { usePersisted } from "../lib/persisted.ts";
import { canReveal, getShellBridge, revealLabel } from "../lib/shell-bridge.ts";
import { useRevealHold } from "../lib/window-reveal.tsx";
import { askToDelete, DeleteDialog } from "../editing/delete-entries.tsx";
import type { DeleteTarget } from "../editing/delete-entries.tsx";
import { useTreeStatusTheme } from "../workbench/tree-theme.ts";
import { fileRow } from "../workbench/tree-paths.ts";
import { workbenchStyles } from "../workbench/workbench.stylex.ts";
import {
  addPathToChat,
  ExplorerActionBar,
  joinAbsolutePath,
  parentDirectory,
  stripTrailingSlash,
  warnMoved,
} from "./explorer-actions.tsx";
import type { ExplorerPrompt, ExplorerPromptOutcome } from "./explorer-actions.tsx";
import { baseName } from "./format.ts";
import { moveEntry } from "./move-entry.ts";
import { createMoveQuestion, MoveDialog } from "./move-question.tsx";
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
  /** The file in front, which the tree unfolds to and marks. */
  readonly activePath?: string | undefined;
  /** False while another view of the sidebar covers the tree. */
  readonly shown?: boolean;
  readonly createSignal: ExplorerCreateSignal | undefined;
  /** Folds every folder each time it counts up. */
  readonly collapseSignal?: number;
  readonly onOpen: (
    path: string,
    options: {
      readonly inSplit: boolean;
      readonly preview: boolean;
      readonly focus?: boolean;
    },
  ) => void;
  readonly onRenamed: (from: string, to: string) => void;
  readonly onDeleted: (path: string) => void;
}

type ExplorerMenuTarget =
  | { readonly kind: "file"; readonly path: string }
  | { readonly kind: "folder"; readonly path: string }
  | { readonly kind: "many"; readonly paths: readonly string[] }
  | { readonly kind: "root" };

const MENU_ROW_CSS = `
[data-type="item"][data-menu-open]::before {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: var(--trees-border-radius);
  outline: var(--trees-focus-ring-width) solid var(--trees-focus-ring-color);
  outline-offset: var(--trees-focus-ring-offset);
  pointer-events: none;
}
`;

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
    case "many":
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

function selectedRows(model: FileTreeModel): readonly string[] {
  const selected = model.getSelectedPaths();
  const folders = selected.filter((path) => path.endsWith("/"));

  return selected.filter(
    (path) => !folders.some((folder) => folder !== path && path.startsWith(folder)),
  );
}

function rowsWith(model: FileTreeModel, path: string): readonly string[] {
  return model.getSelectedPaths().includes(path) ? selectedRows(model) : [path];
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

function showRow(model: FileTreeModel, path: string): void {
  expandAncestors(model, path);

  if (!model.getSelectedPaths().includes(path)) {
    for (const selected of model.getSelectedPaths()) model.getItem(selected)?.deselect();
    model.getItem(path)?.select();
    model.focusPath(path);
  }
  model.scrollToPath(path, { offset: "nearest", focus: false });
}

function focusedRow(model: FileTreeModel): HTMLElement | undefined {
  const path = model.getFocusedPath();
  const rows = model
    .getFileTreeContainer()
    ?.shadowRoot?.querySelectorAll<HTMLElement>('[data-type="item"]');

  return [...(rows ?? [])].find((row) => row.dataset["itemPath"] === path);
}

export function Explorer({
  feed,
  folder,
  connection,
  activePath,
  shown = true,
  createSignal,
  collapseSignal = 0,
  onOpen,
  onRenamed,
  onDeleted,
}: ExplorerProps): ReactElement {
  const snapshot = useSyncExternalStore(feed.subscribe, feed.get);
  useRevealHold(!snapshot.listed && snapshot.failure === null);
  const treeStatusTheme = useTreeStatusTheme();

  const [drag] = useState(createDragHold);
  const [moveQuestion] = useState(createMoveQuestion);
  const treeFeed = useRef<TreeFeed | null>(null);

  const moved = (from: string, to: string): void => {
    treeFeed.current?.changed(from);
    treeFeed.current?.changed(to);
    onRenamed(from, to);
  };

  const deleted = (path: string): void => {
    treeFeed.current?.changed(path);
    onDeleted(path);
  };

  const { model } = useFileTree({
    paths: [],
    density: "compact",
    itemHeight: ROW_HEIGHT,
    unsafeCSS: `${PIERRE_TREE_CSS}${MENU_ROW_CSS}`,
    flattenEmptyDirectories: true,
    initialExpansion: "closed",
    renderRowDecoration: ({ item }) =>
      feed.unreadable(`${stripTrailingSlash(item.path)}/`)
        ? { text: "No access", title: "Nyte isn’t allowed to read this folder" }
        : null,
    onExpandedChange: (path, expanded) => treeFeed.current?.expanded(path, expanded),
    search: false,
    dragAndDrop: {
      canDrag: () => {
        drag.hold();

        return true;
      },
      onDropComplete: (event) => {
        let plain: ReadonlySet<string> | undefined;

        void saveDrop(
          model,
          event,
          async (move, entryKind) => {
            const updateImports = plain?.has(move.from) !== true;

            warnMoved(
              move.from,
              await moveEntry(connection, folder, { ...move, entryKind }, updateImports),
            );
          },
          async (moves) => {
            plain = await moveQuestion.ask(connection, folder, moves);

            return plain !== undefined;
          },
        ).then((moves) => {
          for (const move of moves) moved(move.from, move.to);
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

  const collapseOnSignal = useEffectEvent(collapseAll);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- folds the imperative tree when the window's command asks for it
  useLayoutEffect(() => {
    if (collapseSignal > 0) collapseOnSignal();
  }, [collapseSignal]);

  const [menuTarget, setMenuTarget] = useState<ExplorerMenuTarget>({ kind: "root" });
  const confirmDelete = usePersisted(confirmations.deleteFile);
  const [deleteDialog] = useState(() => createConfirmHandle<DeleteTarget>());
  const [promptState, setPromptState] = useState<{
    readonly signalSeq: number;
    readonly prompt: ExplorerPrompt | null;
  }>({ signalSeq: 0, prompt: null });

  const nextPromptId = useRef(1);
  const root = useRef<HTMLDivElement>(null);
  const skipMenuFocusReturn = useRef(false);
  const menuRow = useRef<HTMLElement | undefined>(undefined);
  const [entered, setEntered] = useState(false);

  const followed = useRef<string | undefined>(undefined);
  const madeFolder = useRef<string | undefined>(undefined);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- shows the front file in the imperative tree once it is listed there
  useLayoutEffect(() => {
    if (activePath === undefined) followed.current = undefined;
    else if (followed.current !== activePath && model.getItem(activePath) !== null) {
      followed.current = activePath;
      showRow(model, activePath);
    }

    if (madeFolder.current !== undefined && model.getItem(madeFolder.current) !== null) {
      showRow(model, madeFolder.current);
      madeFolder.current = undefined;
    }
  }, [model, activePath, snapshot, promptState]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- a hidden tree has no height to scroll in, so it scrolls as it shows
  useLayoutEffect(() => {
    const path = followed.current;

    if (shown && path !== undefined && model.getSelectedPaths().includes(path)) {
      model.scrollToPath(path, { offset: "nearest", focus: false });
    }
  }, [model, shown]);

  const signalActive =
    createSignal !== undefined &&
    createSignal.seq > 0 &&
    createSignal.seq !== promptState.signalSeq;

  const activePrompt: ExplorerPrompt | null = signalActive
    ? {
        kind: createSignal.kind === "file" ? "create-file" : "create-folder",
        id: -createSignal.seq,
        directory: entered || model.getSelectedPaths().length > 0 ? selectedDirectory(model) : "",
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
        treeFeed.current?.changed(outcome.path);
        onOpen(outcome.path, { inSplit: false, preview: false });

        return;
      case "created-folder":
        expandAncestors(model, outcome.path);
        treeFeed.current?.changed(outcome.path);
        madeFolder.current = `${outcome.path}/`;

        return;
      case "renamed":
        moved(outcome.from, outcome.to);

        return;
      default: {
        const exhaustive: never = outcome;

        return exhaustive;
      }
    }
  };

  const duplicate = async (path: string, kind: "file" | "folder"): Promise<void> => {
    const from = stripTrailingSlash(path);
    const to = copyPath(
      from,
      kind,
      (at) => model.getItem(at) !== null || model.getItem(`${at}/`) !== null,
    );

    try {
      await connection.call("files.copy", { folder, from, to });
    } catch (cause: unknown) {
      toast.add({
        type: "error",
        title: `Couldn’t duplicate ${baseName(from)}`,
        description: errorMessage(cause),
      });

      return;
    }
    treeFeed.current?.changed(to);
    if (kind === "file") onOpen(to, { inSplit: false, preview: true, focus: false });
    else madeFolder.current = `${to}/`;
    startRename(kind === "file" ? to : `${to}/`, kind);
  };

  const handleTreeKeyDown = (event: ReactKeyboardEvent<HTMLElement>): void => {
    if (
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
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

    if (event.metaKey) {
      const path = model.getFocusedPath();

      if (event.key === "Backspace" && path !== null) {
        event.preventDefault();
        void askToDelete(deleteDialog, { connection, folder }, rowsWith(model, path), deleted);
      }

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
        event.preventDefault();
        onOpen(focused.getPath(), { inSplit: false, preview: true });
      }
    }
  };

  const writeClipboard = (value: string): void => {
    void navigator.clipboard.writeText(value).catch(() => undefined);
  };

  const menuDirectory = targetDirectory(menuTarget);
  const menuPaths =
    menuTarget.kind === "many"
      ? menuTarget.paths
      : menuTarget.kind === "root"
        ? [""]
        : [menuTarget.path];
  const relativePaths = menuPaths.map(stripTrailingSlash);
  const fullPaths = relativePaths.map((path) => joinAbsolutePath(folder, path));
  const bridge = getShellBridge();

  const openMenuOn = (event: MouseEvent): void => {
    const target = resolveMenuTarget(event);
    const rows =
      target.kind === "root" || target.kind === "many" ? [] : rowsWith(model, target.path);

    setMenuTarget(rows.length > 1 ? { kind: "many", paths: rows } : target);
    menuRow.current?.removeAttribute("data-menu-open");
    menuRow.current =
      target.kind === "root"
        ? undefined
        : event
            .composedPath()
            .find(
              (node): node is HTMLElement =>
                node instanceof HTMLElement && node.dataset["type"] === "item",
            );
    menuRow.current?.setAttribute("data-menu-open", "");
  };

  return (
    <div ref={root} {...props(styles.root)}>
      {activePrompt !== null && (
        <ExplorerActionBar
          key={activePrompt.id}
          prompt={activePrompt}
          connection={connection}
          folder={folder}
          question={moveQuestion}
          onCancel={closePrompt}
          onComplete={handlePromptComplete}
        />
      )}

      {snapshot.failure !== null && (
        <div role="alert" {...props(styles.failure)}>
          {snapshot.failure}
        </div>
      )}

      {snapshot.empty && (
        <div {...props(styles.empty)}>
          <p {...props(text.sm, styles.emptyCopy)}>This folder is empty.</p>
          <Button
            size="sm"
            variant="outline"
            icon="file-add"
            onClick={() => startCreate("file", "")}
          >
            New File
          </Button>
        </div>
      )}

      <ContextMenu
        onOpenChange={(open) => {
          if (!open) menuRow.current?.removeAttribute("data-menu-open");
        }}
      >
        <ContextMenuTrigger
          render={<div {...props(styles.treeRegion)} />}
          onContextMenu={(event) => openMenuOn(event.nativeEvent)}
        >
          <FileTree
            model={model}
            onClick={(event: ReactMouseEvent<HTMLElement>) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey) return;
              const path = fileRow(event.nativeEvent)?.dataset["itemPath"];

              if (path === undefined) return;
              if (!event.altKey) onOpen(path, { inSplit: false, preview: true, focus: false });
              else if (event.detail < 2) onOpen(path, { inSplit: true, preview: false });
            }}
            onDoubleClick={(event: ReactMouseEvent<HTMLElement>) => {
              if (event.altKey) return;
              const path = fileRow(event.nativeEvent)?.dataset["itemPath"];

              if (path !== undefined) onOpen(path, { inSplit: false, preview: false });
            }}
            onFocus={() => setEntered(true)}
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

            return menuRow.current?.isConnected === true ? menuRow.current : true;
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
          {menuTarget.kind !== "many" && (
            <>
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
              <ContextMenuSeparator />
            </>
          )}
          {(menuTarget.kind === "file" || menuTarget.kind === "folder") && (
            <>
              {canReveal() && (
                <ContextMenuItem
                  icon="folder-open"
                  onClick={() => void bridge.revealInFolder(fullPaths[0] ?? folder)}
                >
                  {revealLabel(bridge.platform)}
                </ContextMenuItem>
              )}
              <ContextMenuItem
                icon="bubble"
                onClick={() => {
                  skipMenuFocusReturn.current = true;
                  addPathToChat(fullPaths[0] ?? folder, menuTarget.kind);
                }}
              >
                {menuTarget.kind === "file" ? "Add File to Chat" : "Add Folder to Chat"}
              </ContextMenuItem>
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
              <ContextMenuItem
                onClick={() => {
                  skipMenuFocusReturn.current = true;
                  void duplicate(menuTarget.path, menuTarget.kind);
                }}
              >
                Duplicate
              </ContextMenuItem>
              <ContextMenuSeparator />
            </>
          )}
          {menuTarget.kind !== "root" && (
            <>
              <ContextMenuItem icon="copy" onClick={() => writeClipboard(relativePaths.join("\n"))}>
                {menuTarget.kind === "many" ? "Copy Relative Paths" : "Copy Relative Path"}
              </ContextMenuItem>
              <ContextMenuItem onClick={() => writeClipboard(fullPaths.join("\n"))}>
                {menuTarget.kind === "many" ? "Copy Full Paths" : "Copy Full Path"}
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem
                icon="trash"
                variant="danger"
                meta="⌘⌫"
                onClick={() => {
                  skipMenuFocusReturn.current = confirmDelete;
                  void askToDelete(deleteDialog, { connection, folder }, menuPaths, deleted);
                }}
              >
                {`Delete${menuTarget.kind === "many" ? ` ${String(menuPaths.length)} Items` : ""}${confirmDelete ? "…" : ""}`}
              </ContextMenuItem>
            </>
          )}
          {menuTarget.kind === "root" && (
            <>
              <ContextMenuItem icon="copy" onClick={() => writeClipboard(fullPaths.join("\n"))}>
                Copy Full Path
              </ContextMenuItem>
              <ContextMenuItem icon="collapse" onClick={collapseAll}>
                Collapse Folders
              </ContextMenuItem>
            </>
          )}
        </ContextMenuContent>
      </ContextMenu>

      {snapshot.truncated && (
        <p role="status" {...props(text.sm, styles.truncated)}>
          This folder has too many files to list. The ones in its deepest folders are left out.
        </p>
      )}

      <MoveDialog
        question={moveQuestion}
        finalFocus={() => root.current?.querySelector("input") ?? focusedRow(model) ?? true}
      />
      <DeleteDialog
        handle={deleteDialog}
        connection={connection}
        folder={folder}
        finalFocus={() => focusedRow(model) ?? true}
        onDeleted={deleted}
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
  empty: {
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    gap: space.s2,
    paddingBlock: space.s2,
    paddingInline: space.s3,
  },
  emptyCopy: { margin: 0, color: role.contentTertiary },
  truncated: {
    margin: 0,
    paddingBlock: space.s2,
    paddingInline: space.s3,
    color: role.contentTertiary,
    textWrap: "pretty",
  },
  failure: {
    paddingBlock: space.s2,
    paddingInline: space.s3,
    color: role.contentSecondary,
    fontSize: type.fontSm,
  },
});
