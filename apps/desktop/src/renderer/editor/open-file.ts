import type { WorkbenchViewKey } from "../workbench/model.ts";
import { absolutePath, workspaceFile } from "../workbench/paths.ts";
import { fileActions } from "./file-store.ts";

export function openFile(
  folder: WorkbenchViewKey,
  path: string,
  lines?: { readonly start: number; readonly end: number },
  kind: "file" | "folder" = "file",
): void {
  const absolute = absolutePath(path, folder);

  if (kind === "folder") {
    const inside = workspaceFile(absolute, [folder]);

    if (inside !== undefined) fileActions.reveal(folder, `${inside.relative}/`);

    return;
  }

  fileActions.open(folder, {
    path: absolute,
    preview: true,
    target:
      lines === undefined
        ? undefined
        : lines.start === lines.end
          ? { kind: "position", line: lines.start }
          : { kind: "lines", lines },
  });
}
