import type { WorkspaceId } from "@nyte-ai/sdk";
import type { HostClient } from "@nyte-ai/sdk/client";
// oxlint-disable-next-line nyte-code/no-cross-package-relative-imports -- Expo autolinks local modules from modules/, and the app imports them by path
import { nyteNative } from "../../modules/nyte-native/src/nyte-native.ts";
import { needsRoot, placeInFolder } from "./link-targets.ts";
import { REPLY_IMAGE, hostFileKey, imageExtension } from "./reply-image-source.ts";
import { fileName, folderRoot } from "./reply-links.tsx";

/** An image from the chat's folder, kept in Caches: the whole file, a copy to draw, and its size. */
export interface HostImage {
  readonly full: string;
  readonly display: string;
  readonly width: number;
  readonly height: number;
}

/** Why an image in a reply can't show, worded for the line under its placeholder. */
export class ReplyImageRefusal extends Error {}

/** The query key an image in a reply is cached under while the app runs. */
export function hostImageQueryKey(
  host: string,
  folder: WorkspaceId | undefined,
  path: string,
): readonly unknown[] {
  return ["reply-image", host, folder, path];
}

/**
 * Reads the image at `path` in the chat's folder, placed the way file links are. It is kept in
 * Caches keyed by host, folder, path and the file's version, so it downloads once until it
 * changes. Rejects with a `ReplyImageRefusal` that says why when it can't show.
 */
export async function loadHostImage({
  client,
  host,
  folder,
  path,
}: {
  client: HostClient;
  host: string;
  folder: WorkspaceId | undefined;
  path: string;
}): Promise<HostImage> {
  if (folder === undefined) {
    throw new ReplyImageRefusal("This chat\u2019s folder isn\u2019t known yet.");
  }

  const root = needsRoot(path) ? await folderRoot(client, folder) : undefined;
  const place = placeInFolder(path, root);

  if (place.kind === "outside") {
    throw new ReplyImageRefusal("It\u2019s outside this chat\u2019s folder.");
  }

  if (place.kind === "folder") throw new ReplyImageRefusal("It\u2019s a folder, not an image.");

  if (!imageExtension(place.path)) throw new ReplyImageRefusal("It isn\u2019t an image.");
  const files = await client.workspace(folder).files();

  if (files.kind !== "available") throw new ReplyImageRefusal(files.reason);
  const stat = await files.api.stat(place.path);

  if (stat === null) throw new ReplyImageRefusal("It isn\u2019t in this chat\u2019s folder.");

  if (stat.kind !== "file") throw new ReplyImageRefusal("It isn\u2019t a file.");

  if (stat.size > REPLY_IMAGE.maxBytes) {
    const megabytes = Math.round(stat.size / (1024 * 1024));

    throw new ReplyImageRefusal(`It\u2019s too big to show here (${String(megabytes)} MB).`);
  }

  const key = hostFileKey([host, folder, place.path, stat.version]);
  const name = fileName(place.path);
  const file =
    nyteNative.cachedHostFile(key, name) ??
    (await keep(key, name, () => files.api.bytes(place.path)));
  const image = await nyteNative.cachedImage(file, REPLY_IMAGE.displayPixels).catch(() => {
    throw new ReplyImageRefusal("It isn\u2019t an image iOS can draw.");
  });

  return { full: file, display: image.display, width: image.width, height: image.height };
}

async function keep(
  key: string,
  name: string,
  open: () => Promise<{ chunks(): AsyncIterable<Uint8Array>; close(): Promise<void> }>,
): Promise<string> {
  const partial = nyteNative.startHostFile(key, name);

  try {
    const reader = await open();

    try {
      for await (const chunk of reader.chunks()) await nyteNative.appendHostFile(partial, chunk);
    } finally {
      await reader.close();
    }

    return nyteNative.commitHostFile(partial, name);
  } catch (cause: unknown) {
    nyteNative.discardHostFile(partial);
    throw cause;
  }
}
