import { nyteNative } from "../../modules/nyte-native/src/nyte-native.ts";
import type { StoreFile } from "@nyte-ai/sdk/server";
import { TailnetHttpError } from "../../modules/nyte-tailscale/src/tailnet-http.ts";
import type { SavedHost } from "../computers/connection.ts";
import { hostHead } from "../computers/host-http.ts";
import { fileName, placeInFolder } from "./link-targets.ts";
import { REPLY_IMAGE, hostFileKey, imageExtension } from "./reply-image-source.ts";
import { attachmentFileUrl, folderFileUrl, keepServerFile } from "./server-files.ts";

export interface HostImage {
  readonly full: string;
  readonly display: string;
  readonly width: number;
  readonly height: number;
}

export class ReplyImageRefusal extends Error {}

export class ImageRemoved extends Error {}

export function hostImageQueryKey(
  host: string,
  folder: string | undefined,
  path: string,
): readonly unknown[] {
  return ["reply-image", host, folder, path];
}

export function attachmentQueryKey(host: string, chat: string, path: string): readonly unknown[] {
  return ["attachment", host, chat, path];
}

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

/** Returns the uploaded image or the local preview kept while a resized copy arrives. */
export function cachedAttachment(host: string, chat: string, file: StoreFile): string | null {
  const key = hostFileKey([host, chat, file.path]);
  return (
    nyteNative.cachedHostFile(key, file.name) ??
    nyteNative.cachedHostFile(key, `${file.name}.preview`)
  );
}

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
