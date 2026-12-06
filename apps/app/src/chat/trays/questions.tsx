import { create, props } from "@stylexjs/stylex";
import { useContext, useId, useRef, useState } from "react";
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
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { windowTabs } from "../../tabs/window-tabs.ts";
import { proseStyles } from "../../markdown/prose.stylex.ts";
import { tray } from "../../theme/schema.stylex.ts";
import { Tray } from "./tray.tsx";
import { QuestionDockContext } from "./questions-state.ts";
import type { QuestionDock } from "./questions-state.ts";
import { MorphText } from "../../components/morph-text.tsx";

const styles = create({
  questionnaire: { marginInline: `calc(-1 * ${tray.rowInset})` },
  header: {
    display: "flex",
    flexShrink: 0,
    alignItems: "center",
    gap: space.s2,
    paddingInlineEnd: space.s1_5,
  },
  summary: { flex: 1 },
  progress: { display: "flex", alignItems: "center", gap: space.px },
  choices: { flex: "1 1 auto", overflowY: "auto", overscrollBehavior: "contain" },
});

function QuestionCard({
  dock,
  disabled,
}: {
  readonly dock: QuestionDock;
  readonly disabled: boolean;
}): ReactElement {
  const id = useId();
  const origin = dock.origin;
  const [collapsed, setCollapsed] = useState(false);
  const blocked = disabled || dock.pending || dock.settled;
  const multiple = dock.field.multiple === true;
  const fieldName = `${dock.request.part}:${dock.current}`;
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
    <Tray.Card
      ref={card}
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
              {dock.total === 1 ? "Question" : `${dock.current + 1} of ${dock.total} questions`}
            </QuestionnaireDescription>
            {dock.total > 1 && (
              <div {...props(styles.progress)}>
                {dock.request.questions.map((field, index) => (
                  <Button
                    key={index}
                    size="2xs"
                    iconOnly
                    icon={dock.answered[index] ? "checkmark" : undefined}
                    variant={index === dock.current ? "outline" : "plain"}
                    aria-label={`${field.header}, question ${index + 1}`}
                    aria-current={index === dock.current ? "step" : undefined}
                    disabled={blocked}
                    onClick={() => dock.jump(index)}
                  >
                    {dock.answered[index] ? undefined : index + 1}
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
              onClick={() => setCollapsed(!collapsed)}
            />
          </div>
          <QuestionnaireTitle render={<h2 />} id={`${id}-title`} aria-live="polite" aria-atomic>
            {dock.field.question}
          </QuestionnaireTitle>
          <QuestionnaireDescription>
            Asked by{" "}
            {origin === undefined ? (
              "this chat"
            ) : (
              <Button
                variant="inline"
                type="button"
                onClick={() => windowTabs.openChat(origin.sessionId, "next-to-parent")}
              >
                <span {...props(srOnly)}>Open </span>
                <span {...props(proseStyles.webLink)}>{origin.title}</span>
                <span {...props(srOnly)}> chat</span>
              </Button>
            )}
          </QuestionnaireDescription>
          {dock.request.late && (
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
                {option.description !== "" && (
                  <QuestionnaireChoiceDescription>
                    {option.description}
                  </QuestionnaireChoiceDescription>
                )}
              </QuestionnaireChoice>
            ))}
          </QuestionnaireChoices>
        </QuestionnaireItem>
      </Questionnaire>
      <Tray.Actions
        start={
          <Button size="sm" disabled={blocked} onClick={() => void dock.dismiss()}>
            Dismiss
          </Button>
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
          disabled={blocked}
          aria-keyshortcuts="Meta+Enter Control+Enter"
        >
          <MorphText text={dock.last ? "Submit" : "Next"} />
        </Button>
      </Tray.Actions>
      {dock.pending && <Tray.Status role="status">Sending answers…</Tray.Status>}
      {dock.settled && <Tray.Status role="status">Answers sent.</Tray.Status>}
      {dock.error !== undefined && <Tray.Status role="alert">{dock.error}</Tray.Status>}
    </Tray.Card>
  );
}

export function QuestionTray({
  disabled,
  viewport,
}: {
  readonly disabled: boolean;
  readonly viewport: HTMLElement | null;
}): ReactElement {
  const dock = useContext(QuestionDockContext);

  return (
    <Tray open={dock !== undefined} label="Questions" viewport={viewport}>
      {dock !== undefined && (
        <QuestionCard key={dock.request.part} dock={dock} disabled={disabled} />
      )}
    </Tray>
  );
}
