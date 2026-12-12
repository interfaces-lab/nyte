import type {
  ContextMenuItem,
  FileTree,
  FileTreeDropResult,
  FileTreeRenameEvent,
} from "@nyte-ai/ui/trees";
import type { RefObject } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import { toast } from "@nyte-ai/ui/toast";
import type { WorkbenchViewKey } from "../workbench/model.ts";
import type { ExplorerLatest } from "./explorer-tree.ts";
import { fileActions } from "./file-store.ts";

/** The tree, view and latest values the explorer's file operations act on. */
export interface Explorer {
  readonly model: FileTree;
  readonly viewKey: WorkbenchViewKey;
  readonly latest: RefObject<ExplorerLatest>;
  readonly connection: Connection;
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/** The absolute path of a workspace-relative path, once the explorer has a workspace. */
export function absolute(explorer: Explorer, relative: string): string | undefined {
  const root = explorer.latest.current.workspace?.path;

  if (root === undefined) return undefined;

  return `${root.replace(/\/$/u, "")}/${relative.replace(/\/$/u, "")}`;
}

async function applyChange(
  explorer: Explorer,
  change: (connection: Connection, folder: string) => Promise<unknown>,
): Promise<string | undefined> {
  const folder = explorer.latest.current.workspace?.path;

  if (folder === undefined) return "No folder is open.";

  return change(explorer.connection, folder).then(() => undefined, errorMessage);
}

/** Moves an entry the tree renamed, and puts it back if the server refuses. */
export async function rename(explorer: Explorer, event: FileTreeRenameEvent): Promise<void> {
  const from = bare(event.sourcePath);
  const to = bare(event.destinationPath);

  const failure = await applyChange(explorer, (connection, folder) =>
    connection.call("files.move", { folder, from, to }),
  );

  if (failure !== undefined) {
    explorer.model.move(event.destinationPath, event.sourcePath);
    toast.add({ type: "error", title: `Couldn't rename ${from}`, description: failure });

    return;
  }

  const source = absolute(explorer, from);
  const target = absolute(explorer, to);

  if (source !== undefined && target !== undefined) {
    fileActions.moved(explorer.viewKey, [{ from: source, to: target }]);
  }
}

/** Moves the entries dropped on the tree, and puts them back if the server refuses. */
export async function drop(explorer: Explorer, event: FileTreeDropResult): Promise<void> {
  const folder = event.target.kind === "directory" ? (event.target.directoryPath ?? "") : "";

  const moves = event.draggedPaths
    .map((path) => ({ path, to: `${folder}${path.slice(bare(path).lastIndexOf("/") + 1)}` }))
    .filter((move) => move.to !== move.path);

  if (moves.length === 0) return;

  const done: typeof moves = [];

  const failure = await applyChange(explorer, async (connection, root) => {
    for (const move of moves) {
      await connection.call("files.move", {
        folder: root,
        from: bare(move.path),
        to: bare(move.to),
      });
      done.push(move);
    }
  });

  if (failure !== undefined) {
    for (const move of moves) if (!done.includes(move)) explorer.model.move(move.to, move.path);
    const names = moves.filter((move) => !done.includes(move)).map((move) => bare(move.path));

    toast.add({
      type: "error",
      title: `Couldn't move ${names.length === 1 ? names.join("") : `${String(names.length)} items`}`,
      description: failure,
    });
  }

  fileActions.moved(
    explorer.viewKey,
    done.flatMap((move) => {
      const from = absolute(explorer, bare(move.path));
      const to = absolute(explorer, bare(move.to));

      return from === undefined || to === undefined ? [] : [{ from, to }];
    }),
  );
}

/** Creates the file or folder a new tree row was named, and opens a new file. */
export async function createEntry(
  explorer: Explorer,
  kind: "file" | "folder",
  path: string,
): Promise<void> {
  const target = absolute(explorer, bare(path));

  if (target === undefined) return;

  const failure = await applyChange(explorer, (connection, folder) =>
    kind === "folder"
      ? connection.call("files.mkdir", { folder, path: bare(path) })
      : connection
          .call("files.write", { folder, path: bare(path), text: "", expect: "absent" })
          .catch((cause: unknown) => {
            throw cause instanceof ServerError && cause.code === "conflict"
              ? new Error("A file with that name already exists.")
              : cause;
          }),
  );

  if (failure !== undefined) {
    explorer.model.remove(path, { recursive: true });
    toast.add({ type: "error", title: `Couldn't create ${bare(path)}`, description: failure });

    return;
  }

  if (kind === "file") fileActions.open(explorer.viewKey, { path: target });
}

/** Copies an entry beside itself and hands the copy's row path to `onCopied`. */
export async function duplicate(
  explorer: Explorer,
  item: ContextMenuItem,
  onCopied: (path: string) => void,
): Promise<void> {
  const path = bare(item.path);

  const taken = new Set(
    (explorer.latest.current.files ?? []).map((entry) => bare(entry.displayPath)),
  );

  const dot = item.kind === "file" ? path.lastIndexOf(".") : -1;
  const named = dot > path.lastIndexOf("/") + 1;
  const stem = named ? path.slice(0, dot) : path;
  const extension = named ? path.slice(dot) : "";

  const copy =
    [" copy", ...Array.from({ length: 50 }, (_, index) => ` copy ${String(index + 2)}`)]
      .map((suffix) => `${stem}${suffix}${extension}`)
      .find((candidate) => !taken.has(candidate)) ??
    `${stem} copy ${crypto.randomUUID().slice(0, 8)}${extension}`;

  const failure = await applyChange(explorer, (connection, folder) =>
    connection.call("files.copy", { folder, from: path, to: copy }),
  );

  if (failure !== undefined) {
    toast.add({ type: "error", title: `Couldn't duplicate ${path}`, description: failure });

    return;
  }

  onCopied(`${copy}${item.kind === "directory" ? "/" : ""}`);
  const target = absolute(explorer, copy);

  if (item.kind === "file" && target !== undefined) {
    fileActions.open(explorer.viewKey, { path: target, preview: true });
  }
}

/**
 * Moves an entry to the Trash. The old host held a deleted entry for an Undo toast; the server's
 * `files.remove` moves it to the user's Trash, where it can be put back from.
 */
export async function remove(explorer: Explorer, item: ContextMenuItem): Promise<void> {
  const path = bare(item.path);
  const name = path.split("/").at(-1) ?? path;

  const failure = await applyChange(explorer, (connection, folder) =>
    connection.call("files.remove", { folder, paths: [path] }),
  );

  if (failure !== undefined) {
    toast.add({ type: "error", title: `Couldn't delete ${path}`, description: failure });

    return;
  }

  toast.add({ title: `Moved ${name} to the Trash`, timeout: 6000 });
}

function bare(path: string): string {
  return path.replace(/\/$/u, "");
}
