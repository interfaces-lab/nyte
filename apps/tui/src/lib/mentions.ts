import {
  fileReferenceText,
  linesSuffix,
  messageParts,
  pasteSize,
  referenceLabel,
  skillReferenceText,
  withoutCutReference,
} from "@nyte-ai/sdk/view";
import type { MessageReference } from "@nyte-ai/sdk/view";

export interface Mentionable {
  readonly folder: string;
  readonly skills: ReadonlyMap<string, string>;
  readonly paths: ReadonlySet<string>;
  readonly references: References;
}

/** What each label in a draft made from a sent message stands for. */
export type References = ReadonlyMap<string, string>;

export const NO_REFERENCES: References = new Map();

export interface Span {
  readonly from: number;
  readonly to: number;
  readonly kind: "skill" | "file" | "paste";
}

const TYPED = /(?<=^|\s)\/[^\s]+|(?<=^|\s|\()@[^\s]+/gu;

const SENT = /@(?:file:\/\/|excerpt\/|clipboard\/|current-conversation)|\[\$/u;

const TRAILING = /[.,;:!?)]$/u;

const CACHE_LIMIT = 256;

const shownCache = new Map<string, { readonly text: string; readonly mentions: readonly Span[] }>();

const codeCache = new Map<string, string>();

function cacheKey(folder: string, text: string): string {
  return `${folder}\0${text}`;
}

function sentAs(typed: string, known: Mentionable): string | null {
  const reference = known.references.get(typed);

  if (reference !== undefined) return reference;
  const name = typed.slice(1);
  const skill = known.skills.get(name);

  if (skill !== undefined) return skillReferenceText({ name, path: skill });

  if (typed.startsWith("/")) return null;
  const folder = known.paths.has(`${name}/`) ? `${name}/` : null;

  if (folder === null && !known.paths.has(name)) return null;

  return fileReferenceText({
    path: `${known.folder.replace(/\/$/u, "")}/${folder ?? name}`,
  });
}

export function draftMentions(
  text: string,
  known: Mentionable,
): readonly (Span & { readonly sent: string })[] {
  const bracketed = [...known.references].flatMap(([label, sent]) =>
    label.startsWith("[")
      ? [...text.matchAll(new RegExp(RegExp.escape(label), "gu"))].map((match) => ({
          from: match.index,
          to: match.index + label.length,
          kind: "paste" as const,
          sent,
        }))
      : [],
  );
  const typed = [...text.matchAll(TYPED)].flatMap((match) => {
    if (bracketed.some((span) => span.from <= match.index && match.index < span.to)) return [];
    let candidate = match[0];

    while (candidate.length > 0) {
      const sent = sentAs(candidate, known);

      if (sent !== null) {
        const kind = sent.startsWith("[$") ? ("skill" as const) : ("file" as const);

        return [{ from: match.index, to: match.index + candidate.length, kind, sent }];
      }

      if (!TRAILING.test(candidate)) break;
      candidate = candidate.slice(0, -1);
    }

    return [];
  });

  return bracketed.length === 0
    ? typed
    : [...typed, ...bracketed].toSorted((left, right) => left.from - right.from);
}

export function expandMentions(text: string, known: Mentionable): string {
  let out = "";
  let at = 0;

  for (const mention of draftMentions(text, known)) {
    out += text.slice(at, mention.from) + mention.sent;
    at = mention.to;
  }

  return out + text.slice(at);
}

interface Token extends Span {
  readonly label: string;
}

function named(reference: MessageReference, folder: string): Pick<Token, "kind" | "label"> {
  switch (reference.kind) {
    case "file": {
      const inside = `${folder.replace(/\/$/u, "")}/`;
      const { path } = reference.file;
      const shown = path !== inside && path.startsWith(inside) ? path.slice(inside.length) : path;

      return { kind: "file", label: `@${shown}${linesSuffix(reference.lines)}` };
    }
    case "skill":
      return { kind: "skill", label: referenceLabel(reference) };
    case "clipboard":
      return { kind: "paste", label: `[Pasted · ${pasteSize(reference.body)}]` };
    default:
      return {
        kind: "paste",
        label: `[${referenceLabel(reference).replaceAll(/\s+/gu, " ").trim()}]`,
      };
  }
}

function sentTokens(text: string, folder: string): readonly Token[] {
  let to = 0;

  return messageParts(text, { complete: true }).flatMap((part) => {
    const from = to;
    to += (part.kind === "text" ? part.text : part.source).length;

    return part.kind === "text" ? [] : [{ from, to, ...named(part.reference, folder) }];
  });
}

/** A sent message as a draft, whose references keep what each label was sent as. */
export function draftFromSent(
  sent: string,
  folder: string,
  held: References = NO_REFERENCES,
): { readonly text: string; readonly references: References } {
  const references = new Map(held);
  let out = "";
  let at = 0;

  for (const token of sentTokens(sent, folder)) {
    out += sent.slice(at, token.from);
    const source = sent.slice(token.from, token.to);
    const typed =
      !/^\[|\s/u.test(token.label) &&
      (token.kind === "skill" ? /(?:^|\s)$/u : /(?:^|[\s(])$/u).test(out) &&
      /^[.,;:!?)]*(?:\s|$)/u.test(sent.slice(token.to));
    const name = token.label.replaceAll(/^\[|\]$/gu, "");
    let label = typed ? token.label : `[${name}]`;

    for (
      let number = 2;
      references.has(label)
        ? references.get(label) !== source
        : label.startsWith("[") && sent.includes(label);
      number += 1
    ) {
      label = `[${name} #${String(number)}]`;
    }
    references.set(label, source);
    out += label;
    at = token.to;
  }

  return { text: out + sent.slice(at), references };
}

export function shownMentions(
  text: string,
  folder: string,
): { readonly text: string; readonly mentions: readonly Span[] } {
  if (!SENT.test(text)) return { text, mentions: [] };
  const key = cacheKey(folder, text);
  const cached = shownCache.get(key);

  if (cached !== undefined) {
    return { text: cached.text, mentions: cached.mentions.map((span) => ({ ...span })) };
  }
  const sent = withoutCutReference(text);
  const mentions: Span[] = [];
  let out = "";
  let at = 0;

  for (const { from, to, kind, label } of sentTokens(sent, folder)) {
    out += sent.slice(at, from);
    mentions.push({ from: out.length, to: out.length + label.length, kind });
    out += label;
    at = to;
  }

  const result = { text: out + sent.slice(at), mentions };

  if (shownCache.size >= CACHE_LIMIT) shownCache.clear();
  shownCache.set(key, result);

  return { text: result.text, mentions: result.mentions.map((span) => ({ ...span })) };
}

export function codeMentions(text: string, folder: string): string {
  if (!SENT.test(text)) return text;
  const key = cacheKey(folder, text);
  const cached = codeCache.get(key);

  if (cached !== undefined) return cached;
  let out = "";
  let at = 0;

  for (const { from, to, label } of sentTokens(text, folder)) {
    out += `${text.slice(at, from)}\`${label}\``;
    at = to;
  }

  const result = out + text.slice(at);

  if (codeCache.size >= CACHE_LIMIT) codeCache.clear();
  codeCache.set(key, result);

  return result;
}
