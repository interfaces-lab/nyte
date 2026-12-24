import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";

const TSC_RENAME_FILTER = /\.(?:[cm]?[jt]sx?|json)$/iu;

export interface MoveEntry {
  readonly from: string;
  readonly to: string;
  readonly entryKind: "file" | "folder";
}

export interface MovedEntry {
  readonly warning?: string;
}

async function served(connection: Connection, folder: string, path: string): Promise<boolean> {
  if (TSC_RENAME_FILTER.test(path)) return true;
  const status = await connection
    .call("language.status", { folder, path }, { waits: false })
    .catch(() => ({ servers: [] }));

  return status.servers.some((server) => server.state !== "missing");
}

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
