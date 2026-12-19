import { Input as InputPrimitive } from "@base-ui/react/input";
import { create, props } from "@stylexjs/stylex";
import { createContext, use } from "react";
import type { ComponentProps, FocusEvent, MouseEvent, PointerEvent, ReactElement } from "react";

import { controlState, controlStateAttributes } from "./control-state.ts";
import type { ControlState } from "./control-state.ts";
import { Icon } from "./icon.tsx";
import type { GlyphSize, IconName } from "./icon.tsx";
import {
  button,
  control,
  glyph,
  input,
  media,
  radius,
  space,
  target,
} from "./styles/schema.stylex.ts";
import { mergeStyleProps } from "./style.ts";
import type { StyledProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { danger } from "./styles/theme.stylex.ts";
import { appearance, motion, role, shadow, strokeWidth, type } from "./styles/vars.stylex.ts";

export type { ControlState };

/** The height of a text field: 24, 28, 32 or 36px, and taller on touch screens. */
export type InputSize = "sm" | "md" | "lg" | "xl";

const field = (state: string) =>
  `:is(${state}, :has(> input${state}, > [data-slot="input-control"] > input${state}))`;

const DISABLED = field(":disabled");
const INVALID = field(":is([aria-invalid=true], [data-invalid], :user-invalid)");
const FOCUSED = field(":focus-visible");
const POINTER_FOCUSED = `${FOCUSED}[data-pointer-focus]`;
const KEYBOARD_FOCUSED = `${FOCUSED}:not([data-pointer-focus])`;
const COARSE = "@media (pointer: coarse)";

const NO_SHADOW = "0 0 #0000";

const fieldState = create({
  vars: {
    "--_field-text": {
      default: role.contentPrimary,
      [`${INVALID}:not(${DISABLED})`]: danger.content,
      [DISABLED]: role.contentDisabled,
    },
    "--_field-caret": {
      default: role.contentSecondary,
      [`${INVALID}:not(${DISABLED})`]: danger.content,
      [DISABLED]: role.contentDisabled,
    },
    "--_field-placeholder": {
      default: role.contentTertiary,
      [`${INVALID}:not(${DISABLED})`]: danger.placeholder,
      [DISABLED]: role.contentDisabled,
    },
    "--_field-icon": { default: role.contentTertiary, [DISABLED]: role.contentDisabled },
  },
});

const surface = create({
  base: {
    "--_field-stroke": {
      default: "var(--_field-rest-stroke)",
      [`${INVALID}:not(${POINTER_FOCUSED})`]: danger.strokeSubtle,
      [`${POINTER_FOCUSED}:not(${INVALID})`]: role.strokeSecondary,
      [`${INVALID}${POINTER_FOCUSED}`]: danger.strokeStrong,
    },
    "--_field-drop": { default: "var(--_field-rest-drop)", [INVALID]: NO_SHADOW },
    "--_field-focus-inner": { default: appearance.focusRing, [INVALID]: danger.strokeStrong },
    "--_field-focus-outer": { default: appearance.focusRing, [INVALID]: danger.strokeSubtle },
    "--_field-hover-layer": {
      default: role.layerHover,
      [INVALID]: `linear-gradient(${danger.fill}, ${danger.fill})`,
    },
    backgroundColor: {
      default: "var(--_field-rest-bg)",
      [`${INVALID}:not(${DISABLED})`]: danger.fill,
      [DISABLED]: role.fillTertiary,
    },
    backgroundImage: {
      default: "none",
      [`:hover:not(${FOCUSED}):not(${DISABLED})`]: { [media.hover]: "var(--_field-hover-layer)" },
      [`${INVALID}${FOCUSED}`]: "var(--_field-hover-layer)",
    },
    boxShadow: {
      default: `inset 0 0 0 ${strokeWidth.hairline} var(--_field-stroke), var(--_field-drop)`,
      [KEYBOARD_FOCUSED]: `inset 0 0 0 ${strokeWidth.hairline} var(--_field-focus-inner), 0 0 0 1px var(--_field-focus-outer), var(--_field-drop)`,
      [DISABLED]: "none",
    },
    outlineStyle: "solid",
    outlineColor: "transparent",
    outlineWidth: { default: 1, [KEYBOARD_FOCUSED]: 2 },
    outlineOffset: -1,
    transitionProperty: "color, background-color, box-shadow",
    transitionDuration: {
      default: motion.durationNormal,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
  },
  noFocusRing: {
    "--_field-focus-inner": "var(--_field-stroke)",
    "--_field-focus-outer": "transparent",
    outlineWidth: 1,
  },
});

const variants = create({
  raised: {
    "--_field-rest-bg": role.bgElevated,
    "--_field-rest-stroke": role.strokeTertiary,
    "--_field-rest-drop": shadow.shadowSm,
  },
  lifted: {
    "--_field-rest-bg": role.bgElevated,
    "--_field-rest-stroke": role.strokeQuaternary,
    "--_field-rest-drop": shadow.shadowLifted,
  },
  quiet: {
    "--_field-rest-bg": role.bgMutedTranslucent,
    "--_field-rest-stroke": role.strokeTertiary,
    "--_field-rest-drop": NO_SHADOW,
  },
  code: {
    "--_field-rest-bg": role.bgBase,
    "--_field-rest-stroke": role.strokeTertiary,
    "--_field-rest-drop": NO_SHADOW,
    "--_field-placeholder-font": type.fontSans,
    fontFamily: type.fontMono,
  },
});

const sizes = create({
  sm: {
    "--_input-height": control.heightSm,
    "--_input-radius": button.radiusSm,
    "--_input-padding-start": `calc(${space.s0_5} + 4px)`,
    "--_input-padding-end": space.s1,
    "--_input-icon-padding": `calc(${space.s2} + ${glyph.sm} + ${space.s1})`,
    "--_input-scale": "0.75",
    "--_input-font": type.fontSm,
    "--_input-leading": type.leadingSm,
    "--_textarea-min-height": "56px",
    "--_textarea-padding-block": space.s1,
    "--_textarea-padding-inline": space.s2,
    "--_textarea-radius": button.radiusSm,
  },
  md: {
    "--_input-height": control.heightMd,
    "--_input-radius": input.radiusMd,
    "--_input-padding-start": `calc(${input.insetMd} + 4px)`,
    "--_input-padding-end": input.paddingEndMd,
    "--_input-icon-padding": `calc(${space.s2} + ${glyph.md} + ${space.s1})`,
    "--_input-scale": "0.8125",
    "--_input-font": type.fontBase,
    "--_input-leading": type.leadingBase,
    "--_textarea-min-height": input.textareaMinHeightMd,
    "--_textarea-padding-block": input.textareaPaddingBlockMd,
    "--_textarea-padding-inline": `calc(${input.insetMd} + 4px)`,
    "--_textarea-radius": input.radiusMd,
  },
  lg: {
    "--_input-height": control.heightLg,
    "--_input-radius": input.radiusLg,
    "--_input-padding-start": `calc(${input.insetLg} + 4px)`,
    "--_input-padding-end": input.paddingEndLg,
    "--_input-icon-padding": `calc(${space.s2} + ${glyph.md} + ${space.s1_5})`,
    "--_input-scale": "0.8125",
    "--_input-font": type.fontBase,
    "--_input-leading": type.leadingBase,
    "--_textarea-min-height": input.textareaMinHeightLg,
    "--_textarea-padding-block": input.textareaPaddingBlockLg,
    "--_textarea-padding-inline": `calc(${input.insetLg} + 4px)`,
    "--_textarea-radius": "12px",
  },
  xl: {
    "--_input-height": control.heightXl,
    "--_input-radius": input.radiusXl,
    "--_input-padding-start": `calc(${input.insetXl} + 4px)`,
    "--_input-padding-end": input.paddingEndXl,
    "--_input-icon-padding": `calc(${space.s2} + ${glyph.lg} + ${space.s2})`,
    "--_input-scale": "0.8125",
    "--_input-font": type.fontBase,
    "--_input-leading": type.leadingBase,
    "--_textarea-min-height": input.textareaMinHeightXl,
    "--_textarea-padding-block": input.textareaPaddingBlockXl,
    "--_textarea-padding-inline": `calc(${input.insetXl} + 4px)`,
    "--_textarea-radius": "16px",
  },
});

const frame = create({
  base: {
    position: "relative",
    display: "inline-flex",
    alignItems: "center",
    boxSizing: "border-box",
    minWidth: 0,
    height: "var(--_input-height)",
    minHeight: target.min,
    paddingInlineStart: "var(--_input-padding-start)",
    paddingInlineEnd: "var(--_input-padding-end)",
    borderRadius: "var(--_input-radius)",
    fontSize: "var(--_input-font)",
    lineHeight: "var(--_input-leading)",
    letterSpacing: type.letterBase,
    verticalAlign: "middle",
    cursor: { default: "text", [DISABLED]: "not-allowed" },
    pointerEvents: { default: "auto", [DISABLED]: "none" },
    userSelect: { default: "auto", [DISABLED]: "none" },
  },
  group: { display: "flex", gap: space.s1_5, color: "var(--_field-icon)" },
  withIcon: { paddingInlineStart: "var(--_input-icon-padding)" },
  pill: { "--_input-radius": radius.pill },
  icon: {
    position: "absolute",
    insetBlock: 0,
    insetInlineStart: space.s2,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    color: "var(--_field-icon)",
    pointerEvents: "none",
  },
  slot: {
    display: "flex",
    flex: "1 1 auto",
    alignSelf: "stretch",
    minWidth: 0,
  },
});

const editable = create({
  base: {
    boxSizing: "border-box",
    minWidth: 0,
    margin: 0,
    padding: 0,
    borderStyle: "none",
    outlineStyle: "none",
    backgroundColor: "transparent",
    color: "var(--_field-text)",
    caretColor: "var(--_field-caret)",
    cursor: { default: "text", ":disabled": "not-allowed" },
    fontFamily: "inherit",
    fontSize: "inherit",
    fontWeight: "inherit",
    lineHeight: "inherit",
    letterSpacing: "inherit",
    "::placeholder": {
      color: "var(--_field-placeholder)",
      fontFamily: "var(--_field-placeholder-font)",
      opacity: 1,
      userSelect: "none",
    },
    "::file-selector-button": {
      marginInlineEnd: space.s2,
      padding: 0,
      borderStyle: "none",
      backgroundColor: "transparent",
      color: "var(--_field-text)",
      fontFamily: "inherit",
      fontSize: "inherit",
      fontWeight: type.weightMedium,
    },
  },
  control: {
    flex: { default: "1 1 auto", [COARSE]: "none" },
    alignSelf: "stretch",
    width: { default: "auto", [COARSE]: "calc(100% / var(--_input-scale))" },
    fontSize: { default: "inherit", [COARSE]: "calc(1em / var(--_input-scale))" },
    scale: { default: null, [COARSE]: "var(--_input-scale)" },
    transformOrigin: {
      default: null,
      [COARSE]: { default: "left center", ":dir(rtl)": "right center" },
    },
  },
  bare: {
    minHeight: target.min,
    appearance: "none",
    fontSize: { default: type.fontBase, [COARSE]: `max(16px, ${type.fontBase})` },
    lineHeight: type.leadingBase,
    letterSpacing: type.letterBase,
  },
  bareSm: {
    fontSize: { default: type.fontSm, [COARSE]: `max(16px, ${type.fontSm})` },
    lineHeight: type.leadingSm,
  },
});

const textarea = create({
  base: {
    display: "block",
    fieldSizing: "content",
    minWidth: target.min,
    height: "auto",
    minHeight: "var(--_textarea-min-height)",
    maxHeight: "12lh",
    paddingBlock: "var(--_textarea-padding-block)",
    paddingInline: "var(--_textarea-padding-inline)",
    borderRadius: "var(--_textarea-radius)",
    fontSize: { default: "var(--_input-font)", [COARSE]: "max(16px, var(--_input-font))" },
    lineHeight: "var(--_input-leading)",
    letterSpacing: type.letterBase,
    resize: "none",
  },
  bare: { paddingBlock: 0, paddingInline: 0, boxShadow: "none" },
});

const iconSizes: Record<InputSize, GlyphSize> = { sm: "sm", md: "md", lg: "md", xl: "lg" };

const OTHER_CONTROL = 'button, a[href], select, [role="button"], [contenteditable="true"]';

function fromOtherControl(event: MouseEvent<HTMLElement>): boolean {
  const { target: origin, currentTarget } = event;

  if (!(origin instanceof Element)) return true;

  const other = origin.closest(OTHER_CONTROL);

  return other !== null && currentTarget.contains(other);
}

function markPointerFocus(event: PointerEvent<HTMLElement>): void {
  if (!fromOtherControl(event)) event.currentTarget.dataset.pointerFocus = "";
}

function clearPointerFocus(event: FocusEvent<HTMLElement>): void {
  const next = event.relatedTarget;

  if (next instanceof Node && event.currentTarget.contains(next)) return;

  delete event.currentTarget.dataset.pointerFocus;
}

function focusOwnInput(event: MouseEvent<HTMLElement>): void {
  const { target: origin, currentTarget } = event;

  if (origin instanceof HTMLInputElement || fromOtherControl(event)) return;

  const own = currentTarget.querySelector<HTMLInputElement>(
    ':scope > input, :scope > [data-slot="input-control"] > input',
  );

  if (own === null || own.disabled) return;

  event.preventDefault();
  own.focus();
}

interface InputGroupValue {
  readonly size: InputSize;
  readonly state: ControlState | undefined;
}

const InputGroupContext = createContext<InputGroupValue | undefined>(undefined);

type InputVariant = keyof typeof variants | "ghost" | "bare";

/** A one-line text field. Inside an `InputGroup` it drops its own frame and fills the group. */
export function Input({
  variant,
  size,
  state,
  icon,
  focusRing = true,
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<Omit<InputPrimitive.Props, "size" | "className" | "style">, Restyle<"Input">> & {
  readonly variant?: InputVariant;
  readonly size?: InputSize;
  readonly state?: ControlState;
  readonly icon?: IconName;
  readonly focusRing?: boolean;
}): ReactElement {
  const group = use(InputGroupContext);
  const control = { ...rest, state: state ?? group?.state };
  const attributes = controlStateAttributes(control);
  const resolvedSize = size ?? group?.size ?? "md";

  if (group !== undefined) {
    return (
      <span
        data-slot="input-control"
        {...mergeStyleProps(props(frame.slot, xstyle), className, style)}
      >
        <InputPrimitive
          data-slot="input"
          {...rest}
          {...attributes}
          {...props(editable.base, editable.control)}
        />
      </span>
    );
  }

  const resolvedVariant = variant ?? "raised";

  if (resolvedVariant === "bare") {
    return (
      <InputPrimitive
        data-slot="input"
        {...rest}
        {...attributes}
        {...mergeStyleProps(
          props(
            fieldState.vars,
            editable.base,
            editable.bare,
            resolvedSize === "sm" && editable.bareSm,
            xstyle,
          ),
          className,
          style,
        )}
      />
    );
  }

  return (
    <div
      data-slot="input-group"
      data-size={resolvedSize}
      data-state={controlState(control)}
      onMouseDown={focusOwnInput}
      onPointerDown={markPointerFocus}
      onBlur={clearPointerFocus}
      {...mergeStyleProps(
        props(
          fieldState.vars,
          frame.base,
          resolvedVariant !== "ghost" && [surface.base, variants[resolvedVariant]],
          sizes[resolvedSize],
          icon !== undefined && frame.withIcon,
          !focusRing && surface.noFocusRing,
          xstyle,
        ),
        className,
        style,
      )}
    >
      {icon !== undefined && (
        <span data-slot="input-icon" {...props(frame.icon)}>
          <Icon name={icon} size={iconSizes[resolvedSize]} />
        </span>
      )}
      <InputPrimitive
        data-slot="input"
        {...rest}
        {...attributes}
        {...props(editable.base, editable.control)}
      />
    </div>
  );
}

/** One field frame that holds an `Input` beside icons, buttons or a shortcut hint. */
export function InputGroup({
  variant = "raised",
  size = "md",
  state,
  focusRing = true,
  pill = false,
  xstyle,
  className,
  style,
  children,
  onMouseDown,
  onPointerDown,
  onBlur,
  ...rest
}: StyledProps<ComponentProps<"div">, Restyle<"InputGroup">> & {
  readonly variant?: keyof typeof variants | "ghost";
  readonly size?: InputSize;
  readonly state?: ControlState;
  readonly focusRing?: boolean;
  /** Fully rounded ends instead of the size's corner radius. */
  readonly pill?: boolean;
}): ReactElement {
  return (
    <div
      data-slot="input-group"
      data-size={size}
      data-state={state}
      {...rest}
      onMouseDown={(event) => {
        onMouseDown?.(event);

        if (!event.defaultPrevented) focusOwnInput(event);
      }}
      onPointerDown={(event) => {
        onPointerDown?.(event);
        markPointerFocus(event);
      }}
      onBlur={(event) => {
        onBlur?.(event);
        clearPointerFocus(event);
      }}
      {...mergeStyleProps(
        props(
          fieldState.vars,
          frame.base,
          frame.group,
          variant !== "ghost" && [surface.base, variants[variant]],
          sizes[size],
          pill && frame.pill,
          !focusRing && surface.noFocusRing,
          xstyle,
        ),
        className,
        style,
      )}
    >
      <InputGroupContext value={{ size, state }}>{children}</InputGroupContext>
    </div>
  );
}

/** A text field for several lines. It grows with its content up to 12 lines, then scrolls. */
export function Textarea({
  variant = "raised",
  size = "md",
  state,
  focusRing = true,
  xstyle,
  className,
  style,
  onPointerDown,
  onBlur,
  ...rest
}: StyledProps<ComponentProps<"textarea">, Restyle<"Textarea">> & {
  readonly variant?: InputVariant;
  readonly size?: InputSize;
  readonly state?: ControlState;
  readonly focusRing?: boolean;
}): ReactElement {
  const control = { ...rest, state };

  return (
    <textarea
      data-slot="textarea"
      data-state={controlState(control)}
      {...rest}
      {...controlStateAttributes(control)}
      onPointerDown={(event) => {
        onPointerDown?.(event);
        markPointerFocus(event);
      }}
      onBlur={(event) => {
        onBlur?.(event);
        clearPointerFocus(event);
      }}
      {...mergeStyleProps(
        props(
          fieldState.vars,
          editable.base,
          sizes[size],
          textarea.base,
          variant === "bare"
            ? textarea.bare
            : variant !== "ghost" && [surface.base, variants[variant]],
          !focusRing && surface.noFocusRing,
          xstyle,
        ),
        className,
        style,
      )}
    />
  );
}
