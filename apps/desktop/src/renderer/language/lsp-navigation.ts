import type { SymbolKindName } from "@nyte-ai/ui/editor/symbol-kind";
import {
  languageCall,
  objectRecord,
  parseLocationTargets,
  parseRange,
  positionParams,
  SYMBOL_KINDS,
  toFileUri,
} from "./lsp.ts";
import type { LocatedTarget, LspFileRequest, LspPositionRequest } from "./lsp.ts";
import type { DocumentSymbol } from "./symbols.ts";

/** Where a name is defined, as the file's language server answers. */
export async function lookupTargets(
  input: LspPositionRequest,
  kind: "definition" | "typeDefinition" | "implementation",
): Promise<readonly LocatedTarget[]> {
  return parseLocationTargets(
    await languageCall(input, `textDocument/${kind}`, positionParams(input)),
    input.folder,
  );
}

/** The uses of a name in what the file's language server has loaded, which may not be all of them. */
export async function lookupReferences(
  input: LspPositionRequest & { readonly includeDeclaration: boolean },
): Promise<readonly LocatedTarget[]> {
  return parseLocationTargets(
    await languageCall(
      input,
      "textDocument/references",
      positionParams(input, { context: { includeDeclaration: input.includeDeclaration } }),
    ),
    input.folder,
  );
}

export function parseDocumentSymbols(raw: unknown): readonly DocumentSymbol[] {
  const rows: DocumentSymbol[] = [];

  const visit = (entries: unknown, depth: number, container: string | undefined): void => {
    if (!Array.isArray(entries)) return;
    const siblings: { readonly row: DocumentSymbol; readonly children: unknown }[] = [];

    for (const value of entries) {
      if (!objectRecord(value)) continue;
      const name = value["name"];

      if (typeof name !== "string" || name === "") continue;
      const rawKind = value["kind"];
      const kind: SymbolKindName =
        typeof rawKind === "number" ? (SYMBOL_KINDS[rawKind - 1] ?? "variable") : "variable";
      const location = value["location"];
      const selection = parseRange(value["selectionRange"]);
      const fullRange =
        parseRange(value["range"]) ??
        selection ??
        (objectRecord(location) ? parseRange(location["range"]) : undefined);
      const startRange = selection ?? fullRange;

      if (startRange === undefined || fullRange === undefined) continue;
      const detail =
        typeof value["detail"] === "string" && value["detail"] !== ""
          ? value["detail"]
          : typeof value["containerName"] === "string" && value["containerName"] !== ""
            ? value["containerName"]
            : container;

      siblings.push({
        row: {
          name,
          ...(detail === undefined ? {} : { detail }),
          kind,
          line: startRange.start.line + 1,
          endLine: fullRange.end.line + 1,
          column: startRange.start.character + 1,
          depth,
        },
        children: value["children"],
      });
    }

    for (const { row, children } of siblings.toSorted(
      (left, right) => left.row.line - right.row.line || left.row.column - right.row.column,
    )) {
      rows.push(row);
      visit(children, depth + 1, row.name);
    }
  };

  visit(raw, 0, undefined);

  return rows;
}

export async function requestDocumentSymbols(
  input: LspFileRequest,
): Promise<readonly DocumentSymbol[]> {
  return parseDocumentSymbols(
    await languageCall(input, "textDocument/documentSymbol", {
      textDocument: { uri: toFileUri(input.folder, input.path) },
    }),
  );
}
