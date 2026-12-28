import type { Fold } from "../editing/code-folding.ts";
import { languageCall, objectRecord, toFileUri } from "./lsp.ts";
import type { LspFileRequest } from "./lsp.ts";

/** The ranges the language server says can fold, as lines a fold keeps and hides. */
export async function requestFoldingRanges(
  input: LspFileRequest & { readonly lineText: (line: number) => string | undefined },
): Promise<readonly Fold[]> {
  return foldRanges(
    await languageCall(input, "textDocument/foldingRange", {
      textDocument: { uri: toFileUri(input.folder, input.path) },
    }),
    input.lineText,
  );
}

const BRACKETS_ONLY = /^[)\]}]+$/u;

/**
 * Folds from a `textDocument/foldingRange` answer, which arrives from a language server. Servers
 * end a range differently: tsgo on the line of the closing brace, gopls on the line before. A
 * range that ends on a line of only closing brackets, indented no deeper than its first line, or on
 * the `*` `/` of a block comment, ends a line earlier, so the closing line stays in view. The
 * longest range that starts on a line wins.
 */
export function foldRanges(
  raw: unknown,
  lineText: (line: number) => string | undefined,
): readonly Fold[] {
  const byStart = new Map<number, Fold>();

  for (const entry of Array.isArray(raw) ? raw : []) {
    if (!objectRecord(entry)) continue;
    const { startLine: start, endLine, endCharacter } = entry;

    if (typeof start !== "number" || typeof endLine !== "number") continue;
    const last = (lineText(endLine) ?? "").slice(
      0,
      typeof endCharacter === "number" ? endCharacter : undefined,
    );
    const closing = last.trim();
    const closes =
      closing === "*/" ||
      (BRACKETS_ONLY.test(closing) && indent(last) <= indent(lineText(start) ?? ""));
    const end = closes ? endLine - 1 : endLine;

    if (end > start && (byStart.get(start)?.end ?? -1) < end) byStart.set(start, { start, end });
  }

  return [...byStart.values()].toSorted((left, right) => left.start - right.start);
}

function indent(text: string): number {
  return text.length - text.trimStart().length;
}
