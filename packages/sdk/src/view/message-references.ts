import { skillReferenceText } from "./composer-suggestions.ts";
import type { MentionPath } from "./composer-suggestions.ts";

export interface MentionedFile extends MentionPath {
  readonly url: string;
}

export type ExcerptSource =
  | {
      readonly kind: "diff";
      readonly path: string;
      readonly side: "old" | "new";
      readonly start: number;
      readonly end: number;
      readonly comment?: string;
    }
  | { readonly kind: "terminal"; readonly command?: string }
  | {
      readonly kind: "browser";
      readonly url: string;
      readonly selector: string;
      readonly part?: "page" | "console";
      readonly comment?: string;
      readonly region?: {
        readonly x: number;
        readonly y: number;
        readonly width: number;
        readonly height: number;
      };
    }
  | { readonly kind: "chat"; readonly session: string; readonly title: string }
  | {
      readonly kind: "design";
      readonly path: string;
      readonly frame: string | null;
      readonly start: number;
      readonly end: number;
    };

export type MessageReference =
  | {
      readonly kind: "file";
      readonly file: MentionedFile;
      readonly lines?: { readonly start: number; readonly end: number };
    }
  | { readonly kind: "skill"; readonly name: string; readonly path: string }
  | { readonly kind: "mention"; readonly id: "current-conversation" }
  | { readonly kind: "clipboard"; readonly body: string }
  | { readonly kind: "excerpt"; readonly source: ExcerptSource; readonly text: string };

type ExcerptReference = Extract<MessageReference, { readonly kind: "excerpt" }>;

export type MessagePart =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "reference"; readonly reference: MessageReference; readonly source: string };

export const CONVERSATION_MENTION: MessageReference = {
  kind: "mention",
  id: "current-conversation",
};

const CONVERSATION_MENTION_TEXT = "@current-conversation";

const DRAFT_TOKEN_PATTERN = new RegExp(
  [
    /@file:\/\/(?:[^\s<>"()]|\([^\s<>"()]*\)?)+/u.source,
    /\[\$(?<name>[^\]\r\n]+)\]\((?<path>[^)\r\n]*)\)/u.source,
    `(?<=^|[\\s(])${CONVERSATION_MENTION_TEXT}(?=[\\s)]|$)`,
  ].join("|"),
  "gu",
);

function encodeLengthToken(
  kind: "clipboard" | "excerpt",
  payload: string | Omit<ExcerptReference, "kind">,
): string {
  const json = JSON.stringify(payload);

  return `@${kind}/${String(json.length)}:${json}`;
}

type Fields = Readonly<Record<string, unknown>>;

function holdsFields(value: unknown): value is Fields {
  return typeof value === "object" && value !== null;
}

function hold(fields: Fields, type: "string" | "number", ...names: readonly string[]): boolean {
  return names.every((name) => typeof fields[name] === type);
}

function mayHold(fields: Fields, name: string): boolean {
  return fields[name] === undefined || typeof fields[name] === "string";
}

function countsFromZero(value: unknown): boolean {
  return Number.isInteger(value) && Number(value) >= 0;
}

function namesSource(value: unknown): value is ExcerptSource {
  if (!holdsFields(value)) return false;

  switch (value["kind"]) {
    case "diff":
      return (
        hold(value, "string", "path") &&
        (value["side"] === "old" || value["side"] === "new") &&
        hold(value, "number", "start", "end") &&
        mayHold(value, "comment")
      );
    case "terminal":
      return mayHold(value, "command");
    case "browser": {
      const { part, region } = value;

      return (
        hold(value, "string", "url", "selector") &&
        (part === undefined || part === "page" || part === "console") &&
        mayHold(value, "comment") &&
        (region === undefined ||
          (holdsFields(region) && hold(region, "number", "x", "y", "width", "height")))
      );
    }
    case "chat":
      return hold(value, "string", "session", "title");
    case "design":
      return (
        hold(value, "string", "path") &&
        (value["frame"] === null || typeof value["frame"] === "string") &&
        countsFromZero(value["start"]) &&
        countsFromZero(value["end"])
      );
    default:
      return false;
  }
}

function quotesSource(value: unknown): value is Omit<ExcerptReference, "kind"> {
  return holdsFields(value) && namesSource(value["source"]) && hold(value, "string", "text");
}

function parseLengthToken(kind: string, json: string): MessageReference | undefined {
  let parsed: unknown;

  try {
    parsed = JSON.parse(json);
  } catch {
    return undefined;
  }

  if (kind === "clipboard") {
    return typeof parsed === "string" && parsed !== ""
      ? { kind: "clipboard", body: parsed }
      : undefined;
  }

  return quotesSource(parsed)
    ? { kind: "excerpt", source: parsed.source, text: parsed.text }
    : undefined;
}

function nextLengthToken(
  text: string,
  from: number,
):
  | { readonly start: number; readonly end: number; readonly reference: MessageReference }
  | undefined {
  const header = /@(clipboard|excerpt)\/([0-9]+):/gu;
  header.lastIndex = from;

  for (let match = header.exec(text); match !== null; match = header.exec(text)) {
    const payloadStart = match.index + match[0].length;
    const payloadEnd = payloadStart + Number(match[2]);

    if (payloadEnd > text.length) continue;
    const reference = parseLengthToken(match[1] ?? "", text.slice(payloadStart, payloadEnd));

    if (reference !== undefined) return { start: match.index, end: payloadEnd, reference };
  }

  return undefined;
}

export function referenceText(reference: MessageReference): string {
  switch (reference.kind) {
    case "file":
      return reference.lines === undefined
        ? `@${reference.file.url}`
        : `@${reference.file.url}#L${String(reference.lines.start)}-${String(reference.lines.end)}`;
    case "skill":
      return skillReferenceText(reference);
    case "mention":
      return CONVERSATION_MENTION_TEXT;
    case "clipboard":
      return encodeLengthToken("clipboard", reference.body);
    case "excerpt":
      return encodeLengthToken("excerpt", { source: reference.source, text: reference.text });
    default: {
      const exhaustive: never = reference;

      return exhaustive;
    }
  }
}

export function linesSuffix(
  lines: { readonly start: number; readonly end: number } | undefined,
): string {
  if (lines === undefined) return "";

  return lines.end === lines.start
    ? `:${String(lines.start)}`
    : `:${String(lines.start)}-${String(lines.end)}`;
}

function lineCount(text: string): string {
  const lines = text.split("\n").length;

  return `${String(lines)} ${lines === 1 ? "line" : "lines"}`;
}

function fileName(path: string): string {
  return path.split("/").at(-1) ?? path;
}

export function areaLabel(region: { readonly width: number; readonly height: number }): string {
  return `Area ${String(Math.round(region.width))} × ${String(Math.round(region.height))}`;
}

type BrowserSource = Extract<ExcerptSource, { readonly kind: "browser" }>;

function browserPlace({ part, region, selector }: BrowserSource): string {
  if (part === "console") return "Console";

  if (part === "page") return "Page";

  return region === undefined
    ? (selector.split(/\s*>\s*|\s+/u).at(-1) ?? selector)
    : areaLabel(region);
}

function excerptLabel(reference: ExcerptReference): string {
  const { source } = reference;

  switch (source.kind) {
    case "diff":
      return `${source.comment === undefined ? "" : "Comment · "}${fileName(source.path)}${linesSuffix(source)}`;
    case "terminal":
      return source.command ?? `Terminal (${lineCount(reference.text)})`;
    case "browser":
      return `${source.comment === undefined ? "" : "Comment · "}${browserPlace(source)}`;
    case "chat":
      return source.title;
    case "design":
      return source.frame ?? fileName(source.path);
    default: {
      const exhaustive: never = source;

      return exhaustive;
    }
  }
}

export function referenceLabel(reference: MessageReference): string {
  switch (reference.kind) {
    case "file":
      return `${reference.file.label}${linesSuffix(reference.lines)}`;
    case "skill":
      return `/${reference.name}`;
    case "mention":
      return "Current conversation";
    case "clipboard":
      return `Clipboard (${lineCount(reference.body)})`;
    case "excerpt":
      return excerptLabel(reference);

    default: {
      const exhaustive: never = reference;

      return exhaustive;
    }
  }
}

const CUT_TOKEN_PATTERN = /@(?:clipboard|excerpt)\/([0-9]+):(?=\{"[^\r\n]*$|"[^\r\n]*$|\{?$)/gu;

/** The text up to a reference the server cut short, which can't be read, and "…" for that one. */
export function withoutCutReference(text: string): string {
  for (const match of text.matchAll(CUT_TOKEN_PATTERN)) {
    if (match.index + match[0].length + Number(match[1]) > text.length) {
      return `${text.slice(0, match.index)}…`;
    }
  }

  return text;
}

export function shownText(text: string): string {
  return messageParts(withoutCutReference(text), { complete: true })
    .map((part) => (part.kind === "text" ? part.text : referenceLabel(part.reference)))
    .join("");
}

export function fileFromUrl(url: string): MentionedFile | undefined {
  let parsed: URL;

  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }

  if (parsed.protocol !== "file:") return undefined;
  let path: string;

  try {
    path = decodeURIComponent(parsed.pathname);
  } catch {
    return undefined;
  }

  const kind = path.endsWith("/") ? "folder" : "file";
  const name = path.replace(/\/$/u, "").split("/").at(-1) ?? "";

  return {
    kind,
    path,
    url,
    displayPath: path,
    label: name === "" ? "/" : `${name}${kind === "folder" ? "/" : ""}`,
  };
}

interface DraftParseOptions {
  readonly files?: ReadonlyMap<string, MentionedFile>;
  readonly complete?: boolean;
}

function draftReference(
  match: RegExpExecArray,
  options: DraftParseOptions,
): MessageReference | undefined {
  const token = match[0];
  const groups = match.groups ?? {};

  if (token.startsWith("@file://")) {
    const range = /#L([0-9]+)-([0-9]+)$/u.exec(token);
    const url = token.slice(1, range?.index);
    const file = options.files?.get(url) ?? fileFromUrl(url);

    if (file === undefined) return undefined;

    if (range === null) return { kind: "file", file };

    return { kind: "file", file, lines: { start: Number(range[1]), end: Number(range[2]) } };
  }

  if (groups["name"] !== undefined) {
    return { kind: "skill", name: groups["name"], path: groups["path"] ?? "" };
  }

  if (token === CONVERSATION_MENTION_TEXT) return CONVERSATION_MENTION;

  return undefined;
}

export function messageParts(text: string, options: DraftParseOptions): readonly MessagePart[] {
  const parts: MessagePart[] = [];
  let cursor = 0;
  const tokens = [...text.matchAll(DRAFT_TOKEN_PATTERN)];
  let tokenIndex = 0;
  let lengthToken = nextLengthToken(text, cursor);

  while (cursor < text.length) {
    if (lengthToken !== undefined && lengthToken.start < cursor) {
      lengthToken = nextLengthToken(text, cursor);
    }

    while (tokenIndex < tokens.length && (tokens[tokenIndex]?.index ?? 0) < cursor) {
      tokenIndex += 1;
    }

    const token = tokens[tokenIndex];

    if (lengthToken !== undefined && (token === undefined || lengthToken.start <= token.index)) {
      if (lengthToken.start > cursor) {
        parts.push({ kind: "text", text: text.slice(cursor, lengthToken.start) });
      }

      parts.push({
        kind: "reference",
        reference: lengthToken.reference,
        source: text.slice(lengthToken.start, lengthToken.end),
      });
      cursor = lengthToken.end;
      continue;
    }

    if (token === undefined) {
      parts.push({ kind: "text", text: text.slice(cursor) });

      return parts;
    }

    const reference = draftReference(token, options);

    if (reference === undefined) {
      tokenIndex += 1;
      continue;
    }

    const end = token.index + token[0].length;
    const open = reference.kind !== "skill" && end === text.length;
    const known = reference.kind === "file" && options.files?.has(reference.file.url) === true;

    if (open && options.complete === false && !known) {
      tokenIndex += 1;
      continue;
    }

    if (token.index > cursor) parts.push({ kind: "text", text: text.slice(cursor, token.index) });
    parts.push({ kind: "reference", reference, source: token[0] });
    cursor = end;
    tokenIndex += 1;
  }

  return parts;
}
