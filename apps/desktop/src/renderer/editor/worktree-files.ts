import type { WorkspaceChange } from "@nyte-ai/sdk/server";
import type { WorktreeFile } from "../workbench/change-scopes.ts";
import { fileStatus } from "../workbench/git.ts";

/**
 * The folder's changed files from a `git.watch` snapshot, by path in `folder`. git names paths from
 * the repository's root, which may be above the folder; files outside the folder are left out.
 */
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
