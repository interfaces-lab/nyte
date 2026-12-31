import type { Connection } from "@nyte-ai/sdk/connect";
import { toast } from "@nyte-ai/ui/toast";
import { errorMessage } from "../../shared/error-message.ts";

/** The path of a copy beside `path`: "a.ts" is copied to "a copy.ts", then "a copy 2.ts". */
export function copyPath(
  path: string,
  kind: "file" | "folder",
  taken: (path: string) => boolean,
): string {
  const dot = kind === "file" ? path.lastIndexOf(".") : -1;
  const named = dot > path.lastIndexOf("/") + 1;
  const stem = named ? path.slice(0, dot) : path;
  const extension = named ? path.slice(dot) : "";

  return (
    [" copy", ...Array.from({ length: 50 }, (_, index) => ` copy ${String(index + 2)}`)]
      .map((suffix) => `${stem}${suffix}${extension}`)
      .find((candidate) => !taken(candidate)) ??
    `${stem} copy ${crypto.randomUUID().slice(0, 8)}${extension}`
  );
}

/** Copies a file or folder to the free path beside it and returns that path; a failure is shown and returns undefined. */
export async function duplicateEntry(
  connection: Connection,
  folder: string,
  path: string,
  kind: "file" | "folder",
  taken: (path: string) => boolean,
): Promise<string | undefined> {
  const copy = copyPath(path, kind, taken);

  try {
    await connection.call("files.copy", { folder, from: path, to: copy });
  } catch (cause: unknown) {
    toast.add({
      type: "error",
      title: `Couldn't duplicate ${path}`,
      description: errorMessage(cause),
    });

    return undefined;
  }

  return copy;
}
