import type { SettingsSetting } from "@nyte-ai/sdk/server";
import { sectionNamed } from "./sections.ts";
import type { SettingsSection } from "./sections.ts";

/** Settings on one page, grouped by the source that declares them, in the order the server sent them. */
export interface SettingsGroup {
  readonly owner: string;
  readonly settings: readonly SettingsSetting[];
}

export interface PlacedSettings {
  /** What the server added to each of the app's own pages. */
  readonly preset: ReadonlyMap<SettingsSection, readonly SettingsGroup[]>;
  /** The pages the server named itself, by title, in the order first named. */
  readonly custom: ReadonlyMap<string, readonly SettingsGroup[]>;
}

/** The app's page a setting with no `section` shows on, below the page's own settings. */
export const UNSECTIONED_PAGE: SettingsSection = "general";

const FIELD_TYPES: ReadonlySet<SettingsSetting["type"]> = new Set([
  "switch",
  "text",
  "number",
  "integer",
  "choice",
  "secret",
]);

/**
 * Where each setting `settings.watch` declares shows in Settings, read from the setting's
 * `section`:
 *
 * - the ID or title of one of this app's pages: on that page;
 * - any other text: on a page of its own under that title, shared by every setting naming it;
 * - nothing: on the app's General page.
 *
 * Only settings of a type this client draws a field for are placed.
 */
export function placeSettings(settings: readonly SettingsSetting[]): PlacedSettings {
  const preset = new Map<SettingsSection, SettingsGroup[]>();
  const custom = new Map<string, SettingsGroup[]>();

  const place = <Key>(
    pages: Map<Key, SettingsGroup[]>,
    key: Key,
    setting: SettingsSetting,
  ): void => {
    const groups = pages.get(key) ?? [];
    const group = groups.find((entry) => entry.owner === setting.source);

    pages.set(
      key,
      group === undefined
        ? [...groups, { owner: setting.source, settings: [setting] }]
        : groups.map((entry) =>
            entry === group ? { ...entry, settings: [...entry.settings, setting] } : entry,
          ),
    );
  };

  for (const setting of settings) {
    if (!FIELD_TYPES.has(setting.type)) continue;

    const section = setting.section?.trim() ?? "";

    if (section === "") {
      place(preset, UNSECTIONED_PAGE, setting);

      continue;
    }

    const page = sectionNamed(section);

    if (page !== undefined) {
      place(preset, page, setting);

      continue;
    }

    place(custom, section, setting);
  }

  return { preset, custom };
}
