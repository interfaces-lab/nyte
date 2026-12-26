import { shownText } from "@nyte-ai/sdk/view";
import { expect, test } from "bun:test";
import {
  codeMentions,
  draftFromSent,
  expandMentions,
  shownMentions,
} from "../../src/lib/mentions.ts";
import { reduce } from "../../src/model/reduce.ts";
import { deriveScreen } from "../../src/model/screen.ts";
import { editWith } from "../../src/model/steps.ts";
import { CHAT, newState } from "../model/state.ts";

const CWD = "/work/repo";

test("accepting a file mention inside parentheses highlights, expands, and renders back cleanly", () => {
  const start = newState({ cwd: CWD, created: true });
  const withFiles = reduce(start, {
    kind: "replied",
    method: "files.watch",
    params: { folder: CWD },
    reply: null,
    result: { cursor: "", root: CWD, files: ["src/main.ts"] },
  }).state;
  const ready = reduce(withFiles, {
    kind: "replied",
    method: "catalog.watch",
    params: { folder: CWD },
    reply: null,
    result: { trusted: true, context_files: [], skills: [] },
  }).state;

  const typed = reduce(ready, { kind: "draft", text: "Read (@main", cursor: 11 }).state;
  const accepted = reduce(typed, { kind: "accept" }).state;
  const closed = `${accepted.draft.trimEnd()})`;
  const final = reduce(accepted, { kind: "draft", text: closed, cursor: closed.length }).state;

  expect(deriveScreen(final).mentions).toMatchObject([{ from: 6, to: 18, kind: "file" }]);

  const sent = reduce(final, { kind: "submit", delivery: "steer" }).effects.find(
    (effect) => effect.kind === "send",
  );

  expect(sent?.kind === "send" ? sent.text : null).toBe("Read (@file:///work/repo/src/main.ts)");
  expect(shownMentions("Read (@file:///work/repo/src/main.ts)", CWD)).toEqual({
    text: "Read (@src/main.ts)",
    mentions: [{ from: 6, to: 18, kind: "file" }],
  });

  const punctuated = reduce(ready, {
    kind: "draft",
    text: "Read (@src/main.ts). Ignore a@src/main.ts",
    cursor: 41,
  }).state;

  expect(deriveScreen(punctuated).mentions).toMatchObject([{ from: 6, to: 18, kind: "file" }]);
});

test.each(["@file://<path>", "@file:///work/100%"])(
  "a file link that can't be read, %s, stays as text and the chat still shows",
  (link) => {
    const text = `Write ${link} there, as in @file:///work/repo/a.ts`;

    expect(shownMentions(text, CWD).text).toBe(`Write ${link} there, as in @a.ts`);
    expect(codeMentions(text, CWD)).toBe(`Write ${link} there, as in \`@a.ts\``);
  },
);

const token = (kind: "clipboard" | "excerpt", payload: unknown): string => {
  const json = JSON.stringify(payload);

  return `@${kind}/${String(json.length)}:${json}`;
};

const DIFF = token("excerpt", {
  source: { kind: "diff", path: "/work/repo/src/foo.ts", side: "new", start: 3, end: 9 },
  text: "see @file:///work/repo/b.ts",
});

test("excerpts and pasted text sent from the desktop show as labels", () => {
  const comment = token("excerpt", {
    source: { kind: "diff", path: "/w/a.ts", side: "old", start: 4, end: 4, comment: "Why?" },
    text: "x",
  });
  const terminal = token("excerpt", { source: { kind: "terminal", command: "ls -a" }, text: "" });
  const sent = `${DIFF} ${comment} ${terminal} ${token("clipboard", "a\nb")} fix @file:///work/repo/a.ts#L7-7`;

  expect(shownMentions(sent, CWD).text).toBe(
    "[foo.ts:3-9] [Comment · a.ts:4] [ls -a] [Pasted · 2 lines] fix @a.ts:7",
  );
});

test("editing a message sends its references again as they were", () => {
  const sent = [
    `(@file:///work/repo/src/foo.ts#L3-9), [$review](/s/review/SKILL.md)`,
    `@file:///work/repo/my%20file.ts ${DIFF} ${DIFF.replace("b.ts", "c.ts")}`,
  ].join("\n");
  const turn = "entry_00000000-0000-7000-8000-000000000001";
  const { state } = editWith(newState({ cwd: CWD, created: true }), turn, sent);

  expect(state.draft).toBe(
    "(@src/foo.ts:3-9), /review\n[@my file.ts] [foo.ts:3-9] [foo.ts:3-9 #2]",
  );
  expect(deriveScreen(state).mentions.map((span) => span.kind)).toEqual([
    "file",
    "skill",
    "paste",
    "paste",
    "paste",
  ]);

  const back = reduce(state, { kind: "edited", text: `${state.draft} now` }).state;
  const { effects } = reduce(back, { kind: "submit", delivery: "steer" });

  expect(effects).toContainEqual({ kind: "edit", chat: CHAT, entry: turn, text: `${sent} now` });
});

const PAGE = { kind: "browser", url: "http://localhost", selector: "main > ul  li.row" };

const wrongField = token("excerpt", { source: { kind: "diff", path: "/w/a.ts" }, text: "x" });

const emptyPaste = token("clipboard", "");

test.each([
  ["an excerpt with a missing field", wrongField, wrongField, wrongField],
  ["an excerpt cut off at the end", DIFF.slice(0, 60), "…", "…"],
  ["a paste cut off at the end", token("clipboard", "a\nb").slice(0, -2), "…", "…"],
  ["an empty paste", emptyPaste, emptyPaste, emptyPaste],
  [
    "a payload with a space before it",
    '@clipboard/5: "hi"',
    "Clipboard (1 line)",
    "[Pasted · 2 characters]",
  ],
  ["brackets in a path", "@file:///work/repo/(tabs)/index.tsx", "index.tsx", "@(tabs)/index.tsx"],
  ["a quoted file", '"@file:///work/repo/a.ts"', '"a.ts"', '"@a.ts"'],
  ["a file in angle brackets", "<@file:///work/repo/a.ts>", "<a.ts>", "<@a.ts>"],
  ["an element of a page", token("excerpt", { source: PAGE, text: "" }), "li.row", "[li.row]"],
  [
    "an area of a page",
    token("excerpt", {
      source: { ...PAGE, region: { x: 0, y: 0, width: 320.4, height: 48 } },
      text: "",
    }),
    "Area 320 × 48",
    "[Area 320 × 48]",
  ],
  ["the conversation", "@current-conversation", "Current conversation", "[Current conversation]"],
])("the TUI reads %s as the other clients do", (_, input, elsewhere, here) => {
  const sent = `See ${input}`;
  const { text, references } = draftFromSent(sent, CWD);

  expect(shownText(sent)).toBe(`See ${elsewhere}`);
  expect(shownMentions(sent, CWD).text).toBe(`See ${here}`);
  expect(
    expandMentions(text, { folder: CWD, skills: new Map(), paths: new Set(), references }),
  ).toBe(sent);
});

test.each([
  "([$review](/s/review/SKILL.md)) first",
  "[$review](/s/review/SKILL.md), then",
  "[$review](/s/review/SKILL.md)@file:///work/repo/a.ts",
  "(@file:///work/repo/a.ts)s",
  "All of @file:///work/repo/ now",
])("a draft made from %s is sent as it was", (sent) => {
  const { text, references } = draftFromSent(sent, CWD);

  expect(text).not.toContain("://");
  expect(text).not.toContain("SKILL.md");
  expect(
    expandMentions(text, { folder: CWD, skills: new Map(), paths: new Set(), references }),
  ).toBe(sent);
});
