import type { Connection } from "@nyte-ai/sdk/connect";
import type { CodeAnswer, CodeSymbol } from "@nyte-ai/sdk/server";
import type { SymbolKindName } from "@nyte-ai/ui/editor/symbol-kind";
import {
  actionsWithoutQuestions,
  lookupDefinitions,
  lookupReferences,
  requestDocumentSymbols,
  requestRename,
  requestWorkspaceSymbols,
} from "./lsp-fallback.ts";
import {
  applyWorkspaceEdit,
  requestCodeActions,
  SYMBOL_KINDS,
  workspaceEditChanges,
} from "./lsp.ts";
import type {
  CodeActionItem,
  DefinitionTarget,
  DiagnosticItem,
  LspFileRequest,
  LspPositionRequest,
  LspRange,
} from "./lsp.ts";
import type { DocumentSymbol, WorkspaceSymbolItem } from "./symbols.ts";

/**
 * How much of a question the server's code engine (`code.*`) checked. The editor asks it the
 * whole-program questions agents and `nyte code` ask. Against a server without the engine the
 * question goes to `lsp-fallback.ts`, and the result has no answer.
 */
export type Answer = CodeAnswer;

export interface Located {
  readonly targets: readonly DefinitionTarget[];
  readonly answer?: Answer;
}

export interface Outlined {
  readonly symbols: readonly DocumentSymbol[];
  readonly answer?: Answer;
}

export interface SymbolsFound {
  readonly items: readonly WorkspaceSymbolItem[];
  /** How many symbols matched, of which `items` has the first. */
  readonly total: number;
  readonly answer?: Answer;
}

export type Renamed =
  | { readonly kind: "applied" }
  | { readonly kind: "nothing" }
  | { readonly kind: "unavailable"; readonly reason: string }
  | {
      readonly kind: "partial";
      /** Names the edit, so that it is applied only if it is still this one. */
      readonly id: string;
      readonly places: number;
      readonly files: number;
      readonly answer: Answer;
    };

/** How many symbols a search lists. The engine answers every match, in path order. */
export const SYMBOLS_SHOWN = 200;

/** What a symbol search says against a server without the engine, with no file to ask through. */
export const SYMBOLS_NEED_FILE = "Open a source file to search its project's symbols";

const UNCHECKED_NAMED = 3;

/** What a partial answer left unchecked, in a line. Undefined for any other answer. */
export function uncheckedNote(answer: Answer | undefined): string | undefined {
  if (answer?.state !== "partial") return undefined;
  const unchecked = answer.unchecked ?? [];
  const named = unchecked
    .slice(0, UNCHECKED_NAMED)
    .map((gap) => `${gap.what} (${gap.why})`)
    .join("; ");
  const more = unchecked.length - UNCHECKED_NAMED;

  if (named === "") return "Partial.";

  return `Partial. Not checked: ${named}${more > 0 ? `; and ${String(more)} more` : ""}.`;
}

/** Why an answer has nothing. Undefined for an answer that checked something. */
export function unavailableReason(answer: Answer | undefined): string | undefined {
  return answer?.state === "unavailable"
    ? (answer.reason ?? "The language server can't answer this.")
    : undefined;
}

function callOptions(input: {
  readonly signal?: AbortSignal;
}): { readonly signal: AbortSignal } | undefined {
  return input.signal === undefined ? undefined : { signal: input.signal };
}

function cursor(input: LspPositionRequest) {
  return {
    folder: input.folder,
    path: input.path,
    line: input.line + 1,
    column: input.character + 1,
  };
}

export async function findDefinitions(input: LspPositionRequest): Promise<Located> {
  if (!input.connection.supports("code.definition")) {
    return { targets: await lookupDefinitions(input) };
  }
  await input.flushed?.();
  const found = await input.connection.call("code.definition", cursor(input), callOptions(input));

  return {
    targets: found.definitions.map((row) => ({
      path: row.path,
      line: row.line,
      column: row.column,
      text: row.text,
    })),
    answer: found.answer,
  };
}

/** Every use of the symbol under the cursor, its declaration included and marked. */
export async function findReferences(input: LspPositionRequest): Promise<Located> {
  if (!input.connection.supports("code.references")) {
    return { targets: await lookupReferences({ ...input, includeDeclaration: true }) };
  }
  await input.flushed?.();
  const found = await input.connection.call("code.references", cursor(input), callOptions(input));

  return {
    targets: found.references.map((row) => ({
      path: row.path,
      line: row.line,
      column: row.column,
      text: row.text,
      ...(row.declaration === true ? { declaration: true } : {}),
    })),
    answer: found.answer,
  };
}

/** The uses of the symbol under the cursor, without its declaration. */
export async function findUsages(input: LspPositionRequest): Promise<Located> {
  if (!input.connection.supports("code.references")) {
    return { targets: await lookupReferences({ ...input, includeDeclaration: false }) };
  }
  const found = await findReferences(input);

  return { ...found, targets: found.targets.filter((target) => target.declaration !== true) };
}

function symbolKind(kind: string): SymbolKindName {
  const camel = kind.replaceAll(/_(\w)/gu, (_, letter: string) => letter.toUpperCase());

  return SYMBOL_KINDS.find((known) => known === camel) ?? "variable";
}

/**
 * Nests an outline's rows. The engine lists a file's symbols flat, in the order their names are
 * written, each with where all of it ends: a symbol is inside the ones that have not ended where
 * its name is. A symbol whose container is not around it, as a Go method beside its type, keeps
 * the container in its name.
 */
export function outlineRows(rows: readonly CodeSymbol[]): readonly DocumentSymbol[] {
  const open: {
    readonly endLine: number;
    readonly endColumn: number;
    readonly path: string;
    readonly shown: string;
  }[] = [];

  return rows.map((row) => {
    for (;;) {
      const last = open.at(-1);

      if (
        last === undefined ||
        last.endLine > row.line ||
        (last.endLine === row.line && last.endColumn > row.column)
      ) {
        break;
      }
      open.pop();
    }
    const container = row.container ?? "";
    const around = open.findLast(
      (outer) => container === outer.path || container.startsWith(`${outer.path}.`),
    );
    const beside = around === undefined ? container : container.slice(around.path.length + 1);
    const shown = beside === "" ? row.name : `${beside}.${row.name}`;
    const detail = row.detail ?? open.at(-1)?.shown;
    const endLine = row.end_line ?? row.line;
    const symbol: DocumentSymbol = {
      name: shown,
      ...(detail === undefined ? {} : { detail }),
      kind: symbolKind(row.kind),
      line: row.line,
      endLine,
      column: row.column,
      depth: open.length,
    };

    open.push({
      endLine,
      endColumn: row.end_column ?? row.column,
      path: container === "" ? row.name : `${container}.${row.name}`,
      shown,
    });

    return symbol;
  });
}

export async function readOutline(input: LspFileRequest): Promise<Outlined> {
  if (!input.connection.supports("code.symbols")) {
    return { symbols: await requestDocumentSymbols(input) };
  }
  await input.flushed?.();
  const found = await input.connection.call(
    "code.symbols",
    { folder: input.folder, path: input.path },
    callOptions(input),
  );

  return { symbols: outlineRows(found.symbols), answer: found.answer };
}

function symbolRank(name: string, query: string): number {
  const lower = name.toLowerCase();
  const wanted = query.slice(query.lastIndexOf(".") + 1);

  return lower === wanted ? 0 : lower.startsWith(wanted) ? 1 : 2;
}

/**
 * The symbols under the folder whose name path has the query in it. `path` is a file whose
 * language server a server without the engine asks instead, which then answers for that
 * server's loaded projects only.
 */
export async function searchSymbols(input: {
  readonly connection: Connection;
  readonly folder: string;
  readonly path: string | undefined;
  readonly query: string;
  readonly signal?: AbortSignal;
}): Promise<SymbolsFound> {
  if (!input.connection.supports("code.symbols")) {
    if (input.path === undefined) throw new Error(SYMBOLS_NEED_FILE);
    const items = await requestWorkspaceSymbols({ ...input, path: input.path });

    return { items, total: items.length };
  }
  const found = await input.connection.call(
    "code.symbols",
    { folder: input.folder, query: input.query },
    callOptions(input),
  );
  const query = input.query.toLowerCase();
  const items = found.symbols
    .map((row, index) => ({ row, index, rank: symbolRank(row.name, query) }))
    .toSorted((one, two) => one.rank - two.rank || one.index - two.index)
    .slice(0, SYMBOLS_SHOWN)
    .map(({ row }) => ({
      name: row.name,
      kind: symbolKind(row.kind),
      container: row.container ?? "",
      path: row.path,
      line: row.line,
      column: row.column,
    }));

  return { items, total: found.symbols.length, answer: found.answer };
}

/**
 * Renames the symbol under the cursor everywhere it is used. The engine applies a complete
 * rename, to the open documents in place and to the other files on disk. It leaves a partial one
 * unapplied and answers what it could not reach: asked again with `expect`, the id of that
 * answer, it applies the edit if it is still the same one.
 */
export async function renameSymbol(
  input: LspPositionRequest & { readonly newName: string; readonly expect?: string },
): Promise<Renamed> {
  if (!input.connection.supports("code.rename")) {
    const edit = await requestRename(input);

    if (edit === null || !workspaceEditChanges(edit)) return { kind: "nothing" };
    await applyWorkspaceEdit({ ...input, edit });

    return { kind: "applied" };
  }
  await input.flushed?.();
  const renamed = await input.connection.call(
    "code.rename",
    {
      ...cursor(input),
      new_name: input.newName,
      ...(input.expect === undefined ? {} : { expect: input.expect, partial: true }),
    },
    callOptions(input),
  );
  const reason = unavailableReason(renamed.answer);

  if (reason !== undefined) return { kind: "unavailable", reason };
  if (renamed.applied) return { kind: "applied" };
  if (renamed.changes.length === 0 || renamed.id === undefined) return { kind: "nothing" };

  return {
    kind: "partial",
    id: renamed.id,
    places: renamed.changes.reduce((sum, change) => sum + change.edits, 0),
    files: renamed.changes.length,
    answer: renamed.answer,
  };
}

/**
 * The code actions the editor can run at a range. A provider may offer one that asks a question
 * first, as gopls offers to move a declaration to a file it asks for. The editor has no form for
 * the answer, so those are left out: the ones `code.actions` lists with `inputs`. The actions
 * themselves are asked for as before, with the findings at the range, since `code.actions` tells
 * the provider of no finding and its rows are not what runs an action.
 */
export async function listCodeActions(
  input: LspFileRequest & {
    readonly range: LspRange;
    readonly diagnostics?: readonly DiagnosticItem[];
    readonly only?: readonly string[];
  },
): Promise<readonly CodeActionItem[]> {
  if (!input.connection.supports("code.actions")) {
    return actionsWithoutQuestions(input, await requestCodeActions(input));
  }
  await input.flushed?.();
  const { start, end } = input.range;
  const [actions, listed] = await Promise.all([
    requestCodeActions(input),
    input.connection
      .call(
        "code.actions",
        {
          folder: input.folder,
          path: input.path,
          line: start.line + 1,
          column: start.character + 1,
          ...(start.line === end.line && start.character === end.character
            ? {}
            : { end_line: end.line + 1, end_column: end.character + 1 }),
          ...(input.only === undefined || input.only.length === 0
            ? {}
            : { kinds: [...input.only] }),
        },
        callOptions(input),
      )
      .catch(() => undefined),
  ]);

  if (listed === undefined) return actionsWithoutQuestions(input, actions);
  const asking = new Set(
    listed.actions
      .filter((action) => (action.inputs?.length ?? 0) > 0)
      .map((action) => `${action.kind ?? ""}\0${action.title}`),
  );

  return actions.filter((action) => !asking.has(`${action.kind}\0${action.title}`));
}
