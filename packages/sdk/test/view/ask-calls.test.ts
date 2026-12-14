import { expect, test } from "vitest";
import { askedQuestions, questionAnswers, secretRequest } from "../../src/view/ask-calls.ts";
import { stepMessages } from "../../src/view/work-to-messages.ts";
import type { ChatsStep } from "../../src/server/client.ts";

const ASKED = [
  { header: "Finish", question: "Which material should be the default sidebar finish?" },
  { header: "Ship", question: "Ship it this release?" },
  { header: "Notes", question: "Anything else?" },
];

test("a question call's input reads as its questions; any other input as none", () => {
  expect(
    askedQuestions({
      questions: ASKED.map((asked) => ({ ...asked, options: [{ label: "Yes", description: "" }] })),
    }),
  ).toEqual(ASKED);
  expect(askedQuestions({ questions: [{ header: "Finish" }] })).toBeNull();
  expect(askedQuestions(null)).toBeNull();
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
      "The user did not answer. Continue with your best judgment and say what you assumed.",
    ),
  ).toEqual({ answers: [undefined, undefined, undefined], missing: "Skipped" });
  expect(
    questionAnswers(
      ASKED,
      "No answer yet. The question stays open, and the user's answer will arrive as a message. Continue with your best judgment and say what you assumed.",
    ).missing,
  ).toBe("Not answered");
  expect(questionAnswers(ASKED, "Stopped before the user answered.").missing).toBe("Not answered");
});

function secret(step: Partial<ChatsStep>, run: "running" | "completed" = "completed") {
  const [message] = stepMessages({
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

  if (message?.partKind !== "tool") throw new Error("The step isn't a tool.");

  return secretRequest(message);
}

test("a secret request reads as waiting, then as got with the name it is saved under", () => {
  expect(secret({}, "running")).toEqual({
    verb: "Waiting for",
    label: "GitHub token",
    name: undefined,
    dismissed: false,
  });
  expect(
    secret({
      result: "entry_2",
      outcome: "ok",
      text: "The owner gave GitHub token. It is in /home/secrets/GITHUB_TOKEN.",
    }),
  ).toEqual({ verb: "Got", label: "GitHub token", name: "GITHUB_TOKEN", dismissed: false });
});

test("a declined secret is dismissed, not failed; a withdrawn one is neither got nor dismissed", () => {
  expect(
    secret({
      result: "entry_2",
      outcome: "error",
      text: "The owner declined to share GitHub token.",
    }),
  ).toEqual({ verb: "Asked for", label: "GitHub token", name: undefined, dismissed: true });
  expect(
    secret({
      result: "entry_2",
      outcome: "error",
      text: "The request was withdrawn before the owner answered.",
    }),
  ).toMatchObject({ verb: "Asked for", dismissed: false });
});
