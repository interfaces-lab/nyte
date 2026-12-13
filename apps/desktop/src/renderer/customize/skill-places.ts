import type { ResourcesSkill } from "@nyte-ai/sdk/server";

/** Where a group of skills is: the chat's folder, the owner's home, or an extension. */
export type SkillPlace = "folder" | "home" | "extension";

/** The skills one skills folder holds, such as `~/.agents/skills`. */
export interface SkillGroup {
  readonly place: SkillPlace;
  /** The skills folder, an absolute path. */
  readonly root: string;
  readonly skills: readonly ResourcesSkill[];
}

/** The folders a path is shown against: the home as `~`, and the chat's folder by its name. */
export interface SkillAnchors {
  readonly home: string | undefined;
  readonly folder: string | undefined;
}

export const SKILLS_FOLDER = ".agents/skills";

const SKILLS_ROOT = /[\\/]\.(?:nyte|agents|gemini)[\\/]skills(?=[\\/])/u;

const PLACES: readonly SkillPlace[] = ["folder", "home", "extension"];

export const PLACE_LABELS = {
  folder: "This folder",
  home: "Home",
  extension: "Extension",
} as const satisfies Record<SkillPlace, string>;

function parent(path: string): string {
  const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));

  return slash <= 0 ? path.slice(0, slash + 1) : path.slice(0, slash);
}

/** The folder a skill is: the one holding its SKILL.md. */
export function skillFolder(skill: ResourcesSkill): string {
  return parent(skill.path);
}

/**
 * The skills folder a skill is in: the `.nyte/skills`, `.agents/skills` or `.gemini/skills` above
 * its SKILL.md, or for an extension's skill, the folder above the skill's own.
 */
export function skillRoot(skill: ResourcesSkill): string {
  const match = SKILLS_ROOT.exec(skill.path);

  if (match !== null) return skill.path.slice(0, match.index + match[0].length);

  return parent(skillFolder(skill));
}

/** Skills grouped by the folder they are in: the chat's folder first, then the home, then extensions. */
export function skillGroups(skills: readonly ResourcesSkill[]): SkillGroup[] {
  const groups = new Map<string, { place: SkillPlace; root: string; skills: ResourcesSkill[] }>();

  for (const skill of skills) {
    const root = skillRoot(skill);
    const place: SkillPlace =
      skill.scope === "user" ? "home" : skill.scope === "extension" ? "extension" : "folder";
    const key = `${place}\0${root}`;
    const group = groups.get(key);

    if (group === undefined) groups.set(key, { place, root, skills: [skill] });
    else group.skills.push(skill);
  }

  return [...groups.values()].toSorted(
    (left, right) =>
      PLACES.indexOf(left.place) - PLACES.indexOf(right.place) ||
      left.root.localeCompare(right.root),
  );
}

function inside(path: string, folder: string): string | undefined {
  const base = folder.replace(/[\\/]+$/u, "");

  if (path === base) return "";

  return path.startsWith(`${base}/`) || path.startsWith(`${base}\\`)
    ? path.slice(base.length + 1)
    : undefined;
}

/** A path as the page shows it: inside the chat's folder from its name, inside the home from `~`. */
export function shownPath(path: string, anchors: SkillAnchors): string {
  if (anchors.folder !== undefined) {
    const relative = inside(path, anchors.folder);
    const name =
      anchors.folder
        .replace(/[\\/]+$/u, "")
        .split(/[\\/]/u)
        .at(-1) ?? "";

    if (relative !== undefined) return relative === "" ? name : `${name}/${relative}`;
  }

  if (anchors.home !== undefined) {
    const relative = inside(path, anchors.home);

    if (relative !== undefined) return relative === "" ? "~" : `~/${relative}`;
  }

  return path;
}

/** Where a new skill goes: the folder `files.write` is given, and the skills folder inside it. */
export interface SkillTarget {
  readonly base: string;
  readonly skills: string;
}

/**
 * Where New Skill writes for a place: into the skills folder the place already uses, else into its
 * `.agents/skills`. Undefined when the place isn't known, as the home before the catalog names it.
 */
export function newSkillTarget(
  place: Exclude<SkillPlace, "extension">,
  groups: readonly SkillGroup[],
  anchors: SkillAnchors,
): SkillTarget | undefined {
  const base = place === "folder" ? anchors.folder : anchors.home;

  if (base === undefined) return undefined;
  const used = groups
    .filter((group) => group.place === place)
    .map((group) => inside(group.root, base))
    .find((relative) => relative !== undefined && relative !== "");

  return {
    base: base.replace(/[\\/]+$/u, ""),
    skills: used?.replaceAll("\\", "/") ?? SKILLS_FOLDER,
  };
}

/** A skill's name as SKILL.md wants it: lowercase letters, digits and single hyphens, up to 64. */
export function skillNameProblem(name: string): string | undefined {
  if (name === "") return "Give the skill a name.";

  if (name.length > 64) return "Keep the name to 64 characters.";

  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(name)
    ? undefined
    : "Use lowercase letters, digits and hyphens, like release-notes.";
}

/** A new SKILL.md: its front matter, with the description quoted so any text reads back as written. */
export function skillFile(name: string, description: string): string {
  const said = description.trim().replaceAll(/\s+/gu, " ");

  return `---\nname: ${name}\ndescription: ${JSON.stringify(said)}\n---\n\n# ${name}\n\n`;
}
