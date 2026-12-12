import type { MentionFile } from "../composer/mention-files.ts";
import type { MessageReference } from "../composer/message-references.ts";

const LOCATION =
  /^(?<path>.+?)(?::(?<start>\d+)(?:-(?<end>\d+)|:\d+)?|#L(?<anchorStart>\d+)(?:-L(?<anchorEnd>\d+))?)$/u;

function parseCitation(text: string): {
  readonly path: string;
  readonly lines: { readonly start: number; readonly end: number } | null;
} {
  const trimmed = text.trim().replace(/^\.\//u, "");
  const located = LOCATION.exec(trimmed)?.groups;
  const path = located?.path ?? trimmed;
  const start = Number(located?.start ?? located?.anchorStart);

  if (!Number.isSafeInteger(start) || start < 1) return { path, lines: null };
  const end = Number(located?.end ?? located?.anchorEnd ?? start);

  return { path, lines: { start, end: Math.max(start, end) } };
}

interface WorkspaceFileIndex {
  readonly byPath: ReadonlyMap<string, MentionFile>;
  readonly byLabel: ReadonlyMap<string, MentionFile>;
}

let indexed:
  | { readonly files: readonly MentionFile[]; readonly index: WorkspaceFileIndex }
  | undefined;

function workspaceFileIndex(files: readonly MentionFile[]): WorkspaceFileIndex {
  if (indexed?.files === files) return indexed.index;
  const byPath = new Map<string, MentionFile>();
  const byLabel = new Map<string, MentionFile>();
  const ambiguous = new Set<string>();

  for (const file of files) {
    byPath.set(file.displayPath, file);

    if (byLabel.has(file.label)) ambiguous.add(file.label);
    byLabel.set(file.label, file);
  }

  for (const label of ambiguous) byLabel.delete(label);
  const index = { byPath, byLabel };
  indexed = { files, index };

  return index;
}

export function inlineCodeReference(
  text: string,
  files: readonly MentionFile[],
): MessageReference | undefined {
  if (files.length === 0) return undefined;
  const citation = parseCitation(text);
  const path = citation.path;

  if (path === "" || /[\s*?{}[\]]/u.test(path)) return undefined;
  const index = workspaceFileIndex(files);

  const file =
    index.byPath.get(path) ??
    index.byPath.get(`${path}/`) ??
    (path.includes("/") ? undefined : index.byLabel.get(path));

  if (file === undefined) return undefined;

  if (file.kind === "folder" || citation.lines === null) return { kind: "file", file };

  return { kind: "file", file, lines: citation.lines };
}
