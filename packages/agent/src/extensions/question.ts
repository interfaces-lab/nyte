import { randomUUIDv7 } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { ActivityAct, ActivityQuestion, ApiJSONObject, Extension } from "@nyte-ai/sdk/server";

export const QUESTION_TOOL = "question";

const MAX_ITEMS = 32;

const WAIT_MS = 120_000;

const nonBlank = { type: "string", minLength: 1, pattern: String.raw`\S` };

export const questionParameters = {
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
};

interface QuestionInfo {
  readonly question: string;
  readonly header: string;
  readonly options: readonly { readonly label: string; readonly description: string }[];
  readonly multiple: boolean;
}

const holdsFields = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function parseQuestionInput(input: ApiJSONObject): readonly QuestionInfo[] {
  const fail = (why = "") => new Error(`The input doesn't fit ${QUESTION_TOOL}.${why}`);
  const text = (value: unknown): value is string => typeof value === "string" && /\S/u.test(value);
  const { questions } = input;
  if (Object.keys(input).some((k) => k !== "questions")) throw fail();
  if (!Array.isArray(questions) || questions.length === 0 || questions.length > MAX_ITEMS) {
    throw fail();
  }
  return questions.map((item: unknown): QuestionInfo => {
    if (!holdsFields(item)) throw fail();
    const { question, header, options, multiple } = item;
    if (!text(question) || !text(header) || header.length > 30) throw fail();
    if (multiple !== undefined && typeof multiple !== "boolean") throw fail();
    if (!Array.isArray(options) || options.length > MAX_ITEMS) throw fail();
    const parsed = options.map((option: unknown) => {
      if (!holdsFields(option)) throw fail();
      const { label, description } = option;
      if (!text(label) || typeof description !== "string") throw fail();
      return { label, description };
    });
    if (new Set(parsed.map((option) => option.label.trim())).size !== parsed.length) {
      throw fail(" Question option labels must be distinct.");
    }
    return { question, header, options: parsed, multiple: multiple === true };
  });
}

function normalizeAnswers(
  items: readonly QuestionInfo[],
  supplied: readonly (readonly string[])[],
): string[][] {
  return items.map((item, index) => {
    const selected = (supplied[index] ?? []).map((answer) => answer.trim()).filter(Boolean);
    const unique = [...new Set(selected)];

    return item.multiple ? unique.toSorted() : unique.slice(0, 1);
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
  /** How long a question waits for its answer before the agent goes on, in ms; read per call. */
  readonly wait?: number;
}

/**
 * The question tool: it reports one blocked `question` activity record holding every question,
 * which clients draw as a question card, and waits up to two minutes for the owner's act on it.
 * Answers come back to the model one line per question; a dismissal tells it to carry on. When
 * the wait runs out, `activity.leave` hands the record to the server, which keeps it open as a
 * late question and sends a later answer to the chat as a message, so the answer arrives even if
 * this worker has restarted. Stopping the run while it waits cancels the call, which withdraws
 * the record.
 */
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
        description:
          "Ask the user questions with choices and wait up to two minutes for the answers. Use it when a decision is theirs to make. If they don't answer in time, keep working; the answer arrives later as a message. If they dismiss it, keep working with your best judgment.",
        input: questionParameters,
      },
    ],
  },
  async tool({ chat, run, input }, { server, signal }) {
    const items = parseQuestionInput(input);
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
      ...(item.multiple ? { multiple: true } : {}),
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
