import type { ActivityRecord } from "../../src/server/client.ts";
import { expect, test } from "vitest";
import {
  approvalTitle,
  declineSecretParams,
  denyAction,
  openAsks,
  secretParams,
} from "../../src/view/open-asks.ts";

function record(id: string, extra: Partial<ActivityRecord>): ActivityRecord {
  return { id, app: "agent", state: "blocked", ...extra };
}

test("a chat shows its own blocked asks by kind, and those no chat holds", () => {
  const asks = openAsks(
    [
      record("q1", { kind: "question", chat: "chat_a" }),
      record("p1", { kind: "permission", chat: "chat_a" }),
      record("s1", { kind: "secret" }),
      record("q2", { kind: "question", chat: "chat_b" }),
      record("q3", { kind: "question", chat: "chat_a", state: "done" }),
    ],
    "chat_a",
  );

  expect(asks.questions.map((ask) => ask.id)).toEqual(["q1"]);
  expect(asks.approval?.id).toBe("p1");
  expect(asks.secret?.id).toBe("s1");
});

test("a program waiting in a terminal is no ask of a chat's, even the terminal's own", () => {
  const asks = openAsks(
    [
      record("terminal/term_1", { app: "terminal", kind: "permission" }),
      record("terminal/term_2", { app: "terminal", kind: "question", chat: "chat_a" }),
    ],
    "chat_a",
  );

  expect(asks).toEqual({ questions: [], approval: undefined, secret: undefined });
});

test("an untyped or sign-in ask is an approval", () => {
  expect(openAsks([record("a1", { chat: "chat_a" })], "chat_a").approval?.id).toBe("a1");
  expect(openAsks([record("a2", { kind: "auth", chat: "chat_a" })], "chat_a").approval?.id).toBe(
    "a2",
  );
});

test("a subagent's asks come after the chat's own", () => {
  const asks = openAsks(
    [
      record("below", { kind: "question", chat: "chat_child" }),
      record("own", { kind: "question", chat: "chat_a" }),
      record("elsewhere", { kind: "question", chat: "chat_other" }),
    ],
    "chat_a",
    new Set(["chat_child"]),
  );

  expect(asks.questions.map((ask) => ask.id)).toEqual(["own", "below"]);
});

test("a secret is saved for the days chosen, or kept with no expiry", () => {
  expect(secretParams({ id: "s1" }, "hunter2", 7)).toEqual({ id: "s1", text: "hunter2", days: 7 });
  expect(secretParams({ id: "s1" }, "hunter2", null)).toEqual({ id: "s1", text: "hunter2" });
});

test("declining a secret takes its first action, else dismisses it", () => {
  expect(declineSecretParams({ id: "s1", actions: [{ id: "decline", label: "Decline" }] })).toEqual(
    {
      id: "s1",
      action: "decline",
    },
  );
  expect(declineSecretParams({ id: "s1" })).toEqual({ id: "s1", dismiss: true });
});

test("an approval is turned down by the action named so, else its last of several", () => {
  const allow = { id: "allow", label: "Allow" };

  expect(denyAction({ actions: [allow, { id: "Deny", label: "Deny" }] })?.id).toBe("Deny");
  expect(denyAction({ actions: [allow, { id: "later", label: "Later" }] })?.id).toBe("later");
  expect(denyAction({ actions: [allow] })).toBeUndefined();
});

test("an approval without a title says what kind of ask it is", () => {
  expect(approvalTitle({ title: " Run rm? " })).toBe("Run rm?");
  expect(approvalTitle({ kind: "auth" })).toBe("Authentication required");
  expect(approvalTitle({ kind: "permission", title: " " })).toBe("Permission required");
  expect(approvalTitle({})).toBe("Action needed");
});
