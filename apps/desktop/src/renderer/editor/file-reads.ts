import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import type { WorkspaceContent } from "@nyte-ai/sdk/server";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useState } from "react";
import type { WorkbenchViewKey } from "../workbench/model.ts";
import { fileAddress } from "../workbench/paths.ts";
import type { TextFile, WriteOutcome } from "./file-document.ts";
import { errorMessage } from "../../shared/error-message.ts";

/** A file the old app's host named by its media type, shown by a viewer of its own. */
export interface MediaFile {
  readonly kind: "image" | "video" | "pdf";
  readonly path: string;
  readonly mime: string;
  readonly size: number;
  /** Names the bytes: the content's version, or its size for a file too large for `files.read`. */
  readonly version: string;
}

/**
 * What a file tab shows of its file, the old app's `Document`: text, media, or why it has none. The
 * new server reads files with `files.read`, which names text, binary bytes, a file over its limit
 * and a file that isn't there, and serves a file's bytes on `GET /api/files`; the old host's media
 * types come from the file's extension.
 */
export type FileDocument =
  | ({ readonly kind: "text" } & TextFile)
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

function mediaType(path: string): Pick<MediaFile, "kind" | "mime"> | undefined {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");

  return dot <= 0 ? undefined : MEDIA_TYPES.get(name.slice(dot + 1).toLowerCase());
}

export function fileDocument(path: string, content: WorkspaceContent): FileDocument {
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

  if (content.binary === true) return { kind: "binary", path, size: content.size };

  if (content.limit !== undefined && content.version === undefined) {
    return { kind: "large", path, size: content.size, limit: content.limit };
  }

  return { kind: "text", path, contents: content.text ?? "", version: content.version ?? "" };
}

async function followContent(
  connection: Connection,
  address: { readonly folder: string; readonly path: string },
  signal: AbortSignal,
  received: (content: WorkspaceContent) => void,
): Promise<void> {
  for await (const content of connection.watch("files.follow", address, { signal })) {
    if (signal.aborted) return;
    received(content);
  }
}

type FollowedFile =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "ready"; readonly document: FileDocument };

/**
 * Follows one open file with `files.follow`, the old app's document query refetched on each
 * `documents.watch` event: the first event is the file as it is, and each later one is the file
 * changed on disk. Mount it with a key per path; `retry` follows again after a failure.
 */
export function useFollowedFile(
  connection: Connection,
  view: WorkbenchViewKey,
  path: string,
): { readonly file: FollowedFile; readonly retry: () => void } {
  const [file, setFile] = useState<FollowedFile>({ kind: "loading" });
  const [attempt, setAttempt] = useState<{ readonly retry: () => void }>();

  useMountEffect(() => {
    let stop: AbortController | undefined;

    const follow = (): void => {
      stop?.abort();
      const current = new AbortController();
      stop = current;

      void followContent(connection, fileAddress(path, view), current.signal, (content) =>
        setFile({ kind: "ready", document: fileDocument(path, content) }),
      ).catch((cause: unknown) => {
        if (current.signal.aborted) return;
        setFile({
          kind: "failed",
          message: errorMessage(cause),
        });
      });
    };

    follow();
    setAttempt({
      retry: () => {
        setFile({ kind: "loading" });
        follow();
      },
    });

    return () => stop?.abort();
  });

  return { file, retry: () => attempt?.retry() };
}

/** `GET /api/files`: a file's bytes, named by its version so a changed file isn't read from cache. */
export function fileUrl(path: string, view: WorkbenchViewKey, version?: string): string {
  const query = new URLSearchParams(fileAddress(path, view));

  if (version !== undefined) query.set("version", version);

  return `/api/files?${query.toString()}`;
}

/** Reads a file again, for Discard Changes. */
export async function readTextFile(
  connection: Connection,
  view: WorkbenchViewKey,
  path: string,
): Promise<FileDocument> {
  return fileDocument(path, await connection.call("files.read", fileAddress(path, view)));
}

/**
 * Writes a save, the old `documents.write` with `expect`: only when the file is still the version
 * the buffer read, so a change on disk since then is a conflict that writes nothing.
 */
export async function writeTextFile(
  connection: Connection,
  view: WorkbenchViewKey,
  input: { readonly path: string; readonly contents: string; readonly version: string },
): Promise<WriteOutcome> {
  try {
    const written = await connection.call("files.write", {
      ...fileAddress(input.path, view),
      text: input.contents,
      expect: input.version,
    });

    return { kind: "saved", version: written.version };
  } catch (cause: unknown) {
    if (cause instanceof ServerError && cause.code === "conflict") return { kind: "stale" };

    if (cause instanceof ServerError && cause.code === "not_found") {
      return { kind: "missing-parent" };
    }
    throw cause;
  }
}
