import type { Connection } from "@nyte-ai/sdk/connect";
import { useFileTree } from "@nyte-ai/ui/trees/react";
import type { ContextMenuItem, ContextMenuOpenContext } from "@nyte-ai/ui/trees";
import { useLayoutEffect, useRef, useState } from "react";
import { mentionFile } from "../lib/use-folder-files.ts";
import { setWorkbenchDrag } from "../composer/file-drop.ts";
import { PIERRE_TREE_CSS } from "@nyte-ai/ui/worker-pool";
import type { Moved } from "../language/relocate-entries.tsx";
import { useTreeEdits } from "../language/tree-edits.ts";
import { treeItemHeight } from "../workbench/tree-theme.ts";
import type { SelectedWorkspace } from "../workbench/workbench-workspace.tsx";

export interface ExplorerLatest {
  readonly paths: readonly string[] | undefined;
  readonly workspace: SelectedWorkspace;
}

export function useExplorerTree(
  {
    paths,
    workspace,
    connection,
  }: {
    readonly paths: readonly string[] | undefined;
    readonly workspace: SelectedWorkspace;
    readonly connection: Connection;
  },
  events: {
    readonly onCreated: (kind: "file" | "folder", path: string) => void;
    readonly onMoved: (moves: readonly Moved[]) => void;
    readonly onRowMenu:
      | ((item: ContextMenuItem, context: ContextMenuOpenContext) => void)
      | undefined;
  },
) {
  const [itemHeight] = useState(treeItemHeight);

  const latest = useRef<ExplorerLatest>({ paths, workspace });
  // oxlint-disable-next-line nyte-code/no-direct-effect -- the tree's callbacks run outside render and read the latest props
  useLayoutEffect(() => {
    latest.current = { paths, workspace };
  });

  const edits = useTreeEdits({
    connection,
    folder: () => latest.current.workspace.path,
    tree: () => model,
    onCreated: events.onCreated,
    onMoved: events.onMoved,
  });

  const { model } = useFileTree({
    paths: [],
    density: "compact",
    itemHeight,
    unsafeCSS: PIERRE_TREE_CSS,
    flattenEmptyDirectories: true,
    initialExpansion: 1,
    search: false,
    renaming: edits.renaming,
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
      onDropComplete: edits.onDropComplete,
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

    edits.startNaming(kind, folder, (path) => taken.has(path));
  };

  return { model, latest, startNaming, question: edits.question };
}
