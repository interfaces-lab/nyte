import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";

const TSC_RENAME_FILTER = /\.(?:[cm]?[jt]sx?|json)$/iu;

/** A file or folder to move, by its paths in the folder. */
export interface MoveEntry {
  /** Where the entry is now. */
  readonly from: string;
  /** Where it goes. */
  readonly to: string;
  /** Whether the entry is a file or a folder. */
  readonly entryKind: "file" | "folder";
}

/** A move that happened, with what went wrong after it when the servers didn't update all that refers to it. */
export interface MovedEntry {
  /** The server's message when the files that refer to the entry weren't all updated. */
  readonly warning?: string;
}

async function served(connection: Connection, folder: string, path: string): Promise<boolean> {
  if (TSC_RENAME_FILTER.test(path)) return true;
  const status = await connection
    .call("language.status", { folder, path })
    .catch(() => ({ servers: [] }));

  return status.servers.some((server) => server.state !== "missing");
}

/**
 * Moves a file or folder in the folder. A file a language server serves moves with `language.move`, so its imports
 * follow it. That move refuses, and nothing moves, while the file has unsaved changes. Folders, and files no server
 * serves, move as they are. Throws when nothing moved. A move whose follow-up edits failed resolves with a warning.
 */
export async function moveEntry(
  connection: Connection,
  folder: string,
  move: MoveEntry,
): Promise<MovedEntry> {
  if (move.entryKind === "folder" || !(await served(connection, folder, move.from))) {
    await connection.call("files.move", { folder, from: move.from, to: move.to });

    return {};
  }

  try {
    await connection.call("language.move", { folder, from: move.from, to: move.to });

    return {};
  } catch (cause: unknown) {
    if (
      cause instanceof ServerError &&
      cause.code === "conflict" &&
      cause.message.includes("wasn't all updated")
    ) {
      return { warning: cause.message };
    }
    throw cause;
  }
}
