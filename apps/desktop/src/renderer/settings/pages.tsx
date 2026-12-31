import type { Connection } from "@nyte-ai/sdk/connect";
import type { ModelsView, SettingsSetting, WorkspacesWorkspace } from "@nyte-ai/sdk/server";
import type { ModelCatalog } from "@nyte-ai/sdk/view";
import type { IconName } from "@nyte-ai/ui/icon";
import type { ReactNode } from "react";
import { AppearanceSettings } from "./appearance.tsx";
import { EditorSettings } from "./editor.tsx";
import { FrontendSettings } from "./frontend.tsx";
import { GeneralSettings } from "./general.tsx";
import { McpServersPage } from "./mcp-servers.tsx";
import type { McpServers } from "./mcp-servers.tsx";
import { ModelsSettings } from "./models.tsx";
import { NotificationsSettings } from "./notifications.tsx";
import { ServerSettings } from "./server.tsx";
import type { ServerState } from "./server-state.ts";
import { SkillsPage } from "./skills.tsx";
import type { UsageQueryView } from "./usage-data.ts";
import { UsageRangePicker, UsageSettings } from "./usage-settings.tsx";

export type SettingsGroupName = "server" | "this-mac" | "shared" | "data" | "more";

export interface PageContext {
  readonly connection: Connection;
  readonly server: ServerState;
  readonly settings: readonly SettingsSetting[];
  /** Read while Settings is loaded, so the Usage page opens with it. */
  readonly usage: UsageQueryView;
  /** Followed while Settings is open, so the navigation can mark a server that needs attention. */
  readonly mcp: McpServers;
  readonly modelsView: ModelsView | undefined;
  readonly catalog: ModelCatalog | undefined;
  readonly catalogError: string | undefined;
  readonly workspaces: readonly WorkspacesWorkspace[];
  /** What the page shows in place of what the server hasn't sent. */
  readonly wait: ReactNode;
}

export interface SettingsPageInfo {
  readonly title: string;
  readonly icon: IconName;
  readonly group: SettingsGroupName;
  readonly keywords: readonly string[];
  readonly scope?: string;
  readonly View: (context: PageContext) => ReactNode;
  readonly Actions?: () => ReactNode;
}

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
      "trust",
      "trusted folders",
      "storage",
      "snapshots",
    ],
    View: ({ connection, server, settings }) => (
      <ServerSettings connection={connection} server={server} settings={settings} />
    ),
  },
  general: {
    title: "General",
    icon: "settings",
    group: "this-mac",
    keywords: [
      "update",
      "updates",
      "version",
      "upgrade",
      "release",
      "channel",
      "nightly",
      "stable",
      "restart",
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
      "confirm",
      "remove folder",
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
      "dock icon",
      "app icon",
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
      "full width",
      "conversation",
    ],
    View: () => <AppearanceSettings />,
  },
  editor: {
    title: "Editor",
    icon: "code-brackets",
    group: "this-mac",
    keywords: [
      "line numbers",
      "word wrap",
      "gutter",
      "outline",
      "git blame",
      "code",
      "code block",
      "delete",
      "trash",
      "confirm",
    ],
    View: () => <EditorSettings />,
  },
  frontend: {
    title: "Frontend",
    icon: "browser",
    group: "this-mac",
    keywords: [
      "custom frontend",
      "build folder",
      "development server",
      "localhost",
      "restore default",
    ],
    View: () => <FrontendSettings />,
  },
  chats: {
    title: "Chats",
    icon: "bubble",
    group: "shared",
    keywords: [
      "chat",
      "chats",
      "custom blocks",
      "interactive blocks",
      "inline ui",
      "replies",
      "check code",
      "lint",
      "type errors",
      "settle",
      "stopped chats",
      "agents",
    ],
    View: () => null,
  },
  models: {
    title: "Models",
    icon: "box-3d",
    group: "shared",
    keywords: [
      "model",
      "agents",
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
    View: ({ connection, catalog, catalogError, settings }) => (
      <ModelsSettings
        connection={connection}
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
    keywords: ["tokens", "cost", "spend", "billing", "cache", "limits", "plan", "quota"],
    View: ({ connection, usage, server, modelsView, workspaces, wait }) => (
      <UsageSettings
        connection={connection}
        usage={usage}
        modelsView={modelsView}
        workspaces={workspaces}
        away={server.connection.kind === "open" ? undefined : wait}
      />
    ),
    Actions: () => <UsageRangePicker />,
  },
  mcp: {
    title: "MCP Servers",
    icon: "mcp",
    group: "more",
    keywords: [
      "mcp",
      "model context protocol",
      "server",
      "servers",
      "tools",
      "add server",
      "sign in",
      "reconnect",
      "command",
      "url",
      "environment",
      "variables",
      "customize",
    ],
    scope: "Tools that agents can call in every chat on this server.",
    View: ({ connection, mcp }) => <McpServersPage connection={connection} mcp={mcp} />,
  },
  skills: {
    title: "Skills",
    icon: "skills",
    group: "more",
    keywords: [
      "skill",
      "skills",
      "skill.md",
      "new skill",
      "instructions",
      "agents",
      "folder",
      "home",
      "trust",
      "customize",
    ],
    scope: "Instructions an agent loads when a task calls for them.",
    View: ({ connection, workspaces }) => (
      <SkillsPage connection={connection} workspaces={workspaces} />
    ),
  },
  extensions: {
    title: "Extensions",
    icon: "apps",
    group: "more",
    keywords: ["extension", "plugin"],
    View: () => null,
  },
} as const satisfies Record<string, SettingsPageInfo>;
