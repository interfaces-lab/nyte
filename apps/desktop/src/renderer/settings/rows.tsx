import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@nyte-ai/ui/select";
import { SwitchField } from "@nyte-ai/ui/switch";
import type { SwitchFieldProps } from "@nyte-ai/ui/switch";
import type { PickerTriggerProps } from "@nyte-ai/ui/button";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { props } from "@stylexjs/stylex";
import type { ReactElement, ReactNode } from "react";
import { settingsPatterns } from "../theme/settings-patterns.stylex.ts";
import { settingsStyles } from "./settings.stylex.ts";

export const ROW_MARK = { "data-settings-row": "" } as const;

export function SettingsSection({
  title,
  description,
  preview,
  note,
  actions,
  children,
}: {
  readonly title?: string;
  readonly description?: string;
  readonly preview?: ReactNode;
  readonly note?: ReactNode;
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <section {...props(settingsPatterns.section, settingsStyles.section)}>
      {(title !== undefined || description !== undefined) && (
        <div {...props(settingsPatterns.sectionHeader)}>
          {title !== undefined && <h2 {...props(settingsPatterns.sectionTitle)}>{title}</h2>}
          {description !== undefined && (
            <p {...props(settingsPatterns.sectionDescription)}>{description}</p>
          )}
        </div>
      )}
      <div {...props(settingsPatterns.group)}>
        {preview !== undefined && (
          <div inert data-settings-preview {...props(settingsPatterns.preview, hairline.ringAfter)}>
            {preview}
          </div>
        )}
        {children}
      </div>
      {(note !== undefined || actions !== undefined) && (
        <div {...props(settingsPatterns.under)}>
          {note !== undefined && <p {...props(settingsPatterns.note)}>{note}</p>}
          {actions !== undefined && <div {...props(settingsPatterns.actions)}>{actions}</div>}
        </div>
      )}
    </section>
  );
}

export function SettingsRow({
  title,
  description,
  controlWidth = "standard",
  detail,
  children,
}: {
  readonly title: ReactNode;
  readonly description?: string;
  readonly controlWidth?: "standard" | "wide";
  readonly detail?: ReactNode;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <div
      {...ROW_MARK}
      {...props(
        settingsPatterns.rowRule,
        settingsPatterns.row,
        settingsPatterns.rowMinHeight,
        detail !== undefined && settingsPatterns.rowDetailed,
      )}
    >
      <span {...props(settingsPatterns.rowCopy)}>
        <span {...props(settingsPatterns.rowTitle)}>{title}</span>
        {description !== undefined && (
          <span {...props(settingsPatterns.rowDescription)}>{description}</span>
        )}
      </span>
      <span
        {...props(
          settingsPatterns.rowControl,
          controlWidth === "wide" && settingsPatterns.rowControlWide,
        )}
      >
        {children}
      </span>
      {detail !== undefined && <div {...props(settingsPatterns.rowDetail)}>{detail}</div>}
    </div>
  );
}

export function SettingsSwitchRow({
  title,
  ...rest
}: Omit<SwitchFieldProps, "label" | "xstyle"> & { readonly title: string }): ReactElement {
  return (
    <div {...ROW_MARK} {...props(settingsPatterns.rowRule, settingsPatterns.rowFrame)}>
      <SwitchField {...rest} label={title} xstyle={settingsPatterns.row} />
    </div>
  );
}

interface Option<T extends string> {
  readonly value: T;
  readonly label: string;
}

export function OptionSelect<T extends string>({
  label,
  options,
  value,
  disabled,
  placeholder,
  width,
  xstyle,
  onValueChange,
}: {
  readonly label: string;
  readonly options: readonly Option<T>[];
  readonly value: NoInfer<T> | null;
  readonly disabled?: boolean;
  readonly placeholder?: string;
  readonly width?: PickerTriggerProps["width"];
  readonly xstyle?: PickerTriggerProps["xstyle"];
  readonly onValueChange: (value: T) => void;
}): ReactElement {
  return (
    <Select
      items={options}
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        if (next !== null) onValueChange(next);
      }}
    >
      <SelectTrigger aria-label={label} width={width} xstyle={xstyle}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value} label={option.label}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
