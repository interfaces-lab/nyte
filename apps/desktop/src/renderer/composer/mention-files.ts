import type { Connection } from "@nyte-ai/sdk/connect";
import { Type } from "typebox";
import type { Static } from "typebox";
import { useEffect, useState } from "react";

async function scanFiles(connection: Connection, folder: string): Promise<readonly MentionFile[]> {
  const listed = await connection.call("files.list", { folder });

  return listed.files.map((path) =>
    mentionFile(listed.root, {
      path: path.replace(/\/$/u, ""),
      kind: path.endsWith("/") ? "directory" : "file",
    }),
  );
}

interface MentionFilesRead {
  readonly key: string;
  readonly data?: readonly MentionFile[];
  readonly isError: boolean;
}

export function useMentionFiles(
  connection: Connection,
  folder: string | undefined,
  enabled: boolean,
): { readonly data?: readonly MentionFile[]; readonly isError: boolean } {
  const key = enabled && folder !== undefined ? folder : "";
  const [read, setRead] = useState<MentionFilesRead>({ key: "", isError: false });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- lists the folder's files once each time the composer starts needing them
  useEffect(() => {
    if (key === "") return undefined;
    let current = true;
    scanFiles(connection, key).then(
      (data) => {
        if (current) setRead({ key, data, isError: false });
      },
      () => {
        if (current) setRead({ key, isError: true });
      },
    );

    return () => {
      current = false;
    };
  }, [connection, key]);

  return read.key === key ? read : { isError: false };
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
  const kind = entry.kind === "directory" ? "folder" : "file";

  return {
    ...mentionFileAt(`${root.replace(/\/$/u, "")}/${entry.path}`, kind),
    displayPath: kind === "folder" ? `${entry.path}/` : entry.path,
  };
}

export function mentionFileAt(path: string, kind: MentionFile["kind"]): MentionFile {
  const target = kind === "folder" ? `${path}/` : path;
  const url = new URL("file://");
  url.pathname = target.replaceAll(
    /[%\\\n\r\t()]/gu,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`,
  );
  const name = path.split("/").at(-1) ?? "";

  return {
    kind,
    path: target,
    url: url.href,
    displayPath: target,
    label: name === "" ? "/" : `${name}${kind === "folder" ? "/" : ""}`,
  };
}
