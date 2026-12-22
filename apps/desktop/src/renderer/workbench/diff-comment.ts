import type { FileDiffMetadata } from "@nyte-ai/ui/diffs";
import type { CommentLines } from "../shared/comment-box.tsx";

type Side = "additions" | "deletions";

export interface PickedLines {
  readonly start: number;
  readonly side?: Side;
  readonly end: number;
  readonly endSide?: Side;
}

export interface DiffComment {
  readonly id: string;
  readonly path: string;
  readonly lines: CommentLines;
  readonly code: string;
  readonly unfolded: boolean;
}

export type PickedCode = Pick<DiffComment, "lines" | "code" | "unfolded">;

interface SideBlock {
  readonly first: number;
  readonly lines: readonly string[];
}

export const diffSide = (side: CommentLines["side"]): Side =>
  side === "new" ? "additions" : "deletions";

function sideBlocks(diff: FileDiffMetadata, side: CommentLines["side"]): readonly SideBlock[] {
  if (!diff.isPartial) {
    return [{ first: 1, lines: side === "new" ? diff.additionLines : diff.deletionLines }];
  }

  return diff.hunks.map((hunk) =>
    side === "new"
      ? {
          first: hunk.additionStart,
          lines: diff.additionLines.slice(
            hunk.additionLineIndex,
            hunk.additionLineIndex + hunk.additionCount,
          ),
        }
      : {
          first: hunk.deletionStart,
          lines: diff.deletionLines.slice(
            hunk.deletionLineIndex,
            hunk.deletionLineIndex + hunk.deletionCount,
          ),
        },
  );
}

function codeOn(diff: FileDiffMetadata, { side, start, end }: CommentLines): string {
  return sideBlocks(diff, side)
    .flatMap(({ first, lines }) =>
      lines.filter((_, at) => first + at >= start && first + at <= end),
    )
    .join("");
}

function newSideLines(diff: FileDiffMetadata, old: number): readonly number[] {
  let shift = 0;

  for (const hunk of diff.hunks) {
    if (old < hunk.deletionStart) break;

    for (const part of hunk.hunkContent) {
      const oldFrom = hunk.deletionStart + part.deletionLineIndex - hunk.deletionLineIndex;
      const newFrom = hunk.additionStart + part.additionLineIndex - hunk.additionLineIndex;
      const oldCount = part.type === "context" ? part.lines : part.deletions;

      if (old < oldFrom || old >= oldFrom + oldCount) continue;
      if (part.type === "context") return [newFrom + old - oldFrom];

      return part.additions === 0 ? [] : [newFrom, newFrom + part.additions - 1];
    }
    shift = hunk.additionStart + hunk.additionCount - hunk.deletionStart - hunk.deletionCount;
  }

  return [old + shift];
}

export function commentAt(diff: FileDiffMetadata, picked: PickedLines): PickedCode | undefined {
  const from = picked.side ?? "additions";
  const to = picked.endSide ?? from;
  const oneSided = from === to;
  const onNewSide = (side: Side, line: number): readonly number[] =>
    side === "additions" ? [line] : newSideLines(diff, line);
  const marked = oneSided
    ? [picked.start, picked.end]
    : [...onNewSide(from, picked.start), ...onNewSide(to, picked.end)];

  const lines: CommentLines = {
    side: oneSided && from === "deletions" ? "old" : "new",
    start: Math.min(...marked),
    end: Math.max(...marked),
  };
  const code = codeOn(diff, lines);

  const inOneHunk = diff.hunks.some((hunk) => {
    const first = lines.side === "new" ? hunk.additionStart : hunk.deletionStart;
    const count = lines.side === "new" ? hunk.additionCount : hunk.deletionCount;

    return lines.start >= first && lines.end < first + count;
  });

  return code === "" ? undefined : { lines, code, unfolded: !inOneHunk };
}

export function commentOnFirstChange(diff: FileDiffMetadata): PickedCode | undefined {
  for (const hunk of diff.hunks) {
    for (const part of hunk.hunkContent) {
      if (part.type !== "change") continue;
      const side = part.additions > 0 ? "additions" : "deletions";
      const start =
        side === "additions"
          ? hunk.additionStart + part.additionLineIndex - hunk.additionLineIndex
          : hunk.deletionStart + part.deletionLineIndex - hunk.deletionLineIndex;

      return commentAt(diff, { start, side, end: start + part[side] - 1 });
    }
  }

  return undefined;
}

export function placeComment(
  diff: FileDiffMetadata,
  { lines, code, unfolded }: PickedCode,
): { readonly lines: CommentLines; readonly anchor: number } | undefined {
  const wanted = code.match(/[^\n]*\n|[^\n]+$/gu) ?? [];
  const blocks = sideBlocks(diff, lines.side).filter((block) => block.lines.length > 0);
  const starts = blocks.flatMap((block) =>
    block.lines.flatMap((_, at) =>
      wanted.every((line, offset) => block.lines[at + offset] === line) ? [block.first + at] : [],
    ),
  );

  if (starts.length > 0 && !(diff.isPartial && unfolded)) {
    const start = starts.reduce((best, next) =>
      Math.abs(next - lines.start) < Math.abs(best - lines.start) ? next : best,
    );
    const end = start + wanted.length - 1;

    return { lines: { ...lines, start, end }, anchor: end };
  }

  const shown = blocks.flatMap(({ first, lines: held }) => held.map((_, at) => first + at));
  const anchor = shown.findLast((line) => line <= lines.end) ?? shown[0];

  return anchor === undefined ? undefined : { lines, anchor };
}
