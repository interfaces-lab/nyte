import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import type { LanguageStatus } from "@nyte-ai/sdk/server";

const TSC_RENAME_FILTER = /\.(?:[cm]?[jt]sx?|json)$/iu;

export interface MoveEntry {
  readonly from: string;
  readonly to: string;
  readonly entryKind: "file" | "folder";
}

export interface MovedEntry {
  readonly warning?: string;
}

/** A language server that can't start, and the files it would have updated the imports of. */
export interface FailedServer {
  readonly name: string;
  readonly message: string;
  readonly paths: readonly string[];
}

async function findServer(
  connection: Connection,
  folder: string,
  path: string,
): Promise<LanguageStatus | undefined> {
  const status = await connection
    .call("language.status", { folder, path }, { waits: false })
    .catch(() => ({ servers: [] }));

  return status.servers.find((server) => server.state !== "missing");
}

async function served(connection: Connection, folder: string, path: string): Promise<boolean> {
  return TSC_RENAME_FILTER.test(path) || (await findServer(connection, folder, path)) !== undefined;
}

/**
 * The language servers of the files to move that can't start, which `language.move` refuses to move
 * a file without. `language.status` neither waits for a server nor starts a failed one again, so one
 * that isn't ready is asked for tokens first, which does both. Nothing starts one that is off
 * because the folder isn't trusted.
 */
export async function failedServers(
  connection: Connection,
  folder: string,
  moves: readonly MoveEntry[],
): Promise<readonly FailedServer[]> {
  const files = await Promise.all(
    moves
      .filter((move) => move.entryKind === "file")
      .map(async ({ from }) => ({ from, server: await findServer(connection, folder, from) })),
  );
  const started = new Map<string, { failed: LanguageStatus | undefined; paths: string[] }>();

  for (const { from, server } of files) {
    if (server === undefined || server.state === "ready") continue;
    const key = `${server.name}\0${server.root}`;
    let tried = started.get(key);

    if (tried === undefined && server.state === "untrusted") {
      tried = { failed: server, paths: [] };
      started.set(key, tried);
    }
    if (tried === undefined) {
      const ready = await connection.call("language.tokens", { folder, path: from }).then(
        () => true,
        () => false,
      );
      const now = ready ? undefined : await findServer(connection, folder, from);

      tried = { failed: now?.state === "failed" ? now : undefined, paths: [] };
      started.set(key, tried);
    }
    tried.paths.push(from);
  }

  return [...started.values()].flatMap(({ failed, paths }) =>
    failed === undefined ? [] : [{ name: failed.name, message: failed.message ?? "", paths }],
  );
}

export async function moveEntry(
  connection: Connection,
  folder: string,
  move: MoveEntry,
  updateImports = true,
): Promise<MovedEntry> {
  if (
    !updateImports ||
    move.entryKind === "folder" ||
    !(await served(connection, folder, move.from))
  ) {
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
