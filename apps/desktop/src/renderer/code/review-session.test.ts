// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import type { ReviewFile } from "@nyte-ai/sdk/server";
import type { CodeViewItem } from "@nyte-ai/ui/diffs/react";
import { toast } from "@nyte-ai/ui/toast";
import { afterEach, expect, test, vi } from "vitest";
import { receiveChatExcerpts } from "../shared/add-to-chat.ts";
import { AnnotationLines } from "./annotation-lines.ts";
import { createReviewFeed } from "./review-feed.ts";
import { ReviewSession } from "./review-session.ts";

const stops: (() => void)[] = [];

afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

interface Answers {
  readonly undoes?: boolean;
  readonly undo?: () => Promise<object>;
}

async function open(entry: ReviewFile, initial: string, source = true, answers: Answers = {}) {
  let text = initial;
  const calls: { method: string; params: unknown }[] = [];
  const scrolled: number[] = [];
  const removed: string[] = [];
  let shown = source;
  let item: CodeViewItem<undefined> = {
    id: "a.ts",
    type: "file",
    edit: true,
    file: { name: "a.ts", contents: initial },
  };
  const connection: Pick<Connection, "call" | "watch" | "supports"> = {
    supports: () => answers.undoes ?? true,
    call: (method: string, params: unknown) => {
      calls.push({ method, params });

      return answers.undo?.() ?? Promise.resolve({});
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
    text: () => text,
    onShowSource: () => {
      shown = true;
    },
    editor: () =>
      shown
        ? {
            getText: () => text,
            getFile: () => ({ name: "a.ts", contents: text }),
            getViewState: () => ({}),
          }
        : undefined,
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
    atVersion: (work) => work({ id: "doc", document: 5 }),
    scrollToLine: (line) => scrolled.push(line),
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
    scrolled,
    shown: () => shown,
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

const AGENT = "a\nAGENT\nc\nd\nALSO\nf\n";

const UNDO = { folder: "/repo", path: "a.ts", version: 3, id: "doc", document: 5 };

test("an undo names the edit by its lines in base, and leaves the text to the server", async () => {
  const held = await open(ENTRY, AGENT.replace("d\n", "MINE\n"));

  held.session.clean(AGENT);
  await settle();
  held.session.undo(0);
  await settle();
  held.session.undoFile();
  await settle();
  expect(held.calls).toEqual([
    {
      method: "review.undo",
      params: { ...UNDO, edit: { start: 1, end: 2, at: 1, text: "AGENT\n" } },
    },
    { method: "review.undo", params: UNDO },
  ]);
  expect(held.text()).toBe(AGENT.replace("d\n", "MINE\n"));
  expect(held.removed).toEqual([]);
});

test("the tab of a file that the undo took away goes", async () => {
  const held = await open(ENTRY, AGENT, true, { undo: () => Promise.resolve({ removed: true }) });

  held.session.undoFile();
  await settle();
  expect(held.removed).toEqual(["a.ts"]);
});

test.each([
  ["an edit the user typed in stays", { undo: () => Promise.resolve({ left: 1 }) }, "still there"],
  [
    "something moved on, and the undo isn't made again",
    { undo: () => Promise.reject(new ServerError("conflict", "It moved on")) },
    "changed under this edit",
  ],
  ["the edit is no longer there", {}, "changed under this edit"],
])("an undo says so when %s", async (_name, answers, title) => {
  const add = vi.spyOn(toast, "add");
  const held = await open(ENTRY, AGENT, true, answers);

  if (Object.keys(answers).length === 0) held.type(AGENT.replace("AGENT", "OTHER"));
  held.session.undo(0);
  await settle();
  expect(held.calls).toHaveLength(Object.keys(answers).length);
  expect(add).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ title: expect.stringContaining(title) }),
  );
  expect(held.session.get().busy).toBe(false);
  add.mockRestore();
});

test("an older server gets no undo, with the reason, and keeps still work", async () => {
  const add = vi.spyOn(toast, "add");
  const held = await open(ENTRY, AGENT, true, { undoes: false });

  expect(held.session.get().undoes).toBe(false);
  held.session.undo(0);
  await settle();
  held.session.undoFile();
  await settle();
  expect(held.calls).toEqual([]);
  expect(add).toHaveBeenCalledTimes(2);
  expect(add).toHaveBeenLastCalledWith(
    expect.objectContaining({ description: expect.stringContaining("Update the Nyte server") }),
  );
  add.mockRestore();

  held.session.keep(0);
  await settle();
  expect(held.calls).toMatchObject([{ method: "review.keep" }]);
});

test("with no chat to take it, the comment stays open, and the message goes once a chat is there", async () => {
  const held = await open(ENTRY, "a\nB\nc\nd\ne\nf\n");

  held.session.openComment(0);
  expect(held.session.sendComment("later")).toBe(false);
  expect(held.session.get().comment).not.toBeNull();
  const close = vi.spyOn(toast, "close");

  expect(close).not.toHaveBeenCalled();
  stops.push(receiveChatExcerpts(() => false));
  expect(close).toHaveBeenCalledTimes(1);
  close.mockRestore();
});

test("once a merge took the agent's edit in, it is there to review beside the user's own lines", async () => {
  const held = await open(ENTRY, "MINE\nb\nc\nd\ne\nf\n");

  held.session.clean("a\nb\nc\nd\ne\nf\n");
  held.session.conflicted(true);
  await settle();
  expect(held.session.get()).toMatchObject({ hunks: [], conflict: true });

  held.type("MINE\nb\nc\nd\nAGENT\nf\n");
  held.session.conflicted(false);
  held.session.clean("a\nb\nc\nd\nAGENT\nf\n");
  await settle();
  expect(held.session.get().conflict).toBe(false);
  expect(held.session.get().hunks).toMatchObject([{ start: 4, added: ["AGENT\n"] }]);
});

test("asking for an edit of a document shows its source, and goes to the edit there", async () => {
  const held = await open(ENTRY, "a\nB\nc\nd\ne\nf\n", false);

  expect(held.session.get().hunks).toHaveLength(1);
  expect(held.shown()).toBe(false);
  held.session.handle.keep();
  expect(held.shown()).toBe(true);
  expect(held.calls).toEqual([]);

  held.session.attached();
  expect(held.scrolled).toEqual([2]);
});
