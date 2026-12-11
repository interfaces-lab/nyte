import { create, props } from "@stylexjs/stylex";
import { useContext, useId, useRef, useState } from "react";
import type { ReactElement } from "react";
import type { IdChat } from "@nyte-ai/sdk/server";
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
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { media, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { MorphText } from "../components/morph-text.tsx";
import { tray } from "../theme/schema.stylex.ts";
import { Tray } from "./tray.tsx";
import { QuestionDockContext } from "./questions-state.ts";
import type { QuestionDock } from "./questions-state.ts";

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
  webLink: {
    textDecorationLine: "underline",
    textDecorationColor: {
      default: role.strokeSecondary,
      ":hover": { [media.hover]: "currentColor" },
    },
    textDecorationThickness: "from-font",
    textUnderlinePosition: "from-font",
  },
  freeText: {
    paddingInline: tray.rowInset,
    paddingBlockStart: space.s1,
  },
});

export function QuestionCard({
  dock,
  disabled = false,
  composerInput = false,
  onSelectChat,
}: {
  readonly dock: QuestionDock;
  readonly disabled?: boolean;
  readonly composerInput?: boolean;
  readonly onSelectChat?: (chatId: IdChat) => void;
}): ReactElement {
  const id = useId();
  const origin = dock.origin;
  const [collapsed, setCollapsed] = useState(false);
  const blocked = disabled || dock.pending || dock.settled;
  const multiple = dock.field.multiple === true;
  const fieldName = `${dock.request.id}:${dock.current}`;
  const restoreFocus = useRef(false);
  const card = useRef<HTMLDivElement>(null);
  const showInlineInput = !composerInput && dock.field.options.length === 0;

  const carryFocus = (form: HTMLFormElement | null): (() => void) | undefined => {
    if (form === null) return undefined;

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
      data-part="ask/question"
      data-testid="activity-card"
      data-record-id={dock.request.id}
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

          if (!blocked && (!dock.last || showInlineInput)) void dock.advance();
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
                    variant={index === dock.current ? "outline" : "ghost"}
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
                variant="link"
                type="button"
                onClick={() => onSelectChat?.(origin.id)}
              >
                <span {...props(srOnly)}>Open </span>
                <span {...props(styles.webLink)}>{origin.title}</span>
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
          {showInlineInput && !collapsed && (
            <div {...props(styles.freeText)}>
              <Input
                type="text"
                size="sm"
                value={dock.document.text}
                disabled={blocked}
                aria-labelledby={`${id}-title`}
                placeholder="Enter response…"
                data-testid="activity-text-input"
                onValueChange={(text) =>
                  dock.changeDocument({
                    text,
                    selectionStart: text.length,
                    selectionEnd: text.length,
                  })
                }
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || event.nativeEvent.isComposing || blocked) return;
                  event.preventDefault();
                  void dock.advance();
                }}
              />
            </div>
          )}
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
          data-testid="activity-submit"
        >
          <MorphText text={dock.last ? "Submit" : "Next"} />
        </Button>
      </Tray.Actions>
      {dock.pending && <Tray.Status role="status">Sending answers…</Tray.Status>}
      {dock.settled && <Tray.Status role="status">Answers sent.</Tray.Status>}
      {dock.error !== undefined && (
        <Tray.Status role="alert" data-testid="activity-error">
          {dock.error}
        </Tray.Status>
      )}
    </Tray.Card>
  );
}

export function QuestionTray({
  dock: dockProp,
  disabled = false,
  composerInput = false,
  viewport = null,
  onSelectChat,
}: {
  readonly dock?: QuestionDock;
  readonly disabled?: boolean;
  readonly composerInput?: boolean;
  readonly viewport?: HTMLElement | null;
  readonly onSelectChat?: (chatId: IdChat) => void;
}): ReactElement {
  const contextDock = useContext(QuestionDockContext);
  const dock = dockProp ?? contextDock;

  return (
    <Tray open={dock !== undefined} label="Questions" viewport={viewport}>
      {dock !== undefined && (
        <QuestionCard
          key={dock.request.id}
          dock={dock}
          disabled={disabled}
          composerInput={composerInput}
          onSelectChat={onSelectChat}
        />
      )}
    </Tray>
  );
}

export { QuestionTray as QuestionsTray };
