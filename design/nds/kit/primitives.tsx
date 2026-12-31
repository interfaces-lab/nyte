import "./base.ts";
import { Avatar as NdsAvatar, AvatarFallback } from "@nyte-ai/ui/avatar";
import type { AvatarSize, AvatarTone } from "@nyte-ai/ui/avatar";
import { Badge as NdsBadge } from "@nyte-ai/ui/badge";
import { Button as NdsButton } from "@nyte-ai/ui/button";
import { Checkbox as NdsCheckbox } from "@nyte-ai/ui/checkbox";
import { FileTypeIcon } from "@nyte-ai/ui/file-type-icon";
import { Icon as NdsIcon, ICON_NAMES } from "@nyte-ai/ui/icon";
import type { FilledIconName, IconName } from "@nyte-ai/ui/icon";
import { Input, Textarea as NdsTextarea } from "@nyte-ai/ui/input";
import { Kbd } from "@nyte-ai/ui/kbd";
import { Loader as NdsLoader } from "@nyte-ai/ui/loader";
import { Row as NdsRow } from "@nyte-ai/ui/row";
import { Spinner as NdsSpinner } from "@nyte-ai/ui/spinner";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type as typography } from "@nyte-ai/ui/styles/vars.stylex";
import { Switch as NdsSwitch } from "@nyte-ai/ui/switch";
import { Text } from "@nyte-ai/ui/text";
import type { ReactElement } from "react";

/** The names the NDS icon picker accepts. */
export type { IconName };

/** The desktop panel and filter indicators, compiled with their StyleX rules. */
export { FilterToggleIcon, PanelToggleIcon } from "@nyte-ai/ui/icon";

/** The tones shared by text and icon buttons. */
export type Tone = "neutral" | "primary" | "success" | "warning" | "danger";

/** Editable button labels, glyphs and appearance. */
export interface ButtonProps {
  label?: string;
  variant?: "ghost" | "outline" | "solid" | "link";
  size?: "2xs" | "xs" | "sm" | "md" | "lg" | "xl";
  tone?: Tone;
  icon?: IconName;
  iconEnd?: IconName;
  pill?: boolean;
  disabled?: boolean;
  loading?: boolean;
}

/** Draws an NDS button with the supplied label. */
export const Button = ({ label, ...rest }: ButtonProps): ReactElement => (
  <NdsButton {...rest}>{label}</NdsButton>
);

/** An icon button takes a single glyph. */
export interface IconButtonProps extends Omit<ButtonProps, "iconEnd" | "icon"> {
  icon?: IconName;
}

/** Uses the button label as its accessible name. */
export const IconButton = ({
  label = "",
  icon = "plus",
  ...rest
}: IconButtonProps): ReactElement => (
  <NdsButton {...rest} iconOnly icon={icon} aria-label={label} />
);

/** The branch or host shown below a composer. */
export interface ContextChipProps {
  icon?: "git-branch" | "laptop";
  label?: string;
  labelWidth?: number;
}

/** Fits the desktop footer button to its layer, keeping the chevron visible. */
export function ContextChip({
  icon = "git-branch",
  label,
  labelWidth,
}: ContextChipProps): ReactElement {
  return (
    <NdsButton size="xs" variant="ghost" style={{ marginBlock: 0, minWidth: 0, width: "100%" }}>
      <NdsIcon name={icon} size="xs" />
      <span
        style={{
          display: "block",
          maxWidth: labelWidth,
          minWidth: 0,
          overflow: "hidden",
          textOverflow: "ellipsis",
        }}
      >
        {label}
      </span>
      <NdsIcon name="chevron-down" size="2xs" style={{ color: role.contentTertiary }} />
    </NdsButton>
  );
}

/** The icon picker exposes the glyph, size and optional color. */
export interface IconProps {
  name?: IconName;
  size?: "2xs" | "xs" | "sm" | "md" | "lg";
  color?: string;
}

/** Draws an outlined glyph in its enclosing control's color or a supplied token. */
export const Icon = ({ name = "folder", size, color }: IconProps): ReactElement => (
  <NdsIcon name={name} size={size} style={{ color }} />
);

/** Only glyphs with a filled counterpart can use the filled style. */
export interface FilledIconProps extends Omit<IconProps, "name"> {
  name?: FilledIconName;
}

/** Draws a filled NDS glyph for a status or alert. */
export const FilledIcon = ({
  name = "bubble-question",
  size,
  color,
}: FilledIconProps): ReactElement => (
  <NdsIcon name={name} size={size} variant="filled" style={{ color }} />
);

/** A filename or path selects the file type. */
export interface FileIconProps {
  path?: string;
}

/** Maps a path to its shipped file icon. */
export const FileIcon = ({ path = "index.tsx" }: FileIconProps): ReactElement => (
  <FileTypeIcon path={path} />
);

/** The status letter and semantic tone shown in a file list. */
export interface FileStatusProps {
  label?: string;
  tone?: "success" | "warning" | "danger";
}

/** Uses the file row's compact type with the NDS code font. */
export function FileStatus({ label, tone }: FileStatusProps): ReactElement {
  return (
    <Text size="sm" tone={tone} weight="medium" style={{ fontFamily: typography.fontMono }}>
      {label}
    </Text>
  );
}

/** Draws nonzero changes in tabular figures with the active NDS tones. */
export function ChangeStats({ added, removed }: { added: number; removed: number }): ReactElement {
  return (
    <span style={{ display: "inline-flex", gap: space.s1_5 }}>
      {added > 0 && (
        <Text size="sm" tone="success" tabular>
          +{added}
        </Text>
      )}
      {removed > 0 && (
        <Text size="sm" tone="danger" tabular>
          -{removed}
        </Text>
      )}
    </span>
  );
}

/** Text field controls exposed to the inspector. */
export interface TextFieldProps {
  value?: string;
  placeholder?: string;
  size?: "sm" | "md" | "lg" | "xl";
  variant?: "raised" | "quiet" | "code";
  type?: "text" | "search";
  icon?: IconName;
  disabled?: boolean;
}

/** Seeds the input with the inspector value. */
export const TextField = ({ value, placeholder, ...rest }: TextFieldProps): ReactElement => (
  <Input
    {...rest}
    aria-label={placeholder ?? "Field"}
    placeholder={placeholder}
    defaultValue={value}
  />
);

/** Options for a multiline input in an Elyx frame. */
export interface TextareaProps {
  placeholder?: string;
  size?: TextFieldProps["size"];
  rows?: number;
  variant?: TextFieldProps["variant"];
}

/** Sizes the shipped textarea to its layer. */
export function Textarea({ placeholder, ...rest }: TextareaProps): ReactElement {
  return (
    <NdsTextarea
      {...rest}
      aria-label={placeholder}
      placeholder={placeholder}
      style={{ width: "100%", height: "100%" }}
    />
  );
}

/** The checked and disabled states common to switches and checkboxes. */
export interface SwitchProps {
  checked?: boolean;
  disabled?: boolean;
}

const noop = (): void => undefined;

/** Renders the switch in the chosen state. */
export const Switch = (input: SwitchProps): ReactElement => (
  <NdsSwitch {...input} label="Switch" onCheckedChange={noop} />
);

/** Renders the checkbox in the chosen state. */
export const Checkbox = (input: SwitchProps): ReactElement => (
  <NdsCheckbox {...input} aria-label="Checkbox" onCheckedChange={noop} />
);

/** The initials, tone and size of an avatar without a photo. */
export interface AvatarProps {
  initials?: string;
  tone?: AvatarTone;
  size?: AvatarSize;
}

/** Uses the shipped avatar fallback for a person identified by initials. */
export function Avatar({ initials, tone, size }: AvatarProps): ReactElement {
  return (
    <NdsAvatar size={size} tone={tone}>
      <AvatarFallback>{initials}</AvatarFallback>
    </NdsAvatar>
  );
}

/** A badge label, optional leading icon and status tone. */
export interface BadgeProps {
  label?: string;
  icon?: IconName;
  tone?: "neutral" | "info" | "success" | "warning" | "danger";
}

/** Renders the badge with its NDS tone. */
export const Badge = ({ label, tone, icon }: BadgeProps): ReactElement => (
  <NdsBadge tone={tone}>
    {icon !== undefined && <NdsIcon name={icon} size="2xs" />}
    {label}
  </NdsBadge>
);

/** A shortcut uses one space between keys. */
export interface ShortcutProps {
  keys?: string;
}

/** Draws one keycap for each key in the shortcut. */
export const Shortcut = ({ keys = "⌘ K" }: ShortcutProps): ReactElement => (
  <Kbd keys={keys.split(" ")} />
);

/** Uses the still phase of the NDS working moon in the supplied ink. */
export function Spinner({ color }: { color?: string }): ReactElement {
  return <NdsSpinner style={{ color }} />;
}

/** Shows the ring for a pending operation. */
export const Loader = (): ReactElement => <NdsLoader />;

/** A list row takes a label, optional detail, icon and selection state. */
export interface RowProps {
  label?: string;
  detail?: string;
  icon?: IconName;
  selected?: boolean;
}

/** Places the optional glyph and detail on either side of the row label. */
export const Row = ({ label, detail, icon, selected }: RowProps): ReactElement => (
  <NdsRow selected={selected}>
    {icon !== undefined && (
      <NdsRow.Leading>
        <NdsIcon name={icon} size="sm" />
      </NdsRow.Leading>
    )}
    <NdsRow.Label>{label}</NdsRow.Label>
    {detail !== undefined && <NdsRow.Meta>{detail}</NdsRow.Meta>}
  </NdsRow>
);

const sheet = {
  display: "grid",
  gridTemplateColumns: "repeat(4, 1fr)",
  gap: "14px 12px",
  width: "100%",
} as const;
const cell = { display: "flex", alignItems: "center", gap: 8, fontSize: 12 } as const;

/** Pairs each NDS icon with its picker name. */
export const IconSheet = (): ReactElement => (
  <div style={sheet}>
    {ICON_NAMES.map((name) => (
      <span key={name} style={cell}>
        <NdsIcon name={name} size="md" />
        {name}
      </span>
    ))}
  </div>
);

const FILES =
  "index.ts app.tsx main.js theme.css styles.scss index.html package.json README.md main.go lib.rs main.py App.swift app.rb main.c main.cpp App.vue App.svelte page.astro schema.graphql query.sql Dockerfile .gitignore config.yml notes.txt logo.svg photo.png archive.zip run.sh build.zig main.tf CLAUDE.md vite.config.ts tailwind.config.js bun.lock".split(
    " ",
  );

/** Pairs each sample path with its resolved file type. */
export const FileIconSheet = (): ReactElement => (
  <div style={sheet}>
    {FILES.map((path) => (
      <span key={path} style={cell}>
        <FileTypeIcon path={path} />
        {path}
      </span>
    ))}
  </div>
);
