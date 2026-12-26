import type { CodeAnswer } from "@nyte-ai/sdk/server";
import {
  applyWorkspaceEdit,
  languageCall,
  objectRecord,
  positionParams,
  workspaceEditChanges,
} from "./lsp.ts";
import type { LspPositionRequest } from "./lsp.ts";
import type { LocationPreviewItem } from "./popups.tsx";

/**
 * How much of a question the server's code engine (`code.*`) checked. The editor asks a file's
 * language server itself, which is quicker, and the engine only what that server can't answer
 * alone: every use of a symbol, a rename of them all, and the problems of many files.
 */
export type Answer = CodeAnswer;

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
      /** The files that have the name and could not be checked for this one. */
      readonly unchecked: readonly string[];
      /** What the rename did not check, in a line. */
      readonly note: string;
    };

const UNCHECKED_NAMED = 3;

const UNANSWERED = "The language server can’t answer this.";

const LACKING: Readonly<Record<string, string>> = {
  diagnostic: "can’t list problems when asked",
  references: "can’t list the uses of a name",
  definition: "can’t find definitions",
  rename: "can’t rename",
};

function inWords(why: string): string {
  return why.replaceAll(
    /\bhas no (\w+)Provider\b/gu,
    (said, feature: string) => LACKING[feature] ?? said,
  );
}

/** What a partial answer left unchecked, in a line. Undefined for any other answer. */
export function uncheckedNote(answer: Answer | undefined): string | undefined {
  if (answer?.state !== "partial") return undefined;
  const unchecked = answer.unchecked ?? [];
  const named = unchecked
    .slice(0, UNCHECKED_NAMED)
    .map((gap) => `${gap.what} (${inWords(gap.why)})`)
    .join("; ");
  const more = unchecked.length - UNCHECKED_NAMED;

  if (named === "") return "Partial.";

  return `Partial. Not checked: ${named}${more > 0 ? `; and ${String(more)} more` : ""}.`;
}

/** Why an answer has nothing. Undefined for an answer that checked something. */
export function unavailableReason(answer: Answer | undefined): string | undefined {
  return answer?.state === "unavailable" ? inWords(answer.reason ?? UNANSWERED) : undefined;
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

function partialNote(why: string | undefined): string {
  return why === undefined ? "Partial." : `Partial. Not checked: ${why}.`;
}

function beyondFiles(why: string | undefined, unchecked: readonly string[]): string {
  const named = unchecked.length === 0 ? -1 : (why?.search(/\d+ files where /u) ?? -1);
  const rest = (named === -1 ? why : why?.slice(0, named).replace(/; $/u, "")) ?? "";

  return rest === "" ? "" : `Not checked: ${rest}.`;
}

/**
 * Every use of the symbol under the cursor, in every package, which its language server may have
 * to be shown first. `language.uses` lists the declaration among them. `note` is what a partial
 * answer left unchecked, and `unavailable` why an answer has nothing.
 */
export async function findEveryUse(
  input: LspPositionRequest & { readonly includeDeclaration: boolean },
): Promise<{
  readonly uses: readonly LocationPreviewItem[];
  readonly note: string | undefined;
  readonly unavailable: string | undefined;
}> {
  await input.flushed?.();
  if (input.connection.supports("language.uses")) {
    const { uses, state, why } = await input.connection.call(
      "language.uses",
      cursor(input),
      callOptions(input),
    );

    return {
      uses: uses.map(({ text, ...target }) => ({ target, snippet: text })),
      note: state === "partial" ? partialNote(why) : undefined,
      unavailable: state === "unavailable" ? inWords(why ?? UNANSWERED) : undefined,
    };
  }
  const { references, answer } = await input.connection.call(
    "code.references",
    cursor(input),
    callOptions(input),
  );

  return {
    uses: references
      .filter((row) => input.includeDeclaration || row.declaration !== true)
      .map(({ path, line, column, text }) => ({ target: { path, line, column }, snippet: text })),
    note: uncheckedNote(answer),
    unavailable: unavailableReason(answer),
  };
}

/**
 * Renames the symbol under the cursor everywhere it is used. The server applies a complete
 * rename, to the open documents in place and to the other files on disk. It leaves a partial one
 * unapplied and answers what it could not reach: asked again with `expect`, the id of that
 * answer, it applies the edit if it is still the same one.
 */
export async function renameSymbol(
  input: LspPositionRequest & { readonly newName: string; readonly expect?: string },
): Promise<Renamed> {
  if (input.connection.supports("language.rename")) {
    await input.flushed?.();
    const { applied, id, files, places, unchecked, state, why } = await input.connection.call(
      "language.rename",
      {
        ...cursor(input),
        new_name: input.newName,
        ...(input.expect === undefined ? {} : { expect: input.expect }),
      },
      callOptions(input),
    );

    if (state === "unavailable") return { kind: "unavailable", reason: inWords(why ?? UNANSWERED) };
    if (applied) return { kind: "applied" };
    if (files === 0 || id === undefined) return { kind: "nothing" };

    return {
      kind: "partial",
      id,
      places,
      files,
      unchecked: unchecked ?? [],
      note: beyondFiles(why, unchecked ?? []),
    };
  }
  if (!input.connection.supports("code.rename")) {
    const edit = await languageCall(
      input,
      "textDocument/rename",
      positionParams(input, { newName: input.newName }),
    );

    if (!objectRecord(edit) || !workspaceEditChanges(edit)) return { kind: "nothing" };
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
    unchecked: [],
    note: uncheckedNote(renamed.answer) ?? "Partial.",
  };
}
