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
import type {
  CodeActionItem,
  DefinitionTarget,
  LspFileRequest,
  LspPositionRequest,
  WorkspaceEdit,
} from "./lsp.ts";
import type { DocumentSymbol } from "./symbols.ts";

/**
 * What the editor asks a server that has no `code.*` (an API revision before 16), through
 * `language.request`, shaped here as it was before the code engine. `engine.ts` is the only caller.
 * It answers for the packages the file's language server has loaded and says nothing of what it
 * did not check. Delete this file once `oldest_server` in `server/api/revision.json` is 16 or more.
 */

export async function lookupDefinitions(
  input: LspPositionRequest,
): Promise<readonly DefinitionTarget[]> {
  return parseLocationTargets(
    await languageCall(input, "textDocument/definition", positionParams(input)),
    input.folder,
  );
}

export async function lookupReferences(
  input: LspPositionRequest & { readonly includeDeclaration?: boolean },
): Promise<readonly DefinitionTarget[]> {
  return parseLocationTargets(
    await languageCall(
      input,
      "textDocument/references",
      positionParams(input, { context: { includeDeclaration: input.includeDeclaration ?? true } }),
    ),
    input.folder,
  );
}

export function parseDocumentSymbols(raw: unknown): readonly DocumentSymbol[] {
  const rows: DocumentSymbol[] = [];

  const visit = (entries: unknown, depth: number, container: string | undefined): void => {
    if (!Array.isArray(entries)) return;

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

      rows.push({
        name,
        ...(detail === undefined ? {} : { detail }),
        kind,
        line: startRange.start.line + 1,
        endLine: fullRange.end.line + 1,
        column: startRange.start.character + 1,
        depth,
      });
      visit(value["children"], depth + 1, name);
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

export async function requestRename(
  input: LspPositionRequest & { readonly newName: string },
): Promise<WorkspaceEdit | null> {
  const edit = await languageCall(
    input,
    "textDocument/rename",
    positionParams(input, { newName: input.newName }),
  );

  return objectRecord(edit) ? edit : null;
}

/**
 * Leaves out the actions that ask a question before they run, as `code.actions` marks them with
 * `inputs`: an action with a command whose provider answers `command/resolve` for it with
 * `formFields`, as gopls does for moving a declaration. A provider that refuses the request has
 * none.
 */
export async function actionsWithoutQuestions(
  input: LspFileRequest,
  actions: readonly CodeActionItem[],
): Promise<readonly CodeActionItem[]> {
  const asking = await Promise.all(
    actions.map(async (action) => {
      if (action.command === null) return false;
      const resolved = await languageCall(input, "command/resolve", { ...action.command }).catch(
        () => undefined,
      );

      return (
        objectRecord(resolved) &&
        Array.isArray(resolved["formFields"]) &&
        resolved["formFields"].length > 0
      );
    }),
  );

  return actions.filter((_, index) => !asking[index]);
}
