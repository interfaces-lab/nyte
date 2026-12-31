import type { ResourcesSkill } from "@nyte-ai/sdk/server";
import { expect, test } from "vitest";
import {
  newSkillTarget,
  shownPath,
  skillFile,
  skillGroups,
  skillNameProblem,
  skillRoot,
} from "./skill-places.ts";

const HOME = "/Users/ada";
const REPO = "/Users/ada/Developer/nyte";
const anchors = { home: HOME, folder: REPO };

function skill(name: string, scope: ResourcesSkill["scope"], path: string): ResourcesSkill {
  return { name, description: "", scope, path };
}

const styles = skill("nyte-styles", "project", `${REPO}/.agents/skills/nyte-styles/SKILL.md`);
const svg = skill(
  "react/references/svg",
  "project",
  `${REPO}/.agents/skills/react/references/svg/SKILL.md`,
);
const lint = skill("lint", "project", `${REPO}/.nyte/skills/lint/SKILL.md`);
const unslop = skill("unslop", "user", `${HOME}/.agents/skills/unslop/SKILL.md`);
const rex = skill("rex", "extension", `${HOME}/Developer/rex/skills/rex/SKILL.md`);

test("skills group by the skills folder they live in: this folder, then home, then extensions", () => {
  const groups = skillGroups([rex, unslop, styles, lint, svg]);

  expect(groups.map((group) => [group.place, group.root, group.skills.map((s) => s.name)])).toEqual(
    [
      ["folder", `${REPO}/.agents/skills`, ["nyte-styles", "react/references/svg"]],
      ["folder", `${REPO}/.nyte/skills`, ["lint"]],
      ["home", `${HOME}/.agents/skills`, ["unslop"]],
      ["extension", `${HOME}/Developer/rex/skills`, ["rex"]],
    ],
  );
  expect(skillRoot(svg)).toBe(`${REPO}/.agents/skills`);
});

test("a path shows from the folder's name inside it, from ~ inside the home, and whole elsewhere", () => {
  expect(shownPath(`${REPO}/.agents/skills`, anchors)).toBe("nyte/.agents/skills");
  expect(shownPath(`${HOME}/.agents/skills`, anchors)).toBe("~/.agents/skills");
  expect(shownPath("/opt/skills", anchors)).toBe("/opt/skills");
  expect(shownPath(`${HOME}/.agents/skills`, { home: undefined, folder: undefined })).toBe(
    `${HOME}/.agents/skills`,
  );
});

test("a new skill goes in the skills folder its place already uses, else in .agents/skills", () => {
  const groups = skillGroups([lint, unslop]);

  expect(newSkillTarget("folder", groups, anchors)).toEqual({
    base: REPO,
    skills: ".nyte/skills",
  });
  expect(newSkillTarget("home", skillGroups([]), anchors)).toEqual({
    base: HOME,
    skills: ".agents/skills",
  });
  expect(newSkillTarget("folder", groups, { home: HOME, folder: undefined })).toBeUndefined();
});

test("a new SKILL.md has front matter that reads its description back as written", () => {
  expect(skillFile("release-notes", '  Notes: from "commits"\nsince the tag ')).toBe(
    '---\nname: release-notes\ndescription: "Notes: from \\"commits\\" since the tag"\n---\n\n# release-notes\n\n',
  );
  expect(skillNameProblem("release-notes")).toBeUndefined();
  expect(skillNameProblem("")).toBe("Give the skill a name.");
  expect(skillNameProblem("Release Notes")).toBe(
    "Use lowercase letters, digits and hyphens, like release-notes.",
  );
});
