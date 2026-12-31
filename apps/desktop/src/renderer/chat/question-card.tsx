import { props } from "@stylexjs/stylex";
import { useId, useRef, useState } from "react";
import type { KeyboardEvent, ReactElement } from "react";
import { Button } from "@nyte-ai/ui/button";
import {
  Questionnaire,
  QuestionnaireChoice,
  QuestionnaireChoiceDescription,
  QuestionnaireChoices,
  QuestionnaireDescription,
  QuestionnaireItem,
  QuestionnaireSteps,
  QuestionnaireTypedChoice,
} from "@nyte-ai/ui/questionnaire";
import type { QuestionDock } from "@nyte-ai/sdk/react";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { TrayActions, TrayCard, TrayStatus, TraySurface } from "../shared/tray-surface.tsx";
import { AskedBy } from "./ask-origin.tsx";
import type { AskOrigin } from "./ask-origin.tsx";
import { questionCardStyles as styles } from "./question-card.stylex.ts";
import { questionKey } from "./question-keys.ts";
import { QuestionText } from "./question-text.tsx";

const TYPED = '[data-slot="questionnaire-typed-input"]';

const STOPS = `[data-slot="questionnaire-choice-input"]:not(:disabled), ${TYPED}:not(:disabled)`;

const OWN = "own";

const SEND_KEYS = "Meta+Enter Control+Enter";

/** The open question with its choices and a typed answer, answered from the keyboard or the pointer. */
export function QuestionCard({
  dock,
  origin,
  disabled = false,
}: {
  readonly dock: QuestionDock;
  readonly origin?: AskOrigin;
  readonly disabled?: boolean;
}): ReactElement {
  const id = useId();
  const [collapsed, setCollapsed] = useState(false);
  const blocked = disabled || dock.pending || dock.settled;
  const multiple = dock.field.multiple;
  const fieldName = `${dock.record.id}:${String(dock.current)}`;
  const hasChoices = dock.field.options.length > 0 || dock.ownWords;
  const restoreFocus = useRef(false);
  const card = useRef<HTMLDivElement>(null);
  const sendKey = getShellBridge().platform === "darwin" ? "⌘Enter" : "Ctrl+Enter";
  const stepKeys = [
    ...(multiple ? [] : [{ aria: "Enter", shown: "Enter" }]),
    ...(dock.last && dock.leave !== "send-answered" ? [{ aria: SEND_KEYS, shown: sendKey }] : []),
  ];

  const carryFocus = (form: HTMLFormElement | null): void => {
    if (form === null) {
      restoreFocus.current = card.current?.contains(document.activeElement) === true;

      return;
    }

    if (restoreFocus.current && !form.contains(document.activeElement)) {
      const stops = [...form.querySelectorAll<HTMLInputElement>(STOPS)];
      const chosen =
        stops.find((stop) => stop.checked) ?? (dock.ownChosen ? stops.at(-1) : undefined);
      (chosen ?? stops[0])?.focus({ preventScroll: true });
    }
  };

  const pressKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    const stops = [...event.currentTarget.querySelectorAll<HTMLInputElement>(STOPS)];
    const pointed = stops.find((stop) => stop === event.target);
    const typed = pointed?.matches(TYPED) === true;
    const action = questionKey(
      {
        from: pointed === undefined ? "other" : typed ? "typed" : "choice",
        blocked,
        multiple,
        picked: typed ? dock.ownChosen : pointed?.checked === true,
      },
      event.nativeEvent,
    );

    if (action.kind !== "pass") event.preventDefault();

    switch (action.kind) {
      case "move":
        if (pointed !== undefined) {
          stops.at((stops.indexOf(pointed) + action.step) % stops.length)?.focus();
        }
        break;
      case "pick": {
        const option = dock.field.options[Number(pointed?.value)];

        if (option !== undefined) dock.select(option.label);
        break;
      }
      case "advance":
        void dock.advance().then(({ kind }) => {
          const missing = dock.answered.indexOf(false);

          if (kind === "blocked" && missing !== -1) dock.jump(missing);
        });
        break;
      case "send-answered":
        void dock.sendAnswered();
        break;
      case "dismiss":
        void dock.dismiss();
        break;
      case "pass":
      case "swallow":
        break;
      default: {
        const exhaustive: never = action;

        return exhaustive;
      }
    }
  };

  return (
    <TraySurface label="Questions">
      <TrayCard
        ref={card}
        data-part="ask/question"
        data-testid="activity-card"
        data-record-id={dock.record.id}
        onKeyDownCapture={pressKey}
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
              choices: [
                ...dock.field.options.map((_, index) => ({
                  value: String(index),
                  disabled: blocked,
                })),
                ...(dock.ownWords ? [{ value: OWN, disabled: blocked }] : []),
              ],
            },
          ]}
          shortcuts={collapsed ? undefined : "numbers"}
          onSubmit={(event) => event.preventDefault()}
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
                <QuestionnaireSteps
                  steps={dock.questions.map((field, index) => ({
                    label: `${field.header}, question ${String(index + 1)}`,
                    answered: dock.answered[index],
                  }))}
                  current={dock.current}
                  disabled={blocked}
                  onStep={dock.jump}
                />
              )}
              {hasChoices && (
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
            <QuestionText id={`${id}-title`} text={dock.field.question} />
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
              hidden={collapsed || !hasChoices}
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
              {dock.ownWords && (
                <QuestionnaireTypedChoice
                  value={OWN}
                  label="Your answer"
                  checked={dock.ownChosen}
                  disabled={blocked}
                  input={{
                    value: dock.document.text,
                    placeholder: "Type your answer",
                    "aria-label": "Type your answer",
                    onChange: (event) => {
                      const field = event.currentTarget;
                      dock.changeDocument({
                        text: field.value,
                        selectionStart: field.selectionStart ?? field.value.length,
                        selectionEnd: field.selectionEnd ?? field.value.length,
                      });
                    },
                    onFocus: dock.selectOwn,
                  }}
                />
              )}
            </QuestionnaireChoices>
          </QuestionnaireItem>
        </Questionnaire>
        <TrayActions
          start={
            dock.leave === "none" ? null : (
              <Button
                size="sm"
                disabled={blocked}
                aria-keyshortcuts={dock.leave === "dismiss" ? "Escape" : SEND_KEYS}
                title={dock.leave === "dismiss" ? "Dismiss (Esc)" : `Submit Answered (${sendKey})`}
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
          <Button
            size="sm"
            variant={dock.last ? "solid" : "outline"}
            type="button"
            onClick={() => void dock.advance()}
            disabled={blocked || dock.sendWaits !== undefined}
            disabledReason={blocked ? undefined : dock.sendWaits}
            aria-keyshortcuts={
              stepKeys.length === 0 ? undefined : stepKeys.map((key) => key.aria).join(" ")
            }
            title={
              dock.sendWaits ??
              (stepKeys.length === 0
                ? undefined
                : `${dock.last ? "Submit" : "Next"} (${stepKeys.map((key) => key.shown).join(", ")})`)
            }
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
