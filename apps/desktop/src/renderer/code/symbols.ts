import type { SymbolKindName } from "@nyte-ai/ui/editor/symbol-kind";

export interface DocumentSymbol {
  readonly name: string;
  readonly detail?: string;
  readonly kind: SymbolKindName;
  readonly line: number;
  readonly endLine: number;
  readonly column: number;
  readonly children: readonly DocumentSymbol[];
}

export interface FlatDocumentSymbol extends Omit<DocumentSymbol, "children"> {
  readonly depth: number;
}

export interface LineSpan {
  readonly line: number;
  readonly endLine: number;
}

export function flattenDocumentSymbols(
  symbols: readonly DocumentSymbol[],
): readonly FlatDocumentSymbol[] {
  const flat: FlatDocumentSymbol[] = [];

  const visit = (items: readonly DocumentSymbol[], depth: number, container?: string): void => {
    for (const symbol of items) {
      const detail = symbol.detail ?? container;

      flat.push({
        name: symbol.name,
        ...(detail === undefined ? {} : { detail }),
        kind: symbol.kind,
        line: symbol.line,
        endLine: symbol.endLine,
        column: symbol.column,
        depth,
      });
      if (symbol.children.length > 0) visit(symbol.children, depth + 1, symbol.name);
    }
  };

  visit(symbols, 0);

  return flat;
}

export function enclosingSymbolIndex(
  symbols: readonly LineSpan[],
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
