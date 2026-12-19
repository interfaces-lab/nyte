import type { Connection } from "@nyte-ai/sdk/connect";
import type { ModelsView, SettingsSetting, WorkspacesWorkspace } from "@nyte-ai/sdk/server";
import type { ModelCatalog } from "@nyte-ai/sdk/view";
import type { IconName } from "@nyte-ai/ui/icon";
import type { ReactNode } from "react";
import { AppearanceSettings } from "./appearance.tsx";
import { EditorSettings } from "./editor.tsx";
import { GeneralSettings } from "./general.tsx";
import { ModelsSettings } from "./models.tsx";
import { NotificationsSettings } from "./notifications.tsx";
import { ServerSettings } from "./server.tsx";
import type { ServerState } from "./server-state.ts";
import { UpdatesSettings } from "./updates.tsx";
import { UsageRangePicker, UsageSettings } from "./usage-settings.tsx";

/**
 * Where a page sits in the sidebar, which draws its groups apart with no headings: the server,
 * this Mac's pages, the pages every device shares, usage and updates, and extensions.
 */
export type SettingsGroupName = "server" | "this-mac" | "shared" | "data" | "more";

/**
 * What a page draws from: the window's server, and the feeds the window watches once and shares
 * with every page.
 */
export interface PageContext {
  /** The connection to the window's server. */
  readonly connection: Connection;
  /** The server's status as this window sees it. */
  readonly server: ServerState;
  /** Every setting the server declares, for the pages that draw some with controls of their own. */
  readonly settings: readonly SettingsSetting[];
  /** The server's models and providers, or `undefined` until they load. */
  readonly modelsView: ModelsView | undefined;
  /** The model catalogue, or `undefined` until it loads or when it fails. */
  readonly catalog: ModelCatalog | undefined;
  /** Why the catalogue failed to load, when it did. */
  readonly catalogError: string | undefined;
  /** The server's workspaces. */
  readonly workspaces: readonly WorkspacesWorkspace[];
}

/** How one Settings page shows in the sidebar and what it draws. */
export interface SettingsPageInfo {
  readonly title: string;
  readonly icon: IconName;
  /** The sidebar group the page sits in. */
  readonly group: SettingsGroupName;
  /** Words search finds the page by, besides its title: what's on it, and the pages it took over. */
  readonly keywords: readonly string[];
  /** The line under its title, when the title alone doesn't say what it covers. */
  readonly scope?: string;
  /** Draws the page's content. */
  readonly View: (context: PageContext) => ReactNode;
  /** Controls beside the page's title, in the bar over it, that change everything under it. */
  readonly Actions?: () => ReactNode;
}

/**
 * Every page the app draws, in the sidebar's order. To add a page, add its entry here. The
 * sidebar, search, the window's last page and `openSettings` all read this list.
 */
export const SETTINGS_PAGES = {
  server: {
    title: "Nyte Server",
    icon: "server",
    group: "server",
    keywords: [
      "nyte server",
      "restart",
      "stop",
      "start",
      "uptime",
      "version",
      "remote access",
      "status",
      "tailscale",
      "tailnet",
      "pair",
      "unpair",
      "devices",
      "iphone",
      "address",
      "hostname",
      "name",
      "agents",
      "sleep",
      "awake",
      "storage",
      "snapshots",
    ],
    View: ({ connection, server, settings, catalog }) => (
      <ServerSettings
        connection={connection}
        server={server}
        settings={settings}
        catalog={catalog}
      />
    ),
  },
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
      "developer",
      "developer mode",
      "local api",
      "socket",
      "schema",
      "debug",
    ],
    View: () => <GeneralSettings />,
  },
  appearance: {
    title: "Appearance",
    icon: "canvas-grid",
    group: "this-mac",
    keywords: [
      "theme",
      "themes",
      "mode",
      "light mode",
      "dark mode",
      "color",
      "accent",
      "contrast",
      "typography",
      "font",
      "font size",
      "code theme",
      "vs code",
      "vscode",
      "iterm",
      "import",
      "terminal",
      "chats",
      "chat width",
      "conversation",
    ],
    View: () => <AppearanceSettings />,
  },
  editor: {
    title: "Editor",
    icon: "code-brackets",
    group: "this-mac",
    keywords: ["line numbers", "word wrap", "gutter", "outline", "git blame", "code", "code block"],
    View: () => <EditorSettings />,
  },
  models: {
    title: "Models",
    icon: "box-3d",
    group: "shared",
    keywords: [
      "model",
      "default model",
      "agents",
      "reasoning",
      "thinking",
      "providers",
      "api key",
      "sign in",
      "anthropic",
      "openai",
      "opencode",
      "harness",
      "acp",
      "secrets",
      "secret",
      "env",
      "environment",
      "token",
      "saved",
      "web search",
      "search provider",
    ],
    View: ({ connection, modelsView, catalog, catalogError, settings }) => (
      <ModelsSettings
        connection={connection}
        modelsView={modelsView}
        catalog={catalog}
        catalogError={catalogError}
        settings={settings}
      />
    ),
  },
  notifications: {
    title: "Notifications",
    icon: "bell",
    group: "shared",
    keywords: [
      "notify",
      "needs you",
      "fails",
      "failed",
      "finishes",
      "done",
      "subagent",
      "dock",
      "badge",
      "push",
    ],
    View: ({ connection, settings }) => (
      <NotificationsSettings connection={connection} settings={settings} />
    ),
  },
  usage: {
    title: "Usage",
    icon: "trending",
    group: "data",
    scope: "Every chat this server ran, from any device.",
    keywords: ["tokens", "cost", "spend", "billing", "cache", "limits", "plan", "quota"],
    View: ({ connection, modelsView, workspaces }) => (
      <UsageSettings connection={connection} modelsView={modelsView} workspaces={workspaces} />
    ),
    Actions: () => <UsageRangePicker />,
  },
  updates: {
    title: "Updates",
    icon: "refresh",
    group: "data",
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
  extensions: {
    title: "Extensions",
    icon: "apps",
    group: "more",
    keywords: ["extension", "plugin"],
    View: () => null,
  },
} as const satisfies Record<string, SettingsPageInfo>;
