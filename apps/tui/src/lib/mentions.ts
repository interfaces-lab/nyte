/** What a draft's mentions can name: the folder's skills, and its files and folders relative to it. */
export interface Mentionable {
  readonly folder: string;
  readonly skills: ReadonlyMap<string, string>;
  readonly paths: ReadonlySet<string>;
}

export interface Span {
  readonly from: number;
  readonly to: number;
  readonly kind: "skill" | "file";
}

const TYPED = /(?<=^|\s)[/@][^\s]+/gu;

const SENT = /\[\$(?<name>[^\]\r\n]+)\]\((?<path>[^)\r\n]*)\)|@file:\/\/[^\s]+/gu;

const TRAILING = /[.,;:!?)]+$/u;

function fileUrl(path: string): string {
  const url = new URL("file:///");

  url.pathname = path;

  return `@${url.href}`;
}

function sentAs(typed: string, known: Mentionable): string | null {
  const name = typed.slice(1);
  const skill = known.skills.get(name);

  if (skill !== undefined) return `[$${name}](${skill})`;

  if (typed.startsWith("/")) return null;
  const folder = known.paths.has(`${name}/`) ? `${name}/` : null;

  if (folder === null && !known.paths.has(name)) return null;

  return fileUrl(`${known.folder.replace(/\/$/u, "")}/${folder ?? name}`);
}

/**
 * The `/skill`, `@skill` and `@path` a draft names, each with the text it is sent as: the desktop's
 * `[$name](path)` for a skill and `@file://` for a file or folder.
 */
export function draftMentions(
  text: string,
  known: Mentionable,
): readonly (Span & { readonly sent: string })[] {
  return [...text.matchAll(TYPED)].flatMap((match) => {
    const whole = match[0];
    const trimmed = whole.replace(TRAILING, "");

    for (const typed of trimmed === whole ? [whole] : [whole, trimmed]) {
      const sent = sentAs(typed, known);

      if (sent !== null) {
        const kind = sent.startsWith("[$") ? "skill" : "file";

        return [{ from: match.index, to: match.index + typed.length, kind, sent }];
      }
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

/** Sent text as it is read, each token shown as its label (`/name`, or `@path` relative to `folder` when inside it), with where each label is. */
export function shownMentions(
  text: string,
  folder: string,
): { readonly text: string; readonly mentions: readonly Span[] } {
  const mentions: Span[] = [];
  let out = "";
  let at = 0;

  for (const { match, kind, label } of sentTokens(text, folder)) {
    out += text.slice(at, match.index);
    mentions.push({ from: out.length, to: out.length + label.length, kind });
    out += label;
    at = match.index + match[0].length;
  }

  return { text: out + text.slice(at), mentions };
}

/** Markdown with each sent token as its label in inline code, since a reply can't hold a chip. */
export function codeMentions(text: string, folder: string): string {
  let out = "";
  let at = 0;

  for (const { match, label } of sentTokens(text, folder)) {
    out += `${text.slice(at, match.index)}\`${label}\``;
    at = match.index + match[0].length;
  }

  return out + text.slice(at);
}
