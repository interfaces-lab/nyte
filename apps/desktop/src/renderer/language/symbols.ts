import type { SymbolKindName } from "@nyte-ai/ui/editor/symbol-kind";

export interface DocumentSymbol {
  readonly name: string;
  readonly detail?: string;
  readonly kind: SymbolKindName;
  readonly line: number;
  readonly endLine: number;
  readonly column: number;
  readonly depth: number;
}

export interface WorkspaceSymbolItem {
  readonly name: string;
  readonly kind: SymbolKindName;
  readonly container: string;
  readonly path: string;
  readonly line: number;
  readonly column: number;
}

export function enclosingSymbolIndex(
  symbols: readonly { readonly line: number; readonly endLine: number }[],
  caretLine: number | undefined,
): number | undefined {
  if (caretLine === undefined || symbols.length === 0) return undefined;

  let bestIndex: number | undefined;
  let bestSpan = Number.POSITIVE_INFINITY;
  let bestLine = -1;

  for (const [index, symbol] of symbols.entries()) {
    if (symbol.line <= caretLine && caretLine <= symbol.endLine) {
      const span = symbol.endLine - symbol.line;

      if (
        bestIndex === undefined ||
        span < bestSpan ||
        (span === bestSpan && symbol.line >= bestLine)
      ) {
        bestIndex = index;
        bestSpan = span;
        bestLine = symbol.line;
      }
    }
  }

  if (bestIndex !== undefined) return bestIndex;
  if (!symbols.every((symbol) => symbol.endLine <= symbol.line)) return undefined;

  let precedingIndex: number | undefined;
  let precedingLine = -1;

  for (const [index, symbol] of symbols.entries()) {
    if (symbol.line <= caretLine && symbol.line >= precedingLine) {
      precedingIndex = index;
      precedingLine = symbol.line;
    }
  }

  return precedingIndex;
}
