import type { IconName } from "@nyte-ai/ui/icon";
import type { SettingsGroup } from "./placement.ts";
import { SETTINGS_PAGES } from "./pages.tsx";
import type { SettingsGroupName, SettingsPageInfo } from "./pages.tsx";

export type SettingsSection = keyof typeof SETTINGS_PAGES;

type RetiredSection =
  | "themes"
  | "chats"
  | "developer"
  | "agents"
  | "providers"
  | "secrets"
  | "updates";

export type CustomSection = `page:${string}`;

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

export function readOpenSection(value: string | null | undefined): OpenSection | undefined {
  if (value === null || value === undefined) return undefined;
  if (namesSettingsSection(value) || namesRetiredSection(value) || namesCustomSection(value)) {
    return value;
  }

  return undefined;
}

export function sectionPage(section: OpenSection): SettingsSection {
  if (namesSettingsSection(section)) return section;
  if (namesRetiredSection(section)) return RETIRED[section];

  return SECTION_PAGES[section.slice(CUSTOM.length)] ?? "extensions";
}

export interface NavigationEntry {
  readonly to: SettingsSection;
  readonly icon: IconName;
  readonly title: string;
  readonly scope?: string;
  readonly keywords: readonly string[];
}

export interface NavigationGroup {
  readonly name: SettingsGroupName;
  readonly entries: readonly NavigationEntry[];
}

const GROUPS: readonly SettingsGroupName[] = ["server", "this-mac", "shared", "data", "more"];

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
