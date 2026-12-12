import type { ActivityRecord } from "@nyte-ai/sdk/server";
import { expect, test } from "vitest";
import { OFFLINE } from "./server-link.ts";
import type { ServerSnapshot } from "./server-link.ts";

import { planDock } from "./dock.ts";

function blocked(id: string, chat?: string): ActivityRecord {
  return { id, app: "chats", state: "blocked", kind: "question", ...(chat ? { chat } : {}) };
}

function connected(records: readonly ActivityRecord[], dock?: boolean): ServerSnapshot {
  return {
    ...OFFLINE,
    connected: true,
    records,
    settings:
      dock === undefined
        ? []
        : [
            {
              id: "notifications.dock",
              title: "Dock",
              type: "switch",
              source: "server",
              value: dock,
            },
          ],
  };
}

test("the badge counts what Needs You lists: one per chat that asks, one per ask with no chat", () => {
  const records = [
    blocked("a", "chat_1"),
    blocked("b", "chat_1"),
    blocked("c", "chat_2"),
    blocked("d"),
    { id: "e", app: "chats", state: "working" as const, chat: "chat_3" },
  ];

  expect(planDock(connected(records), undefined).badge).toBe(3);
  expect(planDock(connected(records, false), undefined).badge).toBe(0);
  expect(planDock({ ...connected(records), connected: false }, undefined).badge).toBe(0);
});

test("the Dock bounces for an ask it hasn't seen, never for what waited at launch", () => {
  const first = planDock(connected([blocked("a", "chat_1")]), undefined);
  expect(first.bounce).toBe(false);

  const same = planDock(connected([blocked("a", "chat_1")]), first.seen);
  expect(same.bounce).toBe(false);

  const another = planDock(connected([blocked("a", "chat_1"), blocked("b", "chat_1")]), first.seen);
  expect(another).toMatchObject({ badge: 1, bounce: true });

  expect(planDock(connected([blocked("c")], false), first.seen).bounce).toBe(false);
});
