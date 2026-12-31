import {
  Avatar as BuiltAvatar,
  Badge as BuiltBadge,
  Button as BuiltButton,
  Checkbox as BuiltCheckbox,
  ContextChip as BuiltContextChip,
  FileIcon as BuiltFileIcon,
  FileIconSheet as BuiltFileIconSheet,
  FileStatus as BuiltFileStatus,
  FilledIcon as BuiltFilledIcon,
  FilterToggleIcon as BuiltFilterToggleIcon,
  Icon as BuiltIcon,
  IconButton as BuiltIconButton,
  IconSheet as BuiltIconSheet,
  Loader as BuiltLoader,
  PanelToggleIcon as BuiltPanelToggleIcon,
  Row as BuiltRow,
  Shortcut as BuiltShortcut,
  Spinner as BuiltSpinner,
  Switch as BuiltSwitch,
  Textarea as BuiltTextarea,
  TextField as BuiltTextField,
} from "../kit/out/primitives.js";
import type {
  AvatarProps,
  BadgeProps,
  ButtonProps,
  ContextChipProps,
  FileIconProps,
  FileStatusProps,
  FilledIconProps,
  IconButtonProps,
  IconProps,
  RowProps,
  ShortcutProps,
  SwitchProps,
  TextareaProps,
  TextFieldProps,
} from "../kit/primitives.tsx";

/** Places a labeled NDS button with editable size, tone and state. */
export function Button({ label = "Save Changes", ...rest }: ButtonProps) {
  return <BuiltButton label={label} {...rest} />;
}

/** Fills the width of a form with its NDS submit button. */
export function FullWidthButton({ label = "Commit", ...rest }: ButtonProps) {
  return (
    <div style={{ display: "grid", width: "100%" }}>
      <BuiltButton label={label} {...rest} />
    </div>
  );
}

/** Places an icon-only button with an accessible label. */
export function IconButton({ label = "Add", icon = "plus", ...rest }: IconButtonProps) {
  return <BuiltIconButton label={label} icon={icon} {...rest} />;
}

/** Shows a branch or host with the compact composer chevron. */
export function ContextChip({ label = "main", icon = "git-branch", labelWidth }: ContextChipProps) {
  return <BuiltContextChip label={label} icon={icon} labelWidth={labelWidth} />;
}

/** Draws an outlined NDS icon, optionally tinted with a color token. */
export function Icon({ name = "folder", color = "inherit", size = "md" }: IconProps) {
  return <BuiltIcon name={name} color={color} size={size} />;
}

/** Draws a solid status glyph with the same size and color inputs as Icon. */
export function FilledIcon({
  name = "bubble-question",
  color = "inherit",
  size = "md",
}: FilledIconProps) {
  return <BuiltFilledIcon name={name} color={color} size={size} />;
}

/** Shows the moving pane of the desktop panel toggle in its open or closed position. */
export function PanelToggleIcon({
  side = "left",
  visible = true,
  size = "md",
}: {
  side?: "left" | "right" | "bottom";
  visible?: boolean;
  size?: IconProps["size"];
}) {
  return <BuiltPanelToggleIcon side={side} visible={visible} size={size} />;
}

/** Shows the desktop filter icon at either end of its transition. */
export function FilterToggleIcon({ open = false }: { open?: boolean }) {
  return <BuiltFilterToggleIcon open={open} />;
}

/** Shows the working moon with the ink of the active task. */
export function Spinner({ color = "inherit" }: { color?: string }) {
  return <BuiltSpinner color={color} />;
}

/** Picks the file icon from the path in the inspector. */
export function FileIcon({ path = "index.tsx", ...rest }: FileIconProps) {
  return <BuiltFileIcon path={path} {...rest} />;
}

/** Shows a monospace status letter in the file row's tone. */
export function FileStatus({ label = "M", tone = "warning" }: FileStatusProps) {
  return <BuiltFileStatus label={label} tone={tone} />;
}

/** Places an NDS input with editable contents and placeholder. */
export function TextField({ placeholder = "Search", value, ...rest }: TextFieldProps) {
  return <BuiltTextField value={value} placeholder={placeholder} {...rest} />;
}

/** Fits a multiline NDS field to its layer, including code entry. */
export function Textarea({
  placeholder = "Description",
  size = "sm",
  rows = 2,
  variant = "raised",
}: TextareaProps) {
  return <BuiltTextarea placeholder={placeholder} rows={rows} size={size} variant={variant} />;
}

/** Shows the checked or unchecked switch. */
export function Switch({ checked = true, ...rest }: SwitchProps) {
  return <BuiltSwitch checked={checked} {...rest} />;
}

/** Shows the checked or unchecked checkbox. */
export function Checkbox({ checked = true, ...rest }: SwitchProps) {
  return <BuiltCheckbox checked={checked} {...rest} />;
}

/** Shows initials in the chosen avatar size and tone. */
export function Avatar({ initials = "M", size = "xs", tone = "green" }: AvatarProps) {
  return <BuiltAvatar initials={initials} size={size} tone={tone} />;
}

/** Shows a short status label in its chosen tone. */
export function Badge({ label = "Passing", tone, icon }: BadgeProps) {
  return <BuiltBadge label={label} tone={tone} icon={icon} />;
}

/** Draws the keys of a shortcut in order. */
export function Shortcut({ keys = "⌘ K", ...rest }: ShortcutProps) {
  return <BuiltShortcut keys={keys} {...rest} />;
}

/** Shows a list row with optional icon and detail. */
export function Row({ label = "Onboarding flow", detail, selected, icon }: RowProps) {
  return <BuiltRow label={label} detail={detail} selected={selected} icon={icon} />;
}

/** Shows the loading ring. */
export function Loader() {
  return <BuiltLoader />;
}

/** Lists available icons with their NDS names. */
export function IconSheet() {
  return <BuiltIconSheet />;
}

/** Lists file icons alongside sample filenames. */
export function FileIconSheet() {
  return <BuiltFileIconSheet />;
}
