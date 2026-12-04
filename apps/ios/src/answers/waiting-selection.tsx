import type { QuestionAnswers } from "@nyte-ai/plugin/question/schema";
import type { ActOutcome } from "@nyte-ai/sdk";
import { useId, useRef, useState } from "react";
import type { ReactElement } from "react";
import { TextInput } from "react-native";
import { css, html } from "react-strict-dom";
import { SymbolView } from "expo-symbols";
import type { OpenQuestion } from "../chat/view-helpers.ts";
import { Button } from "../ui/button.tsx";
import { haptic } from "../ui/haptics.ts";
import { Gutter } from "../ui/layout.tsx";
import {
  cardParts,
  glyphs,
  layout,
  radii,
  space,
  states,
  textStyles,
  textTones,
  tokens,
  typeScale,
  useTheme,
} from "../ui/theme.ts";

interface WaitingSelectionProps {
  question: OpenQuestion;
  origin?: string;
  onReply: (answers: QuestionAnswers) => Promise<ActOutcome<unknown> | undefined>;
}

type AnswerState =
  | { kind: "editing" | "sending" | "sent" | "closed" }
  | { kind: "failed"; message: string };

interface QuestionDraft {
  choices: QuestionAnswers[number];
  custom: string;
}

export function WaitingSelection({
  question,
  origin,
  onReply,
}: WaitingSelectionProps): ReactElement {
  return (
    <SelectionForm key={question.part} question={question} origin={origin} onReply={onReply} />
  );
}

function SelectionForm({ question, origin, onReply }: WaitingSelectionProps): ReactElement {
  const theme = useTheme();
  const titleId = useId();
  const [index, setIndex] = useState(0);

  const [drafts, setDrafts] = useState<QuestionDraft[]>(() =>
    question.questions.map(() => ({ choices: [], custom: "" })),
  );

  const [answerState, setAnswerState] = useState<AnswerState>({ kind: "editing" });
  const sending = useRef(false);

  const blocked =
    answerState.kind === "sending" || answerState.kind === "sent" || answerState.kind === "closed";

  const item = question.questions[index];
  const draft = drafts[index];
  const steps = question.questions.length;
  const last = index === steps - 1;

  const submit = async (): Promise<void> => {
    if (blocked || sending.current) return;
    sending.current = true;
    setAnswerState({ kind: "sending" });

    const answers = drafts.map((current, position) => {
      const custom = current.custom.trim();

      if (custom === "" || current.choices.includes(custom)) return current.choices;

      return question.questions[position].multiple ? [...current.choices, custom] : [custom];
    });

    try {
      const outcome = await onReply(answers);

      if (outcome === undefined) {
        haptic("error");
        setAnswerState({ kind: "failed", message: "Couldn't send your answers. Try again." });
      } else {
        switch (outcome.kind) {
          case "ok":
            haptic("success");
            setAnswerState({ kind: "sent" });
            break;
          case "rejected":
            haptic("error");
            setAnswerState({ kind: "failed", message: outcome.reason });
            break;
          case "failed":
            haptic("error");
            setAnswerState({ kind: "failed", message: outcome.message });
            break;
          case "no-owner":
            haptic("error");
            setAnswerState({
              kind: "failed",
              message: "Your Mac can't accept these answers right now. Try again.",
            });
            break;
          case "unknown-action":
            haptic("error");
            setAnswerState({
              kind: "failed",
              message:
                "Your Mac doesn't support answering this question. Update Nyte, then try again.",
            });
            break;
          case "closed":
            setAnswerState({ kind: "closed" });
            break;
          default: {
            const exhaustive: never = outcome;

            return exhaustive;
          }
        }
      }
    } catch {
      haptic("error");
      setAnswerState({ kind: "failed", message: "Couldn't send your answers. Try again." });
    }

    sending.current = false;
  };

  const advance = () => {
    if (blocked) return;

    if (last) {
      void submit();

      return;
    }

    setIndex(index + 1);
  };

  return (
    <Gutter end="answer">
      <html.div aria-labelledby={titleId} style={styles.card}>
        <html.div style={styles.heading}>
          <html.div style={styles.asker}>
            <html.span style={[textStyles.meta, styles.grow]}>
              {origin === undefined ? item.header : `${origin} asks`}
            </html.span>
            {steps > 1 ? (
              <html.span style={textStyles.meta}>
                {index + 1} of {steps}
              </html.span>
            ) : null}
          </html.div>
          <html.h2 id={titleId} style={[textStyles.title, styles.flush]}>
            {item.question}
          </html.h2>
          {item.multiple ? (
            <html.p style={[textStyles.meta, styles.flush]}>Choose any that apply.</html.p>
          ) : null}
        </html.div>
        <html.div
          role={item.multiple ? "group" : "radiogroup"}
          aria-labelledby={titleId}
          aria-busy={answerState.kind === "sending"}
          style={styles.choices}
        >
          {item.options.map((option) => {
            const chosen = draft.choices.includes(option.label);

            return (
              <html.button
                key={option.label}
                role={item.multiple ? "checkbox" : "radio"}
                aria-label={option.label}
                aria-checked={chosen}
                disabled={blocked}
                onClick={() => {
                  if (blocked) return;

                  setDrafts((current) =>
                    current.map((value, position) => {
                      if (position !== index) return value;

                      if (!item.multiple) return { choices: [option.label], custom: "" };

                      return {
                        ...value,
                        choices: value.choices.includes(option.label)
                          ? value.choices.filter((choice) => choice !== option.label)
                          : [...value.choices, option.label],
                      };
                    }),
                  );
                }}
                style={[styles.choice, chosen && styles.chosen, blocked && styles.disabled]}
              >
                <html.div style={styles.choiceText}>
                  <html.span style={textStyles.content}>{option.label}</html.span>
                  {option.description === "" ? null : (
                    <html.span style={textStyles.meta}>{option.description}</html.span>
                  )}
                </html.div>
                {chosen ? (
                  <SymbolView
                    name="checkmark.circle.fill"
                    size={glyphs.status}
                    tintColor={theme.strongAction}
                  />
                ) : null}
              </html.button>
            );
          })}
          <TextInput
            accessibilityLabel={`Type your own answer for ${item.header}`}
            placeholder="Type your own answer"
            placeholderTextColor={theme.secondaryLabel}
            selectionColor={theme.link}
            value={draft.custom}
            editable={!blocked}
            onChangeText={(custom) => {
              setDrafts((current) =>
                current.map((value, position) =>
                  position === index
                    ? {
                        choices: !item.multiple && custom.trim() !== "" ? [] : value.choices,
                        custom,
                      }
                    : value,
                ),
              );
            }}
            returnKeyType={last ? "send" : "next"}
            onSubmitEditing={advance}
            style={{
              ...typeScale.content,
              fontWeight: "400",
              color: theme.label,
              backgroundColor: theme.groupedCard,
              minHeight: layout.target,
              paddingVertical: cardParts.insetBlock,
              paddingHorizontal: cardParts.optionInline,
              borderRadius: cardParts.optionRadius,
              borderCurve: "continuous",
            }}
          />
        </html.div>
        <html.div style={styles.actions}>
          {index === 0 ? null : (
            <Button
              label="Back"
              variant="secondary"
              size="card"
              fit
              disabled={blocked}
              onPress={() => setIndex(index - 1)}
            />
          )}
          <Button
            label={
              answerState.kind === "sending" ? "Sending answers…" : last ? "Submit Answer" : "Next"
            }
            size="card"
            fit
            busy={answerState.kind === "sending"}
            disabled={blocked && answerState.kind !== "sending"}
            onPress={advance}
          />
        </html.div>
        {answerState.kind === "sent" ? (
          <html.p role="status" style={[textStyles.meta, styles.flush]}>
            Answers sent.
          </html.p>
        ) : answerState.kind === "closed" ? (
          <html.p role="status" style={[textStyles.meta, styles.flush]}>
            These questions are no longer waiting.
          </html.p>
        ) : answerState.kind === "failed" ? (
          <html.p role="alert" style={[textStyles.meta, textTones.error, styles.flush]}>
            {answerState.message}
          </html.p>
        ) : null}
      </html.div>
    </Gutter>
  );
}

const styles = css.create({
  card: {
    display: "flex",
    flexDirection: "column",
    gap: space.slot,
    padding: space.gutter,
    borderRadius: radii.bubble,
    borderCurve: "continuous",
    backgroundColor: tokens.opaqueCard,
  },
  heading: { display: "flex", flexDirection: "column", gap: cardParts.headerGap },
  asker: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: layout.controlGap,
  },
  grow: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  flush: { margin: 0 },
  choices: { display: "flex", flexDirection: "column", gap: space.control },
  choice: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.slot,
    minHeight: layout.target,
    paddingBlock: cardParts.insetBlock - cardParts.selectedRing,
    paddingInline: cardParts.optionInline - cardParts.selectedRing,
    borderWidth: cardParts.selectedRing,
    borderStyle: "solid",
    borderColor: "transparent",
    borderRadius: cardParts.optionRadius,
    borderCurve: "continuous",
    backgroundColor: tokens.groupedCard,
    opacity: { default: 1, ":active": states.pressedOpacity },
  },
  chosen: { borderColor: tokens.strongAction },
  choiceText: {
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
  },
  actions: {
    display: "flex",
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: layout.controlGap,
  },
  disabled: { opacity: states.disabledOpacity },
});
