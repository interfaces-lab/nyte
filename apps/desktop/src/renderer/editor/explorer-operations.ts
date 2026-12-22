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
import { absolutePath } from "../workbench/paths.ts";
import type { ExplorerLatest } from "./explorer-tree.ts";
import { fileActions } from "./file-store.ts";
import { saveDrop } from "../editing/tree-drop.ts";
import { errorMessage } from "../../shared/error-message.ts";

export interface Explorer {
  readonly model: FileTree;
  readonly viewKey: WorkbenchViewKey;
  readonly latest: RefObject<ExplorerLatest>;
  readonly connection: Connection;
}

export function absolute(explorer: Explorer, relative: string): string {
  return absolutePath(relative, explorer.latest.current.workspace.path);
}

async function applyChange(
  explorer: Explorer,
  change: (connection: Connection, folder: string) => Promise<unknown>,
): Promise<string | undefined> {
  return change(explorer.connection, explorer.latest.current.workspace.path).then(
    () => undefined,
    errorMessage,
  );
}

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

  fileActions.moved(explorer.viewKey, [
    { from: absolute(explorer, from), to: absolute(explorer, to) },
  ]);
}

export async function drop(explorer: Explorer, event: FileTreeDropResult): Promise<void> {
  const folder = explorer.latest.current.workspace.path;

  const moves = await saveDrop(explorer.model, event, (move) =>
    explorer.connection.call("files.move", { folder, from: move.from, to: move.to }),
  );

  fileActions.moved(
    explorer.viewKey,
    moves.map((move) => ({
      from: absolute(explorer, move.from),
      to: absolute(explorer, move.to),
    })),
  );
}

export async function createEntry(
  explorer: Explorer,
  kind: "file" | "folder",
  path: string,
): Promise<void> {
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

  if (kind === "file") fileActions.open(explorer.viewKey, { path: absolute(explorer, path) });
}

export async function duplicate(
  explorer: Explorer,
  item: ContextMenuItem,
  onCopied: (path: string) => void,
): Promise<void> {
  const path = bare(item.path);

  const taken = new Set(explorer.latest.current.paths?.map(bare));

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

  if (item.kind === "file") {
    fileActions.open(explorer.viewKey, { path: absolute(explorer, copy), preview: true });
  }
}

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
