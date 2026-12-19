import { fileReferenceText, skillReferenceText } from "@nyte-ai/sdk/view";

export interface Mentionable {
  readonly folder: string;
  readonly skills: ReadonlyMap<string, string>;
  readonly paths: ReadonlySet<string>;
}

/** A range of a draft or message that the composer or transcript marks, by string index. */
export interface Span {
  readonly from: number;
  readonly to: number;
  /** What the range stands for: a skill, a file or folder, or the label of a collapsed paste. */
  readonly kind: "skill" | "file" | "paste";
}

const TYPED = /(?<=^|\s)\/[^\s]+|(?<=^|\s|\()@[^\s]+/gu;

const SENT = /\[\$(?<name>[^\]\r\n]+)\]\((?<path>[^)\r\n]*)\)|@file:\/\/[^\s)]+/gu;

const TRAILING = /[.,;:!?)]$/u;

const CACHE_LIMIT = 256;

const shownCache = new Map<string, { readonly text: string; readonly mentions: readonly Span[] }>();

const codeCache = new Map<string, string>();

function cacheKey(folder: string, text: string): string {
  return `${folder}\0${text}`;
}

function sentAs(typed: string, known: Mentionable): string | null {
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

/**
 * Finds the `/skill` and `@path` mentions in a draft that name a skill or a file the chat knows.
 * Each one comes with the text it is sent as. A mention followed by punctuation, such as
 * `@notes.md,`, still matches without the punctuation.
 */
export function draftMentions(
  text: string,
  known: Mentionable,
): readonly (Span & { readonly sent: string })[] {
  return [...text.matchAll(TYPED)].flatMap((match) => {
    let candidate = match[0];

    while (candidate.length > 0) {
      const sent = sentAs(candidate, known);

      if (sent !== null) {
        const kind = sent.startsWith("[$") ? "skill" : "file";

        return [{ from: match.index, to: match.index + candidate.length, kind, sent }];
      }

      if (!TRAILING.test(candidate)) break;
      candidate = candidate.slice(0, -1);
    }

    return [];
  });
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

function sentTokens(text: string, folder: string) {
  const inside = `${folder.replace(/\/$/u, "")}/`;

  return [...text.matchAll(SENT)].map((match) => {
    const name = match.groups?.["name"];

    if (name !== undefined) return { match, kind: "skill" as const, label: `/${name}` };
    const path = decodeURIComponent(new URL(match[0].slice(1)).pathname);

    return {
      match,
      kind: "file" as const,
      label: `@${path.startsWith(inside) ? path.slice(inside.length) : path}`,
    };
  });
}

/**
 * Turns the skill and file references in a sent message back into the `/skill` and `@path` a
 * person typed, with a span for each. Paths inside `folder` are shown relative to it.
 */
export function shownMentions(
  text: string,
  folder: string,
): { readonly text: string; readonly mentions: readonly Span[] } {
  if (!text.includes("@file://") && !text.includes("[$")) return { text, mentions: [] };
  const key = cacheKey(folder, text);
  const cached = shownCache.get(key);

  if (cached !== undefined) {
    return { text: cached.text, mentions: cached.mentions.map((span) => ({ ...span })) };
  }
  const mentions: Span[] = [];
  let out = "";
  let at = 0;

  for (const { match, kind, label } of sentTokens(text, folder)) {
    out += text.slice(at, match.index);
    mentions.push({ from: out.length, to: out.length + label.length, kind });
    out += label;
    at = match.index + match[0].length;
  }

  const result = { text: out + text.slice(at), mentions };

  if (shownCache.size >= CACHE_LIMIT) shownCache.clear();
  shownCache.set(key, result);

  return { text: result.text, mentions: result.mentions.map((span) => ({ ...span })) };
}

/** Rewrites the skill and file references in Markdown as inline code, such as `` `@src/a.ts` ``. */
export function codeMentions(text: string, folder: string): string {
  if (!text.includes("@file://") && !text.includes("[$")) return text;
  const key = cacheKey(folder, text);
  const cached = codeCache.get(key);

  if (cached !== undefined) return cached;
  let out = "";
  let at = 0;

  for (const { match, label } of sentTokens(text, folder)) {
    out += `${text.slice(at, match.index)}\`${label}\``;
    at = match.index + match[0].length;
  }

  const result = out + text.slice(at);

  if (codeCache.size >= CACHE_LIMIT) codeCache.clear();
  codeCache.set(key, result);

  return result;
}
