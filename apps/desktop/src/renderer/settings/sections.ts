import type { IconName } from "@nyte-ai/ui/icon";
import type { SettingsGroup } from "./placement.ts";
import { SETTINGS_PAGES } from "./pages.tsx";
import type { SettingsGroupName, SettingsPageInfo } from "./pages.tsx";

/** The id of one of the Settings window's pages. */
export type SettingsSection = keyof typeof SETTINGS_PAGES;

/**
 * A page id Settings retired. A window, a link or a stored page that names one opens the page its
 * settings moved to.
 */
type RetiredSection =
  | "themes"
  | "chats"
  | "developer"
  | "agents"
  | "providers"
  | "secrets"
  | "updates";

/**
 * A server settings section written as `page:<section>`, the form older links use. It opens the
 * page that shows that section.
 */
export type CustomSection = `page:${string}`;

/** Every page id Settings can be asked to show. */
export type OpenSection = SettingsSection | RetiredSection | CustomSection;

const RETIRED: Readonly<Record<RetiredSection, SettingsSection>> = {
  themes: "appearance",
  chats: "appearance",
  developer: "general",
  agents: "models",
  providers: "models",
  secrets: "models",
  updates: "general",
};

/**
 * The page each built-in server section shows on, for a setting that names no `page` of its own.
 * A section not listed here belongs to an extension and shows on the Extensions page.
 */
export const SECTION_PAGES: Readonly<Record<string, SettingsSection>> = {
  Agents: "server",
  Storage: "server",
  Notifications: "notifications",
  Push: "notifications",
  "Web Search": "models",
  Terminal: "appearance",
};

const CUSTOM = "page:";

function namesCustomSection(value: string): value is CustomSection {
  return value.startsWith(CUSTOM) && value.length > CUSTOM.length;
}

function namesSettingsSection(value: string): value is SettingsSection {
  return Object.hasOwn(SETTINGS_PAGES, value);
}

function namesRetiredSection(value: string): value is RetiredSection {
  return Object.hasOwn(RETIRED, value);
}

const APP_SECTIONS: readonly SettingsSection[] =
  Object.keys(SETTINGS_PAGES).filter(namesSettingsSection);

/**
 * Reads a page id that came from a window, the address or storage. Returns `undefined` when it is
 * missing or names nothing Settings can show.
 */
export function readOpenSection(value: string | null | undefined): OpenSection | undefined {
  if (value === null || value === undefined) return undefined;
  if (namesSettingsSection(value) || namesRetiredSection(value) || namesCustomSection(value)) {
    return value;
  }

  return undefined;
}

/**
 * The page that shows what `section` names: the page itself, the page a retired page's settings
 * moved to, or the page for a server section, which is Extensions when the section is unknown.
 */
export function sectionPage(section: OpenSection): SettingsSection {
  if (namesSettingsSection(section)) return section;
  if (namesRetiredSection(section)) return RETIRED[section];

  return SECTION_PAGES[section.slice(CUSTOM.length)] ?? "extensions";
}

/** One page in the Settings sidebar. */
export interface NavigationEntry {
  /** The page it opens. */
  readonly to: SettingsSection;
  readonly icon: IconName;
  readonly title: string;
  /** The line under the page's title, when its title alone doesn't say what it covers. */
  readonly scope?: string;
  /** Lowercase words that search matches the page by. */
  readonly keywords: readonly string[];
}

/** A group of pages in the Settings sidebar. */
export interface NavigationGroup {
  readonly name: SettingsGroupName;
  /** Its pages, in order. Never empty. */
  readonly entries: readonly NavigationEntry[];
}

const GROUPS: readonly SettingsGroupName[] = ["server", "this-mac", "shared", "data", "more"];

/**
 * Builds the sidebar's groups in order, drawn apart with no headings: the server, this Mac's
 * pages, the pages every device shares, usage and updates. Extensions shows only when an
 * extension declared settings. Each page's keywords include
 * the titles of the server settings `placed` on it, so search finds a page by its settings.
 */
export function settingsNavigation(
  placed: ReadonlyMap<SettingsSection, readonly SettingsGroup[]>,
): readonly NavigationGroup[] {
  return GROUPS.map((name) => ({
    name,
    entries: APP_SECTIONS.flatMap((id): NavigationEntry[] => {
      const info: SettingsPageInfo = SETTINGS_PAGES[id];
      const declared = placed.get(id) ?? [];

      if (info.group !== name || (id === "extensions" && declared.length === 0)) return [];

      return [
        {
          to: id,
          icon: info.icon,
          title: info.title,
          ...(info.scope === undefined ? {} : { scope: info.scope }),
          keywords: [
            ...info.keywords,
            ...declared.flatMap((group) => [
              ...(group.title === undefined ? [] : [group.title.toLocaleLowerCase()]),
              ...group.settings.map((setting) => setting.title.toLocaleLowerCase()),
            ]),
          ],
        },
      ];
    }),
  })).filter((group) => group.entries.length > 0);
}

/**
 * The page the window shows when `kept` is asked for. That is the page `kept` names, or the page
 * its settings moved to. While the server's settings load, Extensions gives `undefined`, since it
 * shows only once an extension declares settings. Anything else gives General.
 */
export function shownPage(
  navigation: readonly NavigationGroup[],
  kept: string,
  loaded: boolean,
): NavigationEntry | undefined {
  const entries = navigation.flatMap((group) => group.entries);
  const asked = readOpenSection(kept);
  const page = asked === undefined ? undefined : sectionPage(asked);
  const found = entries.find((entry) => entry.to === page);

  if (found !== undefined) return found;
  if (page === "extensions" && !loaded) return undefined;

  return entries.find((entry) => entry.to === "general") ?? entries[0];
}
