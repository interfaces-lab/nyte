import { fileLinkPath, fileName, linkTarget } from "./link-targets.ts";

export interface ShownLink {
  readonly url: string;
  readonly label: string;
}

export type SkillLinks = Readonly<Record<string, string>>;

const SKILL_FILE = "SKILL.md";

const SKILL_TEXT = /^\$([^\s$[\]()]+)$/u;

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
