import type { SettingsSetting } from "@nyte-ai/sdk/server";
import { settingValue } from "@nyte-ai/sdk/view";

interface SettingsGroup {
  /** What the form section is headed with, or nothing on a page of one group from the server. */
  readonly title: string | undefined;
  readonly settings: readonly SettingsSetting[];
}

/** One page of server settings, pushed from Settings. */
export interface SettingsPage {
  readonly title: string;
  readonly groups: readonly SettingsGroup[];
}

const UNSECTIONED_PAGE = "General";

/** The page that shows the notification switches. */
export const NOTIFICATIONS_PAGE = "Notifications";

const NOTIFICATIONS_SWITCH = "notifications.enabled";

/** What a page's row in Settings says: whether notifications are on, for the Notifications page. */
export function pageSummary(page: SettingsPage): string {
  if (page.title !== NOTIFICATIONS_PAGE) return "";
  const enabled = page.groups
    .flatMap((group) => group.settings)
    .find((setting) => setting.id === NOTIFICATIONS_SWITCH);

  if (enabled === undefined) return "";

  return switchValue(enabled) ? "On" : "Off";
}

const SERVER_SOURCE = "server";

const FIELD_TYPES: ReadonlySet<SettingsSetting["type"]> = new Set([
  "switch",
  "text",
  "number",
  "integer",
  "choice",
  "secret",
]);

/**
 * The pages `settings.watch`'s settings show on, as the desktop places its own: one page per
 * `section`, in the order first named, each grouped by source in the order the server sent them.
 * A setting of a type the phone draws no field for is left out.
 */
export function settingPages(settings: readonly SettingsSetting[]): readonly SettingsPage[] {
  const pages = new Map<string, { source: string; settings: SettingsSetting[] }[]>();

  for (const setting of settings) {
    if (!FIELD_TYPES.has(setting.type)) continue;

    const page = setting.section?.trim() || UNSECTIONED_PAGE;
    const groups = pages.get(page) ?? [];
    const group = groups.find((entry) => entry.source === setting.source);

    if (group === undefined) groups.push({ source: setting.source, settings: [setting] });
    else group.settings.push(setting);
    pages.set(page, groups);
  }

  return [...pages].map(([title, groups]) => ({
    title,
    groups: groups.map((group) => ({
      title:
        group.source !== SERVER_SOURCE ? group.source : groups.length === 1 ? undefined : title,
      settings: group.settings,
    })),
  }));
}

/** A switch's state. */
export function switchValue(setting: SettingsSetting): boolean {
  return settingValue(setting) === true;
}

/** What a text, number or choice setting shows in its field. */
export function fieldText(setting: SettingsSetting): string {
  const value = settingValue(setting);

  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);

  return "";
}
