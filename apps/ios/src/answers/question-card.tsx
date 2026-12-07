import { useId, useRef, useState } from "react";
import { css, html } from "react-strict-dom";
import type { QuestionAnswers } from "@nyte-ai/plugin/question/schema";
import type { ActOutcome } from "@nyte-ai/sdk";
import { Button } from "../ui/button.tsx";
import { haptic } from "../ui/haptics.ts";
import { Inset } from "../ui/layout.tsx";
import { cards, radii, sizes, space, textStyles, textTones, tokens } from "../ui/theme.ts";
import { answeredState } from "./answer-outcome.ts";
import { QuestionChoices } from "./question-choices.tsx";
import type { Draft } from "./question-choices.tsx";
import type { AnswerState } from "./answer-outcome.ts";
import type { OpenQuestion } from "./open-question.ts";

/**
 * The questions an agent waits on, one step at a time: pick options or type an answer, then
 * Submit Answer. The caller keys it by question, so a new question starts a fresh card.
 */
export function QuestionCard({
  question,
  origin,
  onReply,
}: {
  question: OpenQuestion;
  /** The subagent that asks, or undefined for this chat's own question. */
  origin: string | undefined;
  onReply: (answers: QuestionAnswers) => Promise<ActOutcome<unknown> | undefined>;
}) {
  const titleId = useId();
  const [step, setStep] = useState(0);
  const [drafts, setDrafts] = useState<readonly Draft[]>(() =>
    question.questions.map(() => ({ choices: [], custom: "" })),
  );
  const [answer, setAnswer] = useState<AnswerState>({ kind: "editing" });
  const sending = useRef(false);
  const item = question.questions[step];
  const draft = drafts[step];
  const steps = question.questions.length;
  const last = step === steps - 1;
  const blocked = answer.kind === "sending" || answer.kind === "sent" || answer.kind === "closed";

  const editDraft = (next: Draft) => {
    setDrafts((current) => current.map((value, index) => (index === step ? next : value)));
  };

  const submit = async () => {
    if (blocked || sending.current) return;
    sending.current = true;
    setAnswer({ kind: "sending" });
    const outcome = await onReply(answersFrom(question, drafts)).catch(() => undefined);
    const next = answeredState(outcome);

    if (next.kind === "sent") haptic("success");

    if (next.kind === "failed") haptic("error");
    setAnswer(next);
    sending.current = false;
  };

  const advance = () => {
    if (blocked) return;

    if (last) {
      void submit();

      return;
    }

    setStep(step + 1);
  };

  return (
    <Inset>
      <html.div aria-labelledby={titleId} style={styles.card}>
        <html.div style={styles.heading}>
          <html.div style={styles.asker}>
            <html.span style={[textStyles.meta, styles.header]}>
              {origin === undefined ? item.header : `${origin} asks`}
            </html.span>
            {steps > 1 ? (
              <html.span
                style={[textStyles.meta, textTones.tertiaryLabel]}
              >{`${String(step + 1)} of ${String(steps)}`}</html.span>
            ) : null}
          </html.div>
          <html.h2 id={titleId} style={[textStyles.title, styles.flush]}>
            {item.question}
          </html.h2>
          {item.multiple ? (
            <html.p style={[textStyles.meta, styles.flush]}>Choose any that apply.</html.p>
          ) : null}
        </html.div>
        <QuestionChoices
          item={item}
          draft={draft}
          labelledBy={titleId}
          blocked={blocked}
          busy={answer.kind === "sending"}
          last={last}
          onChange={editDraft}
          onSubmit={advance}
        />
        <html.div style={styles.actions}>
          {step === 0 ? null : (
            <Button
              label="Back"
              variant="secondary"
              size="small"
              disabled={blocked}
              onPress={() => setStep(step - 1)}
            />
          )}
          <Button
            label={submitLabel(answer, last)}
            size="small"
            busy={answer.kind === "sending"}
            disabled={blocked && answer.kind !== "sending"}
            onPress={advance}
          />
        </html.div>
        <AnswerNote answer={answer} />
      </html.div>
    </Inset>
  );
}

function AnswerNote({ answer }: { answer: AnswerState }) {
  switch (answer.kind) {
    case "sent":
      return (
        <html.p role="status" style={[textStyles.meta, styles.flush]}>
          Answers sent.
        </html.p>
      );
    case "closed":
      return (
        <html.p role="status" style={[textStyles.meta, styles.flush]}>
          These questions are no longer waiting.
        </html.p>
      );
    case "failed":
      return (
        <html.p role="alert" style={[textStyles.meta, textTones.errorInk, styles.flush]}>
          {answer.message}
        </html.p>
      );
    default:
      return null;
  }
}

function submitLabel(answer: AnswerState, last: boolean): string {
  if (answer.kind === "sending") return "Sending answers…";

  return last ? "Submit Answer" : "Next";
}

function answersFrom(question: OpenQuestion, drafts: readonly Draft[]): QuestionAnswers {
  return drafts.map((draft, index) => {
    const custom = draft.custom.trim();

    if (custom === "" || draft.choices.includes(custom)) return draft.choices;

    return question.questions[index].multiple ? [...draft.choices, custom] : [custom];
  });
}

const styles = css.create({
  card: {
    display: "flex",
    flexDirection: "column",
    gap: space.control,
    padding: cards.questionInset,
    borderWidth: sizes.hairline,
    borderStyle: "solid",
    borderColor: tokens.divider,
    borderRadius: radii.group,
    borderCurve: "continuous",
    backgroundColor: tokens.buttonFill,
  },
  heading: { display: "flex", flexDirection: "column", gap: cards.headerGap },
  asker: { display: "flex", flexDirection: "row", alignItems: "center", gap: space.control },
  header: { flexGrow: 1, flexShrink: 1, minWidth: 0, fontWeight: 500 },
  flush: { margin: 0 },
  actions: {
    display: "flex",
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: space.control,
    paddingTop: cards.headerGap,
  },
});
