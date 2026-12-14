import type { IconName } from "@nyte-ai/ui/icon";

export interface SectionInfo {
  readonly icon: IconName;
  readonly title: string;
  readonly group: "server" | "you" | "app" | "tools" | "providers";
  readonly keywords: readonly string[];
}

export const SETTINGS_SECTIONS = {
  "remote-access": {
    icon: "devices",
    title: "Remote Access",
    group: "server",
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
  appearance: {
    icon: "canvas-grid",
    title: "Appearance",
    group: "you",
    keywords: ["theme", "color", "typography", "font", "transparency", "cursor", "pointer"],
  },
  themes: {
    icon: "circles",
    title: "Themes",
    group: "you",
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
  usage: {
    icon: "trending",
    title: "Usage",
    group: "app",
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
  agents: {
    icon: "agent",
    title: "Agents",
    group: "tools",
    keywords: ["model", "default", "reasoning", "thinking", "sleep", "awake"],
  },
  secrets: {
    icon: "key",
    title: "Secrets",
    group: "tools",
    keywords: ["env", "environment", "secret", "api key", "token", "saved"],
  },
  providers: {
    icon: "box-3d",
    title: "Providers",
    group: "providers",
    keywords: ["api key", "sign in", "anthropic", "openai", "opencode", "fast", "daybreak"],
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

export function settingsSectionGroups(): readonly (readonly SettingsSection[])[] {
  const groups: SettingsSection[][] = [];
  let group: SectionInfo["group"] | undefined;

  for (const id of Object.keys(SETTINGS_SECTIONS).filter(namesSettingsSection)) {
    const section = SETTINGS_SECTIONS[id];

    const last = groups.at(-1);

    if (last !== undefined && group === section.group) last.push(id);
    else groups.push([id]);
    group = section.group;
  }

  return groups;
}

export function firstSettingsSection(): SettingsSection {
  return settingsSectionGroups().flat()[0] ?? "providers";
}
