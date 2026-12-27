// NDS controls to place on a screen. Each draws the shipped component, and `look` dresses it in one of the app's themes.
import type { ReactNode } from "react";
import * as built from "../../../nds/kit/out/primitives.js";
import type { BadgeProps, ButtonProps, IconButtonProps, IconProps, ShortcutProps, SwitchProps } from "../../../nds/kit/primitives.tsx";
import { LOOKS } from "../kit/out/looks.js";

type Look = "nyte" | "linear" | "vercel" | "claude" | "vesper";
interface Dressed {
  look?: Look;
}

const dress = (look: Look, drawn: ReactNode) => <div style={{ display: "inline-flex", ...LOOKS[look] }}>{drawn}</div>;

export function Button({ label = "Continue", look = "nyte", ...rest }: ButtonProps & Dressed) {
  return dress(look, <built.Button label={label} {...rest} />);
}

export function IconButton({ label = "Close", icon = "x", look = "nyte", ...rest }: IconButtonProps & Dressed) {
  return dress(look, <built.IconButton label={label} icon={icon} {...rest} />);
}

export function Icon({ name = "folder", look = "nyte", ...rest }: IconProps & Dressed) {
  return dress(look, <span style={{ display: "inline-flex", color: "var(--nyte-content-primary)" }}><built.Icon name={name} {...rest} /></span>);
}

export function Switch({ checked = true, look = "nyte", ...rest }: SwitchProps & Dressed) {
  return dress(look, <built.Switch checked={checked} {...rest} />);
}

export function Checkbox({ checked = true, look = "nyte", ...rest }: SwitchProps & Dressed) {
  return dress(look, <built.Checkbox checked={checked} {...rest} />);
}

export function Badge({ label = "New", look = "nyte", ...rest }: BadgeProps & Dressed) {
  return dress(look, <built.Badge label={label} {...rest} />);
}

export function Shortcut({ keys = "⏎", look = "nyte", ...rest }: ShortcutProps & Dressed) {
  return dress(look, <built.Shortcut keys={keys} {...rest} />);
}
