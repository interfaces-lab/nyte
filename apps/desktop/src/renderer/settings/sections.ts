import type { SettingsSection as DeclaredSection } from "@nyte-ai/sdk/server";
import { ICON_NAMES } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import type { SettingsGroup } from "./placement.ts";

const GROUPS = ["look", "agents", "devices", "data"] as const;

type SettingsGroupName = (typeof GROUPS)[number];

export interface SectionInfo {
  readonly icon: IconName;
  readonly title: string;
  readonly group: SettingsGroupName;
  readonly keywords: readonly string[];
}

export const SETTINGS_SECTIONS = {
  appearance: {
    icon: "canvas-grid",
    title: "Appearance",
    group: "look",
    keywords: ["theme", "color", "typography", "font", "transparency", "cursor", "pointer"],
  },
  themes: {
    icon: "circles",
    title: "Themes",
    group: "look",
    keywords: [
      "theme",
      "color",
      "vs code",
      "vscode",
      "import",
      "light mode",
      "dark mode",
      "github",
      "dracula",
      "catppuccin",
      "solarized",
      "nord",
      "tokyo night",
      "pierre",
    ],
  },
  agents: {
    icon: "agent",
    title: "Agents",
    group: "agents",
    keywords: ["model", "default", "reasoning", "thinking", "sleep", "awake"],
  },
  providers: {
    icon: "box-3d",
    title: "Providers",
    group: "agents",
    keywords: ["api key", "sign in", "anthropic", "openai", "opencode", "fast", "daybreak"],
  },
  secrets: {
    icon: "key",
    title: "Secrets",
    group: "agents",
    keywords: ["env", "environment", "secret", "api key", "token", "saved"],
  },
  "remote-access": {
    icon: "devices",
    title: "Remote Access",
    group: "devices",
    keywords: [
      "remote access",
      "server",
      "devices",
      "connected",
      "tailscale",
      "tailnet",
      "pair",
      "unpair",
      "qr code",
      "iphone",
      "address",
      "hostname",
    ],
  },
  usage: {
    icon: "trending",
    title: "Usage",
    group: "data",
    keywords: [
      "tokens",
      "cost",
      "spend",
      "billing",
      "cache",
      "activity",
      "history",
      "limits",
      "plan",
      "quota",
    ],
  },
} as const satisfies Record<string, SectionInfo>;

export type SettingsSection = keyof typeof SETTINGS_SECTIONS;

/** A page the server named: the `section` its settings gave. */
export type CustomSection = `page:${string}`;

/** Whatever Settings can show: one of the app's sections, or a page the server named. */
export type OpenSection = SettingsSection | CustomSection;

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

export function namesSettingsSection(value: string): value is SettingsSection {
  return Object.hasOwn(SETTINGS_SECTIONS, value);
}

/** The app's page a server setting's `section` names, by the page's ID or its title. */
export function sectionNamed(name: string): SettingsSection | undefined {
  if (namesSettingsSection(name)) return name;

  return Object.keys(SETTINGS_SECTIONS)
    .filter(namesSettingsSection)
    .find((id) => SETTINGS_SECTIONS[id].title === name);
}

const PAGE_GROUPS: Readonly<Record<string, SettingsGroupName>> = {
  Terminal: "look",
  "Web Search": "agents",
  Notifications: "devices",
  Storage: "data",
};

export interface NavigationEntry {
  readonly to: OpenSection;
  readonly icon: IconName;
  readonly title: string;
  readonly keywords: readonly string[];
}

/**
 * The sidebar's rows, in groups: the app's pages with the server's pages placed among them, then
 * any page the server named that this app doesn't place. A server page shows the icon its
 * declarer gave its section, and search finds it by the titles of its settings too.
 */
export function settingsNavigation(
  pages: ReadonlyMap<string, readonly SettingsGroup[]>,
  sections: readonly DeclaredSection[],
): readonly (readonly NavigationEntry[])[] {
  const groups = new Map<SettingsGroupName, NavigationEntry[]>(GROUPS.map((name) => [name, []]));
  const unplaced: NavigationEntry[] = [];

  for (const id of Object.keys(SETTINGS_SECTIONS).filter(namesSettingsSection)) {
    const { icon, title, group, keywords } = SETTINGS_SECTIONS[id];
    groups.get(group)?.push({ to: id, icon, title, keywords });
  }

  for (const [title, owners] of pages) {
    const icon = sections.find((section) => section.title === title)?.icon;
    const entry: NavigationEntry = {
      to: customSection(title),
      icon: icon !== undefined && ICON_NAMES.includes(icon) ? icon : "settings",
      title,
      keywords: owners.flatMap((owner) =>
        owner.settings.map((setting) => setting.title.toLocaleLowerCase()),
      ),
    };
    const group = Object.hasOwn(PAGE_GROUPS, title) ? groups.get(PAGE_GROUPS[title]) : undefined;

    (group ?? unplaced).push(entry);
  }

  return [...groups.values(), unplaced].filter((group) => group.length > 0);
}

export function firstSettingsSection(): SettingsSection {
  return Object.keys(SETTINGS_SECTIONS).find(namesSettingsSection) ?? "providers";
}
