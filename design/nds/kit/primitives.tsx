// NDS controls with plain props, so the inspector can edit them. Each draws the shipped component.
import "./base.ts";
import { Badge as NdsBadge } from "@nyte-ai/ui/badge";
import { Button as NdsButton } from "@nyte-ai/ui/button";
import { Checkbox as NdsCheckbox } from "@nyte-ai/ui/checkbox";
import { FileTypeIcon } from "@nyte-ai/ui/file-type-icon";
import { Icon as NdsIcon, ICON_NAMES } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import { Input } from "@nyte-ai/ui/input";
import { Kbd } from "@nyte-ai/ui/kbd";
import { Loader as NdsLoader } from "@nyte-ai/ui/loader";
import { Row as NdsRow } from "@nyte-ai/ui/row";
import { Switch as NdsSwitch } from "@nyte-ai/ui/switch";
import type { ReactElement } from "react";

const noop = (): void => undefined;

export type { IconName };
export type Tone = "neutral" | "primary" | "success" | "warning" | "danger";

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

export const Button = ({ label, ...rest }: ButtonProps): ReactElement => <NdsButton {...rest}>{label}</NdsButton>;

export interface IconButtonProps extends Omit<ButtonProps, "iconEnd" | "icon"> {
  icon?: IconName;
}

export const IconButton = ({ label = "", icon = "plus", ...rest }: IconButtonProps): ReactElement => (
  <NdsButton {...rest} iconOnly icon={icon} aria-label={label} />
);

export interface IconProps {
  name?: IconName;
  size?: "2xs" | "xs" | "sm" | "md" | "lg";
}

export const Icon = ({ name = "folder", size }: IconProps): ReactElement => <NdsIcon name={name} size={size} />;

export interface FileIconProps {
  path?: string;
}

export const FileIcon = ({ path = "index.tsx" }: FileIconProps): ReactElement => <FileTypeIcon path={path} />;

export interface TextFieldProps {
  value?: string;
  placeholder?: string;
  size?: "sm" | "md" | "lg" | "xl";
  icon?: IconName;
  disabled?: boolean;
}

export const TextField = ({ value, placeholder, ...rest }: TextFieldProps): ReactElement => (
  <Input {...rest} aria-label={placeholder ?? "Field"} placeholder={placeholder} defaultValue={value} />
);

export interface SwitchProps {
  checked?: boolean;
  disabled?: boolean;
}

export const Switch = (input: SwitchProps): ReactElement => <NdsSwitch {...input} aria-label="Switch" onCheckedChange={noop} />;

export const Checkbox = (input: SwitchProps): ReactElement => (
  <NdsCheckbox {...input} aria-label="Checkbox" onCheckedChange={noop} />
);

export interface BadgeProps {
  label?: string;
  tone?: "neutral" | "info" | "success" | "warning" | "danger";
}

export const Badge = ({ label, tone }: BadgeProps): ReactElement => <NdsBadge tone={tone}>{label}</NdsBadge>;

export interface ShortcutProps {
  /** The keys, with a space between each two. */
  keys?: string;
}

export const Shortcut = ({ keys = "⌘ K" }: ShortcutProps): ReactElement => <Kbd keys={keys.split(" ")} />;

export const Loader = (): ReactElement => <NdsLoader />;

export interface RowProps {
  label?: string;
  detail?: string;
  icon?: IconName;
  selected?: boolean;
}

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

const sheet = { display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: "14px 12px", width: "100%" } as const;
const cell = { display: "flex", alignItems: "center", gap: 8, fontSize: 12 } as const;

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
