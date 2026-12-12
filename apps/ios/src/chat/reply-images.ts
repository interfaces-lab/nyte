import { nyteNative } from "../../modules/nyte-native/src/nyte-native.ts";
import { TailnetHttpError } from "../../modules/nyte-tailscale/src/tailnet-http.ts";
import type { SavedHost } from "../computers/connection.ts";
import { hostHead } from "../computers/host-http.ts";
import { fileName, placeInFolder } from "./link-targets.ts";
import { REPLY_IMAGE, hostFileKey, imageExtension } from "./reply-image-source.ts";
import { attachmentFileUrl, folderFileUrl, keepServerFile } from "./server-files.ts";

/** An image kept in Caches: the whole file, a copy to draw, and its size. */
export interface HostImage {
  readonly full: string;
  readonly display: string;
  readonly width: number;
  readonly height: number;
}

/** Why an image in a reply can't show, worded for the line under its placeholder. */
export class ReplyImageRefusal extends Error {}

/** The server no longer keeps an image a message carried: storage maintenance removed it. */
export class ImageRemoved extends Error {}

/** The query key an image from the chat's folder is cached under while the app runs. */
export function hostImageQueryKey(
  host: string,
  folder: string | undefined,
  path: string,
): readonly unknown[] {
  return ["reply-image", host, folder, path];
}

/** The query key an image a message or a tool carried is cached under while the app runs. */
export function attachmentQueryKey(host: string, chat: string, path: string): readonly unknown[] {
  return ["attachment", host, chat, path];
}

/**
 * Reads the image at `path` in the chat's folder, placed the way file links are. It is kept in
 * Caches keyed by server, folder, path and the file's version, so it downloads once until it
 * changes. Rejects with a `ReplyImageRefusal` that says why when it can't show.
 */
export async function loadHostImage({
  host,
  folder,
  path,
}: {
  host: SavedHost;
  folder: string | undefined;
  path: string;
}): Promise<HostImage> {
  if (folder === undefined) {
    throw new ReplyImageRefusal("This chat\u2019s folder isn\u2019t known yet.");
  }

  const place = placeInFolder(path, folder);

  if (place.kind === "outside") {
    throw new ReplyImageRefusal("It\u2019s outside this chat\u2019s folder.");
  }

  if (place.kind === "folder") throw new ReplyImageRefusal("It\u2019s a folder, not an image.");

  if (!imageExtension(place.path)) throw new ReplyImageRefusal("It isn\u2019t an image.");
  const url = folderFileUrl(host, folder, place.path);
  const head = await hostHead(url).catch((cause: unknown) => {
    if (cause instanceof TailnetHttpError && cause.status === 404) {
      throw new ReplyImageRefusal("It isn\u2019t in this chat\u2019s folder.");
    }

    throw cause;
  });

  if (head.size !== undefined && head.size > REPLY_IMAGE.maxBytes) {
    const megabytes = Math.round(head.size / (1024 * 1024));

    throw new ReplyImageRefusal(`It\u2019s too big to show here (${String(megabytes)} MB).`);
  }

  const version = `${head.modified ?? ""}:${String(head.size ?? "")}`;
  const key = hostFileKey([host.id, folder, place.path, version]);

  return drawable(await keepServerFile(url, key, fileName(place.path)));
}

/**
 * Reads an image a message in `chat` carried, or a tool returned, from `/api/attachments`. It is
 * kept in Caches, since the server never changes a kept file. Rejects with `ImageRemoved` when
 * the server answers 404, as it does once it no longer keeps the file.
 */
export async function loadAttachment({
  host,
  chat,
  path,
  name,
}: {
  host: SavedHost;
  chat: string;
  path: string;
  name: string;
}): Promise<HostImage> {
  const key = hostFileKey([host.id, chat, path]);
  const file = await keepServerFile(attachmentFileUrl(host, chat, path), key, name).catch(
    (cause: unknown) => {
      if (cause instanceof TailnetHttpError && cause.status === 404) throw new ImageRemoved();

      throw cause;
    },
  );

  return drawable(file);
}

async function drawable(file: string): Promise<HostImage> {
  const image = await nyteNative.cachedImage(file, REPLY_IMAGE.displayPixels).catch(() => {
    throw new ReplyImageRefusal("It isn\u2019t an image iOS can draw.");
  });

  return { full: file, display: image.display, width: image.width, height: image.height };
}
