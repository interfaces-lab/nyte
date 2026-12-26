import { props } from "@stylexjs/stylex";
import { useId, useRef, useState } from "react";
import type { ReactElement } from "react";
import { Button } from "@nyte-ai/ui/button";
import {
  Questionnaire,
  QuestionnaireChoice,
  QuestionnaireChoiceDescription,
  QuestionnaireChoices,
  QuestionnaireDescription,
  QuestionnaireItem,
  QuestionnaireTitle,
} from "@nyte-ai/ui/questionnaire";
import { TrayActions, TrayCard, TrayStatus, TraySurface } from "../shared/tray-surface.tsx";
import { AskedBy } from "./ask-origin.tsx";
import { questionCardStyles as styles } from "./question-card.stylex.ts";
import type { AskOrigin } from "./ask-origin.tsx";
import type { QuestionDock } from "@nyte-ai/sdk/react";

export function QuestionCard({
  dock,
  origin,
  disabled = false,
  onTypeAnswer,
}: {
  readonly dock: QuestionDock;
  readonly origin?: AskOrigin;
  readonly disabled?: boolean;
  readonly onTypeAnswer?: (() => void) | undefined;
}): ReactElement {
  const id = useId();
  const [collapsed, setCollapsed] = useState(false);
  const blocked = disabled || dock.pending || dock.settled;
  const multiple = dock.field.multiple;
  const fieldName = `${dock.record.id}:${String(dock.current)}`;
  const restoreFocus = useRef(false);
  const card = useRef<HTMLDivElement>(null);

  const carryFocus = (form: HTMLFormElement): (() => void) => {
    if (restoreFocus.current && !form.contains(document.activeElement)) {
      form.querySelector<HTMLInputElement>("input:not(:disabled)")?.focus({ preventScroll: true });
    }

    return () => {
      restoreFocus.current = card.current?.contains(document.activeElement) === true;
    };
  };

  return (
    <TraySurface label="Questions">
      <TrayCard
        ref={card}
        data-part="ask/question"
        data-testid="activity-card"
        data-record-id={dock.record.id}
        onKeyDown={(event) => {
          if (event.defaultPrevented || blocked || event.repeat || event.nativeEvent.isComposing) {
            return;
          }

          if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key === "Enter") {
            event.preventDefault();
            void dock.advance();
          } else if (event.key === "Escape") {
            event.preventDefault();
            void dock.dismiss();
          }
        }}
      >
        <Questionnaire
          key={fieldName}
          ref={carryFocus}
          aria-labelledby={`${id}-title`}
          item={fieldName}
          items={[
            {
              name: fieldName,
              required: false,
              choices: dock.field.options.map((_, index) => ({
                value: String(index),
                disabled: blocked,
              })),
            },
          ]}
          shortcuts={collapsed ? undefined : "numbers"}
          onSubmit={(event) => {
            event.preventDefault();

            if (!blocked && !dock.last) void dock.advance();
          }}
          xstyle={styles.questionnaire}
        >
          <QuestionnaireItem
            name={fieldName}
            multiple={multiple}
            required={false}
            aria-labelledby={`${id}-title`}
          >
            <div {...props(styles.header)}>
              <QuestionnaireDescription render={<span />} xstyle={styles.summary}>
                {dock.total === 1
                  ? "Question"
                  : `${String(dock.current + 1)} of ${String(dock.total)} questions`}
              </QuestionnaireDescription>
              {dock.total > 1 && (
                <div {...props(styles.progress)}>
                  {dock.questions.map((field, index) => (
                    <Button
                      // oxlint-disable-next-line react/no-array-index-key -- a questionnaire's questions are fixed, and each button is the step at its place
                      key={index}
                      size="2xs"
                      iconOnly
                      icon={dock.answered[index] ? "checkmark" : undefined}
                      variant={index === dock.current ? "outline" : "ghost"}
                      aria-label={`${field.header}, question ${String(index + 1)}`}
                      aria-current={index === dock.current ? "step" : undefined}
                      disabled={blocked}
                      onClick={() => dock.jump(index)}
                    >
                      {dock.answered[index] ? undefined : index + 1}
                    </Button>
                  ))}
                </div>
              )}
              {dock.field.options.length > 0 && (
                <Button
                  size="2xs"
                  iconOnly
                  icon={collapsed ? "chevron-right" : "chevron-down"}
                  aria-label={collapsed ? "Show choices" : "Hide choices"}
                  aria-expanded={!collapsed}
                  disabled={blocked}
                  onClick={() => setCollapsed(!collapsed)}
                />
              )}
            </div>
            <QuestionnaireTitle render={<h2 />} id={`${id}-title`} aria-live="polite" aria-atomic>
              {dock.field.question}
            </QuestionnaireTitle>
            {origin !== undefined && (
              <QuestionnaireDescription>
                <AskedBy origin={origin} />
              </QuestionnaireDescription>
            )}
            {dock.record.late === true && (
              <QuestionnaireDescription>
                {origin?.title ?? "This chat"} kept going. You can still answer.
              </QuestionnaireDescription>
            )}
            <QuestionnaireChoices
              hidden={collapsed || dock.field.options.length === 0}
              role={multiple ? "group" : "radiogroup"}
              aria-labelledby={`${id}-title`}
              aria-busy={dock.pending}
              xstyle={styles.choices}
            >
              {dock.field.options.map((option, index) => (
                <QuestionnaireChoice
                  key={option.label}
                  value={String(index)}
                  checked={dock.isSelected(option.label)}
                  disabled={blocked}
                  onChange={() => dock.select(option.label)}
                >
                  <span>{option.label}</span>
                  {option.description !== undefined && option.description !== "" && (
                    <QuestionnaireChoiceDescription>
                      {option.description}
                    </QuestionnaireChoiceDescription>
                  )}
                </QuestionnaireChoice>
              ))}
            </QuestionnaireChoices>
          </QuestionnaireItem>
        </Questionnaire>
        <TrayActions
          start={
            dock.leave === "none" ? null : (
              <Button
                size="sm"
                disabled={blocked}
                onClick={() =>
                  void (dock.leave === "dismiss" ? dock.dismiss() : dock.sendAnswered())
                }
              >
                {dock.leave === "dismiss" ? "Dismiss" : "Submit Answered"}
              </Button>
            )
          }
        >
          {dock.current > 0 && (
            <Button
              size="sm"
              variant="outline"
              disabled={blocked}
              onClick={() => dock.jump(dock.current - 1)}
            >
              Back
            </Button>
          )}
          {onTypeAnswer !== undefined && (
            <Button size="sm" variant="outline" disabled={blocked} onClick={onTypeAnswer}>
              Type Answer
            </Button>
          )}
          <Button
            size="sm"
            variant={dock.last ? "solid" : "outline"}
            type="button"
            onClick={() => void dock.advance()}
            disabled={blocked || dock.sendWaits !== undefined}
            disabledReason={blocked ? undefined : dock.sendWaits}
            aria-keyshortcuts="Meta+Enter Control+Enter"
            data-testid="activity-submit"
          >
            {dock.last ? "Submit" : "Next"}
          </Button>
        </TrayActions>
        {dock.pending && <TrayStatus role="status">Sending answers…</TrayStatus>}
        {dock.settled && <TrayStatus role="status">Answers sent.</TrayStatus>}
        {dock.error !== undefined && (
          <TrayStatus role="alert" data-testid="activity-error">
            {dock.error}
          </TrayStatus>
        )}
      </TrayCard>
    </TraySurface>
  );
}
