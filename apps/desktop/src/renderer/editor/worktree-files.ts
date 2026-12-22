import type { WorkspaceChange } from "@nyte-ai/sdk/server";
import { fileStatus } from "@nyte-ai/sdk/view";
import type { WorktreeFile } from "@nyte-ai/sdk/view";

export function worktreeFiles(status: WorkspaceChange, folder: string): readonly WorktreeFile[] {
  const root = status.repository?.root ?? folder;
  const inside = folder.startsWith(`${root}/`) ? `${folder.slice(root.length + 1)}/` : "";

  return status.files
    .flatMap((file): WorktreeFile[] =>
      file.path.startsWith(inside)
        ? [
            {
              path: file.path.slice(inside.length),
              kind: fileStatus(file.status),
              ...(file.from === undefined ? {} : { from: file.from }),
            },
          ]
        : [],
    )
    .sort((left, right) => left.path.localeCompare(right.path));
}
