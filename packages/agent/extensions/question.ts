import { randomUUIDv7 } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { ActivityAct, ActivityQuestion, Extension } from "@nyte-ai/sdk/server";
import type { XStatic } from "typebox/schema";

const QUESTION_TOOL = "question";

const MAX_ITEMS = 32;

const WAIT_MS = 120_000;

const nonBlank = { type: "string", pattern: String.raw`\S` } as const;

const questionParameters = {
  type: "object",
  additionalProperties: false,
  required: ["questions"],
  properties: {
    questions: {
      type: "array",
      minItems: 1,
      maxItems: MAX_ITEMS,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["question", "header", "options"],
        properties: {
          question: { ...nonBlank, description: "The question to ask." },
          header: {
            ...nonBlank,
            maxLength: 30,
            description: "A short label for this question.",
          },
          options: {
            type: "array",
            maxItems: MAX_ITEMS,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["label", "description"],
              properties: {
                label: nonBlank,
                description: { type: "string", description: "What this choice means." },
              },
            },
            description: "Distinct choices; leave it empty to get a written answer.",
          },
          multiple: { type: "boolean", description: "Allow several choices." },
        },
      },
    },
  },
} as const;

type QuestionInput = XStatic<typeof questionParameters>;

type QuestionInfo = QuestionInput["questions"][number];

function normalizeAnswers(
  items: readonly QuestionInfo[],
  supplied: readonly (readonly string[])[],
): string[][] {
  return items.map((item, index) => {
    const selected = (supplied[index] ?? []).map((answer) => answer.trim()).filter(Boolean);
    const unique = [...new Set(selected)];

    return item.multiple === true ? unique.toSorted() : unique.slice(0, 1);
  });
}

function formatAnswers(items: readonly QuestionInfo[], answers: readonly string[][]): string {
  return items
    .map((item, index) => `${item.question}: ${answers[index]?.join(", ") || "Unanswered"}`)
    .join("\n");
}

const UNANSWERED =
  "The user did not answer. Continue with your best judgment and say what you assumed.";

const LATE =
  "No answer yet. The question stays open, and the user's answer will arrive as a message. Continue with your best judgment and say what you assumed.";

function reply(items: readonly QuestionInfo[], act: ActivityAct): string {
  if (act.answers !== undefined && act.answers.length > 0) {
    return formatAnswers(items, normalizeAnswers(items, act.answers));
  }
  if (act.text !== undefined && act.text.trim() !== "" && items.length === 1) {
    return formatAnswers(items, [[act.text.trim()]]);
  }
  return UNANSWERED;
}

export interface QuestionOptions {
  readonly wait?: number;
}

export const questionExtension = (options: QuestionOptions = {}): Extension => ({
  manifest: {
    name: "question",
    title: "Questions",
    description: "Lets agents ask the owner questions with choices and wait for the answers.",
    tools: [
      {
        name: QUESTION_TOOL,
        title: "Ask",
        kind: "ask",
        execution_mode: "sequential",
        description:
          "Ask the user when a decision is theirs. Waits two minutes; then keep working, and the answer arrives as a message. If they dismiss it or leave a question unanswered, use your best judgment.",
        input: questionParameters,
      },
    ],
  },
  async tool({ chat, run, input }, { server, signal }) {
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- The server validated it.
    const items = (input as QuestionInput).questions;

    if (
      items.some(
        (item) =>
          new Set(item.options.map((option) => option.label.trim())).size !== item.options.length,
      )
    ) {
      throw new Error(
        `The input doesn't fit ${QUESTION_TOOL}. Question option labels must be distinct.`,
      );
    }
    const questions = items.map((item): ActivityQuestion => ({
      header: item.header,
      question: item.question,
      ...(item.options.length === 0
        ? {}
        : {
            options: item.options.map((option) => ({
              label: option.label.trim(),
              ...(option.description === "" ? {} : { description: option.description }),
            })),
          }),
      ...(item.multiple === true ? { multiple: true } : {}),
    }));

    const id = `${run}/question_${randomUUIDv7()}`;
    const held = server
      .watch(
        "activity.notify",
        {
          id,
          app: "agent",
          state: "blocked",
          kind: "question",
          title: items
            .map((item) => item.header)
            .join(", ")
            .slice(0, 120),
          chat,
          run,
          questions,
        },
        { signal },
      )
      [Symbol.asyncIterator]();
    const waiting = new AbortController();

    try {
      const acted = held.next();
      const timedOut = await Promise.race([
        acted.then(() => false),
        delay(options.wait ?? WAIT_MS, true, {
          signal: AbortSignal.any([signal, waiting.signal]),
        }).catch(() => false),
      ]);
      const leftToServer =
        timedOut &&
        (await server.call("activity.leave", { id }).then(
          () => true,
          () => false,
        ));
      if (leftToServer) return { output: LATE };
      const next = await acted;
      if (next.done !== true) return { output: reply(items, next.value) };
    } finally {
      waiting.abort();
      await held.return?.();
    }
    if (signal.aborted) return { output: "Stopped before the user answered.", outcome: "stopped" };
    return {
      output: "The question was withdrawn before the user answered.",
      outcome: "error",
    };
  },
});

export default questionExtension();
