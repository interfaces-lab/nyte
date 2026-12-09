import type { AriaAttributes } from "react";

export type ControlState = "default" | "invalid" | "disabled";

export interface ControlStateProps {
  readonly state?: ControlState;
  readonly disabled?: boolean;
  readonly "aria-disabled"?: AriaAttributes["aria-disabled"];
  readonly "aria-invalid"?: AriaAttributes["aria-invalid"];
}

export function controlState(control: ControlStateProps): ControlState {
  const ariaDisabled = control["aria-disabled"];

  if (
    control.state === "disabled" ||
    control.disabled === true ||
    ariaDisabled === true ||
    ariaDisabled === "true"
  ) {
    return "disabled";
  }

  const ariaInvalid = control["aria-invalid"];

  if (
    control.state === "invalid" ||
    (ariaInvalid !== undefined && ariaInvalid !== false && ariaInvalid !== "false")
  ) {
    return "invalid";
  }

  return "default";
}

export function controlStateAttributes(control: ControlStateProps): {
  "aria-invalid"?: AriaAttributes["aria-invalid"];
  disabled?: boolean;
} {
  return {
    "aria-invalid": control["aria-invalid"] ?? (control.state === "invalid" ? true : undefined),
    disabled: control.state === "disabled" ? true : control.disabled,
  };
}
