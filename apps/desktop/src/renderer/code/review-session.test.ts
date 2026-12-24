// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ReviewFile } from "@nyte-ai/sdk/server";
import type { CodeViewItem } from "@nyte-ai/ui/diffs/react";
import { afterEach, expect, test } from "vitest";
import { AnnotationLines } from "./annotation-lines.ts";
import { createReviewFeed } from "./review-feed.ts";
import { ReviewSession } from "./review-session.ts";

const stops: (() => void)[] = [];

afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

async function open(entry: ReviewFile, initial: string) {
  let text = initial;
  const calls: { method: string; params: unknown }[] = [];
  const saved: string[] = [];
  const removed: string[] = [];
  let item: CodeViewItem<undefined> = {
    id: "a.ts",
    type: "file",
    edit: true,
    file: { name: "a.ts", contents: initial },
  };
  const connection: Pick<Connection, "call" | "watch"> = {
    call: (method: string, params: unknown) => {
      calls.push({ method, params });

      return Promise.resolve({});
    },
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- one view of the folder's entries
    watch: async function* () {
      yield { files: [entry] };
      await new Promise(() => undefined);
    } as unknown as Connection["watch"],
  };
  const feed = createReviewFeed(connection, "/repo");

  stops.push(feed.start());
  await new Promise((resolve) => setTimeout(resolve, 0));
  const session = new ReviewSession({
    connection,
    folder: "/repo",
    path: "a.ts",
    feed,
    editor: () => ({
      getText: () => text,
      getFile: () => ({ name: "a.ts", contents: text }),
      getViewState: () => ({}),
      applyEdits: () => undefined,
    }),
    annotations: new AnnotationLines("a.ts", () => ({
      getItem: () => item,
      updateItem: (next) => {
        item = next;

        return true;
      },
    })),
    onRemoved: () => removed.push("a.ts"),
  });

  session.bind({
    save: () => {
      saved.push(text);

      return Promise.resolve();
    },
    scrollToLine: () => undefined,
  });
  stops.push(session.start());
  session.attached();

  return {
    session,
    type: (next: string) => {
      text = next;
    },
    text: () => text,
    calls,
    saved,
    removed,
  };
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const ENTRY: ReviewFile = {
  path: "a.ts",
  base: "a\nb\nc\nd\ne\nf\n",
  created: false,
  chats: [],
  version: 3,
};

test("Undo refuses a hunk the file no longer holds", async () => {
  const held = await open(ENTRY, "a\nB\nc\nd\ne\n");

  held.type("a\nBB\nc\nd\ne\n");
  held.session.undo(0);
  await settle();
  expect(held.saved).toEqual([]);
  expect(held.text()).toBe("a\nBB\nc\nd\ne\n");
});

test("undoing all of a file an agent made removes it", async () => {
  const made: ReviewFile = { path: "a.ts", created: true, chats: [], version: 1 };
  const held = await open(made, "new\nfile\n");

  expect(held.session.get().hunks).toHaveLength(1);
  held.session.undo(0);
  await settle();
  expect(held.calls).toEqual([
    { method: "files.remove", params: { folder: "/repo", paths: ["a.ts"] } },
  ]);
  expect(held.removed).toEqual(["a.ts"]);
  expect(held.saved).toEqual([]);
});

test("with no chat to take it, the comment stays open", async () => {
  const held = await open(ENTRY, "a\nB\nc\nd\ne\nf\n");

  held.session.openComment(0);
  expect(held.session.sendComment("later")).toBe(false);
  expect(held.session.get().comment).not.toBeNull();
});
