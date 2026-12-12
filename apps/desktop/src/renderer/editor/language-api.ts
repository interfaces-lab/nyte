import type { Connection } from "@nyte-ai/sdk/connect";
import type { ApiJSONObject } from "@nyte-ai/sdk/server";
import { fileAddress } from "../workbench/paths.ts";
import type {
  CodeAction,
  CodeActionKind,
  CodeActionOutcome,
  CodeActionResolveToken,
  CompletionItem,
  CompletionKind,
  CompletionList,
  CompletionResolveToken,
  CompletionTrigger,
  DiagnosticSeverity,
  DocumentSymbol,
  Hover,
  LanguageDiagnostic,
  LanguageLocation,
  LanguageServerView,
  RenameOutcome,
  RenameTarget,
  SnippetStop,
  SymbolKind,
  TextEdit,
  TextPosition,
  TextRange,
  WorkspaceEdit,
} from "./language-types.ts";

export interface LanguagePosition {
  /** An absolute path. */
  readonly path: string;
  readonly position: TextPosition;
}

/**
 * Language intelligence for a folder's files, the old host's `LanguageApi`: each call is one
 * `language.request` with the LSP method and params, and its answer is read into the old app's
 * shapes. Paths are absolute both ways. The server shows the language server each file's text as
 * its editors share it, which `language-documents.ts` keeps in step with the unsaved buffers.
 */
export interface LanguageApi {
  status(path: string): Promise<readonly LanguageServerView[]>;
  /** Each value is the file's whole list, whenever it is another; ends when `signal` aborts. */
  diagnostics(path: string, signal: AbortSignal): AsyncIterable<readonly LanguageDiagnostic[]>;
  completion(
    input: LanguagePosition & { readonly trigger: CompletionTrigger },
  ): Promise<CompletionList>;
  resolveCompletion(input: {
    readonly token: CompletionResolveToken;
  }): Promise<CompletionItem | null>;
  hover(input: LanguagePosition): Promise<Hover | null>;
  definition(input: LanguagePosition): Promise<readonly LanguageLocation[]>;
  typeDefinition(input: LanguagePosition): Promise<readonly LanguageLocation[]>;
  references(
    input: LanguagePosition & { readonly includeDeclaration: boolean },
  ): Promise<readonly LanguageLocation[]>;
  symbols(input: { readonly path: string }): Promise<readonly DocumentSymbol[]>;
  prepareRename(input: LanguagePosition): Promise<RenameTarget | null>;
  rename(input: LanguagePosition & { readonly name: string }): Promise<RenameOutcome>;
  /** With `only`, just the actions of those kinds and the kinds under them, as a server offers some only when asked. */
  codeActions(input: {
    readonly path: string;
    readonly range: TextRange;
    readonly only?: readonly CodeActionKind[];
  }): Promise<readonly CodeAction[]>;
  resolveCodeAction(input: { readonly token: CodeActionResolveToken }): Promise<CodeActionOutcome>;
}

const COMPLETION_KINDS: readonly CompletionKind[] = [
  "text",
  "method",
  "function",
  "constructor",
  "field",
  "variable",
  "class",
  "interface",
  "module",
  "property",
  "unit",
  "value",
  "enum",
  "keyword",
  "snippet",
  "color",
  "file",
  "reference",
  "folder",
  "enumMember",
  "constant",
  "struct",
  "event",
  "operator",
  "typeParameter",
];

const SYMBOL_KINDS: readonly SymbolKind[] = [
  "file",
  "module",
  "namespace",
  "package",
  "class",
  "method",
  "property",
  "field",
  "constructor",
  "enum",
  "interface",
  "function",
  "variable",
  "constant",
  "string",
  "number",
  "boolean",
  "array",
  "object",
  "key",
  "null",
  "enumMember",
  "struct",
  "event",
  "operator",
  "typeParameter",
];

const SEVERITIES: readonly DiagnosticSeverity[] = ["error", "warning", "information", "hint"];

const ACTION_KINDS: readonly CodeActionKind[] = [
  "quickfix",
  "refactor.extract",
  "refactor.inline",
  "refactor.rewrite",
  "refactor",
  "source.organizeImports",
  "source.fixAll",
  "source",
];

const RESOURCE_EDIT =
  "The edit would create, rename or delete a file, which the editor doesn't do.";

type Json = Readonly<Record<string, unknown>>;

function objectFields(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function record(value: unknown): Json | undefined {
  return objectFields(value) ? value : undefined;
}

function list(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function count(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}

export function fileUri(path: string): string {
  return `file://${path.split("/").map(encodeURIComponent).join("/")}`;
}

function uriPath(uri: string): string | undefined {
  const parsed = URL.parse(uri);

  return parsed?.protocol === "file:" ? decodeURIComponent(parsed.pathname) : undefined;
}

function lspPosition(position: TextPosition) {
  return { line: position.line, character: position.utf16Column };
}

function lspRange(range: TextRange) {
  return { start: lspPosition(range.start), end: lspPosition(range.end) };
}

function readPosition(value: unknown): TextPosition | undefined {
  const found = record(value);
  const line = count(found?.line);
  const character = count(found?.character);

  return line === undefined || character === undefined
    ? undefined
    : { line, utf16Column: character };
}

function readRange(value: unknown): TextRange | undefined {
  const found = record(value);
  const start = readPosition(found?.start);
  const end = readPosition(found?.end);

  return start === undefined || end === undefined ? undefined : { start, end };
}

function readLocation(value: unknown): LanguageLocation | undefined {
  const found = record(value);
  const uri = text(found?.targetUri) ?? text(found?.uri);
  const range = readRange(found?.targetSelectionRange ?? found?.range);
  const path = uri === undefined ? undefined : uriPath(uri);

  return path === undefined || range === undefined ? undefined : { path, range };
}

function readLocations(value: unknown): readonly LanguageLocation[] {
  return (Array.isArray(value) ? value : [value]).flatMap((entry) => readLocation(entry) ?? []);
}

function readEdits(value: unknown): readonly TextEdit[] {
  return list(value).flatMap((entry) => {
    const found = record(entry);
    const range = readRange(found?.range);
    const newText = text(found?.newText);

    return range === undefined || newText === undefined ? [] : [{ range, text: newText }];
  });
}

function readMarkdown(value: unknown): string {
  if (typeof value === "string") return value;

  if (Array.isArray(value)) {
    return value
      .map(readMarkdown)
      .filter((part) => part !== "")
      .join("\n\n");
  }

  const found = record(value);
  const language = text(found?.language);
  const body = text(found?.value) ?? "";

  if (language !== undefined) return `\`\`\`${language}\n${body}\n\`\`\``;

  return text(found?.kind) === "plaintext"
    ? body.replaceAll(/[\\`*_[\]<>#]/gu, String.raw`\$&`)
    : body;
}

function snippet(source: string): {
  readonly text: string;
  readonly stops: readonly SnippetStop[];
} {
  let out = "";
  const stops: { index: number; utf16Start: number; utf16Length: number }[] = [];
  let at = 0;

  const read = (until: string | undefined): void => {
    while (at < source.length) {
      const character = source.charAt(at);

      if (until !== undefined && character === until) return;

      if (character === "\\" && at + 1 < source.length) {
        out += source.charAt(at + 1);
        at += 2;
        continue;
      }

      if (character !== "$") {
        out += character;
        at += 1;
        continue;
      }

      const plain = /^\$(\d+)/u.exec(source.slice(at));

      if (plain?.[1] !== undefined) {
        stops.push({ index: Number(plain[1]), utf16Start: out.length, utf16Length: 0 });
        at += plain[0].length;
        continue;
      }

      const braced = /^\$\{(\d+)([:|]?)/u.exec(source.slice(at));

      if (braced?.[1] !== undefined) {
        at += braced[0].length;
        const start = out.length;

        if (braced[2] === "|") {
          const end = source.indexOf("|}", at);
          const first = source.slice(at, end < 0 ? undefined : end).split(",")[0] ?? "";

          out += first;
          at = end < 0 ? source.length : end + 2;
        } else {
          if (braced[2] === ":") read("}");
          at += 1;
        }
        stops.push({
          index: Number(braced[1]),
          utf16Start: start,
          utf16Length: out.length - start,
        });
        continue;
      }

      const variable = /^\$\{?([A-Z_]+)(?::([^}]*))?\}?/u.exec(source.slice(at));

      if (variable !== null) {
        out += variable[2] ?? "";
        at += variable[0].length;
        continue;
      }

      out += character;
      at += 1;
    }
  };

  read(undefined);

  return {
    text: out,
    stops: stops
      .toSorted((left, right) => stopOrder(left.index) - stopOrder(right.index))
      .map(({ utf16Start, utf16Length }) => ({ utf16Start, utf16Length })),
  };
}

function stopOrder(index: number): number {
  return index === 0 ? Number.MAX_SAFE_INTEGER : index;
}

function workspaceEdit(value: unknown): WorkspaceEdit | string {
  const found = record(value);
  const files = new Map<string, TextEdit[]>();

  const add = (uri: string | undefined, edits: readonly TextEdit[]): void => {
    const path = uri === undefined ? undefined : uriPath(uri);

    if (path !== undefined) files.set(path, [...(files.get(path) ?? []), ...edits]);
  };

  for (const [uri, edits] of Object.entries(record(found?.changes) ?? {})) {
    add(uri, readEdits(edits));
  }

  for (const change of list(found?.documentChanges)) {
    const entry = record(change);

    if (entry?.kind !== undefined) return RESOURCE_EDIT;
    add(text(record(entry?.textDocument)?.uri), readEdits(entry?.edits));
  }

  return { files: [...files].map(([path, edits]) => ({ path, edits })) };
}

function actionKind(value: unknown): CodeActionKind {
  const kind = text(value) ?? "";

  return ACTION_KINDS.find((known) => kind === known || kind.startsWith(`${known}.`)) ?? "other";
}

interface FolderApi {
  readonly api: LanguageApi;
}

const folders = new WeakMap<Connection, Map<string, FolderApi>>();

/** The language API for the files of `folder` on `connection`, one per folder. */
export function languageApi(connection: Connection, folder: string): LanguageApi {
  const held = folders.get(connection) ?? new Map<string, FolderApi>();
  folders.set(connection, held);
  const found = held.get(folder);

  if (found !== undefined) return found.api;
  const made = { api: createLanguageApi(connection, folder) };
  held.set(folder, made);

  return made.api;
}

function createLanguageApi(connection: Connection, folder: string): LanguageApi {
  const diagnosed = new Map<string, readonly ApiJSONObject[]>();
  let completions: { answer: number; path: string; items: readonly unknown[] } = {
    answer: 0,
    path: folder,
    items: [],
  };
  let actions: { answer: number; items: readonly unknown[] } = { answer: 0, items: [] };

  const request = async (path: string, method: string, params: ApiJSONObject): Promise<unknown> =>
    (
      await connection.call("language.request", {
        ...fileAddress(path, folder),
        method,
        params,
      })
    ).result;

  const at = (input: LanguagePosition) => ({
    textDocument: { uri: fileUri(input.path) },
    position: lspPosition(input.position),
  });

  const completionItem = (
    value: unknown,
    defaults: Json | undefined,
    token: CompletionResolveToken | null,
  ): CompletionItem | undefined => {
    const item = record(value);
    const label = text(item?.label);

    if (item === undefined || label === undefined) return undefined;
    const details = record(item.labelDetails);
    const edit = record(item.textEdit);
    const range =
      readRange(edit?.range ?? edit?.insert ?? record(defaults?.editRange)?.insert) ??
      readRange(defaults?.editRange);
    const raw = text(edit?.newText) ?? text(item.insertText) ?? label;
    const format = count(item.insertTextFormat) ?? count(defaults?.insertTextFormat);
    const inserted = format === 2 ? snippet(raw) : { text: raw, stops: [] };

    return {
      label,
      kind: COMPLETION_KINDS[(count(item.kind) ?? 1) - 1] ?? "text",
      tail: text(details?.detail) ?? "",
      type: text(item.detail) ?? text(details?.description) ?? "",
      documentation: readMarkdown(item.documentation),
      filter: text(item.filterText) ?? label,
      sort: text(item.sortText) ?? label,
      insert: { ...inserted, replace: range ?? null },
      additionalEdits: readEdits(item.additionalTextEdits),
      commitCharacters: list(item.commitCharacters ?? defaults?.commitCharacters).flatMap(
        (character) => text(character) ?? [],
      ),
      preselect: item.preselect === true,
      deprecated: item.deprecated === true || list(item.tags).includes(1),
      resolve: token,
    };
  };

  return {
    async status(path) {
      const answer = await connection.call("language.status", fileAddress(path, folder));

      return answer.servers.map((server) => ({
        server: server.name,
        root: server.root,
        state:
          server.state === "missing"
            ? { kind: "missing", hint: server.message ?? "" }
            : server.state === "failed"
              ? { kind: "failed", reason: server.message ?? "" }
              : { kind: server.state },
      }));
    },

    async *diagnostics(path, signal) {
      for await (const event of connection.watch(
        "language.diagnostics",
        fileAddress(path, folder),
        {
          signal,
        },
      )) {
        diagnosed.set(path, event.diagnostics);
        yield event.diagnostics.flatMap((entry): LanguageDiagnostic[] => {
          const range = readRange(entry.range);
          const message = text(entry.message);

          if (range === undefined || message === undefined) return [];
          const code = entry.code;

          return [
            {
              range,
              severity: SEVERITIES[(count(entry.severity) ?? 1) - 1] ?? "error",
              message,
              source: text(entry.source) ?? null,
              code: typeof code === "number" ? String(code) : (text(code) ?? null),
              tags: list(entry.tags).flatMap((tag) =>
                tag === 1 ? ["unnecessary" as const] : tag === 2 ? ["deprecated" as const] : [],
              ),
              related: list(entry.relatedInformation).flatMap((related) => {
                const location = readLocation(record(related)?.location);
                const said = text(record(related)?.message);

                return location === undefined || said === undefined
                  ? []
                  : [{ location, message: said }];
              }),
            },
          ];
        });
      }
    },

    async completion(input) {
      const trigger = input.trigger;

      const answer = await request(input.path, "textDocument/completion", {
        ...at(input),
        context:
          trigger.kind === "character"
            ? { triggerKind: 2, triggerCharacter: trigger.character }
            : { triggerKind: trigger.kind === "incomplete" ? 3 : 1 },
      });

      const found = record(answer);
      const items = Array.isArray(answer) ? answer : list(found?.items);
      const defaults = record(found?.itemDefaults);
      const number = completions.answer + 1;

      completions = { answer: number, path: input.path, items };

      return {
        incomplete: found?.isIncomplete === true,
        items: items.flatMap(
          (item, index) =>
            completionItem(item, defaults, { kind: "completion", answer: number, item: index }) ??
            [],
        ),
      };
    },

    async resolveCompletion({ token }) {
      const raw = completions.answer === token.answer ? completions.items[token.item] : undefined;
      const item = record(raw);

      if (item === undefined) return null;
      const resolved = await request(completions.path, "completionItem/resolve", item).catch(
        () => undefined,
      );

      return completionItem(resolved ?? item, undefined, null) ?? null;
    },

    async hover(input) {
      const answer = record(await request(input.path, "textDocument/hover", at(input)));

      if (answer === undefined) return null;

      return { markdown: readMarkdown(answer.contents), range: readRange(answer.range) ?? null };
    },

    async definition(input) {
      return readLocations(await request(input.path, "textDocument/definition", at(input)));
    },

    async typeDefinition(input) {
      return readLocations(await request(input.path, "textDocument/typeDefinition", at(input)));
    },

    async references(input) {
      return readLocations(
        await request(input.path, "textDocument/references", {
          ...at(input),
          context: { includeDeclaration: input.includeDeclaration },
        }),
      );
    },

    async symbols({ path }) {
      const answer = list(
        await request(path, "textDocument/documentSymbol", {
          textDocument: { uri: fileUri(path) },
        }),
      );

      const rows: DocumentSymbol[] = [];

      const walk = (entries: readonly unknown[], depth: number): void => {
        for (const entry of entries) {
          const found = record(entry);
          const name = text(found?.name);
          const range = readRange(found?.range) ?? readLocation(found?.location)?.range;

          if (found === undefined || name === undefined || range === undefined) continue;
          rows.push({
            name,
            detail: text(found.detail) ?? "",
            kind: SYMBOL_KINDS[(count(found.kind) ?? 13) - 1] ?? "variable",
            range,
            selection: readRange(found.selectionRange) ?? range,
            depth,
            deprecated: found.deprecated === true || list(found.tags).includes(1),
          });
          walk(list(found.children), depth + 1);
        }
      };

      walk(answer, 0);

      return rows;
    },

    async prepareRename(input) {
      const answer = await request(input.path, "textDocument/prepareRename", at(input));
      const found = record(answer);
      const range = readRange(found) ?? readRange(found?.range);

      if (range !== undefined) return { range, placeholder: text(found?.placeholder) ?? "" };

      if (found?.defaultBehavior === true) {
        return { range: { start: input.position, end: input.position }, placeholder: "" };
      }

      return null;
    },

    async rename(input) {
      const answer = await request(input.path, "textDocument/rename", {
        ...at(input),
        newName: input.name,
      }).catch((cause: unknown) => cause);

      if (answer instanceof Error) return { kind: "refused", reason: answer.message };
      const edit = workspaceEdit(answer);

      return typeof edit === "string" ? { kind: "refused", reason: edit } : { kind: "edit", edit };
    },

    async codeActions(input) {
      const range = input.range;

      const overlapping = (diagnosed.get(input.path) ?? []).filter((entry) => {
        const at = readRange(entry.range);

        return (
          at !== undefined && at.start.line <= range.end.line && range.start.line <= at.end.line
        );
      });

      const answer = list(
        await request(input.path, "textDocument/codeAction", {
          textDocument: { uri: fileUri(input.path) },
          range: lspRange(range),
          context: { diagnostics: overlapping, only: input.only },
        }),
      );

      const number = actions.answer + 1;

      actions = { answer: number, items: answer };

      return answer.flatMap((entry, index): CodeAction[] => {
        const found = record(entry);
        const title = text(found?.title);

        if (found === undefined || title === undefined || found.edit === undefined) return [];

        return [
          {
            title,
            kind: actionKind(found.kind),
            preferred: found.isPreferred === true,
            disabled: text(record(found.disabled)?.reason) ?? null,
            token: { kind: "codeAction", answer: number, item: index },
          },
        ];
      });
    },

    resolveCodeAction({ token }) {
      const found = actions.answer === token.answer ? record(actions.items[token.item]) : undefined;

      if (found === undefined) return Promise.resolve({ kind: "stale" });
      const edit = workspaceEdit(found.edit);

      return Promise.resolve(
        typeof edit === "string" ? { kind: "refused", reason: edit } : { kind: "edit", edit },
      );
    },
  };
}
