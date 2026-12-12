import { attachmentUrl } from "@nyte-ai/sdk/connect";
import { nyteNative } from "../../modules/nyte-native/src/nyte-native.ts";
import { quickLook } from "../../modules/nyte-quick-look/src/nyte-quick-look.ts";
import { runQuickLookJob } from "../changes/quick-look-job.ts";
import type { QuickLookOutcome } from "../changes/quick-look-job.ts";
import type { SavedHost } from "../computers/connection.ts";
import { hostDownload, serverUrl } from "../computers/host-http.ts";

/** `GET /api/files`: a file at `path`, relative to the chat's `folder` on the server's disk. */
export function folderFileUrl(host: SavedHost, folder: string, path: string): string {
  return serverUrl(host.address, `/api/files?${new URLSearchParams({ folder, path }).toString()}`);
}

/** `GET /api/attachments`: a file a message in `chat` carries, or an image a tool returned. */
export function attachmentFileUrl(host: SavedHost, chat: string, path: string): string {
  return serverUrl(host.address, attachmentUrl(chat, path));
}

/**
 * The file at `url`, kept in Caches under `key`: downloaded once, then read from disk until the
 * key changes. Resolves its `file://` URI. Throws `TailnetHttpError` when the server refuses it.
 */
export async function keepServerFile(url: string, key: string, name: string): Promise<string> {
  const kept = nyteNative.cachedHostFile(key, name);

  if (kept !== null) return kept;
  const partial = nyteNative.startHostFile(key, name);

  try {
    await hostDownload(url, {
      file: partial,
      append: (bytes) => nyteNative.appendHostFile(partial, bytes),
    });

    return nyteNative.commitHostFile(partial, name);
  } catch (cause: unknown) {
    nyteNative.discardHostFile(partial);
    throw cause;
  }
}

/**
 * Downloads the file at `url` and shows it in Quick Look, as the only Quick Look job; see
 * `runQuickLookJob`. `path` is what the busy line names, and `owner` the view that asked.
 */
export function quickLookServerFile({
  url,
  name,
  path,
  owner,
}: {
  url: string;
  name: string;
  path: string;
  owner: string;
}): Promise<QuickLookOutcome> {
  return runQuickLookJob({
    owner,
    path,
    load: async () => {
      const local = quickLook.createFile(name);

      await hostDownload(url, {
        file: local,
        append: (bytes) => quickLook.appendFile(local, bytes),
      });

      return local;
    },
    show: (local) => quickLook.preview(local),
  });
}
