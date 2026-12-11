import type { ChatsTurn } from "@nyte-ai/sdk/server";
import { expect, test } from "vitest";
import { firstUnreadTurn } from "./navigation.ts";
import { stepToolClass } from "./presentation.ts";

const turn: ChatsTurn = {
  id: "current",
  run: "r1",
  work: {},
  sequence: "9007199254740992",
  created_at: "2026-12-10T01:00:00Z",
  branch: { prev: "older", next: "newer", index: 2, count: 3 },
};

test("show the first new turn only between a prior read and the opened row", () => {
  const turns = [turn, { ...turn, id: "unread", sequence: "9007199254740993" }];
  expect(firstUnreadTurn(turns, turn.sequence, "9007199254740993")).toBe("unread");
  expect(firstUnreadTurn(turns, turn.sequence, turn.sequence)).toBeUndefined();
  expect(firstUnreadTurn(turns, "0", "9007199254740993")).toBeUndefined();
  expect(firstUnreadTurn(turns, "9007199254740993", "9007199254740994")).toBeUndefined();
});

test("a delegate result links to its server-assigned child without loading raw input", () => {
  expect(
    stepToolClass({
      key: "call:d",
      entry: "e",
      created_at: turn.created_at,
      child: "child-id",
      name: "delegate",
      kind: "tool",
      tool: { kind: "delegate" },
    }),
  ).toMatchObject({ kind: "delegate", child: "child-id" });
});
