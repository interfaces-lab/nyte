import { expect, it } from "vitest";
import { sameSkillLinks, skillLinks, skillName } from "../src/chat/skill-links.ts";

const REVIEW = "/Users/me/.agents/skills/review/SKILL.md";

it("names the skill of a link the composer wrote", () => {
  expect(skillName({ url: REVIEW, label: "$review" })).toBe("review");
  expect(skillName({ url: ".agents/skills/nyte-styles/SKILL.md", label: "$nyte-styles" })).toBe(
    "nyte-styles",
  );
  expect(skillName({ url: "~/.agents/skills/deep/SKILL.md", label: "$a/b:deep" })).toBe("a/b:deep");
  expect(skillName({ url: `file://${REVIEW}`, label: "$review" })).toBe("review");
  expect(skillName({ url: "/skills/my%20skill/SKILL.md", label: "$mine" })).toBe("mine");
});

it("leaves a $word linked anywhere but a skill file alone", () => {
  expect(skillName({ url: "/Users/me/notes.md", label: "$review" })).toBeUndefined();
  expect(skillName({ url: "/skills/review/SKILL.md.bak", label: "$review" })).toBeUndefined();
  expect(skillName({ url: "/skills/review/MYSKILL.md", label: "$review" })).toBeUndefined();
  expect(skillName({ url: "https://example.com/SKILL.md", label: "$review" })).toBeUndefined();
  expect(skillName({ url: "agent:abc", label: "$review" })).toBeUndefined();
  expect(skillName({ url: "#SKILL.md", label: "$review" })).toBeUndefined();
});

it("leaves a skill file linked under other text alone", () => {
  expect(skillName({ url: REVIEW, label: "review" })).toBeUndefined();
  expect(skillName({ url: REVIEW, label: "SKILL.md" })).toBeUndefined();
  expect(skillName({ url: REVIEW, label: "$" })).toBeUndefined();
  expect(skillName({ url: REVIEW, label: "$5 off" })).toBeUndefined();
  expect(skillName({ url: REVIEW, label: "costs $5" })).toBeUndefined();
  expect(skillName({ url: REVIEW, label: "$$review" })).toBeUndefined();
});

it("keeps the first name each skill file is linked under", () => {
  const found = skillLinks([
    { url: REVIEW, label: "$review" },
    { url: "https://example.com", label: "$review" },
    { url: REVIEW, label: "$other" },
    { url: "/s/__proto__/SKILL.md", label: "$proto" },
  ]);

  expect(found).toEqual({ [REVIEW]: "review", "/s/__proto__/SKILL.md": "proto" });
  expect(skillLinks([])).toEqual({});
});

it("tells whether two sets of skill links differ", () => {
  expect(sameSkillLinks({ [REVIEW]: "review" }, { [REVIEW]: "review" })).toBe(true);
  expect(sameSkillLinks({}, {})).toBe(true);
  expect(sameSkillLinks({ [REVIEW]: "review" }, { [REVIEW]: "other" })).toBe(false);
  expect(sameSkillLinks({ [REVIEW]: "review" }, {})).toBe(false);
  expect(sameSkillLinks({ a: "x" }, { b: "x" })).toBe(false);
});
