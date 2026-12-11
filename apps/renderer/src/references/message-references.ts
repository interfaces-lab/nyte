export interface MentionFile {
  readonly path: string;
  readonly displayPath: string;
  readonly label: string;
  readonly url: string;
  readonly kind: "file" | "folder";
}

export type ExcerptSource =
  | {
      readonly kind: "diff";
      readonly path: string;
      readonly side: "old" | "new";
      readonly start: number;
      readonly end: number;
    }
  | {
      readonly kind: "terminal";
      readonly command?: string;
    }
  | {
      readonly kind: "browser";
      readonly url: string;
      readonly selector: string;
      readonly region?: { readonly width: number; readonly height: number };
    }
  | {
      readonly kind: "chat";
      readonly title: string;
    };

export type MessageReference =
  | {
      readonly kind: "file";
      readonly file: MentionFile;
      readonly lines?: { readonly start: number; readonly end: number };
    }
  | { readonly kind: "skill"; readonly name: string; readonly path: string }
  | { readonly kind: "mention"; readonly id: "current-conversation" }
  | { readonly kind: "clipboard"; readonly body: string }
  | { readonly kind: "excerpt"; readonly source: ExcerptSource; readonly text: string };

export type ClipboardReference = Extract<MessageReference, { readonly kind: "clipboard" }>;
export type ExcerptReference = Extract<MessageReference, { readonly kind: "excerpt" }>;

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

export function mentionFileAt(
  path: string,
  kind: "file" | "folder",
  root?: string,
): MentionFile {
  const clean = path.replace(/\/+$/u, "");
  const label = clean.split("/").at(-1) || clean || "/";
  const displayPath =
    root !== undefined && clean.startsWith(`${root.replace(/\/+$/u, "")}/`)
      ? clean.slice(root.replace(/\/+$/u, "").length + 1)
      : clean;
  const encodedPath = clean
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  const url = `file://${encodedPath.startsWith("/") ? encodedPath : `/${encodedPath}`}${kind === "folder" ? "/" : ""}`;

  return {
    path: clean,
    displayPath: kind === "folder" ? `${displayPath}/` : displayPath,
    label,
    url,
    kind,
  };
}

function encodeLengthToken(
  kind: "clipboard" | "excerpt",
  payload: string | Omit<ExcerptReference, "kind">,
): string {
  const json = JSON.stringify(payload);

  return `@${kind}/${String(json.length)}:${json}`;
}

function validExcerptSource(value: unknown): value is ExcerptSource {
  if (typeof value !== "object" || value === null || !("kind" in value)) return false;
  const { kind } = value;

  return kind === "diff" || kind === "terminal" || kind === "browser" || kind === "chat";
}

function parseLengthToken(kind: string, json: string): MessageReference | undefined {
  let parsed: unknown;

  try {
    parsed = JSON.parse(json);
  } catch {
    return undefined;
  }

  if (kind === "clipboard") {
    return typeof parsed === "string" && parsed.length > 0
      ? { kind: "clipboard", body: parsed }
      : undefined;
  }

  if (
    typeof parsed === "object" &&
    parsed !== null &&
    "source" in parsed &&
    "text" in parsed &&
    validExcerptSource(parsed.source) &&
    typeof parsed.text === "string"
  ) {
    return { kind: "excerpt", source: parsed.source, text: parsed.text };
  }

  return undefined;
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

export function clipboardReferenceFromPaste(text: string): ClipboardReference | undefined {
  const normalized = text.replaceAll("\r\n", "\n").replace(/\n+$/u, "");

  if (normalized.length <= 10_000) return undefined;

  return { kind: "clipboard", body: normalized };
}

export function referenceText(reference: MessageReference): string {
  switch (reference.kind) {
    case "file":
      return reference.lines === undefined
        ? `@${reference.file.url}`
        : `@${reference.file.url}#L${String(reference.lines.start)}-${String(reference.lines.end)}`;
    case "skill":
      return `[$${reference.name}](${reference.path})`;
    case "mention":
      return CONVERSATION_MENTION_TEXT;
    case "clipboard":
      return encodeLengthToken("clipboard", reference.body);
    case "excerpt":
      return encodeLengthToken("excerpt", { source: reference.source, text: reference.text });
  }
}

function linesSuffix(lines: { readonly start: number; readonly end: number } | undefined): string {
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

function selectorTail(selector: string): string {
  return selector.split(/\s*>\s*|\s+/u).at(-1) ?? selector;
}

function areaLabel(region: { readonly width: number; readonly height: number }): string {
  return `Area ${String(Math.round(region.width))} × ${String(Math.round(region.height))}`;
}

function excerptLabel(reference: ExcerptReference): string {
  const { source } = reference;

  switch (source.kind) {
    case "diff":
      return `${fileName(source.path)}${linesSuffix(source)}`;
    case "terminal":
      return source.command ?? `Terminal (${lineCount(reference.text)})`;
    case "browser":
      return source.region === undefined ? selectorTail(source.selector) : areaLabel(source.region);
    case "chat":
      return source.title;
  }
}

function excerptTitle(reference: ExcerptReference): string {
  const { source } = reference;

  switch (source.kind) {
    case "diff":
      return `${source.path}${linesSuffix(source)}${source.side === "old" ? " before the change" : ""}`;
    case "terminal":
      return source.command === undefined ? "Terminal output" : `Output of ${source.command}`;
    case "browser":
      return source.region === undefined
        ? `${source.selector} on ${source.url}`
        : `${areaLabel(source.region)} at ${source.selector} on ${source.url}`;
    case "chat":
      return `Side chat: ${source.title}`;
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
  }
}

export function referenceTitle(reference: MessageReference): string | undefined {
  switch (reference.kind) {
    case "file":
      return `${reference.file.path}${linesSuffix(reference.lines)}`;
    case "skill":
      return reference.path === "" ? undefined : reference.path;
    case "mention":
      return undefined;
    case "clipboard":
      return "Pasted text";
    case "excerpt":
      return excerptTitle(reference);
  }
}

export function sameReference(left: MessageReference, right: MessageReference): boolean {
  switch (left.kind) {
    case "file":
      return right.kind === "file" && right.file.url === left.file.url;
    case "skill":
      return right.kind === "skill" && right.name === left.name;
    case "mention":
      return right.kind === "mention" && right.id === left.id;
    case "clipboard":
      return right.kind === "clipboard" && right.body === left.body;
    case "excerpt":
      return (
        right.kind === "excerpt" &&
        right.text === left.text &&
        JSON.stringify(right.source) === JSON.stringify(left.source)
      );
  }
}

export function fileFromUrl(url: string): MentionFile | undefined {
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

  return {
    ...mentionFileAt(path.replace(/\/$/u, ""), path.endsWith("/") ? "folder" : "file"),
    url,
  };
}

export interface DraftParseOptions {
  readonly files?: ReadonlyMap<string, MentionFile>;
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

export function messageParts(text: string, options: DraftParseOptions = {}): readonly MessagePart[] {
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

export function draftPreviewText(text: string): string {
  const visible = messageParts(text, { files: new Map(), complete: true })
    .map((part) => (part.kind === "text" ? part.text : referenceLabel(part.reference)))
    .join("")
    .trim();

  return visible.split(/\r?\n/u)[0] || "Draft";
}

export function parseCitation(raw: string): {
  readonly path: string;
  readonly lines: { readonly start: number; readonly end: number } | null;
} {
  const match = /^(.+?)(?::([0-9]+)(?:-([0-9]+))?|#L([0-9]+)(?:-L?([0-9]+))?)$/u.exec(raw.trim());

  if (match === null) return { path: raw.trim(), lines: null };

  const start = Number(match[2] ?? match[4]);
  const end = Number(match[3] ?? match[5] ?? start);

  if (!Number.isFinite(start) || start <= 0) return { path: raw.trim(), lines: null };

  return {
    path: match[1] ?? raw.trim(),
    lines: { start, end: Number.isFinite(end) && end >= start ? end : start },
  };
}
