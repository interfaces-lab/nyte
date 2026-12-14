import { toolStatus } from "./tool-words.ts";
import type { ToolMessage } from "./tool-words.ts";
import type { ToolPartState } from "./work-to-messages.ts";

/** The tool that asks the owner questions. Its call shows as a record of them, outside step groups. */
export const QUESTION_TOOL = "question";

/** The tool that asks the owner for an API key, token or password. */
export const SECRET_TOOL = "request_secret";

/** One question a {@linkcode QUESTION_TOOL} call asked. */
export interface AskedQuestion {
  readonly header: string;
  readonly question: string;
}

/** The questions a call's input holds, or `null` when the input isn't the question tool's. */
export function askedQuestions(args: ToolPartState["args"]): readonly AskedQuestion[] | null {
  const questions = args?.["questions"];

  if (
    !Array.isArray(questions) ||
    questions.length === 0 ||
    !questions.every(
      (item: unknown): item is AskedQuestion =>
        typeof item === "object" &&
        item !== null &&
        "header" in item &&
        typeof item.header === "string" &&
        "question" in item &&
        typeof item.question === "string",
    )
  ) {
    return null;
  }

  return questions.map(({ header, question }) => ({ header, question }));
}

/** What a question reads in place of an answer it never got. */
export type MissingAnswer = "Not answered" | "Unanswered" | "Skipped";

/** What the owner answered a call's questions; see {@linkcode questionAnswers}. */
export interface RecordedAnswers {
  /** Each question's answers on one line, `undefined` where it has none. */
  readonly answers: readonly (string | undefined)[];
  readonly missing: MissingAnswer;
}

/**
 * Reads the answers out of what the question tool told the model: one `question: answers` line
 * per question, in order. When the owner dismissed the questions they read as skipped, and when
 * the call ended any other way (the agent went on without waiting, or the run stopped) as not
 * answered.
 */
export function questionAnswers(
  questions: readonly AskedQuestion[],
  output: string,
): RecordedAnswers {
  const answers: (string | undefined)[] = [];
  let rest = output;

  for (const [index, asked] of questions.entries()) {
    const lead = `${asked.question}: `;
    const next = questions[index + 1];
    const end = next === undefined ? rest.length : rest.indexOf(`\n${next.question}: `);

    if (!rest.startsWith(lead) || end < lead.length) {
      return {
        answers: questions.map(() => undefined),
        missing: output.startsWith("The user did not answer.") ? "Skipped" : "Not answered",
      };
    }

    const answer = rest.slice(lead.length, end);
    answers.push(answer === "Unanswered" ? undefined : answer);
    rest = rest.slice(end + 1);
  }

  return { answers, missing: "Unanswered" };
}

/** A {@linkcode SECRET_TOOL} call as its line reads; see {@linkcode secretRequest}. */
export interface SecretRequest {
  readonly verb: "Waiting for" | "Got" | "Asked for";
  readonly label: string;
  /** The name the secret is saved under, once the owner gave it. */
  readonly name: string | undefined;
  /** The owner declined, which the line says in place of a failure. */
  readonly dismissed: boolean;
}

/** Reads a secret request: what it asked for, and whether the owner gave it or declined. */
export function secretRequest(message: Pick<ToolMessage, "state" | "status">): SecretRequest {
  const { state } = message;
  const status = toolStatus(message);
  const label = state.args?.["label"];
  const name = state.args?.["name"];
  const saved = typeof name === "string" ? name : undefined;

  return {
    verb:
      status.tense === "running" ? "Waiting for" : status.tense === "past" ? "Got" : "Asked for",
    label: typeof label === "string" ? label : (saved ?? ""),
    name: status.tense === "past" ? saved : undefined,
    dismissed:
      state.phase === "settled" &&
      state.outcome.kind === "failed" &&
      state.outcome.message.startsWith("The owner declined"),
  };
}
