import type { Connection } from "@nyte-ai/sdk/connect";
import type { ModelsView, WorkspacesWorkspace } from "@nyte-ai/sdk/server";
import type { ModelCatalog } from "@nyte-ai/sdk/view";
import type { IconName } from "@nyte-ai/ui/icon";
import type { ReactNode } from "react";
import { AgentSettings } from "./agent.tsx";
import { AppearanceSettings } from "./appearance.tsx";
import { ChatsSettings } from "./chats.tsx";
import { DeveloperSettings } from "./developer.tsx";
import { EditorSettings } from "./editor.tsx";
import { GeneralSettings } from "./general.tsx";
import { ProvidersSettings } from "./providers.tsx";
import { SavedSecretsSection } from "./secrets.tsx";
import { ServerSettings } from "./server.tsx";
import { ThemesSettings } from "./themes.tsx";
import { UpdatesSettings } from "./updates.tsx";
import { UsageRangePicker, UsageSettings } from "./usage-settings.tsx";

/** Where a page's settings apply: this Mac's apps, every device the server serves, or the server. */
export type SettingsGroupName = "this-mac" | "all-devices" | "server";

/** What a page draws from: the window's server, and the feeds it watches once for every page. */
export interface PageContext {
  readonly connection: Connection;
  readonly modelsView: ModelsView | undefined;
  readonly catalog: ModelCatalog | undefined;
  readonly catalogError: string | undefined;
  readonly workspaces: readonly WorkspacesWorkspace[];
}

export interface SettingsPageInfo {
  readonly title: string;
  readonly icon: IconName;
  readonly group: SettingsGroupName;
  /** Words search finds the page by, besides its title. */
  readonly keywords: readonly string[];
  /** Where its settings apply, when it isn't what its group says. */
  readonly scope?: string;
  readonly View: (context: PageContext) => ReactNode;
  /** Controls beside the page's title that change everything under it. */
  readonly Actions?: () => ReactNode;
}

/**
 * Every page the app draws, each under its group in this order. Adding a page is adding its entry
 * here; the sidebar, search, the window's last page and `openSettings` all read this.
 */
export const SETTINGS_PAGES = {
  general: {
    title: "General",
    icon: "settings",
    group: "this-mac",
    keywords: [
      "open with",
      "open in",
      "finder",
      "dock",
      "launch",
      "start with",
      "startup",
      "default app",
      "file association",
      "double-click",
      "nyte code",
    ],
    View: () => <GeneralSettings />,
  },
  appearance: {
    title: "Appearance",
    icon: "canvas-grid",
    group: "this-mac",
    keywords: ["theme", "color", "typography", "font", "transparency", "cursor", "pointer"],
    View: () => <AppearanceSettings />,
  },
  themes: {
    title: "Themes",
    icon: "circles",
    group: "this-mac",
    keywords: ["theme", "color", "vs code", "vscode", "iterm", "import", "light mode", "dark mode"],
    View: () => <ThemesSettings />,
  },
  editor: {
    title: "Editor",
    icon: "code-brackets",
    group: "this-mac",
    scope: "Nyte Code and the Editor tab in Nyte, on this Mac.",
    keywords: ["line numbers", "word wrap", "gutter", "outline", "git blame", "code"],
    View: () => <EditorSettings />,
  },
  chats: {
    title: "Chats",
    icon: "bubble",
    group: "this-mac",
    scope: "Chats in Nyte on this Mac. Nyte Code doesn't show chats.",
    keywords: ["chat width", "conversation", "code block", "word wrap"],
    View: () => <ChatsSettings />,
  },
  updates: {
    title: "Updates",
    icon: "refresh",
    group: "this-mac",
    scope: "This Mac's copy of Nyte, which runs both apps and the server.",
    keywords: [
      "update",
      "version",
      "upgrade",
      "release",
      "channel",
      "nightly",
      "stable",
      "restart",
    ],
    View: () => <UpdatesSettings />,
  },
  developer: {
    title: "Developer",
    icon: "test-tube",
    group: "this-mac",
    keywords: ["developer mode", "local api", "socket", "schema", "debug"],
    View: ({ connection }) => <DeveloperSettings connection={connection} />,
  },
  agents: {
    title: "Agents",
    icon: "agent",
    group: "all-devices",
    keywords: ["model", "default", "reasoning", "thinking", "sleep", "awake"],
    View: ({ connection, modelsView, catalogError }) => (
      <AgentSettings connection={connection} modelsView={modelsView} catalogError={catalogError} />
    ),
  },
  providers: {
    title: "Providers",
    icon: "box-3d",
    group: "all-devices",
    keywords: ["api key", "sign in", "anthropic", "openai", "opencode", "harness", "acp"],
    View: ({ connection, catalog, catalogError }) => (
      <ProvidersSettings connection={connection} catalog={catalog} error={catalogError} />
    ),
  },
  secrets: {
    title: "Secrets",
    icon: "key",
    group: "all-devices",
    keywords: ["env", "environment", "secret", "api key", "token", "saved"],
    View: ({ connection }) => <SavedSecretsSection connection={connection} />,
  },
  server: {
    title: "Server",
    icon: "server",
    group: "server",
    scope: "The server on this Mac, and the devices that reach it.",
    keywords: [
      "remote access",
      "status",
      "version",
      "tailscale",
      "tailnet",
      "pair",
      "unpair",
      "devices",
      "iphone",
      "address",
      "hostname",
    ],
    View: ({ connection }) => <ServerSettings connection={connection} />,
  },
  usage: {
    title: "Usage",
    icon: "trending",
    group: "server",
    scope: "Every chat this server ran, from any device.",
    keywords: ["tokens", "cost", "spend", "billing", "cache", "limits", "plan", "quota"],
    View: ({ connection, modelsView, workspaces }) => (
      <UsageSettings connection={connection} modelsView={modelsView} workspaces={workspaces} />
    ),
    Actions: () => <UsageRangePicker />,
  },
} as const satisfies Record<string, SettingsPageInfo>;
