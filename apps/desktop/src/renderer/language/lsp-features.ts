import type { SymbolKindName } from "@nyte-ai/ui/editor/symbol-kind";
import {
  fileUriToRelative,
  languageCall,
  objectRecord,
  parseMarkupText,
  parsePosition,
  parseRange,
  positionParams,
  SYMBOL_KINDS,
  toFileUri,
} from "./lsp.ts";
import type {
  LspCommand,
  LspFileRequest,
  LspPosition,
  LspPositionRequest,
  LspRange,
} from "./lsp.ts";

interface SignatureParameterView {
  readonly label: string;
  readonly span: readonly [start: number, end: number] | undefined;
  readonly documentation: string;
}

interface SignatureView {
  readonly label: string;
  readonly documentation: string;
  readonly parameters: readonly SignatureParameterView[];
  readonly activeParameter: number | undefined;
}

export interface SignatureHelpView {
  readonly signatures: readonly SignatureView[];
  readonly activeSignature: number;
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

export interface DocumentHighlightItem {
  readonly range: LspRange;
  readonly kind: "text" | "read" | "write";
}

function parseDocumentHighlights(raw: unknown): readonly DocumentHighlightItem[] {
  if (!Array.isArray(raw)) return [];

  return raw.flatMap((entry) => {
    if (!objectRecord(entry)) return [];
    const range = parseRange(entry["range"]);
    const kind = entry["kind"] === 3 ? "write" : entry["kind"] === 2 ? "read" : "text";

    return range === undefined ? [] : [{ range, kind }];
  });
}

export interface WorkspaceSymbolItem {
  readonly name: string;
  readonly kind: SymbolKindName;
  readonly container: string;
  readonly path: string;
  readonly line: number;
  readonly column: number;
}

function parseWorkspaceSymbols(raw: unknown, folder: string): readonly WorkspaceSymbolItem[] {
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

export interface LinkedEditingRanges {
  readonly ranges: readonly LspRange[];
  readonly wordPattern: RegExp | undefined;
}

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

/** An inlay hint: text a language server shows at a position, such as a parameter's name or an inferred type. */
export interface InlayHintItem {
  readonly position: LspPosition;
  readonly label: string;
  readonly paddingLeft: boolean;
  readonly paddingRight: boolean;
}

/** The hints in a textDocument/inlayHint answer, with a label of parts joined into one. */
export function parseInlayHints(raw: unknown): readonly InlayHintItem[] {
  if (!Array.isArray(raw)) return [];

  return raw.flatMap((entry) => {
    if (!objectRecord(entry)) return [];
    const position = parsePosition(entry["position"]);
    const label = inlayLabel(entry["label"]);

    return position === undefined || label === ""
      ? []
      : [
          {
            position,
            label,
            paddingLeft: entry["paddingLeft"] === true,
            paddingRight: entry["paddingRight"] === true,
          },
        ];
  });
}

function inlayLabel(raw: unknown): string {
  if (typeof raw === "string") return raw;
  if (!Array.isArray(raw)) return "";

  return raw
    .map((part) => (objectRecord(part) && typeof part["value"] === "string" ? part["value"] : ""))
    .join("");
}

export interface CallHierarchyNode {
  readonly name: string;
  readonly kind: SymbolKindName;
  readonly path: string;
  readonly selectionRange: LspRange;
  readonly raw: Record<string, unknown>;
}

export interface CallHierarchyCall {
  readonly item: CallHierarchyNode;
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

export function parseCallHierarchyItems(
  raw: unknown,
  folder: string,
): readonly CallHierarchyNode[] {
  return (Array.isArray(raw) ? raw : []).flatMap((entry) => {
    const node = parseCallHierarchyNode(entry, folder);

    return node === undefined ? [] : [node];
  });
}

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

export async function requestDocumentHighlights(
  input: LspPositionRequest,
): Promise<readonly DocumentHighlightItem[]> {
  return parseDocumentHighlights(
    await languageCall(input, "textDocument/documentHighlight", positionParams(input)),
  );
}

export async function requestWorkspaceSymbols(
  input: LspFileRequest & { readonly query: string },
): Promise<readonly WorkspaceSymbolItem[]> {
  return parseWorkspaceSymbols(
    await languageCall(input, "workspace/symbol", { query: input.query }),
    input.folder,
  );
}

export async function requestLinkedEditingRanges(
  input: LspPositionRequest,
): Promise<LinkedEditingRanges | undefined> {
  return parseLinkedEditingRanges(
    await languageCall(input, "textDocument/linkedEditingRange", positionParams(input)),
  );
}

/** Asks the file's language server for the inlay hints in a range of the file. */
export async function requestInlayHints(
  input: LspFileRequest & { readonly range: LspRange },
): Promise<readonly InlayHintItem[]> {
  return parseInlayHints(
    await languageCall(input, "textDocument/inlayHint", {
      textDocument: { uri: toFileUri(input.folder, input.path) },
      range: input.range,
    }),
  );
}

export async function prepareCallHierarchy(
  input: LspPositionRequest,
): Promise<readonly CallHierarchyNode[]> {
  return parseCallHierarchyItems(
    await languageCall(input, "textDocument/prepareCallHierarchy", positionParams(input)),
    input.folder,
  );
}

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

export async function executeCommand(
  input: LspFileRequest & { readonly command: LspCommand },
): Promise<unknown> {
  return languageCall(input, "workspace/executeCommand", {
    command: input.command.command,
    ...(input.command.arguments === undefined ? {} : { arguments: [...input.command.arguments] }),
  });
}
