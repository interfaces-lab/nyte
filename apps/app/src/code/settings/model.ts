import type { IconName } from "@nyte-ai/ui/icon";
import type { ComponentType } from "react";
import type { CodeFont } from "../../theme/fonts.ts";
import type { DeviceSetting } from "./device.ts";

/** What has to be on for a section or setting to show: today only Developer Mode. */
export type Requirement = "developer";

interface Option<T extends string> {
  readonly value: T;
  readonly label: string;
}

/** How a setting is changed: a control bound to a device setting, or a view drawn from the server's API. */
export type Control =
  | { readonly kind: "switch"; readonly setting: DeviceSetting<boolean> }
  | {
      readonly kind: "choice";
      readonly setting: DeviceSetting<string>;
      readonly options: readonly [Option<string>, ...Option<string>[]];
    }
  | {
      readonly kind: "number";
      readonly setting: DeviceSetting<number>;
      readonly min: number;
      readonly max: number;
    }
  | { readonly kind: "font"; readonly setting: DeviceSetting<CodeFont> }
  | { readonly kind: "view"; readonly View: ComponentType<{ readonly entry: SettingsEntry }> };

/** A choice among `options` for `setting`: a value that is none of them is not set. */
export function choice<T extends string>(
  setting: DeviceSetting<T>,
  options: readonly [Option<T>, ...Option<T>[]],
): Control {
  return {
    kind: "choice",
    options,
    setting: {
      key: setting.key,
      get: setting.get,
      subscribe: setting.subscribe,
      set: (value: string) => {
        const picked = options.find((option) => option.value === value);

        if (picked !== undefined) setting.set(picked.value);
      },
    },
  };
}

/** One setting, as Rex's settings reference lists one: a name, what it does, the words that find it, and how it's changed. */
export interface SettingsEntry {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly keywords: readonly string[];
  readonly needs?: Requirement;
  /** The switch that has to be on for this setting to show. */
  readonly shownWhile?: DeviceSetting<boolean>;
  readonly control: Control;
}

export interface SettingsSection {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly keywords: readonly string[];
  readonly needs?: Requirement;
  readonly entries: readonly SettingsEntry[];
}

export interface SettingsCategory {
  readonly id: string;
  readonly title: string;
  readonly icon: IconName;
  readonly sections: readonly SettingsSection[];
}

/** Every setting, by category and section. */
export type SettingsCatalog = readonly SettingsCategory[];

/** A setting search found, and where it lives. */
export interface Found {
  readonly category: SettingsCategory;
  readonly section: SettingsSection;
  readonly entry: SettingsEntry;
}

/** What is on, for `needs`: whether Developer Mode is. */
export interface Unlocked {
  readonly developer: boolean;
}

/** Whether a section or setting shows, given what is on. */
export function shows(
  item: { readonly needs?: Requirement; readonly shownWhile?: DeviceSetting<boolean> },
  unlocked: Unlocked,
): boolean {
  if (item.needs === "developer" && !unlocked.developer) return false;

  return item.shownWhile === undefined || item.shownWhile.get();
}

/** Where a setting lives, as Rex's reference writes it: "In Settings > Editor > Typography." */
export function where(found: Pick<Found, "category" | "section">): string {
  return `In Settings > ${found.category.title} > ${found.section.title}.`;
}

function words(text: string): string {
  return text.toLocaleLowerCase();
}

/**
 * The settings that match every word of `query`, in catalog order. A word matches a setting's
 * title, description or keywords, or its section's title or keywords, or its category's title.
 */
export function search(
  catalog: SettingsCatalog,
  query: string,
  unlocked: Unlocked,
): readonly Found[] {
  const terms = words(query).split(/\s+/u).filter(Boolean);

  if (terms.length === 0) return [];

  return catalog.flatMap((category) =>
    category.sections.flatMap((section) =>
      shows(section, unlocked)
        ? section.entries.flatMap((entry) => {
            if (!shows(entry, unlocked)) return [];
            const haystack = words(
              [
                entry.title,
                entry.description,
                ...entry.keywords,
                section.title,
                ...section.keywords,
                category.title,
              ].join("\n"),
            );

            return terms.every((term) => haystack.includes(term))
              ? [{ category, section, entry }]
              : [];
          })
        : [],
    ),
  );
}
