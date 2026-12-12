import type { Connection } from "@nyte-ai/sdk/connect";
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

async function followChanges(
  connection: Connection,
  folder: string,
  signal: AbortSignal,
  changed: () => void,
): Promise<void> {
  for await (const change of connection.watch("files.watch", { folder }, { signal })) {
    if (change.folders.length > 0) changed();
  }
}

/**
 * A folder's files for the explorer, the old app's `useMentionFiles` kept fresh: `files.list` reads
 * them, and each `files.watch` event after the first, which names folders whose entries changed,
 * reads them again. A change that lands while a read is out reads once more when it is done.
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
    let reading = false;
    let again = false;

    const read = (): void => {
      if (reading) {
        again = true;

        return;
      }
      reading = true;
      connection
        .call("files.list", { folder })
        .then(
          (listed) => {
            if (stop.signal.aborted) return;
            const data = listed.files.map((path) =>
              mentionFile(listed.root, {
                path: path.replace(/\/$/u, ""),
                kind: path.endsWith("/") ? "directory" : "file",
              }),
            );
            setListing({ folder, data, error: null });
          },
          (cause: unknown) => {
            if (stop.signal.aborted) return;
            const error = cause instanceof Error ? cause : new Error(String(cause));
            setListing((current) => ({ folder, data: current.data, error }));
          },
        )
        .finally(() => {
          reading = false;

          if (!again || stop.signal.aborted) return;
          again = false;
          read();
        });
    };

    read();

    void followChanges(connection, folder, stop.signal, read).catch(() => undefined);

    return () => stop.abort();
  }, [connection, folder]);

  return listing.folder === folder ? listing : NOTHING;
}
