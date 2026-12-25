import { diffLines } from "@nyte-ai/sdk/view";
import type { DiffLine } from "@nyte-ai/sdk/view";
import type { FileChange, FileGroup } from "./diff-lines.ts";

const LINE_LIMIT = 400;

const OPEN_FILES = 3;

export type FileView = "closed" | "head" | "whole";

export interface FileSection {
  readonly key: string;
  readonly file: FileChange;
  readonly heading: { readonly title: string; readonly count: number } | undefined;
  readonly opensCard: boolean;
  readonly closesCard: boolean;
  readonly view: FileView | undefined;
  readonly hidden: number;
  readonly data: readonly DiffLine[];
}

export function fileSections({
  groups,
  views,
  initialPath,
}: {
  groups: readonly FileGroup[];
  views: ReadonlyMap<string, FileView>;
  initialPath: string | undefined;
}): FileSection[] {
  const fileCount = groups.reduce((count, group) => count + group.files.length, 0);

  return groups.flatMap((group) =>
    group.files.map((file, index): FileSection => {
      const view = viewFor(file, views, fileCount > OPEN_FILES && file.path !== initialPath);
      const shared = group.title !== undefined;

      return {
        key: file.key,
        file,
        heading:
          group.title === undefined || index > 0
            ? undefined
            : { title: group.title, count: group.files.length },
        opensCard: !shared || index === 0,
        closesCard: !shared || index === group.files.length - 1,
        view,
        hidden: view === "head" ? Math.max(0, file.lineCount - LINE_LIMIT) : 0,
        data: shownLines(file, view),
      };
    }),
  );
}

function viewFor(
  file: FileChange,
  views: ReadonlyMap<string, FileView>,
  startsClosed: boolean,
): FileView | undefined {
  if (file.hunks.length === 0) return undefined;

  return views.get(file.key) ?? (startsClosed ? "closed" : "head");
}

function shownLines(file: FileChange, view: FileView | undefined): readonly DiffLine[] {
  if (view === undefined || view === "closed") return [];

  return diffLines(file.hunks, view === "head" ? LINE_LIMIT : Number.POSITIVE_INFINITY);
}
