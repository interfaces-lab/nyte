import { expect, test } from "vitest";
import { asId } from "@nyte-ai/schema";
import type { SessionId } from "@nyte-ai/sdk";
import { nextSideChat, resolveSideChat } from "./side-chat-state.ts";
import type { SideChatEvent, SideChatShown } from "./side-chat-state.ts";

const A = asId<"session">("a");

const B = asId<"session">("b");

const QUESTION: SideChatShown = { kind: "new", id: "question", error: null, question: "Why?" };

const STARTING: SideChatShown = { kind: "starting", question: "Why?" };

const CHAT_A: SideChatShown = { kind: "chat", id: A };

const CHAT_B: SideChatShown = { kind: "chat", id: B };

const NOTHING_CHOSEN: SideChatEvent = { kind: "replace", from: STARTING, to: CHAT_A };

const ROWS: readonly {
  readonly name: string;
  readonly kept: SideChatShown | undefined;
  readonly event: SideChatEvent;
  readonly next: SideChatShown | "same";
  readonly newest: SessionId | undefined;
  readonly drawn: Partial<SideChatShown>;
}[] = [
  {
    name: "nothing chosen draws the newest side chat",
    kept: undefined,
    event: NOTHING_CHOSEN,
    next: "same",
    newest: B,
    drawn: CHAT_B,
  },
  {
    name: "nothing chosen and no side chats draws a blank first question",
    kept: undefined,
    event: NOTHING_CHOSEN,
    next: "same",
    newest: undefined,
    drawn: { kind: "new", error: null, question: "" },
  },
  {
    name: "show replaces what was chosen",
    kept: CHAT_A,
    event: { kind: "show", shown: QUESTION },
    next: QUESTION,
    newest: B,
    drawn: QUESTION,
  },
  {
    name: "show chooses over the newest side chat",
    kept: undefined,
    event: { kind: "show", shown: CHAT_A },
    next: CHAT_A,
    newest: B,
    drawn: CHAT_A,
  },
  {
    name: "a start lands while it is still what's shown",
    kept: STARTING,
    event: { kind: "replace", from: STARTING, to: CHAT_A },
    next: CHAT_A,
    newest: undefined,
    drawn: CHAT_A,
  },
  {
    name: "a start that finishes after the person moved off it leaves their choice",
    kept: CHAT_A,
    event: { kind: "replace", from: STARTING, to: CHAT_B },
    next: "same",
    newest: B,
    drawn: CHAT_A,
  },
  {
    name: "an equal start that isn't the one shown doesn't land",
    kept: STARTING,
    event: { kind: "replace", from: { kind: "starting", question: "Why?" }, to: CHAT_A },
    next: "same",
    newest: A,
    drawn: STARTING,
  },
  {
    name: "archive of the chosen chat shows what comes next",
    kept: CHAT_A,
    event: { kind: "archive", id: A, newest: B, next: CHAT_B },
    next: CHAT_B,
    newest: B,
    drawn: CHAT_B,
  },
  {
    name: "archive of the newest chat, drawn with nothing chosen, shows what comes next before the host drops it",
    kept: undefined,
    event: { kind: "archive", id: B, newest: B, next: CHAT_A },
    next: CHAT_A,
    newest: B,
    drawn: CHAT_A,
  },
  {
    name: "archive of the only chat shows the question that comes next",
    kept: undefined,
    event: { kind: "archive", id: A, newest: A, next: QUESTION },
    next: QUESTION,
    newest: A,
    drawn: QUESTION,
  },
  {
    name: "archive of a chat that isn't drawn leaves the choice",
    kept: CHAT_A,
    event: { kind: "archive", id: B, newest: B, next: QUESTION },
    next: "same",
    newest: B,
    drawn: CHAT_A,
  },
  {
    name: "archive leaves a question being written",
    kept: QUESTION,
    event: { kind: "archive", id: A, newest: A, next: CHAT_B },
    next: "same",
    newest: A,
    drawn: QUESTION,
  },
  {
    name: "a failed archive puts the chat back while its stand-in is still shown",
    kept: CHAT_B,
    event: { kind: "replace", from: CHAT_B, to: CHAT_A },
    next: CHAT_A,
    newest: A,
    drawn: CHAT_A,
  },
];

test("the Side Chat tab draws what each event leaves chosen, else the newest side chat, else a blank question", () => {
  for (const row of ROWS) {
    const next = nextSideChat(row.kept, row.event);

    expect(next, row.name).toBe(row.next === "same" ? row.kept : row.next);

    if (row.next !== "same") {
      expect(next, `${row.name}: a new choice wakes its listeners`).not.toBe(row.kept);
    }

    expect(resolveSideChat(next, row.newest), `${row.name}: drawn`).toMatchObject(row.drawn);
  }
});
