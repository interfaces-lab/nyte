import { fuzzyMatch } from "./fuzzy-match.ts";

export interface CommandArgument {
  readonly command: string;
  readonly start: number;
  readonly query: string;
}

const COMMAND_ARGUMENT = /^[ \t]*\/([a-z0-9][a-z0-9-]*)[ \t]+/u;

export function findCommandArgument(value: string, cursor: number): CommandArgument | undefined {
  const found = COMMAND_ARGUMENT.exec(value);
  const command = found?.[1];

  if (found === null || command === undefined || /[\r\n]/u.test(value)) return undefined;
  const start = found[0].length;

  return cursor < start ? undefined : { command, start, query: value.slice(start, cursor) };
}

export interface CompletionTrigger {
  readonly kind: "@" | "/";
  readonly start: number;
  readonly end: number;
  readonly query: string;
}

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

export interface MentionPath {
  readonly kind: "file" | "folder";
  readonly path: string;
  readonly displayPath: string;
  readonly label: string;
}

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
 * character from U+E000 to U+FFFF.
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

export const MENTION_FILE_ID = "file:";

export const MAX_MENTION_SUGGESTIONS = 20;

export interface MentionRecency {
  readonly accepted: readonly string[];
  readonly opened: readonly string[];
}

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

export function fileReferenceText(file: Pick<MentionPath, "path">): string {
  return `@file://${Array.from(file.path, encodePathCharacter).join("")}`;
}
