import type { Connection } from "@nyte-ai/sdk/connect";
import type { FileTree, FileTreeDropResult } from "@nyte-ai/ui/trees";
import { useState } from "react";
import type { RefObject } from "react";
import { droppedRows } from "../editing/tree-drop.ts";
import { createTreeNaming } from "../editing/tree-naming.ts";
import { createRelocateQuestion, relocateRows, useUpdateImports } from "./relocate-entries.tsx";
import type { Gesture, Moved, UpdateImports } from "./relocate-entries.tsx";

interface TreeEditsOptions {
  readonly connection: Connection;
  /** The folder the tree lists now. */
  readonly folder: () => string;
  /** The tree, which is made after this hook, as its options take what the hook returns. */
  readonly tree: () => FileTree;
  /** Called once a new file or folder is made, with its path relative to the folder. */
  readonly onCreated: (kind: "file" | "folder", path: string) => void;
  /** Called with the moves a rename or a drop made on disk. */
  readonly onMoved: (moves: readonly Moved[]) => void;
}

/**
 * Makes on disk what the user does to a tree's rows: a new file or folder named in its row, a
 * rename, and a drop, which move as Update Imports on File Move says and ask with `question`.
 * `renaming` and `onDropComplete` go to the tree's options. The options are read once, as the
 * tree reads its own.
 */
export function useTreeEdits(options: TreeEditsOptions) {
  const imports = useUpdateImports(options.connection);
  const [edits] = useState(() => createTreeEdits(options, imports));

  return edits;
}

function createTreeEdits(options: TreeEditsOptions, imports: RefObject<UpdateImports>) {
  const { connection, folder, tree, onMoved } = options;
  const question = createRelocateQuestion();
  const relocate = (gesture: Gesture): void => {
    const place = { connection, folder: folder(), imports: imports.current };

    void relocateRows(tree(), question, place, gesture).then(onMoved);
  };
  const naming = createTreeNaming({
    connection,
    folder,
    onCreated: options.onCreated,
    onRename: (event) => relocate({ kind: "rename", event }),
  });

  return {
    question,
    renaming: naming.renaming,
    onDropComplete: (event: FileTreeDropResult) =>
      relocate({ kind: "drag", rows: droppedRows(event) }),
    startNaming: (
      kind: "file" | "folder",
      directory: string,
      taken = (path: string) => tree().getItem(path) !== null,
    ): void => {
      const within = directory === "" || directory.endsWith("/") ? directory : `${directory}/`;

      naming.start(tree(), kind, within, taken);
    },
  };
}
