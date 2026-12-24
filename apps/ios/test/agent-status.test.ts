import { expect, it } from "vitest";
import { describeSubagents } from "@nyte-ai/sdk/view";
import { taskAgent } from "../src/chat/agent-status.ts";

it("a workflow an agent runs inside itself is a working agent with no chat to open", () => {
  const [workflow] = describeSubagents(
    [
      {
        id: "chat_a/task_1",
        app: "subagent",
        state: "working",
        title: "Review the paging",
        chat: "chat_a",
        actions: [{ id: "stop", label: "Stop" }],
      },
    ],
    "chat_a",
  );

  expect(taskAgent(workflow, false)).toEqual({
    id: "chat_a/task_1",
    child: undefined,
    title: "Review the paging",
    state: "working",
    startedAt: undefined,
    endedAt: undefined,
  });
});
