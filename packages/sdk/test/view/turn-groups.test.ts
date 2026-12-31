import { expect, test } from "vitest";
import type { ChatsCallView, ChatsStep } from "../../src/server/client.ts";
import { stepGroupFacts } from "../../src/view/group-headline.ts";
import { startsWithQuestion, turnGroups } from "../../src/view/turn-groups.ts";
import { turnParts } from "../../src/view/step-parts.ts";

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
  const groups = turnGroups(
    turnParts({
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
    groups.map((group) => (group.kind === "part" ? group.part.id : group.parts.map((m) => m.id))),
  ).toEqual([["call:c1"], "call:c2", ["call:c3"]]);
  expect(
    groups.flatMap((group) =>
      group.kind === "step" ? [stepGroupFacts(group.parts, false).line] : [],
    ),
  ).toEqual([
    { verb: "Explored", detail: "a.ts" },
    { verb: "Ran", detail: "1 tool" },
  ]);
});

test("a question can start a step group or stand alone, but a secret request is not a question", () => {
  const groups = turnGroups(
    turnParts({
      steps: [
        tool("c1", "ask_question", { outcome: "unknown" }),
        tool("c2", "question", { tool: { kind: "ask" } }),
        tool("c3", "AskUserQuestion", {}),
        tool("c4", "question", {}),
        tool("c5", "request_secret", { tool: { kind: "ask" } }),
        tool("c6", "ask_question", {}),
      ],
      live: [],
      answer: undefined,
      run: "completed",
    }),
  );

  expect(groups.map(startsWithQuestion)).toEqual([true, true, true, true, false]);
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
  const groups = turnGroups(
    turnParts({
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
    groups.map((group) => [
      group.kind,
      ...(group.kind === "part" ? [] : group.parts.map((m) => m.id)),
    ]),
  ).toEqual([
    ["step", "call:c1"],
    ["agents", "d1", "d2"],
    ["step", "call:c2"],
  ]);
});
