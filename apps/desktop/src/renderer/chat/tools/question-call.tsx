import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { askedQuestions, questionAnswers, toolFacts } from "@nyte-ai/sdk/view";
import type { ToolClass, ToolPart } from "@nyte-ai/sdk/view";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { ToolMark } from "./tool-card.tsx";
import { toolCardStyles } from "./tool-card.stylex.ts";
import { ToolLineView, ToolOutcome } from "./tool-line.tsx";
import { useFullInput } from "./use-full-input.ts";
import { useFullResult } from "./use-full-result.ts";

const styles = create({
  card: {
    display: "flex",
    flexDirection: "column",
    gap: space.s3,
    minWidth: 0,
    marginBlock: space.s0_5,
    padding: space.s3,
    borderRadius: radius.control,
    backgroundColor: role.bgBase,
    userSelect: "text",
  },
  pair: {
    display: "flex",
    flexDirection: "column",
    gap: space.s1,
    minWidth: 0,
    margin: 0,
    paddingBlockStart: { default: space.s3, ":first-child": 0 },
  },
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
});

const NEEDS_INPUT = { tense: "running", tone: "attention", word: "Needs input" } as const;

/**
 * A question the agent asked: one line while the docked card asks it, then the record of what was
 * asked and answered.
 */
export function QuestionCallView({
  call,
  toolClass,
  cwd,
}: {
  readonly call: ToolPart;
  readonly toolClass: Extract<ToolClass, { readonly kind: "custom" }>;
  readonly cwd: string | undefined;
}): ReactElement {
  const asked = askedQuestions(useFullInput(call, true));
  const { running, output } = toolFacts(useFullResult(call, true));

  if (asked === null) return <ToolLineView call={call} toolClass={toolClass} cwd={cwd} />;

  if (running) {
    return (
      <div {...props(toolCardStyles.line)}>
        <ToolMark icon="bubble-question" />
        <span {...props(toolCardStyles.verb)}>Asked</span>
        <span {...props(toolCardStyles.subject)}>
          {asked.map((item) => item.header).join(", ")}
        </span>
        <ToolOutcome status={NEEDS_INPUT} />
      </div>
    );
  }

  const { answers, missing } = questionAnswers(asked, output);

  return (
    <div role="group" aria-label="Questions" {...props(text.base, styles.card, hairline.ring)}>
      {asked.map((item, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- the questions of one call are fixed, and paired with its answers by place
        <dl key={index} {...props(styles.pair, hairline.blockStartBetween)}>
          <dt {...props(styles.question)}>{item.question}</dt>
          {answers[index] === undefined ? (
            <dd {...props(styles.missing)}>{missing}</dd>
          ) : (
            <dd {...props(styles.answer)}>{answers[index]}</dd>
          )}
        </dl>
      ))}
    </div>
  );
}
