import { expect, test } from "vitest";
import type { ChatsCallView, ChatsStep } from "../../src/server/client.ts";
import { stepGroupFacts } from "../../src/view/group-headline.ts";
import { displayTranscriptParts } from "../../src/view/turn-parts.ts";
import { stepMessages } from "../../src/view/work-to-messages.ts";

function tool(id: string, name: string, extra: Partial<ChatsStep>): ChatsStep {
  return {
    key: `call:${id}`,
    entry: "entry_1",
    created_at: "2026-12-11T16:58:01.000Z",
    kind: "tool",
    name,
    result: "entry_2",
    outcome: "ok",
    ...extra,
  };
}

test("a question is its own part between the step groups around it, and no group counts it", () => {
  const parts = displayTranscriptParts(
    stepMessages({
      steps: [
        tool("c1", "read", { tool: { kind: "read" }, input: { path: "src/a.ts" } }),
        tool("c2", "question", {
          tool: { kind: "ask", title: "Ask", extension: "question" },
          input: { questions: [{ header: "Finish", question: "Which finish?", options: [] }] },
          text: "Which finish?: Glass",
        }),
        tool("c3", "request_secret", {
          tool: { kind: "ask", title: "Ask for a secret", extension: "secrets" },
          input: { name: "GITHUB_TOKEN", label: "GitHub token", reason: "To push." },
        }),
      ],
      live: [],
      answer: undefined,
      run: "completed",
    }),
  );

  expect(
    parts.map((part) => (part.kind === "part" ? part.message.id : part.messages.map((m) => m.id))),
  ).toEqual([["call:c1"], "call:c2", ["call:c3"]]);
  expect(
    parts.flatMap((part) =>
      part.kind === "step" ? [stepGroupFacts(part.messages, false).line] : [],
    ),
  ).toEqual([
    { verb: "Explored", detail: "a.ts" },
    { verb: "Ran", detail: "1 tool" },
  ]);
});

test("the agents a script starts follow it out of its step group, and its other calls stay in it", () => {
  const delegate = (id: string): ChatsCallView => ({
    id,
    name: "delegate",
    label: "delegate",
    tool: { kind: "delegate" },
    input: { task: "Audit.", background: true },
    outcome: "ok",
    child: `chat_${id}`,
    created_at: "2026-12-11T16:58:01.000Z",
  });
  const parts = displayTranscriptParts(
    stepMessages({
      steps: [
        tool("c1", "codemode", {
          tool: { kind: "script" },
          calls: [
            delegate("d1"),
            {
              ...delegate("s1"),
              name: "send",
              input: { chat: "chat_d1", text: "More." },
            },
            delegate("d2"),
          ],
        }),
        tool("c2", "read", {
          tool: { kind: "read" },
          input: { path: "src/a.ts" },
        }),
      ],
      live: [],
      answer: undefined,
      run: "running",
    }),
  );

  expect(
    parts.map((part) => [
      part.kind,
      ...(part.kind === "part" ? [] : part.messages.map((m) => m.id)),
    ]),
  ).toEqual([
    ["step", "call:c1"],
    ["agents", "d1", "d2"],
    ["step", "call:c2"],
  ]);
});
