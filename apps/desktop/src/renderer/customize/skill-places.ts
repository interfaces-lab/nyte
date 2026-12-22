import type { ResourcesSkill } from "@nyte-ai/sdk/server";

export type SkillPlace = "folder" | "home" | "extension";

export interface SkillGroup {
  readonly place: SkillPlace;
  readonly root: string;
  readonly skills: readonly ResourcesSkill[];
}

export interface SkillAnchors {
  readonly home: string | undefined;
  readonly folder: string | undefined;
}

const SKILLS_FOLDER = ".agents/skills";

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

export function skillFolder(skill: ResourcesSkill): string {
  return parent(skill.path);
}

export function skillRoot(skill: ResourcesSkill): string {
  const match = SKILLS_ROOT.exec(skill.path);

  if (match !== null) return skill.path.slice(0, match.index + match[0].length);

  return parent(skillFolder(skill));
}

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

export interface SkillTarget {
  readonly base: string;
  readonly skills: string;
}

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

export function skillNameProblem(name: string): string | undefined {
  if (name === "") return "Give the skill a name.";

  if (name.length > 64) return "Keep the name to 64 characters.";

  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(name)
    ? undefined
    : "Use lowercase letters, digits and hyphens, like release-notes.";
}

export function skillFile(name: string, description: string): string {
  const said = description.trim().replaceAll(/\s+/gu, " ");

  return `---\nname: ${name}\ndescription: ${JSON.stringify(said)}\n---\n\n# ${name}\n\n`;
}
