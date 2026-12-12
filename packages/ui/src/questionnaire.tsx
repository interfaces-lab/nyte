import { Questionnaire } from "@shadcn/react/questionnaire";
import { create, props, when } from "@stylexjs/stylex";
import type { ComponentProps, ReactElement } from "react";

import { srOnly } from "./styles/a11y.stylex.ts";
import { ChatButton } from "./chat-button.tsx";
import { Icon } from "./icon.tsx";
import { Input } from "./input.tsx";
import { mergeStyleProps } from "./style.ts";
import { styled } from "./styled.tsx";
import type { StyledProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { hairline } from "./styles/hairline.stylex.ts";
import { choice, choiceInput } from "./styles/questionnaire.stylex.ts";
import { checkbox, media, radius, row, space } from "./styles/schema.stylex.ts";
import { text } from "./styles/text.stylex.ts";
import { danger } from "./styles/theme.stylex.ts";
import { appearance, motion, role, strokeWidth, type } from "./styles/vars.stylex.ts";
import { intent } from "./surface-theme.ts";

const styles = create({
  root: {
    display: "flex",
    flexDirection: "column",
    gap: space.s2,
    minWidth: 0,
    minHeight: 0,
    color: role.contentPrimary,
  },
  item: { display: "contents" },
  inset: { paddingInline: space.s1_5 },
  progress: { color: role.contentSecondary },
  title: {
    flexShrink: 0,
    minWidth: 0,
    margin: 0,
    fontWeight: type.weightSemibold,
    textWrap: "pretty",
  },
  description: {
    margin: 0,
    color: role.contentSecondary,
    overflowWrap: "anywhere",
  },
  choices: {
    display: "flex",
    flexDirection: "column",
    gap: space.s1_5,
    minWidth: 0,
    minHeight: 0,
  },
  choice: {
    "--_question-description-color": {
      default: role.contentSecondary,
      "[data-disabled]": role.contentDisabled,
    },
    "--_question-control-radius": {
      default: checkbox.radius,
      ':has(input[type="radio"])': radius.pill,
    },
    "--_question-dot-display": {
      default: "none",
      ':has(input[type="radio"]:checked)': "block",
    },
    "--_question-check-display": {
      default: "none",
      ':has(input[type="checkbox"]:checked)': "flex",
    },
    "--_question-mark-border": role.contentSecondary,
    position: "relative",
    isolation: "isolate",
    display: "flex",
    alignItems: "flex-start",
    gap: space.s2,
    flexShrink: 0,
    minHeight: row.heightMd,
    paddingBlock: space.s2,
    paddingInline: space.s2,
    borderRadius: radius.control,
    color: { default: role.contentPrimary, "[data-disabled]": role.contentDisabled },
    backgroundColor: {
      default: role.bgMuted,
      ":hover:not([data-disabled])": {
        [media.hover]: role.fillTertiary,
      },
      ":active:not([data-disabled])": role.fillSecondary,
    },
    transitionProperty: "background-color",
    transitionDuration: {
      default: motion.durationFast,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
    cursor: { default: appearance.cursorInteractive, "[data-disabled]": "default" },
    userSelect: "none",
    WebkitTapHighlightColor: "transparent",
    outlineStyle: { default: "none", ":has(input:focus-visible)": "solid" },
    outlineWidth: 1,
    outlineColor: appearance.focusRing,
    outlineOffset: space.px,
  },
  selected: {
    position: "absolute",
    inset: 0,
    zIndex: -1,
    borderRadius: "inherit",
    backgroundColor: role.fillTertiary,
    boxShadow: `inset 0 0 0 ${strokeWidth.hairline} ${role.strokeAccent}`,
    borderWidth: { default: 0, [media.forcedColors]: 2 },
    borderStyle: "solid",
    borderColor: "Highlight",
    pointerEvents: "none",
    opacity: {
      default: 0,
      [when.siblingBefore(":checked:enabled", choiceInput)]: 1,
      [when.siblingBefore(":checked:disabled", choiceInput)]: 0.5,
    },
    transitionProperty: "opacity",
    transitionDuration: {
      default: motion.durationFast,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
  },
  copy: { display: "flex", flexDirection: "column", gap: space.s1, minWidth: 0 },
  choiceDescription: { color: "var(--_question-description-color)", textWrap: "pretty" },
  mark: {
    display: "grid",
    placeItems: "center",
    flexShrink: 0,
    width: checkbox.sizeMd,
    height: checkbox.sizeMd,
    marginTop: `calc((${type.leadingBase} - ${checkbox.sizeMd}) / 2)`,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: {
      default: "var(--_question-mark-border)",
      [when.siblingBefore(":checked", choiceInput)]: role.bgControlSelected,
      [when.siblingBefore(":not(:checked):disabled", choiceInput)]: role.strokeTertiary,
      [when.siblingBefore(":not(:checked):enabled[aria-invalid=true]", choiceInput)]: danger.border,
    },
    borderRadius: "var(--_question-control-radius)",
    backgroundColor: {
      default: "transparent",
      [when.siblingBefore(":checked", choiceInput)]: role.bgControlSelected,
      [when.siblingBefore(":not(:checked):disabled", choiceInput)]: role.fillTertiary,
    },
    color: role.contentOnControl,
    opacity: { default: 1, [when.siblingBefore(":checked:disabled", choiceInput)]: 0.5 },
    scale: {
      default: 1,
      [when.ancestor(":active:not([data-disabled])", choice)]: 0.92,
      "@media (prefers-reduced-motion: reduce)": 1,
    },
    transitionProperty: "background-color, border-color, scale",
    transitionDuration: {
      default: motion.durationNormal,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOutQuint,
  },
  dot: {
    display: "var(--_question-dot-display)",
    width: space.s1_5,
    height: space.s1_5,
    borderRadius: radius.pill,
    backgroundColor: "currentColor",
  },
  check: { display: "var(--_question-check-display)" },
  error: { margin: 0, color: role.contentAccent },
  actions: { display: "flex", alignItems: "center", justifyContent: "flex-end", gap: space.s2 },
});

const Root = styled("Questionnaire", Questionnaire.Root, [text.base, styles.root], "questionnaire");

export const QuestionnaireProgress = styled(
  "QuestionnaireProgress",
  Questionnaire.Progress,
  [text.sm, styles.progress],
  "questionnaire-progress",
);

export const QuestionnaireItem = styled(
  "QuestionnaireItem",
  Questionnaire.Item,
  styles.item,
  "questionnaire-item",
);

export const QuestionnaireTitle = styled(
  "QuestionnaireTitle",
  Questionnaire.Title,
  [text.base, styles.inset, styles.title],
  "questionnaire-title",
);

export const QuestionnaireDescription = styled(
  "QuestionnaireDescription",
  Questionnaire.Description,
  [text.sm, styles.inset, styles.description],
  "questionnaire-description",
);

export const QuestionnaireChoices = styled(
  "QuestionnaireChoices",
  Questionnaire.Choices,
  styles.choices,
  "questionnaire-choices",
);

export function QuestionnaireChoice({
  children,
  xstyle,
  className,
  style,
  ...componentProps
}: StyledProps<
  ComponentProps<typeof Questionnaire.Choice>,
  Restyle<"QuestionnaireChoice">
>): ReactElement {
  return (
    <Questionnaire.Choice
      data-slot="questionnaire-choice"
      {...componentProps}
      {...mergeStyleProps(
        props(text.base, styles.choice, hairline.controlRing, choice, xstyle),
        className,
        style,
      )}
    >
      <Questionnaire.ChoiceInput
        data-slot="questionnaire-choice-input"
        {...props(srOnly, choiceInput)}
      />
      <span aria-hidden="true" {...props(intent.primary, styles.selected)} />
      <span
        data-slot="questionnaire-choice-indicator"
        aria-hidden="true"
        {...props(intent.primary, styles.mark)}
      >
        <span {...props(styles.dot)} />
        <span {...props(styles.check)}>
          <Icon name="checkmark" size="xs" />
        </span>
      </span>
      <Questionnaire.ChoiceLabel data-slot="questionnaire-choice-label" {...props(styles.copy)}>
        {children}
      </Questionnaire.ChoiceLabel>
      <Questionnaire.ChoiceShortcut data-slot="questionnaire-choice-shortcut" {...props(srOnly)} />
    </Questionnaire.Choice>
  );
}

export const QuestionnaireChoiceDescription = styled(
  "QuestionnaireChoiceDescription",
  "span",
  [text.sm, styles.choiceDescription],
  "questionnaire-choice-description",
);

export function QuestionnaireInput({
  render,
  ...componentProps
}: ComponentProps<typeof Questionnaire.Input>): ReactElement {
  return (
    <Questionnaire.Input
      data-slot="questionnaire-input"
      render={render ?? <Input />}
      {...componentProps}
    />
  );
}

export const QuestionnaireError = styled(
  "QuestionnaireError",
  Questionnaire.Error,
  [intent.danger, text.sm, styles.inset, styles.error],
  "questionnaire-error",
);

export const QuestionnaireActions = styled(
  "QuestionnaireActions",
  "div",
  styles.actions,
  "questionnaire-actions",
);

function step(
  Step: typeof Questionnaire.Next,
  slot: string,
  label: string,
  defaultVariant: "default" | "outline",
) {
  return function QuestionnaireStep({
    children,
    size = "default",
    variant = defaultVariant,
    render,
    ...componentProps
  }: ComponentProps<typeof Step> &
    Pick<ComponentProps<typeof ChatButton>, "size" | "variant">): ReactElement {
    return (
      <Step
        data-slot={slot}
        data-size={size}
        data-variant={variant}
        render={render ?? <ChatButton size={size} variant={variant} />}
        {...componentProps}
      >
        {children ?? label}
      </Step>
    );
  };
}

export const QuestionnairePrevious = step(
  Questionnaire.Previous,
  "questionnaire-previous",
  "Previous",
  "outline",
);

export const QuestionnaireSkip = step(Questionnaire.Skip, "questionnaire-skip", "Skip", "outline");

export const QuestionnaireNext = step(Questionnaire.Next, "questionnaire-next", "Next", "default");

export const QuestionnaireSubmit = step(
  Questionnaire.Submit,
  "questionnaire-submit",
  "Submit",
  "default",
);

export { Root as Questionnaire };
