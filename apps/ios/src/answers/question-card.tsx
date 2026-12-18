import { useId } from "react";
import { css, html } from "react-strict-dom";
import type { QuestionDock } from "@nyte-ai/sdk/react";
import { Button } from "../ui/button.tsx";
import { space, textStyles } from "../ui/theme.ts";
import { AskCard, AskNote, askStyles } from "./ask-card.tsx";
import { answerFelt } from "./chat-asks.tsx";
import { OwnAnswerField, QuestionChoices } from "./question-choices.tsx";
import { Text } from "@nyte-ai/ui/text";

/**
 * The questions an agent waits on, one step at a time: pick options, or type an answer in the
 * chat's composer, then Send Answer, or Dismiss them. Where no composer shows, as in a subagent's
 * chat, the card takes the typed answer itself. The caller keys it by record.
 */
export function QuestionCard({
  dock,
  origin,
  typedInCard,
  away,
}: {
  dock: QuestionDock;
  /** The subagent that asks, or undefined for this chat's own question. */
  origin: string | undefined;
  /** Whether the owner types their own answer here instead of in the composer. */
  typedInCard: boolean;
  /** Why the server can't take answers now. */
  away: string | undefined;
}) {
  const titleId = useId();
  const field = dock.field;
  const blocked = dock.pending || dock.settled || away !== undefined;
  const steps = dock.total;

  return (
    <AskCard labelledBy={titleId}>
      <html.div style={askStyles.heading}>
        <html.div style={styles.asker}>
          <Text size="base" tone="secondary" tabular style={styles.header}>
            {origin === undefined ? field.header : `${origin} asks`}
          </Text>
          {steps > 1 ? (
            <Text size="base" tone="tertiary" tabular>
              {`${String(dock.current + 1)} of ${String(steps)}`}
            </Text>
          ) : null}
        </html.div>
        <html.h2 id={titleId} style={[textStyles.title, askStyles.flush]}>
          {field.question}
        </html.h2>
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
      {typedInCard && dock.ownWords ? (
        <OwnAnswerField dock={dock} blocked={blocked} onSubmit={() => answerFelt(dock.advance())} />
      ) : null}
      <html.div style={askStyles.actions}>
        <Button
          variant="ghost"
          size="md"
          disabled={blocked}
          onClick={() => answerFelt(dock.dismiss())}
        >
          Dismiss
        </Button>
        <html.div style={askStyles.spacer} />
        {dock.current === 0 ? null : (
          <Button
            variant="outline"
            size="md"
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
  asker: { display: "flex", flexDirection: "row", alignItems: "center", gap: space.control },
  header: { flexGrow: 1, flexShrink: 1, minWidth: 0, fontWeight: 500 },
});
