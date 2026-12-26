import { findSymbols } from "../editor/outline.ts";
import type { DocumentSymbol } from "../language/symbols.ts";

/** What the text itself tells of a file's outline, for a file that no language server reads. */
export function fileSymbols(path: string, text: string): readonly DocumentSymbol[] {
  const found = findSymbols(path, text);
  const lines = text.split("\n").length;

  return found.map((symbol, index) => ({
    ...symbol,
    column: 1,
    endLine:
      (found.slice(index + 1).find((next) => next.depth <= symbol.depth)?.line ?? lines + 1) - 1,
  }));
}
