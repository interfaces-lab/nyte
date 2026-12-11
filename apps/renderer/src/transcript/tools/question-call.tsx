import { create, props } from "@stylexjs/stylex";
import { Fragment } from "react";
import type { ReactElement } from "react";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { entrySpokenText, jsonObject } from "../presentation.ts";
import type { ToolClass } from "../presentation.ts";
import type { StepToolData } from "../step-entries.ts";
import { ToolLineView } from "./tool-line.tsx";

const styles = create({
  card: {
    display: "flex",
    flexDirection: "column",
    gap: space.s3,
    minWidth: 0,
    marginBlock: space.s0_5,
    paddingBlockStart: space.s3,
    paddingBlockEnd: space.s2_5,
    paddingInline: space.s3,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: role.strokeQuaternary,
    borderRadius: radius.control,
    backgroundColor: role.bgBase,
    userSelect: "text",
  },
  divider: { height: 1, flexShrink: 0, backgroundColor: role.strokeQuaternary },
  pair: { display: "flex", flexDirection: "column", gap: space.s1, minWidth: 0, margin: 0 },
  question: {
    margin: 0,
    color: role.contentSecondary,
    fontWeight: type.weightMedium,
    overflowWrap: "anywhere",
  },
  answer: {
    display: "-webkit-box",
    margin: 0,
    WebkitLineClamp: 3,
    WebkitBoxOrient: "vertical",
    overflow: "hidden",
    color: role.contentPrimary,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
  missing: { margin: 0, color: role.contentSecondary, fontStyle: "italic" },
  note: { color: role.contentTertiary },
});

interface ParsedQuestion {
  readonly question: string;
}

type QuestionPhase =
  | { readonly kind: "asking" }
  | { readonly kind: "skipped" }
  | { readonly kind: "answered"; readonly answers: readonly (readonly string[])[] };

function parseQuestions(tool: StepToolData): readonly ParsedQuestion[] {
  const input = tool.input;

  if (input === undefined) return [];

  if (Array.isArray(input["questions"])) {
    return input["questions"].flatMap((item) =>
      jsonObject(item) && typeof item["question"] === "string"
        ? [{ question: item["question"] }]
        : [],
    );
  }

  if (typeof input["question"] === "string" && input["question"] !== "") {
    return [{ question: input["question"] }];
  }

  return [];
}

function parsePhase(tool: StepToolData, count: number): QuestionPhase {
  if (tool.status.tense === "running") return { kind: "asking" };
  const raw = (entrySpokenText(tool.resultEntry) || tool.step.text || "").trim();

  if (raw === "" || raw.toLowerCase() === "skipped" || raw.toLowerCase() === "dismissed") {
    return { kind: "skipped" };
  }

  try {
    const parsed: unknown = JSON.parse(raw);

    if (jsonObject(parsed) && Array.isArray(parsed["answers"])) {
      const answers = parsed["answers"].map((entry) =>
        Array.isArray(entry)
          ? entry.map((v) => String(v))
          : typeof entry === "string"
            ? [entry]
            : [],
      );

      return { kind: "answered", answers };
    }
  } catch {
  }

  return {
    kind: "answered",
    answers: Array.from({ length: count }, (_, index) => (index === 0 ? [raw] : [])),
  };
}

function missingAnswer(phase: QuestionPhase, ended: boolean): string {
  switch (phase.kind) {
    case "asking":
      return ended ? "Not answered" : "Waiting for your answer";
    case "answered":
      return "Unanswered";
    case "skipped":
      return "Skipped";
  }
}

export function QuestionCallView({
  tool,
  toolClass,
  cwd,
}: {
  readonly tool: StepToolData;
  readonly toolClass: Extract<ToolClass, { readonly kind: "custom" }>;
  readonly cwd: string | undefined;
}): ReactElement {
  const questions = parseQuestions(tool);

  if (questions.length === 0) {
    return <ToolLineView tool={tool} toolClass={toolClass} cwd={cwd} />;
  }

  const phase = parsePhase(tool, questions.length);
  const ended = tool.status.tone === "failure" || tool.status.tone === "stopped";

  return (
    <div role="group" aria-label="Questions" {...props(text.base, styles.card)}>
      {questions.map((item, index) => {
        const answer = phase.kind === "answered" ? (phase.answers[index] ?? []) : [];

        return (
          <Fragment key={index}>
            {index > 0 && <div role="separator" {...props(styles.divider)} />}
            <dl {...props(styles.pair)}>
              <dt {...props(styles.question)}>{item.question}</dt>
              {answer.length > 0 ? (
                <dd {...props(styles.answer)}>{answer.join(", ")}</dd>
              ) : (
                <dd {...props(styles.missing)}>{missingAnswer(phase, ended)}</dd>
              )}
            </dl>
          </Fragment>
        );
      })}
    </div>
  );
}
