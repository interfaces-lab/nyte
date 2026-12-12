import type { ChatsRow } from "@nyte-ai/sdk/server";
import { expect, test } from "vitest";
import { nextSideChat, resolveSideChat, sideChats } from "./side-chat-state.ts";
import type { SideChatEvent, SideChatShown } from "./side-chat-state.ts";

const BLANK: SideChatShown = { kind: "new", id: "blank", error: null, question: "" };

const STARTING: SideChatShown = { kind: "starting", question: "Why?" };

const CHAT_A: SideChatShown = { kind: "chat", id: "chat_a" };

const ROWS: readonly {
  readonly name: string;
  readonly kept: SideChatShown | undefined;
  readonly event: SideChatEvent;
  readonly next: SideChatShown | undefined | "same";
}[] = [
  {
    name: "show replaces what was kept",
    kept: CHAT_A,
    event: { kind: "show", shown: BLANK },
    next: BLANK,
  },
  {
    name: "a start lands while the tab still shows it",
    kept: STARTING,
    event: { kind: "replace", from: STARTING, to: CHAT_A },
    next: CHAT_A,
  },
  {
    name: "a start that finishes after the tab moved off it leaves the tab alone",
    kept: CHAT_A,
    event: { kind: "replace", from: STARTING, to: { kind: "chat", id: "chat_b" } },
    next: "same",
  },
  {
    name: "an equal start that isn't the one shown doesn't land",
    kept: STARTING,
    event: { kind: "replace", from: { kind: "starting", question: "Why?" }, to: CHAT_A },
    next: "same",
  },
  {
    name: "archiving the chat drawn shows what comes next",
    kept: undefined,
    event: { kind: "archive", id: "chat_a", newest: "chat_a", next: BLANK },
    next: BLANK,
  },
  {
    name: "archiving another chat keeps what was kept",
    kept: CHAT_A,
    event: { kind: "archive", id: "chat_b", newest: "chat_b", next: BLANK },
    next: "same",
  },
];

test("the Side Chat tab moves only as each event allows", () => {
  for (const row of ROWS) {
    const next = nextSideChat(row.kept, row.event);

    if (row.next === "same") expect(next, row.name).toBe(row.kept);
    else expect(next, row.name).toEqual(row.next);
  }
});

test("the tab draws what was kept, else the newest side chat, else a first question", () => {
  expect(resolveSideChat(STARTING, "chat_a")).toBe(STARTING);
  expect(resolveSideChat(undefined, "chat_a")).toEqual(CHAT_A);
  expect(resolveSideChat(undefined, undefined)).toEqual(BLANK);
});

test("a chat's side chats leave out the archived ones and its subagents, oldest first", () => {
  const row = (id: string, created: string, extra: Partial<ChatsRow>): ChatsRow => ({
    id,
    title: id,
    created_at: created,
    updated_at: created,
    sequence: "1",
    ...extra,
  });

  expect(
    sideChats([
      row("chat_new", "2026-12-02T00:00:00Z", { side: true }),
      row("chat_sub", "2026-12-01T00:00:00Z", {}),
      row("chat_gone", "2026-12-01T00:00:00Z", { side: true, archived: true }),
      row("chat_old", "2026-12-01T00:00:00Z", { side: true }),
    ]).map((side) => side.id),
  ).toEqual(["chat_old", "chat_new"]);
});
