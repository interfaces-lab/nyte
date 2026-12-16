import { expect, test } from "bun:test";
import { shownMentions } from "../../src/lib/mentions.ts";
import { reduce } from "../../src/model/reduce.ts";
import { deriveScreen } from "../../src/model/screen.ts";
import { initialState } from "../../src/model/state.ts";

const CHAT = "chat_00000000-0000-7000-8000-000000000001";
const CWD = "/work/repo";

test("accepting a file mention inside parentheses highlights, expands, and renders back cleanly", () => {
  const start = initialState({
    cwd: CWD,
    chat: CHAT,
    created: true,
    resumeLatest: false,
    model: null,
    thinking: null,
    browser: "host",
    host: null,
  });
  const withFiles = reduce(start, {
    kind: "replied",
    method: "files.list",
    params: { folder: CWD },
    reply: null,
    result: { cursor: "", root: CWD, files: ["src/main.ts"], ignored: [] },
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
