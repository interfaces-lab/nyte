import { Checkbox as CheckboxPrimitive } from "@base-ui/react/checkbox";
import { create, props } from "@stylexjs/stylex";
import type { ComponentProps, ReactElement } from "react";

import { focus } from "./styles/a11y.stylex.ts";
import { checkbox, media, radius, space, target } from "./styles/schema.stylex.ts";
import { ControlField } from "./control-field.tsx";
import type { ControlFieldProps } from "./control-field.tsx";
import { mergeStyleProps } from "./style.ts";
import type { StyledProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { intent } from "./surface-theme.ts";
import { appearance, motion, role } from "./styles/vars.stylex.ts";
import { Icon } from "./icon.tsx";

const styles = create({
  target: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    width: `max(${target.min}, var(--_checkbox-size))`,
    height: `max(${target.min}, var(--_checkbox-size))`,
  },
  box: {
    position: "relative",
    width: "var(--_checkbox-size)",
    height: "var(--_checkbox-size)",
    "::before": {
      content: '""',
      position: "absolute",
      top: "50%",
      left: "50%",
      translate: "-50% -50%",
      width: `max(${target.min}, var(--_checkbox-size))`,
      height: `max(${target.min}, var(--_checkbox-size))`,
    },
    appearance: "none",
    boxSizing: "border-box",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    padding: 0,
    borderWidth: 1.5,
    borderStyle: "solid",
    borderRadius: checkbox.radius,
    borderColor: {
      default: "transparent",
      [media.forcedColors]: "CanvasText",
      "[data-unchecked]:not([data-indeterminate])": role.strokeSecondary,
      "[data-disabled][data-unchecked]:not([data-indeterminate])": {
        default: "transparent",
        [media.forcedColors]: "GrayText",
      },
    },
    backgroundColor: {
      default: role.bgControlSelected,
      "[data-unchecked]:not([data-indeterminate])": "transparent",
      "[data-disabled][data-unchecked]:not([data-indeterminate])": role.fillTertiary,
      ":hover:not([data-disabled])": {
        [media.hover]: role.bgControlSelectedHover,
      },
      ":hover:is([data-unchecked]:not([data-indeterminate])):not([data-disabled])": {
        [media.hover]: role.fillTertiary,
      },
      ":active:not([data-disabled])": role.bgControlSelectedPressed,
      ":active:is([data-unchecked]:not([data-indeterminate])):not([data-disabled])":
        role.fillSecondary,
    },
    color: role.contentOnControl,
    scale: {
      default: 1,
      ":active:not([data-disabled])": 0.97,
      "@media (prefers-reduced-motion: reduce)": 1,
    },
    opacity: {
      default: 1,
      "[data-disabled][data-checked]": 0.5,
      "[data-disabled][data-indeterminate]": 0.5,
    },
    transitionProperty: "background-color, color, scale",
    transitionDuration: {
      default: motion.durationNormal,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOutQuint,
    cursor: { default: appearance.cursorInteractive, "[data-disabled]": "default" },
  },
  focusOffset: { outlineOffset: space.s0_5 },
  md: { "--_checkbox-size": checkbox.sizeMd },
  lg: { "--_checkbox-size": checkbox.sizeLg },
  indicator: { display: "contents" },
  dash: {
    width: 8,
    height: 1,
    borderRadius: radius.pill,
    backgroundColor: "currentColor",
  },
  attention: {
    borderColor: role.contentAccent,
    color: role.contentAccent,
    "::after": {
      content: "''",
      width: 6,
      height: 6,
      borderRadius: radius.pill,
      backgroundColor: "currentColor",
    },
  },
});

/**
 * A checkbox with no label of its own. Name it with `aria-label`, or use `CheckboxField` for a
 * visible label.
 */
export function Checkbox({
  size = "md",
  attention = false,
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<Omit<CheckboxPrimitive.Root.Props, "children">, Restyle<"Checkbox">> & {
  readonly size?: "md" | "lg";
  readonly attention?: boolean;
}): ReactElement {
  return (
    <span {...props(styles.target, styles[size])}>
      <CheckboxPrimitive.Root
        data-slot="checkbox"
        {...rest}
        {...mergeStyleProps(
          props(
            intent.primary,
            styles.box,
            attention && [intent.warning, styles.attention],
            focus.ring,
            styles.focusOffset,
            xstyle,
          ),
          className,
          style,
        )}
      >
        <CheckboxPrimitive.Indicator
          {...props(styles.indicator)}
          render={(indicatorProps, state) => (
            <span {...indicatorProps}>
              {state.indeterminate ? (
                <span {...props(styles.dash)} />
              ) : (
                <Icon name="checkmark" size="xs" />
              )}
            </span>
          )}
        />
      </CheckboxPrimitive.Root>
    </span>
  );
}

/** A checkbox with a visible label beside it and an optional description under the label. */
export function CheckboxField({
  label,
  description,
  id,
  xstyle,
  className,
  style,
  ...rest
}: Omit<
  ComponentProps<typeof Checkbox>,
  "aria-label" | "aria-labelledby" | "nativeButton" | "className" | "style" | "xstyle"
> &
  ControlFieldProps<Restyle<"CheckboxField">>): ReactElement {
  return (
    <ControlField
      kind="checkbox"
      disabled={rest.disabled}
      field={{ label, description, id, xstyle, className, style }}
    >
      {(control) => <Checkbox {...rest} {...control} />}
    </ControlField>
  );
}
