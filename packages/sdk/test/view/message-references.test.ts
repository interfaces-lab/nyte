import { expect, test } from "vitest";
import {
  fileReferenceText,
  messageParts,
  referenceText,
  shownText,
  skillReferenceText,
} from "../../src/view/index.ts";
import type { ExcerptSource } from "../../src/view/index.ts";

const excerpt = (source: ExcerptSource) => referenceText({ kind: "excerpt", source, text: "a\nb" });

test.each([
  ["a file", fileReferenceText({ path: "/Users/me/my app/foo.ts" }), "foo.ts"],
  ["lines of a file", "@file:///Users/me/app/foo.ts#L3-9", "foo.ts:3-9"],
  ["a folder", "@file:///Users/me/app/src/", "src/"],
  ["a skill", skillReferenceText({ name: "diffs", path: "/skills/diffs/SKILL.md" }), "/diffs"],
  ["the conversation", "@current-conversation", "Current conversation"],
  ["pasted text", referenceText({ kind: "clipboard", body: "a\nb" }), "Clipboard (2 lines)"],
  [
    "a commented diff",
    excerpt({ kind: "diff", path: "src/a.ts", side: "new", start: 1, end: 2, comment: "Why?" }),
    "Comment · a.ts:1-2",
  ],
  ["terminal output", excerpt({ kind: "terminal" }), "Terminal (2 lines)"],
  ["a side chat", excerpt({ kind: "chat", session: "chat_1", title: "Plan" }), "Plan"],
  ["a design", excerpt({ kind: "design", path: "a.pen", frame: null, start: 0, end: 4 }), "a.pen"],
])("a message shows %s by its name", (_, token, label) => {
  expect(shownText(`See ${token} now`)).toBe(`See ${label} now`);
});

test.each([
  ["a diff with no lines", { kind: "diff", path: "a.ts", side: "new" }],
  ["a side a diff doesn't have", { kind: "diff", path: "a.ts", side: "both", start: 1, end: 2 }],
  ["a design at a negative place", { kind: "design", path: "a", frame: null, start: -1, end: 2 }],
  ["a page area without its size", { kind: "browser", url: "u", selector: "s", region: { x: 1 } }],
  ["a kind from a newer app", { kind: "hologram" }],
])("an excerpt from %s stays as it was sent", (_, source) => {
  const json = JSON.stringify({ source, text: "words" });
  const text = `@excerpt/${String(json.length)}:${json}`;

  expect(messageParts(text, { complete: true })).toEqual([{ kind: "text", text }]);
});

const DIFF = excerpt({ kind: "diff", path: "src/a.ts", side: "new", start: 1, end: 2 });

const PASTE = referenceText({ kind: "clipboard", body: "a\nb" });

test.each([
  ["an excerpt", DIFF.slice(0, 40)],
  ["an excerpt, right after its size", DIFF.slice(0, DIFF.indexOf(":") + 1)],
  ["an excerpt that quotes a file", `@excerpt/900:{"source":{},"text":"@file:///w/b.ts and`],
  ["pasted text", PASTE.slice(0, -2)],
])("a message cut short in %s ends there", (_, cut) => {
  expect(shownText(`See ${DIFF} and ${cut}`)).toBe("See a.ts:1-2 and …");
});

test.each([
  ["quotes the start of an excerpt", '`@excerpt/9062:{"source":…` is what the phone shows.\nWhy?'],
  ["names the form of one", "It reads @excerpt/9062: and the source"],
  ["has a whole one that can't be read", '@excerpt/2:{} and "more"'],
])("a message that %s is shown whole", (_, text) => {
  expect(shownText(text)).toBe(text);
});
