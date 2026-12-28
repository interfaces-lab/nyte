import type { Connection } from "@nyte-ai/sdk/connect";
import type { Editor, Marker, MarkerSeverity } from "@nyte-ai/ui/diffs/edit";
import type { DiagnosticSeverity } from "@nyte-ai/ui/editor/diagnostic";
import type { SymbolKindName } from "@nyte-ai/ui/editor/symbol-kind";
import { applyRemoteEdits } from "../editing/remote-edits.ts";
import { parseSnippet, SnippetSession } from "./snippet.ts";
import type { SnippetStop } from "./snippet.ts";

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

/** The runs that were going when a problem appeared, and still are. */
export interface DuringRun {
  readonly chats: readonly { readonly title: string; readonly waiting: boolean }[];
  /** Its file was not checked before the run, so the problem may have been there. */
  readonly older: boolean;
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
  /** As its server sent it, which is how the server takes it back. */
  readonly raw: Record<string, unknown>;
  readonly during?: DuringRun;
}

export interface DefinitionTarget {
  /** Relative to the folder, or absolute outside it. */
  readonly path: string;
  readonly line: number;
  readonly column: number;
}

/** A target as a language server answers it. */
export interface LocatedTarget extends DefinitionTarget {
  readonly range: LspRange;
}

export interface LspCommand {
  readonly title: string;
  readonly command: string;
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

export type WorkspaceEdit = Readonly<Record<string, unknown>>;

export interface CodeActionItem {
  readonly id: string;
  readonly title: string;
  readonly kind: string;
  readonly preferred: boolean;
  readonly edit: WorkspaceEdit | null;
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
  /** Relative to the folder, or absolute outside it. */
  readonly path: string;
  /** For a path outside the folder, the file in it whose language server answers. */
  readonly through?: string | undefined;
  readonly signal?: AbortSignal;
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
  readonly raw: Record<string, unknown>;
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

export function objectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A position as a language server sends one, or undefined when it isn't one. */
export function parsePosition(value: unknown): LspPosition | undefined {
  if (!objectRecord(value)) return undefined;
  const { line, character } = value;

  return typeof line === "number" && typeof character === "number"
    ? { line, character }
    : undefined;
}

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

function parseTextEdits(raw: unknown): readonly LspTextEdit[] {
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
  const fullPath = path.startsWith("/")
    ? path
    : path === ""
      ? cleanFolder || "/"
      : `${cleanFolder}/${path}`;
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

/** A path as a reader wants it: a module's own path for one in a Go or TypeScript install. */
export function shortPath(path: string): string {
  if (!path.startsWith("/")) return path;
  const [, version, library] =
    /\/(?:go\/|toolchain@v[\d.]+-go)(\d[\d.]*\d)[^/]*\/src\/(.+)$/u.exec(path) ?? [];

  return (
    (version === undefined ? undefined : `Go ${version}/${library ?? ""}`) ??
    /\/pkg\/mod\/(.+)$/u.exec(path)?.[1] ??
    /\/node_modules\/(.+)$/u.exec(path)?.[1] ??
    /\/src\/(.+)$/u.exec(path)?.[1] ??
    path
  );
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
    raw: value,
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
  const items: DiagnosticItem[] = [];
  for (const item of raw) {
    const parsed = parseDiagnostic(item);
    if (parsed === undefined) continue;
    if (parsed.severity === "error") errors += 1;
    else if (parsed.severity === "warning") warnings += 1;
    items.push({
      path,
      line: parsed.range.start.line + 1,
      column: parsed.range.start.character + 1,
      severity: parsed.severity,
      message: parsed.message,
      source: parsed.source,
      code: parsed.code,
      range: parsed.range,
      raw: parsed.raw,
    });
  }
  return { markers: diagnosticMarkers(items), summary: { errors, warnings }, items };
}

/** The editor's underlines: a problem from a run that goes on is drawn as a hint is, whatever its severity. */
export function diagnosticMarkers(items: readonly DiagnosticItem[]): Marker[] {
  return items.map((item) => ({
    start: item.range.start,
    end: item.range.end,
    severity: item.during === undefined ? MARKER_SEVERITY[item.severity] : "hint",
    message: item.message,
    ...(item.source === null ? {} : { source: item.source }),
  }));
}

/** Says when a problem appeared, and not whose it is or that it will be fixed. */
export function duringText({ chats, older }: DuringRun): readonly string[] {
  return [
    ...chats.map(
      ({ title, waiting }) =>
        `Appeared while ${title} was working. It’s ${waiting ? "waiting for your answer" : "still working"}.`,
    ),
    ...(older ? ["May be older: this file wasn’t checked before the run."] : []),
  ];
}

function parseLocationTarget(value: unknown, folder: string): LocatedTarget | undefined {
  if (!objectRecord(value)) return undefined;
  const uri = typeof value["uri"] === "string" ? value["uri"] : value["targetUri"];
  const range =
    parseRange(value["range"]) ??
    parseRange(value["targetSelectionRange"]) ??
    parseRange(value["targetRange"]);

  if (typeof uri !== "string" || range === undefined) return undefined;
  const path =
    fileUriToRelative(uri, folder) ??
    (uri.startsWith("file:///") ? decodeURIComponent(uri.slice("file://".length)) : undefined);

  return path === undefined
    ? undefined
    : { path, line: range.start.line + 1, column: range.start.character + 1, range };
}

export function parseLocationTargets(raw: unknown, folder: string): readonly LocatedTarget[] {
  const seen = new Set<string>();
  const unique: LocatedTarget[] = [];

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
    detail: typeof value["detail"] === "string" && value["detail"] !== label ? value["detail"] : "",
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

const GOPLS_COMMANDS_THAT_ASK = new Set(["gopls.implement_interface", "gopls.move_declaration"]);

/**
 * The actions the editor can run. One a server lists as disabled is not among them: TypeScript
 * lists every refactor it knows wherever it is asked, most of them disabled. gopls answers `command/resolve` for the commands above with
 * `formFields`, questions the editor has no form for, so they are left out. Asking it about each
 * action would cost a request for each. Another command that asks is listed, and running it shows
 * gopls's error.
 */
export function parseCodeActions(raw: unknown): readonly CodeActionItem[] {
  if (!Array.isArray(raw)) return [];
  const actions: CodeActionItem[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index];
    if (!objectRecord(item) || objectRecord(item["disabled"])) continue;
    const title = item["title"];
    if (typeof title !== "string" || title === "") continue;
    const command =
      typeof item["command"] === "string" ? parseCommand(item) : parseCommand(item["command"]);
    if (command !== null && GOPLS_COMMANDS_THAT_ASK.has(command.command)) continue;
    const kind = typeof item["kind"] === "string" ? item["kind"] : "";
    actions.push({
      id: `${String(index)}:${kind}:${title}`,
      title,
      kind,
      preferred: item["isPreferred"] === true,
      edit: objectRecord(item["edit"]) ? item["edit"] : null,
      command,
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

export async function languageCall(
  input: LspFileRequest,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  await input.flushed?.();
  const response = await input.connection.call(
    "language.request",
    { folder: input.folder, path: input.through ?? input.path, method, params },
    input.signal === undefined ? undefined : { signal: input.signal },
  );

  return response.result;
}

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

export async function requestCodeActions(
  input: LspFileRequest & {
    readonly range: LspRange;
    readonly diagnostics?: readonly DiagnosticItem[];
    readonly only?: readonly string[];
  },
): Promise<readonly CodeActionItem[]> {
  const context: Record<string, unknown> = {
    diagnostics: (input.diagnostics ?? []).map((diagnostic) => diagnostic.raw),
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

/** Applies a server's edits to the editor's text, as the lines they change. */
export function applyEditorEdits(editor: Editor<"file">, edits: readonly LspTextEdit[]): void {
  applyRemoteEdits(
    editor,
    edits
      .toSorted(
        (a, b) =>
          b.range.start.line - a.range.start.line ||
          b.range.start.character - a.range.start.character,
      )
      .map((edit) => ({ range: edit.range, text: edit.newText })),
  );
}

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
