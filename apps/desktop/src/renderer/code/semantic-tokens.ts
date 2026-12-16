import type { EditorChange } from "@nyte-ai/ui/diffs/edit";

export interface EncodedSemanticTokens {
  readonly types: readonly string[];
  readonly modifiers: readonly string[];
  readonly data: readonly number[];
}

export interface SemanticToken {
  readonly character: number;
  readonly length: number;
  readonly type: string;
  readonly modifiers: readonly string[];
}

export type SemanticColors = Readonly<Record<string, unknown>>;

const NAMES = new Set([
  "namespace",
  "type",
  "class",
  "enum",
  "interface",
  "struct",
  "typeParameter",
  "parameter",
  "variable",
  "property",
  "enumMember",
  "event",
  "function",
  "method",
  "macro",
  "decorator",
  "label",
]);

const HEX = /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/iu;

export function decodeSemanticTokens(
  encoded: EncodedSemanticTokens,
): Map<number, readonly SemanticToken[]> {
  const lines = new Map<number, SemanticToken[]>();
  const { data, types, modifiers } = encoded;
  let line = 0;
  let character = 0;

  for (let index = 0; index < data.length; index += 5) {
    const lineDelta = data[index] ?? 0;
    const bits = data[index + 4] ?? 0;
    const type = types[data[index + 3] ?? -1];

    if (lineDelta > 0) {
      line += lineDelta;
      character = 0;
    }

    character += data[index + 1] ?? 0;

    if (type === undefined || !NAMES.has(type)) continue;
    const token: SemanticToken = {
      character,
      length: data[index + 2] ?? 0,
      type,
      modifiers: modifiers.filter((_, bit) => (bits & (1 << bit)) !== 0),
    };
    const existing = lines.get(line);

    if (existing === undefined) lines.set(line, [token]);
    else existing.push(token);
  }

  return lines;
}

/**
 * Moves a document's tokens past edits to it, in place: the lines an edit touched lose their tokens
 * until the server answers again, and the lines after it move by the lines it added. An edit that
 * adds or removes no line, as typing within a line does, costs only the lines it touched.
 */
export function shiftSemanticLines(
  lines: Map<number, readonly SemanticToken[]>,
  changes: readonly Pick<EditorChange, "range" | "text">[],
): void {
  const spans = changes
    .map((change) => ({
      start: change.range.start.line,
      end: change.range.end.line,
      delta: change.text.split("\n").length - 1 - (change.range.end.line - change.range.start.line),
    }))
    .toSorted((left, right) => left.start - right.start);

  if (spans.every((span) => span.delta === 0)) {
    for (const span of spans) {
      for (let line = span.start; line <= span.end; line += 1) lines.delete(line);
    }

    return;
  }

  const before = [...lines];

  lines.clear();

  for (const [line, tokens] of before) {
    let delta = 0;
    let touched = false;

    for (const span of spans) {
      if (line < span.start) break;

      if (line <= span.end) {
        touched = true;
        break;
      }

      delta += span.delta;
    }

    if (!touched) lines.set(line + delta, tokens);
  }
}

export function semanticColor(
  colors: SemanticColors,
  token: Pick<SemanticToken, "type" | "modifiers">,
): string | undefined {
  const selectors = [
    ...token.modifiers.map((modifier) => `${token.type}.${modifier}`),
    ...token.modifiers.map((modifier) => `*.${modifier}`),
    token.type,
  ];

  for (const selector of selectors) {
    const value = colors[selector];
    const color =
      typeof value === "object" && value !== null && "foreground" in value
        ? value.foreground
        : value;

    if (typeof color === "string" && HEX.test(color)) return color.toLowerCase();
  }

  return undefined;
}
