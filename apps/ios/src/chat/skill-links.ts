import { fileLinkPath, fileName, linkTarget } from "./link-targets.ts";

/** A link as native Markdown reports it: where it goes and the text it shows. */
export interface ShownLink {
  readonly url: string;
  readonly label: string;
}

/** The skill links of one reply: each skill file's URL and the skill name its pill shows. */
export type SkillLinks = Readonly<Record<string, string>>;

const SKILL_FILE = "SKILL.md";

const SKILL_TEXT = /^\$([^\s$[\]()]+)$/u;

/**
 * The skill `link` names, or undefined when it names none. A skill link is the one the composer
 * writes, `[$name](path/to/SKILL.md)`: text of `$` and a name, pointing at a skill file. A `$word`
 * that links anywhere else, or a skill file linked under other text, is an ordinary link.
 */
export function skillName(link: ShownLink): string | undefined {
  const name = SKILL_TEXT.exec(link.label.trim())?.[1];

  if (name === undefined || linkTarget(link.url).kind !== "file") return undefined;

  return fileName(fileLinkPath(link.url)) === SKILL_FILE ? name : undefined;
}

/**
 * The skill links among `links`, by URL. Native Markdown styles a link by its URL alone, so a URL
 * keeps the name its first skill link gave it.
 */
export function skillLinks(links: readonly ShownLink[]): SkillLinks {
  const found = new Map<string, string>();

  for (const link of links) {
    const name = skillName(link);

    if (name !== undefined && !found.has(link.url)) found.set(link.url, name);
  }

  return Object.fromEntries(found);
}

/** Whether two sets of skill links are the same, so a reply redraws only when they differ. */
export function sameSkillLinks(a: SkillLinks, b: SkillLinks): boolean {
  const keys = Object.keys(a);

  return (
    keys.length === Object.keys(b).length &&
    keys.every((url) => Object.hasOwn(b, url) && a[url] === b[url])
  );
}
