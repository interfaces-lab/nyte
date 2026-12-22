import { fuzzyMatch } from "./fuzzy-match.ts";

/**
 * The text after a one-line draft's leading `/name `, while the caret is past
 * it: `start` is where that text begins, `query` runs from there to the caret.
 */
export interface CommandArgument {
  readonly command: string;
  readonly start: number;
  readonly query: string;
}

const COMMAND_ARGUMENT = /^[ \t]*\/([a-z0-9][a-z0-9-]*)[ \t]+/u;

/**
 * Finds the text a draft gives the command it starts with, or undefined when
 * it starts with none, spans lines, or the caret is before that text.
 */
export function findCommandArgument(value: string, cursor: number): CommandArgument | undefined {
  const found = COMMAND_ARGUMENT.exec(value);
  const command = found?.[1];

  if (found === null || command === undefined || /[\r\n]/u.test(value)) return undefined;
  const start = found[0].length;

  return cursor < start ? undefined : { command, start, query: value.slice(start, cursor) };
}

/** The `@` or `/` word the caret is in: where it starts and ends, and what is typed up to the caret. */
export interface CompletionTrigger {
  readonly kind: "@" | "/";
  readonly start: number;
  readonly end: number;
  readonly query: string;
}

/** The `@` or `/` word around the caret, or `(@` inside parentheses; undefined in any other word. */
export function completionTrigger(
  value: string,
  cursor = value.length,
): CompletionTrigger | undefined {
  const caret = Math.max(0, Math.min(cursor, value.length));
  let start = caret;

  while (start > 0 && (value[start - 1] ?? "").trim() !== "") start -= 1;
  const kind = value[start];

  if (start === caret) return undefined;

  if (kind === "@" || kind === "/") {
    return {
      kind,
      start,
      end: tokenEnd(value, caret, false),
      query: value.slice(start + 1, caret),
    };
  }
  const opener = value.lastIndexOf("(@", caret - 2);
  const query = value.slice(opener + 2, caret);

  if (opener < start || opener + 2 > caret || query.includes(")")) return undefined;

  return { kind: "@", start: opener + 1, end: tokenEnd(value, caret, true), query };
}

function tokenEnd(value: string, caret: number, parenthesized: boolean): number {
  const stop = value.slice(caret).search(parenthesized ? /[\s)]/u : /\s/u);

  return stop === -1 ? value.length : caret + stop;
}

/** A command or skill the `/` menu offers; `recent` marks one picked lately. */
export interface SlashChoice {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly recent?: true;
}

function slashTier(query: string, label: string, description: string): number | undefined {
  if (query === "" || label === query) return 0;

  if (label.startsWith(query)) return 1;

  if (label.includes(query)) return 2;

  if (fuzzyMatch(query, label)) return 3;

  return description.includes(query) ? 4 : undefined;
}

/**
 * The choices that match `rawQuery`, best first: an exact or empty query, then a name that starts
 * with it, holds it, holds its letters in order, and last a description that holds it. Within a
 * tier the higher `frecency` weight by id comes first, then the given order. With an empty query
 * the weighted ones come back marked `recent`.
 */
export function rankSlashChoices<T extends SlashChoice>(
  choices: readonly T[],
  rawQuery: string,
  frecency: Readonly<Record<string, number>> = {},
): T[] {
  const query = rawQuery.trim().toLocaleLowerCase();

  return choices
    .flatMap((choice, order) => {
      const tier = slashTier(
        query,
        choice.label.toLocaleLowerCase(),
        choice.description.toLocaleLowerCase(),
      );

      return tier === undefined
        ? []
        : [{ choice, order, tier, weight: frecency[choice.id] ?? -Infinity }];
    })
    .sort(
      (left, right) =>
        left.tier - right.tier || right.weight - left.weight || left.order - right.order,
    )
    .map(({ choice, weight }) =>
      query === "" && Number.isFinite(weight) ? { ...choice, recent: true as const } : choice,
    );
}

/** A file or folder the `@` menu offers, as {@linkcode mentionPath} reads it from `files.watch`. */
export interface MentionPath {
  readonly kind: "file" | "folder";
  /** The absolute path; a folder's ends in `/`. */
  readonly path: string;
  /** The path within its folder; a folder's ends in `/`. */
  readonly displayPath: string;
  /** The last part of the path; a folder's ends in `/`. */
  readonly label: string;
}

/** A `files.watch` entry under `root`, relative to it, as the `@` menu shows it. */
export function mentionPath(
  root: string,
  entry: { readonly path: string; readonly kind: "file" | "directory" },
): MentionPath {
  const kind = entry.kind === "directory" ? "folder" : "file";
  const absolute = `${root.replace(/\/$/u, "")}/${entry.path}`;
  const name = absolute.split("/").at(-1) ?? "";
  const slash = kind === "folder" ? "/" : "";

  return {
    kind,
    path: `${absolute}${slash}`,
    displayPath: `${entry.path}${slash}`,
    label: name === "" ? "/" : `${name}${slash}`,
  };
}

/** The `files.watch` paths under `root`, a folder's with its trailing `/`, as mentions. */
export function mentionPaths(root: string, files: readonly string[]): MentionPath[] {
  return files.map((path) =>
    mentionPath(root, {
      path: path.replace(/\/$/u, ""),
      kind: path.endsWith("/") ? "directory" : "file",
    }),
  );
}

/**
 * Orders two paths as `files.watch` sorts them: by their UTF-8 bytes, which is the order of their
 * code points. JavaScript's `<` compares UTF-16 units instead, which puts an emoji before a
 * character from U+E000 to U+FFFF. Use it as a sort comparator.
 */
export function comparePaths(left: string, right: string): number {
  let at = 0;

  while (at < left.length && left[at] === right[at]) at += 1;

  return (left.codePointAt(at) ?? -1) - (right.codePointAt(at) ?? -1);
}

/** Adds and drops paths in a listing sorted by {@linkcode comparePaths}. `added` is sorted too. */
export function mergePaths(
  held: readonly string[],
  added: readonly string[],
  left: ReadonlySet<string>,
): readonly string[] {
  const kept = left.size === 0 ? held : held.filter((path) => !left.has(path));

  if (added.length === 0) return kept;
  const merged: string[] = [];
  let at = 0;

  for (const path of added) {
    for (
      let next = kept[at];
      next !== undefined && comparePaths(next, path) < 0;
      next = kept[++at]
    ) {
      merged.push(next);
    }
    if (kept[at] !== path) merged.push(path);
  }

  return merged.concat(kept.slice(at));
}

/** The prefix of a file suggestion's id; the rest is the file's absolute path. */
export const MENTION_FILE_ID = "file:";

/** The most files the `@` menu ranks. */
export const MAX_MENTION_SUGGESTIONS = 20;

/** What the `@` menu ranks first: suggestion ids picked lately, and absolute paths open in an editor. */
export interface MentionRecency {
  readonly accepted: readonly string[];
  readonly opened: readonly string[];
}

/** A file the `@` menu offers, `recent` when it ranks first for being picked or open lately. */
export interface RankedMention<F extends MentionPath> {
  readonly file: F;
  readonly recent: boolean;
}

interface Entry<F> {
  readonly file: F;
  readonly name: string;
  readonly path: string;
  readonly order: number;
}

interface Scored<F> {
  readonly entry: Entry<F>;
  readonly tier: number;
  readonly accepted: number;
  readonly opened: number;
}

const NO_RECENCY: MentionRecency = { accepted: [], opened: [] };

function fileTier<F>(query: string, entry: Entry<F>): number | undefined {
  if (query === "" || entry.name === query) return 0;

  if (entry.name.startsWith(query)) return 1;

  if (fuzzyMatch(query, entry.name)) return 2;

  if (entry.path.includes(query)) return 3;

  return fuzzyMatch(query, entry.path) ? 4 : undefined;
}

function compareScored<F>(left: Scored<F>, right: Scored<F>): number {
  return (
    left.tier - right.tier ||
    left.accepted - right.accepted ||
    left.opened - right.opened ||
    left.entry.name.localeCompare(right.entry.name) ||
    left.entry.path.localeCompare(right.entry.path) ||
    left.entry.order - right.entry.order
  );
}

function keepBest<F>(best: Scored<F>[], next: Scored<F>): void {
  const last = best.at(-1);

  if (
    best.length === MAX_MENTION_SUGGESTIONS &&
    last !== undefined &&
    compareScored(next, last) >= 0
  ) {
    return;
  }
  const at = best.findIndex((held) => compareScored(next, held) < 0);
  best.splice(at === -1 ? best.length : at, 0, next);

  if (best.length > MAX_MENTION_SUGGESTIONS) best.pop();
}

/**
 * Ranks `files` for an `@` query, the best {@linkcode MAX_MENTION_SUGGESTIONS}: a name that is the
 * query, starts with it, holds its letters in order, then a path that holds it or its letters.
 * Within a tier, picked lately, then open lately, then by name. The files are indexed on first use.
 */
export function createMentionRanking<F extends MentionPath>(
  files: readonly F[],
): (rawQuery: string, recency?: MentionRecency) => readonly RankedMention<F>[] {
  let entries: readonly Entry<F>[] | undefined;

  const indexed = (): readonly Entry<F>[] =>
    (entries ??= files.map((file, order) => ({
      file,
      name: file.label.replace(/\/$/u, "").toLocaleLowerCase(),
      path: file.displayPath.toLocaleLowerCase(),
      order,
    })));

  return (rawQuery, recency = NO_RECENCY) => {
    const query = rawQuery.trim().toLocaleLowerCase();
    const accepted = new Map(recency.accepted.map((id, position) => [id, position]));
    const opened = new Map(recency.opened.map((path, position) => [path, position]));
    const best: Scored<F>[] = [];

    for (const entry of indexed()) {
      const tier = fileTier(query, entry);

      if (tier !== undefined) {
        keepBest(best, {
          entry,
          tier,
          accepted: accepted.get(`${MENTION_FILE_ID}${entry.file.path}`) ?? Infinity,
          opened: opened.get(entry.file.path) ?? Infinity,
        });
      }
    }

    return best.map((scored) => ({
      file: scored.entry.file,
      recent: query === "" && (Number.isFinite(scored.accepted) || Number.isFinite(scored.opened)),
    }));
  };
}

/** How a draft names a skill to the agent: a link to its `SKILL.md`, which the desktop shows as a chip. */
export function skillReferenceText(skill: {
  readonly name: string;
  readonly path: string;
}): string {
  return `[$${skill.name}](${skill.path})`;
}

const URL_PATH_CHARACTER = /^[A-Za-z0-9\-._~!$&'*+,;=:@/]$/u;

function encodePathCharacter(character: string): string {
  if (URL_PATH_CHARACTER.test(character)) return character;
  const encoded = encodeURIComponent(character);

  return encoded === character
    ? `%${character.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`
    : encoded;
}

/**
 * How a draft names a file or folder to the agent: `@` and its `file://` URL, which the desktop
 * shows as a chip. Anything a URL path can't hold as it is, and the parentheses that would end
 * the token, are percent-encoded.
 */
export function fileReferenceText(file: Pick<MentionPath, "path">): string {
  return `@file://${Array.from(file.path, encodePathCharacter).join("")}`;
}
