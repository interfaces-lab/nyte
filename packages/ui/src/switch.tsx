import { Switch as SwitchPrimitive } from "@base-ui/react/switch";
import { create, props, when } from "@stylexjs/stylex";
import type { ComponentProps, ReactElement } from "react";

import { focus } from "./styles/a11y.stylex.ts";
import { media, radius, space, switchControl, target } from "./styles/schema.stylex.ts";
import { switchRoot } from "./styles/switch.stylex.ts";
import { ControlField } from "./control-field.tsx";
import type { ControlFieldProps } from "./control-field.tsx";
import { mergeStyleProps } from "./style.ts";
import type { StyledProps } from "./style.ts";
import type { Restyle } from "./styles/contracts.ts";
import { intent } from "./surface-theme.ts";
import { appearance, motion, role, shadow } from "./styles/vars.stylex.ts";

const TRACK_INNER = `calc(${switchControl.widthMd} - ${switchControl.paddingMd} * 2)`;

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
    transitionDuration: {
      default: motion.durationFast,
      ":active:not([data-disabled])": "0s",
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
    cursor: { default: appearance.cursorInteractive, "[data-disabled]": "default" },
  },
  focusOffset: { outlineOffset: space.s0_5 },
  thumb: {
    display: "block",
    flexShrink: 0,
    width: {
      default: switchControl.knobMd,
      [when.ancestor(":hover:not([data-disabled])", switchRoot)]: {
        default: switchControl.knobMd,
        [media.hover]: `calc(${switchControl.knobMd} + 2px)`,
      },
      [when.ancestor(":active:not([data-disabled])", switchRoot)]:
        `calc(${switchControl.knobMd} + 3px)`,
      "@media (prefers-reduced-motion: reduce)": switchControl.knobMd,
    },
    height: switchControl.knobMd,
    borderRadius: radius.pill,
    backgroundColor: role.contentOnControl,
    boxShadow: shadow.shadowSm,
    transform: {
      default: "translateX(0)",
      "[data-checked]": {
        default: `translateX(calc(${TRACK_INNER} - 100%))`,
        ":dir(rtl)": `translateX(calc((${TRACK_INNER} - 100%) * -1))`,
      },
    },
    transitionProperty: "transform, width",
    transitionDuration: {
      default: motion.durationNormal,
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
        data-slot="switch"
        {...rest}
        {...mergeStyleProps(
          props(intent.primary, styles.track, switchRoot, focus.ring, styles.focusOffset, xstyle),
          className,
          style,
        )}
      >
        <SwitchPrimitive.Thumb data-slot="switch-thumb" {...props(styles.thumb)} />
      </SwitchPrimitive.Root>
    </span>
  );
}

/** A switch with no visible label. `label` becomes its accessible name. */
export function Switch({
  label,
  ...rest
}: ComponentProps<typeof SwitchControl> & { readonly label: string }): ReactElement {
  return <SwitchControl aria-label={label} {...rest} />;
}

/** The props of a labelled switch row: the switch's own plus `label`, `description` and `id`. */
export type SwitchFieldProps = Omit<
  ComponentProps<typeof SwitchControl>,
  "aria-label" | "aria-labelledby" | "nativeButton" | "className" | "style" | "xstyle"
> &
  ControlFieldProps<Restyle<"SwitchField">>;

/** A switch at the end of a row, with a visible label and an optional description at the start. */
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
    <ControlField
      kind="switch"
      disabled={rest.disabled}
      field={{ label, description, id, xstyle, className, style }}
    >
      {(control) => <SwitchControl {...rest} {...control} />}
    </ControlField>
  );
}
