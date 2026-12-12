import type { ChatsEntry, ChatsMessage } from "@nyte-ai/sdk/server";
import { expect, test } from "vitest";
import { transcriptFrom } from "../src/transcript.ts";

const attachments = {
  attachment: () => Promise.reject(new Error("no files here")),
};

function entry(number: number, message: ChatsMessage): ChatsEntry {
  return {
    id: `entry_${String(number)}`,
    number,
    run: "run_1",
    created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, number)).toISOString(),
    message,
  };
}

const said = (role: "user" | "assistant" | "compaction", text: string): ChatsMessage => ({
  role,
  parts: [{ type: "text", text }],
});

const path = [
  entry(1, said("user", "fix the build")),
  entry(2, said("assistant", "reading the logs")),
  entry(3, said("compaction", "the build fails on a missing import")),
  entry(4, {
    role: "assistant",
    parts: [{ type: "tool_call", id: "c1", name: "edit", input: { path: "a.go" } }],
  }),
  entry(5, {
    role: "tool",
    call: "c1",
    name: "edit",
    outcome: "ok",
    parts: [{ type: "text", text: "edited" }],
  }),
  entry(6, said("user", "and the tests?")),
];

const untimed = async (entries: readonly ChatsEntry[]) =>
  (await transcriptFrom(entries, attachments)).map((message) => ({ ...message, timestamp: 0 }));

test("a history that starts at the latest compaction makes the transcript the whole path makes", async () => {
  expect(await untimed(path.slice(2))).toEqual(await untimed(path));
});

test("the calls a tool made inside its own add nothing to what the model reads", async () => {
  const script = (calls: ChatsMessage["calls"]): ChatsEntry[] => [
    entry(1, said("user", "count the frames")),
    entry(2, {
      role: "assistant",
      parts: [{ type: "tool_call", id: "c1", name: "codemode", input: { code: "return 2" } }],
    }),
    entry(3, {
      role: "tool",
      call: "c1",
      name: "codemode",
      outcome: "ok",
      parts: [{ type: "text", text: "2" }],
      ...(calls === undefined ? {} : { calls, more_calls: 3 }),
    }),
  ];
  const nested = [
    {
      id: "c1:0",
      name: "mcp_paper_list",
      outcome: "ok" as const,
      text: "[1,2]",
      at: "2026-01-01T00:00:00Z",
    },
    {
      id: "c1:1",
      name: "shell",
      input: { command: "ls" },
      outcome: "error" as const,
      at: "2026-01-01T00:00:01Z",
    },
  ];

  expect(await untimed(script(nested))).toEqual(await untimed(script(undefined)));
});
