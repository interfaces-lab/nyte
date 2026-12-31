import { expect, test } from "vitest";
import {
  askedQuestions,
  firstQuestionText,
  questionAnswers,
  secretRequest,
} from "../../src/view/ask-calls.ts";
import { turnParts } from "../../src/view/step-parts.ts";
import type { ChatsStep } from "../../src/server/client.ts";

const ASKED = [
  { header: "Finish", question: "Which material should be the default sidebar finish?" },
  { header: "Ship", question: "Ship it this release?" },
  { header: "Notes", question: "Anything else?" },
];

test("a question call's input reads as its questions; any other input as none", () => {
  expect(askedQuestions({ questions: [{ header: "Finish" }] })).toBeNull();
  expect(askedQuestions(null)).toBeNull();
});

test("a question preview needs text but not a header or options", () => {
  expect(firstQuestionText({ questions: ASKED })).toBe(ASKED[0]?.question);
  expect(firstQuestionText({ questions: [{ question: " Which branch? " }] })).toBe("Which branch?");
  expect(firstQuestionText({ questions: [{ question: "  " }] })).toBeUndefined();
  expect(firstQuestionText({ questions: [{ question: 1 }] })).toBeUndefined();
  expect(firstQuestionText(null)).toBeUndefined();
});

test("answers are read back per question: several choices, a written one over lines, and one left out", () => {
  expect(
    questionAnswers(
      ASKED,
      [
        `${ASKED[0]?.question}: Glass vibrancy, Classic solid`,
        `${ASKED[1]?.question}: Unanswered`,
        `${ASKED[2]?.question}: Keep the old key\nfor one release: then drop it`,
      ].join("\n"),
    ),
  ).toEqual({
    answers: [
      "Glass vibrancy, Classic solid",
      undefined,
      "Keep the old key\nfor one release: then drop it",
    ],
    missing: "Unanswered",
  });
});

test("dismissed questions read as skipped, and ones the agent stopped waiting on as not answered", () => {
  expect(
    questionAnswers(
      ASKED,
      "No answer yet. The question stays open, and the user's answer will arrive as a message. Continue with your best judgment and say what you assumed.",
    ).missing,
  ).toBe("Not answered");
});

function secret(step: Partial<ChatsStep>, run: "running" | "completed" = "completed") {
  const [message] = turnParts({
    steps: [
      {
        key: "call:c1",
        entry: "entry_1",
        created_at: "2026-12-11T16:58:01.000Z",
        kind: "tool",
        name: "request_secret",
        tool: { kind: "ask", title: "Ask for a secret", extension: "secrets" },
        input: { name: "GITHUB_TOKEN", label: "GitHub token", reason: "To open the pull request." },
        ...step,
      },
    ],
    live: [],
    answer: undefined,
    run,
  });

  if (message?.kind !== "tool") throw new Error("The step isn't a tool.");

  return secretRequest(message);
}

test("a secret request reads as waiting, then as got with the name it is saved under", () => {
  expect(secret({}, "running")).toEqual({
    verb: "Waiting for",
    label: "GitHub token",
    name: undefined,
    dismissed: false,
  });
});
