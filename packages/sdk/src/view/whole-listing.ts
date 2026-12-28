import { ServerError } from "../server/client.ts";
import type { CallOptions, Server, WorkspaceFilesChange } from "../server/client.ts";
import { mergePaths } from "./composer-suggestions.ts";

/** Follows `files.watch` until it has listed the whole folder, yielding the listing so far after each event. */
export async function* listings(
  server: Pick<Server, "watch">,
  folder: string,
  options?: CallOptions,
): AsyncGenerator<WorkspaceFilesChange, void> {
  let held: WorkspaceFilesChange | undefined;

  for await (const event of server.watch("files.watch", { folder }, options)) {
    held = held === undefined || event.from === undefined ? event : merged(held, event);
    yield held;
    if (held.partial !== true) return;
  }
}

/** Reads the whole listing of a folder as the first event of `files.watch` gives it, with the rest of a partial one merged in. */
export async function wholeListing(
  server: Pick<Server, "watch">,
  folder: string,
  options?: CallOptions,
): Promise<WorkspaceFilesChange> {
  for await (const listing of listings(server, folder, options)) {
    if (listing.partial !== true) return listing;
  }
  options?.signal?.throwIfAborted();
  throw new ServerError("unknown", "files.watch ended before it listed the whole folder");
}

function merged(held: WorkspaceFilesChange, event: WorkspaceFilesChange): WorkspaceFilesChange {
  const files = event.files ?? [];
  const ignored = event.ignored ?? [];
  const removed = event.removed ?? [];

  return {
    cursor: event.cursor,
    root: event.root,
    files: [...mergePaths(held.files ?? [], files, new Set([...removed, ...ignored]))],
    ignored: [...mergePaths(held.ignored ?? [], ignored, new Set([...removed, ...files]))],
    unreadable: event.unreadable,
    truncated: event.truncated,
    partial: event.partial,
  };
}
