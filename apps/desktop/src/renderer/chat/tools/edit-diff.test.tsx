import type { ChatsStep, WorkspaceSide } from "@nyte-ai/sdk/server";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { TranscriptScopeContext } from "../transcript-context.ts";
import type { TranscriptScope } from "../transcript-context.ts";
import { stepMessages } from "../work-to-messages.ts";
import { editDiff, readEditDiff } from "./edit-diff.ts";
import { ToolCallView } from "./tool-call.tsx";
import { showsTool } from "./tool-words.ts";
import type { ToolMessage } from "./tool-words.ts";

const BLOBS: Readonly<Record<string, WorkspaceSide>> = {
  before: { text: "one\ntwo\nthree\n" },
  after: { text: "one\n2\nthree\n" },
  picture: { binary: true },
};

const readBlob = (blob: string): Promise<WorkspaceSide> => {
  const side = BLOBS[blob];

  return side === undefined ? Promise.reject(new Error("not found")) : Promise.resolve(side);
};

function edited(edit: NonNullable<ChatsStep["edits"]>[number]): ToolMessage {
  const [message] = stepMessages({
    steps: [
      {
        key: "call:c1",
        entry: "entry_1",
        created_at: "2026-12-11T16:58:01.000Z",
        kind: "tool",
        name: "edit",
        tool: { kind: "edit" },
        input: { path: edit.path },
        result: "entry_2",
        outcome: "ok",
        edits: [edit],
      },
    ],
    live: [],
    answer: undefined,
    run: "completed",
  });

  if (message === undefined || !showsTool(message)) throw new Error("The step isn't a tool.");

  return message;
}

function row(message: ToolMessage, scope: Partial<TranscriptScope> = { readBlob }): string {
  return renderToStaticMarkup(
    <TranscriptScopeContext
      value={{ chatId: "chat_1", readEntry: () => new Promise(() => {}), ...scope }}
    >
      <ToolCallView message={message} cwd="/repo" />
    </TranscriptScopeContext>,
  );
}

const CHANGED = { path: "/repo/a.ts", status: "modified", added: 1, removed: 1 } as const;

test("an edit whose blobs were kept expands to its diff; one missing a side stays a line", () => {
  const kept = edited({ ...CHANGED, old: "before", new: "after" });

  expect(editDiff(kept)?.kept).toBe(true);
  expect(row(kept)).not.toContain("data-disabled");
  expect(editDiff(edited({ ...CHANGED, new: "after" }))?.kept).toBe(false);
  expect(
    editDiff(edited({ path: "/repo/b.ts", status: "added", added: 2, removed: 0, new: "after" }))
      ?.kept,
  ).toBe(true);
  expect(row(edited({ ...CHANGED, new: "after" }))).toContain("data-disabled");
  expect(row(kept, {})).toContain("data-disabled");
});

test("an edit's diff is read from its two blobs, and a new file's from its new one alone", async () => {
  const diff = await readEditDiff({ path: "/repo/a.ts", old: "before", new: "after" }, readBlob);

  expect([diff?.type, diff?.hunks.length]).toEqual(["change", 1]);
  expect([diff?.deletionLines, diff?.additionLines]).toEqual([
    ["one\n", "two\n", "three\n"],
    ["one\n", "2\n", "three\n"],
  ]);

  const created = await readEditDiff(
    { path: "/repo/b.ts", old: undefined, new: "after" },
    readBlob,
  );

  expect(created?.type).toBe("new");
});

test("a binary side has no diff to show, and a blob the server lost fails the read", async () => {
  expect(
    await readEditDiff({ path: "/repo/p.png", old: "before", new: "picture" }, readBlob),
  ).toBeUndefined();
  await expect(
    readEditDiff({ path: "/repo/a.ts", old: "gone", new: "after" }, readBlob),
  ).rejects.toThrow("not found");
});
