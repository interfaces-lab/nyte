import { useFileTree } from "@nyte-ai/ui/trees/react";
import type {
  ContextMenuItem,
  ContextMenuOpenContext,
  FileTreeDropResult,
  FileTreeRenameEvent,
} from "@nyte-ai/ui/trees";
import { useLayoutEffect, useRef, useState } from "react";
import { toast } from "@nyte-ai/ui/toast";
import { mentionFile } from "../lib/use-folder-files.ts";
import { setWorkbenchDrag } from "../composer/file-drop.ts";
import { PIERRE_TREE_CSS } from "@nyte-ai/ui/worker-pool";
import { treeItemHeight } from "../workbench/tree-theme.ts";
import type { SelectedWorkspace } from "../workbench/workbench-workspace.tsx";

type Naming =
  | {
      readonly kind: "file" | "folder";
      readonly placeholder: string;
      readonly workspace: string;
    }
  | undefined;

export interface ExplorerLatest {
  readonly paths: readonly string[] | undefined;
  readonly naming: Naming;
  readonly workspace: SelectedWorkspace;
}

export function useExplorerTree(
  {
    paths,
    workspace,
  }: {
    readonly paths: readonly string[] | undefined;
    readonly workspace: SelectedWorkspace;
  },
  events: {
    readonly onCreate: (kind: "file" | "folder", path: string) => void;
    readonly onRename: (event: FileTreeRenameEvent) => void;
    readonly onDrop: (event: FileTreeDropResult) => void;
    readonly onRowMenu:
      | ((item: ContextMenuItem, context: ContextMenuOpenContext) => void)
      | undefined;
  },
) {
  const [naming, setNaming] = useState<Naming>();
  const [itemHeight] = useState(treeItemHeight);

  const latest = useRef<ExplorerLatest>({ paths, naming, workspace });
  // oxlint-disable-next-line nyte-code/no-direct-effect -- the tree's callbacks run outside render and read the latest props
  useLayoutEffect(() => {
    latest.current = { paths, naming, workspace };
  });

  const { model } = useFileTree({
    paths: [],
    density: "compact",
    itemHeight,
    unsafeCSS: PIERRE_TREE_CSS,
    flattenEmptyDirectories: true,
    initialExpansion: 1,
    search: false,
    renaming: {
      canRename: (item) => item.path !== "",
      onRename: (event) => {
        const pending = latest.current.naming;

        if (
          pending !== undefined &&
          event.sourcePath.replace(/\/$/u, "") === pending.placeholder.replace(/\/$/u, "") &&
          event.isFolder === (pending.kind === "folder") &&
          pending.workspace === latest.current.workspace.path
        ) {
          setNaming(undefined);
          events.onCreate(pending.kind, event.destinationPath);

          return;
        }

        events.onRename(event);
      },
      onError: (message) => toast.add({ type: "error", title: message }),
    },
    dragAndDrop: {
      canDrag: (dragged) => {
        setWorkbenchDrag(
          dragged.map((path) =>
            mentionFile(latest.current.workspace.path, {
              path: path.replace(/\/$/u, ""),
              kind: path.endsWith("/") ? "directory" : "file",
            }),
          ),
        );

        return true;
      },
      onDropComplete: (event) => events.onDrop(event),
    },
    composition: {
      contextMenu:
        events.onRowMenu === undefined
          ? undefined
          : {
              triggerMode: "both",
              buttonVisibility: "always",
              render: () => null,
              onOpen: events.onRowMenu,
            },
    },
  });

  const startNaming = (kind: "file" | "folder", folder: string): void => {
    const taken = new Set(latest.current.paths);
    const base = kind === "file" ? "untitled" : "new-folder";

    const name =
      [base, ...Array.from({ length: 50 }, (_, index) => `${base}-${String(index + 2)}`)].find(
        (candidate) => !taken.has(`${folder}${candidate}`) && !taken.has(`${folder}${candidate}/`),
      ) ?? `${base}-${crypto.randomUUID().slice(0, 8)}`;

    const placeholder = `${folder}${name}${kind === "folder" ? "/" : ""}`;
    model.add(placeholder);
    setNaming({ kind, placeholder, workspace: latest.current.workspace.path });
    requestAnimationFrame(() => model.startRenaming(placeholder, { removeIfCanceled: true }));
  };

  return { model, latest, startNaming };
}
