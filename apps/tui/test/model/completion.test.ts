import { expect, test } from "bun:test";
import { shownMentions } from "../../src/lib/mentions.ts";
import { deriveScreen } from "../../src/model/screen.ts";
import type { State } from "../../src/model/state.ts";
import { answered, change, chatEvent, fresh, play, run } from "./fixture.ts";

const typing = (text: string) => ({ kind: "draft", text, cursor: text.length }) as const;

function idle(): State {
  return play(
    fresh({ created: true }),
    chatEvent(
      change({
        snapshot: true,
        head: 2,
        runs: [run("completed")],
        turns: [answered(1, "hi", { entry: 2, text: "hello" })],
      }),
    ),
  ).state;
}

const SKILLS = [
  {
    name: "review",
    description: "Review a branch",
    scope: "user",
    path: "/home/.agents/skills/review/SKILL.md",
  },
  {
    name: "rn/references/svg",
    description: "Draw with SVG",
    scope: "user",
    path: "/home/.agents/skills/rn/references/svg/SKILL.md",
  },
] as const;

function known(): State {
  return play(
    idle(),
    { kind: "skills", folder: "/work", list: SKILLS },
    { kind: "files", folder: "/work", paths: ["README.md", "docs/", "docs/guide.md"] },
  ).state;
}

test("typing @ reads the folder's skills and files once, and Tab puts the path in", () => {
  const asked = play(idle(), typing("look at @rea"));

  expect(asked.effects).toEqual([
    { kind: "read-skills", folder: "/work" },
    { kind: "list-files", folder: "/work" },
  ]);

  const listed = play(known(), typing("look at @rea"));

  expect(listed.effects).toEqual([]);
  expect(deriveScreen(listed.state).completion?.items[0]).toEqual({
    label: "README.md",
    detail: "README.md",
    insert: "@README.md",
    action: null,
  });
  expect(play(listed.state, { kind: "accept" }).state.draft).toBe("look at @README.md ");
});

test("/ and @ offer skills anywhere in the message, and sending writes the desktop's tokens", () => {
  const offered = play(known(), typing("fix it with /rev"));

  expect(deriveScreen(offered.state).completion?.items.map((item) => item.label)).toEqual([
    "/review",
  ]);
  expect(play(offered.state, { kind: "accept" }).state.draft).toBe("fix it with /review ");

  const draft = "fix it with /review, @docs/guide.md and @rn/references/svg in @docs";
  const sent = play(known(), typing(draft), { kind: "submit", delivery: "steer" });

  expect(sent.effects).toContainEqual(
    expect.objectContaining({
      kind: "send",
      text:
        "fix it with [$review](/home/.agents/skills/review/SKILL.md), @file:///work/docs/guide.md" +
        " and [$rn/references/svg](/home/.agents/skills/rn/references/svg/SKILL.md) in @file:///work/docs/",
    }),
  );
  expect(deriveScreen(play(known(), typing(draft)).state).mentions).toHaveLength(4);
  expect(
    play(known(), typing("/unknown text"), { kind: "submit", delivery: "steer" }).effects,
  ).toContainEqual(expect.objectContaining({ kind: "send", text: "/unknown text" }));
});

test("sent tokens read back as the mentions typed, in the transcript and when editing", () => {
  const sent = "use [$review](/home/.agents/skills/review/SKILL.md) on @file:///work/docs/guide.md";

  expect(shownMentions(sent, "/work")).toEqual({
    text: "use /review on @docs/guide.md",
    mentions: [
      { from: 4, to: 11, kind: "skill" },
      { from: 15, to: 29, kind: "file" },
    ],
  });
});

test("built-ins are offered only at the start of the draft, and picking one runs it", () => {
  expect(deriveScreen(play(known(), typing("ask /hel")).state).completion).toBeNull();

  const listed = play(known(), typing("/hel"));

  expect(deriveScreen(listed.state).completion?.items[0]).toMatchObject({ label: "/help" });

  const ran = play(listed.state, { kind: "accept" });

  expect(ran.state.draft).toBe("");
  expect(deriveScreen(ran.state).dialog?.title).toBe("Keys");
});
