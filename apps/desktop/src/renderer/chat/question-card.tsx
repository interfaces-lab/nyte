import type { ActivityOption, ActivityRecord, Params } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Input } from "@nyte-ai/ui/input";
import {
  Questionnaire,
  QuestionnaireChoice,
  QuestionnaireChoiceDescription,
  QuestionnaireChoices,
  QuestionnaireDescription,
  QuestionnaireItem,
  QuestionnaireTitle,
} from "@nyte-ai/ui/questionnaire";
import { props } from "@stylexjs/stylex";
import { useId, useState } from "react";
import type { ReactElement } from "react";
import { TrayActions, TrayCard, TrayStatus, TraySurface } from "../shared/tray-surface.tsx";
import { questionCardStyles } from "./question-card.stylex.ts";

interface QuestionField {
  readonly header: string;
  readonly question: string;
  readonly options: readonly ActivityOption[];
  readonly multiple: boolean;
}

type FieldAnswerState =
  | { readonly kind: "single"; readonly selected: string | undefined; readonly text: string }
  | { readonly kind: "multiple"; readonly selected: readonly string[]; readonly text: string };

type SubmissionState =
  | { readonly kind: "idle" }
  | { readonly kind: "pending" }
  | { readonly kind: "sent" }
  | { readonly kind: "failed"; readonly message: string };

const DISMISS_ACTION_IDS = new Set(["dismiss", "skip", "cancel", "decline", "deny"]);

function collectFieldAnswers(state: FieldAnswerState): string[] {
  const trimmed = state.text.trim();
  if (state.kind === "multiple") {
    return [...new Set([...state.selected, ...(trimmed !== "" ? [trimmed] : [])])];
  }
  if (state.selected !== undefined) return [state.selected];
  return trimmed !== "" ? [trimmed] : [];
}

export interface QuestionCardProps {
  readonly record: ActivityRecord;
  readonly disabled?: boolean;
  readonly onAct: (params: Params<"activity.act">) => Promise<void>;
}

export function QuestionCard({
  record,
  disabled = false,
  onAct,
}: QuestionCardProps): ReactElement | null {
  const id = useId();
  const actions = record.actions ?? [];
  const typedQuestions = record.questions ?? [];
  const typedAnswers = typedQuestions.length > 0;
  const header = record.title?.trim() || "Question";
  const questions: readonly QuestionField[] = typedAnswers
    ? typedQuestions.map((field) => ({
        header: field.header ?? header,
        question: field.question,
        options: field.options ?? [],
        multiple: field.multiple === true,
      }))
    : [
        {
          header,
          question: record.msg?.trim() || header,
          options: actions.map((action) => ({ label: action.label })),
          multiple: false,
        },
      ];
  const [current, setCurrent] = useState(0);
  const [collapsed, setCollapsed] = useState(false);
  const [answers, setAnswers] = useState<readonly FieldAnswerState[]>(() =>
    questions.map((field): FieldAnswerState =>
      field.multiple
        ? { kind: "multiple", selected: [], text: "" }
        : { kind: "single", selected: undefined, text: "" },
    ),
  );
  const [submission, setSubmission] = useState<SubmissionState>({ kind: "idle" });

  const total = questions.length;
  const field = questions[current];
  const answerState = answers[current];

  if (field === undefined || answerState === undefined) return null;

  const last = current === total - 1;
  const blocked = disabled || submission.kind === "pending" || submission.kind === "sent";
  const fieldName = `${record.id}:${String(current)}`;
  const noOptions = field.options.length === 0;
  const showFreeText = typedAnswers || noOptions;

  const updateCurrentField = (next: FieldAnswerState): void => {
    setAnswers((prev) => prev.map((entry, index) => (index === current ? next : entry)));
  };

  const handleSelectOption = (label: string): void => {
    if (answerState.kind === "multiple") {
      const exists = answerState.selected.includes(label);
      const selected = exists
        ? answerState.selected.filter((item) => item !== label)
        : [...answerState.selected, label];
      updateCurrentField({ kind: "multiple", selected, text: answerState.text });
      return;
    }
    updateCurrentField({ kind: "single", selected: label, text: "" });
  };

  const handleTextChange = (nextText: string): void => {
    if (answerState.kind === "multiple") {
      updateCurrentField({ kind: "multiple", selected: answerState.selected, text: nextText });
      return;
    }
    updateCurrentField({
      kind: "single",
      selected: nextText.trim() === "" ? answerState.selected : undefined,
      text: nextText,
    });
  };

  const handleDismiss = async (): Promise<void> => {
    setSubmission({ kind: "pending" });
    const dismissAction = actions.find((action) => DISMISS_ACTION_IDS.has(action.id.toLowerCase()));
    const params: Params<"activity.act"> =
      dismissAction !== undefined
        ? { id: record.id, action: dismissAction.id }
        : { id: record.id, dismiss: true };

    try {
      await onAct(params);
      setSubmission({ kind: "sent" });
    } catch (cause: unknown) {
      setSubmission({
        kind: "failed",
        message: cause instanceof Error ? cause.message : "Couldn't dismiss question.",
      });
    }
  };

  const handleAdvance = async (): Promise<void> => {
    if (!last) {
      setCurrent(current + 1);
      return;
    }

    const collected = answers.map(collectFieldAnswers);
    setSubmission({ kind: "pending" });

    let params: Params<"activity.act">;
    if (typedAnswers) {
      params = { id: record.id, answers: collected };
    } else {
      const chosen = collected[0]?.[0] ?? "";
      const matchedAction = actions.find((action) => action.label === chosen);
      params =
        matchedAction === undefined
          ? { id: record.id, text: chosen }
          : { id: record.id, action: matchedAction.id };
    }

    try {
      await onAct(params);
      setSubmission({ kind: "sent" });
    } catch (cause: unknown) {
      setSubmission({
        kind: "failed",
        message: cause instanceof Error ? cause.message : "Couldn't send answers.",
      });
    }
  };

  const answeredFlags = answers.map((entry) => collectFieldAnswers(entry).length > 0);

  return (
    <TraySurface label="Questions">
      <TrayCard
        data-part="ask/question"
        data-testid="activity-card"
        data-record-id={record.id}
        onKeyDown={(event) => {
          if (event.defaultPrevented || blocked || event.repeat || event.nativeEvent.isComposing) {
            return;
          }
          if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key === "Enter") {
            event.preventDefault();
            void handleAdvance();
          } else if (event.key === "Escape") {
            event.preventDefault();
            void handleDismiss();
          }
        }}
      >
        <Questionnaire
          key={fieldName}
          aria-labelledby={`${id}-title`}
          item={fieldName}
          items={[
            {
              name: fieldName,
              required: false,
              choices: field.options.map((_, index) => ({
                value: String(index),
                disabled: blocked,
              })),
            },
          ]}
          shortcuts={collapsed ? undefined : "numbers"}
          onSubmit={(event) => {
            event.preventDefault();
            if (!blocked && (!last || noOptions)) void handleAdvance();
          }}
          xstyle={questionCardStyles.questionnaire}
        >
          <QuestionnaireItem
            name={fieldName}
            multiple={field.multiple}
            required={false}
            aria-labelledby={`${id}-title`}
          >
            <div {...props(questionCardStyles.header)}>
              <QuestionnaireDescription render={<span />} xstyle={questionCardStyles.summary}>
                {total === 1 ? "Question" : `${String(current + 1)} of ${String(total)} questions`}
              </QuestionnaireDescription>
              {total > 1 && (
                <div {...props(questionCardStyles.progress)}>
                  {questions.map((item, index) => (
                    <Button
                      key={index}
                      size="2xs"
                      iconOnly
                      icon={answeredFlags[index] ? "checkmark" : undefined}
                      variant={index === current ? "outline" : "ghost"}
                      aria-label={`${item.header}, question ${String(index + 1)}`}
                      aria-current={index === current ? "step" : undefined}
                      disabled={blocked}
                      onClick={() => setCurrent(index)}
                    >
                      {answeredFlags[index] ? undefined : index + 1}
                    </Button>
                  ))}
                </div>
              )}
              <Button
                size="2xs"
                iconOnly
                icon={collapsed ? "chevron-right" : "chevron-down"}
                aria-label={collapsed ? "Show choices" : "Hide choices"}
                aria-expanded={!collapsed}
                disabled={blocked}
                onClick={() => setCollapsed((open) => !open)}
              />
            </div>
            <QuestionnaireTitle render={<h2 />} id={`${id}-title`} aria-live="polite" aria-atomic>
              {field.question}
            </QuestionnaireTitle>
            <QuestionnaireDescription>Asked by this chat</QuestionnaireDescription>
            {record.late === true && (
              <QuestionnaireDescription>
                This chat kept going. You can still answer.
              </QuestionnaireDescription>
            )}
            <QuestionnaireChoices
              hidden={collapsed || field.options.length === 0}
              role={field.multiple ? "group" : "radiogroup"}
              aria-labelledby={`${id}-title`}
              aria-busy={submission.kind === "pending"}
              xstyle={questionCardStyles.choices}
            >
              {field.options.map((option, index) => {
                const checked =
                  answerState.kind === "multiple"
                    ? answerState.selected.includes(option.label)
                    : answerState.selected === option.label;
                return (
                  <QuestionnaireChoice
                    key={option.label}
                    value={String(index)}
                    checked={checked}
                    disabled={blocked}
                    onChange={() => handleSelectOption(option.label)}
                  >
                    <span>{option.label}</span>
                    {option.description !== undefined && option.description !== "" && (
                      <QuestionnaireChoiceDescription>
                        {option.description}
                      </QuestionnaireChoiceDescription>
                    )}
                  </QuestionnaireChoice>
                );
              })}
            </QuestionnaireChoices>
            {showFreeText && !collapsed && (
              <div {...props(questionCardStyles.freeText)}>
                <Input
                  type="text"
                  size="sm"
                  value={answerState.text}
                  disabled={blocked}
                  aria-labelledby={noOptions ? `${id}-title` : undefined}
                  aria-label={noOptions ? undefined : "Type your own answer"}
                  placeholder="Type your own answer"
                  data-testid="activity-text-input"
                  onValueChange={handleTextChange}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                    event.preventDefault();
                    void handleAdvance();
                  }}
                />
              </div>
            )}
          </QuestionnaireItem>
        </Questionnaire>
        <TrayActions
          start={
            <Button size="sm" disabled={blocked} onClick={() => void handleDismiss()}>
              Dismiss
            </Button>
          }
        >
          {current > 0 && (
            <Button
              size="sm"
              variant="outline"
              disabled={blocked}
              onClick={() => setCurrent(current - 1)}
            >
              Back
            </Button>
          )}
          <Button
            size="sm"
            variant={last ? "solid" : "outline"}
            type="button"
            disabled={blocked}
            aria-keyshortcuts="Meta+Enter Control+Enter"
            data-testid="activity-submit"
            onClick={() => void handleAdvance()}
          >
            {last ? "Submit" : "Next"}
          </Button>
        </TrayActions>
        {submission.kind === "pending" && <TrayStatus role="status">Sending answers…</TrayStatus>}
        {submission.kind === "sent" && <TrayStatus role="status">Answers sent.</TrayStatus>}
        {submission.kind === "failed" && (
          <TrayStatus role="alert" data-testid="activity-error">
            {submission.message}
          </TrayStatus>
        )}
      </TrayCard>
    </TraySurface>
  );
}
