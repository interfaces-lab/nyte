import { expect, test } from "vitest";
import type { ChatsActivity } from "../../src/server/client.ts";
import { agentActivity } from "../../src/view/agent-activity.ts";

const rows = [{ id: "chat_timer", title: "Timer rules" }];

test.each<[string, ChatsActivity | undefined, string | undefined]>([
  [
    "a read names its file",
    {
      kind: "tool",
      name: "read",
      tool: { kind: "read" },
      input: { path: "/repo/src/chat/transcript.tsx" },
    },
    "Reading transcript.tsx",
  ],
  [
    "a command drops the cd into the folder",
    {
      kind: "tool",
      name: "shell",
      tool: { kind: "shell" },
      input: { command: "cd /repo && pnpm test" },
    },
    "Running pnpm test",
  ],
  [
    "a call whose input was too long to send reads from its label",
    { kind: "tool", name: "shell", tool: { kind: "shell" }, label: "$ rg -n delegate" },
    "Running rg -n delegate",
  ],
  [
    "an await names the agent it waits on",
    { kind: "tool", name: "await", tool: { kind: "delegate" }, input: { chat: "chat_timer" } },
    "Waiting on Timer rules",
  ],
  [
    "a delegate names the agent it starts",
    {
      kind: "tool",
      name: "delegate",
      tool: { kind: "delegate" },
      input: { task: "Check the headline copy.", title: "Headline copy" },
    },
    "Delegating Headline copy",
  ],
  ["a thought", { kind: "thinking" }, "Thinking"],
  ["a reply being written", { kind: "writing" }, "Writing a response"],
  ["a run between steps", undefined, undefined],
])("%s", (_name, activity, expected) => {
  expect(agentActivity(activity, "/repo", rows)).toBe(expected);
});
