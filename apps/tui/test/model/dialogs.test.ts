import type { ChatsChange, StoreItem } from "@nyte-ai/sdk/server";
import { expect, test } from "bun:test";
import type { Msg } from "../../src/model/msg.ts";
import { deriveScreen } from "../../src/model/screen.ts";
import type { State } from "../../src/model/state.ts";
import { CHAT, newState, play } from "./state.ts";

const RUN = "run_00000000-0000-7000-8000-000000000001";
const TURN = "entry_00000000-0000-7000-8000-000000000001";
const AT = "2026-12-05T00:00:00Z";

const waiting = (id: string, text: string): StoreItem => ({
  id,
  text,
  delivery: "queue",
});

const FIRST = waiting("entry_00000000-0000-7000-8000-000000000002", "first");
const SECOND = waiting("entry_00000000-0000-7000-8000-000000000003", "second");

function working(inbox: readonly StoreItem[]): Msg {
  const event: ChatsChange = {
    chat: { id: CHAT, title: "", folder: "/work", held: false },
    read_through: "0",
    turns: [{ id: TURN, created_at: AT, sequence: "1", run: RUN, text: "Go", work: {}, steps: [] }],
    runs: [{ id: RUN, created_at: AT, status: "running" }],
    inbox: [...inbox],
    waiting: inbox.length,
  };

  return { kind: "chat-event", chat: CHAT, event };
}

function runCommand(state: State, id: string) {
  const opened = play(state, { kind: "open", dialog: "commands" }).state;
  const model = deriveScreen(opened).dialog;
  const index = model?.kind === "list" ? model.items.findIndex((item) => item.id === id) : -1;

  return play(opened, ...Array.from({ length: index }, (): Msg => ({ kind: "move", by: 1 })), {
    kind: "accept",
  });
}

test("Stop the run stops it and keeps the edit in progress", () => {
  const editing = play(
    newState({ created: true }),
    working([]),
    { kind: "edit-last" },
    { kind: "draft", text: "Go faster", cursor: 9 },
  ).state;
  const { state, effects } = runCommand(editing, "stop");

  expect(effects).toContainEqual(expect.objectContaining({ kind: "call", method: "runs.stop" }));
  expect(state).toMatchObject({ editing: TURN, draft: "Go faster" });

  const stopped = play(state, {
    kind: "replied",
    method: "runs.stop",
    params: { chat: CHAT, run: RUN },
    reply: null,
    result: { withdrawn: [{ id: TURN, text: "Go" }] },
  }).state;

  expect(stopped).toMatchObject({ editing: null, draft: "Go faster" });
});

test("after the last row is removed, keys act on the row that is highlighted", () => {
  const { state } = play(
    newState({ created: true }),
    working([FIRST, SECOND]),
    { kind: "open", dialog: "inbox" },
    { kind: "move", by: 1 },
    working([FIRST]),
  );
  const removal = expect.objectContaining({
    method: "inbox.remove",
    params: { chat: CHAT, item: FIRST.id },
  });

  expect(deriveScreen(state).dialog).toMatchObject({ kind: "list", selected: 0 });
  expect(play(state, { kind: "key", key: "x" }).effects).toContainEqual(removal);
  expect(play(state, { kind: "accept" }).effects).toContainEqual(removal);
});

const heldStatus = (run: Partial<ChatsChange["runs"][number]>): string | null | undefined => {
  const msg = working([FIRST]);

  if (msg.kind !== "chat-event") throw new Error("not a chat event");
  const event: ChatsChange = {
    ...msg.event,
    chat: { ...msg.event.chat, held: true },
    runs: [{ id: RUN, created_at: AT, ended_at: AT, ...run }],
  };
  const { state } = play(
    newState({ created: true }),
    { ...msg, event },
    { kind: "open", dialog: "inbox" },
  );

  return deriveScreen(state).dialog?.status;
};

test("the waiting messages say why they are held: the failure, or only that they are", () => {
  expect(heldStatus({ status: "failed", failure: "quota" })).toBe("Held since the quota ran out.");
  expect(heldStatus({ status: "completed" })).toBe("Held until you deliver them.");
});

test("a message taken back while no client was there goes into the draft once, and is released", () => {
  const msg = working([]);

  if (msg.kind !== "chat-event") throw new Error("not a chat event");
  const left: Msg = {
    ...msg,
    event: { ...msg.event, runs: [], turns: [], withdrawn: [{ id: TURN, text: "Fix the build" }] },
  };
  const typed: Msg = { kind: "draft", text: "and the docs", cursor: 12 };
  const { state, effects } = play(newState({ created: true }), typed, left);

  expect(state.draft).toBe("Fix the build\n\nand the docs");
  expect(effects).toContainEqual(
    expect.objectContaining({
      kind: "call",
      method: "inbox.release",
      params: { chat: CHAT, items: [TURN] },
    }),
  );
  expect(play(state, left).state.draft).toBe("Fix the build\n\nand the docs");
});

test("a message taken back keeps its files as references, which are sent again", () => {
  const msg = working([]);

  if (msg.kind !== "chat-event") throw new Error("not a chat event");
  const notes = { name: "notes.txt", path: "/work/notes.txt", mime: "text/plain", size: 15 };
  const back = (text: string): string => {
    const { state } = play(newState({ created: true }), {
      ...msg,
      event: {
        ...msg.event,
        chat: { ...msg.event.chat, folder: "/work" },
        runs: [],
        turns: [],
        withdrawn: [{ id: TURN, text, files: [notes] }],
      },
    });

    expect(state.draft).toContain("@notes.txt");
    const { effects } = play(state, { kind: "submit", delivery: "steer" });

    return JSON.stringify(effects);
  };

  expect(back("")).toContain("file:///work/notes.txt");
  expect(back("Look at this")).toContain("Look at this");
});
