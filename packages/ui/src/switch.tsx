import { Switch as SwitchPrimitive } from "@base-ui/react/switch";
import { create, props } from "@stylexjs/stylex";
import type { ComponentProps, ReactElement } from "react";

import { focus } from "./styles/a11y.stylex.ts";
import { media, radius, switchControl, target } from "./styles/schema.stylex.ts";
import { ControlField } from "./control-field.tsx";
import type { ControlFieldProps } from "./control-field.tsx";
import { mergeStyleProps } from "./style.ts";
import type { StyledProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { intent } from "./surface-theme.ts";
import { appearance, motion, role, shadow } from "./styles/vars.stylex.ts";

const THUMB_TRAVEL = `calc(${switchControl.widthMd} - ${switchControl.knobMd} - ${switchControl.paddingMd} * 2)`;

const styles = create({
  target: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    width: `max(${target.min}, ${switchControl.widthMd})`,
    height: `max(${target.min}, ${switchControl.heightMd})`,
  },
  track: {
    "::before": {
      content: '""',
      position: "absolute",
      top: "50%",
      left: "50%",
      translate: "-50% -50%",
      width: `max(${target.min}, ${switchControl.widthMd})`,
      height: `max(${target.min}, ${switchControl.heightMd})`,
    },
    appearance: "none",
    boxSizing: "border-box",
    position: "relative",
    flexShrink: 0,
    boxShadow: "none",
    display: "inline-flex",
    alignItems: "center",
    width: switchControl.widthMd,
    height: switchControl.heightMd,
    padding: switchControl.paddingMd,
    borderStyle: "none",
    borderRadius: radius.pill,
    backgroundColor: {
      default: role.bgControl,
      ":hover:not([data-disabled])": {
        [media.hover]: role.bgControlHover,
      },
      ":active:not([data-disabled])": role.bgControlPressed,
      "[data-checked]": role.bgControlSelected,
      ":hover:is([data-checked]):not([data-disabled])": {
        [media.hover]: role.bgControlSelectedHover,
      },
      ":active:is([data-checked]):not([data-disabled])": role.bgControlSelectedPressed,
    },
    opacity: { default: 1, "[data-disabled]": 0.5 },
    transitionProperty: "background-color",
    transitionDuration: { default: motion.durationFast, ":active:not([data-disabled])": "0s" },
    transitionTimingFunction: motion.easeOut,
    cursor: { default: appearance.cursorInteractive, "[data-disabled]": "default" },
  },
  thumb: {
    display: "block",
    width: switchControl.knobMd,
    height: switchControl.knobMd,
    borderRadius: radius.pill,
    backgroundColor: role.contentOnControl,
    boxShadow: shadow.shadowSm,
    transform: {
      default: "translateX(0)",
      "[data-checked]": {
        default: `translateX(${THUMB_TRAVEL})`,
        ":dir(rtl)": `translateX(calc(${THUMB_TRAVEL} * -1))`,
      },
    },
    transitionProperty: "transform",
    transitionDuration: {
      default: motion.durationSlow,
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeInOutStrong,
  },
});

function SwitchControl({
  xstyle,
  className,
  style,
  ...rest
}: StyledProps<Omit<SwitchPrimitive.Root.Props, "children">, Restyle<"Switch">>): ReactElement {
  return (
    <span {...props(styles.target)}>
      <SwitchPrimitive.Root
        {...rest}
        {...mergeStyleProps(
          props(intent.primary, styles.track, focus.ring, xstyle),
          className,
          style,
        )}
      >
        <SwitchPrimitive.Thumb {...props(styles.thumb)} />
      </SwitchPrimitive.Root>
    </span>
  );
}

export function Switch({
  label,
  ...rest
}: ComponentProps<typeof SwitchControl> & { readonly label: string }): ReactElement {
  return <SwitchControl aria-label={label} {...rest} />;
}

export type SwitchFieldProps = Omit<
  ComponentProps<typeof SwitchControl>,
  "aria-label" | "aria-labelledby" | "nativeButton" | "className" | "style" | "xstyle"
> &
  ControlFieldProps<Restyle<"SwitchField">>;

export function SwitchField({
  label,
  description,
  id,
  xstyle,
  className,
  style,
  ...rest
}: SwitchFieldProps): ReactElement {
  return (
    <ControlField kind="switch" field={{ label, description, id, xstyle, className, style }}>
      {(control) => <SwitchControl {...rest} {...control} />}
    </ControlField>
  );
}
