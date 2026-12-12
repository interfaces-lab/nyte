import { mentionFileAt } from "../composer/mention-files.ts";
import type { MentionFile } from "../composer/mention-files.ts";
import { parseCitation } from "./citation.ts";

export interface MessageReference {
  readonly kind: "file";
  readonly file: MentionFile;
  readonly lines?: { readonly start: number; readonly end: number };
}

function linesSuffix(lines: { readonly start: number; readonly end: number } | undefined): string {
  if (lines === undefined) return "";

  return lines.end === lines.start
    ? `:${String(lines.start)}`
    : `:${String(lines.start)}-${String(lines.end)}`;
}

export function referenceTitle(reference: MessageReference): string {
  return `${reference.file.path}${linesSuffix(reference.lines)}`;
}

export function fileFromUrl(url: string): MentionFile | undefined {
  let parsed: URL;

  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }

  if (parsed.protocol !== "file:") return undefined;
  let path: string;

  try {
    path = decodeURIComponent(parsed.pathname);
  } catch {
    return undefined;
  }

  return {
    ...mentionFileAt(path.replace(/\/$/u, ""), path.endsWith("/") ? "folder" : "file"),
    url,
  };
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
