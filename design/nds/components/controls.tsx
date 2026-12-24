// NDS controls to place on a screen. The inspector edits their props, and each draws the shipped component.
import * as built from "../kit/out/primitives.js";
import type {
  BadgeProps,
  ButtonProps,
  FileIconProps,
  IconButtonProps,
  IconProps,
  RowProps,
  ShortcutProps,
  SwitchProps,
  TextFieldProps,
} from "../kit/primitives.tsx";

export function Button({ label = "Save Changes", ...rest }: ButtonProps) {
  return <built.Button label={label} {...rest} />;
}

export function IconButton({ label = "Add", icon = "plus", ...rest }: IconButtonProps) {
  return <built.IconButton label={label} icon={icon} {...rest} />;
}

export function Icon({ name = "folder", ...rest }: IconProps) {
  return <built.Icon name={name} {...rest} />;
}

export function FileIcon({ path = "index.tsx", ...rest }: FileIconProps) {
  return <built.FileIcon path={path} {...rest} />;
}

export function TextField({ placeholder = "Search", ...rest }: TextFieldProps) {
  return <built.TextField placeholder={placeholder} {...rest} />;
}

export function Switch({ checked = true, ...rest }: SwitchProps) {
  return <built.Switch checked={checked} {...rest} />;
}

export function Checkbox({ checked = true, ...rest }: SwitchProps) {
  return <built.Checkbox checked={checked} {...rest} />;
}

export function Badge({ label = "Passing", ...rest }: BadgeProps) {
  return <built.Badge label={label} {...rest} />;
}

export function Shortcut({ keys = "⌘ K", ...rest }: ShortcutProps) {
  return <built.Shortcut keys={keys} {...rest} />;
}

export function Row({ label = "Onboarding flow", ...rest }: RowProps) {
  return <built.Row label={label} {...rest} />;
}

export function Loader() {
  return <built.Loader />;
}

export function IconSheet() {
  return <built.IconSheet />;
}

export function FileIconSheet() {
  return <built.FileIconSheet />;
}
