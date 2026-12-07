import { Input as InputPrimitive } from "@base-ui/react/input";
import { create, props } from "@stylexjs/stylex";
import { createContext, use } from "react";
import type { ComponentProps, ReactElement } from "react";

import { button, control, input, media, space, target } from "./styles/schema.stylex.ts";
import { mergeStyleProps } from "./style.ts";
import type { StyledProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { intent } from "./surface-theme.ts";
import { danger } from "./styles/theme.stylex.ts";
import { appearance, motion, role, shadow, type } from "./styles/vars.stylex.ts";

const field = create({
  base: {
    boxSizing: "border-box",
    minWidth: 0,
    margin: 0,
    color: { default: role.contentPrimary, ":disabled": role.contentDisabled },
    caretColor: {
      default: role.contentSecondary,
      ":user-invalid": danger.border,
      "[aria-invalid=true]": role.contentAccent,
      ":disabled": role.contentDisabled,
    },
    cursor: { default: "text", ":disabled": "default" },
    fontFamily: "inherit",
    fontSize: {
      default: type.fontBase,
      "@media (pointer: coarse)": `max(16px, ${type.fontBase})`,
    },
    lineHeight: type.leadingBase,
    letterSpacing: type.letterBase,
    "::placeholder": { color: role.contentTertiary, userSelect: "none" },
    ":disabled::placeholder": { color: role.contentDisabled },
  },
  smText: {
    fontSize: {
      default: type.fontSm,
      "@media (pointer: coarse)": `max(16px, ${type.fontSm})`,
    },
    lineHeight: type.leadingSm,
  },
  framed: {
    borderWidth: 1,
    borderStyle: "solid",
    borderRadius: "var(--_input-radius)",
    outlineStyle: { default: "none", ":focus-visible": "solid" },
    outlineWidth: 1,
    outlineOffset: -1,
    outlineColor: {
      default: appearance.focusRing,
      ":user-invalid": danger.border,
      "[aria-invalid=true]": role.strokeAccent,
    },
    transitionProperty: "background-color, border-color, color, box-shadow",
    transitionDuration: {
      default: motion.durationNormal,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
  },
  bare: {
    padding: 0,
    minHeight: target.min,
    appearance: "none",
    borderStyle: "none",
    outlineStyle: "none",
    backgroundColor: "transparent",
    boxShadow: "none",
  },
  grouped: { flex: 1, alignSelf: "stretch", height: "100%", minHeight: 0 },
});

const variants = create({
  raised: {
    borderColor: {
      default: role.strokeTertiary,
      ":hover:not(:disabled):not(:focus-visible)": { [media.hover]: role.strokeSecondary },
      ":focus-visible": appearance.focusRing,
      ":user-invalid": danger.border,
      "[aria-invalid=true]": role.strokeAccent,
      ":disabled": role.strokeQuaternary,
    },
    backgroundColor: {
      default: role.bgElevated,
      "[aria-invalid=true]": role.fillTertiary,
      ":disabled": role.fillTertiary,
    },
    boxShadow: {
      default: shadow.shadowSm,
      "[aria-invalid=true]": "none",
      ":disabled": "none",
    },
  },
  quiet: {
    borderColor: {
      default: role.strokeQuaternary,
      ":hover:not(:disabled):not(:focus-visible)": { [media.hover]: role.strokeTertiary },
      ":focus-visible": appearance.focusRing,
      ":user-invalid": danger.border,
      "[aria-invalid=true]": role.strokeAccent,
      ":disabled": role.strokeQuaternary,
    },
    backgroundColor: {
      default: role.bgMutedTranslucent,
      "[aria-invalid=true]": role.fillTertiary,
      ":disabled": role.fillTertiary,
    },
  },
  code: {
    borderColor: {
      default: role.strokeQuaternary,
      ":hover:not(:disabled):not(:focus-visible)": { [media.hover]: role.strokeTertiary },
      ":focus-visible": appearance.focusRing,
      ":user-invalid": danger.border,
      "[aria-invalid=true]": role.strokeAccent,
      ":disabled": role.strokeQuaternary,
    },
    backgroundColor: {
      default: role.bgBase,
      "[aria-invalid=true]": role.fillTertiary,
      ":disabled": role.fillTertiary,
    },
    fontFamily: type.fontMono,
    "::placeholder": { fontFamily: type.fontSans },
  },
});

const groupVariants = create({
  raised: {
    borderColor: {
      default: role.strokeTertiary,
      ":hover:not(:has(:disabled)):not(:has(:focus-visible))": {
        [media.hover]: role.strokeSecondary,
      },
      ":has(:focus-visible)": appearance.focusRing,
      "[aria-invalid=true]": role.strokeAccent,
      ":has([aria-invalid=true])": danger.border,
      ":has(:disabled)": role.strokeQuaternary,
    },
    backgroundColor: {
      default: role.bgElevated,
      "[aria-invalid=true]": role.fillTertiary,
      ":has(:disabled)": role.fillTertiary,
    },
    boxShadow: {
      default: shadow.shadowSm,
      "[aria-invalid=true]": "none",
      ":has([aria-invalid=true])": "none",
      ":has(:disabled)": "none",
    },
  },
  quiet: {
    borderColor: {
      default: role.strokeQuaternary,
      ":hover:not(:has(:disabled)):not(:has(:focus-visible))": {
        [media.hover]: role.strokeTertiary,
      },
      ":has(:focus-visible)": appearance.focusRing,
      "[aria-invalid=true]": role.strokeAccent,
      ":has([aria-invalid=true])": danger.border,
      ":has(:disabled)": role.strokeQuaternary,
    },
    backgroundColor: {
      default: role.bgMutedTranslucent,
      "[aria-invalid=true]": role.fillTertiary,
      ":has(:disabled)": role.fillTertiary,
    },
  },
});

const group = create({
  base: {
    display: "flex",
    alignItems: "center",
    gap: space.s1_5,
    boxSizing: "border-box",
    minWidth: 0,
    borderWidth: 1,
    borderStyle: "solid",
    borderRadius: "var(--_input-radius)",
    paddingInlineStart: "var(--_input-inset)",
    paddingInlineEnd: "var(--_input-padding-end)",
    outlineStyle: { default: "none", ":has(:focus-visible)": "solid" },
    outlineWidth: 1,
    outlineOffset: -1,
    outlineColor: {
      default: appearance.focusRing,
      "[aria-invalid=true]": role.strokeAccent,
      ":has([aria-invalid=true])": danger.border,
    },
    color: { default: role.contentTertiary, ":has(:disabled)": role.contentDisabled },
    cursor: { default: "text", ":has(:disabled)": "default" },
    transitionProperty: "background-color, border-color, color, box-shadow",
    transitionDuration: {
      default: motion.durationNormal,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
  },
});

const sizes = create({
  sm: {
    "--_input-radius": button.radiusSm,
    "--_input-inset": space.s0_5,
    "--_input-padding-end": space.s1,
    "--_input-textarea-min-height": "44px",
    "--_input-textarea-padding-block": space.s1,
    minHeight: target.min,
    height: control.heightSm,
  },
  md: {
    "--_input-radius": input.radiusMd,
    "--_input-inset": input.insetMd,
    "--_input-padding-end": input.paddingEndMd,
    "--_input-textarea-min-height": input.textareaMinHeightMd,
    "--_input-textarea-padding-block": input.textareaPaddingBlockMd,
    minHeight: target.min,
    height: control.heightMd,
  },
  lg: {
    "--_input-radius": input.radiusLg,
    "--_input-inset": input.insetLg,
    "--_input-padding-end": input.paddingEndLg,
    "--_input-textarea-min-height": input.textareaMinHeightLg,
    "--_input-textarea-padding-block": input.textareaPaddingBlockLg,
    minHeight: target.min,
    height: control.heightLg,
  },
  xl: {
    "--_input-radius": input.radiusXl,
    "--_input-inset": input.insetXl,
    "--_input-padding-end": input.paddingEndXl,
    "--_input-textarea-min-height": input.textareaMinHeightXl,
    "--_input-textarea-padding-block": input.textareaPaddingBlockXl,
    minHeight: target.min,
    height: control.heightXl,
  },
});

const framedPadding = create({
  base: {
    paddingInlineStart: "calc(var(--_input-inset) + 4px)",
    paddingInlineEnd: "var(--_input-padding-end)",
  },
});

const textarea = create({
  base: {
    display: "block",
    fieldSizing: "content",
    minWidth: target.min,
    height: "auto",
    minHeight: "var(--_input-textarea-min-height)",
    maxHeight: "12lh",
    paddingBlock: "var(--_input-textarea-padding-block)",
    paddingInline: "calc(var(--_input-inset) + 4px)",
    resize: "vertical",
  },
  bare: {
    paddingBlock: 0,
    paddingInline: 0,
  },
});

const InputGroupContext = createContext<keyof typeof sizes | undefined>(undefined);

export function Input({
  variant,
  size,
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<Omit<InputPrimitive.Props, "size">, Restyle<"Input">> & {
  readonly variant?: keyof typeof variants | "bare";
  readonly size?: keyof typeof sizes;
}): ReactElement {
  const groupSize = use(InputGroupContext);
  const resolvedVariant = variant ?? (groupSize === undefined ? "raised" : "bare");
  const resolvedSize = size ?? groupSize ?? "md";

  return (
    <InputPrimitive
      data-slot="input"
      {...rest}
      {...mergeStyleProps(
        (state: InputPrimitive.State) =>
          props(
            field.base,
            resolvedSize === "sm" && field.smText,
            (state.valid === false || (rest["aria-invalid"] && rest["aria-invalid"] !== "false")) &&
              intent.danger,
            resolvedVariant === "bare"
              ? field.bare
              : [field.framed, variants[resolvedVariant], sizes[resolvedSize], framedPadding.base],
            groupSize !== undefined && field.grouped,
            xstyle,
          ),
        className,
        style,
      )}
    />
  );
}

export function InputGroup({
  variant = "raised",
  size = "md",
  xstyle,
  className,
  style,
  children,
  ...rest
}: StyledProps<ComponentProps<"label">, Restyle<"InputGroup">> & {
  readonly variant?: keyof typeof groupVariants;
  readonly size?: keyof typeof sizes;
}): ReactElement {
  return (
    <label
      data-slot="input-group"
      {...rest}
      {...mergeStyleProps(
        props(
          rest["aria-invalid"] && rest["aria-invalid"] !== "false" && intent.danger,
          group.base,
          groupVariants[variant],
          sizes[size],
          xstyle,
        ),
        className,
        style,
      )}
    >
      <InputGroupContext value={size}>{children}</InputGroupContext>
    </label>
  );
}

export function Textarea({
  variant = "raised",
  size = "md",
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<ComponentProps<"textarea">, Restyle<"Textarea">> & {
  readonly variant?: keyof typeof variants | "bare";
  readonly size?: keyof typeof sizes;
}): ReactElement {
  return (
    <textarea
      data-slot="textarea"
      {...rest}
      {...mergeStyleProps(
        props(
          rest["aria-invalid"] && rest["aria-invalid"] !== "false" && intent.danger,
          field.base,
          size === "sm" && field.smText,
          variant === "bare"
            ? [field.bare, sizes[size], textarea.base, textarea.bare]
            : [field.framed, variants[variant], sizes[size], textarea.base],
          xstyle,
        ),
        className,
        style,
      )}
    />
  );
}
