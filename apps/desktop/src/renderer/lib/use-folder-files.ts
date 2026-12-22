import type { Connection } from "@nyte-ai/sdk/connect";
import { first } from "@nyte-ai/sdk/server";
import { mentionPath, mentionPaths } from "@nyte-ai/sdk/view";
import { Type } from "typebox";
import type { Static } from "typebox";
import { useSyncExternalStore } from "react";
import { listenerSet } from "./listener-set.ts";

export interface MentionFiles {
  readonly data?: readonly MentionFile[];
  readonly isError: boolean;
  readonly load: () => void;
}

interface FolderFiles {
  readonly subscribe: (listener: () => void) => () => void;
  readonly get: () => MentionFiles;
}

const FRESH_MS = 10_000;

const NOTHING: MentionFiles = { isError: false, load: () => undefined };

const NO_FOLDER: FolderFiles = { subscribe: () => () => undefined, get: () => NOTHING };

const folders = new WeakMap<Connection, Map<string, FolderFiles>>();

function folderFiles(connection: Connection, folder: string): FolderFiles {
  const known = folders.get(connection) ?? new Map<string, FolderFiles>();
  folders.set(connection, known);
  const held = known.get(folder);
  if (held !== undefined) return held;

  const listeners = listenerSet();
  let listed: { readonly root: string; readonly files: readonly string[] } | undefined;
  let readAt = -Infinity;
  let reading = false;
  let current: MentionFiles = { isError: false, load };

  function load(): void {
    if (reading || Date.now() - readAt < FRESH_MS) return;
    reading = true;
    readAt = Date.now();
    first(connection, "files.watch", { folder })
      .then(
        ({ root, files = [] }) => {
          const kept = listed?.files;
          if (
            listed?.root === root &&
            kept?.length === files.length &&
            files.every((path, index) => path === kept[index])
          ) {
            return;
          }
          listed = { root, files };
          const data = mentionPaths(root, files).map((mention) => ({
            ...mention,
            url: fileUrl(mention.path),
          }));
          current = { data, isError: false, load };
        },
        () => {
          readAt = -Infinity;
          current = { data: current.data, isError: current.data === undefined, load };
        },
      )
      .finally(() => {
        reading = false;
        listeners.notify();
      });
  }

  const files: FolderFiles = { subscribe: listeners.subscribe, get: () => current };
  known.set(folder, files);

  return files;
}

export function useMentionFiles(connection: Connection, folder: string | undefined): MentionFiles {
  const files = folder === undefined ? NO_FOLDER : folderFiles(connection, folder);

  return useSyncExternalStore(files.subscribe, files.get);
}

export const mentionFileSchema = Type.ReadonlyObject(
  Type.Object({
    kind: Type.Union([Type.Literal("file"), Type.Literal("folder")]),
    path: Type.String(),
    url: Type.String(),
    displayPath: Type.String(),
    label: Type.String(),
  }),
);

export type MentionFile = Static<typeof mentionFileSchema>;

export function mentionFile(
  root: string,
  entry: { readonly path: string; readonly kind: "file" | "directory" },
): MentionFile {
  const mention = mentionPath(root, entry);

  return { ...mention, url: fileUrl(mention.path) };
}

export function mentionFileAt(path: string, kind: MentionFile["kind"]): MentionFile {
  const target = kind === "folder" ? `${path}/` : path;
  const name = path.split("/").at(-1) ?? "";

  return {
    kind,
    path: target,
    url: fileUrl(target),
    displayPath: target,
    label: name === "" ? "/" : `${name}${kind === "folder" ? "/" : ""}`,
  };
}

function fileUrl(path: string): string {
  const url = new URL("file://");
  url.pathname = path.replaceAll(
    /[%\\\n\r\t()]/gu,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`,
  );

  return url.href;
}
