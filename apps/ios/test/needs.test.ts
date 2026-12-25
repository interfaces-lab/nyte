import { expect, it } from "vitest";
import type { ChatsRow } from "@nyte-ai/sdk/server";
import { chatNeed, needItems, needOrder, newlyNeeding, withNewChats } from "../src/inbox/needs.ts";
import type { Need, NeededChat, NeedItem } from "../src/inbox/needs.ts";

function chat(id: string, need: Need, minute: number): NeededChat {
  const at = new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();
  const row: ChatsRow = { id, title: id, created_at: at, updated_at: at, sequence: "1" };

  return { row, need };
}

function drawn(items: readonly NeedItem[]): string[] {
  return items.map((item) =>
    item.kind === "need"
      ? `# ${item.need} ${String(item.count)}`
      : item.kind === "unfold"
        ? `+${String(item.hidden)}`
        : item.key,
  );
}

it("finds what a chat needs, and nothing once it is read or settled", () => {
  expect(chatNeed({}, "waiting")).toBe("you");
  expect(chatNeed({ settled: true }, "waiting")).toBe("you");
  expect(chatNeed({}, "failed")).toBe("failed");
  expect(chatNeed({ settled: true }, "failed")).toBeUndefined();
  expect(chatNeed({}, "retrying")).toBe("working");
  expect(chatNeed({}, "background")).toBe("working");
  expect(chatNeed({ unread: true }, "done")).toBe("finished");
  expect(chatNeed({ unread: true, settled: true }, "done")).toBeUndefined();
  expect(chatNeed({}, "done")).toBeUndefined();
});

it("orders sections by need and each section newest first", () => {
  const chats = [
    chat("busy", "working", 9),
    chat("asked", "you", 1),
    chat("broke", "failed", 8),
    chat("read-me", "finished", 7),
    chat("asked-later", "you", 2),
  ];

  expect(drawn(needItems(chats, needOrder(chats)))).toEqual([
    "# you 2",
    "asked-later",
    "asked",
    "# failed 1",
    "broke",
    "# finished 1",
    "read-me",
    "# working 1",
    "busy",
  ]);
});

it("keeps a row where it is when its chat changes, until the order is taken again", () => {
  const before = [chat("asked", "you", 1), chat("a", "working", 5), chat("b", "working", 4)];
  const order = needOrder(before);
  const after = [chat("asked", "you", 1), chat("a", "working", 5), chat("b", "you", 9)];

  expect(drawn(needItems(after, order))).toEqual(["# you 1", "asked", "# working 2", "a", "b"]);
  expect(newlyNeeding(before, order)).toBe(0);
  expect(newlyNeeding(after, order)).toBe(1);
  expect(drawn(needItems(after, needOrder(after)))).toEqual([
    "# you 2",
    "b",
    "asked",
    "# working 1",
    "a",
  ]);
});

it("adds new chats at the end and drops the ones that need nothing", () => {
  const order = needOrder([chat("asked", "you", 1), chat("done", "finished", 2)]);
  const now = [chat("asked", "you", 1), chat("new", "you", 9)];
  const kept = withNewChats(order, now);

  expect(drawn(needItems(now, kept))).toEqual(["# you 1", "asked", "# working 1", "new"]);
  expect(newlyNeeding(now, kept)).toBe(1);
  expect(withNewChats(kept, now)).toBe(kept);
});

it("folds long Finished and Working sections, never what needs the owner or failed", () => {
  const many = (need: Need, count: number) =>
    Array.from({ length: count }, (_, at) => chat(`${need}${String(at)}`, need, 50 - at));
  const chats = [
    ...many("you", 6),
    ...many("failed", 5),
    ...many("finished", 4),
    ...many("working", 5),
  ];
  const order = needOrder(chats);
  const items = needItems(chats, order);

  expect(drawn(items).filter((line) => line.startsWith("+"))).toEqual(["+2"]);
  expect(items.filter((item) => item.kind === "session")).toHaveLength(6 + 5 + 4 + 3);
  expect(items.filter((item) => item.kind === "session" && item.last)).toHaveLength(3);
  expect(drawn(needItems(chats, order, new Set<Need>(["working"])))).not.toContain("+2");
});
