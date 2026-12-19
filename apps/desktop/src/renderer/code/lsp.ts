import type { Connection } from "@nyte-ai/sdk/connect";
import type { Editor, Marker, MarkerSeverity } from "@nyte-ai/ui/diffs/edit";
import type { DiagnosticSeverity } from "@nyte-ai/ui/editor/diagnostic";
import type { SymbolKindName } from "@nyte-ai/ui/editor/symbol-kind";
import { parseSnippet, SnippetSession } from "./snippet.ts";
import type { SnippetStop } from "./snippet.ts";
import type { DocumentSymbol } from "./symbols.ts";

export type { DiagnosticSeverity };

export interface LspPosition {
  readonly line: number;
  readonly character: number;
}

export interface LspRange {
  readonly start: LspPosition;
  readonly end: LspPosition;
}

interface LspTextEdit {
  readonly range: LspRange;
  readonly newText: string;
}

interface DiagnosticSummary {
  readonly errors: number;
  readonly warnings: number;
}

export interface DiagnosticItem {
  readonly path: string;
  readonly line: number;
  readonly column: number;
  readonly severity: DiagnosticSeverity;
  readonly message: string;
  readonly source: string | null;
  readonly code: string | null;
  readonly range: LspRange;
}

export interface DefinitionTarget {
  readonly path: string;
  readonly line: number;
  readonly column: number;
  readonly range?: LspRange;
}

/** A command a language server asks the client to run, such as `editor.action.triggerParameterHints`. */
export interface LspCommand {
  /** The command's name for people, which may be empty. */
  readonly title: string;
  /** The command's ID, which the client runs itself or sends back with `workspace/executeCommand`. */
  readonly command: string;
  /** The arguments to run it with, passed back untouched. */
  readonly arguments?: readonly unknown[];
}

export interface CompletionCandidate {
  readonly label: string;
  readonly detail: string;
  readonly documentation: string;
  readonly kind: SymbolKindName;
  readonly filterText: string;
  readonly sortText: string;
  readonly insertText: string;
  readonly insertRange: LspRange | null;
  readonly additionalTextEdits: readonly LspTextEdit[];
  readonly deprecated: boolean;
  readonly snippet: boolean;
  /** Runs once the completion is inserted, such as reopening parameter hints after a function name. */
  readonly command: LspCommand | null;
  readonly raw: Record<string, unknown>;
}

export interface RankedCompletionCandidate {
  readonly item: CompletionCandidate;
  readonly matches: readonly number[];
}

export interface CompletionResult {
  readonly items: readonly CompletionCandidate[];
  readonly incomplete: boolean;
}

interface HoverInfo {
  readonly contents: string;
  readonly range?: LspRange;
}

/** A WorkspaceEdit as the language server sent it, for `language.apply` to carry out. */
export type WorkspaceEdit = Readonly<Record<string, unknown>>;

export interface CodeActionItem {
  readonly id: string;
  readonly title: string;
  readonly kind: string;
  readonly preferred: boolean;
  readonly disabledReason: string | null;
  /** The edit the action makes, or null when it has only a command or needs resolving first. */
  readonly edit: WorkspaceEdit | null;
  /** Runs after the edit, or in its place. A command that changes code edits through `workspace/applyEdit`. */
  readonly command: LspCommand | null;
  readonly raw: Record<string, unknown>;
}

interface PrepareRenameResult {
  readonly range: LspRange;
  readonly placeholder: string;
}

export interface LspFileRequest {
  readonly connection: Connection;
  readonly folder: string;
  readonly path: string;
  readonly signal?: AbortSignal;
  /** Settles once the edits made so far have reached the server, so the language server answers for the text on screen. */
  readonly flushed?: () => Promise<void>;
}

export interface LspPositionRequest extends LspFileRequest {
  readonly line: number;
  readonly character: number;
}

interface ParsedDiagnostic {
  readonly range: LspRange;
  readonly severity: DiagnosticSeverity;
  readonly message: string;
  readonly source: string | null;
  readonly code: string | null;
}

const BOUNDARY_CHAR = /[^\p{L}\p{N}]/u;
const SEVERITY_BY_CODE: readonly DiagnosticSeverity[] = ["error", "warning", "information", "hint"];

const MARKER_SEVERITY: Readonly<Record<DiagnosticSeverity, MarkerSeverity>> = {
  error: "error",
  warning: "warning",
  information: "info",
  hint: "hint",
};

const COMPLETION_KINDS: readonly SymbolKindName[] = [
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

/** LSP's `SymbolKind` names in order, so kind `n` is `SYMBOL_KINDS[n - 1]`. */
export const SYMBOL_KINDS: readonly SymbolKindName[] = [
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

/** Whether `value` is a plain JSON object, not null and not an array. */
export function objectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsePosition(value: unknown): LspPosition | undefined {
  if (!objectRecord(value)) return undefined;
  const { line, character } = value;

  return typeof line === "number" && typeof character === "number"
    ? { line, character }
    : undefined;
}

/** Reads an LSP `Range`, or undefined when `value` isn't one. */
export function parseRange(value: unknown): LspRange | undefined {
  if (!objectRecord(value)) return undefined;
  const start = parsePosition(value["start"]);
  const end = parsePosition(value["end"]);

  return start !== undefined && end !== undefined ? { start, end } : undefined;
}

function parseCommand(value: unknown): LspCommand | null {
  if (!objectRecord(value) || typeof value["command"] !== "string" || value["command"] === "") {
    return null;
  }
  const args = value["arguments"];

  return {
    title: typeof value["title"] === "string" ? value["title"] : "",
    command: value["command"],
    ...(Array.isArray(args) ? { arguments: args } : {}),
  };
}

export function parseTextEdits(raw: unknown): readonly LspTextEdit[] {
  if (!Array.isArray(raw)) return [];
  const edits: LspTextEdit[] = [];

  for (const item of raw) {
    if (!objectRecord(item)) continue;
    const range = parseRange(item["range"]);
    const newText = item["newText"];
    if (range !== undefined && typeof newText === "string") edits.push({ range, newText });
  }

  return edits;
}

export function toFileUri(folder: string, path: string): string {
  const cleanFolder = folder.endsWith("/") ? folder.slice(0, -1) : folder;
  const cleanPath = path.replace(/^\/+/u, "");
  const fullPath = cleanPath === "" ? cleanFolder || "/" : `${cleanFolder}/${cleanPath}`;
  const encoded = fullPath.split("/").map(encodeURIComponent).join("/");

  return `file://${encoded.startsWith("/") ? encoded : `/${encoded}`}`;
}

export function fileUriToRelative(uri: string, folder: string): string | undefined {
  if (!uri.startsWith("file://")) return undefined;

  try {
    const decoded = decodeURIComponent(uri.slice("file://".length));
    const prefix = folder.endsWith("/") ? folder : `${folder}/`;

    return decoded.startsWith(prefix) ? decoded.slice(prefix.length) : undefined;
  } catch {
    return undefined;
  }
}

function parseDiagnostic(value: unknown): ParsedDiagnostic | undefined {
  if (!objectRecord(value)) return undefined;
  const range = parseRange(value["range"]);
  const message = value["message"];
  if (range === undefined || typeof message !== "string") return undefined;
  const rawSeverity = value["severity"];
  const rawSource = value["source"];
  const rawCode = value["code"];
  return {
    range,
    severity:
      typeof rawSeverity === "number" ? (SEVERITY_BY_CODE[rawSeverity - 1] ?? "error") : "error",
    message,
    source: typeof rawSource === "string" ? rawSource : null,
    code: typeof rawCode === "string" || typeof rawCode === "number" ? String(rawCode) : null,
  };
}

export function parseLspDiagnostics(
  raw: readonly unknown[],
  path = "",
): {
  readonly markers: Marker[];
  readonly summary: DiagnosticSummary;
  readonly items: DiagnosticItem[];
} {
  let errors = 0;
  let warnings = 0;
  const markers: Marker[] = [];
  const items: DiagnosticItem[] = [];
  for (const item of raw) {
    const parsed = parseDiagnostic(item);
    if (parsed === undefined) continue;
    if (parsed.severity === "error") errors += 1;
    else if (parsed.severity === "warning") warnings += 1;
    const entry: Marker = {
      start: parsed.range.start,
      end: parsed.range.end,
      severity: MARKER_SEVERITY[parsed.severity],
      message: parsed.message,
    };
    if (parsed.source !== null) entry.source = parsed.source;
    markers.push(entry);
    items.push({
      path,
      line: parsed.range.start.line + 1,
      column: parsed.range.start.character + 1,
      severity: parsed.severity,
      message: parsed.message,
      source: parsed.source,
      code: parsed.code,
      range: parsed.range,
    });
  }
  return { markers, summary: { errors, warnings }, items };
}

function parseLocationTarget(value: unknown, folder: string): DefinitionTarget | undefined {
  if (!objectRecord(value)) return undefined;
  const uri = typeof value["uri"] === "string" ? value["uri"] : value["targetUri"];
  const range =
    parseRange(value["range"]) ??
    parseRange(value["targetSelectionRange"]) ??
    parseRange(value["targetRange"]);

  if (typeof uri !== "string" || range === undefined) return undefined;
  const path = fileUriToRelative(uri, folder);

  return path === undefined
    ? undefined
    : { path, line: range.start.line + 1, column: range.start.character + 1, range };
}

export function parseLocationTargets(raw: unknown, folder: string): readonly DefinitionTarget[] {
  const seen = new Set<string>();
  const unique: DefinitionTarget[] = [];

  for (const entry of Array.isArray(raw) ? raw : [raw]) {
    const target = parseLocationTarget(entry, folder);
    if (target === undefined) continue;
    const key = `${target.path}:${String(target.line)}:${String(target.column)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(target);
  }

  return unique;
}

/**
 * Reads LSP documentation as Markdown: a plain string, `MarkupContent`, or a `MarkedString` with a language, which
 * becomes a fenced code block. Anything else reads as an empty string.
 */
export function parseMarkupText(value: unknown): string {
  if (typeof value === "string") return value;
  if (!objectRecord(value) || typeof value["value"] !== "string") return "";
  const language = value["language"];

  return typeof language === "string" && language.trim() !== ""
    ? `\`\`\`${language.trim()}\n${value["value"]}\n\`\`\``
    : value["value"];
}

function parseCompletionItem(value: unknown): CompletionCandidate | undefined {
  if (!objectRecord(value)) return undefined;
  const label = value["label"];
  if (typeof label !== "string" || label === "") return undefined;
  const rawKind = value["kind"];
  const textEdit = value["textEdit"];
  let insertText = typeof value["insertText"] === "string" ? value["insertText"] : label;
  let insertRange: LspRange | null = null;

  if (objectRecord(textEdit) && typeof textEdit["newText"] === "string") {
    insertText = textEdit["newText"];
    insertRange = parseRange(textEdit["range"]) ?? parseRange(textEdit["replace"]) ?? null;
  }

  const rawTags = value["tags"];

  return {
    label,
    detail: typeof value["detail"] === "string" ? value["detail"] : "",
    documentation: parseMarkupText(value["documentation"]),
    kind: typeof rawKind === "number" ? (COMPLETION_KINDS[rawKind - 1] ?? "text") : "text",
    filterText:
      typeof value["filterText"] === "string" && value["filterText"] !== ""
        ? value["filterText"]
        : label,
    sortText:
      typeof value["sortText"] === "string" && value["sortText"] !== "" ? value["sortText"] : label,
    insertText,
    insertRange,
    additionalTextEdits: parseTextEdits(value["additionalTextEdits"]),
    deprecated:
      value["deprecated"] === true || (Array.isArray(rawTags) && rawTags.some((tag) => tag === 1)),
    snippet: value["insertTextFormat"] === 2,
    command: parseCommand(value["command"]),
    raw: value,
  };
}

export function parseCompletionResult(raw: unknown): CompletionResult {
  const source = Array.isArray(raw)
    ? raw
    : objectRecord(raw) && Array.isArray(raw["items"])
      ? raw["items"]
      : [];

  const items: CompletionCandidate[] = [];

  for (const entry of source) {
    const parsed = parseCompletionItem(entry);
    if (parsed !== undefined) items.push(parsed);
  }

  return { items, incomplete: objectRecord(raw) && raw["isIncomplete"] === true };
}

function scoreMatch(
  query: string,
  filterText: string,
): { readonly score: number; readonly matches: readonly number[] } | undefined {
  if (query === "") return { score: 0, matches: [] };
  const lower = filterText.toLowerCase();
  const wanted = query.toLowerCase();
  if (lower.startsWith(wanted)) {
    return {
      score: filterText.startsWith(query) ? 4 : 3,
      matches: Array.from({ length: query.length }, (_, i) => i),
    };
  }
  const matches: number[] = [];
  let boundaries = 0;
  for (const character of wanted) {
    const from = (matches.at(-1) ?? -1) + 1;
    let boundary: number | undefined;
    for (let i = from; i < filterText.length; i += 1) {
      const ch = filterText.charAt(i);
      const prev = filterText.charAt(i - 1);
      if (
        (i === 0 ||
          BOUNDARY_CHAR.test(prev) ||
          (ch !== ch.toLowerCase() && prev === prev.toLowerCase())) &&
        ch.toLowerCase() === character
      ) {
        boundary = i;
        break;
      }
    }
    const index = boundary ?? (matches.length === 0 ? -1 : lower.indexOf(character, from));
    if (index < 0) return undefined;
    if (boundary !== undefined) boundaries += 1;
    matches.push(index);
  }
  return { score: boundaries === matches.length ? 2 : 1, matches };
}

export function rankCompletionCandidates(
  items: readonly CompletionCandidate[],
  line: string,
  caret: LspPosition,
  startColumn: number,
): readonly RankedCompletionCandidate[] {
  return items
    .flatMap((item) => {
      const r = item.insertRange;
      const from =
        r !== null && r.start.line === caret.line && r.start.character <= caret.character
          ? r.start.character
          : startColumn;

      const found = scoreMatch(line.slice(from, caret.character), item.filterText);
      if (found === undefined) return [];
      const lead = item.filterText.endsWith(item.label)
        ? item.filterText.length - item.label.length
        : -1;

      return [
        {
          item,
          score: found.score,
          matches: lead < 0 ? [] : found.matches.map((i) => i - lead).filter((i) => i >= 0),
        },
      ];
    })
    .toSorted(
      (a, b) =>
        b.score - a.score ||
        (a.item.sortText < b.item.sortText ? -1 : a.item.sortText > b.item.sortText ? 1 : 0) ||
        (a.item.label < b.item.label ? -1 : a.item.label > b.item.label ? 1 : 0),
    )
    .slice(0, 120)
    .map(({ item, matches }) => ({ item, matches }));
}

/** Selects document offset ranges in the editor, the last one primary. */
export function selectOffsetRanges(
  editor: Editor<"file">,
  ranges: readonly { readonly start: number; readonly end: number }[],
): void {
  const document = editor.getEditState()?.document;
  if (document === undefined || ranges.length === 0) return;
  editor.setSelections(
    ranges.map((range) => ({
      start: document.positionAt(range.start),
      end: document.positionAt(range.end),
      direction: range.end > range.start ? "forward" : "none",
    })),
  );
}

/**
 * Inserts a completion with its additional edits and puts the caret where it belongs. A snippet's text is indented
 * to the line and its first tab stop selected. Returns a session that walks the other tab stops, or undefined when
 * there are none.
 */
export function applyCompletionToEditor(
  editor: Editor<"file">,
  resolved: CompletionCandidate,
  at: { readonly position: LspPosition; readonly line: string },
  session: { readonly requested: LspPosition; readonly start: number },
): SnippetSession | undefined {
  const document = editor.getEditState()?.document;
  if (document === undefined) return undefined;
  const parsed = resolved.snippet
    ? parseSnippet(resolved.insertText)
    : { text: resolved.insertText, stops: [] };
  const indent = /^[\t ]*/u.exec(at.line)?.[0] ?? "";
  const indented = parsed.text.replaceAll("\n", `\n${indent}`);
  const shift = (offset: number): number =>
    offset + indent.length * (parsed.text.slice(0, offset).split("\n").length - 1);
  const replace = resolved.insertRange;
  const typed = at.position.character - session.requested.character;
  const end: LspPosition =
    replace === null
      ? at.position
      : replace.end.line === at.position.line &&
          replace.end.character >= session.requested.character
        ? {
            line: replace.end.line,
            character: Math.max(replace.end.character + typed, at.position.character),
          }
        : replace.end;
  const mainEdit = {
    range: { start: replace?.start ?? { line: at.position.line, character: session.start }, end },
    newText: document.normalizeEol(indented),
  };
  const extraEdits = resolved.additionalTextEdits.map((edit) => ({
    range: edit.range,
    newText: document.normalizeEol(edit.newText),
  }));
  const startOffset = document.offsetAt(mainEdit.range.start);
  const beforeShift = extraEdits.reduce((acc, edit) => {
    const editEnd = document.offsetAt(edit.range.end);
    return editEnd <= startOffset
      ? acc + edit.newText.length - (editEnd - document.offsetAt(edit.range.start))
      : acc;
  }, 0);
  const absolute = (offset: number): number =>
    startOffset + beforeShift + document.normalizeEol(indented.slice(0, shift(offset))).length;
  const stops: SnippetStop[] = parsed.stops.map((stop) => ({
    index: stop.index,
    start: absolute(stop.start),
    end: absolute(stop.end),
  }));
  const snippet = new SnippetSession(stops, absolute(parsed.text.length));
  editor.applyEdits([...extraEdits, mainEdit]);
  const first = snippet.current();
  selectOffsetRanges(
    editor,
    first.kind === "select" ? first.ranges : [{ start: first.caret, end: first.caret }],
  );
  return snippet.navigable ? snippet : undefined;
}

export function parseHoverResult(raw: unknown): HoverInfo | undefined {
  if (!objectRecord(raw)) return undefined;
  const rawContents = raw["contents"];
  const contents = Array.isArray(rawContents)
    ? rawContents
        .map((entry) => parseMarkupText(entry).trim())
        .filter((part) => part !== "")
        .join("\n\n---\n\n")
    : parseMarkupText(rawContents).trim();

  if (contents === "") return undefined;
  const range = parseRange(raw["range"]);

  return range === undefined ? { contents } : { contents, range };
}

/**
 * Reads a `textDocument/documentSymbol` answer as a flat list, each parent before its children, with its depth.
 * It takes both the nested `DocumentSymbol` form and the flat `SymbolInformation` form. A symbol without detail
 * shows its container's name instead.
 */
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

/** Whether a WorkspaceEdit changes anything: a text edit, or a file made, moved or deleted. */
export function workspaceEditChanges(edit: WorkspaceEdit | null): boolean {
  if (edit === null) return false;
  const documentChanges = edit["documentChanges"];
  if (Array.isArray(documentChanges)) {
    return documentChanges.some(
      (change) =>
        objectRecord(change) &&
        (typeof change["kind"] === "string" ||
          (Array.isArray(change["edits"]) && change["edits"].length > 0)),
    );
  }
  const changes = edit["changes"];
  return (
    objectRecord(changes) &&
    Object.values(changes).some((edits) => Array.isArray(edits) && edits.length > 0)
  );
}

/** Reads a `textDocument/codeAction` answer. A bare `Command` in the list reads as an action with only a command. */
export function parseCodeActions(raw: unknown): readonly CodeActionItem[] {
  if (!Array.isArray(raw)) return [];
  const actions: CodeActionItem[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index];
    if (!objectRecord(item)) continue;
    const title = item["title"];
    if (typeof title !== "string" || title === "") continue;
    const kind = typeof item["kind"] === "string" ? item["kind"] : "";
    const disabled = item["disabled"];
    actions.push({
      id: `${String(index)}:${kind}:${title}`,
      title,
      kind,
      preferred: item["isPreferred"] === true,
      disabledReason:
        objectRecord(disabled) && typeof disabled["reason"] === "string"
          ? disabled["reason"]
          : null,
      edit: objectRecord(item["edit"]) ? item["edit"] : null,
      command:
        typeof item["command"] === "string" ? parseCommand(item) : parseCommand(item["command"]),
      raw: item,
    });
  }
  return actions;
}

export function parsePrepareRename(raw: unknown): PrepareRenameResult | undefined {
  if (!objectRecord(raw)) return undefined;
  const nestedRange = parseRange(raw["range"]);
  const placeholder = raw["placeholder"];
  if (nestedRange !== undefined && typeof placeholder === "string") {
    return { range: nestedRange, placeholder };
  }
  const directRange = parseRange(raw);
  return directRange === undefined ? undefined : { range: directRange, placeholder: "" };
}

/**
 * Sends one LSP request to the language server for `input.path` through `language.request`, after the pending
 * edits, and returns its result untouched. Rejects with the server's error when the language server answers with
 * one, or when `input.signal` aborts.
 */
export async function languageCall(
  input: LspFileRequest,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  await input.flushed?.();
  const response = await input.connection.call(
    "language.request",
    { folder: input.folder, path: input.path, method, params },
    input.signal === undefined ? undefined : { signal: input.signal },
  );

  return response.result;
}

/** The `TextDocumentPositionParams` for the request's file and position, with `extra` added. */
export function positionParams(
  input: LspPositionRequest,
  extra?: Record<string, unknown>,
): Record<string, unknown> {
  return {
    textDocument: { uri: toFileUri(input.folder, input.path) },
    position: { line: input.line, character: input.character },
    ...extra,
  };
}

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

export async function requestCompletions(
  input: LspPositionRequest & {
    readonly triggerKind?: 1 | 2 | 3;
    readonly triggerCharacter?: string;
  },
): Promise<CompletionResult> {
  const context: Record<string, unknown> = { triggerKind: input.triggerKind ?? 1 };
  if (input.triggerCharacter !== undefined) context["triggerCharacter"] = input.triggerCharacter;

  return parseCompletionResult(
    await languageCall(input, "textDocument/completion", positionParams(input, { context })),
  );
}

export async function resolveCompletionItem(
  input: LspFileRequest & { readonly item: CompletionCandidate },
): Promise<CompletionCandidate | undefined> {
  return parseCompletionItem(await languageCall(input, "completionItem/resolve", input.item.raw));
}

export async function requestHover(input: LspPositionRequest): Promise<HoverInfo | undefined> {
  return parseHoverResult(await languageCall(input, "textDocument/hover", positionParams(input)));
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

export async function requestCodeActions(
  input: LspFileRequest & {
    readonly range: LspRange;
    readonly diagnostics?: readonly DiagnosticItem[];
    readonly only?: readonly string[];
  },
): Promise<readonly CodeActionItem[]> {
  const context: Record<string, unknown> = {
    diagnostics: (input.diagnostics ?? []).map((d) => ({
      range: d.range,
      severity: SEVERITY_BY_CODE.indexOf(d.severity) + 1,
      message: d.message,
      ...(d.source === null ? {} : { source: d.source }),
      ...(d.code === null ? {} : { code: d.code }),
    })),
    ...(input.only !== undefined && input.only.length > 0 ? { only: [...input.only] } : {}),
  };

  return parseCodeActions(
    await languageCall(input, "textDocument/codeAction", {
      textDocument: { uri: toFileUri(input.folder, input.path) },
      range: input.range,
      context,
    }),
  );
}

export async function resolveCodeAction(
  input: LspFileRequest & { readonly action: CodeActionItem },
): Promise<CodeActionItem | undefined> {
  return parseCodeActions([await languageCall(input, "codeAction/resolve", input.action.raw)])[0];
}

export async function requestPrepareRename(
  input: LspPositionRequest,
): Promise<PrepareRenameResult | undefined> {
  return parsePrepareRename(
    await languageCall(input, "textDocument/prepareRename", positionParams(input)),
  );
}

/** Asks for the edit that renames the symbol at the position to `newName`, or null when the server has none. */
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

export async function requestFormat(
  input: LspFileRequest & { readonly tabSize: number; readonly insertSpaces: boolean },
): Promise<readonly LspTextEdit[]> {
  return parseTextEdits(
    await languageCall(input, "textDocument/formatting", {
      textDocument: { uri: toFileUri(input.folder, input.path) },
      options: { tabSize: input.tabSize, insertSpaces: input.insertSpaces },
    }),
  );
}

/** Applies text edits to the editor's document as one undoable step, unsaved, as typing would. */
export function applyEditorEdits(editor: Editor<"file">, edits: readonly LspTextEdit[]): void {
  const document = editor.getEditState()?.document;
  if (edits.length === 0) return;
  editor.applyEdits(
    edits.map((edit) => ({
      range: edit.range,
      newText: document === undefined ? edit.newText : document.normalizeEol(edit.newText),
    })),
  );
}

/**
 * Has the Nyte server carry out a WorkspaceEdit the file's language server answered with. Edits to a file an editor
 * has open land in its shared text, unsaved, and reach this editor as an edit it can undo. Other files change on
 * disk, and files are made, moved and deleted. An edit made for a version of a file that has changed since fails
 * as a whole.
 */
export async function applyWorkspaceEdit(
  input: LspFileRequest & { readonly edit: WorkspaceEdit },
): Promise<void> {
  await input.flushed?.();
  await input.connection.call(
    "language.apply",
    { folder: input.folder, path: input.path, edit: { ...input.edit } },
    input.signal === undefined ? undefined : { signal: input.signal },
  );
}
