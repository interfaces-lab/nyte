import type { MentionFile } from "../feeds/use-folder-files.ts";

export interface ComposerFile {
  readonly file: File;
  readonly kind: MentionFile["kind"];
}

export function transferredFiles(transfer: Pick<DataTransfer, "items">): readonly ComposerFile[] {
  return Array.from(transfer.items).flatMap((item) => {
    const file = item.getAsFile();

    if (file === null) return [];

    return [{ file, kind: item.webkitGetAsEntry()?.isDirectory === true ? "folder" : "file" }];
  });
}
