import { expect, test } from "vitest";
import {
  comparePaths,
  completionTrigger,
  createMentionRanking,
  fileReferenceText,
  findCommandArgument,
  mentionPath,
  mentionPaths,
  rankSlashChoices,
  skillReferenceText,
} from "../../src/view/composer-suggestions.ts";

test("finds the mention or command around the caret", () => {
  expect(completionTrigger("look at @src/ap", 15)).toEqual({
    kind: "@",
    start: 8,
    end: 15,
    query: "src/ap",
  });
  expect(completionTrigger("/rev now", 3)).toEqual({ kind: "/", start: 0, end: 4, query: "re" });
  expect(completionTrigger("see (@src", 9)).toEqual({ kind: "@", start: 5, end: 9, query: "src" });
  expect(completionTrigger("plain words")).toBeUndefined();
  expect(completionTrigger("a b", 2)).toBeUndefined();
});

test("finds a command's argument only past its name on one line", () => {
  expect(findCommandArgument("/model son", 10)).toEqual({
    command: "model",
    start: 7,
    query: "son",
  });
  expect(findCommandArgument("/model son", 3)).toBeUndefined();
  expect(findCommandArgument("/model son\nmore", 10)).toBeUndefined();
});

const choice = (id: string, description = "") => ({ id, label: id, description });

test("ranks slash choices by how the name matches, then by weight, then by order", () => {
  const choices = [
    choice("review", "reads a diff"),
    choice("preview", "shows the page"),
    choice("rename"),
    choice("deploy", "ships a review build"),
  ];

  expect(rankSlashChoices(choices, "rev").map((row) => row.id)).toEqual([
    "review",
    "preview",
    "deploy",
  ]);
  expect(rankSlashChoices(choices, "RE ").map((row) => row.id)).toEqual([
    "review",
    "rename",
    "preview",
    "deploy",
  ]);
  expect(rankSlashChoices(choices, "", { rename: 3 })).toEqual([
    { ...choice("rename"), recent: true },
    ...choices.filter((row) => row.id !== "rename"),
  ]);
});

test("reads files.watch paths as mentions relative to the folder", () => {
  expect(mentionPath("/work/", { path: "src/app.ts", kind: "file" })).toEqual({
    kind: "file",
    path: "/work/src/app.ts",
    displayPath: "src/app.ts",
    label: "app.ts",
  });
  expect(mentionPaths("/work", ["src/"])).toEqual([
    { kind: "folder", path: "/work/src/", displayPath: "src/", label: "src/" },
  ]);
});

test("orders paths by their UTF-8 bytes, as the server lists them", () => {
  const paths = ["🔥a.txt", "！a.txt", "a/b.txt", "a.txt", "🔥"];

  expect(paths.toSorted(comparePaths)).toEqual(["a.txt", "a/b.txt", "！a.txt", "🔥", "🔥a.txt"]);
});

test("ranks a name match over a path match and marks recent files on an empty query", () => {
  const files = mentionPaths("/work", ["src/", "src/app.ts", "test/app.test.ts", "docs/sapper.md"]);
  const rank = createMentionRanking(files);

  expect(rank("app").map((row) => row.file.displayPath)).toEqual([
    "test/app.test.ts",
    "src/app.ts",
    "docs/sapper.md",
  ]);
  expect(rank("src").map((row) => row.file.displayPath)).toEqual(["src/", "src/app.ts"]);
  expect(
    rank("", { accepted: [], opened: ["/work/test/app.test.ts"] }).map((row) => [
      row.file.label,
      row.recent,
    ]),
  ).toEqual([
    ["app.test.ts", true],
    ["app.ts", false],
    ["sapper.md", false],
    ["src/", false],
  ]);
});

test("names skills and files the way the desktop's chips read them", () => {
  expect(skillReferenceText({ name: "review", path: "/skills/review/SKILL.md" })).toBe(
    "[$review](/skills/review/SKILL.md)",
  );
  expect(fileReferenceText({ path: "/work/src/app.ts" })).toBe("@file:///work/src/app.ts");
  expect(fileReferenceText({ path: "/work/My Notes (1)/é#?.md" })).toBe(
    "@file:///work/My%20Notes%20%281%29/%C3%A9%23%3F.md",
  );
});
