import type { Connection } from "@nyte-ai/sdk/connect";
import { comparePaths } from "@nyte-ai/sdk/view";
import { useEffect, useState } from "react";
import { mentionFile } from "../feeds/use-folder-files.ts";
import type { MentionFile } from "../feeds/use-folder-files.ts";

export interface FolderListing {
  readonly data: readonly MentionFile[] | undefined;
  readonly error: Error | null;
}

interface KeyedListing extends FolderListing {
  readonly folder: string | undefined;
}

const NOTHING: FolderListing = { data: undefined, error: null };

async function followListing(
  connection: Connection,
  folder: string,
  signal: AbortSignal,
  show: (data: readonly MentionFile[]) => void,
): Promise<void> {
  let data: readonly MentionFile[] = [];

  for await (const change of connection.watch("files.watch", { folder }, { signal })) {
    const added = (change.files ?? []).map((path) =>
      mentionFile(change.root, {
        path: path.replace(/\/$/u, ""),
        kind: path.endsWith("/") ? "directory" : "file",
      }),
    );

    if (change.from === undefined) {
      data = added;
    } else {
      const left = new Set([...(change.ignored ?? []), ...(change.removed ?? [])]);
      const kept = left.size === 0 ? data : data.filter((file) => !left.has(file.displayPath));
      const merged: MentionFile[] = [];
      let at = 0;

      for (const file of added) {
        for (
          let held = kept[at];
          held !== undefined && comparePaths(held.displayPath, file.displayPath) < 0;
          held = kept[++at]
        ) {
          merged.push(held);
        }
        if (kept[at]?.displayPath !== file.displayPath) merged.push(file);
      }

      if (merged.length === 0 && kept === data) continue;
      data = merged.concat(kept.slice(at));
    }

    show(data);
  }
}

/**
 * A folder's files for the explorer, kept fresh by `files.watch`. The first event lists the whole
 * folder, and each later one names the paths that joined or left it, which are merged into the
 * list. The files stay in the server's path order. If the watch fails, the last files stay and
 * `error` says why.
 */
export function useFolderListing(
  connection: Connection,
  folder: string | undefined,
): FolderListing {
  const [listing, setListing] = useState<KeyedListing>({ folder: undefined, ...NOTHING });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- follows the folder's files on the server while the explorer shows them
  useEffect(() => {
    if (folder === undefined) return undefined;
    const stop = new AbortController();

    void followListing(connection, folder, stop.signal, (data) =>
      setListing({ folder, data, error: null }),
    ).catch((cause: unknown) => {
      if (stop.signal.aborted) return;
      const error = cause instanceof Error ? cause : new Error(String(cause));
      setListing((current) => ({ folder, data: current.data, error }));
    });

    return () => stop.abort();
  }, [connection, folder]);

  return listing.folder === folder ? listing : NOTHING;
}
