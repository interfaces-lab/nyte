import { toolStatus } from "./tool-words.ts";
import type { ToolPart, TurnPart } from "./step-parts.ts";

export const QUESTION_TOOL = "question";

export const SECRET_TOOL = "request_secret";

/** Returns a Nyte or native question call without implying it still needs an answer. */
export function questionCall(part: TurnPart | undefined): ToolPart | undefined {
  if (part?.kind !== "tool") return undefined;
  switch (part.name) {
    case QUESTION_TOOL:
    case "ask_question":
    case "AskUserQuestion":
      return part;
    default:
      return undefined;
  }
}

/** Reads the first question from saved tool input, including native calls without headers. */
export function firstQuestionText(args: ToolPart["args"]): string | undefined {
  const questions = args?.["questions"];
  const first: unknown = Array.isArray(questions) ? questions[0] : undefined;
  if (typeof first !== "object" || first === null || !("question" in first)) return undefined;
  return typeof first.question === "string" ? first.question.trim() || undefined : undefined;
}

export interface AskedQuestion {
  readonly header: string;
  readonly question: string;
}

export function askedQuestions(args: ToolPart["args"]): readonly AskedQuestion[] | null {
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

export type MissingAnswer = "Not answered" | "Unanswered" | "Skipped";

export interface RecordedAnswers {
  readonly answers: readonly (string | undefined)[];
  readonly missing: MissingAnswer;
}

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

export interface SecretRequest {
  readonly verb: "Waiting for" | "Got" | "Asked for";
  readonly label: string;
  readonly name: string | undefined;
  readonly dismissed: boolean;
}

export function secretRequest(call: Pick<ToolPart, "args" | "phase" | "output">): SecretRequest {
  const status = toolStatus(call);
  const label = call.args?.["label"];
  const name = call.args?.["name"];
  const saved = typeof name === "string" ? name : undefined;

  return {
    verb:
      status.tense === "running" ? "Waiting for" : status.tense === "past" ? "Got" : "Asked for",
    label: typeof label === "string" ? label : (saved ?? ""),
    name: status.tense === "past" ? saved : undefined,
    dismissed: call.phase === "failed" && call.output.startsWith("The owner declined"),
  };
}
