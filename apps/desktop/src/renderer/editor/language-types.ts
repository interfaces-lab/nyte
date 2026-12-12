/** A zero-based line and a column counted in UTF-16 code units, as JavaScript strings and LSP count them. */
export interface TextPosition {
  readonly line: number;
  readonly utf16Column: number;
}

export interface TextRange {
  readonly start: TextPosition;
  readonly end: TextPosition;
}

/** A change to an open document: `range` null replaces the whole text. */
export interface TextChange {
  readonly range: TextRange | null;
  readonly text: string;
}

/** The text after one change; a position past its line's end or the text's end is clamped there. */
export function applyTextChange(text: string, change: TextChange): string {
  if (change.range === null) return change.text;

  return (
    text.slice(0, textOffset(text, change.range.start)) +
    change.text +
    text.slice(textOffset(text, change.range.end))
  );
}

/** The string index of a position, its column clamped to its line and its line to the text. */
export function textOffset(text: string, position: TextPosition): number {
  let start = 0;

  for (let line = 0; line < position.line; line += 1) {
    const next = text.indexOf("\n", start);

    if (next < 0) return text.length;
    start = next + 1;
  }

  const end = text.indexOf("\n", start);

  return Math.min(start + position.utf16Column, end < 0 ? text.length : end);
}

export interface TextEdit {
  readonly range: TextRange;
  readonly text: string;
}

/** Edits per file, each file's edits against the text the server saw; paths are absolute. */
export interface WorkspaceEdit {
  readonly files: readonly { readonly path: string; readonly edits: readonly TextEdit[] }[];
}

/** A place in a file; `path` is absolute. */
export interface LanguageLocation {
  readonly path: string;
  readonly range: TextRange;
}

/** The languages the server has a language server for, as `language.*` names them. */
export type LanguageName = "go" | "typescript" | "rust" | "c" | "swift" | "python";

const LANGUAGES: Readonly<
  Record<
    LanguageName,
    {
      readonly label: string;
      readonly extensions: readonly string[];
      readonly names?: readonly string[];
      readonly triggers: string;
    }
  >
> = {
  go: { label: "Go", extensions: [".go"], names: ["go.mod", "go.work"], triggers: "." },
  typescript: {
    label: "TypeScript and JavaScript",
    extensions: [".ts", ".tsx", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs"],
    triggers: ".\"'`/@<#",
  },
  rust: { label: "Rust", extensions: [".rs"], triggers: ".:" },
  c: {
    label: "C and C++",
    extensions: [".c", ".h", ".cc", ".cpp", ".cxx", ".hpp", ".m", ".mm"],
    triggers: ".>:",
  },
  swift: { label: "Swift", extensions: [".swift"], triggers: "." },
  python: { label: "Python", extensions: [".py"], triggers: "." },
};

const LANGUAGE_NAMES: readonly LanguageName[] = [
  "go",
  "typescript",
  "rust",
  "c",
  "swift",
  "python",
];

interface FoundLanguage {
  readonly name: LanguageName;
  readonly label: string;
  readonly triggers: string;
}

/** The language a file is in, of those the server has a language server for. */
export function findLanguage(path: string): FoundLanguage | null {
  const file = path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
  const dot = file.lastIndexOf(".");
  const extension = dot < 0 ? "" : file.slice(dot).toLowerCase();

  for (const name of LANGUAGE_NAMES) {
    const language = LANGUAGES[name];

    if (language.names?.includes(file) === true || language.extensions.includes(extension)) {
      return { name, label: language.label, triggers: language.triggers };
    }
  }

  return null;
}

/** One language server for one project root, as `language.status` says it is doing. */
export interface LanguageServerView {
  readonly server: string;
  readonly root: string;
  readonly state:
    | { readonly kind: "starting" }
    | { readonly kind: "ready" }
    | { readonly kind: "missing"; readonly hint: string }
    | { readonly kind: "failed"; readonly reason: string };
}

export type DiagnosticSeverity = "error" | "warning" | "information" | "hint";

export interface LanguageDiagnostic {
  readonly range: TextRange;
  readonly severity: DiagnosticSeverity;
  readonly message: string;
  readonly source: string | null;
  readonly code: string | null;
  readonly tags: readonly ("unnecessary" | "deprecated")[];
  readonly related: readonly { readonly location: LanguageLocation; readonly message: string }[];
}

export type CompletionTrigger =
  | { readonly kind: "invoked" }
  | { readonly kind: "character"; readonly character: string }
  | { readonly kind: "incomplete" };

/** Names one item of one completion answer; any later completion makes it stale. */
export interface CompletionResolveToken {
  readonly kind: "completion";
  readonly answer: number;
  readonly item: number;
}

export type CompletionKind =
  | "text"
  | "method"
  | "function"
  | "constructor"
  | "field"
  | "variable"
  | "class"
  | "interface"
  | "module"
  | "property"
  | "unit"
  | "value"
  | "enum"
  | "keyword"
  | "snippet"
  | "color"
  | "file"
  | "reference"
  | "folder"
  | "enumMember"
  | "constant"
  | "struct"
  | "event"
  | "operator"
  | "typeParameter";

/** A tab stop in `insert.text`, counted in UTF-16 code units from its start; the last is where the caret ends, `$0` or the end of the text. */
export interface SnippetStop {
  readonly utf16Start: number;
  readonly utf16Length: number;
}

/** `tail` follows the label (parameters), `type` sits at the row's end; `insert.replace` null inserts at the caret. */
export interface CompletionItem {
  readonly label: string;
  readonly kind: CompletionKind;
  readonly tail: string;
  readonly type: string;
  readonly documentation: string;
  readonly filter: string;
  readonly sort: string;
  readonly insert: {
    readonly text: string;
    readonly stops: readonly SnippetStop[];
    readonly replace: TextRange | null;
  };
  readonly additionalEdits: readonly TextEdit[];
  readonly commitCharacters: readonly string[];
  readonly preselect: boolean;
  readonly deprecated: boolean;
  readonly resolve: CompletionResolveToken | null;
}

export interface CompletionList {
  readonly items: readonly CompletionItem[];
  readonly incomplete: boolean;
}

export interface Hover {
  readonly markdown: string;
  readonly range: TextRange | null;
}

export type SymbolKind =
  | "file"
  | "module"
  | "namespace"
  | "package"
  | "class"
  | "method"
  | "property"
  | "field"
  | "constructor"
  | "enum"
  | "interface"
  | "function"
  | "variable"
  | "constant"
  | "string"
  | "number"
  | "boolean"
  | "array"
  | "object"
  | "key"
  | "null"
  | "enumMember"
  | "struct"
  | "event"
  | "operator"
  | "typeParameter";

/** One row of a document's outline in document order; `depth` 0 is top level and a child follows its parent. */
export interface DocumentSymbol {
  readonly name: string;
  readonly detail: string;
  readonly kind: SymbolKind;
  readonly range: TextRange;
  readonly selection: TextRange;
  readonly depth: number;
  readonly deprecated: boolean;
}

/** `placeholder` is empty when the server named only the range, whose text is then the name. */
export interface RenameTarget {
  readonly range: TextRange;
  readonly placeholder: string;
}

/** `refused` carries the server's reason, or ours for an edit that would create, rename or delete a file. */
export type RenameOutcome =
  | { readonly kind: "edit"; readonly edit: WorkspaceEdit }
  | { readonly kind: "refused"; readonly reason: string };

/** Names one action of one code-action answer; any later answer makes it stale. */
export interface CodeActionResolveToken {
  readonly kind: "codeAction";
  readonly answer: number;
  readonly item: number;
}

export type CodeActionKind =
  | "quickfix"
  | "refactor"
  | "refactor.extract"
  | "refactor.inline"
  | "refactor.rewrite"
  | "source"
  | "source.organizeImports"
  | "source.fixAll"
  | "other";

export interface CodeAction {
  readonly title: string;
  readonly kind: CodeActionKind;
  readonly preferred: boolean;
  readonly disabled: string | null;
  readonly token: CodeActionResolveToken;
}

/** The edit an action makes; nothing is written to disk. */
export type CodeActionOutcome =
  | { readonly kind: "edit"; readonly edit: WorkspaceEdit }
  | { readonly kind: "stale" }
  | { readonly kind: "refused"; readonly reason: string };
