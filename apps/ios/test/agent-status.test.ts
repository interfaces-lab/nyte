import { expect, it } from "vitest";
import { describeSubagents, taskCounts } from "@nyte-ai/sdk/view";
import type { ToolPart } from "@nyte-ai/sdk/view";
import { agentStatus, callAgent, countWords, taskAgent } from "../src/chat/agent-status.ts";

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

it("a workflow's row in the transcript says what its record does, not that the call was answered", () => {
  const call: ToolPart = {
    id: "call_1",
    at: 0,
    endedAt: 1000,
    kind: "tool",
    name: "delegate",
    args: { title: "Check it all", background: true },
    class: { kind: "delegate", role: "create", title: "Check it all", child: null },
    phase: "ok",
    output: "Working in the background.",
    images: [],
    edits: [],
  };
  const row = (state: "working" | "done" | "error" | undefined, frozen = false) => {
    const records =
      state === undefined
        ? []
        : [{ id: "task", app: "subagent", state, title: "Check it all", chat: "chat_a" as const }];

    return agentStatus({
      ...callAgent(call, describeSubagents(records, "chat_a"), frozen),
      now: 0,
    }).word;
  };

  expect(row("working")).toBe("Working");
  expect(row("done")).toBe("Finished");
  expect(row("error")).toBe("Failed");
  expect(row(undefined)).toBe("Ended");
  expect(row("working", true)).toBe("Last seen working");
  expect(row(undefined, true)).toBe("Ended");
});

it("counts work as last seen while the Mac is away", () => {
  const counts = taskCounts([{ state: "waiting" }, { state: "working" }, { state: "retrying" }]);

  expect(countWords(counts, false)).toEqual(["1 needs you", "1 working", "1 retrying"]);
  expect(countWords(counts, true)).toEqual(["1 needs you", "2 last seen working"]);
});
