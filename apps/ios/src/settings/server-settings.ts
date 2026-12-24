import type { SettingsSetting } from "@nyte-ai/sdk/server";
import { readAlertSettings, settingValue } from "@nyte-ai/sdk/view";

interface SettingsGroup {
  readonly title: string | undefined;
  readonly settings: readonly SettingsSetting[];
}

export interface SettingsPage {
  readonly title: string;
  readonly groups: readonly SettingsGroup[];
}

const UNSECTIONED_PAGE = "General";

export const NOTIFICATIONS_PAGE = "Notifications";

const NOTIFY_WHEN = "notifications.when";

export function pageSummary(page: SettingsPage): string {
  if (page.title !== NOTIFICATIONS_PAGE) return "";
  const settings = page.groups.flatMap((group) => group.settings);

  if (!settings.some((setting) => setting.id === NOTIFY_WHEN)) return "";

  return readAlertSettings(settings).notifications ? "On" : "Off";
}

const SERVER_SOURCE = "server";

const FIELD_TYPES: ReadonlySet<SettingsSetting["type"]> = new Set([
  "switch",
  "text",
  "number",
  "integer",
  "choice",
  "multiple",
  "secret",
]);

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

export function switchValue(setting: SettingsSetting): boolean {
  return settingValue(setting) === true;
}

export function fieldText(setting: SettingsSetting): string {
  const value = settingValue(setting);

  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);

  return "";
}
