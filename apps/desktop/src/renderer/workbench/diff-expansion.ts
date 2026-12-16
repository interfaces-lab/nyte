import type { FileContents, FileDiffLoadedFiles, FileDiffMetadata } from "@nyte-ai/ui/diffs";
import type { Result, WorkspaceSide } from "@nyte-ai/sdk/server";
import { patchDigest } from "../shared/diff-view.tsx";
import type { GitComparison } from "@nyte-ai/sdk/view";

export type DiffContents = Result<"git.file">;

interface DiffExpansionSource {
  readonly readContents: (input: {
    readonly scope: GitComparison;
    readonly path: string;
  }) => Promise<DiffContents>;
  readonly root: string;
  readonly scope: GitComparison;
}

export type DiffFilesLoader = (fileDiff: FileDiffMetadata) => Promise<FileDiffLoadedFiles>;

function fileSide(
  source: DiffExpansionSource,
  path: string,
  side: "old" | "new",
  contents: string,
): FileContents {
  return {
    name: path,
    contents,
    cacheKey: `${source.root}:${source.scope.old}:${source.scope.new}:${side}:${path}:${patchDigest(contents)}`,
  };
}

function textSide(
  side: WorkspaceSide | undefined,
  path: string,
  position: "current" | "previous",
): string {
  if (side === undefined) throw new Error(`Cannot expand ${path}: it has no ${position} contents`);

  if (side.binary === true) throw new Error(`Cannot expand ${path}: the file is binary`);

  if (side.truncated === true) {
    throw new Error(`Cannot expand ${path}: the file was read only in part`);
  }

  return side.text ?? "";
}

export function createDiffFilesLoader(source: DiffExpansionSource): DiffFilesLoader {
  return async (fileDiff) => {
    const path = fileDiff.name;
    const current = await source.readContents({ scope: source.scope, path });
    const newFile = fileSide(source, path, "new", textSide(current.new, path, "current"));

    if (fileDiff.type === "rename-pure") return { oldFile: null, newFile };

    const previousPath = fileDiff.prevName ?? path;

    const old = textSide(current.old, previousPath, "previous");

    return { oldFile: fileSide(source, previousPath, "old", old), newFile };
  };
}
