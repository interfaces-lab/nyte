import type { SettingsSection as DeclaredSection } from "@nyte-ai/sdk/server";
import { ICON_NAMES } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import type { SettingsGroup } from "./placement.ts";
import { SETTINGS_PAGES } from "./pages.tsx";
import type { SettingsGroupName, SettingsPageInfo } from "./pages.tsx";

/** One of the app's own pages. */
export type SettingsSection = keyof typeof SETTINGS_PAGES;

/** A page the server named: the `section` its settings gave. */
export type CustomSection = `page:${string}`;

/** Whatever Settings can show: one of the app's pages, or a page the server named. */
export type OpenSection = SettingsSection | CustomSection;

const SERVER_KEPT = "Kept by the server, so every device paired with it shares these.";

const SETTINGS_GROUPS: readonly {
  readonly name: SettingsGroupName;
  readonly title: string;
  readonly scope: string;
}[] = [
  { name: "this-mac", title: "This Mac", scope: "Nyte and Nyte Code on this Mac." },
  { name: "all-devices", title: "All Devices", scope: SERVER_KEPT },
  { name: "server", title: "Server", scope: SERVER_KEPT },
];

const PAGE_GROUPS: Readonly<
  Record<string, { readonly group: SettingsGroupName; readonly before?: SettingsSection }>
> = {
  "Web Search": { group: "all-devices" },
  Notifications: { group: "all-devices" },
  Push: { group: "all-devices" },
  Storage: { group: "server", before: "usage" },
  Terminal: { group: "server", before: "usage" },
};

const CUSTOM = "page:";

export function customSection(title: string): CustomSection {
  return `${CUSTOM}${title}`;
}

export function namesCustomSection(value: string): value is CustomSection {
  return value.startsWith(CUSTOM) && value.length > CUSTOM.length;
}

export function readCustomSection(section: CustomSection): string {
  return section.slice(CUSTOM.length);
}

function namesSettingsSection(value: string): value is SettingsSection {
  return Object.hasOwn(SETTINGS_PAGES, value);
}

const APP_SECTIONS: readonly SettingsSection[] =
  Object.keys(SETTINGS_PAGES).filter(namesSettingsSection);

/** The page `value` names, from a window, the address or what was kept, or nothing it can show. */
export function readOpenSection(value: string | null | undefined): OpenSection | undefined {
  if (value === null || value === undefined) return undefined;
  if (namesSettingsSection(value) || namesCustomSection(value)) return value;

  return undefined;
}

/** The app's page a server setting's `section` names, by the page's ID or its title. */
export function sectionNamed(name: string): SettingsSection | undefined {
  if (namesSettingsSection(name)) return name;

  return APP_SECTIONS.find((id) => SETTINGS_PAGES[id].title === name);
}

export interface NavigationEntry {
  readonly to: OpenSection;
  readonly icon: IconName;
  readonly title: string;
  /** Where the page's settings apply, the line under its title. */
  readonly scope: string;
  readonly keywords: readonly string[];
}

export interface NavigationGroup {
  /** The group's label; the pages the app doesn't place come last, with none. */
  readonly title: string | undefined;
  readonly entries: readonly NavigationEntry[];
}

/**
 * The sidebar's groups: the app's pages with the server's pages placed among them, then any page
 * the server named that this app doesn't place. A server page shows the icon its declarer gave its
 * section, and search finds it by the titles of its settings too.
 */
export function settingsNavigation(
  pages: ReadonlyMap<string, readonly SettingsGroup[]>,
  sections: readonly DeclaredSection[],
): readonly NavigationGroup[] {
  const serverPage = (title: string, scope: string): NavigationEntry => {
    const icon = sections.find((section) => section.title === title)?.icon;

    return {
      to: customSection(title),
      icon: icon !== undefined && ICON_NAMES.includes(icon) ? icon : "settings",
      title,
      scope,
      keywords: (pages.get(title) ?? []).flatMap((owner) =>
        owner.settings.map((setting) => setting.title.toLocaleLowerCase()),
      ),
    };
  };

  const groups = SETTINGS_GROUPS.map(({ name, title, scope }) => {
    const entries: NavigationEntry[] = APP_SECTIONS.flatMap((id) => {
      const info: SettingsPageInfo = SETTINGS_PAGES[id];

      return info.group === name
        ? [
            {
              to: id,
              icon: info.icon,
              title: info.title,
              scope: info.scope ?? scope,
              keywords: info.keywords,
            },
          ]
        : [];
    });

    for (const [page, place] of Object.entries(PAGE_GROUPS)) {
      if (place.group !== name || !pages.has(page)) continue;
      const at = entries.findIndex((entry) => entry.to === place.before);

      entries.splice(at === -1 ? entries.length : at, 0, serverPage(page, scope));
    }

    return { title, entries };
  });

  const unplaced = [...pages.keys()]
    .filter((page) => !Object.hasOwn(PAGE_GROUPS, page))
    .map((page) => serverPage(page, SERVER_KEPT));

  return [...groups, { title: undefined, entries: unplaced }].filter(
    (group) => group.entries.length > 0,
  );
}

/**
 * The page the window shows when `kept` is asked for: that page, or while the server's settings
 * load, nothing for a server page it may yet name; otherwise the first page.
 */
export function shownPage(
  navigation: readonly NavigationGroup[],
  kept: string,
  loaded: boolean,
): NavigationEntry | undefined {
  const entries = navigation.flatMap((group) => group.entries);
  const asked = readOpenSection(kept);
  const found = entries.find((entry) => entry.to === asked);

  if (found !== undefined) return found;

  return asked !== undefined && namesCustomSection(asked) && !loaded ? undefined : entries[0];
}
