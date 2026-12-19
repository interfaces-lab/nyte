import type { SettingsSetting } from "@nyte-ai/sdk/server";
import { SECTION_PAGES } from "./sections.ts";
import type { SettingsSection } from "./sections.ts";

/**
 * Server settings shown together on a page. On the app's pages a group holds the settings one
 * source declares. On Extensions it holds those under one section title.
 */
export interface SettingsGroup {
  /** Tells the groups on a page apart: the source, or `section:<title>` on Extensions. */
  readonly key: string;
  /** The group's heading, when the page has more than one kind to tell apart. */
  readonly title: string | undefined;
  /** The group's settings, in the order the server sent them. */
  readonly settings: readonly SettingsSetting[];
}

const SETTING_PAGES: ReadonlySet<string> = new Set<SettingsSection>([
  "general",
  "appearance",
  "models",
  "notifications",
  "server",
]);

const FIELD_TYPES: ReadonlySet<string> = new Set([
  "switch",
  "text",
  "number",
  "integer",
  "choice",
  "secret",
  "multiple",
]);

const DRAWN: ReadonlySet<string> = new Set([
  "agents.sleep",
  "agents.keep_awake",
  "agents.pause_on_sleep",
  "storage.snapshot_days",
  "notifications.when",
  "notifications.enabled",
  "notifications.waiting",
  "notifications.failed",
  "notifications.done",
  "notifications.subagents",
  "notifications.dock",
  "web.search.provider",
  "terminal.theme",
]);

/**
 * Whether a page draws the setting `id` with a control of its own rather than as a plain row. These
 * are the settings the server merged, under their old and new ids, the web search keys, and the
 * terminal theme, which the code theme replaces.
 */
export function drawnByPage(id: string): boolean {
  return DRAWN.has(id) || id.startsWith("web.search.key.");
}

function namesSettingPage(page: unknown): page is SettingsSection {
  return typeof page === "string" && SETTING_PAGES.has(page);
}

function declaredPage(setting: SettingsSetting): SettingsSection | undefined {
  const page: unknown = "page" in setting ? setting.page : undefined;

  return namesSettingPage(page) ? page : undefined;
}

/**
 * The page a server setting shows on. That is the page its `page` field names. A server that sends
 * no `page` gets the page its section maps to in {@link SECTION_PAGES}. Anything else shows on
 * Extensions.
 */
export function settingPage(setting: SettingsSetting): SettingsSection {
  return declaredPage(setting) ?? SECTION_PAGES[setting.section?.trim() ?? ""] ?? "extensions";
}

/**
 * Sorts the settings `settings.watch` declares onto Settings pages, in the order the server sent
 * them. On the app's pages they're grouped by the source that declares them. On Extensions they're
 * grouped by their section's title, or by their source when they have none. It skips settings of a
 * type this client has no field for, and those a page draws itself.
 */
export function placeSettings(
  settings: readonly SettingsSetting[],
): ReadonlyMap<SettingsSection, readonly SettingsGroup[]> {
  const pages = new Map<SettingsSection, SettingsGroup[]>();

  for (const setting of settings) {
    const kind: string = setting.type;

    if (!FIELD_TYPES.has(kind) || drawnByPage(setting.id)) continue;
    const page = settingPage(setting);
    const section = setting.section?.trim() ?? "";
    const key = page === "extensions" && section !== "" ? `section:${section}` : setting.source;
    const groups = pages.get(page) ?? [];
    const group = groups.find((entry) => entry.key === key);

    pages.set(
      page,
      group === undefined
        ? [
            ...groups,
            { key, title: section === "" ? setting.source : section, settings: [setting] },
          ]
        : groups.map((entry) =>
            entry === group ? { ...entry, settings: [...entry.settings, setting] } : entry,
          ),
    );
  }

  return pages;
}
