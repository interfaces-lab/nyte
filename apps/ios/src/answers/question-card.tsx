import { useId } from "react";
import { css, html } from "react-strict-dom";
import type { QuestionDock } from "@nyte-ai/sdk/react";
import { Button } from "../ui/button.tsx";
import { questionProgress, space, tokens } from "../ui/theme.ts";
import { AskCard, AskNote, askStyles } from "./ask-card.tsx";
import { answerFelt } from "./chat-asks.tsx";
import { QuestionChoices } from "./question-choices.tsx";
import { QuestionTitle } from "./question-title.tsx";
import { Text } from "@nyte-ai/ui/text";

/** One question of an open ask: its topic and progress, title, choices with a typed answer, and the step buttons. */
export function QuestionCard({
  dock,
  origin,
  away,
}: {
  dock: QuestionDock;
  origin: string | undefined;
  away: string | undefined;
}) {
  const titleId = useId();
  const field = dock.field;
  const blocked = dock.pending || dock.settled || away !== undefined;
  const steps = dock.total;

  return (
    <AskCard labelledBy={titleId}>
      <html.div style={askStyles.heading}>
        <html.div style={styles.topic}>
          <Text size="base" tone="secondary" tabular style={styles.header}>
            {origin === undefined ? field.header : `${origin} asks`}
          </Text>
          {steps > 1 ? (
            <>
              <Text
                size="base"
                tone="tertiary"
                tabular
                aria-label={`Question ${String(dock.current + 1)} of ${String(steps)}`}
              >
                {`${String(dock.current + 1)} of ${String(steps)}`}
              </Text>
              <html.div aria-hidden style={styles.progress}>
                {dock.answered.map((answered, question) => (
                  <html.div
                    // oxlint-disable-next-line react/no-array-index-key -- an ask's questions are fixed, and each segment is the question at its place
                    key={question}
                    style={[
                      styles.segment,
                      question === dock.current
                        ? segmentTones.current
                        : answered
                          ? segmentTones.answered
                          : segmentTones.rest,
                    ]}
                  />
                ))}
              </html.div>
            </>
          ) : null}
        </html.div>
        <QuestionTitle key={dock.current} id={titleId} text={field.question} />
        {field.multiple ? (
          <Text size="base" tone="secondary" tabular style={askStyles.flush}>
            Choose any that apply.
          </Text>
        ) : null}
        {dock.record.late === true ? (
          <Text size="base" tone="secondary" tabular style={askStyles.flush}>
            This chat kept going. You can still answer.
          </Text>
        ) : null}
      </html.div>
      <QuestionChoices dock={dock} labelledBy={titleId} blocked={blocked} />
      <html.div style={askStyles.actions}>
        {dock.leave === "none" ? null : (
          <html.div style={askStyles.plain}>
            <Button
              variant="ghost"
              size="md"
              disabled={blocked}
              onClick={() =>
                answerFelt(dock.leave === "dismiss" ? dock.dismiss() : dock.sendAnswered())
              }
            >
              {dock.leave === "dismiss" ? "Dismiss" : "Send Answered"}
            </Button>
          </html.div>
        )}
        <html.div style={askStyles.spacer} />
        {dock.current === 0 ? null : (
          <Button
            variant="outline"
            well="card"
            disabled={blocked}
            onClick={() => dock.jump(dock.current - 1)}
          >
            Back
          </Button>
        )}
        <Button
          variant="solid"
          size="md"
          loading={dock.pending}
          disabled={(blocked && !dock.pending) || dock.sendWaits !== undefined}
          onClick={() => answerFelt(dock.advance())}
        >
          {dock.last ? "Send Answer" : "Next"}
        </Button>
      </html.div>
      {dock.settled ? (
        <Text size="base" tone="secondary" tabular role="status" style={askStyles.flush}>
          Answers sent.
        </Text>
      ) : (
        <AskNote
          error={dock.error}
          away={dock.pending ? undefined : (away ?? dock.sendWaits)}
          done={false}
        />
      )}
    </AskCard>
  );
}

const styles = css.create({
  topic: { display: "flex", flexDirection: "row", alignItems: "center", gap: space.control },
  header: { flexGrow: 1, flexShrink: 1, minWidth: 0, fontWeight: 500 },
  progress: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: questionProgress.gap,
  },
  segment: {
    width: questionProgress.segment,
    height: questionProgress.thickness,
    borderRadius: questionProgress.thickness / 2,
  },
});

const segmentTones = css.create({
  answered: { backgroundColor: tokens.tertiaryLabel },
  current: { backgroundColor: tokens.label },
  rest: { backgroundColor: tokens.divider },
});
