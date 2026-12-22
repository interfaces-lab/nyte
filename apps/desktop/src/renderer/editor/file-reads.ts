import type { Connection } from "@nyte-ai/sdk/connect";
import type { WorkspaceContent } from "@nyte-ai/sdk/server";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useState } from "react";
import type { WorkbenchViewKey } from "../workbench/model.ts";
import { fileAddress } from "../workbench/paths.ts";
import { errorMessage } from "../../shared/error-message.ts";

export interface MediaFile {
  readonly kind: "image" | "video" | "pdf";
  readonly path: string;
  readonly mime: string;
  readonly size: number;
  readonly version: string;
}

export type FileDocument =
  | MediaFile
  | { readonly kind: "binary"; readonly path: string; readonly size: number }
  | {
      readonly kind: "large";
      readonly path: string;
      readonly size: number;
      readonly limit: number;
    }
  | { readonly kind: "missing"; readonly path: string };

const MEDIA_TYPES: ReadonlyMap<string, Pick<MediaFile, "kind" | "mime">> = new Map([
  ["png", { kind: "image", mime: "image/png" }],
  ["jpg", { kind: "image", mime: "image/jpeg" }],
  ["jpeg", { kind: "image", mime: "image/jpeg" }],
  ["gif", { kind: "image", mime: "image/gif" }],
  ["webp", { kind: "image", mime: "image/webp" }],
  ["avif", { kind: "image", mime: "image/avif" }],
  ["bmp", { kind: "image", mime: "image/bmp" }],
  ["ico", { kind: "image", mime: "image/x-icon" }],
  ["mp4", { kind: "video", mime: "video/mp4" }],
  ["m4v", { kind: "video", mime: "video/x-m4v" }],
  ["mov", { kind: "video", mime: "video/quicktime" }],
  ["webm", { kind: "video", mime: "video/webm" }],
  ["ogv", { kind: "video", mime: "video/ogg" }],
  ["pdf", { kind: "pdf", mime: "application/pdf" }],
]);

export function mediaType(path: string): Pick<MediaFile, "kind" | "mime"> | undefined {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");

  return dot <= 0 ? undefined : MEDIA_TYPES.get(name.slice(dot + 1).toLowerCase());
}

function fileDocument(path: string, content: WorkspaceContent): FileDocument {
  if (content.absent === true) return { kind: "missing", path };
  const media = mediaType(path);

  if (media !== undefined) {
    return {
      ...media,
      path,
      size: content.size,
      version: content.version ?? `${String(content.size)}b`,
    };
  }

  return content.limit === undefined
    ? { kind: "binary", path, size: content.size }
    : { kind: "large", path, size: content.size, limit: content.limit };
}

async function followContent(
  connection: Connection,
  address: { readonly folder: string; readonly path: string },
  signal: AbortSignal,
  received: (content: WorkspaceContent) => void,
): Promise<void> {
  for await (const content of connection.watch("files.follow", address, { signal })) {
    received(content);
  }
}

type FollowedFile =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "ready"; readonly document: FileDocument };

export function useFollowedFile(
  connection: Connection,
  view: WorkbenchViewKey,
  path: string,
): FollowedFile {
  const [file, setFile] = useState<FollowedFile>({ kind: "loading" });

  useMountEffect(() => {
    const stop = new AbortController();

    followContent(connection, fileAddress(path, view), stop.signal, (content) =>
      setFile({ kind: "ready", document: fileDocument(path, content) }),
    ).catch((cause: unknown) => {
      if (!stop.signal.aborted) setFile({ kind: "failed", message: errorMessage(cause) });
    });

    return () => stop.abort();
  });

  return file;
}
