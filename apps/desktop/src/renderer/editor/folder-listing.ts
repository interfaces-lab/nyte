import type { Connection } from "@nyte-ai/sdk/connect";
import { mergePaths } from "@nyte-ai/sdk/view";
import { useEffect, useState } from "react";

/** What a folder holds, each path relative to it and a folder's ending in "/". */
export interface FolderListing {
  readonly paths: readonly string[] | undefined;
  /** Only the first rows are here, or none. */
  readonly loading: boolean;
  readonly files: readonly string[];
  readonly error: Error | null;
}

const NOTHING: FolderListing = {
  paths: undefined,
  loading: true,
  files: [],
  error: null,
};

async function followListing(
  connection: Connection,
  folder: string,
  signal: AbortSignal,
  show: (paths: readonly string[], loading: boolean) => void,
): Promise<void> {
  let paths: readonly string[] | undefined;
  let partial = true;

  connection.call("files.list", { folder }, { signal }).then(
    ({ files = [] }) => {
      if (paths === undefined) show(files, true);
    },
    () => undefined,
  );

  for await (const change of connection.watch("files.watch", { folder }, { signal })) {
    const added = change.files ?? [];
    const next =
      change.from === undefined
        ? added
        : mergePaths(
            paths ?? [],
            added,
            new Set([...(change.ignored ?? []), ...(change.removed ?? [])]),
          );

    if (next === paths && partial === (change.partial === true)) continue;
    paths = next;
    partial = change.partial === true;
    show(paths, partial);
  }
}

export function useFolderListing(connection: Connection, folder: string): FolderListing {
  const [listing, setListing] = useState({ folder, ...NOTHING });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- follows the folder's files on the server while the explorer shows them
  useEffect(() => {
    const stop = new AbortController();

    void followListing(connection, folder, stop.signal, (paths, loading) =>
      setListing({
        folder,
        paths,
        loading,
        files: paths.filter((path) => !path.endsWith("/")),
        error: null,
      }),
    ).catch((cause: unknown) => {
      if (stop.signal.aborted) return;
      const error = cause instanceof Error ? cause : new Error(String(cause));
      setListing((current) => ({
        ...(current.folder === folder ? current : NOTHING),
        folder,
        error,
      }));
    });

    return () => stop.abort();
  }, [connection, folder]);

  return listing.folder === folder ? listing : NOTHING;
}
