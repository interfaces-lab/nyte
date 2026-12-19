import type { SymbolKindName } from "@nyte-ai/ui/editor/symbol-kind";
import {
  fileUriToRelative,
  languageCall,
  objectRecord,
  parseLocationTargets,
  parseMarkupText,
  parseRange,
  positionParams,
  SYMBOL_KINDS,
} from "./lsp.ts";
import type {
  DefinitionTarget,
  LspCommand,
  LspFileRequest,
  LspPositionRequest,
  LspRange,
} from "./lsp.ts";

/** One parameter of a signature in the parameter hints. */
export interface SignatureParameterView {
  /** The parameter as the signature writes it, such as `count: number`. */
  readonly label: string;
  /** Where the parameter sits in its signature's label, as UTF-16 offsets. */
  readonly span: readonly [start: number, end: number] | undefined;
  /** The parameter's documentation in Markdown, or an empty string. */
  readonly documentation: string;
}

/** One signature, or overload, of the function being called. */
export interface SignatureView {
  /** The whole signature, such as `slice(start?: number, end?: number): string`. */
  readonly label: string;
  /** The function's documentation in Markdown, or an empty string. */
  readonly documentation: string;
  /** The parameters, in order. */
  readonly parameters: readonly SignatureParameterView[];
  /** The parameter the caret is in, or undefined when the call has more arguments than the signature. */
  readonly activeParameter: number | undefined;
}

/** A `textDocument/signatureHelp` answer, ready for the parameter hints. */
export interface SignatureHelpView {
  /** The signatures, with at least one. */
  readonly signatures: readonly SignatureView[];
  /** The signature the server picked, as an index into `signatures`. */
  readonly activeSignature: number;
  /** The answer as the server sent it, which a retrigger sends back. */
  readonly raw: Record<string, unknown>;
}

function parseSignature(value: unknown, fallbackActive: unknown): SignatureView | undefined {
  if (!objectRecord(value) || typeof value["label"] !== "string") return undefined;
  const label = value["label"];
  const parameters: SignatureParameterView[] = [];
  let searchFrom = Math.max(0, label.indexOf("(") + 1);

  for (const entry of Array.isArray(value["parameters"]) ? value["parameters"] : []) {
    if (!objectRecord(entry)) continue;
    const raw = entry["label"];
    let span: readonly [number, number] | undefined;

    if (
      Array.isArray(raw) &&
      typeof raw[0] === "number" &&
      typeof raw[1] === "number" &&
      raw[0] <= raw[1]
    ) {
      span = [raw[0], Math.min(raw[1], label.length)];
    } else if (typeof raw === "string" && raw !== "") {
      const at = label.indexOf(raw, searchFrom);
      const found = at === -1 ? label.indexOf(raw) : at;

      span = found === -1 ? undefined : [found, found + raw.length];
    }
    if (span !== undefined) searchFrom = span[1];
    parameters.push({
      label: span === undefined ? (typeof raw === "string" ? raw : "") : label.slice(...span),
      span,
      documentation: parseMarkupText(entry["documentation"]).trim(),
    });
  }
  const own = value["activeParameter"];
  const chosen =
    typeof own === "number" ? own : typeof fallbackActive === "number" ? fallbackActive : 0;

  return {
    label,
    documentation: parseMarkupText(value["documentation"]).trim(),
    parameters,
    activeParameter:
      parameters.length > 0 && chosen >= 0 && chosen < parameters.length ? chosen : undefined,
  };
}

/**
 * Reads a `textDocument/signatureHelp` answer, or undefined when it has no signatures. A parameter labelled by
 * string gets its span by searching the signature's label.
 */
export function parseSignatureHelp(raw: unknown): SignatureHelpView | undefined {
  if (!objectRecord(raw) || !Array.isArray(raw["signatures"])) return undefined;
  const signatures = raw["signatures"].flatMap((entry) => {
    const parsed = parseSignature(entry, raw["activeParameter"]);

    return parsed === undefined ? [] : [parsed];
  });
  if (signatures.length === 0) return undefined;
  const active = raw["activeSignature"];

  return {
    signatures,
    activeSignature:
      typeof active === "number" && active >= 0 && active < signatures.length ? active : 0,
    raw,
  };
}

/** One use of the symbol under the caret, from `textDocument/documentHighlight`. */
export interface DocumentHighlightItem {
  /** Where the use is. */
  readonly range: LspRange;
  /** Whether the use reads or writes the symbol, or `text` for a plain textual match. */
  readonly kind: "text" | "read" | "write";
}

/** Reads a `textDocument/documentHighlight` answer, skipping entries without a range. */
export function parseDocumentHighlights(raw: unknown): readonly DocumentHighlightItem[] {
  if (!Array.isArray(raw)) return [];

  return raw.flatMap((entry) => {
    if (!objectRecord(entry)) return [];
    const range = parseRange(entry["range"]);
    const kind = entry["kind"] === 3 ? "write" : entry["kind"] === 2 ? "read" : "text";

    return range === undefined ? [] : [{ range, kind }];
  });
}

/** A symbol from a project-wide search, `workspace/symbol`. */
export interface WorkspaceSymbolItem {
  /** The symbol's name. */
  readonly name: string;
  /** What sort of symbol it is, such as `function` or `class`. */
  readonly kind: SymbolKindName;
  /** The name of what holds the symbol, such as its class, or an empty string. */
  readonly container: string;
  /** The file's path in the folder. */
  readonly path: string;
  /** The 1-based line the symbol starts on. */
  readonly line: number;
  /** The 1-based column the symbol starts at. */
  readonly column: number;
}

/** Reads a `workspace/symbol` answer, keeping only symbols in files inside `folder`. */
export function parseWorkspaceSymbols(
  raw: unknown,
  folder: string,
): readonly WorkspaceSymbolItem[] {
  if (!Array.isArray(raw)) return [];

  return raw.flatMap((entry) => {
    if (!objectRecord(entry) || typeof entry["name"] !== "string" || entry["name"] === "") {
      return [];
    }
    const location = entry["location"];
    if (!objectRecord(location) || typeof location["uri"] !== "string") return [];
    const path = fileUriToRelative(location["uri"], folder);
    if (path === undefined) return [];
    const start = parseRange(location["range"])?.start ?? { line: 0, character: 0 };
    const rawKind = entry["kind"];

    return [
      {
        name: entry["name"],
        kind: typeof rawKind === "number" ? (SYMBOL_KINDS[rawKind - 1] ?? "variable") : "variable",
        container: typeof entry["containerName"] === "string" ? entry["containerName"] : "",
        path,
        line: start.line + 1,
        column: start.character + 1,
      },
    ];
  });
}

/** Ranges that change together, such as the names of an opening and a closing tag. */
export interface LinkedEditingRanges {
  /** The ranges, at least two. */
  readonly ranges: readonly LspRange[];
  /** What the edited text must match for the others to follow it, or undefined for anything. */
  readonly wordPattern: RegExp | undefined;
}

/** Reads a `textDocument/linkedEditingRange` answer, or undefined when it links fewer than two ranges. */
export function parseLinkedEditingRanges(raw: unknown): LinkedEditingRanges | undefined {
  if (!objectRecord(raw) || !Array.isArray(raw["ranges"])) return undefined;
  const ranges = raw["ranges"].flatMap((entry) => {
    const range = parseRange(entry);

    return range === undefined ? [] : [range];
  });
  if (ranges.length < 2) return undefined;
  let wordPattern: RegExp | undefined;

  if (typeof raw["wordPattern"] === "string") {
    try {
      wordPattern = new RegExp(`^(?:${raw["wordPattern"]})$`, "u");
    } catch {
      wordPattern = undefined;
    }
  }

  return { ranges, wordPattern };
}

/** A function or method in the call hierarchy. */
export interface CallHierarchyNode {
  /** The function's name. */
  readonly name: string;
  /** What sort of symbol it is, such as `function` or `method`. */
  readonly kind: SymbolKindName;
  /** The file's path in the folder. */
  readonly path: string;
  /** The function's name in its file, where navigation lands. */
  readonly selectionRange: LspRange;
  /** The item as the server sent it, which the calls requests send back. */
  readonly raw: Record<string, unknown>;
}

/** One caller or callee of a function in the call hierarchy. */
export interface CallHierarchyCall {
  /** The caller for incoming calls, or the callee for outgoing ones. */
  readonly item: CallHierarchyNode;
  /** The call expressions: in the caller for incoming calls, in the item asked about for outgoing ones. */
  readonly ranges: readonly LspRange[];
}

function parseCallHierarchyNode(value: unknown, folder: string): CallHierarchyNode | undefined {
  if (
    !objectRecord(value) ||
    typeof value["name"] !== "string" ||
    typeof value["uri"] !== "string"
  ) {
    return undefined;
  }
  const path = fileUriToRelative(value["uri"], folder);
  const selectionRange = parseRange(value["selectionRange"]) ?? parseRange(value["range"]);
  if (path === undefined || selectionRange === undefined) return undefined;
  const rawKind = value["kind"];

  return {
    name: value["name"],
    kind: typeof rawKind === "number" ? (SYMBOL_KINDS[rawKind - 1] ?? "function") : "function",
    path,
    selectionRange,
    raw: value,
  };
}

/** Reads a `textDocument/prepareCallHierarchy` answer, keeping only items in files inside `folder`. */
export function parseCallHierarchyItems(
  raw: unknown,
  folder: string,
): readonly CallHierarchyNode[] {
  return (Array.isArray(raw) ? raw : []).flatMap((entry) => {
    const node = parseCallHierarchyNode(entry, folder);

    return node === undefined ? [] : [node];
  });
}

/** Reads a `callHierarchy/incomingCalls` or `callHierarchy/outgoingCalls` answer, as `direction` names. */
export function parseCallHierarchyCalls(
  raw: unknown,
  folder: string,
  direction: "incoming" | "outgoing",
): readonly CallHierarchyCall[] {
  return (Array.isArray(raw) ? raw : []).flatMap((entry) => {
    if (!objectRecord(entry)) return [];
    const item = parseCallHierarchyNode(entry[direction === "incoming" ? "from" : "to"], folder);
    if (item === undefined) return [];
    const ranges = (Array.isArray(entry["fromRanges"]) ? entry["fromRanges"] : []).flatMap(
      (range) => {
        const parsed = parseRange(range);

        return parsed === undefined ? [] : [parsed];
      },
    );

    return [{ item, ranges }];
  });
}

/**
 * Asks for the parameter hints at the position. `triggerKind` is LSP's: 1 when the user asked, 2 when a trigger
 * character was typed and 3 when the caret moved or the text changed. `active` is the help showing now, with
 * the signature the user selected, so the server can keep it.
 */
export async function requestSignatureHelp(
  input: LspPositionRequest & {
    readonly triggerKind: 1 | 2 | 3;
    readonly triggerCharacter?: string;
    readonly active?: SignatureHelpView & { readonly selected: number };
  },
): Promise<SignatureHelpView | undefined> {
  const context: Record<string, unknown> = {
    triggerKind: input.triggerKind,
    isRetrigger: input.active !== undefined,
  };
  if (input.triggerCharacter !== undefined) context["triggerCharacter"] = input.triggerCharacter;
  if (input.active !== undefined) {
    context["activeSignatureHelp"] = {
      ...input.active.raw,
      activeSignature: input.active.selected,
    };
  }

  return parseSignatureHelp(
    await languageCall(input, "textDocument/signatureHelp", positionParams(input, { context })),
  );
}

/** Asks for the other uses of the symbol at the position in the same file. */
export async function requestDocumentHighlights(
  input: LspPositionRequest,
): Promise<readonly DocumentHighlightItem[]> {
  return parseDocumentHighlights(
    await languageCall(input, "textDocument/documentHighlight", positionParams(input)),
  );
}

/** Finds the type definition or the implementations of the symbol at the position, as `kind` names. */
export async function lookupTargets(
  input: LspPositionRequest,
  kind: "typeDefinition" | "implementation",
): Promise<readonly DefinitionTarget[]> {
  return parseLocationTargets(
    await languageCall(input, `textDocument/${kind}`, positionParams(input)),
    input.folder,
  );
}

/** Searches the project's symbols through the server that serves `path`. */
export async function requestWorkspaceSymbols(
  input: LspFileRequest & { readonly query: string },
): Promise<readonly WorkspaceSymbolItem[]> {
  return parseWorkspaceSymbols(
    await languageCall(input, "workspace/symbol", { query: input.query }),
    input.folder,
  );
}

/** Asks for the ranges that should change with the one at the position, such as a tag's partner. */
export async function requestLinkedEditingRanges(
  input: LspPositionRequest,
): Promise<LinkedEditingRanges | undefined> {
  return parseLinkedEditingRanges(
    await languageCall(input, "textDocument/linkedEditingRange", positionParams(input)),
  );
}

/** Asks for the function at the position as call hierarchy items, which {@linkcode requestCallHierarchyCalls} takes. */
export async function prepareCallHierarchy(
  input: LspPositionRequest,
): Promise<readonly CallHierarchyNode[]> {
  return parseCallHierarchyItems(
    await languageCall(input, "textDocument/prepareCallHierarchy", positionParams(input)),
    input.folder,
  );
}

/** Asks for the functions that call `item`, or the ones it calls, as `direction` names. */
export async function requestCallHierarchyCalls(
  input: LspFileRequest & {
    readonly item: CallHierarchyNode;
    readonly direction: "incoming" | "outgoing";
  },
): Promise<readonly CallHierarchyCall[]> {
  return parseCallHierarchyCalls(
    await languageCall(
      input,
      input.direction === "incoming"
        ? "callHierarchy/incomingCalls"
        : "callHierarchy/outgoingCalls",
      { item: input.item.raw },
    ),
    input.folder,
    input.direction,
  );
}

/**
 * Asks the server that serves the file to run one of its commands. A command that changes code comes back to the
 * client as `workspace/applyEdit`, which the Nyte server applies, so open editors follow from their documents.
 */
export async function executeCommand(
  input: LspFileRequest & { readonly command: LspCommand },
): Promise<unknown> {
  return languageCall(input, "workspace/executeCommand", {
    command: input.command.command,
    ...(input.command.arguments === undefined ? {} : { arguments: [...input.command.arguments] }),
  });
}
